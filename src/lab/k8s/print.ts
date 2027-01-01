// How kubectl writes objects: one line each for `get`, a page each for `describe`.

import { podAmounts, quotaUsed, showAmount } from './admission';
import { budgetState, metrics } from './controllers';
import type { Cluster } from './cluster';
import { qos } from './kubelet';
import { age, bytes, cpu, fmtBytes, fmtCpu, rfc1123, selectorText, type Obj } from './util';

const since = (c: Cluster, t?: string) => (t ? age(c.clock.now() - new Date(t).getTime()) : '<unknown>');
const kv = (m?: Record<string, string>) => Object.entries(m ?? {}).sort().map(([k, v]) => `${k}=${v}`).join(',') || '<none>';

export function podRows(p: Obj) {
  const inits: any[] = p.spec.initContainers ?? [];
  const sidecars = new Set(inits.filter((c) => c.restartPolicy === 'Always').map((c) => c.name));
  const total = p.spec.containers.length + sidecars.size;
  const cs: any[] = p.status?.containerStatuses ?? []; const is: any[] = p.status?.initContainerStatuses ?? [];
  const readyCount = cs.filter((c) => c.ready).length + is.filter((c) => sidecars.has(c.name) && c.ready).length;
  let reason: string = p.status?.reason ?? p.status?.phase ?? 'Pending';
  if (p.status?.conditions?.some((x: any) => x.type === 'PodScheduled' && x.reason === 'SchedulingGated')) reason = 'SchedulingGated';
  const restarts = [...cs, ...is].reduce((a, c) => a + c.restartCount, 0);
  const lastEnd = Math.max(0, ...[...cs, ...is].map((c) => (c.lastState?.terminated ? new Date(c.lastState.terminated.finishedAt).getTime() : 0)));
  let initializing = false;
  for (const [i, c] of is.entries()) {
    const done = c.state.terminated?.exitCode === 0; const side = sidecars.has(c.name);
    if (done || (side && c.started)) continue;
    initializing = true;
    if (c.state.terminated) reason = c.state.terminated.reason ? `Init:${c.state.terminated.reason}` : `Init:ExitCode:${c.state.terminated.exitCode}`;
    else if (c.state.waiting?.reason && c.state.waiting.reason !== 'PodInitializing' && c.state.waiting.reason !== 'ContainerCreating') reason = `Init:${c.state.waiting.reason}`;
    else reason = `Init:${i}/${inits.length}`;
    break;
  }
  if (!initializing) {
    let running = false;
    for (const c of [...cs].reverse()) {
      if (c.state.waiting?.reason) reason = c.state.waiting.reason;
      else if (c.state.terminated) reason = c.state.terminated.reason || `ExitCode:${c.state.terminated.exitCode}`;
      else if (c.state.running && c.ready) running = true;
    }
    if (reason === 'Completed' && running) reason = p.status.conditions?.some((x: any) => x.type === 'Ready' && x.status === 'True') ? 'Running' : 'NotReady';
  }
  if (p.metadata.deletionTimestamp) reason = p.status?.phase === 'Failed' || p.status?.phase === 'Succeeded' ? reason : 'Terminating';
  return { ready: `${readyCount}/${total}`, reason, restarts, lastEnd };
}

export interface Columns { head: string[]; row(o: Obj): string[]; wide?: number }

const images = (t: any) => [t.containers.map((x: any) => x.name).join(','), t.containers.map((x: any) => x.image).join(',')];
const first = (o: Obj) => o.status?.conditions?.find((x: any) => (x.type === 'Complete' || x.type === 'Failed' || x.type === 'Suspended') && x.status === 'True')?.type;
const ports = (s: Obj) => (s.spec.ports ?? []).map((p: any) => `${p.port}${p.nodePort ? `:${p.nodePort}` : ''}/${p.protocol ?? 'TCP'}`).join(',') || '<none>';
const external = (s: Obj) => (s.spec.type === 'ExternalName' ? s.spec.externalName : s.spec.externalIPs?.join(',') ?? (s.spec.type === 'LoadBalancer' ? s.status?.loadBalancer?.ingress?.map((x: any) => x.ip).join(',') ?? '<pending>' : '<none>'));
const modes = (m: string[] = []) => m.map((x) => ({ ReadWriteOnce: 'RWO', ReadOnlyMany: 'ROX', ReadWriteMany: 'RWX', ReadWriteOncePod: 'RWOP' } as Record<string, string>)[x] ?? x).join(',');
export const roles = (n: Obj) => Object.keys(n.metadata.labels ?? {}).filter((k) => k.startsWith('node-role.kubernetes.io/')).map((k) => k.split('/')[1]).join(',') || '<none>';
export const nodeStatus = (n: Obj) => `${n.status.conditions.find((x: any) => x.type === 'Ready').status === 'True' ? 'Ready' : 'NotReady'}${n.spec.unschedulable ? ',SchedulingDisabled' : ''}`;
export function hpaTargets(c: Cluster, h: Obj) {
  const list = h.status?.currentMetrics ?? metrics(c, h).map((m) => ({ ...m, current: undefined }));
  return list.map((m: any) => { const show = (v: number) => (m.kind === 'util' ? `${v}%` : m.name === 'cpu' ? fmtCpu(v) : fmtBytes(v)); return `${m.name}: ${m.current === undefined ? '<unknown>' : show(m.current)}/${show(m.target)}`; }).join(', ');
}

export function columns(c: Cluster, kind: string): Columns {
  const AGE = (o: Obj) => since(c, o.metadata.creationTimestamp);
  const name = (o: Obj) => o.metadata.name;
  switch (kind) {
    case 'Pod': return { head: ['NAME', 'READY', 'STATUS', 'RESTARTS', 'AGE', 'IP', 'NODE', 'NOMINATED NODE', 'READINESS GATES'], wide: 5, row: (p) => { const r = podRows(p); return [name(p), r.ready, r.reason, r.restarts && r.lastEnd ? `${r.restarts} (${age(c.clock.now() - r.lastEnd)} ago)` : String(r.restarts), AGE(p), p.status?.podIP ?? '<none>', p.spec.nodeName ?? '<none>', p.status?.nominatedNodeName ?? '<none>', p.spec.readinessGates ? `0/${p.spec.readinessGates.length}` : '<none>']; } };
    case 'Deployment': return { head: ['NAME', 'READY', 'UP-TO-DATE', 'AVAILABLE', 'AGE', 'CONTAINERS', 'IMAGES', 'SELECTOR'], wide: 5, row: (d) => [name(d), `${d.status?.readyReplicas ?? 0}/${d.spec.replicas}`, String(d.status?.updatedReplicas ?? 0), String(d.status?.availableReplicas ?? 0), AGE(d), ...images(d.spec.template.spec), selectorText(d.spec.selector)] };
    case 'ReplicaSet': return { head: ['NAME', 'DESIRED', 'CURRENT', 'READY', 'AGE', 'CONTAINERS', 'IMAGES', 'SELECTOR'], wide: 5, row: (d) => [name(d), String(d.spec.replicas), String(d.status?.replicas ?? 0), String(d.status?.readyReplicas ?? 0), AGE(d), ...images(d.spec.template.spec), selectorText(d.spec.selector)] };
    case 'StatefulSet': return { head: ['NAME', 'READY', 'AGE', 'CONTAINERS', 'IMAGES'], wide: 3, row: (d) => [name(d), `${d.status?.readyReplicas ?? 0}/${d.spec.replicas}`, AGE(d), ...images(d.spec.template.spec)] };
    case 'DaemonSet': return { head: ['NAME', 'DESIRED', 'CURRENT', 'READY', 'UP-TO-DATE', 'AVAILABLE', 'NODE SELECTOR', 'AGE', 'CONTAINERS', 'IMAGES', 'SELECTOR'], wide: 8, row: (d) => { const n = d.metadata.namespace === 'kube-system' ? c.nodeNames().length : undefined; const s = d.status ?? {}; return [name(d), String(n ?? s.desiredNumberScheduled ?? 0), String(n ?? s.currentNumberScheduled ?? 0), String(n ?? s.numberReady ?? 0), String(n ?? s.updatedNumberScheduled ?? 0), String(n ?? s.numberAvailable ?? 0), kv(d.spec.template.spec.nodeSelector), AGE(d), ...images(d.spec.template.spec), selectorText(d.spec.selector)]; } };
    case 'Job': return { head: ['NAME', 'STATUS', 'COMPLETIONS', 'DURATION', 'AGE', 'CONTAINERS', 'IMAGES', 'SELECTOR'], wide: 5, row: (j) => { const s = j.status ?? {}; const state = first(j) ?? 'Running'; const dur = s.startTime ? age((s.completionTime ? new Date(s.completionTime).getTime() : c.clock.now()) - new Date(s.startTime).getTime()) : ''; return [name(j), state, j.spec.completions === undefined ? `${s.succeeded ?? 0}/1 of ${j.spec.parallelism}` : `${s.succeeded ?? 0}/${j.spec.completions}`, dur, AGE(j), ...images(j.spec.template.spec), `batch.kubernetes.io/controller-uid=${j.metadata.uid}`]; } };
    case 'CronJob': return { head: ['NAME', 'SCHEDULE', 'TIMEZONE', 'SUSPEND', 'ACTIVE', 'LAST SCHEDULE', 'AGE', 'CONTAINERS', 'IMAGES', 'SELECTOR'], wide: 7, row: (j) => [name(j), j.spec.schedule, j.spec.timeZone ?? '<none>', j.spec.suspend ? 'True' : 'False', String(j.status?.active?.length ?? 0), j.status?.lastScheduleTime ? since(c, j.status.lastScheduleTime) : '<none>', AGE(j), ...images(j.spec.jobTemplate.spec.template.spec), '<none>'] };
    case 'Service': return { head: ['NAME', 'TYPE', 'CLUSTER-IP', 'EXTERNAL-IP', 'PORT(S)', 'AGE', 'SELECTOR'], wide: 6, row: (s) => [name(s), s.spec.type, s.spec.clusterIP ?? '<none>', external(s), ports(s), AGE(s), kv(s.spec.selector)] };
    case 'EndpointSlice': return { head: ['NAME', 'ADDRESSTYPE', 'PORTS', 'ENDPOINTS', 'AGE'], row: (e) => [name(e), e.addressType, e.ports?.map((p: any) => p.port).join(',') || '<unset>', list(e.endpoints?.flatMap((x: any) => x.addresses)), AGE(e)] };
    case 'ConfigMap': return { head: ['NAME', 'DATA', 'AGE'], row: (o) => [name(o), String(Object.keys(o.data ?? {}).length + Object.keys(o.binaryData ?? {}).length), AGE(o)] };
    case 'Secret': return { head: ['NAME', 'TYPE', 'DATA', 'AGE'], row: (o) => [name(o), o.type ?? 'Opaque', String(Object.keys(o.data ?? {}).length), AGE(o)] };
    case 'Namespace': return { head: ['NAME', 'STATUS', 'AGE'], row: (o) => [name(o), o.status?.phase ?? 'Active', AGE(o)] };
    case 'Node': return { head: ['NAME', 'STATUS', 'ROLES', 'AGE', 'VERSION', 'INTERNAL-IP', 'EXTERNAL-IP', 'OS-IMAGE', 'KERNEL-VERSION', 'CONTAINER-RUNTIME'], wide: 5, row: (n) => [name(n), nodeStatus(n), roles(n), AGE(n), n.status.nodeInfo.kubeletVersion, n.status.addresses[0].address, '<none>', n.status.nodeInfo.osImage, `${n.status.nodeInfo.kernelVersion} (amd64)`, n.status.nodeInfo.containerRuntimeVersion] };
    case 'ServiceAccount': return { head: ['NAME', 'AGE'], row: (o) => [name(o), AGE(o)] };
    case 'PersistentVolume': return { head: ['NAME', 'CAPACITY', 'ACCESS MODES', 'RECLAIM POLICY', 'STATUS', 'CLAIM', 'STORAGECLASS', 'VOLUMEATTRIBUTESCLASS', 'REASON', 'AGE', 'VOLUMEMODE'], wide: 10, row: (v) => [name(v), v.spec.capacity.storage, modes(v.spec.accessModes), v.spec.persistentVolumeReclaimPolicy, v.metadata.deletionTimestamp ? 'Terminating' : v.status?.phase ?? 'Available', v.spec.claimRef ? `${v.spec.claimRef.namespace}/${v.spec.claimRef.name}` : '', v.spec.storageClassName ?? '', '<unset>', '', AGE(v), v.spec.volumeMode] };
    case 'PersistentVolumeClaim': return { head: ['NAME', 'STATUS', 'VOLUME', 'CAPACITY', 'ACCESS MODES', 'STORAGECLASS', 'VOLUMEATTRIBUTESCLASS', 'AGE', 'VOLUMEMODE'], wide: 8, row: (v) => [name(v), v.metadata.deletionTimestamp ? 'Terminating' : v.status?.phase ?? 'Pending', v.spec.volumeName ?? '', v.status?.capacity?.storage ?? '', modes(v.status?.accessModes), v.spec.storageClassName ?? '', '<unset>', AGE(v), v.spec.volumeMode] };
    case 'StorageClass': return { head: ['NAME', 'PROVISIONER', 'RECLAIMPOLICY', 'VOLUMEBINDINGMODE', 'ALLOWVOLUMEEXPANSION', 'AGE'], row: (s) => [`${name(s)}${s.metadata.annotations?.['storageclass.kubernetes.io/is-default-class'] === 'true' ? ' (default)' : ''}`, s.provisioner, s.reclaimPolicy, s.volumeBindingMode, String(!!s.allowVolumeExpansion), AGE(s)] };
    case 'Ingress': return { head: ['NAME', 'CLASS', 'HOSTS', 'ADDRESS', 'PORTS', 'AGE'], row: (i) => [name(i), i.spec.ingressClassName ?? '<none>', i.spec.rules?.map((r: any) => r.host ?? '*').join(',') ?? '*', i.status?.loadBalancer?.ingress?.[0]?.ip ?? '', i.spec.tls ? '80, 443' : '80', AGE(i)] };
    case 'IngressClass': return { head: ['NAME', 'CONTROLLER', 'PARAMETERS', 'AGE'], row: (i) => [name(i), i.spec.controller, '<none>', AGE(i)] };
    case 'NetworkPolicy': return { head: ['NAME', 'POD-SELECTOR', 'AGE'], row: (n) => [name(n), selectorText(n.spec.podSelector), AGE(n)] };
    case 'HorizontalPodAutoscaler': return { head: ['NAME', 'REFERENCE', 'TARGETS', 'MINPODS', 'MAXPODS', 'REPLICAS', 'AGE'], row: (h) => [name(h), `${h.spec.scaleTargetRef.kind}/${h.spec.scaleTargetRef.name}`, hpaTargets(c, h), String(h.spec.minReplicas), String(h.spec.maxReplicas), String(h.status?.currentReplicas ?? 0), AGE(h)] };
    case 'ResourceQuota': return { head: ['NAME', 'REQUEST', 'LIMIT', 'AGE'], row: (q) => { const keys = Object.keys(q.spec.hard ?? {}).sort(); const line = (ks: string[]) => ks.map((k) => `${k}: ${showAmount(k, quotaUsed(c.api, q.metadata.namespace!, k))}/${q.spec.hard[k]}`).join(', '); return [name(q), line(keys.filter((k) => !k.startsWith('limits.'))), line(keys.filter((k) => k.startsWith('limits.'))), AGE(q)]; } };
    case 'LimitRange': return { head: ['NAME', 'CREATED AT'], row: (o) => [name(o), o.metadata.creationTimestamp!] };
    case 'PodDisruptionBudget': return { head: ['NAME', 'MIN AVAILABLE', 'MAX UNAVAILABLE', 'ALLOWED DISRUPTIONS', 'AGE'], row: (b) => [name(b), String(b.spec.minAvailable ?? 'N/A'), String(b.spec.maxUnavailable ?? 'N/A'), String(budgetState(c, b).disruptionsAllowed), AGE(b)] };
    case 'PriorityClass': return { head: ['NAME', 'VALUE', 'GLOBAL-DEFAULT', 'AGE', 'PREEMPTIONPOLICY'], row: (p) => [name(p), String(p.value), String(!!p.globalDefault), AGE(p), p.preemptionPolicy ?? 'PreemptLowerPriority'] };
    case 'Role': case 'ClusterRole': case 'CustomResourceDefinition': return { head: ['NAME', 'CREATED AT'], row: (o) => [name(o), o.metadata.creationTimestamp!] };
    case 'RoleBinding': case 'ClusterRoleBinding': return { head: ['NAME', 'ROLE', 'AGE', 'USERS', 'GROUPS', 'SERVICEACCOUNTS'], wide: 3, row: (o) => { const s = (k: string) => (o.subjects ?? []).filter((x: any) => x.kind === k).map((x: any) => (k === 'ServiceAccount' ? `${x.namespace}/${x.name}` : x.name)).join(', '); return [name(o), `${o.roleRef.kind}/${o.roleRef.name}`, AGE(o), s('User'), s('Group'), s('ServiceAccount')]; } };
    case 'GatewayClass': return { head: ['NAME', 'CONTROLLER', 'ACCEPTED', 'AGE'], row: (g) => [name(g), g.spec.controllerName, 'True', AGE(g)] };
    case 'Gateway': return { head: ['NAME', 'CLASS', 'ADDRESS', 'PROGRAMMED', 'AGE'], row: (g) => [name(g), g.spec.gatewayClassName, g.status?.addresses?.[0]?.value ?? '', g.status?.conditions?.find((x: any) => x.type === 'Programmed')?.status ?? 'Unknown', AGE(g)] };
    case 'HTTPRoute': return { head: ['NAME', 'HOSTNAMES', 'AGE'], row: (r) => [name(r), r.spec.hostnames ? JSON.stringify(r.spec.hostnames) : '', AGE(r)] };
    case 'ControllerRevision': return { head: ['NAME', 'CONTROLLER', 'REVISION', 'AGE'], row: (r) => [name(r), `${r.metadata.ownerReferences?.[0]?.kind.toLowerCase()}.apps/${r.metadata.ownerReferences?.[0]?.name}`, String(r.revision), AGE(r)] };
    case 'ValidatingAdmissionPolicy': return { head: ['NAME', 'VALIDATIONS', 'PARAMKIND', 'AGE'], row: (v) => [name(v), String(v.spec.validations?.length ?? 0), '<unset>', AGE(v)] };
    case 'ValidatingAdmissionPolicyBinding': return { head: ['NAME', 'POLICYNAME', 'PARAMREF', 'AGE'], row: (v) => [name(v), v.spec.policyName, '<unset>', AGE(v)] };
    case 'VolumeSnapshot': return { head: ['NAME', 'READYTOUSE', 'SOURCEPVC', 'SOURCESNAPSHOTCONTENT', 'RESTORESIZE', 'SNAPSHOTCLASS', 'SNAPSHOTCONTENT', 'CREATIONTIME', 'AGE'], row: (s) => [name(s), String(!!s.status?.readyToUse), s.spec.source.persistentVolumeClaimName, '', s.status?.restoreSize ?? '', s.spec.volumeSnapshotClassName ?? '', s.status?.boundVolumeSnapshotContentName ?? '', s.status?.creationTime ? since(c, s.status.creationTime) : '', AGE(s)] };
    case 'VolumeSnapshotClass': return { head: ['NAME', 'DRIVER', 'DELETIONPOLICY', 'AGE'], row: (s) => [name(s), s.driver, s.deletionPolicy, AGE(s)] };
    case 'VolumeSnapshotContent': return { head: ['NAME', 'DRIVER', 'VOLUMESNAPSHOT', 'AGE'], row: (s) => [name(s), s.spec.driver, s.spec.volumeSnapshotRef.name, AGE(s)] };
    case 'Lease': return { head: ['NAME', 'HOLDER', 'AGE'], row: (o) => [name(o), o.spec.holderIdentity, AGE(o)] };
    default: {
      const res = c.api.res(kind); const crd = res?.custom ? c.api.crdFor(res) : undefined;
      const extra: any[] = crd?.spec.versions.find((v: any) => v.storage)?.additionalPrinterColumns ?? [];
      const at = (o: any, path: string) => path.split('.').filter(Boolean).reduce((v: any, k) => v?.[k], o);
      return { head: ['NAME', ...(extra.length ? extra.map((e) => e.name.toUpperCase()) : ['AGE'])], row: (o) => [name(o), ...(extra.length ? extra.map((e) => (e.type === 'date' ? since(c, at(o, e.jsonPath)) : String(at(o, e.jsonPath) ?? ''))) : [AGE(o)])] };
    }
  }
}
const list = (items: string[] = []) => (items.length ? `${items.slice(0, 3).join(',')}${items.length > 3 ? ` + ${items.length - 3} more...` : ''}` : '<unset>');

// ------------------------------------------------------------- describe

/** "Name:  value" lines with the values lined up. */
const fields = (rows: [string, string][], width = 0) => { const w = width || Math.max(...rows.map((r) => r[0].length)) + 3; return rows.map(([k, v]) => `${`${k}:`.padEnd(w)}${v}`.replace(/\s+$/, '')).join('\n') + '\n'; };
const map = (m: Record<string, string> | undefined, sep = '=', w = 0) => { const e = Object.entries(m ?? {}).sort(); return e.length ? e.map(([k, v]) => `${k}${sep}${v}`).join(`\n${' '.repeat(w)}`) : '<none>'; };
const pad = (rows: string[][], indent = '  ', gap = 2) => { const w: number[] = []; for (const r of rows) r.forEach((x, i) => { w[i] = Math.max(w[i] ?? 0, x.length); }); return rows.map((r) => indent + r.map((x, i) => (i === r.length - 1 ? x : x.padEnd(w[i] + gap))).join('').replace(/\s+$/, '')).join('\n') + '\n'; };

export function events(c: Cluster, o: Obj): string {
  const list = c.api.eventsFor(o);
  if (!list.length) return 'Events:                   <none>\n'.replace(/ {19}/, '  ');
  return `Events:\n${pad([['Type', 'Reason', 'Age', 'From', 'Message'], ['----', '------', '----', '----', '-------'], ...list.map((e) => [e.type, e.reason, e.count > 1 ? `${age(c.clock.now() - e.last)} (x${e.count} over ${age(c.clock.now() - e.first)})` : age(c.clock.now() - e.last), e.from, e.message])])}`;
}

function containers(cs: any[], statuses: any[] | undefined, indent: string): string {
  let out = '';
  const line = (k: string, v: string) => { out += `${indent}  ${`${k}:`.padEnd(15)}${v}\n`.replace(/\s+\n$/, '\n'); };
  for (const x of cs) {
    const s = statuses?.find((y) => y.name === x.name);
    out += `${indent}${x.name}:\n`;
    if (s) { line('Container ID', s.containerID ?? ''); }
    line('Image', x.image);
    if (s) line('Image ID', s.imageID);
    line(x.ports?.length > 1 ? 'Ports' : 'Port', x.ports?.map((p: any) => `${p.containerPort}/${p.protocol ?? 'TCP'}${p.name ? ` (${p.name})` : ''}`).join(', ') || '<none>');
    line(x.ports?.length > 1 ? 'Host Ports' : 'Host Port', x.ports?.map((p: any) => `${p.hostPort ?? 0}/${p.protocol ?? 'TCP'}`).join(', ') || '<none>');
    if (x.command) { out += `${indent}  Command:\n`; for (const w of x.command) out += `${indent}    ${String(w).split('\n').join(`\n${indent}    `)}\n`; }
    if (x.args) { out += `${indent}  Args:\n`; for (const w of x.args) out += `${indent}    ${String(w).split('\n').join(`\n${indent}    `)}\n`; }
    if (s) {
      const show = (state: any, label: string) => {
        if (state.running) { line(label, 'Running'); out += `${indent}    ${'Started:'.padEnd(13)}${rfc1123(state.running.startedAt)}\n`; }
        else if (state.terminated) { const t = state.terminated; line(label, 'Terminated'); out += `${indent}    ${'Reason:'.padEnd(13)}${t.reason}\n${indent}    ${'Exit Code:'.padEnd(13)}${t.exitCode}\n${indent}    ${'Started:'.padEnd(13)}${rfc1123(t.startedAt)}\n${indent}    ${'Finished:'.padEnd(13)}${rfc1123(t.finishedAt)}\n`; }
        else { line(label, 'Waiting'); if (state.waiting?.reason) out += `${indent}    ${'Reason:'.padEnd(13)}${state.waiting.reason}\n`; }
      };
      show(s.state, 'State');
      if (s.lastState?.terminated) show(s.lastState, 'Last State');
      line('Ready', s.ready ? 'True' : 'False');
      line('Restart Count', String(s.restartCount));
    }
    for (const [k, label] of [['limits', 'Limits'], ['requests', 'Requests']] as const) if (Object.keys(x.resources?.[k] ?? {}).length) { out += `${indent}  ${label}:\n`; for (const [r, v] of Object.entries(x.resources[k])) out += `${indent}    ${`${r}:`.padEnd(9)}${v}\n`; }
    for (const [k, label] of [['livenessProbe', 'Liveness'], ['readinessProbe', 'Readiness'], ['startupProbe', 'Startup']] as const) {
      const p = x[k]; if (!p) continue;
      const how = p.httpGet ? `http-get ${(p.httpGet.scheme ?? 'HTTP').toLowerCase()}://:${p.httpGet.port}${p.httpGet.path ?? ''}` : p.tcpSocket ? `tcp-socket :${p.tcpSocket.port}` : p.grpc ? `grpc <pod>:${p.grpc.port}` : `exec [${p.exec?.command.join(' ')}]`;
      line(label, `${how} delay=${p.initialDelaySeconds ?? 0}s timeout=${p.timeoutSeconds ?? 1}s period=${p.periodSeconds ?? 10}s #success=${p.successThreshold ?? 1} #failure=${p.failureThreshold ?? 3}`);
    }
    if (x.envFrom) { out += `${indent}  Environment Variables from:\n`; for (const e of x.envFrom) out += `${indent}    ${(e.configMapRef ?? e.secretRef).name}  ${e.configMapRef ? 'ConfigMap' : 'Secret'}  Optional: false\n`; }
    if (x.env?.length) {
      out += `${indent}  Environment:\n`;
      for (const e of x.env) { const f = e.valueFrom; const v = !f ? e.value ?? '' : f.configMapKeyRef ? `<set to the key '${f.configMapKeyRef.key}' of config map '${f.configMapKeyRef.name}'>  Optional: false` : f.secretKeyRef ? `<set to the key '${f.secretKeyRef.key}' in secret '${f.secretKeyRef.name}'>  Optional: false` : f.fieldRef ? ` (v1:${f.fieldRef.fieldPath})` : ` (${f.resourceFieldRef?.resource})`; out += `${indent}    ${e.name}:  ${v}\n`; }
    } else line('Environment', '<none>');
    const mounts = x.volumeMounts ?? [];
    if (mounts.length) { out += `${indent}  Mounts:\n`; for (const m of mounts) out += `${indent}    ${m.mountPath} from ${m.name} (${m.readOnly ? 'ro' : 'rw'}${m.subPath ? `,path="${m.subPath}"` : ''})\n`; } else line('Mounts', '<none>');
  }
  return out;
}
function volumesText(spec: any, indent: string): string {
  if (!spec.volumes?.length) return `${indent}Volumes:         <none>\n`;
  let out = `${indent}Volumes:\n`;
  for (const v of spec.volumes) {
    const rows: [string, string][] = v.emptyDir ? [['Type', "EmptyDir (a temporary directory that shares a pod's lifetime)"], ['Medium', v.emptyDir.medium ?? ''], ['SizeLimit', v.emptyDir.sizeLimit ?? '<unset>']]
      : v.configMap ? [['Type', 'ConfigMap (a volume populated by a ConfigMap)'], ['Name', v.configMap.name], ['Optional', String(!!v.configMap.optional)]]
      : v.secret ? [['Type', 'Secret (a volume populated by a Secret)'], ['SecretName', v.secret.secretName], ['Optional', String(!!v.secret.optional)]]
      : v.persistentVolumeClaim ? [['Type', 'PersistentVolumeClaim (a reference to a PersistentVolumeClaim in the same namespace)'], ['ClaimName', v.persistentVolumeClaim.claimName], ['ReadOnly', String(!!v.persistentVolumeClaim.readOnly)]]
      : v.hostPath ? [['Type', 'HostPath (bare host directory volume)'], ['Path', v.hostPath.path], ['HostPathType', v.hostPath.type ?? '']]
      : v.downwardAPI ? [['Type', 'DownwardAPI (a volume populated by information about the pod)']]
      : [['Type', 'Projected (a volume that contains injected data from multiple sources)']];
    out += `${indent}  ${v.name}:\n${fields(rows, 15).replace(/^(?=.)/gm, `${indent}    `)}`;
  }
  return out;
}
const tolerationsText = (t: any[] | undefined, w: number) => (t?.length ? t.map((x) => `${x.key ?? ''}${x.value !== undefined ? `=${x.value}` : ''}${x.effect ? `:${x.effect}` : ''}${x.operator === 'Exists' ? ' op=Exists' : ''}${x.tolerationSeconds !== undefined ? ` for ${x.tolerationSeconds}s` : ''}`).join(`\n${' '.repeat(w)}`) : '<none>');
const template = (t: any) => `Pod Template:\n  Labels:  ${map(t.metadata?.labels, '=', 11)}\n${t.metadata?.annotations ? `  Annotations:  ${map(t.metadata.annotations, ': ', 16)}\n` : ''}${t.spec.serviceAccountName ? `  Service Account:  ${t.spec.serviceAccountName}\n` : ''}${t.spec.initContainers ? `  Init Containers:\n${containers(t.spec.initContainers, undefined, '   ')}` : ''}  Containers:\n${containers(t.spec.containers, undefined, '   ')}${volumesText(t.spec, '  ')}  Node-Selectors:  ${map(t.spec.nodeSelector, '=', 19)}\n  Tolerations:     ${tolerationsText(t.spec.tolerations, 19)}\n`;
const conditions = (list: any[] | undefined, reason = true) => (list?.length ? `Conditions:\n${pad([['Type', 'Status', ...(reason ? ['Reason'] : [])], ['----', '------', ...(reason ? ['------'] : [])], ...list.map((x) => [x.type, x.status, ...(reason ? [x.reason ?? ''] : [])])])}` : '');

export function describe(c: Cluster, o: Obj): string {
  const m = o.metadata; const sp = o.spec ?? {}; const st = o.status ?? {};
  const head = (extra: [string, string][] = [], w = 14): [string, string][] => [['Name', m.name], ...(m.namespace ? [['Namespace', m.namespace]] as [string, string][] : []), ...extra, ['Labels', map(m.labels, '=', w)], ['Annotations', map(m.annotations, ': ', w)]];
  switch (o.kind) {
    case 'Pod': {
      const w = 18;
      const node = sp.nodeName ? `${sp.nodeName}/${st.hostIP ?? c.nodeIP(sp.nodeName)}` : '<none>';
      let out = fields([['Name', m.name], ['Namespace', m.namespace!], ['Priority', String(sp.priority ?? 0)], ...(sp.priorityClassName ? [['Priority Class Name', sp.priorityClassName]] as [string, string][] : []), ['Service Account', sp.serviceAccountName ?? 'default'], ['Node', node], ...(st.startTime ? [['Start Time', rfc1123(st.startTime)]] as [string, string][] : []), ['Labels', map(m.labels, '=', w)], ['Annotations', map(m.annotations, ': ', w)], ['Status', m.deletionTimestamp ? `Terminating (lasts ${since(c, m.deletionTimestamp)})` : st.phase ?? 'Pending'], ['IP', st.podIP ?? '']], w);
      out += st.podIP ? `IPs:\n  IP:  ${st.podIP}\n` : 'IPs:              <none>\n';
      const owner = m.ownerReferences?.find((x) => x.controller); if (owner) out += fields([['Controlled By', `${owner.kind}/${owner.name}`]], w);
      if (st.nominatedNodeName) out += fields([['NominatedNodeName', st.nominatedNodeName]], w);
      if (sp.initContainers) out += `Init Containers:\n${containers(sp.initContainers, st.initContainerStatuses, '  ')}`;
      out += `Containers:\n${containers(sp.containers, st.containerStatuses, '  ')}`;
      if (st.conditions) out += `Conditions:\n${pad([['Type', 'Status'], ...st.conditions.map((x: any) => [x.type, x.status])], '  ', 3)}`;
      out += volumesText(sp, '');
      out += fields([['QoS Class', qos(o)], ['Node-Selectors', map(sp.nodeSelector, '=', 29)], ['Tolerations', tolerationsText([...(sp.tolerations ?? []), { key: 'node.kubernetes.io/not-ready', effect: 'NoExecute', operator: 'Exists', tolerationSeconds: 300 }, { key: 'node.kubernetes.io/unreachable', effect: 'NoExecute', operator: 'Exists', tolerationSeconds: 300 }], 29)]], 29);
      return out + events(c, o);
    }
    case 'Deployment': {
      const sets = c.api.owned(o, 'ReplicaSet').sort((a, b) => +(a.metadata.annotations?.['deployment.kubernetes.io/revision'] ?? 0) - +(b.metadata.annotations?.['deployment.kubernetes.io/revision'] ?? 0));
      const fresh = sets[sets.length - 1]; const old = sets.slice(0, -1).filter((r) => r.spec.replicas > 0);
      let out = fields([['Name', m.name], ['Namespace', m.namespace!], ['CreationTimestamp', rfc1123(m.creationTimestamp)], ['Labels', map(m.labels, '=', 24)], ['Annotations', map(m.annotations, ': ', 24)], ['Selector', selectorText(sp.selector)], ['Replicas', `${sp.replicas} desired | ${st.updatedReplicas ?? 0} updated | ${st.replicas ?? 0} total | ${st.availableReplicas ?? 0} available | ${st.unavailableReplicas ?? 0} unavailable`], ['StrategyType', sp.strategy.type], ['MinReadySeconds', String(sp.minReadySeconds ?? 0)], ...(sp.strategy.type === 'RollingUpdate' ? [['RollingUpdateStrategy', `${sp.strategy.rollingUpdate.maxUnavailable} max unavailable, ${sp.strategy.rollingUpdate.maxSurge} max surge`]] as [string, string][] : [])], 24);
      out += template(sp.template) + conditions(st.conditions);
      out += fields([['OldReplicaSets', old.length ? old.map((r) => `${r.metadata.name} (${r.status?.replicas ?? 0}/${r.spec.replicas} replicas created)`).join(', ') : '<none>'], ['NewReplicaSet', fresh ? `${fresh.metadata.name} (${fresh.status?.replicas ?? 0}/${fresh.spec.replicas} replicas created)` : '<none>']], 17);
      return out + events(c, o);
    }
    case 'ReplicaSet': {
      const pods = c.api.owned(o, 'Pod'); const count = (p: string) => pods.filter((x) => (x.status?.phase ?? 'Pending') === p).length;
      const owner = m.ownerReferences?.[0];
      return fields([['Name', m.name], ['Namespace', m.namespace!], ['Selector', selectorText(sp.selector)], ['Labels', map(m.labels, '=', 16)], ['Annotations', map(m.annotations, ': ', 16)], ...(owner ? [['Controlled By', `${owner.kind}/${owner.name}`]] as [string, string][] : []), ['Replicas', `${st.replicas ?? 0} current / ${sp.replicas} desired`], ['Pods Status', `${count('Running')} Running / ${count('Pending')} Waiting / ${count('Succeeded')} Succeeded / ${count('Failed')} Failed`]], 16) + template(sp.template) + events(c, o);
    }
    case 'StatefulSet': {
      const pods = c.api.owned(o, 'Pod'); const count = (p: string) => pods.filter((x) => (x.status?.phase ?? 'Pending') === p).length;
      let out = fields([['Name', m.name], ['Namespace', m.namespace!], ['CreationTimestamp', rfc1123(m.creationTimestamp)], ['Selector', selectorText(sp.selector)], ['Labels', map(m.labels, '=', 24)], ['Annotations', map(m.annotations, ': ', 24)], ['Service Name', sp.serviceName ?? ''], ['Pod Management Policy', sp.podManagementPolicy], ['Replicas', `${sp.replicas} desired | ${pods.length} total`], ['Update Strategy', sp.updateStrategy.type]], 24);
      if (sp.updateStrategy.type === 'RollingUpdate') out += `  Partition:             ${sp.updateStrategy.rollingUpdate?.partition ?? 0}\n`;
      out += fields([['Pods Status', `${count('Running')} Running / ${count('Pending')} Waiting / ${count('Succeeded')} Succeeded / ${count('Failed')} Failed`]], 14) + template(sp.template);
      if (sp.volumeClaimTemplates) out += `Volume Claims:\n${sp.volumeClaimTemplates.map((t: any) => fields([['Name', t.metadata.name], ['StorageClass', t.spec.storageClassName ?? ''], ['Labels', map(t.metadata.labels)], ['Annotations', map(t.metadata.annotations)], ['Capacity', t.spec.resources.requests.storage], ['Access Modes', `[${t.spec.accessModes.join(' ')}]`]], 16).replace(/^(?=.)/gm, '  ')).join('')}`;
      return out + events(c, o);
    }
    case 'DaemonSet': {
      const pods = c.api.owned(o, 'Pod'); const count = (p: string) => pods.filter((x) => (x.status?.phase ?? 'Pending') === p).length;
      return fields([['Name', m.name], ['Namespace', m.namespace!], ['Selector', selectorText(sp.selector)], ['Node-Selector', map(sp.template.spec.nodeSelector)], ['Labels', map(m.labels, '=', 16)], ['Annotations', map(m.annotations, ': ', 16)]], 16) + fields([['Desired Number of Nodes Scheduled', String(st.desiredNumberScheduled ?? 0)], ['Current Number of Nodes Scheduled', String(st.currentNumberScheduled ?? 0)], ['Number of Nodes Scheduled with Up-to-date Pods', String(st.updatedNumberScheduled ?? 0)], ['Number of Nodes Scheduled with Available Pods', String(st.numberAvailable ?? 0)], ['Number of Nodes Misscheduled', String(st.numberMisscheduled ?? 0)], ['Pods Status', `${count('Running')} Running / ${count('Pending')} Waiting / ${count('Succeeded')} Succeeded / ${count('Failed')} Failed`]], 1).replace(/:(\d)/g, ': $1').replace(/Status:/, 'Status:  ') + template(sp.template) + events(c, o);
    }
    case 'Job': {
      return fields([['Name', m.name], ['Namespace', m.namespace!], ['Selector', `batch.kubernetes.io/controller-uid=${m.uid}`], ['Labels', map(m.labels, '=', 18)], ['Annotations', map(m.annotations, ': ', 18)], ...(m.ownerReferences ? [['Controlled By', `${m.ownerReferences[0].kind}/${m.ownerReferences[0].name}`]] as [string, string][] : []), ['Parallelism', String(sp.parallelism)], ['Completions', String(sp.completions ?? '<unset>')], ['Completion Mode', sp.completionMode], ['Suspend', String(!!sp.suspend)], ['Backoff Limit', String(sp.backoffLimit)], ...(sp.activeDeadlineSeconds ? [['Active Deadline Seconds', `${sp.activeDeadlineSeconds}s`]] as [string, string][] : []), ...(st.startTime ? [['Start Time', rfc1123(st.startTime)]] as [string, string][] : []), ...(st.completionTime ? [['Completed At', rfc1123(st.completionTime)]] as [string, string][] : []), ['Pods Statuses', `${st.active ?? 0} Active (${st.ready ?? 0} Ready) / ${st.succeeded ?? 0} Succeeded / ${st.failed ?? 0} Failed`]], 18) + template(sp.template) + events(c, o);
    }
    case 'CronJob': {
      return fields([...head([], 31), ['Schedule', sp.schedule], ['Concurrency Policy', sp.concurrencyPolicy], ['Suspend', sp.suspend ? 'True' : 'False'], ['Successful Job History Limit', String(sp.successfulJobsHistoryLimit)], ['Failed Job History Limit', String(sp.failedJobsHistoryLimit)], ['Starting Deadline Seconds', String(sp.startingDeadlineSeconds ?? '<unset>')]], 31) + template(sp.jobTemplate.spec.template) + fields([['Last Schedule Time', st.lastScheduleTime ? rfc1123(st.lastScheduleTime) : '<unset>'], ['Active Jobs', st.active?.map((a: any) => a.name).join(', ') || '<none>']], 21) + events(c, o);
    }
    case 'Service': {
      const eps = c.api.list('EndpointSlice', m.namespace).filter((e) => e.metadata.labels?.['kubernetes.io/service-name'] === m.name);
      const w = 26;
      const rows: [string, string][] = [...head([], w), ['Selector', Object.keys(sp.selector ?? {}).length ? kv(sp.selector) : '<none>'], ['Type', sp.type]];
      if (sp.type === 'ExternalName') rows.push(['External Name', sp.externalName]);
      else rows.push(['IP Family Policy', 'SingleStack'], ['IP Families', 'IPv4'], ['IP', sp.clusterIP], ['IPs', sp.clusterIP]);
      if (st.loadBalancer?.ingress) rows.push(['LoadBalancer Ingress', `${st.loadBalancer.ingress[0].ip} (VIP)`]);
      for (const p of sp.ports ?? []) {
        rows.push(['Port', `${p.name ?? '<unset>'}  ${p.port}/${p.protocol}`], ['TargetPort', `${p.targetPort}/${p.protocol}`]);
        if (p.nodePort) rows.push(['NodePort', `${p.name ?? '<unset>'}  ${p.nodePort}/${p.protocol}`]);
        const slicePort = eps[0]?.ports?.find((x: any) => x.name === (p.name ?? ''))?.port ?? p.targetPort;
        rows.push(['Endpoints', eps.flatMap((e) => (e.endpoints ?? []).filter((x: any) => x.conditions?.ready !== false).flatMap((x: any) => x.addresses.map((a: string) => `${a}:${slicePort}`))).join(',')]);
      }
      rows.push(['Session Affinity', sp.sessionAffinity ?? 'None']);
      if (sp.type !== 'ClusterIP') rows.push(['External Traffic Policy', sp.externalTrafficPolicy ?? 'Cluster']);
      rows.push(['Internal Traffic Policy', sp.internalTrafficPolicy ?? 'Cluster']);
      return fields(rows, w) + events(c, o);
    }
    case 'EndpointSlice':
      return fields([...head(), ['AddressType', o.addressType]], 14) + (o.ports?.length ? `Ports:\n${pad([['Name', 'Port', 'Protocol'], ['----', '----', '--------'], ...o.ports.map((p: any) => [p.name || '<unset>', String(p.port), p.protocol ?? 'TCP'])])}` : 'Ports: <unset>\n') + (o.endpoints?.length ? `Endpoints:\n${o.endpoints.map((e: any) => `  - Addresses:  ${e.addresses.join(',')}\n    Conditions:\n      Ready:    ${e.conditions?.ready ?? true}\n    Hostname:   ${e.hostname ?? '<unset>'}\n${e.targetRef ? `    TargetRef:  ${e.targetRef.kind}/${e.targetRef.name}\n` : ''}    NodeName:   ${e.nodeName ?? '<unset>'}\n    Zone:       ${e.zone ?? '<unset>'}\n`).join('')}` : 'Endpoints: <none>\n') + events(c, o);
    case 'ConfigMap':
      return `${fields(head(), 14)}\nData\n====\n${Object.entries(o.data ?? {}).sort().map(([k, v]) => `${k}:\n----\n${v}\n`).join('\n')}\n\nBinaryData\n====\n\n${events(c, o)}`;
    case 'Secret':
      return `${fields(head(), 14)}\nType:  ${o.type}\n\nData\n====\n${Object.entries(o.data ?? {}).sort().map(([k, v]) => `${k}:  ${atob(v as string).length} bytes`).join('\n')}\n`;
    case 'Namespace': {
      let out = fields([['Name', m.name], ['Labels', map(m.labels, '=', 14)], ['Annotations', map(m.annotations, ': ', 14)], ['Status', st.phase ?? 'Active']], 14);
      const quotas = c.api.list('ResourceQuota', m.name); const limits = c.api.list('LimitRange', m.name);
      out += quotas.length ? quotas.map((q) => `\nResource Quotas\n  Name:     ${q.metadata.name}\n${pad([['Resource', 'Used', 'Hard'], ['--------', '---', '---'], ...Object.keys(q.spec.hard).sort().map((k) => [k, showAmount(k, quotaUsed(c.api, m.name, k)), String(q.spec.hard[k])])])}`).join('') : '\nNo resource quota.\n';
      out += limits.length ? `\nResource Limits\n${pad([['Type', 'Resource', 'Min', 'Max', 'Default Request', 'Default Limit', 'Max Limit/Request Ratio'], ['----', '--------', '---', '---', '---------------', '-------------', '-----------------------'], ...limitRows(limits)], ' ', 2)}` : '\nNo LimitRange resource.\n';
      return out;
    }
    case 'Node': {
      const name = m.name;
      const pods = c.api.list('Pod').filter((p) => p.spec.nodeName === name && !['Succeeded', 'Failed'].includes(p.status?.phase));
      const alloc = st.allocatable;
      const pct = (v: number, of: number) => `${Math.floor((v / of) * 100)}%`;
      const sum = pods.map(podAmounts).reduce((a, x) => ({ rc: a.rc + x['requests.cpu'], lc: a.lc + x['limits.cpu'], rm: a.rm + x['requests.memory'], lm: a.lm + x['limits.memory'] }), { rc: 0, lc: 0, rm: 0, lm: 0 });
      const res = (x: Obj) => { const a = podAmounts(x); const C = cpu(alloc.cpu); const M = bytes(alloc.memory); return [x.metadata.namespace!, x.metadata.name, `${fmtCpu(a['requests.cpu'])} (${pct(a['requests.cpu'], C)})`, `${fmtCpu(a['limits.cpu'])} (${pct(a['limits.cpu'], C)})`, `${fmtBytes(a['requests.memory'])} (${pct(a['requests.memory'], M)})`, `${fmtBytes(a['limits.memory'])} (${pct(a['limits.memory'], M)})`, since(c, x.metadata.creationTimestamp)]; };
      return fields([['Name', name], ['Roles', roles(o)], ['Labels', map(m.labels, '=', 20)], ['Annotations', map(m.annotations, ': ', 20)], ['CreationTimestamp', rfc1123(m.creationTimestamp)], ['Taints', sp.taints?.map((t: any) => `${t.key}${t.value ? `=${t.value}` : ''}:${t.effect}`).join(`\n${' '.repeat(20)}`) ?? '<none>'], ['Unschedulable', String(!!sp.unschedulable)]], 20)
        + `Conditions:\n${pad([['Type', 'Status', 'LastHeartbeatTime', 'LastTransitionTime', 'Reason', 'Message'], ['----', '------', '-----------------', '------------------', '------', '-------'], ...st.conditions.map((x: any) => [x.type, x.status, rfc1123(x.lastHeartbeatTime), rfc1123(x.lastTransitionTime), x.reason, x.message])])}`
        + `Addresses:\n${st.addresses.map((a: any) => `  ${`${a.type}:`.padEnd(13)}${a.address}\n`).join('')}`
        + `Capacity:\n${Object.entries(st.capacity).map(([k, v]) => `  ${`${k}:`.padEnd(19)}${v}\n`).join('')}Allocatable:\n${Object.entries(alloc).map(([k, v]) => `  ${`${k}:`.padEnd(19)}${v}\n`).join('')}`
        + `System Info:\n${fields([['Kernel Version', st.nodeInfo.kernelVersion], ['OS Image', st.nodeInfo.osImage], ['Operating System', 'linux'], ['Architecture', 'amd64'], ['Container Runtime Version', st.nodeInfo.containerRuntimeVersion], ['Kubelet Version', st.nodeInfo.kubeletVersion]], 28).replace(/^(?=.)/gm, '  ')}`
        + fields([['PodCIDR', sp.podCIDR], ['PodCIDRs', sp.podCIDR]], 30)
        + `Non-terminated Pods:          (${pods.length} in total)\n${pad([['Namespace', 'Name', 'CPU Requests', 'CPU Limits', 'Memory Requests', 'Memory Limits', 'Age'], ['---------', '----', '------------', '----------', '---------------', '-------------', '---'], ...pods.map(res)])}`
        + `Allocated resources:\n  (Total limits may be over 100 percent, i.e., overcommitted.)\n${pad([['Resource', 'Requests', 'Limits'], ['--------', '--------', '------'], ['cpu', `${fmtCpu(sum.rc)} (${pct(sum.rc, cpu(alloc.cpu))})`, `${fmtCpu(sum.lc)} (${pct(sum.lc, cpu(alloc.cpu))})`], ['memory', `${fmtBytes(sum.rm)} (${pct(sum.rm, bytes(alloc.memory))})`, `${fmtBytes(sum.lm)} (${pct(sum.lm, bytes(alloc.memory))})`], ['ephemeral-storage', '0 (0%)', '0 (0%)']])}`
        + events(c, o);
    }
    case 'PersistentVolumeClaim': {
      const used = c.api.list('Pod', m.namespace).filter((p) => p.spec.volumes?.some((v: any) => v.persistentVolumeClaim?.claimName === m.name)).map((p) => p.metadata.name);
      return fields([['Name', m.name], ['Namespace', m.namespace!], ['StorageClass', sp.storageClassName ?? ''], ['Status', m.deletionTimestamp ? `Terminating (lasts ${since(c, m.deletionTimestamp)})` : st.phase], ['Volume', sp.volumeName ?? ''], ['Labels', map(m.labels, '=', 15)], ['Annotations', map(m.annotations, ': ', 15)], ['Finalizers', '[kubernetes.io/pvc-protection]'], ['Capacity', st.capacity?.storage ?? ''], ['Access Modes', modes(st.accessModes)], ['VolumeMode', sp.volumeMode], ['Used By', used.join(`\n${' '.repeat(15)}`) || '<none>']], 15) + events(c, o);
    }
    case 'PersistentVolume':
      return fields([['Name', m.name], ['Labels', map(m.labels, '=', 17)], ['Annotations', map(m.annotations, ': ', 17)], ['Finalizers', '[kubernetes.io/pv-protection]'], ['StorageClass', sp.storageClassName ?? ''], ['Status', st.phase], ['Claim', sp.claimRef ? `${sp.claimRef.namespace}/${sp.claimRef.name}` : ''], ['Reclaim Policy', sp.persistentVolumeReclaimPolicy], ['Access Modes', modes(sp.accessModes)], ['VolumeMode', sp.volumeMode], ['Capacity', sp.capacity.storage], ['Node Affinity', sp.nodeAffinity ? `\n  Required Terms:\n    Term 0:        ${sp.nodeAffinity.required.nodeSelectorTerms[0].matchExpressions.map((e: any) => `${e.key} in [${e.values.join(', ')}]`).join(', ')}` : '<none>'], ['Message', '']], 17) + `Source:\n    Type:          HostPath (bare host directory volume)\n    Path:          ${sp.hostPath?.path ?? ''}\n    HostPathType:  ${sp.hostPath?.type ?? ''}\n` + events(c, o);
    case 'StorageClass':
      return fields([['Name', m.name], ['IsDefaultClass', m.annotations?.['storageclass.kubernetes.io/is-default-class'] === 'true' ? 'Yes' : 'No'], ['Annotations', map(m.annotations, '=', 23)], ['Provisioner', o.provisioner], ['Parameters', map(o.parameters)], ['AllowVolumeExpansion', o.allowVolumeExpansion ? 'True' : '<unset>'], ['MountOptions', '<none>'], ['ReclaimPolicy', o.reclaimPolicy], ['VolumeBindingMode', o.volumeBindingMode]], 23) + events(c, o);
    case 'Ingress': {
      const backend = (b: any) => { const port = b.service.port.number ?? b.service.port.name; const s = c.api.get('Service', m.namespace, b.service.name); const eps = s ? c.net.endpoints(s).map((p) => `${p.status.podIP}:${s.spec.ports[0].targetPort}`) : []; return `${b.service.name}:${port} (${s ? eps.join(',') || '<none>' : `<error: services "${b.service.name}" not found>`})`; };
      const rows: string[][] = [['Host', 'Path', 'Backends'], ['----', '----', '--------']];
      for (const r of sp.rules ?? []) { rows.push([r.host ?? '*', '', '']); for (const p of r.http?.paths ?? []) rows.push(['', p.path ?? '/', backend(p.backend)]); }
      return fields([['Name', m.name], ['Labels', map(m.labels, '=', 18)], ['Namespace', m.namespace!], ['Address', st.loadBalancer?.ingress?.[0]?.ip ?? ''], ['Ingress Class', sp.ingressClassName ?? '<none>'], ['Default backend', sp.defaultBackend ? backend(sp.defaultBackend) : '<default>']], 18) + (sp.tls ? `TLS:\n${sp.tls.map((t: any) => `  ${t.secretName} terminates ${(t.hosts ?? []).join(',')}\n`).join('')}` : '') + `Rules:\n${pad(rows)}` + fields([['Annotations', map(m.annotations, ': ', 18)]], 18) + events(c, o);
    }
    case 'HorizontalPodAutoscaler': {
      const list = st.currentMetrics ?? metrics(c, o);
      const t = c.api.get(sp.scaleTargetRef.kind, m.namespace, sp.scaleTargetRef.name);
      return fields([...head([], 55), ['CreationTimestamp', rfc1123(m.creationTimestamp)], ['Reference', `${sp.scaleTargetRef.kind}/${sp.scaleTargetRef.name}`]], 55) + `Metrics:                                               ( current / target )\n${list.map((x: any) => `  ${`resource ${x.name} on pods  (as a percentage of request):`.padEnd(53)}${x.current === undefined ? '<unknown>' : `${x.current}%`} / ${x.target}%\n`).join('')}` + fields([['Min replicas', String(sp.minReplicas)], ['Max replicas', String(sp.maxReplicas)], ['Deployment pods', `${t?.status?.replicas ?? 0} current / ${st.desiredReplicas ?? 0} desired`]], 55) + conditions(st.conditions && st.conditions.map((x: any) => x)) + events(c, o);
    }
    case 'NetworkPolicy': {
      const peers = (list: any[] | undefined, word: string) => (list?.length ? list.map((r: any) => `    To Port: ${r.ports?.map((p: any) => `${p.port}/${p.protocol ?? 'TCP'}`).join(', ') ?? '<any> (traffic allowed to all ports)'}\n${(r.from ?? r.to)?.length ? (r.from ?? r.to).map((f: any) => `    ${word}:\n${f.ipBlock ? `      IPBlock:\n        CIDR: ${f.ipBlock.cidr}\n        Except: ${(f.ipBlock.except ?? []).join(', ')}\n` : `${f.namespaceSelector ? `      NamespaceSelector: ${selectorText(f.namespaceSelector)}\n` : ''}${f.podSelector ? `      PodSelector: ${selectorText(f.podSelector)}\n` : ''}`}`).join('') : `    ${word}: <any> (traffic not restricted by ${word.toLowerCase() === 'from' ? 'source' : 'destination'})\n`}`).join('    ----------\n') : '    <none> (Selected pods are isolated for ingress connectivity)\n'.replace('ingress', word === 'From' ? 'ingress' : 'egress'));
      return fields([['Name', m.name], ['Namespace', m.namespace!], ['Created on', `${m.creationTimestamp!.replace('T', ' ').replace('Z', '')} +0000 UTC`], ['Labels', map(m.labels, '=', 14)], ['Annotations', map(m.annotations, ': ', 14)]], 14) + `Spec:\n  PodSelector:     ${Object.keys(sp.podSelector).length ? selectorText(sp.podSelector) : '<none> (Allowing the specific traffic to all pods in this namespace)'}\n` + (sp.policyTypes.includes('Ingress') ? `  Allowing ingress traffic:\n${peers(sp.ingress, 'From')}` : '  Not affecting ingress traffic\n') + (sp.policyTypes.includes('Egress') ? `  Allowing egress traffic:\n${peers(sp.egress, 'To')}` : '  Not affecting egress traffic\n') + `  Policy Types: ${sp.policyTypes.join(', ')}\n`;
    }
    case 'ResourceQuota':
      return fields([['Name', m.name], ['Namespace', m.namespace!]], 14) + pad([['Resource', 'Used', 'Hard'], ['--------', '----', '----'], ...Object.keys(sp.hard).sort().map((k) => [k, showAmount(k, quotaUsed(c.api, m.namespace!, k)), String(sp.hard[k])])], '', 2);
    case 'LimitRange':
      return fields([['Name', m.name], ['Namespace', m.namespace!]], 12) + pad([['Type', 'Resource', 'Min', 'Max', 'Default Request', 'Default Limit', 'Max Limit/Request Ratio'], ['----', '--------', '---', '---', '---------------', '-------------', '-----------------------'], ...limitRows([o])], '', 2);
    case 'PodDisruptionBudget': {
      const b = budgetState(c, o);
      return fields([['Name', m.name], ['Namespace', m.namespace!], ...(sp.minAvailable !== undefined ? [['Min available', String(sp.minAvailable)]] as [string, string][] : [['Max unavailable', String(sp.maxUnavailable)]] as [string, string][]), ['Selector', selectorText(sp.selector)]], 16) + `Status:\n    Allowed disruptions:  ${b.disruptionsAllowed}\n    Current:              ${b.currentHealthy}\n    Desired:              ${b.desiredHealthy}\n    Total:                ${b.expectedPods}\n` + events(c, o);
    }
    case 'ServiceAccount':
      return fields([...head([], 21), ['Image pull secrets', o.imagePullSecrets?.map((s: any) => s.name).join(', ') ?? '<none>']], 21) + events(c, o);
    case 'Role': case 'ClusterRole':
      return fields([['Name', m.name], ['Labels', map(m.labels, '=', 14)], ['Annotations', map(m.annotations, ': ', 14)]], 14) + `PolicyRule:\n${pad([['Resources', 'Non-Resource URLs', 'Resource Names', 'Verbs'], ['---------', '-----------------', '--------------', '-----'], ...(o.rules ?? []).flatMap((r: any) => (r.resources ?? []).map((x: string) => [`${x}${r.apiGroups?.[0] ? `.${r.apiGroups[0]}` : ''}`, '[]', `[${(r.resourceNames ?? []).join(' ')}]`, `[${r.verbs.join(' ')}]`]))])}`;
    case 'RoleBinding': case 'ClusterRoleBinding':
      return fields([['Name', m.name], ['Labels', map(m.labels, '=', 14)], ['Annotations', map(m.annotations, ': ', 14)]], 14) + `Role:\n  Kind:  ${o.roleRef.kind}\n  Name:  ${o.roleRef.name}\nSubjects:\n${pad([['Kind', 'Name', 'Namespace'], ['----', '----', '---------'], ...(o.subjects ?? []).map((s: any) => [s.kind, s.name, s.namespace ?? ''])])}`;
    case 'PriorityClass':
      return fields([['Name', m.name], ['Value', String(o.value)], ['GlobalDefault', String(!!o.globalDefault)], ['PreemptionPolicy', o.preemptionPolicy ?? 'PreemptLowerPriority'], ['Description', o.description ?? ''], ['Annotations', map(m.annotations, ': ', 18)]], 18) + events(c, o);
    default: {
      const block = (v: any, indent: string): string => Object.entries(v ?? {}).map(([k, x]) => { const key = k[0].toUpperCase() + k.slice(1).replace(/([a-z])([A-Z])/g, '$1 $2'); if (Array.isArray(x)) return `${indent}${key}:\n${x.map((i) => (i && typeof i === 'object' ? block(i, `${indent}  `) : `${indent}  ${i}\n`)).join('')}`; if (x && typeof x === 'object') return `${indent}${key}:\n${block(x, `${indent}  `)}`; return `${indent}${key}:  ${x}\n`; }).join('');
      return fields([['Name', m.name], ['Namespace', m.namespace ?? ''], ['Labels', map(m.labels, '=', 14)], ['Annotations', map(m.annotations, ': ', 14)], ['API Version', o.apiVersion!], ['Kind', o.kind]], 14) + `Metadata:\n  Creation Timestamp:  ${m.creationTimestamp}\n  Generation:          ${m.generation ?? 1}\n  Resource Version:    ${m.resourceVersion}\n  UID:                 ${m.uid}\n` + (o.spec ? `Spec:\n${block(o.spec, '  ')}` : '') + (o.status ? `Status:\n${block(o.status, '  ')}` : '') + events(c, o);
    }
  }
}
const limitRows = (limits: Obj[]) => limits.flatMap((l) => (l.spec.limits ?? []).flatMap((x: any) => [...new Set([...Object.keys(x.default ?? {}), ...Object.keys(x.defaultRequest ?? {}), ...Object.keys(x.max ?? {}), ...Object.keys(x.min ?? {})])].map((k) => [x.type, k, String(x.min?.[k] ?? '-'), String(x.max?.[k] ?? '-'), String(x.defaultRequest?.[k] ?? '-'), String(x.default?.[k] ?? '-'), String(x.maxLimitRequestRatio?.[k] ?? '-')])));
