// The kubelet of every node: it starts the containers of the Pods that were given
// to its node, watches them, restarts them and reports what it sees.

import { Files, join, Layered } from '../core/files';
import { Shell, type Command } from '../core/shell';
import type { Cluster } from './cluster';
import { findImage, fullRef, type Image } from './images';
import { containerCommands } from './inside';
import { age, cpu, bytes, iso, unb64, copy, type Obj } from './util';

export interface Proc { stop(): void; ignoresTerm: boolean; sh?: Shell }
export interface Crt {
  spec: any; init: boolean; sidecar: boolean; image: Image | null;
  state: 'waiting' | 'running' | 'terminated'; reason: string; message?: string;
  exitCode?: number; startedAt?: number; finishedAt?: number; restarts: number; ready: boolean; started: boolean;
  last?: { reason: string; exitCode: number; startedAt: number; finishedAt: number; message?: string };
  /** when the next thing happens: a pull ends or a restart is allowed */
  at?: number; pulled: boolean; pullTries: number;
  fs?: Layered; log: string; prevLog: string; proc?: Proc; id: string;
  probe: Record<'liveness' | 'readiness' | 'startup', { next: number; ok: number; bad: number; busy?: boolean }>;
  /** requests served, for logs and for the load a HorizontalPodAutoscaler sees */
  load: number; env: Record<string, string>; killed?: number;
  /** added to a running Pod by kubectl debug */
  ephemeral?: boolean;
}
export interface PodRt {
  uid: string; node: string; ip: string; start: number; containers: Crt[];
  vols: Map<string, { files: Files; ro: boolean; kind: string; source: any; stamp?: string }>;
  dying?: number; restartsDone: number; volumesReady: boolean;
}

const POD_KINDS = ['startup', 'liveness', 'readiness'] as const;

export class Kubelet {
  pods = new Map<string, PodRt>();
  /** images already on each node, so the second start is quick */
  pulled = new Set<string>();
  private ips: Record<string, number> = {};

  constructor(private c: Cluster) {}
  get api() { return this.c.api; }
  now() { return this.c.clock.now(); }
  rt(pod: Obj) { return this.pods.get(pod.metadata.uid!); }

  /** One pass over every Pod. Returns true when something changed. */
  sync(): boolean {
    let changed = false;
    const pods = this.api.list('Pod');
    const seen = new Set(pods.map((p) => p.metadata.uid!));
    for (const [uid, rt] of this.pods) if (!seen.has(uid)) { for (const x of rt.containers) x.proc?.stop(); this.pods.delete(uid); changed = true; }
    for (const p of pods) {
      if (!p.spec.nodeName) continue;
      // The Pods that were there from the start are only for looking at.
      if (p.metadata.annotations?.['kubernetes.io/config.mirror']) {
        if (p.metadata.deletionTimestamp) {
          // a static Pod's mirror comes straight back; the others really go
          if (p.metadata.annotations['kubernetes.io/config.source']) { delete p.metadata.deletionTimestamp; delete p.metadata.deletionGracePeriodSeconds; }
          else this.api.delete(p, { force: true });
          changed = true;
        }
        continue;
      }
      const node = this.api.get('Node', undefined, p.spec.nodeName);
      if (!node || this.c.stopped.has(p.spec.nodeName)) continue;
      if (this.one(p)) changed = true;
    }
    return changed;
  }

  private one(p: Obj): boolean {
    if (['Succeeded', 'Failed'].includes(p.status?.phase) && !p.metadata.deletionTimestamp) return false;
    let rt = this.pods.get(p.metadata.uid!);
    let changed = false;
    if (!rt) {
      const node = p.spec.nodeName; const idx = this.c.nodeIndex(node);
      this.ips[node] = (this.ips[node] ?? 4) + 1;
      const ip = p.spec.hostNetwork ? this.c.nodeIP(node) : `10.244.${idx}.${this.ips[node]}`;
      const make = (spec: any, init: boolean): Crt => ({ spec, init, sidecar: init && spec.restartPolicy === 'Always', image: findImage(spec.image), state: 'waiting', reason: 'ContainerCreating', restarts: 0, ready: false, started: false, pulled: false, pullTries: 0, log: '', prevLog: '', id: this.api.random.hex(64), probe: { liveness: { next: 0, ok: 0, bad: 0 }, readiness: { next: 0, ok: 0, bad: 0 }, startup: { next: 0, ok: 0, bad: 0 } }, load: 0, env: {} });
      rt = { uid: p.metadata.uid!, node, ip, start: this.now(), containers: [...(p.spec.initContainers ?? []).map((s: any) => make(s, true)), ...p.spec.containers.map((s: any) => make(s, false))], vols: new Map(), restartsDone: 0, volumesReady: false };
      this.pods.set(rt.uid, rt);
      if (rt.containers.some((x) => x.init)) for (const x of rt.containers.filter((c) => !c.init)) x.reason = 'PodInitializing';
      changed = true;
    }
    for (const x of rt.containers) x.spec = (x.ephemeral ? p.spec.ephemeralContainers : x.init ? p.spec.initContainers : p.spec.containers).find((s: any) => s.name === x.spec.name) ?? x.spec;
    for (const spec of p.spec.ephemeralContainers ?? []) if (!rt.containers.some((x) => x.ephemeral && x.spec.name === spec.name)) { rt.containers.push({ spec, init: false, sidecar: false, ephemeral: true, image: findImage(spec.image), state: 'waiting', reason: 'ContainerCreating', restarts: 0, ready: false, started: false, pulled: false, pullTries: 0, log: '', prevLog: '', id: this.api.random.hex(64), probe: { liveness: { next: 0, ok: 0, bad: 0 }, readiness: { next: 0, ok: 0, bad: 0 }, startup: { next: 0, ok: 0, bad: 0 } }, load: 0, env: {} }); changed = true; }
    if (p.metadata.deletionTimestamp) return this.terminate(p, rt) || changed;
    if (!rt.volumesReady) { const why = this.volumes(p, rt); if (why) { if (why !== 'wait') { this.api.event(p, 'Warning', 'FailedMount', why, 'kubelet'); } return this.report(p, rt) || changed; } rt.volumesReady = true; changed = true; }
    else this.refreshVolumes(p, rt);
    // init containers one after another, then the others together
    let blocked = false;
    for (const x of rt.containers.filter((c) => c.init)) {
      if (blocked) break;
      if (this.container(p, rt, x)) changed = true;
      if (x.sidecar ? !x.started : !(x.state === 'terminated' && x.exitCode === 0)) blocked = true;
    }
    for (const x of rt.containers.filter((c) => c.ephemeral)) if (this.container(p, rt, x)) changed = true;
    if (!blocked) for (const x of rt.containers.filter((c) => !c.init && !c.ephemeral)) { if (x.reason === 'PodInitializing') x.reason = 'ContainerCreating'; if (this.container(p, rt, x)) changed = true; }
    return this.report(p, rt) || changed;
  }

  /** Builds the volumes. Returns '' when ready, 'wait', or why not. */
  private volumes(p: Obj, rt: PodRt): string {
    const ns = p.metadata.namespace!;
    for (const v of p.spec.volumes ?? []) {
      if (rt.vols.has(v.name)) continue;
      if (v.emptyDir) rt.vols.set(v.name, { files: new Files(), ro: false, kind: 'emptyDir', source: v });
      else if (v.hostPath) rt.vols.set(v.name, { files: this.c.hostDir(rt.node, v.hostPath.path), ro: false, kind: 'hostPath', source: v });
      else if (v.configMap || v.secret || v.downwardAPI || v.projected) {
        const built = this.projected(p, rt, v);
        if (typeof built === 'string') return built;
        rt.vols.set(v.name, { files: built, ro: true, kind: 'projected', source: v, stamp: JSON.stringify(built.all()) });
      } else if (v.persistentVolumeClaim) {
        const claim = this.api.get('PersistentVolumeClaim', ns, v.persistentVolumeClaim.claimName);
        if (!claim || claim.status?.phase !== 'Bound') return 'wait';
        rt.vols.set(v.name, { files: this.c.volumeFiles(claim.spec.volumeName), ro: !!v.persistentVolumeClaim.readOnly, kind: 'pvc', source: v });
      } else if (v.ephemeral) {
        const claim = this.api.get('PersistentVolumeClaim', ns, `${p.metadata.name}-${v.name}`);
        if (!claim || claim.status?.phase !== 'Bound') return 'wait';
        rt.vols.set(v.name, { files: this.c.volumeFiles(claim.spec.volumeName), ro: false, kind: 'pvc', source: v });
      } else rt.vols.set(v.name, { files: new Files(), ro: false, kind: 'other', source: v });
    }
    return '';
  }
  private projected(p: Obj, rt: PodRt, v: any): Files | string {
    const ns = p.metadata.namespace!; const f = new Files();
    const fail = (what: string, name: string) => `MountVolume.SetUp failed for volume "${v.name}" : ${what} "${name}" not found`;
    const from = (kind: 'ConfigMap' | 'Secret', name: string, items: any[] | undefined, optional: boolean, prefix = ''): string => {
      const o = this.api.get(kind, ns, name);
      if (!o) return optional ? '' : fail(kind.toLowerCase(), name);
      const data: Record<string, string> = Object.fromEntries(Object.entries((o.data ?? {}) as Record<string, string>).map(([k, x]) => [k, kind === 'Secret' ? unb64(x) : x]));
      if (items) for (const it of items) { if (data[it.key] === undefined) return optional ? '' : `MountVolume.SetUp failed for volume "${v.name}" : references non-existent ${kind.toLowerCase()} key: ${it.key}`; f.write(`/${prefix}${it.path}`, data[it.key]); }
      else for (const [k, x] of Object.entries(data)) f.write(`/${prefix}${k}`, x);
      return '';
    };
    const down = (items: any[], prefix = '') => { for (const it of items ?? []) f.write(`/${prefix}${it.path}`, String(this.field(p, rt, it.fieldRef?.fieldPath) ?? this.resourceField(p, it.resourceFieldRef) ?? '')); };
    if (v.configMap) return from('ConfigMap', v.configMap.name, v.configMap.items, v.configMap.optional) || f;
    if (v.secret) return from('Secret', v.secret.secretName, v.secret.items, v.secret.optional) || f;
    if (v.downwardAPI) { down(v.downwardAPI.items); return f; }
    for (const s of v.projected.sources ?? []) {
      let why = '';
      if (s.configMap) why = from('ConfigMap', s.configMap.name, s.configMap.items, s.configMap.optional);
      if (s.secret) why = from('Secret', s.secret.name, s.secret.items, s.secret.optional);
      if (s.downwardAPI) down(s.downwardAPI.items);
      if (s.serviceAccountToken) f.write(`/${s.serviceAccountToken.path}`, this.c.token(ns, p.spec.serviceAccountName ?? 'default'));
      if (why) return why;
    }
    return f;
  }
  /** Mounted ConfigMaps and Secrets follow the object a little later. */
  private refreshVolumes(p: Obj, rt: PodRt) {
    for (const [name, vol] of rt.vols) {
      if (vol.kind !== 'projected') continue;
      const built = this.projected(p, rt, vol.source);
      if (typeof built === 'string') continue;
      const stamp = JSON.stringify(built.all());
      if (stamp === vol.stamp) continue;
      vol.stamp = stamp;
      this.c.clock.timer(4000, () => { for (const k of Object.keys(vol.files.all())) vol.files.remove(k); for (const [k, x] of Object.entries(built.all())) vol.files.write(k, x); this.c.wake(); });
      void name;
    }
  }

  private field(p: Obj, rt: PodRt, path?: string): unknown {
    if (!path) return undefined;
    const m = path.match(/^metadata\.(labels|annotations)(?:\['(.+)'\])?$/);
    if (m) { const map = (p.metadata as any)[m[1]] ?? {}; return m[2] ? map[m[2]] ?? '' : Object.entries(map).map(([k, v]) => `${k}="${v}"`).join('\n'); }
    return ({ 'metadata.name': p.metadata.name, 'metadata.namespace': p.metadata.namespace, 'metadata.uid': p.metadata.uid, 'spec.nodeName': p.spec.nodeName, 'spec.serviceAccountName': p.spec.serviceAccountName, 'status.podIP': rt.ip, 'status.hostIP': this.c.nodeIP(rt.node) } as Record<string, unknown>)[path];
  }
  private resourceField(p: Obj, ref: any): string | undefined {
    if (!ref) return undefined;
    const c = p.spec.containers.find((x: any) => x.name === ref.containerName) ?? p.spec.containers[0];
    const [kind, res] = ref.resource.split('.');
    const v = c.resources?.[kind]?.[res] ?? (res === 'cpu' ? '4' : '8131560Ki');
    return String(res === 'cpu' ? Math.ceil(cpu(v) / cpu(ref.divisor ?? '1')) : Math.ceil(bytes(v) / bytes(ref.divisor ?? '1')));
  }

  private environment(p: Obj, rt: PodRt, x: Crt): Record<string, string> | string {
    const ns = p.metadata.namespace!;
    const env: Record<string, string> = { PATH: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin', HOSTNAME: p.metadata.name, HOME: x.image?.user ? '/home/app' : '/root', KUBERNETES_SERVICE_HOST: '10.96.0.1', KUBERNETES_SERVICE_PORT: '443' };
    for (const s of this.api.list('Service', ns)) if (s.spec.clusterIP && s.spec.clusterIP !== 'None') { const key = s.metadata.name.toUpperCase().replace(/[^A-Z0-9]/g, '_'); env[`${key}_SERVICE_HOST`] = s.spec.clusterIP; env[`${key}_SERVICE_PORT`] = String(s.spec.ports?.[0]?.port ?? ''); }
    for (const from of x.spec.envFrom ?? []) {
      const ref = from.configMapRef ?? from.secretRef; const kind = from.configMapRef ? 'ConfigMap' : 'Secret';
      const o = this.api.get(kind, ns, ref.name);
      if (!o) { if (ref.optional) continue; return `${kind.toLowerCase()} "${ref.name}" not found`; }
      for (const [k, v] of Object.entries((o.data ?? {}) as Record<string, string>)) env[`${from.prefix ?? ''}${k}`] = kind === 'Secret' ? unb64(v) : v;
    }
    for (const e of x.spec.env ?? []) {
      const from = e.valueFrom;
      if (!from) { env[e.name] = String(e.value ?? '').replace(/\$\((\w+)\)/g, (m, n) => env[n] ?? m); continue; }
      const key = from.configMapKeyRef ?? from.secretKeyRef;
      if (key) {
        const kind = from.configMapKeyRef ? 'ConfigMap' : 'Secret'; const o = this.api.get(kind, ns, key.name);
        if (!o) { if (key.optional) continue; return `${kind.toLowerCase()} "${key.name}" not found`; }
        if (o.data?.[key.key] === undefined) { if (key.optional) continue; return `couldn't find key ${key.key} in ${kind} ${ns}/${key.name}`; }
        env[e.name] = kind === 'Secret' ? unb64(o.data[key.key]) : o.data[key.key];
      } else env[e.name] = String(this.field(p, rt, from.fieldRef?.fieldPath) ?? this.resourceField(p, from.resourceFieldRef) ?? '');
    }
    return env;
  }

  private filesFor(p: Obj, rt: PodRt, x: Crt): Layered {
    const base = new Files({ '/tmp/': '', '/etc/hostname': `${p.metadata.name}\n`, '/etc/hosts': `127.0.0.1\tlocalhost\n${rt.ip}\t${p.metadata.name}\n`, '/etc/resolv.conf': `search ${p.metadata.namespace}.svc.cluster.local svc.cluster.local cluster.local\nnameserver 10.96.0.10\noptions ndots:5\n`, '/etc/os-release': x.spec.image.includes('alpine') || x.spec.image.startsWith('busybox') ? 'NAME="Alpine Linux"\nID=alpine\n' : 'PRETTY_NAME="Debian GNU/Linux 13 (trixie)"\nID=debian\n', ...(x.image?.files ?? {}) });
    const fs = new Layered(base);
    for (const m of x.spec.volumeMounts ?? []) {
      const vol = rt.vols.get(m.name); if (!vol) continue;
      const sub = m.subPath ?? '';
      fs.mounts.push({ at: join(m.mountPath), to: vol.files, from: join(sub), ro: !!m.readOnly || vol.ro });
    }
    if (p.spec.automountServiceAccountToken !== false && !(x.spec.volumeMounts ?? []).some((m: any) => m.mountPath.startsWith('/var/run/secrets'))) {
      const dir = '/var/run/secrets/kubernetes.io/serviceaccount';
      base.write(`${dir}/token`, this.c.token(p.metadata.namespace!, p.spec.serviceAccountName ?? 'default')); base.write(`${dir}/namespace`, p.metadata.namespace!); base.write(`${dir}/ca.crt`, '(certificate)\n');
    }
    return fs;
  }

  private container(p: Obj, rt: PodRt, x: Crt): boolean {
    const now = this.now(); const name = x.spec.name;
    if (x.state === 'running') return this.probes(p, rt, x);
    if (x.state === 'terminated') {
      const policy = x.ephemeral ? 'Never' : x.sidecar ? 'Always' : x.init ? (p.spec.restartPolicy === 'Never' ? 'Never' : 'OnFailure') : p.spec.restartPolicy;
      if (policy === 'Never' || (policy === 'OnFailure' && x.exitCode === 0)) return false;
      // back-off: 10s, 20s, 40s and so on, at most five minutes
      const wait = x.restarts === 0 ? 0 : Math.min(300_000, 10_000 * 2 ** (x.restarts - 1));
      x.last = { reason: x.reason, exitCode: x.exitCode!, startedAt: x.startedAt!, finishedAt: x.finishedAt!, message: x.message };
      x.state = 'waiting'; x.at = now + wait; x.reason = wait ? 'CrashLoopBackOff' : 'ContainerCreating';
      if (wait) { x.message = `back-off ${wait >= 60_000 ? `${Math.floor(wait / 60000)}m${(wait % 60000) / 1000}s` : `${wait / 1000}s`} restarting failed container=${name} pod=${p.metadata.name}_${p.metadata.namespace}(${p.metadata.uid})`; this.api.event(p, 'Warning', 'BackOff', `Back-off restarting failed container ${name} in pod ${p.metadata.name}_${p.metadata.namespace}(${p.metadata.uid})`, 'kubelet'); }
      x.prevLog = x.log; x.log = ''; x.restarts++; x.pulled = true;
      return true;
    }
    // waiting
    if (x.at !== undefined && now < x.at) { this.c.due(x.at); return false; }
    if (!x.pulled) {
      const key = `${rt.node}|${fullRef(x.spec.image)}`;
      const policy = x.spec.imagePullPolicy;
      if (policy === 'Never' && !this.pulled.has(key)) { if (x.reason !== 'ErrImageNeverPull') { x.reason = 'ErrImageNeverPull'; this.api.event(p, 'Warning', 'ErrImageNeverPull', `Container image "${x.spec.image}" is not present with pull policy of Never`, 'kubelet'); return true; } return false; }
      if (x.at === undefined) {
        const have = this.pulled.has(key) && policy !== 'Always';
        if (have) { this.api.event(p, 'Normal', 'Pulled', `Container image "${x.spec.image}" already present on machine and can be accessed by the pod`, 'kubelet'); x.pulled = true; x.at = now + 300; }
        else { if (x.reason !== 'ImagePullBackOff') this.api.event(p, 'Normal', 'Pulling', `Pulling image "${x.spec.image}"`, 'kubelet'); x.at = now + (this.pulled.has(key) ? 400 : 1400); }
        this.c.due(x.at); return true;
      }
      if (!x.pulled) {
        if (!x.image) {
          if (x.reason !== 'ErrImagePull') {
            x.pullTries++; x.reason = 'ErrImagePull';
            x.message = `failed to pull and unpack image "${fullRef(x.spec.image)}": failed to resolve reference "${fullRef(x.spec.image)}": ${fullRef(x.spec.image)}: not found`;
            this.api.event(p, 'Warning', 'Failed', `Failed to pull image "${x.spec.image}": rpc error: code = NotFound desc = ${x.message}`, 'kubelet');
            this.api.event(p, 'Warning', 'Failed', 'Error: ErrImagePull', 'kubelet');
            x.at = now + 2000; this.c.due(x.at); return true;
          }
          x.reason = 'ImagePullBackOff'; x.message = `Back-off pulling image "${x.spec.image}": ErrImagePull: ${x.message}`;
          this.api.event(p, 'Normal', 'BackOff', `Back-off pulling image "${x.spec.image}"`, 'kubelet'); this.api.event(p, 'Warning', 'Failed', 'Error: ImagePullBackOff', 'kubelet');
          x.at = now + Math.min(300_000, 10_000 * 2 ** x.pullTries); this.c.due(x.at);
          const retry = x.at; this.c.clock.timer(retry - now, () => { if (x.state === 'waiting' && x.at === retry) { x.at = undefined; x.image = findImage(x.spec.image); this.c.wake(); } });
          return true;
        }
        this.api.event(p, 'Normal', 'Pulled', `Successfully pulled image "${x.spec.image}" in ${(0.8 + this.api.random.next()).toFixed(3)}s`, 'kubelet');
        this.pulled.add(key); x.pulled = true;
      }
    }
    const env = this.environment(p, rt, x);
    if (typeof env === 'string') { if (x.reason !== 'CreateContainerConfigError') { x.reason = 'CreateContainerConfigError'; x.message = env; this.api.event(p, 'Warning', 'Failed', `Error: ${env}`, 'kubelet'); x.at = now + 2000; this.c.due(x.at); return true; } x.at = now + 2000; this.c.due(x.at); return false; }
    this.start(p, rt, x, env);
    return true;
  }

  private start(p: Obj, rt: PodRt, x: Crt, env: Record<string, string>) {
    x.env = env; x.state = 'running'; x.reason = ''; x.message = undefined; x.at = undefined; x.startedAt = this.now(); x.exitCode = undefined;
    x.started = !x.spec.startupProbe; x.ready = !x.spec.readinessProbe && x.started; x.id = this.api.random.hex(64); x.load = 0;
    for (const k of POD_KINDS) { const pr = x.spec[`${k}Probe`]; x.probe[k] = { next: this.now() + Math.max(500, (pr?.initialDelaySeconds ?? 0) * 1000), ok: 0, bad: 0 }; }
    if (!x.fs || x.restarts > 0) x.fs = this.filesFor(p, rt, x);
    this.api.event(p, 'Normal', 'Created', `Container created`, 'kubelet');
    this.api.event(p, 'Normal', 'Started', `Container started`, 'kubelet');
    x.proc = this.run(p, rt, x);
    const post = x.spec.lifecycle?.postStart;
    if (post?.exec) void this.exec(p, x, post.exec.command).then((r) => { if (r.code) { this.api.event(p, 'Warning', 'FailedPostStartHook', 'PostStartHook failed', 'kubelet'); this.kill(p, x, 137, 'Error'); this.c.wake(); } });
  }

  /** What runs in the container: its command, or the program of its image. */
  private run(p: Obj, rt: PodRt, x: Crt): Proc {
    const img = x.image!;
    let words: string[] = [...(x.spec.command ?? []), ...(x.spec.args ?? [])].map((w: string) => String(w).replace(/\$\((\w+)\)/g, (m, n) => x.env[n] ?? m));
    const done = (code: number, after = 0) => { const at = x.proc; const finish = () => { if (x.state !== 'running' || x.proc !== at) return; this.kill(p, x, code, code === 0 ? 'Completed' : 'Error'); this.c.wake(); }; this.c.clock.timer(Math.max(after, 250), finish); };
    const isShell = /^(\/bin\/)?(sh|bash)$/.test(words[0] ?? '');
    const program = words.length && !isShell ? words[0].split('/').pop()! : '';
    const serverAnyway = img.kind !== 'shell' && (!words.length || [img.proc, 'nginx', 'redis-server', 'postgres', 'mysqld', 'httpd', 'docker-entrypoint.sh', '/agnhost', 'agnhost', 'apache2', 'fluent-bit'].includes(program) || (!x.spec.command && !isShell));
    const proc: Proc = { stop: () => {}, ignoresTerm: false };
    if (program === 'stress') {
      // stress counts in binary units: 250M is 250 MiB
      const m = (words[words.indexOf('--vm-bytes') + 1] ?? '').match(/^(\d+)([KMG]?)/i);
      const want = m ? +m[1] * 1024 ** ['', 'K', 'M', 'G'].indexOf(m[2].toUpperCase()) : 0;
      const limit = bytes(x.spec.resources?.limits?.memory) || 0;
      x.log += `stress: info: [1] dispatching hogs: 0 cpu, 0 io, 1 vm, 0 hdd\n`;
      x.proc = proc;
      if (limit && want > limit) this.c.clock.timer(900, () => { if (x.state === 'running' && x.proc === proc) { this.kill(p, x, 137, 'OOMKilled'); this.c.wake(); } });
      return proc;
    }
    if (serverAnyway) {
      const need = img.proc === 'postgres' ? ['POSTGRES_PASSWORD', 'POSTGRES_HOST_AUTH_METHOD'] : img.proc === 'mysqld' ? ['MYSQL_ROOT_PASSWORD', 'MYSQL_ALLOW_EMPTY_PASSWORD'] : [];
      if (need.length && !need.some((k) => x.env[k])) {
        x.log += img.proc === 'postgres' ? 'Error: Database is uninitialized and superuser password is not specified.\n       You must specify POSTGRES_PASSWORD to a non-empty value for the\n       superuser. For example, "-e POSTGRES_PASSWORD=password" on "docker run".\n' : '[ERROR] [Entrypoint]: Database is uninitialized and password option is not specified\n    You need to specify one of the following as an environment variable:\n    - MYSQL_ROOT_PASSWORD\n    - MYSQL_ALLOW_EMPTY_PASSWORD\n    - MYSQL_RANDOM_ROOT_PASSWORD\n';
        x.proc = proc; done(1, 600); return proc;
      }
      x.log += banner(img, x, rt);
      return proc;
    }
    // a shell with an open standard input stays up, waiting for what is typed
    if (!words.length) { x.proc = proc; if (!x.spec.stdin) done(0, 400); return proc; }
    const text = isShell ? (words.includes('-c') ? words[words.indexOf('-c') + 1] ?? '' : words.length === 1 ? '' : `sh ${words.slice(1).join(' ')}`) : words.map(quote).join(' ');
    if (!text) { x.proc = proc; if (!x.spec.stdin) done(0, 300); return proc; }
    const sh = this.shell(p, x, true);
    proc.sh = sh;
    proc.ignoresTerm = !/\btrap\b/.test(text);
    let stopped = false;
    proc.stop = () => { stopped = true; sh.interrupt(); };
    x.proc = proc;
    const first = isShell ? '' : words[0];
    if (first && !sh.commands[first] && !sh.o.find?.(first)) {
      x.state = 'terminated'; x.exitCode = 128; x.reason = 'StartError'; x.finishedAt = this.now(); x.startedAt = 0; x.ready = false; x.started = false;
      x.message = `failed to create containerd task: failed to create shim task: OCI runtime create failed: runc create failed: unable to start container process: error during container init: exec: "${first}": executable file not found in $PATH`;
      this.api.event(p, 'Warning', 'Failed', `Error: ${x.message}`, 'kubelet');
      return proc;
    }
    void sh.script(text, (s, kind) => { if (kind !== 'live' && x.proc === proc) x.log = `${x.log}${s}`.slice(-6000); }).then((code) => { if (!stopped && x.proc === proc) done(sh.closed ? sh.code : code); });
    return proc;
  }

  /** A shell inside a container: for its own command, for probes and for kubectl exec. */
  shell(p: Obj, x: Crt, behind: boolean): Shell {
    const rt = this.pods.get(p.metadata.uid!)!;
    const commands: Record<string, Command> = containerCommands(this.c, p, rt, x);
    return new Shell({ fs: x.fs!, clock: this.c.clock, env: x.env, cwd: x.spec.workingDir ?? '/', name: 'sh', behind, commands, may: (path) => (x.fs!.readOnly(path) || x.spec.securityContext?.readOnlyRootFilesystem && !(x.spec.volumeMounts ?? []).some((m: any) => path.startsWith(m.mountPath)) ? 'Read-only file system' : '') });
  }

  /** Runs one command inside a container and collects what it prints. */
  async exec(p: Obj, x: Crt, argv: string[]): Promise<{ code: number; out: string }> {
    if (x.state !== 'running' || !x.fs) return { code: 1, out: '' };
    const sh = this.shell(p, x, true);
    const isShell = /^(\/bin\/)?(sh|bash)$/.test(argv[0] ?? '') && argv[1] === '-c';
    let out = '';
    const code = await sh.script(isShell ? argv[2] ?? '' : argv.map(quote).join(' '), (s, k) => { if (k !== 'live') out += s; });
    return { code, out };
  }

  kill(p: Obj, x: Crt, code: number, reason: string) {
    if (x.state !== 'running') return;
    x.proc?.stop(); x.proc = undefined;
    x.state = 'terminated'; x.exitCode = code; x.reason = reason; x.finishedAt = this.now(); x.ready = false; x.started = false;
    void p;
  }

  private probes(p: Obj, rt: PodRt, x: Crt): boolean {
    let changed = false;
    const now = this.now();
    for (const kind of POD_KINDS) {
      const pr = x.spec[`${kind}Probe`];
      if (!pr) continue;
      if (kind === 'startup' ? x.started : x.spec.startupProbe && !x.started) continue;
      const st = x.probe[kind];
      if (st.busy) continue;
      if (now < st.next) { this.c.due(st.next); continue; }
      st.busy = true; st.next = now + pr.periodSeconds * 1000; this.c.due(st.next);
      const since = x.startedAt;
      void this.tryProbe(p, rt, x, pr).then((why) => {
        st.busy = false;
        if (x.state !== 'running' || x.startedAt !== since) return;
        if (!why) { st.ok++; st.bad = 0; if (st.ok >= pr.successThreshold) { if (kind === 'startup' && !x.started) { x.started = true; x.ready = !x.spec.readinessProbe; this.c.wake(); } if (kind === 'readiness' && !x.ready) { x.ready = true; this.c.wake(); } } return; }
        st.bad++; st.ok = 0;
        this.api.event(p, 'Warning', 'Unhealthy', `${kind[0].toUpperCase()}${kind.slice(1)} probe failed: ${why}`, 'kubelet');
        if (st.bad < pr.failureThreshold) return;
        if (kind === 'readiness') { if (x.ready) { x.ready = false; this.c.wake(); } return; }
        this.api.event(p, 'Normal', 'Killing', `Container ${x.spec.name} failed ${kind} probe, will be restarted`, 'kubelet');
        this.kill(p, x, 137, 'Error'); this.c.wake();
      });
      changed = changed || false;
    }
    return changed;
  }
  private async tryProbe(p: Obj, rt: PodRt, x: Crt, pr: any): Promise<string> {
    const port = (v: unknown) => (typeof v === 'number' ? v : Number(x.spec.ports?.find((q: any) => q.name === v)?.containerPort ?? v));
    if (pr.exec) { const r = await this.exec(p, x, pr.exec.command); return r.code ? r.out.trim() || `command terminated with exit code ${r.code}` : ''; }
    if (pr.httpGet) {
      const n = port(pr.httpGet.port);
      const res = this.c.net.serve(p, n, pr.httpGet.path ?? '/', x.spec.name, true);
      if (!res) return `Get "http://${rt.ip}:${n}${pr.httpGet.path ?? '/'}": dial tcp ${rt.ip}:${n}: connect: connection refused`;
      return res.status >= 400 ? `HTTP probe failed with statuscode: ${res.status}` : '';
    }
    if (pr.tcpSocket) { const n = port(pr.tcpSocket.port); return this.c.net.listening(p, n) ? '' : `dial tcp ${rt.ip}:${n}: connect: connection refused`; }
    if (pr.grpc) return this.c.net.listening(p, pr.grpc.port) ? '' : 'timeout: failed to connect service';
    return '';
  }

  private terminate(p: Obj, rt: PodRt): boolean {
    const now = this.now();
    const grace = (p.metadata.deletionGracePeriodSeconds ?? 30) * 1000;
    if (rt.dying === undefined) {
      rt.dying = now;
      let longest = 600;
      for (const x of rt.containers) {
        if (x.state !== 'running') continue;
        this.api.event(p, 'Normal', 'Killing', `Stopping container ${x.spec.name}`, 'kubelet');
        const pre = x.spec.lifecycle?.preStop;
        let wait = x.proc?.ignoresTerm ? grace : 600;
        if (pre?.exec) { void this.exec(p, x, pre.exec.command); const s = (pre.exec.command.join(' ').match(/sleep (\d+)/) ?? [])[1]; if (s) wait = Math.min(grace, +s * 1000 + 600); }
        if (pre?.sleep) wait = Math.min(grace, pre.sleep.seconds * 1000 + 600);
        longest = Math.max(longest, Math.min(wait, grace || 600));
        x.killed = now + Math.min(wait, grace || 600);
        this.c.clock.timer(x.killed - now, () => { this.kill(p, x, x.proc?.ignoresTerm ? 137 : 0, x.proc?.ignoresTerm ? 'Error' : 'Completed'); this.c.wake(); });
      }
      this.c.clock.timer(longest + 100, () => { if (this.api.get('Pod', p.metadata.namespace, p.metadata.name)?.metadata.uid === p.metadata.uid) { this.api.delete(p, { force: true }); this.c.wake(); } });
      return true;
    }
    return this.report(p, rt);
  }

  /** Writes what the kubelet sees into the Pod's status. */
  private report(p: Obj, rt: PodRt): boolean {
    const now = this.now();
    const inits = rt.containers.filter((c) => c.init); const apps = rt.containers.filter((c) => !c.init && !c.ephemeral); const extra = rt.containers.filter((c) => c.ephemeral);
    const ended = (c: Crt) => c.state === 'terminated' && (p.spec.restartPolicy === 'Never' || (p.spec.restartPolicy === 'OnFailure' && c.exitCode === 0));
    let phase = 'Pending';
    const initDone = inits.every((c) => (c.sidecar ? c.started : c.state === 'terminated' && c.exitCode === 0));
    if (inits.some((c) => !c.sidecar && c.state === 'terminated' && c.exitCode !== 0 && p.spec.restartPolicy === 'Never')) phase = 'Failed';
    else if (apps.every(ended)) phase = apps.every((c) => c.exitCode === 0) ? 'Succeeded' : 'Failed';
    else if (initDone && apps.every((c) => c.state === 'running' || c.restarts > 0 || c.state === 'terminated')) phase = 'Running';
    if (phase === 'Succeeded' || phase === 'Failed') for (const c of inits.filter((x) => x.sidecar)) this.kill(p, c, 0, 'Completed');
    const allReady = phase === 'Running' && apps.every((c) => c.ready) && inits.filter((c) => c.sidecar).every((c) => c.ready) && (p.spec.readinessGates ?? []).every(() => false);
    const state = (c: Crt) => (c.state === 'running' ? { running: { startedAt: iso(c.startedAt!) } } : c.state === 'terminated' ? { terminated: { exitCode: c.exitCode, reason: c.reason, startedAt: iso(c.startedAt || now), finishedAt: iso(c.finishedAt!), ...(c.message ? { message: c.message } : {}) } } : { waiting: { reason: c.reason, ...(c.message ? { message: c.message } : {}) } });
    const one = (c: Crt) => ({ name: c.spec.name, image: fullRef(c.spec.image), imageID: c.pulled && c.image ? `${fullRef(c.spec.image).split(':')[0]}@sha256:${digest(c.spec.image)}` : '', containerID: c.startedAt ? `containerd://${c.id}` : undefined, ready: c.init && !c.sidecar ? c.state === 'terminated' && c.exitCode === 0 : c.ready && c.state === 'running', started: c.state === 'running' && c.started, restartCount: c.restarts, state: state(c), lastState: c.last ? { terminated: { exitCode: c.last.exitCode, reason: c.last.reason, startedAt: iso(c.last.startedAt), finishedAt: iso(c.last.finishedAt) } } : {} });
    const cond = (type: string, on: boolean, extra?: object) => { const old = p.status?.conditions?.find((c: any) => c.type === type); const status = on ? 'True' : 'False'; return { type, status, lastTransitionTime: old?.status === status ? old.lastTransitionTime : iso(now), ...(on ? {} : extra ?? {}) }; };
    const notReady = apps.filter((c) => !c.ready).map((c) => c.spec.name);
    const status = {
      ...p.status,
      phase, hostIP: this.c.nodeIP(rt.node), hostIPs: [{ ip: this.c.nodeIP(rt.node) }], podIP: rt.ip, podIPs: [{ ip: rt.ip }], startTime: iso(rt.start),
      qosClass: qos(p),
      conditions: [cond('PodReadyToStartContainers', rt.volumesReady), cond('Initialized', initDone, { reason: 'ContainersNotInitialized' }), cond('Ready', allReady, { reason: 'ContainersNotReady', message: `containers with unready status: [${notReady.join(' ')}]` }), cond('ContainersReady', allReady, { reason: 'ContainersNotReady', message: `containers with unready status: [${notReady.join(' ')}]` }), cond('PodScheduled', true)],
      initContainerStatuses: inits.length ? inits.map(one) : undefined,
      containerStatuses: apps.map(one),
      ephemeralContainerStatuses: extra.length ? extra.map(one) : undefined,
    };
    const clean = JSON.parse(JSON.stringify(status));
    if (JSON.stringify(clean) === JSON.stringify(p.status)) return false;
    p.status = clean;
    p.metadata.resourceVersion = String(++this.api.rv);
    this.api.changed();
    return true;
  }

  /** What a running Pod uses, for kubectl top and for autoscaling. */
  usage(p: Obj): { cpu: number; memory: number } {
    const rt = this.rt(p); if (!rt) return { cpu: 0, memory: 0 };
    let c = 0; let m = 0;
    for (const x of rt.containers) if (x.state === 'running') {
      const limit = cpu(x.spec.resources?.limits?.cpu) || 4000;
      c += Math.min(limit, 1 + x.load + (x.proc?.sh && /while (true|:)/.test((x.spec.command ?? []).concat(x.spec.args ?? []).join(' ')) ? (/sleep/.test((x.spec.command ?? []).concat(x.spec.args ?? []).join(' ')) ? 3 : limit) : 0));
      m += (x.image?.mem ?? 5) * 1024 ** 2;
    }
    return { cpu: Math.round(c), memory: m };
  }
}

export function qos(p: Obj): 'Guaranteed' | 'Burstable' | 'BestEffort' {
  const cs: any[] = [...(p.spec.initContainers ?? []), ...p.spec.containers];
  if (cs.every((c) => !Object.keys(c.resources?.requests ?? {}).length && !Object.keys(c.resources?.limits ?? {}).length)) return 'BestEffort';
  const g = cs.every((c) => ['cpu', 'memory'].every((k) => { const l = c.resources?.limits?.[k]; const r = c.resources?.requests?.[k] ?? l; const f = k === 'cpu' ? cpu : bytes; return l !== undefined && f(l) === f(r); }));
  return g ? 'Guaranteed' : 'Burstable';
}

export const digest = (s: string) => { let h = 7; let out = ''; for (let i = 0; out.length < 64; i++) { h = (Math.imul(h, 31) + s.charCodeAt(i % s.length) + i) >>> 0; out += h.toString(16).padStart(8, '0'); } return out.slice(0, 64); };
export const quote = (w: string) => (/^[\w./:=@%+,-]+$/.test(w) ? w : `'${w.replace(/'/g, "'\\''")}'`);

function banner(img: Image, x: Crt, rt: PodRt): string {
  const t = new Date(x.startedAt!).toISOString().replace('T', ' ').slice(0, 19);
  const slash = t.replace(/-/g, '/');
  if (img.proc === 'nginx') return `/docker-entrypoint.sh: Configuration complete; ready for start up\n${slash} [notice] 1#1: using the "epoll" event method\n${slash} [notice] 1#1: nginx/1.29.4\n${slash} [notice] 1#1: start worker processes\n`;
  if (img.proc === 'httpd') return `AH00558: httpd: Could not reliably determine the server's fully qualified domain name, using ${rt.ip}. Set the 'ServerName' directive globally to suppress this message\n[${t}] [mpm_event:notice] AH00489: Apache/2.4 configured -- resuming normal operations\n`;
  if (img.proc === 'hello-app') return `${slash} Server listening on port ${x.env.PORT ?? 8080}\n`;
  if (img.proc === 'node') return `Kubernetes Bootcamp App Started At: ${new Date(x.startedAt!).toISOString()} | Running On:  ${x.env.HOSTNAME} \n\n`;
  if (img.proc === 'redis-server') return `1:C ${t} * oO0OoO0OoO0Oo Redis is starting oO0OoO0OoO0Oo\n1:M ${t} * Server initialized\n1:M ${t} * Ready to accept connections tcp\n`;
  if (img.proc === 'postgres') return `${t} UTC [1] LOG:  starting PostgreSQL 18.1\n${t} UTC [1] LOG:  listening on IPv4 address "0.0.0.0", port 5432\n${t} UTC [1] LOG:  database system is ready to accept connections\n`;
  if (img.proc === 'mysqld') return `${t} 0 [System] [MY-010931] [Server] /usr/sbin/mysqld: ready for connections. port: 3306\n`;
  if (img.proc === 'agnhost') return `${slash} Serving on port ${(x.spec.args ?? []).join(' ').match(/--(?:http-)?port=(\d+)/)?.[1] ?? 8080}.\n`;
  if (img.proc === 'fluent-bit') return `Fluent Bit v4.2\n[${slash}] [ info] [input:tail:tail.0] initializing\n[${slash}] [ info] [sp] stream processor started\n`;
  if (img.proc === 'fluentd') return `${t} +0000 [info]: #0 fluentd worker is now running worker=0\n`;
  return '';
}
export { age, copy };
