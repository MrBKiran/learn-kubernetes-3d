// The controllers: each one compares what was asked for with what there is, and
// takes a step that brings the two closer.

import { podAmounts, quotaUsed, readAmount, showAmount } from './admission';
import { cronFields, ApiError } from './api';
import type { Cluster } from './cluster';
import { ready } from './net';
import { schedule, tolerates, matchesTerm } from './scheduler';
import { bytes, copy, cpu, hashOf, iso, sameJSON, selects, type Obj } from './util';

export function control(c: Cluster): boolean {
  let changed = false;
  const step = (f: (c: Cluster) => boolean) => { try { if (f(c)) changed = true; } catch (e) { console.error(e); } };
  step(namespaces); step(nodes); step(deployments); step(replicasets); step(statefulsets); step(daemonsets); step(jobs); step(cronjobs);
  step(volumes); step(schedule); step(services); step(autoscalers); step(collect); step(budgets); step(quotas);
  return changed;
}

const setStatus = (c: Cluster, o: Obj, status: any) => {
  if (sameJSON(o.status, status)) return false;
  o.status = status; o.metadata.resourceVersion = String(++c.api.rv); return true;
};
const active = (p: Obj) => !p.metadata.deletionTimestamp && !['Succeeded', 'Failed'].includes(p.status?.phase);

/** Makes a Pod for an owner from its template. Returns it, or records why not. */
function makePod(c: Cluster, owner: Obj, template: any, name: string, extra: { labels?: Record<string, string>; annotations?: Record<string, string>; nodeName?: string; spec?: any } = {}, from = `${owner.kind.toLowerCase()}-controller`): Obj | null {
  try {
    const p = c.api.create({ apiVersion: 'v1', kind: 'Pod', metadata: { name, namespace: owner.metadata.namespace, labels: { ...template.metadata?.labels, ...extra.labels }, annotations: template.metadata?.annotations || extra.annotations ? { ...template.metadata?.annotations, ...extra.annotations } : undefined, ownerReferences: [c.api.ref(owner)] }, spec: { ...copy(template.spec), ...extra.spec, ...(extra.nodeName ? { nodeName: extra.nodeName } : {}) } });
    return p;
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
    c.api.event(owner, 'Warning', 'FailedCreate', `Error creating: ${e.message}`, from);
    return null;
  }
}

// ------------------------------------------------------------- namespaces, nodes

function namespaces(c: Cluster): boolean {
  let changed = false;
  for (const ns of c.api.list('Namespace')) {
    if (!ns.metadata.deletionTimestamp) continue;
    const left = c.api.everything().filter((o) => o.metadata.namespace === ns.metadata.name);
    for (const o of left) if (!o.metadata.deletionTimestamp) { c.api.delete(o); changed = true; }
    if (!left.length) { c.api.remove(c.api.key('Namespace', undefined, ns.metadata.name), ns, c.api.mustRes('Namespace')); c.api.events = c.api.events.filter((e) => e.namespace !== ns.metadata.name || e.kind === 'Node'); changed = true; }
  }
  return changed;
}

function nodes(c: Cluster): boolean {
  let changed = false;
  const now = c.clock.now();
  for (const node of c.api.list('Node')) {
    const name = node.metadata.name; const since = c.stopped.get(name);
    const readyCond = node.status.conditions.find((x: any) => x.type === 'Ready');
    if (since !== undefined) {
      if (now - since < 40_000) { c.due(since + 40_000); continue; }
      if (readyCond.status !== 'Unknown') {
        for (const x of node.status.conditions) Object.assign(x, { status: 'Unknown', reason: 'NodeStatusUnknown', message: 'Kubelet stopped posting node status.', lastTransitionTime: iso(now) });
        node.spec.taints = [...(node.spec.taints ?? []).filter((t: any) => !t.key.startsWith('node.kubernetes.io/un')), { key: 'node.kubernetes.io/unreachable', effect: 'NoSchedule' }, { key: 'node.kubernetes.io/unreachable', effect: 'NoExecute', timeAdded: iso(now) }];
        c.api.event(node, 'Normal', 'NodeNotReady', `Node ${name} status is now: NodeNotReady`, 'node-controller');
        for (const p of c.api.list('Pod').filter((q) => q.spec.nodeName === name)) for (const cond of p.status?.conditions ?? []) if (cond.type === 'Ready') cond.status = 'False';
        changed = true;
      }
    } else if (readyCond.status !== 'True') {
      for (const x of node.status.conditions) Object.assign(x, x.type === 'Ready' ? { status: 'True', reason: 'KubeletReady', message: 'kubelet is posting ready status' } : { status: 'False', reason: `KubeletHas${x.type === 'DiskPressure' ? 'NoDiskPressure' : `Sufficient${x.type.replace('Pressure', '')}`}` });
      node.spec.taints = (node.spec.taints ?? []).filter((t: any) => t.key !== 'node.kubernetes.io/unreachable');
      if (!node.spec.taints.length) delete node.spec.taints;
      c.api.event(node, 'Normal', 'NodeReady', `Node ${name} status is now: NodeReady`, 'kubelet');
      changed = true;
    }
    // Pods on a node with a NoExecute taint leave after the time they tolerate.
    for (const taint of (node.spec?.taints ?? []).filter((t: any) => t.effect === 'NoExecute')) {
      taint.timeAdded ??= iso(now);
      for (const p of c.api.list('Pod').filter((q) => q.spec.nodeName === name && active(q) && !q.metadata.annotations?.['kubernetes.io/config.mirror'])) {
        const hit = (p.spec.tolerations ?? []).filter((t: any) => tolerates([t], taint));
        const daemon = p.metadata.ownerReferences?.some((o) => o.kind === 'DaemonSet');
        let limit: number | undefined = hit.length ? (hit.some((t: any) => t.tolerationSeconds === undefined) ? undefined : Math.min(...hit.map((t: any) => t.tolerationSeconds))) : 0;
        if (!hit.length && taint.key.startsWith('node.kubernetes.io/')) limit = 300;
        if (daemon && taint.key.startsWith('node.kubernetes.io/')) limit = undefined;
        if (limit === undefined) continue;
        const at = new Date(taint.timeAdded).getTime() + limit * 1000;
        if (now < at) { c.due(at); continue; }
        c.api.event(p, 'Normal', 'TaintManagerEviction', `Marking for deletion Pod ${p.metadata.namespace}/${p.metadata.name}`, 'taint-eviction-controller');
        c.api.delete(p);
        changed = true;
      }
    }
  }
  return changed;
}

// ------------------------------------------------------------- Deployments

const amount = (v: unknown, of: number, up: boolean) => (typeof v === 'string' && v.endsWith('%') ? (up ? Math.ceil : Math.floor)((parseInt(v, 10) / 100) * of) : Number(v ?? 0));
export const templateHash = (d: Obj) => hashOf({ t: d.spec.template, c: d.status?.collisionCount ?? 0 }, 10);
const REV = 'deployment.kubernetes.io/revision';

function deployments(c: Cluster): boolean {
  let changed = false;
  const now = c.clock.now();
  for (const d of c.api.list('Deployment')) {
    if (d.metadata.deletionTimestamp) continue;
    const ns = d.metadata.namespace!;
    const all = c.api.owned(d, 'ReplicaSet');
    const desired = d.spec.replicas;
    const strip = (t: any) => { const x = copy(t); delete x.metadata?.labels?.['pod-template-hash']; return x; };
    let fresh = all.find((rs) => sameJSON(strip(rs.spec.template), strip(d.spec.template)));
    const highest = Math.max(0, ...all.map((rs) => +(rs.metadata.annotations?.[REV] ?? 0)));
    const paused = !!d.spec.paused;
    const scale = (rs: Obj, n: number) => {
      if (rs.spec.replicas === n) return false;
      c.api.event(d, 'Normal', 'ScalingReplicaSet', `Scaled ${n > rs.spec.replicas ? 'up' : 'down'} replica set ${rs.metadata.name} from ${rs.spec.replicas} to ${n}`, 'deployment-controller');
      rs.spec.replicas = n; rs.metadata.generation = (rs.metadata.generation ?? 1) + 1; rs.metadata.resourceVersion = String(++c.api.rv);
      rs.metadata.annotations = { ...rs.metadata.annotations, 'deployment.kubernetes.io/desired-replicas': String(desired), 'deployment.kubernetes.io/max-replicas': String(desired + amount(d.spec.strategy.rollingUpdate?.maxSurge, desired, true)) };
      return true;
    };
    let progressed = false;
    if (!fresh && !paused) {
      const hash = templateHash(d);
      const labels = { ...d.spec.template.metadata.labels, 'pod-template-hash': hash };
      try {
        fresh = c.api.create({ apiVersion: 'apps/v1', kind: 'ReplicaSet', metadata: { name: `${d.metadata.name}-${hash}`, namespace: ns, labels, ownerReferences: [c.api.ref(d)], annotations: { [REV]: String(highest + 1), 'deployment.kubernetes.io/desired-replicas': String(desired), ...(d.metadata.annotations?.['kubernetes.io/change-cause'] ? { 'kubernetes.io/change-cause': d.metadata.annotations['kubernetes.io/change-cause'] } : {}) } }, spec: { replicas: 0, selector: { matchLabels: { ...d.spec.selector.matchLabels, 'pod-template-hash': hash } }, template: { ...copy(d.spec.template), metadata: { ...d.spec.template.metadata, labels } } } });
        d.metadata.annotations = { ...d.metadata.annotations, [REV]: String(highest + 1) };
        changed = true; progressed = true;
      } catch (e) { if (!(e instanceof ApiError)) throw e; c.api.event(d, 'Warning', 'FailedCreate', e.message, 'deployment-controller'); continue; }
    } else if (fresh && !paused && +(fresh.metadata.annotations?.[REV] ?? 0) < highest) {
      fresh.metadata.annotations = { ...fresh.metadata.annotations, [REV]: String(highest + 1) };
      d.metadata.annotations = { ...d.metadata.annotations, [REV]: String(highest + 1) };
      changed = true;
    }
    const sets = c.api.owned(d, 'ReplicaSet').sort((a, b) => +(a.metadata.annotations?.[REV] ?? 0) - +(b.metadata.annotations?.[REV] ?? 0));
    const old = sets.filter((rs) => rs !== fresh);
    const total = () => sets.reduce((a, rs) => a + rs.spec.replicas, 0);
    if (paused) {
      // while paused, only the number of copies changes
      const live = sets.filter((rs) => rs.spec.replicas > 0);
      const big = live[live.length - 1] ?? sets[sets.length - 1];
      if (big && total() !== desired && scale(big, Math.max(0, big.spec.replicas + desired - total()))) changed = true;
    } else if (fresh) {
      if (d.spec.strategy.type === 'Recreate') {
        for (const rs of old) if (scale(rs, 0)) { changed = true; progressed = true; }
        const oldPods = old.flatMap((rs) => c.api.owned(rs, 'Pod'));
        if (!oldPods.length && scale(fresh, desired)) { changed = true; progressed = true; }
      } else {
        let surge = amount(d.spec.strategy.rollingUpdate.maxSurge, desired, true);
        const unavail = amount(d.spec.strategy.rollingUpdate.maxUnavailable, desired, false);
        if (!surge && !unavail) surge = 1;
        if (!old.some((rs) => rs.spec.replicas > 0)) { if (scale(fresh, desired)) { changed = true; progressed = true; } }
        else {
          if (fresh.spec.replicas > desired) { if (scale(fresh, desired)) changed = true; }
          else if (fresh.spec.replicas < desired) { const up = Math.min(desired + surge - total(), desired - fresh.spec.replicas); if (up > 0 && scale(fresh, fresh.spec.replicas + up)) { changed = true; progressed = true; } }
          const minAvailable = desired - unavail;
          const freshBad = fresh.spec.replicas - (fresh.status?.availableReplicas ?? 0);
          let spare = total() - minAvailable - freshBad;
          // first the old copies that don't work anyway
          for (const rs of old) { const sick = rs.spec.replicas - (rs.status?.availableReplicas ?? 0); const n = Math.min(sick, rs.spec.replicas, Math.max(0, spare)); if (n > 0) { scale(rs, rs.spec.replicas - n); spare -= n; changed = true; progressed = true; } }
          let canStop = sets.reduce((a, rs) => a + (rs.status?.availableReplicas ?? 0), 0) - minAvailable;
          for (const rs of old) { const n = Math.min(rs.spec.replicas, Math.max(0, canStop)); if (n > 0) { scale(rs, rs.spec.replicas - n); canStop -= n; changed = true; progressed = true; } }
        }
      }
    }
    const keep = d.spec.revisionHistoryLimit;
    const empty = old.filter((rs) => rs.spec.replicas === 0 && !(rs.status?.replicas));
    for (const rs of empty.slice(0, Math.max(0, empty.length - keep))) { c.api.delete(rs); changed = true; }
    const updated = fresh?.status?.replicas ?? 0;
    const replicas = sets.reduce((a, rs) => a + (rs.status?.replicas ?? 0), 0);
    const readyCount = sets.reduce((a, rs) => a + (rs.status?.readyReplicas ?? 0), 0);
    const available = sets.reduce((a, rs) => a + (rs.status?.availableReplicas ?? 0), 0);
    const minOk = available >= desired - amount(d.spec.strategy.rollingUpdate?.maxUnavailable, desired, false);
    const done = !paused && updated === desired && replicas === desired && available === desired;
    const prev = d.status?.conditions ?? [];
    const had = prev.find((x: any) => x.type === 'Progressing');
    const moved = progressed || (d.status && (d.status.updatedReplicas !== updated || d.status.availableReplicas !== available));
    let since = moved || !had ? now : new Date(had.lastUpdateTime).getTime();
    const cond = (type: string, status: string, reason: string, message: string, at = now) => { const o = prev.find((x: any) => x.type === type); return { type, status, reason, message, lastTransitionTime: o?.status === status ? o.lastTransitionTime : iso(now), lastUpdateTime: o?.status === status && o.reason === reason ? o.lastUpdateTime : iso(at) }; };
    let progressing;
    if (paused) progressing = cond('Progressing', 'Unknown', 'DeploymentPaused', 'Deployment is paused');
    else if (done) progressing = cond('Progressing', 'True', 'NewReplicaSetAvailable', `ReplicaSet "${fresh?.metadata.name}" has successfully progressed.`);
    else if (now - since > d.spec.progressDeadlineSeconds * 1000 || had?.reason === 'ProgressDeadlineExceeded' && !moved) progressing = cond('Progressing', 'False', 'ProgressDeadlineExceeded', `ReplicaSet "${fresh?.metadata.name}" has timed out progressing.`);
    else { progressing = cond('Progressing', 'True', progressed && !had ? 'NewReplicaSetCreated' : 'ReplicaSetUpdated', `ReplicaSet "${fresh?.metadata.name}" is progressing.`, moved ? now : since); c.due(since + d.spec.progressDeadlineSeconds * 1000 + 100); }
    const status = { observedGeneration: d.metadata.generation, replicas: replicas || undefined, updatedReplicas: updated || undefined, readyReplicas: readyCount || undefined, availableReplicas: available || undefined, unavailableReplicas: Math.max(0, desired - available) || undefined, conditions: [cond('Available', minOk ? 'True' : 'False', minOk ? 'MinimumReplicasAvailable' : 'MinimumReplicasUnavailable', minOk ? 'Deployment has minimum availability.' : 'Deployment does not have minimum availability.'), progressing] };
    if (setStatus(c, d, JSON.parse(JSON.stringify(status)))) changed = true;
    void since;
  }
  return changed;
}

// ------------------------------------------------------------- ReplicaSets

function replicasets(c: Cluster): boolean {
  let changed = false;
  for (const rs of c.api.list('ReplicaSet')) {
    if (rs.metadata.deletionTimestamp) continue;
    const mine = c.api.list('Pod', rs.metadata.namespace).filter((p) => p.metadata.ownerReferences?.some((o) => o.uid === rs.metadata.uid));
    // Pods that match and belong to nobody are taken over.
    for (const p of c.api.list('Pod', rs.metadata.namespace)) if (active(p) && !p.metadata.ownerReferences?.some((o) => o.controller) && selects(rs.spec.selector, p.metadata.labels) && mine.filter(active).length < rs.spec.replicas + 100) { p.metadata.ownerReferences = [c.api.ref(rs)]; mine.push(p); changed = true; }
    // and Pods whose labels no longer match are let go
    for (const p of [...mine]) if (!selects(rs.spec.selector, p.metadata.labels)) { p.metadata.ownerReferences = p.metadata.ownerReferences!.filter((o) => o.uid !== rs.metadata.uid); mine.splice(mine.indexOf(p), 1); changed = true; }
    const running = mine.filter(active);
    const diff = rs.spec.replicas - running.length;
    if (diff > 0) {
      for (let i = 0; i < Math.min(diff, 20); i++) {
        const p = makePod(c, rs, rs.spec.template, `${rs.metadata.name}-${c.api.random.name()}`, {}, 'replicaset-controller');
        if (!p) break;
        c.api.event(rs, 'Normal', 'SuccessfulCreate', `Created pod: ${p.metadata.name}`, 'replicaset-controller');
        changed = true;
      }
    } else if (diff < 0) {
      const rank = (p: Obj) => [p.spec.nodeName ? 1 : 0, p.status?.phase === 'Running' ? 1 : 0, ready(p) ? 1 : 0, Number(p.metadata.annotations?.['controller.kubernetes.io/pod-deletion-cost'] ?? 0)];
      running.sort((a, b) => { const x = rank(a); const y = rank(b); for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] - y[i]; return +b.metadata.resourceVersion! - +a.metadata.resourceVersion!; });
      for (const p of running.slice(0, -diff)) { c.api.event(rs, 'Normal', 'SuccessfulDelete', `Deleted pod: ${p.metadata.name}`, 'replicaset-controller'); c.api.delete(p); changed = true; }
    }
    const now = c.api.list('Pod', rs.metadata.namespace).filter((p) => p.metadata.ownerReferences?.some((o) => o.uid === rs.metadata.uid) && active(p));
    const readyPods = now.filter(ready);
    const min = (rs.spec.minReadySeconds ?? c.api.ownerOf(rs)?.spec.minReadySeconds ?? 0) * 1000;
    const available = readyPods.filter((p) => { const since = new Date(p.status.conditions.find((x: any) => x.type === 'Ready').lastTransitionTime).getTime(); if (c.clock.now() - since >= min) return true; c.due(since + min); return false; });
    if (setStatus(c, rs, JSON.parse(JSON.stringify({ replicas: now.length, fullyLabeledReplicas: now.length || undefined, readyReplicas: readyPods.length || undefined, availableReplicas: available.length || undefined, observedGeneration: rs.metadata.generation })))) changed = true;
  }
  return changed;
}

// ------------------------------------------------------------- StatefulSets

function statefulsets(c: Cluster): boolean {
  let changed = false;
  for (const s of c.api.list('StatefulSet')) {
    if (s.metadata.deletionTimestamp) continue;
    const ns = s.metadata.namespace!; const name = s.metadata.name;
    const revision = `${name}-${hashOf(s.spec.template, 10)}`;
    if (!c.api.get('ControllerRevision', ns, revision)) { const n = Math.max(0, ...c.api.owned(s, 'ControllerRevision').map((r) => r.revision)) + 1; c.api.create({ apiVersion: 'apps/v1', kind: 'ControllerRevision', metadata: { name: revision, namespace: ns, ownerReferences: [c.api.ref(s)], labels: s.spec.template.metadata.labels }, revision: n, template: copy(s.spec.template) } as Obj); changed = true; }
    const pods = new Map(c.api.list('Pod', ns).filter((p) => p.metadata.ownerReferences?.some((o) => o.uid === s.metadata.uid)).map((p) => [p.metadata.name, p]));
    const parallel = s.spec.podManagementPolicy === 'Parallel';
    const claims = s.spec.volumeClaimTemplates ?? [];
    const partition = s.spec.updateStrategy.rollingUpdate?.partition ?? 0;
    const start = s.spec.ordinals?.start ?? 0;
    for (let i = start; i < start + s.spec.replicas; i++) {
      const podName = `${name}-${i}`; const p = pods.get(podName);
      if (p) { if (!parallel && !ready(p)) break; continue; }
      for (const t of claims) {
        const claim = `${t.metadata.name}-${podName}`;
        if (!c.api.get('PersistentVolumeClaim', ns, claim)) { c.api.create({ apiVersion: 'v1', kind: 'PersistentVolumeClaim', metadata: { name: claim, namespace: ns, labels: { ...s.spec.selector.matchLabels }, ...(s.spec.persistentVolumeClaimRetentionPolicy?.whenDeleted === 'Delete' ? { ownerReferences: [c.api.ref(s, false)] } : {}) }, spec: copy(t.spec) }); c.api.event(s, 'Normal', 'SuccessfulCreate', `create Claim ${claim} Pod ${podName} in StatefulSet ${name} success`, 'statefulset-controller'); }
      }
      const partitioned = s.spec.updateStrategy.type === 'RollingUpdate' && i < partition && s.status?.currentRevision && s.status.currentRevision !== revision;
      const oldRev = partitioned ? c.api.get('ControllerRevision', ns, s.status.currentRevision) : undefined;
      const made = makePod(c, s, oldRev?.template ?? s.spec.template, podName, { labels: { 'apps.kubernetes.io/pod-index': String(i), 'controller-revision-hash': oldRev ? oldRev.metadata.name : revision, 'statefulset.kubernetes.io/pod-name': podName }, spec: { hostname: podName, subdomain: s.spec.serviceName, ...(claims.length ? { volumes: [...(s.spec.template.spec.volumes ?? []), ...claims.map((t: any) => ({ name: t.metadata.name, persistentVolumeClaim: { claimName: `${t.metadata.name}-${podName}` } }))] } : {}) } }, 'statefulset-controller');
      if (made) { c.api.event(s, 'Normal', 'SuccessfulCreate', `create Pod ${podName} in StatefulSet ${name} successful`, 'statefulset-controller'); changed = true; }
      if (!parallel) break;
    }
    // scale down from the highest number
    const extra = [...pods.values()].filter((p) => +p.metadata.name.split('-').pop()! >= start + s.spec.replicas).sort((a, b) => +b.metadata.name.split('-').pop()! - +a.metadata.name.split('-').pop()!);
    if (extra.length && (parallel || ![...pods.values()].some((p) => p.metadata.deletionTimestamp))) for (const p of parallel ? extra : [extra[0]]) if (!p.metadata.deletionTimestamp) { c.api.delete(p); c.api.event(s, 'Normal', 'SuccessfulDelete', `delete Pod ${p.metadata.name} in StatefulSet ${name} successful`, 'statefulset-controller'); changed = true; }
    // rolling update: one at a time, highest number first
    if (s.spec.updateStrategy.type === 'RollingUpdate' && !extra.length) {
      const list = [...pods.values()];
      const settled = list.length === s.spec.replicas && list.every(ready);
      const oldOnes = list.filter((p) => p.metadata.labels?.['controller-revision-hash'] !== revision && +p.metadata.name.split('-').pop()! >= partition && !p.metadata.deletionTimestamp).sort((a, b) => +b.metadata.name.split('-').pop()! - +a.metadata.name.split('-').pop()!);
      // a Pod that never became ready is replaced without waiting
      const broken = oldOnes.find((p) => !ready(p) && p.status?.phase !== 'Pending');
      if (oldOnes.length && (settled || broken)) { const p = broken ?? oldOnes[0]; c.api.delete(p); c.api.event(s, 'Normal', 'SuccessfulDelete', `delete Pod ${p.metadata.name} in StatefulSet ${name} successful`, 'statefulset-controller'); changed = true; }
    }
    const list = c.api.list('Pod', ns).filter((p) => p.metadata.ownerReferences?.some((o) => o.uid === s.metadata.uid));
    const updated = list.filter((p) => p.metadata.labels?.['controller-revision-hash'] === revision);
    const current = s.status?.currentRevision && updated.length < s.spec.replicas ? s.status.currentRevision : revision;
    const readyCount = list.filter(ready).length;
    if (setStatus(c, s, { observedGeneration: s.metadata.generation, replicas: list.length, readyReplicas: readyCount, availableReplicas: readyCount, currentReplicas: list.filter((p) => p.metadata.labels?.['controller-revision-hash'] === current).length, updatedReplicas: updated.length, currentRevision: current, updateRevision: revision })) changed = true;
  }
  return changed;
}

// ------------------------------------------------------------- DaemonSets

const DAEMON_TOLERATIONS = [{ key: 'node.kubernetes.io/not-ready', operator: 'Exists', effect: 'NoExecute' }, { key: 'node.kubernetes.io/unreachable', operator: 'Exists', effect: 'NoExecute' }, { key: 'node.kubernetes.io/unschedulable', operator: 'Exists', effect: 'NoSchedule' }];
function daemonsets(c: Cluster): boolean {
  let changed = false;
  for (const d of c.api.list('DaemonSet')) {
    if (d.metadata.deletionTimestamp) continue;
    const ns = d.metadata.namespace!; const spec = d.spec.template.spec;
    const tolerations = [...(spec.tolerations ?? []), ...DAEMON_TOLERATIONS];
    const wanted = c.api.list('Node').filter((n) => !(n.spec?.taints ?? []).some((t: any) => t.effect === 'NoSchedule' && !tolerates(tolerations, t)) && (!spec.nodeSelector || Object.entries(spec.nodeSelector).every(([k, v]) => n.metadata.labels?.[k] === v)) && (!spec.affinity?.nodeAffinity?.requiredDuringSchedulingIgnoredDuringExecution || spec.affinity.nodeAffinity.requiredDuringSchedulingIgnoredDuringExecution.nodeSelectorTerms.some((t: any) => matchesTerm(t, n))));
    const revision = hashOf(d.spec.template, 10);
    const kept = `${d.metadata.name}-${revision}`;
    if (!c.api.get('ControllerRevision', d.metadata.namespace, kept)) { const n = Math.max(0, ...c.api.owned(d, 'ControllerRevision').map((r) => r.revision)) + 1; c.api.create({ apiVersion: 'apps/v1', kind: 'ControllerRevision', metadata: { name: kept, namespace: d.metadata.namespace, ownerReferences: [c.api.ref(d)], labels: d.spec.template.metadata.labels }, revision: n, template: copy(d.spec.template) } as Obj); changed = true; }
    const generation = String(d.metadata.generation ?? 1);
    const pods = c.api.list('Pod', ns).filter((p) => p.metadata.ownerReferences?.some((o) => o.uid === d.metadata.uid));
    for (const n of wanted) {
      if (pods.some((p) => p.spec.nodeName === n.metadata.name && !['Failed', 'Succeeded'].includes(p.status?.phase))) continue;
      const p = makePod(c, d, d.spec.template, `${d.metadata.name}-${c.api.random.name()}`, { labels: { 'controller-revision-hash': revision, 'pod-template-generation': generation }, nodeName: n.metadata.name, spec: { tolerations } }, 'daemonset-controller');
      if (p) { c.api.event(d, 'Normal', 'SuccessfulCreate', `Created pod: ${p.metadata.name}`, 'daemonset-controller'); changed = true; }
    }
    for (const p of pods) if (!wanted.some((n) => n.metadata.name === p.spec.nodeName) && !p.metadata.deletionTimestamp) { c.api.delete(p); c.api.event(d, 'Normal', 'SuccessfulDelete', `Deleted pod: ${p.metadata.name}`, 'daemonset-controller'); changed = true; }
    if (d.spec.updateStrategy.type === 'RollingUpdate') {
      const max = amount(d.spec.updateStrategy.rollingUpdate?.maxUnavailable ?? 1, wanted.length, true) || 1;
      const down = wanted.length - pods.filter(ready).length;
      const old = pods.filter((p) => p.metadata.labels?.['controller-revision-hash'] !== revision && !p.metadata.deletionTimestamp);
      for (const p of old.sort((a, b) => +ready(a) - +ready(b)).slice(0, Math.max(0, max - down) || (old.some((x) => !ready(x)) ? 1 : 0))) { c.api.delete(p); c.api.event(d, 'Normal', 'SuccessfulDelete', `Deleted pod: ${p.metadata.name}`, 'daemonset-controller'); changed = true; }
    }
    const now = c.api.list('Pod', ns).filter((p) => p.metadata.ownerReferences?.some((o) => o.uid === d.metadata.uid) && !p.metadata.deletionTimestamp);
    const readyCount = now.filter(ready).length;
    if (setStatus(c, d, { observedGeneration: d.metadata.generation, desiredNumberScheduled: wanted.length, currentNumberScheduled: now.length, numberReady: readyCount, updatedNumberScheduled: now.filter((p) => p.metadata.labels?.['controller-revision-hash'] === revision).length, numberAvailable: readyCount, numberUnavailable: wanted.length - readyCount, numberMisscheduled: 0 })) changed = true;
  }
  return changed;
}

// ------------------------------------------------------------- Jobs

function jobs(c: Cluster): boolean {
  let changed = false;
  const now = c.clock.now();
  for (const j of c.api.list('Job')) {
    if (j.metadata.deletionTimestamp) continue;
    const ns = j.metadata.namespace!;
    const finished = j.status?.conditions?.find((x: any) => (x.type === 'Complete' || x.type === 'Failed') && x.status === 'True');
    if (finished) {
      const ttl = j.spec.ttlSecondsAfterFinished;
      if (ttl !== undefined) { const at = new Date(finished.lastTransitionTime).getTime() + ttl * 1000; if (now >= at) { c.api.delete(j); changed = true; } else c.due(at); }
      continue;
    }
    const pods = c.api.list('Pod', ns).filter((p) => p.metadata.ownerReferences?.some((o) => o.uid === j.metadata.uid));
    const counted: string[] = j.status?.counted ?? [];
    let succeeded = j.status?.succeeded ?? 0; let failed = j.status?.failed ?? 0;
    const doneIndexes = new Set<number>(j.status?.indexes ?? []);
    for (const p of pods) {
      if (counted.includes(p.metadata.uid!)) continue;
      if (p.status?.phase === 'Succeeded') { succeeded++; counted.push(p.metadata.uid!); const i = p.metadata.annotations?.['batch.kubernetes.io/job-completion-index']; if (i !== undefined) doneIndexes.add(+i); }
      else if (p.status?.phase === 'Failed') { failed++; counted.push(p.metadata.uid!); }
    }
    const restarts = pods.filter(active).reduce((a, p) => a + (p.status?.containerStatuses ?? []).reduce((b: number, x: any) => b + x.restartCount, 0), 0);
    const running = pods.filter(active);
    const completions = j.spec.completions;
    const indexed = j.spec.completionMode === 'Indexed';
    const start = j.status?.startTime ?? iso(now);
    const deadline = j.spec.activeDeadlineSeconds;
    const end = (type: string, reason: string, message: string) => { const conditions = [{ type, status: 'True', reason, message, lastProbeTime: iso(now), lastTransitionTime: iso(now) }]; setStatus(c, j, { ...j.status, startTime: start, succeeded, failed: failed || undefined, active: undefined, ready: 0, counted, indexes: [...doneIndexes], conditions, ...(type === 'Complete' ? { completionTime: iso(now) } : {}) }); c.api.event(j, type === 'Complete' ? 'Normal' : 'Warning', type === 'Complete' ? 'Completed' : reason, type === 'Complete' ? 'Job completed' : message, 'job-controller'); changed = true; };
    if (j.spec.suspend) {
      for (const p of running) { c.api.delete(p); changed = true; }
      if (setStatus(c, j, { ...j.status, startTime: undefined, active: undefined, conditions: [{ type: 'Suspended', status: 'True', reason: 'JobSuspended', message: 'Job suspended', lastTransitionTime: iso(now) }] })) { changed = true; c.api.event(j, 'Normal', 'Suspended', 'Job suspended', 'job-controller'); }
      continue;
    }
    if (deadline !== undefined) { const at = new Date(start).getTime() + deadline * 1000; if (now >= at) { for (const p of running) c.api.delete(p); end('Failed', 'DeadlineExceeded', 'Job was active longer than specified deadline'); continue; } c.due(at); }
    if (completions !== undefined ? (indexed ? doneIndexes.size : succeeded) >= completions : succeeded > 0 && !running.length) { for (const p of running) c.api.delete(p); end('Complete', 'CompletionsReached', 'Reached expected number of succeeded pods'); continue; }
    if (failed + restarts > j.spec.backoffLimit) { for (const p of running) { c.api.delete(p); c.api.event(j, 'Normal', 'SuccessfulDelete', `Deleted pod: ${p.metadata.name}`, 'job-controller'); } end('Failed', 'BackoffLimitExceeded', 'Job has reached the specified backoff limit'); continue; }
    const left = completions !== undefined ? completions - (indexed ? doneIndexes.size : succeeded) : j.spec.parallelism;
    let need = Math.min(j.spec.parallelism, left) - running.length;
    // wait a while after a failure before trying again
    const lastFail = Math.max(0, ...pods.filter((p) => p.status?.phase === 'Failed').map((p) => new Date(p.status.containerStatuses?.[0]?.state?.terminated?.finishedAt ?? p.metadata.creationTimestamp!).getTime()));
    if (failed && need > 0) { const at = lastFail + Math.min(360_000, 10_000 * 2 ** (failed - 1)); if (now < at) { c.due(at); need = 0; } }
    const busy = new Set(running.map((p) => p.metadata.annotations?.['batch.kubernetes.io/job-completion-index']));
    let index = 0;
    for (let i = 0; i < need; i++) {
      let extra: any = {}; let name = `${j.metadata.name}-${c.api.random.name()}`;
      if (indexed) {
        while (doneIndexes.has(index) || busy.has(String(index))) index++;
        name = `${j.metadata.name}-${index}-${c.api.random.name()}`;
        const spec = copy(j.spec.template.spec);
        for (const x of [...(spec.initContainers ?? []), ...spec.containers]) x.env = [...(x.env ?? []), { name: 'JOB_COMPLETION_INDEX', value: String(index) }];
        extra = { spec: { containers: spec.containers, initContainers: spec.initContainers, hostname: `${j.metadata.name}-${index}` }, annotations: { 'batch.kubernetes.io/job-completion-index': String(index) }, labels: { 'batch.kubernetes.io/job-completion-index': String(index) } };
        busy.add(String(index));
      }
      extra.labels = { ...extra.labels, 'batch.kubernetes.io/job-name': j.metadata.name, 'batch.kubernetes.io/controller-uid': j.metadata.uid!, 'job-name': j.metadata.name, 'controller-uid': j.metadata.uid! };
      const p = makePod(c, j, j.spec.template, name, extra, 'job-controller');
      if (!p) break;
      c.api.event(j, 'Normal', 'SuccessfulCreate', `Created pod: ${p.metadata.name}`, 'job-controller'); changed = true;
    }
    const act = c.api.list('Pod', ns).filter((p) => p.metadata.ownerReferences?.some((o) => o.uid === j.metadata.uid) && active(p));
    if (setStatus(c, j, JSON.parse(JSON.stringify({ startTime: start, active: act.length || undefined, ready: act.filter(ready).length, succeeded: succeeded || undefined, failed: failed || undefined, counted, indexes: doneIndexes.size ? [...doneIndexes] : undefined, conditions: j.status?.conditions?.filter((x: any) => x.type !== 'Suspended') })))) changed = true;
  }
  return changed;
}

function cronjobs(c: Cluster): boolean {
  let changed = false;
  const now = c.clock.now();
  for (const cj of c.api.list('CronJob')) {
    if (cj.metadata.deletionTimestamp) continue;
    const ns = cj.metadata.namespace!;
    const fields = cronFields(cj.spec.schedule)!;
    const owned = c.api.owned(cj, 'Job');
    const done = (j: Obj, type: string) => j.status?.conditions?.some((x: any) => x.type === type && x.status === 'True');
    const activeJobs = owned.filter((j) => !done(j, 'Complete') && !done(j, 'Failed'));
    let last = cj.status?.lastScheduleTime ? new Date(cj.status.lastScheduleTime).getTime() : new Date(cj.metadata.creationTimestamp!).getTime();
    const minute = Math.floor(now / 60000) * 60000;
    let due: number | null = null;
    for (let t = Math.floor(last / 60000) * 60000 + 60000; t <= minute; t += 60000) { const d = new Date(t); if (fields[0].includes(d.getUTCMinutes()) && fields[1].includes(d.getUTCHours()) && fields[2].includes(d.getUTCDate()) && fields[3].includes(d.getUTCMonth() + 1) && fields[4].includes(d.getUTCDay())) due = t; if (t < minute - 100 * 60000) t = minute - 100 * 60000; }
    if (!cj.spec.suspend) c.due(minute + 60_100);
    if (due !== null && !cj.spec.suspend) {
      cj.status = { ...cj.status, lastScheduleTime: iso(due) }; changed = true;
      if (activeJobs.length && cj.spec.concurrencyPolicy === 'Forbid') c.api.event(cj, 'Normal', 'JobAlreadyActive', 'Not starting job because prior execution is still running and concurrency policy is Forbid', 'cronjob-controller');
      else {
        if (activeJobs.length && cj.spec.concurrencyPolicy === 'Replace') for (const j of activeJobs) { c.api.delete(j); c.api.event(cj, 'Normal', 'SuccessfulDelete', `Deleted job ${j.metadata.name}`, 'cronjob-controller'); }
        const name = `${cj.metadata.name}-${due / 60000}`;
        if (!c.api.get('Job', ns, name)) try {
          c.api.create({ apiVersion: 'batch/v1', kind: 'Job', metadata: { name, namespace: ns, ownerReferences: [c.api.ref(cj)], labels: cj.spec.jobTemplate.metadata?.labels, annotations: { 'batch.kubernetes.io/cronjob-scheduled-timestamp': iso(due) } }, spec: copy(cj.spec.jobTemplate.spec) });
          c.api.event(cj, 'Normal', 'SuccessfulCreate', `Created job ${name}`, 'cronjob-controller');
        } catch (e) { if (!(e instanceof ApiError)) throw e; c.api.event(cj, 'Warning', 'FailedCreate', e.message, 'cronjob-controller'); }
      }
    }
    for (const [type, limit] of [['Complete', cj.spec.successfulJobsHistoryLimit], ['Failed', cj.spec.failedJobsHistoryLimit]] as const) {
      const old = c.api.owned(cj, 'Job').filter((j) => done(j, type)).sort((a, b) => a.metadata.creationTimestamp!.localeCompare(b.metadata.creationTimestamp!));
      for (const j of old.slice(0, Math.max(0, old.length - limit))) { c.api.delete(j); c.api.event(cj, 'Normal', 'SuccessfulDelete', `Deleted job ${j.metadata.name}`, 'cronjob-controller'); changed = true; }
    }
    const act = c.api.owned(cj, 'Job').filter((j) => !done(j, 'Complete') && !done(j, 'Failed')).map((j) => ({ apiVersion: 'batch/v1', kind: 'Job', name: j.metadata.name, namespace: ns, uid: j.metadata.uid }));
    const successes = c.api.owned(cj, 'Job').filter((j) => done(j, 'Complete')).map((j) => j.status.completionTime).sort();
    if (setStatus(c, cj, JSON.parse(JSON.stringify({ ...cj.status, active: act.length ? act : undefined, lastSuccessfulTime: successes.pop() ?? cj.status?.lastSuccessfulTime })))) changed = true;
    void last;
  }
  return changed;
}

// ------------------------------------------------------------- volumes

function volumes(c: Cluster): boolean {
  let changed = false;
  const claims = c.api.list('PersistentVolumeClaim');
  for (const claim of claims) {
    const ns = claim.metadata.namespace!; const ref = `${ns}/${claim.metadata.name}`;
    if (claim.metadata.deletionTimestamp) {
      // a claim stays while a Pod still uses it
      const used = c.api.list('Pod', ns).some((p) => p.spec.volumes?.some((v: any) => v.persistentVolumeClaim?.claimName === claim.metadata.name));
      if (!used) { claim.metadata.finalizers = []; c.api.remove(c.api.key('PersistentVolumeClaim', ns, claim.metadata.name), claim, c.api.mustRes('PersistentVolumeClaim')); changed = true; }
      continue;
    }
    if (claim.status.phase === 'Bound') {
      const pv = c.api.get('PersistentVolume', undefined, claim.spec.volumeName);
      if (!pv) { claim.status = { phase: 'Lost' }; changed = true; }
      else if (bytes(claim.spec.resources.requests.storage) > bytes(claim.status.capacity.storage)) {
        const sc = c.api.get('StorageClass', undefined, claim.spec.storageClassName ?? '');
        if (sc?.allowVolumeExpansion) { pv.spec.capacity.storage = claim.spec.resources.requests.storage; claim.status.capacity.storage = claim.spec.resources.requests.storage; c.api.event(claim, 'Normal', 'VolumeResizeSuccessful', 'Resize volume succeeded', 'external-resizer'); changed = true; }
      }
      continue;
    }
    const want = bytes(claim.spec.resources.requests.storage);
    const className = claim.spec.storageClassName ?? '';
    const pvs = c.api.list('PersistentVolume').filter((v) => v.status.phase !== 'Released' && v.status.phase !== 'Failed' && !v.metadata.deletionTimestamp);
    const fits = pvs.filter((v) => (!v.spec.claimRef || `${v.spec.claimRef.namespace}/${v.spec.claimRef.name}` === ref) && (v.spec.storageClassName ?? '') === className && bytes(v.spec.capacity.storage) >= want && claim.spec.accessModes.every((m: string) => v.spec.accessModes.includes(m)) && (!claim.spec.selector || selects(claim.spec.selector, v.metadata.labels)) && (!claim.spec.volumeName || claim.spec.volumeName === v.metadata.name)).sort((a, b) => bytes(a.spec.capacity.storage) - bytes(b.spec.capacity.storage));
    const bindTo = (pv: Obj) => {
      pv.spec.claimRef = { apiVersion: 'v1', kind: 'PersistentVolumeClaim', name: claim.metadata.name, namespace: ns, uid: claim.metadata.uid };
      pv.status = { phase: 'Bound' };
      claim.spec.volumeName = pv.metadata.name;
      claim.status = { phase: 'Bound', accessModes: pv.spec.accessModes, capacity: { storage: pv.spec.capacity.storage } };
      claim.metadata.resourceVersion = String(++c.api.rv); changed = true;
    };
    if (fits.length) { bindTo(fits[0]); continue; }
    const sc = className ? c.api.get('StorageClass', undefined, className) : undefined;
    if (!sc || sc.provisioner === 'kubernetes.io/no-provisioner') {
      c.api.event(claim, 'Normal', className ? 'WaitForFirstConsumer' : 'FailedBinding', className ? 'waiting for first consumer to be created before binding' : 'no persistent volumes available for this claim and no storage class is set', 'persistentvolume-controller');
      continue;
    }
    if (sc.volumeBindingMode === 'WaitForFirstConsumer' && !claim.metadata.annotations?.['volume.kubernetes.io/selected-node']) {
      if (!c.api.eventsFor(claim).some((e) => e.reason === 'WaitForFirstConsumer')) c.api.event(claim, 'Normal', 'WaitForFirstConsumer', 'waiting for first consumer to be created before binding', 'persistentvolume-controller');
      continue;
    }
    if (claim.spec.dataSource && !c.api.get('VolumeSnapshot', ns, claim.spec.dataSource.name)) continue;
    const key = `volume.kubernetes.io/provisioning-since`;
    const since = +(claim.metadata.annotations?.[key] ?? 0);
    if (!since) { claim.metadata.annotations = { ...claim.metadata.annotations, [key]: String(c.clock.now()) }; c.api.event(claim, 'Normal', 'Provisioning', `External provisioner is provisioning volume for claim "${ref}"`, sc.provisioner); c.due(c.clock.now() + 900); changed = true; continue; }
    if (c.clock.now() - since < 800) { c.due(since + 900); continue; }
    delete claim.metadata.annotations![key];
    const name = `pvc-${claim.metadata.uid}`;
    const node = claim.metadata.annotations?.['volume.kubernetes.io/selected-node'];
    const pv = c.api.create({ apiVersion: 'v1', kind: 'PersistentVolume', metadata: { name, annotations: { 'pv.kubernetes.io/provisioned-by': sc.provisioner } }, spec: { capacity: { storage: claim.spec.resources.requests.storage }, accessModes: claim.spec.accessModes, persistentVolumeReclaimPolicy: sc.reclaimPolicy, storageClassName: className, hostPath: { path: `/var/local-path-provisioner/${name}_${ns}_${claim.metadata.name}`, type: 'DirectoryOrCreate' }, ...(node ? { nodeAffinity: { required: { nodeSelectorTerms: [{ matchExpressions: [{ key: 'kubernetes.io/hostname', operator: 'In', values: [node] }] }] } } } : {}) } });
    if (claim.spec.dataSource) { const snap = c.api.get('VolumeSnapshot', ns, claim.spec.dataSource.name); const saved = (snap as any)?.files as Record<string, string> | undefined; const files = c.volumeFiles(name); for (const [k, v] of Object.entries(saved ?? {})) files.write(k, v); }
    bindTo(pv);
    c.api.event(claim, 'Normal', 'ProvisioningSucceeded', `Successfully provisioned volume ${name}`, sc.provisioner);
  }
  for (const pv of c.api.list('PersistentVolume')) {
    const ref = pv.spec.claimRef;
    const bound = ref && claims.find((x) => x.metadata.name === ref.name && x.metadata.namespace === ref.namespace && x.metadata.uid === ref.uid && c.api.get('PersistentVolumeClaim', ref.namespace, ref.name) === x);
    if (pv.metadata.deletionTimestamp) { if (!bound) { pv.metadata.finalizers = []; c.api.remove(c.api.key('PersistentVolume', undefined, pv.metadata.name), pv, c.api.mustRes('PersistentVolume')); c.dropVolume(pv.metadata.name); changed = true; } continue; }
    if (pv.status?.phase === 'Bound' && !bound) {
      if (pv.spec.persistentVolumeReclaimPolicy === 'Delete') { c.api.remove(c.api.key('PersistentVolume', undefined, pv.metadata.name), pv, c.api.mustRes('PersistentVolume')); c.dropVolume(pv.metadata.name); }
      else pv.status = { phase: 'Released' };
      changed = true;
    }
  }
  // a CSI driver's part: a snapshot keeps a copy of the files of a claim
  for (const s of c.api.list('VolumeSnapshot')) {
    if (s.status?.readyToUse) continue;
    const claim = c.api.get('PersistentVolumeClaim', s.metadata.namespace, s.spec.source?.persistentVolumeClaimName ?? '');
    if (!claim || claim.status.phase !== 'Bound' || !c.api.get('VolumeSnapshotClass', undefined, s.spec.volumeSnapshotClassName ?? c.api.list('VolumeSnapshotClass')[0]?.metadata.name ?? '')) continue;
    (s as any).files = c.volumeFiles(claim.spec.volumeName).all();
    const content = `snapcontent-${s.metadata.uid}`;
    c.api.create({ apiVersion: 'snapshot.storage.k8s.io/v1', kind: 'VolumeSnapshotContent', metadata: { name: content }, spec: { volumeSnapshotRef: { name: s.metadata.name, namespace: s.metadata.namespace }, driver: 'hostpath.csi.k8s.io', deletionPolicy: 'Delete' } });
    s.status = { readyToUse: true, boundVolumeSnapshotContentName: content, restoreSize: claim.status.capacity.storage, creationTime: iso(c.clock.now()) };
    changed = true;
  }
  return changed;
}

// ------------------------------------------------------------- Services and entry points

function services(c: Cluster): boolean {
  let changed = false;
  // the API server puts its own Service back if someone deletes it
  if (!c.api.get('Service', 'default', 'kubernetes')) { c.api.create({ apiVersion: 'v1', kind: 'Service', metadata: { name: 'kubernetes', namespace: 'default', labels: { component: 'apiserver', provider: 'kubernetes' } }, spec: { clusterIP: '10.96.0.1', ports: [{ name: 'https', port: 443, targetPort: 6443 }] } }); changed = true; }
  let lb = 0;
  for (const s of c.api.list('Service')) {
    const ns = s.metadata.namespace!;
    if (s.spec.type === 'LoadBalancer') {
      lb++;
      if (!s.status?.loadBalancer?.ingress) {
        const since = new Date(s.metadata.creationTimestamp!).getTime() + 3000;
        if (c.clock.now() >= since) { s.status = { loadBalancer: { ingress: [{ ip: `172.18.255.${199 + lb}` }] } }; c.api.event(s, 'Normal', 'EnsuredLoadBalancer', 'Ensured load balancer', 'service-controller'); changed = true; } else c.due(since);
      }
    } else if (s.status?.loadBalancer?.ingress) { delete s.status.loadBalancer; changed = true; }
    if (!s.spec.selector) continue;
    const pods = c.api.list('Pod', ns).filter((p) => selects({ matchLabels: s.spec.selector }, p.metadata.labels) && p.status?.podIP && !['Succeeded', 'Failed'].includes(p.status.phase));
    const endpoints = pods.sort((a, b) => a.status.podIP.localeCompare(b.status.podIP, 'en', { numeric: true })).map((p) => ({ addresses: [p.status.podIP], conditions: { ready: ready(p), serving: ready(p), terminating: !!p.metadata.deletionTimestamp }, nodeName: p.spec.nodeName, targetRef: { kind: 'Pod', name: p.metadata.name, namespace: ns, uid: p.metadata.uid }, ...(p.spec.hostname ? { hostname: p.spec.hostname } : {}) }));
    const ports = (s.spec.ports ?? []).map((sp: any) => { const t = sp.targetPort ?? sp.port; const n = typeof t === 'number' ? t : /^\d+$/.test(t) ? +t : pods[0]?.spec.containers.flatMap((x: any) => x.ports ?? []).find((x: any) => x.name === t)?.containerPort ?? sp.port; return { name: sp.name ?? '', port: n, protocol: sp.protocol ?? 'TCP' }; });
    let slice = c.api.list('EndpointSlice', ns).find((e) => e.metadata.ownerReferences?.[0]?.uid === s.metadata.uid);
    if (!slice) { slice = c.api.create({ apiVersion: 'discovery.k8s.io/v1', kind: 'EndpointSlice', metadata: { name: `${s.metadata.name}-${c.api.random.name()}`, namespace: ns, ownerReferences: [c.api.ref(s)], labels: { ...s.metadata.labels, 'endpointslice.kubernetes.io/managed-by': 'endpointslice-controller.k8s.io', 'kubernetes.io/service-name': s.metadata.name, ...(s.spec.clusterIP === 'None' ? { 'service.kubernetes.io/headless': '' } : {}) } }, addressType: 'IPv4', endpoints: [], ports: [] } as Obj); changed = true; }
    if (!sameJSON(slice.endpoints, endpoints) || !sameJSON(slice.ports, ports)) { slice.endpoints = endpoints; slice.ports = ports; slice.metadata.resourceVersion = String(++c.api.rv); changed = true; }
  }
  for (const ing of c.api.list('Ingress')) {
    const cls = ing.spec.ingressClassName; const known = cls ? c.api.get('IngressClass', undefined, cls) : c.api.list('IngressClass').find((x) => x.metadata.annotations?.['ingressclass.kubernetes.io/is-default-class'] === 'true');
    const address = known ? c.ingressIP : undefined;
    if (address && ing.status?.loadBalancer?.ingress?.[0]?.ip !== address) { ing.status = { loadBalancer: { ingress: [{ ip: address }] } }; c.api.event(ing, 'Normal', 'Sync', 'Scheduled for sync', 'nginx-ingress-controller'); changed = true; }
  }
  for (const g of c.api.list('Gateway')) {
    const known = c.api.get('GatewayClass', undefined, g.spec.gatewayClassName);
    const status = known ? { addresses: [{ type: 'IPAddress', value: '172.18.255.101' }], conditions: [{ type: 'Accepted', status: 'True', reason: 'Accepted', message: '' }, { type: 'Programmed', status: 'True', reason: 'Programmed', message: '' }] } : { conditions: [{ type: 'Accepted', status: 'Unknown', reason: 'Pending', message: 'Waiting for controller' }, { type: 'Programmed', status: 'Unknown', reason: 'Pending', message: 'Waiting for controller' }] };
    if (setStatus(c, g, status)) changed = true;
  }
  for (const r of c.api.list('HTTPRoute')) {
    const parents = (r.spec.parentRefs ?? []).filter((p: any) => c.api.get('Gateway', p.namespace ?? r.metadata.namespace, p.name)).map((p: any) => { const missing = (r.spec.rules ?? []).flatMap((x: any) => x.backendRefs ?? []).find((b: any) => !c.api.get('Service', b.namespace ?? r.metadata.namespace, b.name)); return { parentRef: p, controllerName: 'example.com/gateway-controller', conditions: [{ type: 'Accepted', status: 'True', reason: 'Accepted', message: '' }, { type: 'ResolvedRefs', status: missing ? 'False' : 'True', reason: missing ? 'BackendNotFound' : 'ResolvedRefs', message: '' }] }; });
    if (setStatus(c, r, { parents })) changed = true;
  }
  return changed;
}

// ------------------------------------------------------------- autoscaling

export function metrics(c: Cluster, h: Obj): { target: number; current?: number; kind: string; name: string }[] {
  const ref = h.spec.scaleTargetRef; const t = c.api.get(ref.kind, h.metadata.namespace, ref.name);
  const pods = t ? c.api.list('Pod', h.metadata.namespace).filter((p) => selects(t.spec.selector, p.metadata.labels) && ready(p)) : [];
  return (h.spec.metrics ?? [{ type: 'Resource', resource: { name: 'cpu', target: { type: 'Utilization', averageUtilization: 80 } } }]).map((m: any) => {
    const name = m.resource?.name ?? 'cpu';
    const util = m.resource?.target.type === 'Utilization';
    const target = util ? m.resource.target.averageUtilization : name === 'cpu' ? cpu(m.resource?.target.averageValue) : bytes(m.resource?.target.averageValue);
    let current: number | undefined;
    if (pods.length) {
      const request = pods.reduce((a, p) => a + podAmounts(p)[`requests.${name}`], 0);
      const used = pods.reduce((a, p) => a + usageOf(c, p)[name as 'cpu' | 'memory'], 0);
      current = util ? (request ? Math.round((used / request) * 100) : undefined) : Math.round(used / pods.length);
    }
    return { target, current, kind: util ? 'util' : 'value', name };
  });
}
/** What a Pod uses, counting the requests that load generators send to its Service. */
export function usageOf(c: Cluster, p: Obj): { cpu: number; memory: number } {
  const base = c.kubelet.usage(p);
  for (const s of c.api.list('Service', p.metadata.namespace)) {
    if (!s.spec.selector || !selects({ matchLabels: s.spec.selector }, p.metadata.labels) || !ready(p)) continue;
    const sources = loadSources(c, s);
    if (!sources) continue;
    const share = c.net.endpoints(s).length || 1;
    const limit = cpu(p.spec.containers[0].resources?.limits?.cpu) || 2000;
    base.cpu = Math.min(limit, base.cpu + Math.round((sources * 480) / share));
  }
  return base;
}
export function loadSources(c: Cluster, s: Obj): number {
  const names = [s.metadata.name, `${s.metadata.name}.${s.metadata.namespace}`, `${s.metadata.name}.${s.metadata.namespace}.svc.cluster.local`];
  return c.api.list('Pod').filter((p) => ready(p) && p.spec.containers.some((x: any) => { const line = [...(x.command ?? []), ...(x.args ?? [])].join(' '); const m = line.match(/while .*?(?:wget|curl)[^;]*?https?:\/\/([\w.-]+)/); return m && names.includes(m[1]) && (p.metadata.namespace === s.metadata.namespace || m[1].includes('.')); })).length;
}

function autoscalers(c: Cluster): boolean {
  let changed = false;
  const now = c.clock.now();
  for (const h of c.api.list('HorizontalPodAutoscaler')) {
    const ref = h.spec.scaleTargetRef; const t = c.api.get(ref.kind, h.metadata.namespace, ref.name);
    const last = h.status?.checked ?? 0;
    const hasMetrics = !!c.api.get('Deployment', 'kube-system', 'metrics-server');
    c.due(last + 15_100);
    if (now - last < 15_000) continue;
    if (!t) { h.status = { checked: now, currentReplicas: 0, desiredReplicas: 0, conditions: [{ type: 'AbleToScale', status: 'False', reason: 'FailedGetScale', message: `the HPA controller was unable to get the target's current scale: ${ref.kind.toLowerCase()}s/scale.apps "${ref.name}" not found` }] }; c.api.event(h, 'Warning', 'FailedGetScale', `${ref.kind.toLowerCase()}s/scale.apps "${ref.name}" not found`, 'horizontal-pod-autoscaler'); changed = true; continue; }
    const current = t.spec.replicas;
    const m = hasMetrics ? metrics(c, h) : metrics(c, h).map((x) => ({ ...x, current: undefined }));
    const known = m.filter((x) => x.current !== undefined);
    const lastScale = h.status?.lastScaleTime ? new Date(h.status.lastScaleTime).getTime() : 0;
    const history: [number, number][] = h.status?.history ?? [];
    let desired = current;
    const conditions: any[] = [{ type: 'AbleToScale', status: 'True', reason: 'SucceededGetScale', message: "the HPA controller was able to get the target's current scale" }];
    if (!known.length) {
      const request = m[0]?.kind === 'util' && t.spec.template.spec.containers.some((x: any) => !x.resources?.requests?.[m[0].name]);
      const why = !hasMetrics ? 'failed to get cpu utilization: unable to get metrics for resource cpu: unable to fetch metrics from resource metrics API: the server could not find the requested resource (get pods.metrics.k8s.io)' : request ? `failed to get cpu utilization: missing request for cpu in container ${t.spec.template.spec.containers[0].name} of Pod` : 'failed to get cpu utilization: unable to get metrics for resource cpu: no metrics returned from resource metrics API';
      conditions.push({ type: 'ScalingActive', status: 'False', reason: 'FailedGetResourceMetric', message: `the HPA was unable to compute the replica count: ${why}` });
      c.api.event(h, 'Warning', 'FailedGetResourceMetric', why, 'horizontal-pod-autoscaler');
      changed = true;
    } else {
      const wants = known.map((x) => { const ratio = x.current! / x.target; return Math.abs(ratio - 1) <= 0.1 ? current : Math.ceil(current * ratio); });
      desired = Math.max(...wants);
      desired = Math.min(h.spec.maxReplicas, Math.max(h.spec.minReplicas, desired, 0));
      desired = Math.min(desired, Math.max(2 * current, current + 4, h.spec.minReplicas));
      history.push([now, desired]);
      const window = (h.spec.behavior?.scaleDown?.stabilizationWindowSeconds ?? 300) * 1000;
      while (history.length && history[0][0] < now - window) history.shift();
      if (desired < current) desired = Math.max(desired, Math.min(current, Math.max(...history.map((x) => x[1]))));
      conditions.push({ type: 'ScalingActive', status: 'True', reason: 'ValidMetricFound', message: 'the HPA was able to successfully calculate a replica count from cpu resource utilization (percentage of request)' });
    }
    if (desired !== current) {
      t.spec.replicas = desired; t.metadata.generation = (t.metadata.generation ?? 1) + 1; t.metadata.resourceVersion = String(++c.api.rv);
      c.api.event(h, 'Normal', 'SuccessfulRescale', `New size: ${desired}; reason: ${desired > current ? 'cpu resource utilization (percentage of request) above target' : 'All metrics below target'}`, 'horizontal-pod-autoscaler');
      changed = true;
    }
    const status = { checked: now, history, currentReplicas: current, desiredReplicas: desired, currentMetrics: m.map((x) => ({ name: x.name, current: x.current, target: x.target, kind: x.kind })), lastScaleTime: desired !== current ? iso(now) : lastScale ? iso(lastScale) : undefined, conditions };
    if (setStatus(c, h, JSON.parse(JSON.stringify(status)))) changed = true;
  }
  return changed;
}

// ------------------------------------------------------------- clean-up, budgets, quotas

/** Objects whose owner is gone are removed. */
function collect(c: Cluster): boolean {
  let changed = false;
  const all = c.api.everything();
  const uids = new Set(all.map((o) => o.metadata.uid));
  for (const o of all) {
    const owners = o.metadata.ownerReferences;
    if (!owners?.length || o.metadata.deletionTimestamp || o.kind === 'Node') continue;
    if (owners.every((p) => p.kind !== 'Node' && !uids.has(p.uid))) { c.api.delete(o); changed = true; }
  }
  return changed;
}

export function budgetState(c: Cluster, b: Obj) {
  const pods = c.api.list('Pod', b.metadata.namespace).filter((p) => selects(b.spec.selector, p.metadata.labels) && active(p));
  const healthy = pods.filter(ready).length;
  const expected = pods.length;
  const desired = b.spec.minAvailable !== undefined ? amount(b.spec.minAvailable, expected, true) : expected - amount(b.spec.maxUnavailable, expected, true);
  return { currentHealthy: healthy, desiredHealthy: Math.max(0, desired), expectedPods: expected, disruptionsAllowed: Math.max(0, healthy - desired) };
}
function budgets(c: Cluster): boolean {
  let changed = false;
  for (const b of c.api.list('PodDisruptionBudget')) if (setStatus(c, b, budgetState(c, b))) changed = true;
  return changed;
}
function quotas(c: Cluster): boolean {
  let changed = false;
  for (const q of c.api.list('ResourceQuota')) {
    const used = Object.fromEntries(Object.keys(q.spec?.hard ?? {}).map((k) => [k, showAmount(k, quotaUsed(c.api, q.metadata.namespace!, k))]));
    if (setStatus(c, q, { hard: q.spec.hard, used })) changed = true;
  }
  return changed;
}
export { readAmount };
