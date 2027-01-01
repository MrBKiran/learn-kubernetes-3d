// Day-to-day operations: scale, expose, label, taint, drain, set and rollout.

import { templateOf } from './api';
import { get, has } from './args';
import { fetch, filter, printAs, refs, resource, shortName, Stop, type Run } from './base';
import { budgetState } from './controllers';
import { labelsOf } from './generate';
import { describe } from './print';
import { must } from './rbac';
import { fullName, type Res } from './resources';
import { rolloutStatus, waitFor, duration } from './session';
import { copy, sameJSON, selects, table, type Obj } from './util';
import { dryRunOf, fromFiles } from './write';

const REV = 'deployment.kubernetes.io/revision';
const suffix = (d: string) => (d === 'client' ? ' (dry run)' : d === 'server' ? ' (server dry run)' : '');

/** The objects named on the line, by -f, or chosen by -l or --all. */
function chosen(r: Run, words: string[], verb = 'patch'): { res: Res; obj: Obj }[] {
  const sources = fromFiles(r);
  if (sources) return sources.map(({ obj }) => { const res = r.c.api.resOf(obj); return { res, obj: fetch(r, res, obj.metadata.name, verb) }; });
  const wanted = refs(r, words);
  if (!wanted.length) throw new Stop('error: one or more resources must be specified as <resource> <name> or <resource>/<name>');
  const out: { res: Res; obj: Obj }[] = [];
  for (const w of wanted) {
    if (w.name) { must(r.c.api, r.user, verb, w.res, r.ns, w.name); out.push({ res: w.res, obj: r.c.api.must(w.res.kind, w.res.namespaced ? r.ns : undefined, w.name) }); continue; }
    if (!has(r.a, 'all') && get(r.a, 'l', 'selector') === undefined) throw new Stop('error: resource(s) were provided, but no name was specified');
    must(r.c.api, r.user, verb, w.res, r.allNs ? undefined : r.ns);
    for (const obj of filter(r, r.c.api.list(w.res.kind, r.allNs || !w.res.namespaced ? undefined : r.ns))) out.push({ res: w.res, obj });
  }
  return out;
}

/** Saves a changed copy and says so. */
function save(r: Run, res: Res, next: Obj, word: string) {
  const dry = dryRunOf(r);
  const done = r.c.api.update(next, { dryRun: !!dry });
  for (const w of r.c.api.warnings.splice(0)) r.cx.err(`${w.replace(/\n$/, '')}\n`);
  if (get(r.a, 'o', 'output')) printAs(r, [done.obj], true);
  else r.cx.out(`${shortName(res, next)} ${word}${suffix(dry)}\n`);
  r.c.wake();
}

// ---------------------------------------------------------------- scale

export function scale(r: Run) {
  const replicas = get(r.a, 'replicas');
  if (replicas === undefined) throw new Stop('error: The --replicas=COUNT flag is required, and COUNT must be greater than or equal to 0');
  const n = Number(replicas);
  if (!Number.isInteger(n) || n < 0) throw new Stop(`error: invalid argument "${replicas}" for "--replicas" flag: strconv.ParseInt: parsing "${replicas}": invalid syntax`);
  const current = get(r.a, 'current-replicas');
  for (const { res, obj } of chosen(r, r.a.pos.slice(1))) {
    if (!['Deployment', 'ReplicaSet', 'StatefulSet'].includes(res.kind)) throw new Stop(`Error from server (NotFound): the server could not find the requested resource`);
    if (current !== undefined && obj.spec.replicas !== Number(current)) throw new Stop(`error: Expected replicas to be ${current}, was ${obj.spec.replicas}`);
    must(r.c.api, r.user, 'patch', res, r.ns, obj.metadata.name, 'scale');
    const next = copy(obj); next.spec.replicas = n;
    save(r, res, next, 'scaled');
  }
  return 0;
}

export function autoscale(r: Run) {
  const max = Number(get(r.a, 'max') ?? NaN);
  if (!Number.isInteger(max) || max < 1) throw new Stop('error: --max=MAXPODS is required and must be at least 1');
  const min = get(r.a, 'min') !== undefined ? Number(get(r.a, 'min')) : 1;
  if (max < min) throw new Stop('error: --max=MAXPODS must be larger or equal to --min=MINPODS');
  const percent = get(r.a, 'cpu-percent');
  if (percent !== undefined) r.cx.err('Flag --cpu-percent has been deprecated, Use --cpu with percentage or resource quantity format (e.g., \'70%\' for utilization or \'500m\' for milliCPU).\n');
  const cpu = get(r.a, 'cpu') ?? (percent !== undefined ? `${percent}%` : '80%');
  for (const { res, obj } of chosen(r, r.a.pos.slice(1), 'get')) {
    if (!['Deployment', 'ReplicaSet', 'StatefulSet'].includes(res.kind)) throw new Stop(`error: cannot autoscale a ${res.kind}`);
    const target = cpu.endsWith('%') ? { type: 'Utilization', averageUtilization: Number(cpu.slice(0, -1)) } : { type: 'AverageValue', averageValue: cpu };
    const hpa: Obj = { apiVersion: 'autoscaling/v2', kind: 'HorizontalPodAutoscaler', metadata: { name: get(r.a, 'name') ?? obj.metadata.name, namespace: r.ns }, spec: { maxReplicas: max, metrics: [{ resource: { name: 'cpu', target }, type: 'Resource' }], minReplicas: min, scaleTargetRef: { apiVersion: `${res.group}/${res.version}`, kind: res.kind, name: obj.metadata.name } } };
    const dry = dryRunOf(r);
    must(r.c.api, r.user, 'create', resource(r, 'horizontalpodautoscalers'), r.ns);
    const made = dry === 'client' ? hpa : r.c.api.create(hpa, { dryRun: dry === 'server' });
    if (get(r.a, 'o', 'output')) printAs(r, [made], true);
    else r.cx.out(`horizontalpodautoscaler.autoscaling/${made.metadata.name} autoscaled${suffix(dry)}\n`);
  }
  r.c.wake();
  return 0;
}

// ---------------------------------------------------------------- expose

export function expose(r: Run) {
  for (const { res, obj } of chosen(r, r.a.pos.slice(1), 'get')) {
    let selector: Record<string, string> | undefined;
    if (res.kind === 'Pod') selector = obj.metadata.labels;
    else if (res.kind === 'Service') selector = obj.spec.selector;
    else if (res.kind === 'Deployment' || res.kind === 'ReplicaSet') selector = obj.spec.selector.matchLabels;
    else throw new Stop(`error: cannot expose a ${res.kind}`);
    if (!selector || !Object.keys(selector).length) throw new Stop(`error: couldn't retrieve selectors via --selector flag or introspection: the object has no labels and cannot be exposed`);
    const picked = get(r.a, 'selector', 'l'); if (picked) selector = Object.fromEntries(picked.split(',').map((x) => x.split('=') as [string, string]));
    const template = res.kind === 'Pod' ? obj.spec : obj.spec.template?.spec;
    const declared: any[] = (template?.containers ?? []).flatMap((c: any) => c.ports ?? []);
    const ports = get(r.a, 'port') !== undefined ? [Number(get(r.a, 'port'))] : res.kind === 'Service' ? obj.spec.ports.map((p: any) => p.port) : declared.map((p) => p.containerPort);
    if (!ports.length) throw new Stop(`error: couldn't find port via --port flag or introspection`);
    const target = get(r.a, 'target-port');
    const type = get(r.a, 'type') ?? 'ClusterIP';
    if (!['ClusterIP', 'NodePort', 'LoadBalancer', 'ExternalName'].includes(type)) throw new Stop(`Error from server (Invalid): spec.type: Unsupported value: "${type}": supported values: "ClusterIP", "ExternalName", "LoadBalancer", "NodePort"`);
    const protocol = get(r.a, 'protocol') ?? 'TCP';
    const svc: Obj = { apiVersion: 'v1', kind: 'Service', metadata: { name: get(r.a, 'name') ?? obj.metadata.name, namespace: r.ns, ...(labelsOf({ ...r, a: { ...r.a, flags: new Map([...r.a.flags].filter(([k]) => k !== 'l')) } }) ? { labels: labelsOf({ ...r, a: { ...r.a, flags: new Map([...r.a.flags].filter(([k]) => k !== 'l')) } }) } : obj.metadata.labels ? { labels: { ...obj.metadata.labels } } : {}) }, spec: { ports: ports.map((p: number, i: number) => ({ ...(ports.length > 1 ? { name: `port-${i + 1}` } : {}), port: p, protocol, targetPort: target === undefined ? p : /^\d+$/.test(target) ? Number(target) : target })), selector, ...(get(r.a, 'type') ? { type } : {}), ...(get(r.a, 'cluster-ip') !== undefined ? { clusterIP: get(r.a, 'cluster-ip') } : {}) } };
    const dry = dryRunOf(r);
    must(r.c.api, r.user, 'create', resource(r, 'services'), r.ns);
    const made = dry === 'client' ? svc : r.c.api.create(svc, { dryRun: dry === 'server' });
    if (get(r.a, 'o', 'output')) printAs(r, [made], true);
    else r.cx.out(`service/${made.metadata.name} exposed${suffix(dry)}\n`);
  }
  r.c.wake();
  return 0;
}

// ---------------------------------------------------------------- label, annotate, taint

const LABEL_VALUE = /^([A-Za-z0-9]([-A-Za-z0-9_.]{0,61}[A-Za-z0-9])?)?$/;

export function label(r: Run, what: 'labels' | 'annotations') {
  const words = r.a.pos.slice(1);
  const pairs = words.filter((w) => /=|-$/.test(w) && !w.includes('/') || /^[\w./-]+=/.test(w));
  const names = words.filter((w) => !pairs.includes(w));
  if (!pairs.length) throw new Stop(`error: at least one ${what === 'labels' ? 'label' : 'annotation'} update is required`);
  const verb = what === 'labels' ? 'labeled' : 'annotated';
  let code = 0;
  for (const { res, obj } of chosen(r, names)) {
    const next = copy(obj);
    const map: Record<string, string> = { ...(next.metadata[what] as Record<string, string> | undefined) };
    let added = false, removed = false, refused = false;
    for (const p of pairs) {
      const i = p.indexOf('=');
      if (i < 0) { const k = p.slice(0, -1); if (k in map) { delete map[k]; removed = true; } else r.cx.err(`label "${k}" not found.\n`); continue; }
      const k = p.slice(0, i); const v = p.slice(i + 1);
      if (what === 'labels' && !LABEL_VALUE.test(v)) throw new Stop(`error: invalid label value: "${p}": a valid label must be an empty string or consist of alphanumeric characters, '-', '_' or '.', and must start and end with an alphanumeric character (e.g. 'MyValue',  or 'my_value',  or '12345', regex used for validation is '(([A-Za-z0-9][-A-Za-z0-9_.]*)?[A-Za-z0-9])?')`);
      if (k in map && map[k] !== v && !has(r.a, 'overwrite')) { r.cx.err(what === 'labels' ? `'${k}' already has a value (${map[k]}), and --overwrite is false\n` : `error: --overwrite is false but found the following declared annotation(s): '${k}' already has a value (${map[k]})\n`); refused = true; break; }
      if (map[k] !== v) added = true;
      map[k] = v;
    }
    if (refused) { code = 1; continue; }
    if (has(r.a, 'list')) { r.cx.out(Object.entries(map).map(([k, v]) => `${k}=${v}\n`).join('')); continue; }
    if (!added && !removed) { r.cx.out(`${shortName(res, obj)} not ${verb}\n`); continue; }
    next.metadata[what] = map as any;
    const dry = dryRunOf(r);
    // labels may change on anything, even where the rest of the object may not
    if (!dry) { obj.metadata[what] = map as any; obj.metadata.resourceVersion = String(++r.c.api.rv); r.c.api.changed(); }
    r.cx.out(`${shortName(res, obj)} ${removed && !added ? `un${verb}` : verb}${suffix(dry)}\n`);
  }
  r.c.wake();
  return code;
}

export function taint(r: Run) {
  const words = r.a.pos.slice(1);
  if (!/^(no|nodes?)$/.test(words[0] ?? '') && !words[0]?.startsWith('node/')) throw new Stop('error: invalid resource type: taints can only be added to nodes (kubectl taint nodes NAME key=value:Effect)');
  const taints = words.filter((w) => /:|-$|=/.test(w) && !/^node\//.test(w) && !/^kind-[\w-]+$/.test(w));
  const names = words[0].startsWith('node/') ? words.filter((w) => w.startsWith('node/')).map((w) => w.slice(5)) : words.slice(1).filter((w) => !taints.includes(w));
  const res = resource(r, 'nodes');
  if (!taints.length) throw new Stop('error: at least one taint update is required');
  const targets = has(r.a, 'all') || get(r.a, 'l', 'selector') !== undefined ? filter(r, r.c.api.list('Node')) : names.map((n) => fetch(r, res, n));
  for (const node of targets) {
    must(r.c.api, r.user, 'patch', res, undefined, node.metadata.name);
    let list: any[] = [...(node.spec.taints ?? [])];
    let added = false, removed = false;
    for (const t of taints) {
      if (t.endsWith('-')) {
        const [key, effect] = t.slice(0, -1).split(':');
        const k = key.split('=')[0];
        const left = list.filter((x) => !(x.key === k && (!effect || x.effect === effect)));
        if (left.length === list.length) throw new Stop(`error: taint "${t.slice(0, -1)}" not found`);
        list = left; removed = true; continue;
      }
      const m = t.match(/^([\w./-]+)(?:=([\w.-]*))?:(\w+)$/);
      if (!m) throw new Stop(`error: invalid taint spec: ${t}`);
      const [, key, value, effect] = m;
      if (!['NoSchedule', 'PreferNoSchedule', 'NoExecute'].includes(effect)) throw new Stop(`error: invalid taint effect: ${effect}, unsupported taint effect`);
      const old = list.find((x) => x.key === key && x.effect === effect);
      if (old && !has(r.a, 'overwrite')) { if ((old.value ?? '') === (value ?? '')) continue; throw new Stop(`error: Node ${node.metadata.name} already has dedicated taint(s) with same effect(s) and --overwrite is false`); }
      list = list.filter((x) => x !== old);
      list.push({ effect, key, ...(value !== undefined ? { value } : {}), ...(effect === 'NoExecute' ? { timeAdded: new Date(r.c.clock.now()).toISOString() } : {}) });
      added = true;
    }
    const dry = dryRunOf(r);
    if (!dry) { if (list.length) node.spec.taints = list; else delete node.spec.taints; node.metadata.resourceVersion = String(++r.c.api.rv); r.c.api.changed(); }
    r.cx.out(`node/${node.metadata.name} ${removed && !added ? 'untainted' : added && !removed ? 'tainted' : added ? 'modified' : 'unchanged'}${suffix(dry)}\n`);
  }
  r.c.wake();
  return 0;
}

// ---------------------------------------------------------------- cordon, drain

const nodesNamed = (r: Run) => {
  const names = r.a.pos.slice(1).map((n) => n.replace(/^nodes?\//, ''));
  if (get(r.a, 'l', 'selector') !== undefined) return filter(r, r.c.api.list('Node'));
  if (!names.length) throw new Stop(`error: USAGE: ${r.a.pos[0]} NODE [flags]\nSee 'kubectl ${r.a.pos[0]} -h' for help and examples`);
  return names.map((n) => fetch(r, resource(r, 'nodes'), n));
};

function setCordon(r: Run, node: Obj, on: boolean) {
  must(r.c.api, r.user, 'patch', resource(r, 'nodes'), undefined, node.metadata.name);
  if (!!node.spec.unschedulable === on) { r.cx.out(`node/${node.metadata.name} already ${on ? 'cordoned' : 'uncordoned'}\n`); return; }
  if (on) node.spec.unschedulable = true; else delete node.spec.unschedulable;
  node.metadata.resourceVersion = String(++r.c.api.rv); r.c.api.changed(); r.c.wake();
  r.cx.out(`node/${node.metadata.name} ${on ? 'cordoned' : 'uncordoned'}\n`);
}

export function cordon(r: Run, on: boolean) {
  for (const n of nodesNamed(r)) setCordon(r, n, on);
  return 0;
}

export async function drain(r: Run) {
  const nodes = nodesNamed(r);
  const limit = duration(get(r.a, 'timeout'), 0) || 120_000;
  for (const node of nodes) {
    const name = node.metadata.name;
    setCordon(r, node, true);
    const pods = r.c.api.list('Pod').filter((p) => p.spec.nodeName === name && (get(r.a, 'pod-selector') === undefined || selects({ matchLabels: Object.fromEntries(get(r.a, 'pod-selector')!.split(',').map((x) => x.split('='))) }, p.metadata.labels)));
    const ref = (p: Obj) => `${p.metadata.namespace}/${p.metadata.name}`;
    const done = (p: Obj) => ['Succeeded', 'Failed'].includes(p.status?.phase);
    const mirror = (p: Obj) => !!p.metadata.annotations?.['kubernetes.io/config.mirror'] && !p.metadata.ownerReferences?.some((o) => o.kind === 'DaemonSet');
    const daemon = (p: Obj) => !!p.metadata.ownerReferences?.some((o) => o.kind === 'DaemonSet');
    const problems: string[] = [];
    const daemons = pods.filter(daemon);
    if (daemons.length && !has(r.a, 'ignore-daemonsets')) problems.push(`cannot delete DaemonSet-managed Pods (use --ignore-daemonsets to ignore): ${daemons.map(ref).join(', ')}`);
    const bare = pods.filter((p) => !mirror(p) && !done(p) && !p.metadata.ownerReferences?.some((o) => o.controller));
    if (bare.length && !has(r.a, 'force')) problems.push(`cannot delete Pods that declare no controller (use --force to override): ${bare.map(ref).join(', ')}`);
    const local = pods.filter((p) => !daemon(p) && !mirror(p) && !done(p) && p.spec.volumes?.some((v: any) => v.emptyDir));
    if (local.length && !has(r.a, 'delete-emptydir-data')) problems.push(`cannot delete Pods with local storage (use --delete-emptydir-data to override): ${local.map(ref).join(', ')}`);
    if (problems.length) {
      throw new Stop(`error: unable to drain node "${name}" due to error: ${problems.join(', ')}, continuing command...\nThere are pending nodes to be drained:\n ${name}\n${problems.join('\n')}`);
    }
    if (daemons.length) r.cx.err(`Warning: ignoring DaemonSet-managed Pods: ${daemons.map(ref).join(', ')}\n`);
    if (bare.length) r.cx.err(`Warning: deleting Pods that declare no controller: ${bare.map(ref).join(', ')}\n`);
    let pending = pods.filter((p) => !daemon(p) && !mirror(p));
    if (dryRunOf(r)) { for (const p of pending) r.cx.out(`evicting pod ${ref(p)} (dry run)\n`); r.cx.out(`node/${name} drained (dry run)\n`); continue; }
    const going: Obj[] = [];
    const end = r.c.clock.now() + limit;
    let told = 0;
    for (;;) {
      const blocked: Obj[] = [];
      for (const p of pending) {
        if (r.c.api.get('Pod', p.metadata.namespace, p.metadata.name)?.metadata.uid !== p.metadata.uid) continue;
        const budgets = r.c.api.list('PodDisruptionBudget', p.metadata.namespace).filter((b) => selects(b.spec.selector, p.metadata.labels));
        const stop = !done(p) && budgets.some((b) => budgetState(r.c, b).disruptionsAllowed < 1);
        if (!told) r.cx.out(`evicting pod ${ref(p)}\n`);
        if (stop) { r.cx.err(`error when evicting pods/"${p.metadata.name}" -n "${p.metadata.namespace}" (will retry after 5s): Cannot evict pod as it would violate the pod's disruption budget.\n`); blocked.push(p); continue; }
        r.c.api.delete(p);
        r.c.api.event(p, 'Normal', 'Evicted', 'Evicted by kubectl drain', 'eviction-api');
        going.push(p);
        // a budget counts the Pod that just left
        r.c.pass();
      }
      told++;
      r.c.wake();
      await waitFor(r, () => going.every((p) => r.c.api.get('Pod', p.metadata.namespace, p.metadata.name)?.metadata.uid !== p.metadata.uid), 60_000);
      for (const p of going.splice(0)) r.cx.out(`pod/${p.metadata.name} evicted\n`);
      pending = blocked;
      if (!pending.length) break;
      if (r.cx.sh.stopped) return 130;
      if (r.c.clock.now() >= end) throw new Stop(`error: unable to drain node "${name}" due to error: error when evicting pods/"${pending[0].metadata.name}" -n "${pending[0].metadata.namespace}": global timeout reached: ${limit / 1000}s, continuing command...\nThere are pending nodes to be drained:\n ${name}`);
      await r.cx.sleep(5000);
      for (const p of pending) r.cx.out(`evicting pod ${ref(p)}\n`);
    }
    r.cx.out(`node/${name} drained\n`);
  }
  return 0;
}

// ---------------------------------------------------------------- set

export function set(r: Run) {
  const [, what, ...rest] = r.a.pos;
  const assigns = rest.filter((w) => !w.includes('/') && /=|-$/.test(w) || /^[\w*.-]+=/.test(w));
  const names = rest.filter((w) => !assigns.includes(w));
  if (what === 'selector') throw new Stop('This lab does not simulate "kubectl set selector". Change the selector in the manifest and apply it.');
  if (!['image', 'env', 'resources', 'serviceaccount', 'sa'].includes(what)) throw new Stop(`error: unknown command "${what ?? ''}" for "kubectl set"\nThis lab sets: image, env, resources and serviceaccount.`);
  const sa = what === 'serviceaccount' || what === 'sa' ? names.pop() : undefined;
  if ((what === 'serviceaccount' || what === 'sa') && !sa) throw new Stop('error: serviceaccount is required');
  for (const { res, obj } of chosen(r, names)) {
    const next = copy(obj);
    const t = templateOf(next);
    if (!t?.spec) throw new Stop(`error: ${res.kind.toLowerCase()} does not have a pod template`);
    const containers: any[] = t.spec.containers;
    const picked = get(r.a, 'c', 'containers', 'container') ?? '*';
    const targets = containers.filter((c) => picked === '*' || c.name === picked);
    if (what === 'image') {
      if (!assigns.length) throw new Stop('error: at least one image update is required');
      for (const a of assigns) {
        const i = a.indexOf('='); const name = a.slice(0, i); const image = a.slice(i + 1);
        const hit = [...containers, ...(t.spec.initContainers ?? [])].filter((c) => name === '*' || c.name === name);
        if (!hit.length) throw new Stop(`error: unable to find container named "${name}"`);
        for (const c of hit) c.image = image;
      }
      if (sameJSON(obj, next)) continue;
      save(r, res, next, 'image updated');
    } else if (what === 'env') {
      if (has(r.a, 'list')) { for (const c of targets) r.cx.out(`# ${res.kind} ${obj.metadata.name}, container ${c.name}\n${(c.env ?? []).map((e: any) => (e.valueFrom ? `# ${e.name} from ${e.valueFrom.configMapKeyRef ? `configmap ${e.valueFrom.configMapKeyRef.name}, key ${e.valueFrom.configMapKeyRef.key}` : e.valueFrom.secretKeyRef ? `secret ${e.valueFrom.secretKeyRef.name}, key ${e.valueFrom.secretKeyRef.key}` : 'the pod'}\n` : `${e.name}=${e.value ?? ''}\n`)).join('')}`); continue; }
      const from = get(r.a, 'from');
      for (const c of targets) {
        if (from) {
          const [kind, name] = from.split('/');
          const secret = /^secrets?$/.test(kind);
          const source = fetch(r, resource(r, secret ? 'secrets' : 'configmaps'), name);
          const prefix = get(r.a, 'prefix') ?? '';
          for (const key of Object.keys(source.data ?? {})) { const env = `${prefix}${key}`.toUpperCase().replace(/[^A-Z0-9_]/g, '_'); c.env = [...(c.env ?? []).filter((e: any) => e.name !== env), { name: env, valueFrom: { [secret ? 'secretKeyRef' : 'configMapKeyRef']: { key, name } } }]; }
        }
        for (const a of assigns) {
          const i = a.indexOf('=');
          if (i < 0) { c.env = (c.env ?? []).filter((e: any) => e.name !== a.slice(0, -1)); continue; }
          const name = a.slice(0, i); const entry = { name, value: a.slice(i + 1) };
          const at = (c.env ?? []).findIndex((e: any) => e.name === name);
          c.env = [...(c.env ?? [])]; if (at >= 0) c.env[at] = entry; else c.env.push(entry);
        }
        if (c.env && !c.env.length) delete c.env;
      }
      if (sameJSON(obj, next)) continue;
      save(r, res, next, 'env updated');
    } else if (what === 'resources') {
      const lists = (text: string | undefined) => (text ? Object.fromEntries(text.split(',').map((x) => x.split('=') as [string, string])) : undefined);
      const limits = lists(get(r.a, 'limits')); const requests = lists(get(r.a, 'requests'));
      if (!limits && !requests) throw new Stop('error: you must specify an update to requests or limits (in the form of --requests/--limits)');
      for (const c of targets) c.resources = { ...c.resources, ...(limits ? { limits: { ...c.resources?.limits, ...limits } } : {}), ...(requests ? { requests: { ...c.resources?.requests, ...requests } } : {}) };
      if (sameJSON(obj, next)) continue;
      save(r, res, next, 'resource requirements updated');
    } else {
      r.c.api.must('ServiceAccount', r.ns, sa!);
      t.spec.serviceAccountName = sa; t.spec.serviceAccount = sa;
      if (sameJSON(obj, next)) continue;
      save(r, res, next, 'serviceaccount updated');
    }
  }
  return 0;
}

// ---------------------------------------------------------------- rollout

interface Revision { n: number; template: any; cause: string }

function revisions(r: Run, o: Obj): Revision[] {
  if (o.kind === 'Deployment') return r.c.api.owned(o, 'ReplicaSet').map((rs) => ({ n: Number(rs.metadata.annotations?.[REV] ?? 0), template: rs.spec.template, cause: rs.metadata.annotations?.['kubernetes.io/change-cause'] ?? '<none>' })).sort((a, b) => a.n - b.n);
  return r.c.api.owned(o, 'ControllerRevision').map((c) => ({ n: c.revision as number, template: c.template, cause: c.metadata.annotations?.['kubernetes.io/change-cause'] ?? '<none>' })).sort((a, b) => a.n - b.n);
}
const bare = (t: any) => { const x = copy(t); delete x.metadata?.labels?.['pod-template-hash']; delete x.metadata?.creationTimestamp; return x; };

export async function rollout(r: Run) {
  const sub = r.a.pos[1];
  const words = r.a.pos.slice(2);
  if (!['status', 'history', 'undo', 'pause', 'resume', 'restart'].includes(sub)) throw new Stop(`error: unknown command "${sub ?? ''}" for "kubectl rollout"\nThe commands are: history, pause, restart, resume, status and undo.`);
  let code = 0;
  const list = chosen(r, words, sub === 'status' || sub === 'history' ? 'get' : 'patch');
  for (const { res, obj } of list) {
    if (!['Deployment', 'StatefulSet', 'DaemonSet'].includes(res.kind)) throw new Stop(`error: ${fullName(res)}s "${obj.metadata.name}" ${sub === 'restart' ? 'restarting' : sub === 'status' ? 'status' : 'rollout'} is not supported`);
    const name = shortName(res, obj);
    if (sub === 'status') { code = await rolloutStatus(r, obj); continue; }
    if (sub === 'history') {
      const all_ = revisions(r, obj);
      const want = get(r.a, 'revision');
      if (want && want !== '0') {
        const rev = all_.find((x) => x.n === Number(want));
        if (!rev) throw new Stop('error: unable to find the specified revision');
        const pod = describe(r.c, { apiVersion: 'v1', kind: 'Pod', metadata: { name: 'x', namespace: r.ns }, spec: { ...rev.template.spec, containers: rev.template.spec.containers } } as Obj);
        const containers = pod.slice(pod.indexOf('Containers:\n'), pod.indexOf('QoS Class:'));
        r.cx.out(`${name} with revision #${want}\nPod Template:\n  Labels:\t${Object.entries(rev.template.metadata.labels ?? {}).map(([k, v]) => `${k}=${v}`).join('\n\t')}\n${containers.replace(/^/gm, '  ').replace(/^ {2}$/gm, '')}\n`);
      } else r.cx.out(`${name} \n${table([['REVISION', 'CHANGE-CAUSE'], ...all_.map((x) => [String(x.n), x.cause])], 2)}\n`);
      continue;
    }
    if (sub === 'pause' || sub === 'resume') {
      if (res.kind !== 'Deployment') throw new Stop(`error: ${fullName(res)}s "${obj.metadata.name}" ${sub === 'pause' ? 'pausing' : 'resuming'} is not supported`);
      if (!!obj.spec.paused === (sub === 'pause')) { r.cx.err(`error: ${fullName(res)} "${obj.metadata.name}" is ${sub === 'pause' ? 'already paused' : 'not paused'}\n`); code = 1; continue; }
      const next = copy(obj); if (sub === 'pause') next.spec.paused = true; else delete next.spec.paused;
      save(r, res, next, sub === 'pause' ? 'paused' : 'resumed');
      continue;
    }
    if (obj.spec.paused) { r.cx.err(sub === 'restart' ? `error: ${fullName(res)}s "${obj.metadata.name}" can't restart paused deployment (run rollout resume first)\n` : `error: you cannot rollback a paused deployment; resume it first with 'kubectl rollout resume deployment/${obj.metadata.name}' and try again\n`); code = 1; continue; }
    if (sub === 'restart') {
      const next = copy(obj);
      next.spec.template.metadata ??= {};
      next.spec.template.metadata.annotations = { ...next.spec.template.metadata.annotations, 'kubectl.kubernetes.io/restartedAt': new Date(r.c.clock.now()).toISOString().replace(/\.\d+Z$/, '+00:00') };
      save(r, res, next, 'restarted');
      continue;
    }
    // undo
    const history = revisions(r, obj);
    const want = Number(get(r.a, 'to-revision') ?? 0);
    const current = history.find((x) => sameJSON(bare(x.template), bare(obj.spec.template)));
    const target = want ? history.find((x) => x.n === want) : [...history].reverse().find((x) => x !== current);
    if (!target) { if (want) throw new Stop(`error: unable to find specified revision ${want} in history`); throw new Stop(`error: no rollout history found for ${res.kind.toLowerCase()} "${obj.metadata.name}"`); }
    if (target === current) { r.cx.out(`${name} skipped rollback (current template already matches revision ${target.n})\n`); continue; }
    const next = copy(obj); next.spec.template = bare(target.template);
    save(r, res, next, 'rolled back');
  }
  return code;
}
