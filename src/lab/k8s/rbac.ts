// Who may do what: Roles, ClusterRoles and their bindings.

import { ApiError, type Api } from './api';
import { groupPlural, type Res } from './resources';

export interface User { name: string; groups: string[] }
export const ADMIN: User = { name: 'kubernetes-admin', groups: ['kubeadm:cluster-admins', 'system:authenticated'] };

export function userNamed(name: string, groups: string[] = []): User {
  if (name.startsWith('system:serviceaccount:')) return { name, groups: ['system:serviceaccounts', `system:serviceaccounts:${name.split(':')[2]}`, ...groups, 'system:authenticated'] };
  return { name, groups: [...groups, 'system:authenticated'] };
}

const READ = ['get', 'list', 'watch'];
const WRITE = ['create', 'delete', 'deletecollection', 'patch', 'update'];
const WORKLOADS: [string, string[]][] = [
  ['', ['configmaps', 'endpoints', 'persistentvolumeclaims', 'pods', 'replicationcontrollers', 'serviceaccounts', 'services']],
  ['apps', ['daemonsets', 'deployments', 'replicasets', 'statefulsets']],
  ['batch', ['cronjobs', 'jobs']],
  ['autoscaling', ['horizontalpodautoscalers']],
  ['networking.k8s.io', ['ingresses', 'networkpolicies']],
  ['policy', ['poddisruptionbudgets']],
  ['discovery.k8s.io', ['endpointslices']],
];

/** The ClusterRoles that every cluster starts with and that people use by name. */
export function builtinRoles(api: Api) {
  const rule = (apiGroups: string[], resources: string[], verbs: string[]) => ({ apiGroups, resources, verbs });
  const view = [
    ...WORKLOADS.map(([g, r]) => rule([g], r, READ)),
    rule([''], ['events', 'limitranges', 'namespaces', 'pods/log', 'pods/status', 'resourcequotas'], READ),
  ];
  const edit = [
    ...view,
    rule([''], ['secrets', 'pods/exec', 'pods/portforward', 'pods/attach'], [...READ, ...WRITE]),
    ...WORKLOADS.map(([g, r]) => rule([g], r, WRITE)),
    rule(['apps'], ['deployments/scale', 'replicasets/scale', 'statefulsets/scale'], [...READ, ...WRITE]),
  ];
  const admin = [...edit, rule(['rbac.authorization.k8s.io'], ['roles', 'rolebindings'], [...READ, ...WRITE])];
  const make = (name: string, rules: any[]) => api.create({ apiVersion: 'rbac.authorization.k8s.io/v1', kind: 'ClusterRole', metadata: { name, labels: { 'kubernetes.io/bootstrapping': 'rbac-defaults' } }, rules } as any);
  make('cluster-admin', [rule(['*'], ['*'], ['*'])]);
  make('admin', admin);
  make('edit', edit);
  make('view', view);
  api.create({ apiVersion: 'rbac.authorization.k8s.io/v1', kind: 'ClusterRoleBinding', metadata: { name: 'kubeadm:cluster-admins' }, roleRef: { apiGroup: 'rbac.authorization.k8s.io', kind: 'ClusterRole', name: 'cluster-admin' }, subjects: [{ apiGroup: 'rbac.authorization.k8s.io', kind: 'Group', name: 'kubeadm:cluster-admins' }] } as any);
}

const matches = (s: any, user: User, ns: string | undefined) =>
  s.kind === 'User' ? s.name === user.name
    : s.kind === 'Group' ? user.groups.includes(s.name)
      : s.kind === 'ServiceAccount' ? user.name === `system:serviceaccount:${s.namespace ?? ns}:${s.name}` : false;

/** Every rule that applies to a user in one namespace (or in none). */
export function rulesFor(api: Api, user: User, ns?: string): any[] {
  const out: any[] = [];
  for (const b of api.list('ClusterRoleBinding')) if ((b.subjects ?? []).some((s: any) => matches(s, user, undefined))) out.push(...(api.get('ClusterRole', undefined, b.roleRef.name)?.rules ?? []));
  if (ns !== undefined) for (const b of api.list('RoleBinding', ns)) if ((b.subjects ?? []).some((s: any) => matches(s, user, ns))) out.push(...(api.get(b.roleRef.kind, ns, b.roleRef.name)?.rules ?? []));
  return out;
}

export function allowed(api: Api, user: User, verb: string, group: string, resource: string, ns?: string, name?: string): boolean {
  if (user.groups.includes('system:masters')) return true;
  const has = (list: string[] | undefined, x: string) => !!list && (list.includes('*') || list.includes(x));
  return rulesFor(api, user, ns).some((r) => has(r.verbs, verb) && has(r.apiGroups, group) && has(r.resources, resource) && (!r.resourceNames?.length || (!!name && r.resourceNames.includes(name))));
}

export function must(api: Api, user: User, verb: string, res: Res, ns: string | undefined, name?: string, sub = '') {
  const resource = sub ? `${res.plural}/${sub}` : res.plural;
  const where = res.namespaced ? ns : undefined;
  if (allowed(api, user, verb, res.group, resource, where, name)) return;
  const what = `${groupPlural(res)}${name ? ` "${name}"` : ''}`;
  throw new ApiError('Forbidden', `${what} is forbidden: User "${user.name}" cannot ${verb} resource "${resource}" in API group "${res.group}" ${!res.namespaced ? 'at the cluster scope' : where === undefined ? 'at the cluster scope' : `in the namespace "${where}"`}`);
}
