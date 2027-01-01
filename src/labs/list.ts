// Which lessons have a lab. Kept apart from the labs, so that the menu does not load them.
// `npm run check:labs` fails when this list and the labs differ.

export const LABS: Record<string, string[]> = {
  free: ['free', 'free-big'],
  zero: ['what-is-a-container', 'what-is-an-image', 'many-machines', 'what-is-kubernetes', 'what-is-a-cluster', 'what-is-a-pod', 'what-is-a-manifest', 'desired-state', 'what-is-kubectl', 'what-is-a-deployment', 'what-is-a-service', 'the-whole-picture'],
  start: ['create-a-cluster', 'first-deployment', 'explore-the-app', 'expose-the-app', 'scale-the-app', 'update-the-app', 'clean-up'],
  architecture: ['control-plane', 'api-server', 'scheduler', 'controllers', 'kubelet', 'kube-proxy-and-dns', 'life-of-a-request'],
  objects: ['spec-and-status', 'names-and-ids', 'labels-and-selectors', 'annotations', 'namespaces', 'imperative-and-declarative', 'kubectl-apply', 'reading-output', 'explore-the-api'],
  pods: ['pod-lifecycle', 'restart-policy', 'init-containers', 'sidecar-containers', 'sharing-in-a-pod', 'liveness-probes', 'readiness-probes', 'pod-termination', 'static-pods', 'debugging-pods'],
  workloads: ['replicasets', 'deployments', 'rolling-updates', 'rollbacks', 'statefulsets', 'daemonsets', 'jobs', 'cronjobs', 'owners-and-cleanup', 'canary-releases'],
  networking: ['clusterip-services', 'endpointslices', 'cluster-dns', 'service-types', 'headless-services', 'ingress', 'gateway-api', 'network-policies'],
  config: ['command-and-args', 'env-variables', 'configmaps', 'updating-config', 'secrets', 'downward-api'],
  storage: ['emptydir-and-hostpath', 'persistent-volumes', 'storage-classes', 'reclaim-and-access', 'stateful-storage'],
  scheduling: ['requests-and-limits', 'qos-classes', 'limit-ranges', 'resource-quotas', 'node-selection', 'affinity', 'taints-and-tolerations', 'topology-spread', 'priority-and-preemption', 'drain-and-pdb'],
  scaling: ['horizontal-autoscaling'],
  security: ['kubeconfig-and-contexts', 'rbac-roles', 'rbac-clusterroles', 'service-accounts', 'security-context', 'pod-security-standards', 'secrets-safety', 'admission-control'],
  operations: ['upgrades', 'logging', 'monitoring', 'self-healing', 'troubleshooting', 'api-versions'],
  extending: ['kustomize', 'custom-resources', 'finalizers', 'production-checklist'],
};
const where = new Map(Object.entries(LABS).flatMap(([m, ids]) => ids.map((id) => [id, m])));
export const hasLab = (id: string) => where.has(id);
export const moduleOf = (id: string) => where.get(id)!;
