import type { Lab } from '.';
import { all, deployYaml, exists, get, need, podReady, podYaml, pods, ready, rolled, said } from './help';

const res = (r: string) => `    resources:\n${r}`;
const nodesOf = (ps: { spec?: { nodeName?: string } }[]) => new Set(ps.map((p) => p.spec?.nodeName)).size;

export const labs: Lab[] = [
  {
    id: 'requests-and-limits',
    intro: 'Give a container a request and a limit, then make another go over its memory limit.',
    files: {
      'app.yaml': podYaml('app', 'nginx', '', res('      requests: {cpu: 250m, memory: 64Mi}\n      limits: {cpu: 500m, memory: 128Mi}\n')),
      'hog.yaml': podYaml('hog', 'polinux/stress', '', '    command: ["stress"]\n    args: ["--vm", "1", "--vm-bytes", "250M", "--vm-hang", "1"]\n' + res('      requests: {memory: 100Mi}\n      limits: {memory: 200Mi}\n')),
    },
    tasks: [
      { do: 'Apply app.yaml.', hint: 'kubectl apply -f app.yaml', answer: 'kubectl apply -f app.yaml', check: (t) => podReady(t, 'app') },
      { do: 'Find how much CPU is requested on its node.', hint: 'kubectl describe node NODE-NAME (get the node from kubectl get pod app -o wide)', answer: "kubectl describe node $(kubectl get pod app -o jsonpath='{.spec.nodeName}')", check: (t) => said(t, /^kubectl describe (nodes?|no)\b/, /Allocated resources[\s\S]*cpu/, 'Describe the node the Pod runs on.') },
      { do: 'Apply hog.yaml, which uses 250M with a limit of 200Mi, and watch its status.', hint: 'kubectl apply -f hog.yaml, then kubectl get pods', answer: 'kubectl apply -f hog.yaml\nsleep 8\nkubectl get pods', check: (t) => said(t, /^kubectl get (pods?|po)\b/, /hog\s.*(OOMKilled|CrashLoopBackOff)/, 'Apply the file and list the Pods.') },
    ],
  },
  {
    id: 'qos-classes',
    intro: 'Make one Pod of each quality of service class.',
    files: {
      'g.yaml': podYaml('g', 'nginx', '', res('      requests: {cpu: 100m, memory: 64Mi}\n      limits: {cpu: 100m, memory: 64Mi}\n')),
      'b.yaml': podYaml('b', 'nginx', '', res('      requests: {cpu: 100m}\n')),
      'e.yaml': podYaml('e', 'nginx'),
    },
    tasks: [
      { do: 'Apply all three files.', hint: 'kubectl apply -f g.yaml -f b.yaml -f e.yaml', answer: 'kubectl apply -f g.yaml -f b.yaml -f e.yaml', check: (t) => all(podReady(t, 'g'), podReady(t, 'b'), podReady(t, 'e')) },
      { do: 'List the Pods with their class.', hint: 'kubectl get pods -o custom-columns=NAME:.metadata.name,QOS:.status.qosClass', answer: 'kubectl get pods -o custom-columns=NAME:.metadata.name,QOS:.status.qosClass', check: (t) => said(t, /qosClass/, /Guaranteed/, 'Show .status.qosClass.') },
    ],
  },
  {
    id: 'limit-ranges',
    intro: 'Set defaults and a ceiling for a namespace.',
    files: {
      'limits.yaml': 'apiVersion: v1\nkind: LimitRange\nmetadata:\n  name: defaults\nspec:\n  limits:\n  - type: Container\n    defaultRequest: {cpu: 100m, memory: 64Mi}\n    default: {cpu: 500m, memory: 256Mi}\n    max: {cpu: "1", memory: 1Gi}\n',
      'big.yaml': podYaml('big', 'nginx', '', res('      limits: {cpu: "4"}\n')),
    },
    tasks: [
      { do: 'Apply limits.yaml, then run a Pod called small with no resources.', hint: 'kubectl apply -f limits.yaml, then kubectl run small --image=nginx', answer: 'kubectl apply -f limits.yaml\nkubectl run small --image=nginx', check: (t) => all(exists(t, 'LimitRange', 'defaults'), podReady(t, 'small')) },
      { do: 'See what was filled in.', hint: 'kubectl describe pod small', answer: 'kubectl describe pod small', check: (t) => said(t, /^kubectl describe (pods?|po)[ /]small/, /cpu:\s+100m/, 'Describe the Pod.') },
      { do: 'Try to apply big.yaml and read the refusal.', hint: 'kubectl apply -f big.yaml', answer: 'kubectl apply -f big.yaml', check: (t) => said(t, /big\.yaml/, /forbidden/i, 'Apply big.yaml.') },
    ],
  },
  {
    id: 'resource-quotas',
    intro: 'Give the namespace team-a a budget and run into it.',
    files: {
      'quota.yaml': 'apiVersion: v1\nkind: Namespace\nmetadata:\n  name: team-a\n---\napiVersion: v1\nkind: ResourceQuota\nmetadata:\n  name: team-a\n  namespace: team-a\nspec:\n  hard:\n    requests.cpu: "1"\n    pods: "10"\n',
      'web.yaml': deployYaml('web', 'nginx', 2, '        resources:\n          requests: {cpu: 500m}\n').replace('  name: web\n', '  name: web\n  namespace: team-a\n'),
    },
    tasks: [
      { do: 'Apply quota.yaml and then web.yaml.', hint: 'kubectl apply -f quota.yaml, then kubectl apply -f web.yaml', answer: 'kubectl apply -f quota.yaml\nkubectl apply -f web.yaml', check: (t) => rolled(t, 'web', 2, 'team-a') },
      { do: 'Look at how much of the quota is used.', hint: 'kubectl describe resourcequota -n team-a', answer: 'kubectl describe resourcequota -n team-a', check: (t) => said(t, /^kubectl describe (quota|resourcequotas?)\b/, /requests\.cpu/, 'Describe the quota in team-a.') },
      { do: 'Scale web to 3 and find out why the third Pod does not appear.', hint: 'kubectl scale deployment web --replicas=3 -n team-a, then kubectl get events -n team-a', answer: 'kubectl scale deployment web --replicas=3 -n team-a\nsleep 3\nkubectl get events -n team-a', check: (t) => said(t, /(events|describe)/, /exceeded quota/, 'Read the events in team-a.') },
    ],
  },
  {
    id: 'node-selection',
    intro: 'Send a Pod to a particular kind of node.',
    files: { 'fast.yaml': podYaml('fast', 'nginx', '  nodeSelector:\n    disktype: ssd\n') },
    tasks: [
      { do: 'Apply fast.yaml and find out why it is Pending.', hint: 'kubectl apply -f fast.yaml, then kubectl describe pod fast', answer: 'kubectl apply -f fast.yaml\nsleep 3\nkubectl describe pod fast', check: (t) => said(t, /^kubectl describe (pods?|po)[ /]fast/, /didn't match Pod's node affinity\/selector/, 'Describe the Pod.') },
      { do: 'Label kind-worker2 with disktype=ssd.', hint: 'kubectl label nodes kind-worker2 disktype=ssd', answer: 'kubectl label nodes kind-worker2 disktype=ssd', check: (t) => all(podReady(t, 'fast'), need(get(t, 'Pod', 'fast')?.spec.nodeName === 'kind-worker2', 'The Pod should be on kind-worker2.')) },
    ],
  },
  {
    id: 'affinity',
    intro: 'Keep two copies of web on different nodes.',
    files: {
      'web.yaml': deployYaml('web', 'nginx', 2, '', '      affinity:\n        podAntiAffinity:\n          requiredDuringSchedulingIgnoredDuringExecution:\n          - labelSelector:\n              matchLabels: {app: web}\n            topologyKey: kubernetes.io/hostname\n'),
    },
    tasks: [
      { do: 'Apply web.yaml and check which nodes the Pods are on.', hint: 'kubectl apply -f web.yaml, then kubectl get pods -o wide', answer: 'kubectl apply -f web.yaml\nsleep 5\nkubectl get pods -o wide', check: (t) => all(need(nodesOf(pods(t, { app: 'web' }).filter(ready)) === 2, 'The two Pods should be ready on two different nodes.'), said(t, /^kubectl get (pods?|po)\b/, /kind-worker/, 'List the Pods with -o wide.')) },
      { do: 'Ask for a third copy. There are only two workers.', hint: 'kubectl scale deployment web --replicas=3, then kubectl get pods', answer: 'kubectl scale deployment web --replicas=3\nsleep 3\nkubectl get pods', check: (t) => said(t, /^kubectl get (pods?|po)\b/, /Pending/, 'Scale to 3 and list the Pods.'), after: 'A required rule is never bent.' },
    ],
  },
  {
    id: 'taints-and-tolerations',
    intro: 'Reserve a node.',
    files: { 'gpu.yaml': podYaml('gpu-job', 'nginx', '  tolerations:\n  - {key: gpu, operator: Equal, value: "true", effect: NoSchedule}\n  nodeSelector:\n    kubernetes.io/hostname: kind-worker\n') },
    tasks: [
      { do: 'Taint kind-worker with gpu=true:NoSchedule.', hint: 'kubectl taint nodes kind-worker gpu=true:NoSchedule', answer: 'kubectl taint nodes kind-worker gpu=true:NoSchedule', check: (t) => need(get(t, 'Node', 'kind-worker')?.spec.taints?.some((x: { key: string }) => x.key === 'gpu'), 'kind-worker should have the taint gpu.') },
      { do: 'Create a Deployment app with four replicas and see that none land there.', hint: 'kubectl create deployment app --image=nginx --replicas=4, then kubectl get pods -o wide', answer: 'kubectl create deployment app --image=nginx --replicas=4\nsleep 5\nkubectl get pods -o wide', check: (t) => all(rolled(t, 'app', 4), need(pods(t, { app: 'app' }).every((p) => p.spec.nodeName === 'kind-worker2'), 'All four should be on kind-worker2.'), said(t, /^kubectl get (pods?|po)\b/, /kind-worker2/, 'List the Pods with -o wide.')) },
      { do: 'Apply gpu.yaml, which tolerates the taint.', hint: 'kubectl apply -f gpu.yaml', answer: 'kubectl apply -f gpu.yaml', check: (t) => all(podReady(t, 'gpu-job'), need(get(t, 'Pod', 'gpu-job')?.spec.nodeName === 'kind-worker', 'gpu-job should be on kind-worker.')) },
      { do: 'Remove the taint again.', hint: 'kubectl taint nodes kind-worker gpu=true:NoSchedule-', answer: 'kubectl taint nodes kind-worker gpu=true:NoSchedule-', check: (t) => need(!get(t, 'Node', 'kind-worker')?.spec.taints?.some((x: { key: string }) => x.key === 'gpu'), 'The taint is still there.') },
    ],
  },
  {
    id: 'topology-spread',
    intro: 'Spread six Pods evenly over three worker nodes.',
    hosts: 3,
    files: { 'web.yaml': deployYaml('web', 'nginx', 6, '', '      topologySpreadConstraints:\n      - maxSkew: 1\n        topologyKey: kubernetes.io/hostname\n        whenUnsatisfiable: DoNotSchedule\n        labelSelector:\n          matchLabels: {app: web}\n') },
    tasks: [
      { do: 'Apply web.yaml.', hint: 'kubectl apply -f web.yaml', answer: 'kubectl apply -f web.yaml', check: (t) => rolled(t, 'web', 6) },
      { do: 'Check that each node has two.', hint: 'kubectl get pods -o wide', answer: 'kubectl get pods -o wide', check: (t) => all(said(t, /-o[ =]?wide/, /kind-worker3/, 'List the Pods with -o wide.'), need(['kind-worker', 'kind-worker2', 'kind-worker3'].every((n) => pods(t, { app: 'web' }).filter((p) => p.spec.nodeName === n).length === 2), 'Each worker should have two Pods.')) },
    ],
  },
  {
    id: 'priority-and-preemption',
    intro: 'Fill the cluster with unimportant work, then ask for something important.',
    files: {
      'classes.yaml': 'apiVersion: scheduling.k8s.io/v1\nkind: PriorityClass\nmetadata:\n  name: important\nvalue: 100000\n',
      'batch.yaml': deployYaml('batch', 'nginx', 2, '        resources:\n          requests: {cpu: "3"}\n'),
      'pay.yaml': podYaml('payments', 'nginx', '  priorityClassName: important\n', res('      requests: {cpu: "3"}\n')),
    },
    tasks: [
      { do: 'Apply classes.yaml and batch.yaml. Each batch Pod asks for 3 CPUs, and each worker has 4.', hint: 'kubectl apply -f classes.yaml -f batch.yaml', answer: 'kubectl apply -f classes.yaml -f batch.yaml', check: (t) => all(exists(t, 'PriorityClass', 'important'), rolled(t, 'batch', 2)) },
      { do: 'Apply pay.yaml and watch a batch Pod give way.', hint: 'kubectl apply -f pay.yaml, then kubectl get pods', answer: 'kubectl apply -f pay.yaml\nsleep 45\nkubectl get pods', check: (t) => all(podReady(t, 'payments'), said(t, /^kubectl get (pods?|po)\b/, /Pending/, 'List the Pods: one batch Pod now waits.')) },
    ],
  },
  {
    id: 'drain-and-pdb',
    intro: 'Take a node out for maintenance without going below two copies.',
    files: { 'web.yaml': deployYaml('web', 'nginx', 3), 'pdb.yaml': 'apiVersion: policy/v1\nkind: PodDisruptionBudget\nmetadata:\n  name: web\nspec:\n  minAvailable: 2\n  selector:\n    matchLabels: {app: web}\n' },
    setup: ['kubectl apply -f web.yaml'],
    tasks: [
      { do: 'Apply the disruption budget.', hint: 'kubectl apply -f pdb.yaml', answer: 'kubectl apply -f pdb.yaml', check: (t) => exists(t, 'PodDisruptionBudget', 'web') },
      { do: 'Drain kind-worker. DaemonSet Pods must be ignored.', hint: 'kubectl drain kind-worker --ignore-daemonsets', answer: 'kubectl drain kind-worker --ignore-daemonsets', check: (t) => all(need(!pods(t, { app: 'web' }).some((p) => p.spec.nodeName === 'kind-worker'), 'web Pods are still on kind-worker.'), need(get(t, 'Node', 'kind-worker')?.spec.unschedulable, 'The node should be cordoned.')) },
      { do: 'Let the node take Pods again.', hint: 'kubectl uncordon kind-worker', answer: 'kubectl uncordon kind-worker', check: (t) => need(!get(t, 'Node', 'kind-worker')?.spec.unschedulable, 'The node is still cordoned.') },
    ],
  },
];
