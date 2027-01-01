// The kinds of object that this copy of the API knows, with the names kubectl accepts.

export interface Res { kind: string; plural: string; short: string[]; group: string; version: string; namespaced: boolean; custom?: boolean }

const r = (kind: string, plural: string, short: string, group = '', version = 'v1', namespaced = true): Res => ({ kind, plural, short: short ? short.split(',') : [], group, version, namespaced });

export const RESOURCES: Res[] = [
  r('Pod', 'pods', 'po'), r('Service', 'services', 'svc'), r('ConfigMap', 'configmaps', 'cm'), r('Secret', 'secrets', ''),
  r('Namespace', 'namespaces', 'ns', '', 'v1', false), r('Node', 'nodes', 'no', '', 'v1', false),
  r('PersistentVolume', 'persistentvolumes', 'pv', '', 'v1', false), r('PersistentVolumeClaim', 'persistentvolumeclaims', 'pvc'),
  r('ServiceAccount', 'serviceaccounts', 'sa'), r('ResourceQuota', 'resourcequotas', 'quota'), r('LimitRange', 'limitranges', 'limits'),
  r('Event', 'events', 'ev'),
  r('Deployment', 'deployments', 'deploy', 'apps'), r('ReplicaSet', 'replicasets', 'rs', 'apps'), r('StatefulSet', 'statefulsets', 'sts', 'apps'),
  r('DaemonSet', 'daemonsets', 'ds', 'apps'), r('ControllerRevision', 'controllerrevisions', '', 'apps'),
  r('Job', 'jobs', '', 'batch'), r('CronJob', 'cronjobs', 'cj', 'batch'),
  r('HorizontalPodAutoscaler', 'horizontalpodautoscalers', 'hpa', 'autoscaling', 'v2'),
  r('Ingress', 'ingresses', 'ing', 'networking.k8s.io'), r('IngressClass', 'ingressclasses', '', 'networking.k8s.io', 'v1', false),
  r('NetworkPolicy', 'networkpolicies', 'netpol', 'networking.k8s.io'),
  r('EndpointSlice', 'endpointslices', '', 'discovery.k8s.io'),
  r('GatewayClass', 'gatewayclasses', 'gc', 'gateway.networking.k8s.io', 'v1', false), r('Gateway', 'gateways', 'gtw', 'gateway.networking.k8s.io'), r('HTTPRoute', 'httproutes', '', 'gateway.networking.k8s.io'),
  r('StorageClass', 'storageclasses', 'sc', 'storage.k8s.io', 'v1', false),
  r('VolumeSnapshot', 'volumesnapshots', 'vs', 'snapshot.storage.k8s.io'), r('VolumeSnapshotClass', 'volumesnapshotclasses', 'vsclass', 'snapshot.storage.k8s.io', 'v1', false), r('VolumeSnapshotContent', 'volumesnapshotcontents', 'vsc', 'snapshot.storage.k8s.io', 'v1', false),
  r('Role', 'roles', '', 'rbac.authorization.k8s.io'), r('RoleBinding', 'rolebindings', '', 'rbac.authorization.k8s.io'),
  r('ClusterRole', 'clusterroles', '', 'rbac.authorization.k8s.io', 'v1', false), r('ClusterRoleBinding', 'clusterrolebindings', '', 'rbac.authorization.k8s.io', 'v1', false),
  r('PodDisruptionBudget', 'poddisruptionbudgets', 'pdb', 'policy'),
  r('PriorityClass', 'priorityclasses', 'pc', 'scheduling.k8s.io', 'v1', false),
  r('CustomResourceDefinition', 'customresourcedefinitions', 'crd,crds', 'apiextensions.k8s.io', 'v1', false),
  r('ValidatingAdmissionPolicy', 'validatingadmissionpolicies', '', 'admissionregistration.k8s.io', 'v1', false), r('ValidatingAdmissionPolicyBinding', 'validatingadmissionpolicybindings', '', 'admissionregistration.k8s.io', 'v1', false),
  r('Lease', 'leases', '', 'coordination.k8s.io'),
  r('RuntimeClass', 'runtimeclasses', '', 'node.k8s.io', 'v1', false),
];

/** "deploy", "deployments", "deployment.apps" or "Deployment". */
export function findResource(list: Res[], word: string): Res | undefined {
  const w = word.toLowerCase();
  const [head, ...rest] = w.split('.');
  const group = rest.join('.');
  return list.find((x) => (!group || x.group === group || x.group.startsWith(`${group}.`)) && (x.plural === head || x.kind.toLowerCase() === head || x.short.includes(head)));
}

export const apiVersionOf = (x: Res) => (x.group ? `${x.group}/${x.version}` : x.version);
/** "deployment.apps", "pod", as kubectl writes it in its messages */
export const fullName = (x: Res) => (x.group ? `${x.kind.toLowerCase()}.${x.group}` : x.kind.toLowerCase());
export const groupPlural = (x: Res) => (x.group ? `${x.plural}.${x.group}` : x.plural);
