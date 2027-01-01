// The scheduler: for every Pod without a node, it rules out the nodes that can't
// take it, scores the rest, and binds the Pod to the best one.

import { podAmounts } from './admission';
import type { Cluster } from './cluster';
import { bytes, cpu, selects, type Obj, iso } from './util';

const live = (p: Obj) => !['Succeeded', 'Failed'].includes(p.status?.phase);

export function tolerates(tolerations: any[] = [], taint: { key: string; value?: string; effect: string }) {
  return tolerations.some((t) => (!t.effect || t.effect === taint.effect) && ((t.operator === 'Exists' && (!t.key || t.key === taint.key)) || ((t.operator ?? 'Equal') === 'Equal' && t.key === taint.key && (t.value ?? '') === (taint.value ?? ''))));
}
export function matchesTerm(term: any, node: Obj) {
  return (term.matchExpressions ?? []).every((e: any) => selects({ matchExpressions: [e] }, node.metadata.labels)) && (term.matchFields ?? []).every((f: any) => f.values.includes(node.metadata.name));
}
const requiredAffinity = (p: Obj) => p.spec.affinity?.nodeAffinity?.requiredDuringSchedulingIgnoredDuringExecution?.nodeSelectorTerms as any[] | undefined;

/** Which of the topology's Pods a term of pod (anti-)affinity sees. */
function near(c: Cluster, term: any, p: Obj, node: Obj, nodes: Obj[]): Obj[] {
  const key = term.topologyKey; const value = node.metadata.labels?.[key];
  if (value === undefined) return [];
  const same = new Set(nodes.filter((n) => n.metadata.labels?.[key] === value).map((n) => n.metadata.name));
  const spaces: string[] = term.namespaces ?? [p.metadata.namespace!];
  return c.api.list('Pod').filter((q) => q.metadata.uid !== p.metadata.uid && same.has(q.spec.nodeName) && spaces.includes(q.metadata.namespace!) && live(q) && !q.metadata.deletionTimestamp && selects(term.labelSelector, q.metadata.labels));
}

interface Fit { node: Obj; why: string[] }

function filters(c: Cluster, p: Obj, node: Obj, nodes: Obj[], pods: Obj[]): string[] {
  const why: string[] = [];
  if (node.spec?.unschedulable && !tolerates(p.spec.tolerations, { key: 'node.kubernetes.io/unschedulable', effect: 'NoSchedule' })) return ['node(s) were unschedulable'];
  const bad = (node.spec?.taints ?? []).find((t: any) => t.effect !== 'PreferNoSchedule' && !tolerates(p.spec.tolerations, t));
  if (bad) return ['node(s) had untolerated taint(s)'];
  if (p.spec.nodeSelector && !Object.entries(p.spec.nodeSelector).every(([k, v]) => node.metadata.labels?.[k] === v)) return ["node(s) didn't match Pod's node affinity/selector"];
  const terms = requiredAffinity(p);
  if (terms && !terms.some((t) => matchesTerm(t, node))) return ["node(s) didn't match Pod's node affinity/selector"];
  const here = pods.filter((q) => q.spec.nodeName === node.metadata.name && live(q));
  const need = podAmounts(p);
  const used = here.reduce((a, q) => { const x = podAmounts(q); return { c: a.c + x['requests.cpu'], m: a.m + x['requests.memory'] }; }, { c: 0, m: 0 });
  if (here.length + 1 > Number(node.status.allocatable.pods)) why.push('Too many pods');
  if (need['requests.cpu'] && used.c + need['requests.cpu'] > cpu(node.status.allocatable.cpu)) why.push('Insufficient cpu');
  if (need['requests.memory'] && used.m + need['requests.memory'] > bytes(node.status.allocatable.memory)) why.push('Insufficient memory');
  for (const port of p.spec.containers.flatMap((x: any) => x.ports ?? []).filter((x: any) => x.hostPort)) if (here.some((q) => q.spec.containers.some((x: any) => x.ports?.some((y: any) => y.hostPort === port.hostPort)))) why.push("node(s) didn't have free ports for the requested pod ports");
  for (const term of p.spec.affinity?.podAntiAffinity?.requiredDuringSchedulingIgnoredDuringExecution ?? []) if (near(c, term, p, node, nodes).length) why.push("node(s) didn't match pod anti-affinity rules");
  // a Pod that already runs may refuse to share its place with this one
  for (const q of pods) for (const term of q.spec.affinity?.podAntiAffinity?.requiredDuringSchedulingIgnoredDuringExecution ?? []) {
    if (!q.spec.nodeName || !selects(term.labelSelector, p.metadata.labels) || !live(q)) continue;
    const other = nodes.find((n) => n.metadata.name === q.spec.nodeName);
    if (other && other.metadata.labels?.[term.topologyKey] !== undefined && other.metadata.labels?.[term.topologyKey] === node.metadata.labels?.[term.topologyKey]) why.push("node(s) didn't satisfy existing pods anti-affinity rules");
  }
  for (const term of p.spec.affinity?.podAffinity?.requiredDuringSchedulingIgnoredDuringExecution ?? []) {
    if (near(c, term, p, node, nodes).length) continue;
    // the first Pod of a group that wants to sit together may go anywhere
    const any = pods.some((q) => q.metadata.uid !== p.metadata.uid && q.spec.nodeName && live(q) && selects(term.labelSelector, q.metadata.labels));
    if (any || !selects(term.labelSelector, p.metadata.labels)) why.push("node(s) didn't match pod affinity rules");
  }
  for (const s of p.spec.topologySpreadConstraints ?? []) {
    if (s.whenUnsatisfiable === 'ScheduleAnyway') continue;
    const value = node.metadata.labels?.[s.topologyKey];
    if (value === undefined) { why.push("node(s) didn't match pod topology spread constraints (missing required label)"); continue; }
    const domains = new Map<string, number>();
    for (const n of nodes) { const v = n.metadata.labels?.[s.topologyKey]; if (v === undefined || n.spec?.taints?.some((t: any) => !tolerates(p.spec.tolerations, t))) continue; if (!domains.has(v)) domains.set(v, 0); }
    for (const q of pods) { const v = nodes.find((n) => n.metadata.name === q.spec.nodeName)?.metadata.labels?.[s.topologyKey]; if (v !== undefined && domains.has(v) && q.metadata.namespace === p.metadata.namespace && live(q) && !q.metadata.deletionTimestamp && selects(s.labelSelector, q.metadata.labels)) domains.set(v, domains.get(v)! + 1); }
    const min = Math.min(...domains.values());
    if ((domains.get(value) ?? 0) + 1 - (min === Infinity ? 0 : min) > s.maxSkew) why.push("node(s) didn't match pod topology spread constraints");
  }
  for (const v of p.spec.volumes ?? []) {
    const name = v.persistentVolumeClaim?.claimName ?? (v.ephemeral ? `${p.metadata.name}-${v.name}` : undefined);
    if (!name) continue;
    const claim = c.api.get('PersistentVolumeClaim', p.metadata.namespace, name);
    if (!claim) { why.push(`persistentvolumeclaim "${name}" not found`); continue; }
    const pv = claim.spec.volumeName ? c.api.get('PersistentVolume', undefined, claim.spec.volumeName) : undefined;
    const pinned = pv?.spec.nodeAffinity?.required?.nodeSelectorTerms;
    if (pinned && !pinned.some((t: any) => matchesTerm(t, node))) why.push("node(s) didn't match PersistentVolume's node affinity");
    if (claim.status.phase !== 'Bound') {
      const sc = claim.spec.storageClassName ? c.api.get('StorageClass', undefined, claim.spec.storageClassName) : undefined;
      if (!sc || sc.volumeBindingMode !== 'WaitForFirstConsumer') why.push('pod has unbound immediate PersistentVolumeClaims');
    }
  }
  return why;
}

function score(c: Cluster, p: Obj, node: Obj, pods: Obj[]): number {
  const here = pods.filter((q) => q.spec.nodeName === node.metadata.name && live(q));
  const load = here.reduce((a, q) => a + podAmounts(q)['requests.cpu'] / cpu(node.status.allocatable.cpu) + podAmounts(q)['requests.memory'] / bytes(node.status.allocatable.memory), 0);
  const alike = here.filter((q) => q.metadata.namespace === p.metadata.namespace && Object.entries(p.metadata.labels ?? {}).some(([k, v]) => k !== 'pod-template-generation' && q.metadata.labels?.[k] === v)).length;
  let s = 100 - load * 40 - alike * 12 - here.length;
  for (const w of p.spec.affinity?.nodeAffinity?.preferredDuringSchedulingIgnoredDuringExecution ?? []) if (matchesTerm(w.preference, node)) s += w.weight;
  for (const w of p.spec.affinity?.podAffinity?.preferredDuringSchedulingIgnoredDuringExecution ?? []) if (near(c, w.podAffinityTerm, p, node, c.api.list('Node')).length) s += w.weight;
  for (const w of p.spec.affinity?.podAntiAffinity?.preferredDuringSchedulingIgnoredDuringExecution ?? []) if (near(c, w.podAffinityTerm, p, node, c.api.list('Node')).length) s -= w.weight;
  for (const t of node.spec?.taints ?? []) if (t.effect === 'PreferNoSchedule' && !tolerates(p.spec.tolerations, t)) s -= 50;
  return s;
}

const summary = (fits: Fit[]) => { const n = new Map<string, number>(); for (const f of fits) for (const w of new Set(f.why)) n.set(w, (n.get(w) ?? 0) + 1); return [...n].map(([w, k]) => (w.startsWith('pod has') || w.startsWith('persistentvolumeclaim') ? w : `${k} ${w}`)).sort((a, b) => a.replace(/^\d+ /, '').localeCompare(b.replace(/^\d+ /, ''))).join(', '); };

export function schedule(c: Cluster): boolean {
  let changed = false;
  const waiting = c.api.list('Pod').filter((p) => !p.spec.nodeName && live(p) && !p.metadata.deletionTimestamp).sort((a, b) => (b.spec.priority ?? 0) - (a.spec.priority ?? 0) || +a.metadata.resourceVersion! - +b.metadata.resourceVersion!);
  for (const p of waiting) {
    if (p.spec.schedulerName !== 'default-scheduler') continue;
    if (p.spec.schedulingGates?.length) { changed = condition(c, p, 'SchedulingGated', 'Scheduling is blocked due to non-empty scheduling gates') || changed; continue; }
    const nodes = c.api.list('Node'); const pods = c.api.list('Pod');
    const fits: Fit[] = nodes.map((node) => ({ node, why: c.stopped.has(node.metadata.name) && node.status.conditions.find((x: any) => x.type === 'Ready').status !== 'True' ? ['node(s) had untolerated taint(s)'] : filters(c, p, node, nodes, pods) }));
    const ok = fits.filter((f) => !f.why.length);
    if (ok.length) {
      const best = ok.map((f) => ({ f, s: score(c, p, f.node, pods) })).sort((a, b) => b.s - a.s || b.f.node.metadata.name.localeCompare(a.f.node.metadata.name))[0].f.node;
      bind(c, p, best.metadata.name);
      changed = true; continue;
    }
    const message = `0/${nodes.length} nodes are available: ${summary(fits)}.`;
    const freed = p.spec.preemptionPolicy !== 'Never' && preempt(c, p, fits, nodes, pods);
    const line = freed ? message : `${message} preemption: 0/${nodes.length} nodes are available: ${nodes.length} Preemption is not helpful for scheduling.`;
    if (condition(c, p, 'Unschedulable', line)) { changed = true; c.api.event(p, 'Warning', 'FailedScheduling', line, 'default-scheduler'); }
  }
  return changed;
}

export function bind(c: Cluster, p: Obj, node: string) {
  p.spec.nodeName = node;
  delete p.status?.nominatedNodeName;
  p.status = { ...p.status, phase: 'Pending', conditions: [{ type: 'PodScheduled', status: 'True', lastTransitionTime: iso(c.clock.now()) }] };
  p.metadata.resourceVersion = String(++c.api.rv);
  c.api.event(p, 'Normal', 'Scheduled', `Successfully assigned ${p.metadata.namespace}/${p.metadata.name} to ${node}`, 'default-scheduler');
  // a volume that waits for its first user is made where that user landed
  for (const v of p.spec.volumes ?? []) {
    const name = v.persistentVolumeClaim?.claimName;
    const claim = name ? c.api.get('PersistentVolumeClaim', p.metadata.namespace, name) : undefined;
    if (claim && claim.status.phase !== 'Bound') claim.metadata.annotations = { ...claim.metadata.annotations, 'volume.kubernetes.io/selected-node': node };
  }
}

function condition(c: Cluster, p: Obj, reason: string, message: string): boolean {
  const old = p.status?.conditions?.find((x: any) => x.type === 'PodScheduled');
  if (old?.reason === reason && old.message === message) return false;
  p.status = { ...p.status, phase: 'Pending', conditions: [{ type: 'PodScheduled', status: 'False', reason, message, lastTransitionTime: iso(c.clock.now()) }] };
  return true;
}

/** Makes room for a Pod by removing Pods of lower priority, if that would help. */
function preempt(c: Cluster, p: Obj, fits: Fit[], nodes: Obj[], pods: Obj[]): boolean {
  const priority = p.spec.priority ?? 0;
  if (p.status?.nominatedNodeName && pods.some((q) => q.metadata.deletionTimestamp && q.spec.nodeName === p.status.nominatedNodeName)) return true;
  for (const f of fits) {
    const name = f.node.metadata.name;
    const lower = pods.filter((q) => q.spec.nodeName === name && (q.spec.priority ?? 0) < priority && !q.metadata.deletionTimestamp && live(q)).sort((a, b) => (a.spec.priority ?? 0) - (b.spec.priority ?? 0));
    const victims: Obj[] = [];
    for (const v of lower) {
      victims.push(v);
      if (filters(c, p, f.node, nodes, pods.filter((q) => !victims.includes(q))).length) continue;
      for (const x of victims) { c.api.event(x, 'Normal', 'Preempted', `Preempted by pod ${p.metadata.uid} on node ${name}`, 'default-scheduler'); c.api.delete(x, { grace: Math.min(x.spec.terminationGracePeriodSeconds ?? 30, 5) }); }
      p.status = { ...p.status, nominatedNodeName: name };
      return true;
    }
  }
  return false;
}
