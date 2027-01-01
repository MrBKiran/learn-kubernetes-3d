// Commands that stay with a running thing: rollout status, wait, exec, attach,
// port-forward and debug.

import type { Shell } from '../core/shell';
import { ApiError } from './api';
import { get, has } from './args';
import { containerOf, podFor } from './read';
import { fetch, list, refs, resource, shortName, Stop, type Run } from './base';
import { findImage } from './images';
import { jsonpath } from './output';
import { must } from './rbac';
import type { Obj } from './util';

/** "30s", "2m", "1h" as milliseconds */
export function duration(text: string | undefined, fallback: number): number {
  if (text === undefined) return fallback;
  if (/^0+[smh]?$/.test(text)) return 0;
  const m = [...text.matchAll(/(\d+(?:\.\d+)?)(ms|h|m|s)/g)];
  if (!m.length) throw new Stop(`error: invalid argument "${text}" for "--timeout" flag: time: invalid duration "${text}"`);
  return m.reduce((a, [, n, u]) => a + Number(n) * ({ ms: 1, s: 1000, m: 60_000, h: 3_600_000 } as Record<string, number>)[u], 0);
}

/** Waits until something is true. False when the time ran out or Ctrl+C was pressed. */
export async function waitFor(r: Run, done: () => boolean, ms: number): Promise<boolean> {
  const end = r.c.clock.now() + ms;
  while (!done()) {
    if (r.cx.sh.stopped || r.c.clock.now() >= end) return false;
    await r.cx.sleep(200);
  }
  return true;
}

// ---------------------------------------------------------------- rollout status

function rolloutState(o: Obj): { done: boolean; text: string; failed?: string } {
  const st = o.status ?? {}; const name = o.metadata.name;
  if (o.kind === 'Deployment') {
    if ((st.observedGeneration ?? 0) < (o.metadata.generation ?? 1)) return { done: false, text: 'Waiting for deployment spec update to be observed...' };
    if (st.conditions?.some((x: any) => x.type === 'Progressing' && x.reason === 'ProgressDeadlineExceeded')) return { done: false, text: '', failed: `error: deployment "${name}" exceeded its progress deadline` };
    const want = o.spec.replicas; const updated = st.updatedReplicas ?? 0; const total = st.replicas ?? 0; const available = st.availableReplicas ?? 0;
    const head = `Waiting for deployment "${name}" rollout to finish:`;
    if (updated < want) return { done: false, text: `${head} ${updated} out of ${want} new replicas have been updated...` };
    if (total > updated) return { done: false, text: `${head} ${total - updated} old replicas are pending termination...` };
    if (available < updated) return { done: false, text: `${head} ${available} of ${updated} updated replicas are available...` };
    return { done: true, text: `deployment "${name}" successfully rolled out` };
  }
  if (o.kind === 'StatefulSet') {
    if (o.spec.updateStrategy.type !== 'RollingUpdate') throw new Stop('error: rollout status is only available for RollingUpdate strategy type');
    if ((st.observedGeneration ?? 0) < (o.metadata.generation ?? 1)) return { done: false, text: 'Waiting for statefulset spec update to be observed...' };
    const want = o.spec.replicas; const readyN = st.readyReplicas ?? 0;
    const partition = o.spec.updateStrategy.rollingUpdate?.partition ?? 0;
    if (readyN < want) return { done: false, text: `Waiting for ${want - readyN} pods to be ready...` };
    if (partition > 0) { const should = want - partition; if ((st.updatedReplicas ?? 0) < should) return { done: false, text: `Waiting for partitioned roll out to finish: ${st.updatedReplicas ?? 0} out of ${should} new pods have been updated...` }; return { done: true, text: `partitioned roll out complete: ${st.updatedReplicas} new pods have been updated...` }; }
    if (st.updateRevision !== st.currentRevision) return { done: false, text: `waiting for statefulset rolling update to complete ${st.updatedReplicas ?? 0} pods at revision ${st.updateRevision}...` };
    return { done: true, text: `statefulset rolling update complete ${st.currentReplicas} pods at revision ${st.currentRevision}...` };
  }
  if (o.kind === 'DaemonSet') {
    if (o.spec.updateStrategy.type !== 'RollingUpdate') throw new Stop('error: rollout status is only available for RollingUpdate strategy type');
    if ((st.observedGeneration ?? 0) < (o.metadata.generation ?? 1)) return { done: false, text: 'Waiting for daemon set spec update to be observed...' };
    const want = st.desiredNumberScheduled ?? 0; const head = `Waiting for daemon set "${name}" rollout to finish:`;
    if ((st.updatedNumberScheduled ?? 0) < want) return { done: false, text: `${head} ${st.updatedNumberScheduled ?? 0} out of ${want} new pods have been updated...` };
    if ((st.numberAvailable ?? 0) < want) return { done: false, text: `${head} ${st.numberAvailable ?? 0} of ${want} updated pods are available...` };
    return { done: true, text: `daemon set "${name}" successfully rolled out` };
  }
  throw new Stop(`error: rollout status is not supported on ${o.kind.toLowerCase()}`);
}

export async function rolloutStatus(r: Run, o: Obj) {
  const res = r.c.api.resOf(o);
  const limit = duration(get(r.a, 'timeout'), 0) || 600_000;
  const watch = get(r.a, 'watch') !== 'false';
  const end = r.c.clock.now() + limit;
  let last = '';
  for (;;) {
    const now = r.c.api.get(res.kind, o.metadata.namespace, o.metadata.name);
    if (!now) throw new Stop(`error: object ${shortName(res, o)} was deleted`);
    const s = rolloutState(now);
    if (s.failed) throw new Stop(s.failed);
    if (s.text !== last) { r.cx.out(`${s.text}\n`); last = s.text; }
    if (s.done || !watch) return 0;
    if (r.cx.sh.stopped) return 130;
    if (r.c.clock.now() >= end) throw new Stop('error: timed out waiting for the condition');
    await r.cx.sleep(200);
  }
}

// ---------------------------------------------------------------- wait

export async function wait(r: Run) {
  const what = get(r.a, 'for');
  if (!what) throw new Stop('error: you must specify the condition to wait for with --for');
  const words = r.a.pos.slice(1);
  const wanted = refs(r, words);
  if (!wanted.length) throw new Stop('error: You must provide one or more resources by argument or filename.');
  const selector = get(r.a, 'l', 'selector'); const every = has(r.a, 'all');
  const gone = what === 'delete';
  const targets: { key: string; label: string; uid: string; res: typeof wanted[number]['res']; name: string }[] = [];
  for (const w of wanted) {
    let objs: Obj[];
    if (w.name) {
      must(r.c.api, r.user, 'get', w.res, r.ns, w.name);
      const o = r.c.api.get(w.res.kind, w.res.namespaced ? r.ns : undefined, w.name);
      if (!o) { if (gone) continue; throw new ApiError('NotFound', `${w.res.group ? `${w.res.plural}.${w.res.group}` : w.res.plural} "${w.name}" not found`); }
      objs = [o];
    } else {
      if (!every && selector === undefined) throw new Stop('error: resource(s) were provided, but no name was specified');
      objs = list(r, w.res);
      if (!objs.length && !gone) throw new Stop('error: no matching resources found');
    }
    for (const o of objs) targets.push({ key: r.c.api.key(w.res.kind, o.metadata.namespace, o.metadata.name), label: shortName(w.res, o), uid: o.metadata.uid!, res: w.res, name: o.metadata.name });
  }
  const limit = duration(get(r.a, 'timeout'), 30_000);
  const holds = (o: Obj): boolean => {
    let m = what.match(/^condition=([\w.-]+)(?:=(.*))?$/i);
    if (m) { const [, type, value = 'true'] = m; return !!o.status?.conditions?.some((c: any) => c.type.toLowerCase() === type.toLowerCase() && c.status.toLowerCase() === value.toLowerCase()); }
    m = what.match(/^jsonpath='?\{?([^=}]+)\}?'?(?:=(.*))?$/);
    if (m) { const got = jsonpath(`{${m[1].startsWith('.') ? '' : '.'}${m[1]}}`, o); return m[2] === undefined ? got !== '' : got === m[2]; }
    if (what === 'create') return true;
    throw new Stop(`error: unrecognized condition: "${what}"`);
  };
  let code = 0;
  const end = r.c.clock.now() + limit;
  for (const t of targets) {
    const ok = await waitFor(r, () => { const o = r.c.api.objects.get(t.key); return gone ? o?.metadata.uid !== t.uid : !!o && holds(o); }, Math.max(0, end - r.c.clock.now()));
    if (ok) r.cx.out(`${t.label} condition met\n`);
    else { r.cx.err(`error: timed out waiting for the condition on ${t.res.plural}/${t.name}\n`); code = 1; }
  }
  return code;
}

// ---------------------------------------------------------------- exec, attach

const notRunning = (name: string) => `error: Internal error occurred: unable to upgrade connection: container not found ("${name}")`;

function crtOf(r: Run, pod: Obj, name: string) {
  if (['Succeeded', 'Failed'].includes(pod.status?.phase)) throw new Stop(`error: cannot exec into a container in a completed pod; current phase is ${pod.status.phase}`);
  if (pod.metadata.annotations?.['kubernetes.io/config.mirror']) throw new Stop('This lab does not let you step inside the containers of the control plane. Use kubectl describe pod and kubectl logs to look at them.');
  if (r.c.stopped.has(pod.spec.nodeName)) throw new Stop(`Error from server: error dialing backend: dial tcp ${r.c.nodeIP(pod.spec.nodeName)}:10250: connect: no route to host`);
  const x = r.c.kubelet.rt(pod)?.containers.find((c) => c.spec.name === name);
  if (!x || x.state !== 'running' || !x.fs) throw new Stop(notRunning(name));
  return x;
}

/** A shell that takes the terminal until `exit`. */
function openShell(r: Run, pod: Obj, containerName: string, program: string, onExit?: () => void) {
  const x = crtOf(r, pod, containerName);
  const sh: Shell = r.c.kubelet.shell(pod, x, false);
  const root = (x.spec.securityContext?.runAsUser ?? pod.spec.securityContext?.runAsUser ?? x.image?.user ?? 0) === 0;
  sh.o.name = 'sh';
  sh.o.prompt = (s) => (/bash$/.test(program) ? `${root ? 'root' : 'I have no name!'}@${pod.spec.hostname ?? pod.metadata.name}:${s.cwd}${root ? '#' : '$'} ` : `${s.cwd === '/' ? '/' : s.cwd} ${root ? '#' : '$'} `);
  sh.o.onExit = (code) => { if (code) r.cx.sh.onOut(`command terminated with exit code ${code}\n`, 'err'); onExit?.(); };
  r.cx.sh.open(sh);
}

const hasBash = (image: string) => !/busybox|alpine|agnhost|dnsutils|pause|node-exporter|hello-app|distroless/.test(image);

export async function exec(r: Run) {
  const word = r.a.pos[1];
  if (!word) throw new Stop('error: expected \'kubectl exec (POD | TYPE/NAME) [flags] -- COMMAND [args...]\'.\nPOD or TYPE/NAME is a required argument for the exec command\nSee \'kubectl exec -h\' for help and examples');
  const argv = r.a.rest ?? [];
  if (!argv.length) throw new Stop(r.a.pos.length > 2 ? 'error: exec [POD] [COMMAND] is not supported anymore. Use exec [POD] -- [COMMAND] instead\nSee \'kubectl exec -h\' for help and examples' : 'error: you must specify at least one command for the container');
  const { pod, note } = podFor(r, word, 'create', 'exec');
  if (note) r.cx.err(note);
  const name = containerOf(r, pod, get(r.a, 'c', 'container'));
  const x = crtOf(r, pod, name);
  const program = argv[0].split('/').pop()!;
  const isShell = program === 'sh' || program === 'bash' || program === 'ash';
  const probe = r.c.kubelet.shell(pod, x, true);
  const missing = (what: string) => new Stop(`error: Internal error occurred: Internal error occurred: error executing command in container: failed to exec in container: failed to start exec "${x.id.slice(0, 12)}": OCI runtime exec failed: exec failed: unable to start container process: exec: "${what}": executable file not found in $PATH`, 126);
  if (program === 'bash' && !hasBash(x.spec.image)) throw missing(argv[0]);
  if (isShell && argv.length === 1) {
    if (has(r.a, 'i', 'stdin')) {
      if (!has(r.a, 't', 'tty')) r.cx.err('Unable to use a TTY - input is not a terminal or the right kind of file\n');
      openShell(r, pod, name, program);
    }
    return 0;
  }
  if (!isShell && !probe.commands[argv[0]]) throw missing(argv[0]);
  // a command inside may have to wait, for instance for an address that never answers
  let done = { code: 130, out: '' };
  await r.cx.wait(r.c.kubelet.exec(pod, x, argv).then((d) => { done = d; }));
  r.cx.out(done.out);
  if (done.code) r.cx.err(`command terminated with exit code ${done.code}\n`);
  r.c.wake();
  return done.code;
}

export function attach(r: Run) {
  const word = r.a.pos[1];
  if (!word) throw new Stop('error: expected POD, TYPE/NAME, or -f FILE');
  const { pod } = podFor(r, word, 'create', 'attach');
  const name = containerOf(r, pod, get(r.a, 'c', 'container'));
  const x = crtOf(r, pod, name);
  r.cx.err('If you don\'t see a command prompt, try pressing enter.\n');
  if (x.spec.stdin && x.spec.tty) openShell(r, pod, name, 'sh');
  else r.cx.out(x.log);
  return 0;
}

/** kubectl run -i and -it: wait for the Pod, then hand over or collect the output. */
export async function interactive(r: Run, made: Obj, remove: boolean): Promise<number> {
  const name = made.metadata.name; const ns = made.metadata.namespace!;
  const spec = made.spec.containers[0];
  const words: string[] = [...(spec.command ?? []), ...(spec.args ?? [])];
  const image = findImage(spec.image);
  const shellOnly = words.length ? /(^|\/)(ba)?sh$/.test(words[0]) && words.length === 1 : image?.kind === 'shell';
  const now = () => r.c.api.get('Pod', ns, name);
  const state = () => { const p = now(); return p ? p.status?.containerStatuses?.[0]?.state : undefined; };
  const drop = () => { const p = now(); if (!p) return; r.c.api.delete(p, { force: true }); r.cx.sh.onOut(`pod "${name}" deleted from ${ns} namespace\n`, 'out'); r.c.wake(); };
  r.c.wake();
  const started = await waitFor(r, () => { const s = state(); return !!(s?.running || s?.terminated); }, 40_000);
  if (!started) {
    const why = now()?.status?.containerStatuses?.[0]?.state?.waiting?.reason ?? 'Pending';
    r.cx.err(`error: timed out waiting for the condition (the Pod is in ${why})\n`);
    if (remove) drop();
    return 1;
  }
  if (shellOnly && has(r.a, 't', 'tty', 'i', 'stdin')) {
    r.cx.err('If you don\'t see a command prompt, try pressing enter.\n');
    openShell(r, now()!, spec.name, words[0] ?? 'sh', () => { if (remove) drop(); else r.cx.sh.onOut(`Session ended, resume using 'kubectl attach ${name} -c ${spec.name} -i -t' command when the pod is running\n`, 'out'); });
    return 0;
  }
  // with the default restart policy the container is started again at once, so a restart counts as the end too
  const status = () => now()?.status?.containerStatuses?.[0];
  await waitFor(r, () => !!state()?.terminated || (status()?.restartCount ?? 0) > 0, 60_000);
  const x = r.c.kubelet.rt(now()!)?.containers[0];
  const again = (status()?.restartCount ?? 0) > 0;
  r.cx.out((again ? x?.prevLog : x?.log) || x?.log || x?.prevLog || '');
  const end = again ? status()?.lastState?.terminated : state()?.terminated;
  const code = end?.exitCode ?? 0;
  if (code) r.cx.err(`pod ${ns}/${name} terminated (${end?.reason})\n`);
  if (remove) drop();
  return code;
}

// ---------------------------------------------------------------- port-forward

export async function portForward(r: Run) {
  const [, word, ...maps] = r.a.pos;
  if (!word || !maps.length) throw new Stop('error: TYPE/NAME and list of ports are required for port-forward\nSee \'kubectl port-forward -h\' for help and examples');
  const parsed = maps.map((m) => { const [a, b] = m.includes(':') ? m.split(':') : [m, m]; return { local: a === '' ? 40000 + r.c.api.random.int(2000) : Number(a), remote: b }; });
  const { pod } = podFor(r, word, 'create', 'portforward');
  if (pod.status?.phase !== 'Running') throw new Stop(`error: unable to forward port because pod is not running. Current status=${pod.status?.phase ?? 'Pending'}`);
  const isSvc = /^(svc|services?)\//.test(word);
  const svc = isSvc ? fetch(r, resource(r, 'services'), word.split('/')[1]) : null;
  const named = (v: unknown) => (typeof v === 'number' || /^\d+$/.test(String(v)) ? Number(v) : Number(pod.spec.containers.flatMap((c: any) => c.ports ?? []).find((p: any) => p.name === v)?.containerPort));
  const entries = parsed.map(({ local, remote }) => {
    let target: number;
    if (svc) {
      const port = svc.spec.ports.find((p: any) => String(p.port) === remote || p.name === remote);
      if (!port) throw new Stop(`error: Service ${svc.metadata.name} does not have a service port ${remote}`);
      target = named(port.targetPort);
    } else target = named(remote);
    if (!target) throw new Stop(`error: error upgrading connection: invalid port ${remote}`);
    if (local < 1024) throw new Stop(`Unable to listen on port ${local}: Listeners failed to create with the following errors: [unable to create listener: Error listen tcp4 127.0.0.1:${local}: bind: permission denied]\nerror: unable to listen on any of the requested ports: [{${local} ${target}}]`);
    if (r.c.net.forwards.some((f) => f.port === local)) throw new Stop(`Unable to listen on port ${local}: Listeners failed to create with the following errors: [unable to create listener: Error listen tcp4 127.0.0.1:${local}: bind: address already in use]\nerror: unable to listen on any of the requested ports: [{${local} ${target}}]`);
    return { port: local, ns: r.ns, kind: (svc ? 'Service' : 'Pod') as 'Service' | 'Pod', name: svc ? svc.metadata.name : pod.metadata.name, target, off: () => {} };
  });
  for (const e of entries) { r.c.net.forwards.push(e); r.cx.out(`Forwarding from 127.0.0.1:${e.port} -> ${e.target}\nForwarding from [::1]:${e.port} -> ${e.target}\n`); }
  const off = () => { r.c.net.forwards = r.c.net.forwards.filter((f) => !entries.includes(f)); };
  for (const e of entries) e.off = off;
  try { await r.cx.sh.halt(); } finally { off(); }
  return 0;
}

// ---------------------------------------------------------------- debug

export async function debug(r: Run) {
  const word = r.a.pos[1];
  if (!word) throw new Stop('error: NAME or filename is required for debug');
  const image = get(r.a, 'image');
  const copyTo = get(r.a, 'copy-to');
  const command = r.a.rest ?? [];
  const attachTo = has(r.a, 'i', 'stdin');
  if (/^nodes?\//.test(word)) {
    const node = fetch(r, resource(r, 'nodes'), word.split('/')[1]);
    if (!image) throw new Stop('error: you must specify --image');
    must(r.c.api, r.user, 'create', resource(r, 'pods'), r.ns);
    const name = `node-debugger-${node.metadata.name}-${r.c.api.random.name()}`;
    const pod = r.c.api.create({ apiVersion: 'v1', kind: 'Pod', metadata: { name, namespace: r.ns, labels: { 'app.kubernetes.io/managed-by': 'kubectl-debug' } }, spec: { nodeName: node.metadata.name, hostNetwork: true, hostPID: true, restartPolicy: 'Never', tolerations: [{ operator: 'Exists' }], containers: [{ name: 'debugger', image, ...(command.length ? { command } : {}), stdin: attachTo, tty: has(r.a, 't', 'tty'), volumeMounts: [{ name: 'host-root', mountPath: '/host' }] }], volumes: [{ name: 'host-root', hostPath: { path: '/' } }] } });
    r.cx.out(`Creating debugging pod ${name} with container debugger on node ${node.metadata.name}.\n`);
    return attachTo ? interactive(r, pod, false) : 0;
  }
  const { pod } = podFor(r, word, 'patch', 'ephemeralcontainers');
  if (!image && !copyTo) throw new Stop('error: you must specify --image');
  const target = get(r.a, 'target');
  const name = get(r.a, 'c', 'container') ?? `debugger-${r.c.api.random.name()}`;
  if (copyTo) {
    const spec = JSON.parse(JSON.stringify(pod.spec));
    delete spec.nodeName;
    if (has(r.a, 'share-processes') || image) spec.shareProcessNamespace = true;
    const existing = spec.containers.find((c: any) => c.name === get(r.a, 'c', 'container'));
    if (existing) { if (command.length) existing.command = command, delete existing.args; if (image) existing.image = image; delete existing.livenessProbe; delete existing.readinessProbe; delete existing.startupProbe; existing.stdin = attachTo; existing.tty = has(r.a, 't', 'tty'); }
    else if (image) spec.containers.push({ name, image, ...(command.length ? { command } : {}), stdin: attachTo, tty: has(r.a, 't', 'tty') });
    r.c.api.create({ apiVersion: 'v1', kind: 'Pod', metadata: { name: copyTo, namespace: r.ns }, spec });
    if (!get(r.a, 'c', 'container')) r.cx.err(`Defaulting debug container name to ${name}.\n`);
    r.c.wake();
    return 0;
  }
  if (target && !pod.spec.containers.some((c: any) => c.name === target)) throw new Stop(`error: container "${target}" not found in pod "${pod.metadata.name}"`);
  if (!get(r.a, 'c', 'container')) r.cx.err(`Defaulting debug container name to ${name}.\n`);
  if (target) r.cx.out(`Targeting container "${target}". If you don't see processes from this container it may be because the container runtime doesn't support this feature.\n`);
  pod.spec.ephemeralContainers = [...(pod.spec.ephemeralContainers ?? []), { name, image, ...(command.length ? { command } : {}), ...(attachTo ? { stdin: true } : {}), ...(has(r.a, 't', 'tty') ? { tty: true } : {}), ...(target ? { targetContainerName: target } : {}), imagePullPolicy: /:latest$|^[^:]*$/.test(image!) ? 'Always' : 'IfNotPresent', resources: {}, terminationMessagePath: '/dev/termination-log', terminationMessagePolicy: 'File' }];
  pod.metadata.resourceVersion = String(++r.c.api.rv);
  r.c.api.changed();
  r.c.wake();
  if (!attachTo) return 0;
  const state = () => pod.status?.ephemeralContainerStatuses?.find((s: any) => s.name === name)?.state;
  const ok = await waitFor(r, () => !!(state()?.running || state()?.terminated), 30_000);
  if (!ok) throw new Stop(`error: timed out waiting for the condition`);
  if (state()?.running) {
    r.cx.err('If you don\'t see a command prompt, try pressing enter.\n');
    openShell(r, pod, name, 'sh');
  } else r.cx.out(r.c.kubelet.rt(pod)?.containers.find((c) => c.spec.name === name)?.log ?? '');
  return 0;
}
