// The API server of the pretend cluster: it keeps the objects, fills in defaults,
// refuses what the real one would refuse, and writes down events.

import type { Clock } from '../core/clock';
import { admit } from './admission';
import { apiVersionOf, findResource, fullName, groupPlural, RESOURCES, type Res } from './resources';
import { bytes, copy, cpu, DNS_SUB, iso, Random, sameJSON, selects, type Obj } from './util';

export type Reason = 'NotFound' | 'AlreadyExists' | 'Forbidden' | 'Invalid' | 'BadRequest';
export class ApiError extends Error {
  constructor(public reason: Reason, message: string) { super(message); }
  /** the line kubectl prints */
  line(doing = '') {
    if (this.reason === 'Invalid') return `${this.message}\n`;
    return `Error from server (${this.reason}): ${doing}${this.message}\n`;
  }
}

export interface Ev { type: 'Normal' | 'Warning'; reason: string; message: string; from: string; kind: string; name: string; namespace: string; uid?: string; first: number; last: number; count: number; n: number }

export class Api {
  objects = new Map<string, Obj>();
  events: Ev[] = [];
  random = new Random(11);
  resources: Res[] = [...RESOURCES];
  rv = 180;
  private evn = 0;
  /** called after anything changed */
  listeners = new Set<() => void>();
  /** warnings that the next command should show */
  warnings: string[] = [];
  clusterIP = 40;
  nodePort = 30000;

  constructor(public clock: Clock) {}

  changed() { for (const f of [...this.listeners]) f(); }

  res(word: string): Res | undefined { return findResource(this.resources, word); }
  mustRes(kind: string): Res { const r = this.res(kind); if (!r) throw new ApiError('NotFound', `the server doesn't have a resource type "${kind}"`); return r; }
  /** for objects from files: apiVersion and kind must both be known */
  resOf(o: Obj): Res {
    const group = (o.apiVersion ?? 'v1').includes('/') ? o.apiVersion!.split('/')[0] : '';
    const r = this.resources.find((x) => x.kind === o.kind && x.group === group);
    if (!r) throw new ApiError('BadRequest', `resource mapping not found for name: "${o.metadata?.name ?? ''}" namespace: "" : no matches for kind "${o.kind}" in version "${o.apiVersion ?? ''}"\nensure CRDs are installed first`);
    const crd = r.custom ? this.crdFor(r) : undefined;
    const version = (o.apiVersion ?? '').split('/')[1] ?? 'v1';
    const also = r.kind === 'HorizontalPodAutoscaler' && version === 'v1';
    if (!r.custom && version !== r.version && !also) throw new ApiError('BadRequest', `resource mapping not found for name: "${o.metadata?.name ?? ''}" namespace: "" : no matches for kind "${o.kind}" in version "${o.apiVersion ?? ''}"\nensure CRDs are installed first`);
    if (r.custom && !crd?.spec.versions.some((v: any) => v.name === version && v.served !== false)) throw new ApiError('BadRequest', `no matches for kind "${o.kind}" in version "${o.apiVersion}"`);
    return r;
  }
  crdFor(r: Res) { return this.list('CustomResourceDefinition').find((c) => c.spec.names.kind === r.kind && c.spec.group === r.group); }

  key(kind: string, ns: string | undefined, name: string) { const r = this.mustRes(kind); return `${r.kind}.${r.group}|${r.namespaced ? ns ?? 'default' : ''}|${name}`; }
  get(kind: string, ns: string | undefined, name: string): Obj | undefined { return this.objects.get(this.key(kind, ns, name)); }
  must(kind: string, ns: string | undefined, name: string): Obj {
    const o = this.get(kind, ns, name);
    if (!o) throw new ApiError('NotFound', `${groupPlural(this.mustRes(kind))} "${name}" not found`);
    return o;
  }
  /** Objects of a kind, sorted by namespace and name. ns undefined: every namespace. */
  list(kind: string, ns?: string): Obj[] {
    const r = this.mustRes(kind); const prefix = `${r.kind}.${r.group}|`;
    const out: Obj[] = [];
    for (const [k, o] of this.objects) if (k.startsWith(prefix) && (ns === undefined || !r.namespaced || o.metadata.namespace === ns)) out.push(o);
    return out.sort((a, b) => (a.metadata.namespace ?? '').localeCompare(b.metadata.namespace ?? '') || a.metadata.name.localeCompare(b.metadata.name, 'en', { numeric: true }));
  }
  /** Things that this object owns. */
  owned(owner: Obj, kind: string): Obj[] { return this.list(kind, owner.metadata.namespace).filter((o) => o.metadata.ownerReferences?.some((x) => x.uid === owner.metadata.uid)); }
  ownerOf(o: Obj): Obj | undefined { const ref = o.metadata.ownerReferences?.find((x) => x.controller); return ref ? this.list(ref.kind, o.metadata.namespace).find((x) => x.metadata.uid === ref.uid) : undefined; }
  ref(o: Obj, controller = true) { return { apiVersion: o.apiVersion ?? apiVersionOf(this.mustRes(o.kind)), kind: o.kind, name: o.metadata.name, uid: o.metadata.uid!, controller, blockOwnerDeletion: true }; }

  event(o: Obj | { kind: string; metadata: { name: string; namespace?: string; uid?: string } }, type: 'Normal' | 'Warning', reason: string, message: string, from: string) {
    const ns = o.metadata.namespace ?? 'default';
    const now = this.clock.now();
    const old = this.events.find((e) => e.kind === o.kind && e.name === o.metadata.name && e.namespace === ns && e.reason === reason && e.message === message && e.uid === o.metadata.uid);
    if (old) { old.count++; old.last = now; old.n = ++this.evn; return; }
    this.events.push({ type, reason, message, from, kind: o.kind, name: o.metadata.name, namespace: ns, uid: o.metadata.uid, first: now, last: now, count: 1, n: ++this.evn });
    if (this.events.length > 600) this.events.splice(0, 100);
  }
  eventsFor(o: Obj) { return this.events.filter((e) => e.kind === o.kind && e.name === o.metadata.name && (o.metadata.namespace === undefined || e.namespace === o.metadata.namespace) && (!e.uid || e.uid === o.metadata.uid)).sort((a, b) => a.last - b.last || a.n - b.n); }

  /** Stores a new object. Throws ApiError. */
  create(input: Obj, opts: { namespace?: string; dryRun?: boolean; internal?: boolean; as?: string } = {}): Obj {
    const r = this.resOf(input);
    const o = copy(input);
    o.apiVersion ??= apiVersionOf(r);
    o.metadata ??= { name: '' };
    if (!o.metadata.name && o.metadata.generateName) o.metadata.name = `${o.metadata.generateName}${this.random.name()}`;
    if (r.namespaced) o.metadata.namespace = o.metadata.namespace ?? opts.namespace ?? 'default'; else delete o.metadata.namespace;
    const label = r.kind;
    if (!o.metadata.name) throw new ApiError('Invalid', `The ${label} "" is invalid: metadata.name: Required value: name or generateName is required`);
    if (r.kind !== 'ClusterRole' && r.kind !== 'ClusterRoleBinding' && r.kind !== 'Role' && r.kind !== 'RoleBinding' && !DNS_SUB.test(o.metadata.name)) {
      throw new ApiError('Invalid', `The ${label} "${o.metadata.name}" is invalid: metadata.name: Invalid value: "${o.metadata.name}": a lowercase RFC 1123 subdomain must consist of lower case alphanumeric characters, '-' or '.', and must start and end with an alphanumeric character (e.g. 'example.com', regex used for validation is '[a-z0-9]([-a-z0-9]*[a-z0-9])?(\\.[a-z0-9]([-a-z0-9]*[a-z0-9])?)*')`);
    }
    for (const [k, v] of Object.entries(o.metadata.labels ?? {})) {
      if (typeof v !== 'string') throw new ApiError('BadRequest', `${r.kind} in version "${r.version}" cannot be handled as a ${r.kind}: json: cannot unmarshal ${typeof v === 'boolean' ? 'bool' : 'number'} into Go struct field ObjectMeta.metadata.labels of type string`);
      if (v.length > 63 || !/^([A-Za-z0-9]([-A-Za-z0-9_.]*[A-Za-z0-9])?)?$/.test(v)) throw new ApiError('Invalid', `The ${label} "${o.metadata.name}" is invalid: metadata.labels: Invalid value: "${v}": a valid label must be an empty string or consist of alphanumeric characters, '-', '_' or '.', and must start and end with an alphanumeric character (e.g. 'MyValue',  or 'my_value',  or '12345', regex used for validation is '(([A-Za-z0-9][-A-Za-z0-9_.]*)?[A-Za-z0-9])?') (key ${k})`);
    }
    if (r.namespaced) {
      const ns = this.get('Namespace', undefined, o.metadata.namespace!);
      if (!ns) throw new ApiError('NotFound', `namespaces "${o.metadata.namespace}" not found`);
      if (ns.metadata.deletionTimestamp && r.kind !== 'Event') throw new ApiError('Forbidden', `${groupPlural(r)} "${o.metadata.name}" is forbidden: unable to create new content in namespace ${o.metadata.namespace} because it is being terminated`);
    }
    if (this.get(r.kind, o.metadata.namespace, o.metadata.name)) throw new ApiError('AlreadyExists', `${groupPlural(r)} "${o.metadata.name}" already exists`);
    defaults(this, o);
    validate(this, o, r);
    admit(this, o, r, 'CREATE');
    o.metadata.uid = this.random.uid();
    o.metadata.creationTimestamp = iso(this.clock.now());
    o.metadata.resourceVersion = String(++this.rv);
    if (['Deployment', 'ReplicaSet', 'StatefulSet', 'DaemonSet', 'Job', 'CronJob', 'Ingress', 'NetworkPolicy', 'PodDisruptionBudget', 'CustomResourceDefinition', 'Gateway', 'HTTPRoute'].includes(r.kind) || r.custom) o.metadata.generation = 1;
    if (opts.dryRun) return o;
    if (r.kind === 'Service') this.giveAddresses(o);
    this.objects.set(this.key(r.kind, o.metadata.namespace, o.metadata.name), o);
    if (r.kind === 'Namespace') this.namespaceMade(o);
    if (r.kind === 'CustomResourceDefinition') this.crdMade(o);
    this.changed();
    return o;
  }

  giveAddresses(s: Obj) {
    const sp = s.spec;
    if (sp.type === 'ExternalName') return;
    if (sp.clusterIP !== 'None') sp.clusterIP ??= `10.96.${(this.clusterIP * 7) % 250}.${(this.clusterIP++ * 13) % 250 + 2}`;
    sp.clusterIPs ??= [sp.clusterIP];
    if (sp.type === 'NodePort' || sp.type === 'LoadBalancer') for (const p of sp.ports ?? []) p.nodePort ??= 30000 + ((this.nodePort++ * 397) % 2700);
    else for (const p of sp.ports ?? []) delete p.nodePort;
  }
  private namespaceMade(ns: Obj) {
    const name = ns.metadata.name;
    ns.metadata.labels = { ...ns.metadata.labels, 'kubernetes.io/metadata.name': name };
    this.create({ kind: 'ServiceAccount', apiVersion: 'v1', metadata: { name: 'default', namespace: name } });
    this.create({ kind: 'ConfigMap', apiVersion: 'v1', metadata: { name: 'kube-root-ca.crt', namespace: name }, data: { 'ca.crt': '-----BEGIN CERTIFICATE-----\n(the certificate of the cluster)\n-----END CERTIFICATE-----\n' } });
  }
  private crdMade(crd: Obj) {
    const { group, names, scope, versions } = crd.spec;
    const v = versions.find((x: any) => x.storage) ?? versions[0];
    this.resources.push({ kind: names.kind, plural: names.plural, short: names.shortNames ?? [], group, version: v.name, namespaced: scope !== 'Cluster', custom: true });
    crd.status = { acceptedNames: names, conditions: [{ type: 'NamesAccepted', status: 'True', reason: 'NoConflicts', message: 'no conflicts found', lastTransitionTime: iso(this.clock.now()) }, { type: 'Established', status: 'True', reason: 'InitialNamesAccepted', message: 'the initial names have been accepted', lastTransitionTime: iso(this.clock.now()) }], storedVersions: [v.name] };
  }

  /** Replaces a stored object with a changed one. */
  update(next: Obj, opts: { dryRun?: boolean; internal?: boolean } = {}): { obj: Obj; changed: boolean } {
    const r = this.resOf(next);
    const old = this.must(r.kind, next.metadata.namespace, next.metadata.name);
    const o = copy(next);
    o.apiVersion ??= old.apiVersion;
    o.metadata = { ...o.metadata, uid: old.metadata.uid, creationTimestamp: old.metadata.creationTimestamp, resourceVersion: old.metadata.resourceVersion, generation: old.metadata.generation };
    if (!opts.internal) {
      defaults(this, o, old);
      o.status = old.status;
      validate(this, o, r);
      immutable(old, o, r);
      admit(this, o, r, 'UPDATE', old);
    }
    if (sameJSON(old, o)) return { obj: old, changed: false };
    if (old.metadata.generation !== undefined && !sameJSON(old.spec, o.spec)) o.metadata.generation = old.metadata.generation + 1;
    o.metadata.resourceVersion = String(++this.rv);
    if (opts.dryRun) return { obj: o, changed: true };
    if (r.kind === 'Service') { o.spec.clusterIP ??= old.spec.clusterIP; this.giveAddresses(o); }
    // The stored object keeps its identity, so that whoever holds it sees the change.
    for (const k of Object.keys(old)) if (!(k in o)) delete old[k];
    Object.assign(old, o);
    // an object that was only waiting for its finalizers goes with the last of them
    if (old.metadata.deletionTimestamp && !old.metadata.finalizers?.length && !['Pod', 'Namespace'].includes(r.kind)) this.remove(this.key(r.kind, old.metadata.namespace, old.metadata.name), old, r);
    this.changed();
    return { obj: old, changed: true };
  }

  /** Marks or removes an object. Pods stay until their containers have stopped. */
  delete(o: Obj, opts: { orphan?: boolean; grace?: number; force?: boolean } = {}) {
    const r = this.resOf(o);
    const key = this.key(r.kind, o.metadata.namespace, o.metadata.name);
    if (!this.objects.has(key)) return;
    if (opts.orphan) for (const child of this.everything().filter((x) => x.metadata.ownerReferences?.some((p) => p.uid === o.metadata.uid))) child.metadata.ownerReferences = child.metadata.ownerReferences!.filter((p) => p.uid !== o.metadata.uid);
    if (r.kind === 'Pod' && !opts.force && o.spec.nodeName && !['Succeeded', 'Failed'].includes(o.status?.phase)) {
      if (!o.metadata.deletionTimestamp) {
        const grace = opts.grace ?? o.spec.terminationGracePeriodSeconds ?? 30;
        o.metadata.deletionTimestamp = iso(this.clock.now() + grace * 1000); o.metadata.deletionGracePeriodSeconds = grace;
        this.changed();
      }
      return;
    }
    if (r.kind === 'Namespace' && !o.metadata.deletionTimestamp) { o.metadata.deletionTimestamp = iso(this.clock.now()); o.status = { phase: 'Terminating' }; this.changed(); return; }
    if (o.metadata.finalizers?.length && !opts.force) { if (!o.metadata.deletionTimestamp) { o.metadata.deletionTimestamp = iso(this.clock.now()); o.metadata.deletionGracePeriodSeconds = 0; this.changed(); } return; }
    this.remove(key, o, r);
  }
  remove(key: string, o: Obj, r: Res) {
    this.objects.delete(key);
    if (r.kind === 'CustomResourceDefinition') {
      const custom = this.resources.find((x) => x.custom && x.kind === o.spec.names.kind);
      if (custom) { for (const k of [...this.objects.keys()]) if (k.startsWith(`${custom.kind}.${custom.group}|`)) this.objects.delete(k); this.resources.splice(this.resources.indexOf(custom), 1); }
    }
    this.changed();
  }
  everything(): Obj[] { return [...this.objects.values()]; }
  fullName(o: Obj) { return `${fullName(this.resOf(o))}/${o.metadata.name}`; }
}

const POD_KINDS = ['Deployment', 'ReplicaSet', 'StatefulSet', 'DaemonSet', 'Job'];
export const templateOf = (o: Obj): any => (o.kind === 'Pod' ? o : o.kind === 'CronJob' ? o.spec?.jobTemplate?.spec?.template : o.spec?.template);

function podDefaults(spec: any) {
  spec.restartPolicy ??= 'Always';
  spec.dnsPolicy ??= 'ClusterFirst';
  spec.schedulerName ??= 'default-scheduler';
  spec.terminationGracePeriodSeconds ??= 30;
  spec.securityContext ??= {};
  for (const c of [...(spec.initContainers ?? []), ...(spec.containers ?? [])]) {
    c.imagePullPolicy ??= /:latest$|^[^:]*$/.test(c.image ?? '') ? 'Always' : 'IfNotPresent';
    c.terminationMessagePath ??= '/dev/termination-log';
    c.terminationMessagePolicy ??= 'File';
    c.resources ??= {};
    for (const p of c.ports ?? []) p.protocol ??= 'TCP';
    for (const probe of [c.livenessProbe, c.readinessProbe, c.startupProbe]) if (probe) { probe.periodSeconds ??= 10; probe.timeoutSeconds ??= 1; probe.successThreshold ??= 1; probe.failureThreshold ??= 3; if (probe.httpGet) probe.httpGet.scheme ??= 'HTTP'; }
    for (const [k, v] of Object.entries(c.resources.limits ?? {})) { c.resources.requests ??= {}; c.resources.requests[k] ??= v; }
  }
}

export function defaults(_api: Api, o: Obj, old?: Obj) {
  const sp = o.spec ?? {};
  switch (o.kind) {
    case 'Pod': o.spec = sp; if (!old) podDefaults(sp); break;
    case 'Deployment': o.spec = sp; sp.replicas ??= 1; sp.revisionHistoryLimit ??= 10; sp.progressDeadlineSeconds ??= 600; sp.strategy ??= {}; sp.strategy.type ??= 'RollingUpdate'; if (sp.strategy.type === 'RollingUpdate') { sp.strategy.rollingUpdate ??= {}; sp.strategy.rollingUpdate.maxSurge ??= '25%'; sp.strategy.rollingUpdate.maxUnavailable ??= '25%'; } break;
    case 'ReplicaSet': o.spec = sp; sp.replicas ??= 1; break;
    // autoscaling/v1 names one CPU figure; keep it in the shape of v2
    case 'HorizontalPodAutoscaler': if (sp.targetCPUUtilizationPercentage !== undefined) { sp.metrics = [{ type: 'Resource', resource: { name: 'cpu', target: { type: 'Utilization', averageUtilization: sp.targetCPUUtilizationPercentage } } }]; delete sp.targetCPUUtilizationPercentage; o.apiVersion = 'autoscaling/v2'; o.spec = sp; } break;
    case 'StatefulSet': o.spec = sp; sp.replicas ??= 1; sp.podManagementPolicy ??= 'OrderedReady'; sp.updateStrategy ??= { type: 'RollingUpdate', rollingUpdate: { partition: 0 } }; sp.revisionHistoryLimit ??= 10; break;
    case 'DaemonSet': o.spec = sp; sp.updateStrategy ??= { type: 'RollingUpdate', rollingUpdate: { maxUnavailable: 1, maxSurge: 0 } }; sp.revisionHistoryLimit ??= 10; break;
    case 'Job': o.spec = sp; sp.parallelism ??= 1; sp.completions ??= sp.completionMode === 'Indexed' ? sp.completions : 1; sp.backoffLimit ??= 6; sp.completionMode ??= 'NonIndexed'; sp.suspend ??= false; break;
    case 'CronJob': o.spec = sp; sp.concurrencyPolicy ??= 'Allow'; sp.suspend ??= false; sp.successfulJobsHistoryLimit ??= 3; sp.failedJobsHistoryLimit ??= 1; break;
    case 'Service': o.spec = sp; sp.type ??= 'ClusterIP'; sp.sessionAffinity ??= 'None'; for (const p of sp.ports ?? []) { p.protocol ??= 'TCP'; p.targetPort ??= p.port; } if (sp.type !== 'ExternalName') sp.internalTrafficPolicy ??= 'Cluster'; break;
    case 'PersistentVolumeClaim': o.spec = sp; sp.volumeMode ??= 'Filesystem'; if (!old) o.status = { phase: 'Pending' }; break;
    case 'PersistentVolume': o.spec = sp; sp.persistentVolumeReclaimPolicy ??= 'Retain'; sp.volumeMode ??= 'Filesystem'; if (!old) o.status = { phase: 'Available' }; break;
    case 'StorageClass': o.reclaimPolicy ??= 'Delete'; o.volumeBindingMode ??= 'Immediate'; break;
    case 'Secret': o.type ??= 'Opaque'; if (o.stringData) { o.data ??= {}; for (const [k, v] of Object.entries(o.stringData)) o.data[k] = btoa(String.fromCharCode(...new TextEncoder().encode(String(v)))); delete o.stringData; } break;
    case 'Namespace': o.spec = { finalizers: ['kubernetes'] }; if (!old) o.status = { phase: 'Active' }; break;
    case 'PriorityClass': o.preemptionPolicy ??= 'PreemptLowerPriority'; o.globalDefault ??= false; break;
    case 'HorizontalPodAutoscaler': o.spec = sp; sp.minReplicas ??= 1; break;
    case 'NetworkPolicy': o.spec = sp; sp.podSelector ??= {}; sp.policyTypes ??= sp.egress ? ['Ingress', 'Egress'] : ['Ingress']; break;
    case 'ControllerRevision': break;
  }
  if (POD_KINDS.includes(o.kind) && sp.template?.spec) { sp.template.metadata ??= {}; podDefaults(sp.template.spec); if (o.kind === 'Job') sp.template.spec.restartPolicy = (old?.spec.template.spec.restartPolicy) ?? sp.template.spec.restartPolicy; }
  if (o.kind === 'CronJob' && sp.jobTemplate?.spec?.template?.spec) podDefaults(sp.jobTemplate.spec.template.spec);
}

/** Fields that exist, for the few places where a typing mistake is likely. */
const KNOWN: Record<string, string[]> = {
  top: ['apiVersion', 'kind', 'metadata', 'spec', 'status', 'data', 'stringData', 'binaryData', 'type', 'immutable', 'rules', 'roleRef', 'subjects', 'aggregationRule', 'provisioner', 'parameters', 'reclaimPolicy', 'volumeBindingMode', 'allowVolumeExpansion', 'mountOptions', 'value', 'globalDefault', 'description', 'preemptionPolicy', 'handler', 'automountServiceAccountToken', 'secrets', 'imagePullSecrets', 'driver', 'deletionPolicy', 'addressType', 'endpoints', 'ports', 'revision', 'template', 'scheduling', 'overhead', 'allowedTopologies', 'source', 'files'],
  metadata: ['name', 'namespace', 'labels', 'annotations', 'generateName', 'uid', 'resourceVersion', 'creationTimestamp', 'generation', 'ownerReferences', 'finalizers', 'deletionTimestamp', 'deletionGracePeriodSeconds', 'selfLink', 'managedFields'],
  deployment: ['replicas', 'selector', 'template', 'strategy', 'minReadySeconds', 'revisionHistoryLimit', 'paused', 'progressDeadlineSeconds'],
  pod: ['containers', 'initContainers', 'ephemeralContainers', 'volumes', 'restartPolicy', 'terminationGracePeriodSeconds', 'activeDeadlineSeconds', 'dnsPolicy', 'dnsConfig', 'nodeSelector', 'serviceAccountName', 'serviceAccount', 'automountServiceAccountToken', 'nodeName', 'hostNetwork', 'hostPID', 'hostIPC', 'shareProcessNamespace', 'securityContext', 'imagePullSecrets', 'hostname', 'subdomain', 'affinity', 'schedulerName', 'tolerations', 'hostAliases', 'priorityClassName', 'priority', 'readinessGates', 'runtimeClassName', 'enableServiceLinks', 'preemptionPolicy', 'overhead', 'topologySpreadConstraints', 'setHostnameAsFQDN', 'os', 'hostUsers', 'schedulingGates', 'resourceClaims', 'resources'],
  container: ['name', 'image', 'command', 'args', 'workingDir', 'ports', 'envFrom', 'env', 'resources', 'resizePolicy', 'restartPolicy', 'restartPolicyRules', 'volumeMounts', 'volumeDevices', 'livenessProbe', 'readinessProbe', 'startupProbe', 'lifecycle', 'terminationMessagePath', 'terminationMessagePolicy', 'imagePullPolicy', 'securityContext', 'stdin', 'stdinOnce', 'tty'],
  service: ['ports', 'selector', 'clusterIP', 'clusterIPs', 'type', 'externalIPs', 'sessionAffinity', 'loadBalancerIP', 'loadBalancerSourceRanges', 'externalName', 'externalTrafficPolicy', 'healthCheckNodePort', 'publishNotReadyAddresses', 'sessionAffinityConfig', 'ipFamilies', 'ipFamilyPolicy', 'allocateLoadBalancerNodePorts', 'loadBalancerClass', 'internalTrafficPolicy', 'trafficDistribution'],
};
function strict(o: Obj, r: Res) {
  const bad: string[] = [];
  const check = (obj: any, known: string[], path: string) => { if (obj && typeof obj === 'object') for (const k of Object.keys(obj)) if (!known.includes(k)) bad.push(`unknown field "${path}${k}"`); };
  if (!r.custom) check(o, KNOWN.top, '');
  check(o.metadata, KNOWN.metadata, 'metadata.');
  if (o.kind === 'Deployment') check(o.spec, KNOWN.deployment, 'spec.');
  if (o.kind === 'Service') check(o.spec, KNOWN.service, 'spec.');
  const t = templateOf(o);
  if (t?.spec) {
    const p = o.kind === 'Pod' ? 'spec.' : o.kind === 'CronJob' ? 'spec.jobTemplate.spec.template.spec.' : 'spec.template.spec.';
    check(t.spec, KNOWN.pod, p);
    for (const list of ['containers', 'initContainers']) (t.spec[list] ?? []).forEach((c: any, i: number) => check(c, KNOWN.container, `${p}${list}[${i}].`));
  }
  if (bad.length) throw new ApiError('BadRequest', `${r.kind} in version "${r.version}" cannot be handled as a ${r.kind}: strict decoding error: ${bad.join(', ')}`);
}

function validate(api: Api, o: Obj, r: Res) {
  strict(o, r);
  const name = o.metadata.name; const sp = o.spec ?? {};
  const errs: string[] = [];
  const need = (ok: unknown, msg: string) => { if (!ok) errs.push(msg); };
  const pod = templateOf(o)?.spec;
  if (pod !== undefined || o.kind === 'Pod') {
    const path = o.kind === 'Pod' ? 'spec' : o.kind === 'CronJob' ? 'spec.jobTemplate.spec.template.spec' : 'spec.template.spec';
    need(pod?.containers?.length, `${path}.containers: Required value`);
    const seen = new Set<string>();
    for (const [list, cs] of [['containers', pod?.containers ?? []], ['initContainers', pod?.initContainers ?? []]] as [string, any[]][]) cs.forEach((c, i) => {
      need(c.name, `${path}.${list}[${i}].name: Required value`);
      need(c.image, `${path}.${list}[${i}].image: Required value`);
      if (c.name) { need(!seen.has(c.name), `${path}.${list}[${i}].name: Duplicate value: "${c.name}"`); seen.add(c.name); }
      for (const [k, v] of Object.entries(c.resources?.limits ?? {})) { const f = k === 'cpu' ? cpu : bytes; need(!(f(c.resources?.requests?.[k]) > f(v)), `${path}.${list}[${i}].resources.requests: Invalid value: "${c.resources?.requests?.[k]}": must be less than or equal to ${k} limit of ${v}`); }
      for (const m of c.volumeMounts ?? []) need((pod.volumes ?? []).some((v: any) => v.name === m.name) || (o.kind === 'StatefulSet' && (sp.volumeClaimTemplates ?? []).some((v: any) => v.metadata.name === m.name)), `${path}.${list}[${i}].volumeMounts[0].name: Not found: "${m.name}"`);
      for (const e of c.env ?? []) { if (e.value !== undefined && typeof e.value !== 'string') throw new ApiError('BadRequest', `${r.kind} in version "${r.version}" cannot be handled as a ${r.kind}: json: cannot unmarshal ${typeof e.value === 'boolean' ? 'bool' : 'number'} into Go struct field EnvVar.${path}.${list}.env.value of type string`); }
    });
    if (['Deployment', 'ReplicaSet', 'StatefulSet', 'DaemonSet'].includes(o.kind)) need(pod?.restartPolicy === 'Always', `spec.template.spec.restartPolicy: Unsupported value: "${pod?.restartPolicy}": supported values: "Always"`);
    if (o.kind === 'Job' || o.kind === 'CronJob') need(pod?.restartPolicy === 'OnFailure' || pod?.restartPolicy === 'Never', `${path}.restartPolicy: Required value: valid values: "OnFailure", "Never"`);
  }
  if (['Deployment', 'ReplicaSet', 'StatefulSet', 'DaemonSet'].includes(o.kind)) {
    need(sp.selector, 'spec.selector: Required value');
    need(sp.template, 'spec.template: Required value');
    if (sp.selector && sp.template) need(selects(sp.selector, sp.template.metadata?.labels ?? {}), `spec.template.metadata.labels: Invalid value: ${JSON.stringify(sp.template.metadata?.labels ?? {})}: \`selector\` does not match template \`labels\``);
    need(sp.replicas === undefined || (Number.isInteger(sp.replicas) && sp.replicas >= 0), `spec.replicas: Invalid value: ${sp.replicas}: must be greater than or equal to 0`);
  }
  if (o.kind === 'CronJob') need(cronFields(sp.schedule), `spec.schedule: Invalid value: "${sp.schedule ?? ''}": expected exactly 5 fields, found ${String(sp.schedule ?? '').split(/\s+/).filter(Boolean).length}: [${sp.schedule ?? ''}]`);
  if (o.kind === 'Service' && sp.type !== 'ExternalName') need(sp.ports?.length || sp.clusterIP === 'None', 'spec.ports: Required value');
  if (o.kind === 'PersistentVolumeClaim') { need(sp.accessModes?.length, 'spec.accessModes: Required value: at least 1 access mode is required'); need(sp.resources?.requests?.storage, 'spec.resources[storage]: Required value'); }
  if (o.kind === 'PersistentVolume') { need(sp.capacity?.storage, 'spec.capacity: Required value'); need(sp.accessModes?.length, 'spec.accessModes: Required value'); }
  if (o.kind === 'CustomResourceDefinition') need(name === `${sp.names?.plural}.${sp.group}`, `metadata.name: Invalid value: "${name}": must be spec.names.plural+"."+spec.group`);
  if (r.custom) { const crd = api.crdFor(r); const schema = crd?.spec.versions.find((v: any) => v.name === (o.apiVersion ?? '').split('/')[1])?.schema?.openAPIV3Schema; if (schema) checkSchema(o, schema, '', errs); }
  if (errs.length) throw new ApiError('Invalid', `The ${r.kind} "${name}" is invalid: ${errs.length === 1 ? errs[0] : `\n${errs.map((e) => `* ${e}`).join('\n')}`}`);
}

function checkSchema(v: any, s: any, path: string, errs: string[]) {
  if (!s) return;
  if (s.type === 'object' && v && typeof v === 'object') {
    for (const req of s.required ?? []) if (v[req] === undefined) errs.push(`${path}${req}: Required value`);
    for (const [k, val] of Object.entries(v)) { if (!path && ['apiVersion', 'kind', 'metadata'].includes(k)) continue; if (s.properties?.[k]) checkSchema(val, s.properties[k], `${path}${k}.`, errs); else if (s.properties) throw new ApiError('BadRequest', `strict decoding error: unknown field "${path}${k}"`); }
    return;
  }
  const at = path.replace(/\.$/, '');
  const type = Number.isInteger(v) ? 'integer' : Array.isArray(v) ? 'array' : typeof v;
  if (s.type && v !== undefined && !(s.type === type || (s.type === 'number' && type === 'integer'))) errs.push(`${at}: Invalid value: "${type}": ${at} in body must be of type ${s.type}: "${type}"`);
  if (s.minimum !== undefined && v < s.minimum) errs.push(`${at}: Invalid value: ${v}: ${at} in body should be greater than or equal to ${s.minimum}`);
  if (s.maximum !== undefined && v > s.maximum) errs.push(`${at}: Invalid value: ${v}: ${at} in body should be less than or equal to ${s.maximum}`);
  if (s.pattern && typeof v === 'string' && !new RegExp(s.pattern).test(v)) errs.push(`${at}: Invalid value: "${v}": ${at} in body should match '${s.pattern}'`);
  if (s.enum && !s.enum.includes(v)) errs.push(`${at}: Unsupported value: "${v}": supported values: ${s.enum.map((x: string) => `"${x}"`).join(', ')}`);
  if (s.type === 'array' && Array.isArray(v)) v.forEach((x, i) => checkSchema(x, s.items, `${at}[${i}].`, errs));
}

function immutable(old: Obj, o: Obj, r: Res) {
  const bad = (msg: string) => { throw new ApiError('Invalid', `The ${r.kind} "${o.metadata.name}" is invalid: ${msg}`); };
  if (['Deployment', 'ReplicaSet', 'DaemonSet', 'StatefulSet'].includes(o.kind) && !sameJSON(old.spec.selector, o.spec.selector)) bad(`spec.selector: Invalid value: ${JSON.stringify(o.spec.selector)}: field is immutable`);
  if (o.kind === 'Job' && !sameJSON(old.spec.template.spec, o.spec.template.spec)) bad('spec.template: Invalid value: field is immutable');
  if (o.kind === 'Pod') {
    const strip = (s: any) => { const x = copy(s); for (const c of [...(x.containers ?? []), ...(x.initContainers ?? [])]) delete c.image; delete x.activeDeadlineSeconds; delete x.tolerations; delete x.terminationGracePeriodSeconds; delete x.schedulingGates; if (old.spec.schedulingGates?.length) { delete x.nodeSelector; delete x.affinity; } delete x.nodeName; return x; };
    if (!sameJSON(strip(old.spec), strip(o.spec))) bad('spec: Forbidden: pod updates may not change fields other than `spec.containers[*].image`,`spec.initContainers[*].image`,`spec.activeDeadlineSeconds`,`spec.tolerations` (only additions to existing tolerations),`spec.terminationGracePeriodSeconds` (allow it to be set to 1 if it was previously negative)');
  }
  if ((o.kind === 'Secret' || o.kind === 'ConfigMap') && old.immutable && !sameJSON(old.data, o.data)) bad('data: Forbidden: field is immutable when `immutable` is set');
  if (o.kind === 'Service' && old.spec.clusterIP && o.spec.clusterIP && old.spec.clusterIP !== o.spec.clusterIP) bad(`spec.clusterIPs[0]: Invalid value: ["${o.spec.clusterIP}"]: may not change once set`);
  if (o.kind === 'PersistentVolumeClaim' && !sameJSON(old.spec.storageClassName, o.spec.storageClassName) && old.spec.storageClassName) bad('spec: Forbidden: spec is immutable after creation except resources.requests and volumeAttributesClassName for bound claims');
}

/** "*\/5 * * * *" as five lists of numbers, or null */
export function cronFields(schedule: unknown): number[][] | null {
  const macros: Record<string, string> = { '@hourly': '0 * * * *', '@daily': '0 0 * * *', '@midnight': '0 0 * * *', '@weekly': '0 0 * * 0', '@monthly': '0 0 1 * *', '@yearly': '0 0 1 1 *', '@annually': '0 0 1 1 *' };
  const parts = (macros[String(schedule)] ?? String(schedule ?? '')).trim().split(/\s+/);
  if (parts.length !== 5) return null;
  const ranges: [number, number][] = [[0, 59], [0, 23], [1, 31], [1, 12], [0, 6]];
  const out: number[][] = [];
  for (const [i, p] of parts.entries()) {
    const [lo, hi] = ranges[i]; const set: number[] = [];
    for (const piece of p.split(',')) {
      const m = piece.match(/^(\*|\d+(-\d+)?)(\/(\d+))?$/);
      if (!m) return null;
      const step = m[4] ? +m[4] : 1;
      const [a, b] = m[1] === '*' ? [lo, hi] : m[2] ? m[1].split('-').map(Number) : [+m[1], m[4] ? hi : +m[1]];
      if (a < lo || b > hi || !step) return null;
      for (let v = a; v <= b; v += step) set.push(v);
    }
    out.push(set);
  }
  return out;
}
