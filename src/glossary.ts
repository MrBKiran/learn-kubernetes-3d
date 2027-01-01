// Kubernetes's words in plain English. A lesson underlines a word where it first
// comes up, and a click shows its meaning. Each entry points to the lesson that
// explains the word, and that lesson links the page of the documentation.

import type { LessonDef } from './engine/script';

export interface Term { word: string; find: RegExp; means: string; lesson: string; }
const t = (word: string, find: string, means: string, lesson: string, flags = 'i'): Term => ({ word, find: new RegExp(`(?<![\\w./={-]|not |n[’\']t )(?:${find})(?![\\w-]|\\.\\w)`, flags), means, lesson });

export const TERMS: Term[] = [
  t('Kubernetes', 'Kubernetes', 'A system that runs containers on many computers and keeps them the way you asked.', 'what-is-kubernetes', ''),
  t('Container', 'containers?', 'A running program kept apart from everything else on the computer, with its own files.', 'what-is-a-container'),
  t('Image', 'images?', 'A package with everything a program needs to run. A container is started from it.', 'what-is-an-image'),
  t('Cluster', 'clusters?', 'The computers that Kubernetes runs on, working as one.', 'what-is-a-cluster'),
  t('Node', 'nodes?', 'One computer of a cluster.', 'what-is-a-cluster'),
  t('Pod', 'Pods?', 'The smallest thing Kubernetes runs: one or more containers that share an address and can share folders.', 'what-is-a-pod', ''),
  t('Manifest', 'manifests?', 'A file that describes what you want, usually written in YAML.', 'what-is-a-manifest'),
  t('YAML', 'YAML', 'A text format for settings, where the spaces at the start of a line show what belongs to what.', 'what-is-a-manifest', ''),
  t('Desired state', 'desired state', 'What you asked for. Kubernetes keeps working until what runs matches it.', 'desired-state'),
  t('kubectl', 'kubectl', 'The command you type to talk to a cluster.', 'what-is-kubectl', ''),
  t('Deployment', 'Deployments?', 'An object that keeps a number of equal Pods running and replaces them when you change the version.', 'what-is-a-deployment', ''),
  t('Service', 'Services?', 'One lasting name and address in front of Pods that come and go.', 'what-is-a-service', ''),
  t('Control plane', 'control plane', 'The programs that decide what should happen in the cluster.', 'control-plane'),
  t('API server', 'API server', 'The front door of the cluster. Every request goes through it.', 'api-server'),
  t('API', 'API', 'The set of requests a program accepts from other programs.', 'api-server', ''),
  t('etcd', 'etcd', 'The database where the cluster keeps all its objects.', 'etcd', ''),
  t('Scheduler', 'schedulers?', 'The part that picks a node for each new Pod.', 'scheduler'),
  t('Controller', 'controllers?', 'A program that compares what was asked for with what is there, and acts on the difference.', 'controllers'),
  t('Control loop', 'control loops?', 'Look, compare, act, and then look again, without end.', 'controllers'),
  t('kubelet', 'kubelets?', 'The agent on every node that starts the containers and reports how they are.', 'kubelet'),
  t('Container runtime', 'container runtimes?', 'The program on a node that actually runs containers, such as containerd.', 'container-runtime'),
  t('CRI', 'CRI', 'Container Runtime Interface: how the kubelet talks to a container runtime.', 'container-runtime', ''),
  t('kube-proxy', 'kube-proxy', 'The program on every node that sends traffic for a Service to one of its Pods.', 'kube-proxy-and-dns', ''),
  t('DNS', 'DNS', 'The service that turns a name into an address.', 'cluster-dns', ''),
  t('Object', 'objects?', 'A record of one thing you want in the cluster, such as a Pod or a Service.', 'spec-and-status'),
  t('Spec', 'spec', 'The part of an object that says what you want.', 'spec-and-status'),
  t('UID', 'UIDs?', 'A number that no two objects ever share, even if they have the same name.', 'names-and-ids', ''),
  t('Label', 'labels?', 'A small name and value stuck on an object, such as app=web.', 'labels-and-selectors'),
  t('Selector', 'selectors?', 'A question about labels that picks out objects, such as all with app=web.', 'labels-and-selectors'),
  t('Annotation', 'annotations?', 'A note on an object for people or tools. Nothing is selected by it.', 'annotations'),
  t('Namespace', 'namespaces?', 'A named part of the cluster. Names only have to be unique inside it.', 'namespaces'),
  t('Declarative', 'declarative(?:ly)?', 'Saying what the result should be, in a file, and letting the system get there.', 'imperative-and-declarative'),
  t('Imperative', 'imperative(?:ly)?', 'Giving one order after another, such as create this or delete that.', 'imperative-and-declarative'),
  t('JSONPath', 'JSONPath', 'A short way to pick one field out of what kubectl prints.', 'reading-output'),
  t('Phase', 'phases?', 'One word for where a Pod is in its life, such as Pending or Running.', 'pod-lifecycle'),
  t('CrashLoopBackOff', 'CrashLoopBackOff', 'A container keeps ending, and Kubernetes waits longer before each new try.', 'restart-policy', ''),
  t('Restart policy', 'restart polic(?:y|ies)', 'Says whether a container is started again after it ends.', 'restart-policy'),
  t('Init container', 'init containers?', 'A container that runs to its end before the main ones start.', 'init-containers'),
  t('Sidecar', 'sidecars?', 'A helper container that stays beside the main one for its whole life.', 'sidecar-containers'),
  t('Liveness', 'liveness', 'The question whether a container is still working. If not, it is restarted.', 'liveness-probes'),
  t('Readiness', 'readiness', 'The question whether a container can take requests now. If not, no traffic is sent to it.', 'readiness-probes'),
  t('Probe', 'probes?', 'A check that the kubelet runs on a container again and again.', 'liveness-probes'),
  t('Grace period', 'grace period', 'The time a program gets to finish its work before it is stopped by force.', 'pod-termination'),
  t('Static Pod', 'static Pods?', 'A Pod that the kubelet runs from a file on its own node, without being asked through the API.', 'static-pods'),
  t('Ephemeral container', 'ephemeral containers?', 'A short-lived container added to a running Pod to look into a problem.', 'debugging-pods'),
  t('ReplicaSet', 'ReplicaSets?', 'Keeps a number of equal Pods running.', 'replicasets', ''),
  t('Replica', 'replicas?', 'One of several equal copies.', 'replicasets'),
  t('Rolling update', 'rolling updates?|rollouts?', 'Replacing Pods a few at a time, so that the app stays up.', 'rolling-updates'),
  t('Rollback', 'rollbacks?|roll(?:ed|s)? back', 'Going back to the version from before.', 'rollbacks'),
  t('StatefulSet', 'StatefulSets?', 'Runs Pods that each keep their own name and storage.', 'statefulsets', ''),
  t('DaemonSet', 'DaemonSets?', 'Runs one Pod on every node.', 'daemonsets', ''),
  t('Job', 'Jobs?', 'Runs Pods until a piece of work is done.', 'jobs', ''),
  t('CronJob', 'CronJobs?', 'Starts a Job on a timetable.', 'cronjobs', ''),
  t('Owner reference', 'owner references?', 'A note on an object naming what made it, so that both can be removed together.', 'owners-and-cleanup'),
  t('Garbage collection', 'garbage collect(?:ion|or|ed)', 'Removing what nothing needs any more.', 'owners-and-cleanup'),
  t('Canary', 'canar(?:y|ies)', 'A few copies of a new version, tried beside the old ones first.', 'canary-releases'),
  t('ClusterIP', 'ClusterIP', 'A Service address that only works inside the cluster.', 'clusterip-services', ''),
  t('Port', 'ports?', 'A numbered door for network traffic.', 'clusterip-services'),
  t('EndpointSlice', 'EndpointSlices?|endpoints?', 'The list of Pod addresses that stand behind a Service.', 'endpointslices'),
  t('NodePort', 'NodePort', 'A Service that also opens the same port on every node.', 'service-types', ''),
  t('Load balancer', 'LoadBalancer|load balancers?', 'One address outside the cluster that shares traffic among the nodes.', 'service-types'),
  t('Headless', 'headless', 'A Service without its own address. Its name gives the addresses of the Pods.', 'headless-services'),
  t('Ingress', 'Ingress', 'Rules that send web requests to Services by host name and path.', 'ingress', ''),
  t('Gateway', 'Gateways?', 'The door for traffic from outside in the Gateway API.', 'gateway-api', ''),
  t('HTTPRoute', 'HTTPRoutes?', 'Rules that send web requests from a Gateway to Services.', 'gateway-api', ''),
  t('NetworkPolicy', 'NetworkPolic(?:y|ies)', 'Rules about which Pods may talk to which.', 'network-policies'),
  t('ConfigMap', 'ConfigMaps?', 'Settings kept in the cluster, apart from the image.', 'configmaps'),
  t('Secret', 'Secrets?', 'Like a ConfigMap, for values that few should see, such as passwords.', 'secrets', ''),
  t('base64', 'base64', 'A way to write any bytes with ordinary letters. It hides nothing.', 'secrets'),
  t('Environment variable', 'environment variables?', 'A setting with a name and a value that a program reads when it starts.', 'env-variables'),
  t('Downward API', 'downward API', 'A way for a container to read facts about its own Pod.', 'downward-api'),
  t('Volume', 'volumes?', 'A folder that containers of a Pod can use. Some kinds outlive the Pod.', 'volumes'),
  t('emptyDir', 'emptyDir', 'An empty folder that lives as long as the Pod.', 'emptydir-and-hostpath'),
  t('hostPath', 'hostPath', 'A folder of the node, shown inside a container.', 'emptydir-and-hostpath'),
  t('PersistentVolume', 'PersistentVolumes?|PVs?', 'A piece of storage in the cluster that outlives any Pod.', 'persistent-volumes', ''),
  t('PersistentVolumeClaim', 'PersistentVolumeClaims?|PVCs?|claims?', 'A request for storage of a certain size, which a Pod then uses.', 'persistent-volumes'),
  t('StorageClass', 'StorageClass(?:es)?', 'A kind of storage that can be made when it is asked for.', 'storage-classes'),
  t('CSI', 'CSI', 'Container Storage Interface: how storage systems plug into Kubernetes.', 'storage-classes', ''),
  t('Snapshot', 'snapshots?', 'A copy of data as it was at one moment.', 'volume-snapshots'),
  t('Resource request', 'resource requests?', 'How much CPU and memory a container counts on. The scheduler reserves it.', 'requests-and-limits'),
  t('Limit', 'limits?', 'The most a container may use.', 'requests-and-limits'),
  t('QoS', 'QoS', 'Quality of service: which Pods are given up first when a node runs short.', 'qos-classes'),
  t('LimitRange', 'LimitRanges?', 'Default and largest sizes for containers in a namespace.', 'limit-ranges'),
  t('ResourceQuota', 'ResourceQuotas?|quotas?', 'A ceiling on what one namespace may use in total.', 'resource-quotas'),
  t('Affinity', 'affinity|anti-affinity', 'A wish or a rule about which nodes, or which other Pods, a Pod sits near.', 'affinity'),
  t('Taint', 'taints?|tainted', 'A mark on a node that keeps Pods away.', 'taints-and-tolerations'),
  t('Toleration', 'tolerations?', 'Lets a Pod go on a node in spite of a taint.', 'taints-and-tolerations'),
  t('Topology spread', 'topology spread', 'Rules that place copies apart, for example in different zones.', 'topology-spread'),
  t('Preemption', 'preemption|preempt(?:ed|s)?', 'Removing a less important Pod to make room for a more important one.', 'priority-and-preemption'),
  t('Eviction', 'eviction|evict(?:ed|s)?', 'Removing a Pod from its node.', 'eviction'),
  t('Cordon', 'cordon(?:ed|ing|s)?', 'Marking a node so that nothing new is placed on it.', 'drain-and-pdb'),
  t('Drain', 'drain(?:ed|ing|s)?', 'Moving the Pods off a node before working on it.', 'drain-and-pdb'),
  t('PodDisruptionBudget', 'PodDisruptionBudgets?|PDBs?', 'Says how many copies must stay up while nodes are being emptied.', 'drain-and-pdb'),
  t('Autoscaler', 'HorizontalPodAutoscalers?|autoscalers?|HPA', 'Changes the number of Pods as the load changes.', 'horizontal-autoscaling'),
  t('Authentication', 'authentication', 'Finding out who is asking.', 'api-access'),
  t('Authorization', 'authori[sz]ation', 'Deciding whether that one may do it.', 'api-access'),
  t('Admission', 'admission', 'A last look at a request, which may change or refuse it.', 'admission-control'),
  t('kubeconfig', 'kubeconfig', 'The file that tells kubectl which cluster to use and who you are.', 'kubeconfig-and-contexts'),
  t('RBAC', 'RBAC', 'Role-based access control: rights are given to roles, and roles to people and programs.', 'rbac-roles', ''),
  t('Role', 'Roles?', 'A list of what may be done inside one namespace.', 'rbac-roles', ''),
  t('RoleBinding', 'RoleBindings?', 'Gives a role to someone.', 'rbac-roles'),
  t('ClusterRole', 'ClusterRoles?', 'A list of rights that is not tied to one namespace.', 'rbac-clusterroles', ''),
  t('ServiceAccount', 'ServiceAccounts?|service accounts?', 'The identity a program in a Pod uses towards the cluster.', 'service-accounts'),
  t('Token', 'tokens?', 'A long secret text that proves who is asking.', 'service-accounts'),
  t('Security context', 'security ?contexts?', 'Settings for what a container may do on its node.', 'security-context'),
  t('Root', 'root', 'The user on Linux who is allowed to do everything.', 'security-context'),
  t('Pod Security Standards', 'Pod Security (?:Standards|Admission)', 'Three levels of strictness for what Pods may ask for.', 'pod-security-standards'),
  t('Certificate', 'certificates?', 'A signed file that proves who a computer or a person is.', 'certificates'),
  t('TLS', 'TLS', 'The way a connection is encrypted and the other side is checked.', 'certificates', ''),
  t('kubeadm', 'kubeadm', 'A tool that sets up a cluster on your own machines.', 'kubeadm'),
  t('High availability', 'high availability|highly available', 'Built so that one broken machine does not stop it.', 'high-availability'),
  t('Quorum', 'quorum', 'More than half of the members, who must agree before anything changes.', 'high-availability'),
  t('Log', 'logs?', 'What a program writes about what it is doing.', 'logging'),
  t('Metrics', 'metrics', 'Numbers measured over time, such as CPU use.', 'monitoring'),
  t('Event', 'events?', 'A short note from the cluster about something that happened to an object.', 'troubleshooting'),
  t('Kustomize', 'Kustomize|kustomization', 'Builds variants of the same manifests without copying them.', 'kustomize'),
  t('CustomResourceDefinition', 'CustomResourceDefinitions?|CRDs?', 'Teaches the API a new kind of object.', 'custom-resources'),
  t('Custom resource', 'custom resources?', 'An object of a kind that was added to the cluster.', 'custom-resources'),
  t('Operator', 'operators?', 'A controller with the know-how to run one particular program.', 'operators'),
  t('Finalizer', 'finali[sz]ers?', 'A mark that stops an object from disappearing until some cleanup is done.', 'finalizers'),
  t('Device plugin', 'device plugins?|DRA', 'The way special hardware, such as a graphics card, is offered to Pods.', 'special-hardware'),
];

/** Lessons where a word means something else. */
const OTHER: Record<string, string[]> = {
  Image: [], Port: [], Root: ['volumes'], Event: ['what-is-kubernetes'], Object: [],
};
/** Words that are explained all along; they are marked once in a lesson. */
const COMMON = new Set(['Kubernetes', 'Container', 'Image', 'Cluster', 'Node', 'Pod', 'Deployment', 'Service', 'Port', 'Object', 'Label', 'Volume', 'API', 'Namespace', 'Controller', 'Limit', 'Log', 'Event']);
const ORDER = [...TERMS].sort((a, b) => b.word.length - a.word.length);

export interface Mark { from: number; to: number; term: Term; }

/** Where to underline words in each step of a lesson. Everyday words are marked once per lesson, others once per step. */
export function marks(def: LessonDef, id: string): Mark[][] {
  const seen = new Set<string>();
  return def.steps.map((s) => {
    const here: Mark[] = [];
    for (const term of ORDER) {
      if (term.lesson === id || seen.has(term.word) || OTHER[term.word]?.includes(id)) continue;
      let at = 0;
      for (;;) {
        const m = term.find.exec(s.text.slice(at)); if (!m) break;
        const from = at + m.index; const to = from + m[0].length;
        if (here.some((x) => from < x.to && to > x.from) || (/^[A-Z]{3,}$/.test(m[0]) && m[0] !== term.word)) { at = to; continue; }
        here.push({ from, to, term }); break;
      }
    }
    here.sort((a, b) => a.from - b.from);
    const kept = here.slice(0, 4);
    for (const m of kept) if (COMMON.has(m.term.word)) seen.add(m.term.word);
    return kept;
  });
}
