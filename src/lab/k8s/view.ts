// What the learner sees of the pretend cluster: each node is a barge with Pods on
// its deck, the control plane is the harbour tower, and each Service is a beacon.

import type { Tone } from '../../engine/script';
import type { Thing } from '../core/lab';
import type { KubeSim } from './index';
import { nodeStatus, podRows } from './print';
import type { Obj } from './util';

// red is kept for things that are wrong
const PAINTS = ['blue', 'teal', 'plum', 'green', 'sky', 'slate', 'sand', 'orange'];
// the names learners meet most get the calmest colours
const KNOWN: Record<string, string> = { web: 'blue', api: 'teal', db: 'plum', app: 'sky', cache: 'green' };
const hash = (s: string) => [...s].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7);
const short = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** The workload a Pod belongs to, so that its copies share a colour. */
const family = (p: Obj) => p.metadata.labels?.app ?? p.metadata.labels?.run ?? p.metadata.ownerReferences?.[0]?.name.replace(/-[a-z0-9]{8,10}$/, '') ?? p.metadata.name;
export const paintFor = (name: string) => KNOWN[name] ?? PAINTS[hash(name) % PAINTS.length];
/** "web-7d9f8c6b5-k2x4q" becomes "web-k2x4q" */
const nick = (p: Obj) => p.metadata.name.replace(/-[a-z0-9]{8,10}(?=-[a-z0-9]{5}$)/, '');

function look(p: Obj): { lamp: string; tag: string; tone: Tone; o: number } {
  const reason = podRows(p).reason;
  const ready = p.status?.conditions?.some((c: any) => c.type === 'Ready' && c.status === 'True');
  if (reason === 'Running') return ready ? { lamp: 'green', tag: '', tone: 'plain', o: 1 } : { lamp: 'yellow', tag: 'Not ready', tone: 'warn', o: 1 };
  if (reason === 'Completed' || reason === 'Succeeded') return { lamp: 'steel', tag: 'Completed', tone: 'plain', o: 0.7 };
  if (reason === 'Terminating') return { lamp: 'steel', tag: 'Terminating', tone: 'plain', o: 0.5 };
  if (/BackOff|Error|Evicted|Failed|OOM|ExitCode/.test(reason)) return { lamp: 'bad', tag: short(reason, 18), tone: 'bad', o: 0.85 };
  return { lamp: 'yellow', tag: short(reason, 18), tone: 'warn', o: 0.8 };
}

const COLS = 3; const PW = 1.35; const PD = 1.05; const GAPX = 0.3; const GAPZ = 0.75;
const MAX = 12;

export function view(sim: KubeSim): Thing[] {
  const { c } = sim; const api = c.api;
  const out: Thing[] = [];
  const pods = api.list('Pod').filter((p) => p.metadata.namespace !== 'kube-system');
  const workers = api.list('Node').filter((n) => !('node-role.kubernetes.io/control-plane' in (n.metadata.labels ?? {})));
  const on = (name: string) => pods.filter((p) => p.spec.nodeName === name).sort((a, b) => family(a).localeCompare(family(b)) || a.metadata.name.localeCompare(b.metadata.name));
  const waiting = pods.filter((p) => !p.spec.nodeName);
  const width = COLS * (PW + GAPX) + 0.5;
  const rows = Math.max(2, ...workers.map((n) => Math.ceil(Math.min(on(n.metadata.name).length, MAX) / COLS)));
  const depth = rows * (PD + GAPZ) + 0.5;
  const span = workers.length * (width + 0.7) - 0.7;
  const left = -span / 2;

  const podThing = (p: Obj, id: string, at: [number, number, number], parent?: string) => {
    const l = look(p);
    const running = (p.status?.containerStatuses ?? []).map((s: any) => !!s.state?.running);
    out.push({ id, kind: 'pod', at, opts: { paint: paintFor(family(p)), boxes: Math.min(3, p.spec.containers.length), ...(parent ? { in: parent } : {}) }, state: { text: short(nick(p), 16), lamp: l.lamp, tag: l.tag, tone: l.tone, o: l.o, spin: running.some(Boolean) ? 1 : 0 } });
  };
  workers.forEach((n, i) => {
    const name = n.metadata.name; const x = left + i * (width + 0.7) + width / 2;
    const status = nodeStatus(n);
    const down = status.startsWith('NotReady'); const cordoned = !!n.spec.unschedulable;
    out.push({ id: `node:${name}`, kind: 'ship', at: [x, 0, 0], opts: { w: width, d: depth, paint: down ? 'ink' : cordoned ? 'sand' : 'steel' }, state: { text: name, tag: down ? 'NotReady' : cordoned ? 'Cordoned' : c.stopped.has(name) ? 'Switched off' : '', tone: down || c.stopped.has(name) ? 'bad' : 'warn' } });
    const list = on(name);
    list.slice(0, MAX).forEach((p, k) => {
      const col = k % COLS; const row = Math.floor(k / COLS);
      podThing(p, `pod:${p.metadata.uid}`, [x - width / 2 + 0.4 + PW / 2 + col * (PW + GAPX), 0, -depth / 2 + 0.35 + PD / 2 + row * (PD + GAPZ)]);
    });
    if (list.length > MAX) out.push({ id: `more:${name}`, kind: 'block', at: [x, 0, depth / 2 - 0.35], opts: { w: 1.9, h: 0.35, d: 0.5, paint: 'slate' }, state: { text: `+${list.length - MAX} more` } });
  });

  // the control plane watches over everything from the quay
  out.push({ id: 'control', kind: 'tower', at: [left - 2.4, 0, -depth / 2 + 0.8], opts: { paint: 'blue' }, state: { text: 'control plane' } });

  if (waiting.length) {
    const w = Math.min(waiting.length, 6) * (PW + GAPX) + 0.4;
    out.push({ id: 'queue', kind: 'zone', at: [left + w / 2, 0.02, depth / 2 + 1.25], opts: { w, d: PD + 0.6, paint: 'yellow', text: 'waiting for a node', size: 0.24 } });
    waiting.slice(0, 6).forEach((p, k) => podThing(p, `pod:${p.metadata.uid}`, [left + 0.35 + PW / 2 + k * (PW + GAPX), 0.06, depth / 2 + 1.2]));
  }

  const services = api.list('Service').filter((s) => s.metadata.namespace !== 'kube-system' && !(s.metadata.name === 'kubernetes' && s.metadata.namespace === 'default')).slice(0, 5);
  let wires = 0;
  services.forEach((s, i) => {
    const x = (i - (services.length - 1) / 2) * 2.4;
    const port = s.spec.ports?.[0];
    out.push({ id: `svc:${s.metadata.uid}`, kind: 'beacon', at: [x, 0, -depth / 2 - 1.5], opts: { paint: paintFor(s.spec.selector?.app ?? s.metadata.name) }, state: { text: short(s.metadata.name, 16), sub: s.spec.type === 'ExternalName' ? 'ExternalName' : port ? `${s.spec.type === 'NodePort' || s.spec.type === 'LoadBalancer' ? port.nodePort ?? port.port : port.port}` : '', lamp: c.net.endpoints(s).length ? 'yellow' : 'steel' } });
    for (const p of c.net.endpoints(s)) if (wires < 12 && out.some((t) => t.id === `pod:${p.metadata.uid}`)) { wires++; out.push({ id: `wire:${s.metadata.uid}:${p.metadata.uid}`, kind: 'wire', at: [0, 0, 0], opts: { arc: 0.9, r: 0.025, paint: paintFor(s.spec.selector?.app ?? s.metadata.name) }, from: `svc:${s.metadata.uid}`, to: `pod:${p.metadata.uid}` }); }
  });

  const claims = api.list('PersistentVolumeClaim').slice(0, 5);
  claims.forEach((v, i) => {
    const x = span / 2 - 0.6 - i * 1.5;
    out.push({ id: `pvc:${v.metadata.uid}`, kind: 'drum', at: [x, 0, depth / 2 + 1.3], opts: { paint: v.status?.phase === 'Bound' ? 'green' : 'steel', s: 0.8 }, state: { text: short(v.metadata.name, 14) } });
    for (const p of pods) if (p.spec.volumes?.some((q: any) => q.persistentVolumeClaim?.claimName === v.metadata.name) && out.some((t) => t.id === `pod:${p.metadata.uid}`)) out.push({ id: `wire:${p.metadata.uid}:${v.metadata.uid}`, kind: 'wire', at: [0, 0, 0], opts: { arc: 0.6, r: 0.03, paint: 'green' }, from: `pod:${p.metadata.uid}`, to: `pvc:${v.metadata.uid}` });
  });

  const line = sim.lastLine ?? '';
  out.push({ id: 'laptop', kind: 'terminal', at: [left - 2.6, 0, depth / 2], opts: { w: 2.8, h: 1.7 }, state: { text: line ? `$ ${short(line, 44).replace(/(.{20,24}) /, '$1 \\\n  ')}` : '$ ' } });
  if (sim.page.url) out.push({ id: 'browser', kind: 'browser', at: [span / 2 + 2, 0, depth / 2 - 0.4], opts: { w: 2.4, h: 1.5 }, state: { sub: sim.page.url, text: ` ${sim.page.title}` } });
  return out;
}
