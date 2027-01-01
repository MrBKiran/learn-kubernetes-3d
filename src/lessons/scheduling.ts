// Resources and scheduling: how much a Pod needs, where it may run, and what gives way when room runs out.

import type { LessonDef } from '../engine/script';
import { file, harbour, lesson, onDeck, sh, slot } from './kit';

export const lessons: Record<string, LessonDef> = {
  'requests-and-limits': lesson({
    summary: 'A request is what the scheduler sets aside for a container. A limit is the most it may use.',
    view: { az: 10, el: 30 },
    scene: (k) => {
      k.node('n1', 'node: 4 CPU, 8Gi', { at: [-1.4, 0, 0], w: 8, d: 4 });
      k.pod('a', 'app', { at: [-3.4, 0, 0], w: 1.8, h: 1.5, d: 1.6, spin: 1 });
      k.bar('req', 'reserved', { at: [4.4, 0, -0.6], w: 0.8, h: 3.2, v: 0, paint: 'blue' });
      k.bar('use', 'used', { at: [6, 0, -0.6], w: 0.8, h: 3.2, v: 0, paint: 'green' });
      k.pod('b', 'greedy', { at: [-1, 0, 0], w: 1.8, h: 1.5, d: 1.6, paint: 'orange', spin: 1, hidden: true });
    },
    steps: [
      ['Two numbers per resource', 'CPU is counted in cores: 500m means half a core. Memory is counted in bytes: 256Mi is about 268 million.', file('pod.yaml', 'resources:\n  requests:\n    cpu: 250m\n    memory: 64Mi\n  limits:\n    cpu: 500m\n    memory: 128Mi', 2, 3, 4), (s) => s.set('req', { v: 0.15 }).set('use', { v: 0.08 })],
      ['Requests place the Pod', 'The scheduler adds up requests, not actual use. A node is full when the requests fill it, even if it is idle.', sh('$ kubectl describe node kind-worker\nAllocated resources:\n  Resource   Requests      Limits\n  cpu        250m (6%)     500m (12%)'), (s) => s.set('req', { v: 0.95 }).tag('req', 'Full', 'warn').set('use', { v: 0.1 }).tag('use', 'Mostly idle', 'info')],
      ['CPU limit: slowed down', 'A container may use more than it requests if there is spare. At its CPU limit it is held back, not killed.', null, (s) => s.tag(['req', 'use'], '').set('req', { v: 0.3 }).show('b', { from: 'drop' }).set('use', { v: 0.6 }, { at: 0.7 }).tag('b', 'Throttled at its limit', 'warn', { at: 0.9 })],
      ['Memory limit: killed', 'Memory cannot be slowed. A container that goes over its limit may be killed, reason OOMKilled, and restarted.', sh('$ kubectl get pods\nNAME    READY   STATUS      RESTARTS\ngreedy  0/1     OOMKilled   3', 2), (s) => s.set('use', { v: 1, color: 'orange' }).set('b', { lamp: 'bad', spin: 0 }, { at: 0.8 }).tag('b', 'OOMKilled', 'bad', { at: 0.8 })],
      ['Too big to place', 'A request larger than any node can offer leaves the Pod Pending for ever.', sh('Warning  FailedScheduling  0/3 nodes are available: 2 Insufficient cpu, 1 node(s) had untolerated taint'), (s) => s.tag('b', 'requests 10 CPU: Pending', 'bad')],
    ],
    keep: [['requests', 'Used for scheduling and reserved.'], ['limits', 'Enforced while running.'], ['m', 'Thousandths of a CPU.'], ['OOMKilled', 'Went over its memory limit.']],
    q: ['What does the scheduler look at when choosing a node?', ['The limits', 'The requests', 'The current CPU use only'], 1, 'Scheduling is decided by requests against what the node can give.'],
  }),

  'qos-classes': lesson({
    summary: 'From requests and limits, each Pod gets a quality of service class. It decides who goes first when a node runs short.',
    view: { az: 10, el: 30 },
    scene: (k) => {
      k.node('n1', 'node 1', { at: [0, 0, 0], w: 12, d: 4.4 });
      k.pod('g', 'Guaranteed', { at: [-3.8, 0, 0], w: 2.4, h: 1.6, d: 1.8, paint: 'green', spin: 1 });
      k.pod('b', 'Burstable', { at: [0, 0, 0], w: 2.4, h: 1.6, d: 1.8, paint: 'yellow', spin: 1 });
      k.pod('e', 'BestEffort', { at: [3.8, 0, 0], w: 2.4, h: 1.6, d: 1.8, paint: 'orange', spin: 1 });
      k.bar('mem', 'memory', { at: [7.4, 0, -1], w: 0.8, h: 3.2, v: 0.5, paint: 'blue' });
    },
    steps: [
      ['Guaranteed', 'Every container has CPU and memory requests and limits, and each request equals its limit.', file('pod.yaml', 'resources:\n  requests: {cpu: 500m, memory: 200Mi}\n  limits:   {cpu: 500m, memory: 200Mi}', 2, 3), (s) => s.tag('g', 'requests = limits', 'good')],
      ['BestEffort', 'No container has any request or limit. It takes what is spare and has no promise of anything.', file('pod.yaml', 'containers:\n- name: app\n  image: nginx\n  # no resources at all', 4), (s) => s.tag('g', '').tag('e', 'nothing set', 'warn')],
      ['Burstable', 'Everything in between: at least one request or limit, but not meeting the Guaranteed rules.', sh('$ kubectl get pod web -o jsonpath={.status.qosClass}\nBurstable'), (s) => s.tag('e', '').tag('b', 'something set', 'info')],
      ['Who is evicted', 'When a node runs short of memory or disk, Pods using more than they requested are the first candidates, so BestEffort usually goes first and Guaranteed last.', null, (s) => s.tag('b', '').set('mem', { v: 0.97, color: 'red' }).hide('e', { at: 1 }).tag('mem', 'under pressure', 'bad').set('mem', { v: 0.7, color: 'blue' }, { at: 1.6 })],
    ],
    keep: [['Guaranteed', 'Requests equal limits everywhere.'], ['Burstable', 'Some requests or limits.'], ['BestEffort', 'None.']],
    q: ['A Pod sets no requests and no limits. What is its class?', ['Guaranteed', 'Burstable', 'BestEffort'], 2, 'With nothing set it is BestEffort, the first to suffer.'],
  }),

  'limit-ranges': lesson({
    summary: 'A LimitRange gives a namespace default requests and limits, and refuses Pods that ask for too little or too much.',
    view: { az: 10, el: 30 },
    scene: (k) => {
      k.zone('ns', 'namespace: team-a', { at: [2, 0, 0], w: 9, d: 5 });
      k.wall('lr', 'LimitRange', { at: [-2.4, 0, 0], w: 0.4, h: 2.4, d: 4, paint: 'plum' });
      k.pod('a', 'no resources', { at: [-6, 0, 0], w: 2.2, h: 1.5, d: 1.7 });
      k.pod('big', '4 CPU', { at: [-6, 0, 2.6], w: 2.2, h: 1.8, d: 1.9, paint: 'orange', hidden: true });
    },
    steps: [
      ['A rule for one namespace', 'A LimitRange sets what containers get when they say nothing, and the smallest and largest they may ask for.', file('limits.yaml', 'apiVersion: v1\nkind: LimitRange\nmetadata:\n  name: defaults\nspec:\n  limits:\n  - type: Container\n    defaultRequest: {cpu: 100m, memory: 64Mi}\n    default: {cpu: 500m, memory: 256Mi}\n    max: {cpu: "1", memory: 1Gi}', 8, 9, 10), (s) => s.tag('lr', 'rules', 'info')],
      ['Defaults are filled in', 'A Pod with no resources is given the defaults as it is admitted.', sh('$ kubectl describe pod a\n    Limits:\n      cpu:     500m\n      memory:  256Mi\n    Requests:\n      cpu:     100m\n      memory:  64Mi'), (s) => s.tag('lr', '').move('a', [0.4, 0, -0.6], { hop: 1.6 }).set('a', { text: '100m / 500m', spin: 1 }, { at: 1 })],
      ['Too much is refused', 'A Pod asking more than max is rejected at once, with a message saying why.', sh('$ kubectl apply -f big.yaml\nError from server (Forbidden): pods "big" is forbidden: maximum cpu usage per Container is 1, but limit is 4', 1), (s) => s.show('big', { from: 'drop' }).move('big', [-3.4, 0, 1.4], {}).tag('big', 'Forbidden', 'bad', { at: 0.9 })],
      ['Only at creation', 'The check happens when a Pod is created. Pods that already run are not touched when the rules change.', null, (s) => s.hide('big').tag('a', 'unchanged', 'good')],
    ],
    keep: [['LimitRange', 'Per-object defaults and bounds in a namespace.'], ['defaultRequest, default', 'Filled in when missing.'], ['min, max', 'Enforced on admission.']],
    q: ['What does a LimitRange do to a Pod with no resources set?', ['Rejects it', 'Fills in the default requests and limits', 'Nothing'], 1, 'Defaults are injected when the Pod is admitted.'],
  }),

  'resource-quotas': lesson({
    summary: 'A ResourceQuota caps the total a namespace may use, so one team cannot take the whole cluster.',
    view: { az: 10, el: 30 },
    scene: (k) => {
      k.zone('ns', 'namespace: team-a', { at: [-1, 0, 0], w: 10, d: 5 });
      [0, 1, 2].forEach((i) => k.pod(`p${i}`, '500m', { at: [-3.8 + i * 2.4, 0, 0], w: 1.8, h: 1.5, d: 1.6, hidden: true, spin: 1 }));
      k.pod('p3', '500m', { at: [3.4, 0, 0], w: 1.8, h: 1.5, d: 1.6, hidden: true, lamp: 'bad', paint: 'orange' });
      k.gauge('g', '0 of 1500m', { at: [6.4, 0, 0], w: 1.6, h: 2, paint: 'green' });
    },
    steps: [
      ['A budget for a namespace', 'A quota sets hard totals: CPU and memory requested, limits, and even the number of objects.', file('quota.yaml', 'apiVersion: v1\nkind: ResourceQuota\nmetadata:\n  name: team-a\nspec:\n  hard:\n    requests.cpu: 1500m\n    requests.memory: 2Gi\n    pods: "10"', 7, 8, 9), (s) => s.tag('ns', '')],
      ['It fills up', 'Every new Pod counts against the total.', sh('$ kubectl describe resourcequota team-a\nResource      Used    Hard\nrequests.cpu  1500m   1500m'), (s) => s.show(['p0', 'p1', 'p2'], { from: 'drop', stagger: 0.4 }).set('g', { v: 0.33, text: '500m of 1500m' }, { at: 0.4 }).set('g', { v: 0.67, text: '1000m of 1500m' }, { at: 0.8 }).set('g', { v: 1, text: '1500m of 1500m' }, { at: 1.2 })],
      ['Over budget is refused', 'The next Pod is rejected. For a Deployment, the error shows up on its ReplicaSet’s events.', sh('Error creating: pods "web-…" is forbidden: exceeded quota: team-a, requested: requests.cpu=500m, used: requests.cpu=1500m, limited: requests.cpu=1500m'), (s) => s.show('p3', { from: 'drop' }).tag('p3', 'Forbidden', 'bad', { at: 0.7 }).set('g', { color: 'red' }).hide('p3', { at: 2.2 })],
      ['Requests become required', 'Once a quota covers CPU or memory, Pods must state them. A LimitRange can supply defaults so that nobody has to.', sh('Error from server (Forbidden): failed quota: team-a: must specify requests.cpu'), (s) => s.tag('ns', 'say what you need', 'warn')],
      ['Counting objects too', 'A quota can also limit how many Services, claims or ConfigMaps exist.', file('quota.yaml', 'spec:\n  hard:\n    services.loadbalancers: "1"\n    persistentvolumeclaims: "5"', 3, 4), (s) => s.tag('ns', '')],
    ],
    keep: [['ResourceQuota', 'Totals for a namespace.'], ['kubectl describe resourcequota', 'Used against hard limit.']],
    q: ['A namespace’s CPU quota is full. What happens to a new Pod that requests CPU?', ['It runs but slowly', 'It is rejected when created', 'It evicts an older Pod'], 1, 'Quota is enforced at admission.'],
  }),

  'node-selection': lesson({
    summary: 'Label your nodes and use nodeSelector to say which kind of node a Pod needs.',
    view: { az: 10, el: 36 },
    scene: (k) => {
      harbour(k, { tower: false });
      k.pod('p', 'needs ssd', { at: [-7, 0, 0], paint: 'orange', lamp: 'yellow' });
      onDeck(k, 'a', 'app', 'n1', 0, { spin: 1 });
    },
    steps: [
      ['Usually you do not care', 'The scheduler picks a good node by itself. Sometimes a Pod needs something particular: a fast disk, a GPU, a certain zone.', null, (s) => s.tag('p', 'where?', 'info')],
      ['Label the node', 'Nodes have labels like any object. Add your own.', sh('$ kubectl label nodes kind-worker2 disktype=ssd\nnode/kind-worker2 labeled'), (s) => s.tag('p', '').tag('n2', 'disktype=ssd', 'good')],
      ['nodeSelector', 'The Pod lists the labels a node must have.', file('pod.yaml', 'spec:\n  nodeSelector:\n    disktype: ssd', 2, 3), (s) => s.move('p', slot(0).map((v, i) => v + [4, 0, 0][i]) as [number, number, number], { hop: 2.2 }).set('p', { lamp: 'green', spin: 1 }, { at: 1.2 })],
      ['No match, no run', 'If no node has the label, the Pod stays Pending.', sh('Warning  FailedScheduling  0/3 nodes are available: 2 node(s) didn\'t match Pod\'s node affinity/selector'), (s) => s.move('p', [-7, 0, 0], { hop: 2 }).set('p', { lamp: 'yellow', spin: 0 }).tag('p', 'Pending', 'warn', { at: 0.8 }).tag('n2', '')],
      ['Built-in labels', 'Every node already carries labels such as its hostname, operating system and processor type.', sh('$ kubectl get nodes --show-labels\nkubernetes.io/arch=amd64,kubernetes.io/hostname=kind-worker,kubernetes.io/os=linux'), (s) => s.tag('p', '').tag(['n1', 'n2'], 'kubernetes.io/os=linux', 'plain')],
    ],
    keep: [['kubectl label nodes NAME key=value', 'Label a node.'], ['nodeSelector', 'The node must have these labels.']],
    q: ['A Pod has nodeSelector disktype: ssd and no node has that label. What happens?', ['It runs anywhere', 'It stays Pending', 'The label is added for you'], 1, 'A nodeSelector is a hard requirement.'],
  }),

  affinity: lesson({
    summary: 'Affinity says more than nodeSelector: must or prefer, near or away from other Pods.',
    view: { az: 10, el: 38 },
    scene: (k) => {
      harbour(k, { tower: false });
      onDeck(k, 'cache', 'cache', 'n1', 0, { paint: 'teal', spin: 1 });
      k.pod('web', 'web', { at: [-7, 0, 0.6], lamp: 'yellow' });
      k.pod('web2', 'web', { at: [-7, 0, -1.4], lamp: 'yellow', hidden: true });
    },
    steps: [
      ['Must or would like', 'Node affinity can require a label or merely prefer it. A preference is followed when possible and dropped when not.', file('pod.yaml', 'affinity:\n  nodeAffinity:\n    preferredDuringSchedulingIgnoredDuringExecution:\n    - weight: 1\n      preference:\n        matchExpressions:\n        - {key: disktype, operator: In, values: [ssd]}', 3, 7), (s) => s.tag('n2', 'disktype=ssd: preferred', 'info')],
      ['Near another Pod', 'Pod affinity places a Pod together with others, for instance a web server on the same node as its cache.', file('pod.yaml', 'affinity:\n  podAffinity:\n    requiredDuringSchedulingIgnoredDuringExecution:\n    - labelSelector:\n        matchLabels: {app: cache}\n      topologyKey: kubernetes.io/hostname', 2, 5, 6), (s) => s.tag('n2', '').move('web', [-1.8 + 0, 0, -0.7], { hop: 2 }).set('web', { lamp: 'green', spin: 1 }, { at: 1 }).tag('web', 'next to cache', 'good', { at: 1.1 })],
      ['Away from another Pod', 'Anti-affinity keeps copies apart, so one failing node does not take all of them.', file('pod.yaml', 'affinity:\n  podAntiAffinity:\n    requiredDuringSchedulingIgnoredDuringExecution:\n    - labelSelector:\n        matchLabels: {app: web}\n      topologyKey: kubernetes.io/hostname', 2, 5, 6), (s) => s.tag('web', '').show('web2', { from: 'drop' }).move('web2', [2.4, 0, -0.7], { hop: 2.4, at: 0.7 }).set('web2', { lamp: 'green', spin: 1 }, { at: 1.8 }).tag('web2', 'apart', 'good', { at: 1.8 })],
      ['topologyKey', 'It says what “same place” means: the same node, or the same zone, by naming a node label.', null, (s) => s.tag('web2', '').tag(['n1', 'n2'], 'one hostname each', 'plain')],
      ['The long names', 'IgnoredDuringExecution means the rule is checked when scheduling. A Pod already running is not moved if labels change.', null, (s) => s.tag(['n1', 'n2'], '').tag('n1', 'checked at scheduling', 'plain')],
    ],
    keep: [['required…', 'A hard rule.'], ['preferred…', 'A weighted wish.'], ['podAntiAffinity', 'Keep apart.'], ['topologyKey', 'What counts as together.']],
    q: ['How do you make sure two copies of an app never share a node?', ['Pod anti-affinity with topologyKey kubernetes.io/hostname', 'Give them different names', 'Use a NodePort'], 0, 'Required anti-affinity on the hostname keeps them on different nodes.'],
  }),

  'taints-and-tolerations': lesson({
    summary: 'A taint on a node keeps Pods away. A toleration on a Pod lets it in anyway.',
    view: { az: 10, el: 34 },
    scene: (k) => {
      harbour(k, { tower: false });
      onDeck(k, 'a', 'app', 'n2', 0, { spin: 1 });
      k.wall('t', 'gpu=true', { at: [-1.8, 0, 1.9], w: 4.8, h: 0.7, d: 0.25, paint: 'red', hidden: true });
      k.pod('p', 'app', { at: [-7, 0, 1.4], lamp: 'yellow', hidden: true });
      k.pod('g', 'gpu job', { at: [-7, 0, -0.8], paint: 'plum', lamp: 'yellow', hidden: true });
    },
    steps: [
      ['Keep off', 'A taint has a key, an optional value and an effect. NoSchedule stops new Pods from being placed there.', sh('$ kubectl taint nodes kind-worker gpu=true:NoSchedule\nnode/kind-worker tainted'), (s) => s.show('t', { from: 'rise' })],
      ['Ordinary Pods go elsewhere', 'A new Pod without a matching toleration cannot land on that node.', sh('$ kubectl run app --image=nginx\n$ kubectl get pods -o wide\napp   1/1   Running   kind-worker2'), (s) => s.show('p', { from: 'drop' }).move('p', [2.4, 0, -0.7], { hop: 2.4, at: 0.6 }).set('p', { lamp: 'green', spin: 1 }, { at: 1.7 })],
      ['A toleration', 'A Pod that tolerates the taint is allowed on the node. It is not forced there: combine it with node affinity for that.', file('pod.yaml', 'tolerations:\n- key: gpu\n  operator: Equal\n  value: "true"\n  effect: NoSchedule', 2, 4, 5), (s) => s.show('g', { from: 'drop' }).move('g', [-1.8, 0, -0.7], { hop: 2.4, at: 0.6 }).set('g', { lamp: 'green', spin: 1 }, { at: 1.7 })],
      ['NoExecute', 'The NoExecute effect also evicts Pods already running there that do not tolerate it. The cluster uses such taints when a node stops responding.', sh('$ kubectl taint nodes kind-worker2 maintenance=true:NoExecute'), (s) => s.hide(['a', 'p']).tag('n2', 'evicting', 'bad')],
      ['The control plane’s taint', 'Control-plane nodes are tainted so that ordinary workloads stay off them. A trailing minus removes a taint.', sh('$ kubectl taint nodes kind-worker gpu=true:NoSchedule-\nnode/kind-worker untainted'), (s) => s.tag('n2', '').hide('t').tag('n1', 'control planes carry one too', 'plain')],
    ],
    keep: [['NoSchedule', 'No new Pods.'], ['PreferNoSchedule', 'Avoid if possible.'], ['NoExecute', 'Also evict.'], ['toleration', 'A Pod’s permission.']],
    q: ['A Pod tolerates a node’s taint. Will it certainly be scheduled there?', ['Yes', 'No, it is only allowed there', 'Only if the node is empty'], 1, 'A toleration removes an obstacle; it does not attract.'],
  }),

  'topology-spread': lesson({
    summary: 'Spread constraints keep Pods evenly over nodes or zones, with a limit on how uneven it may be.',
    view: { az: 10, el: 40 },
    scene: (k) => {
      [0, 1, 2].forEach((i) => k.node(`z${i}`, `zone ${'abc'[i]}`, { at: [(i - 1) * 4.6, 0, 0], w: 4, d: 4.2 }));
      [0, 1, 2, 3, 4, 5].forEach((i) => k.pod(`p${i}`, 'web', { at: [((i % 3) - 1) * 4.6 + (i < 3 ? -0.8 : 0.8), 0, i < 3 ? -0.6 : 0.8], w: 1.3, hidden: true, spin: 1 }));
    },
    steps: [
      ['Bunched up', 'Left alone, several copies can end up in one place, and one outage takes them together.', null, (s) => s.show(['p0', 'p3'], { from: 'drop' }).tag('z0', 'all eggs in one basket', 'warn')],
      ['A constraint', 'maxSkew is the largest difference allowed between the fullest and emptiest place. topologyKey names what a place is.', file('pod.yaml', 'topologySpreadConstraints:\n- maxSkew: 1\n  topologyKey: topology.kubernetes.io/zone\n  whenUnsatisfiable: DoNotSchedule\n  labelSelector:\n    matchLabels: {app: web}', 2, 3, 4), (s) => s.tag('z0', '').hide(['p0', 'p3'])],
      ['Evenly', 'Six replicas over three zones come out two, two, two.', sh('$ kubectl scale deployment web --replicas=6'), (s) => s.show(['p0', 'p1', 'p2'], { from: 'drop', stagger: 0.25 }).show(['p3', 'p4', 'p5'], { from: 'drop', at: 1, stagger: 0.25 })],
      ['When it cannot be met', 'DoNotSchedule leaves a Pod Pending rather than break the rule. ScheduleAnyway treats it as a preference.', null, (s) => s.set('z2', { color: 'ink' }).hide(['p2', 'p5']).tag('z2', 'zone lost', 'bad').tag('z1', 'replacements wait or squeeze in', 'warn')],
    ],
    keep: [['maxSkew', 'Allowed unevenness.'], ['topologyKey', 'Node label that defines the groups.'], ['whenUnsatisfiable', 'DoNotSchedule or ScheduleAnyway.']],
    q: ['What does maxSkew: 1 mean?', ['One Pod per node at most', 'The counts in any two places differ by at most one', 'Only one replica may exist'], 1, 'Skew is the difference between the most and least loaded places.'],
  }),

  'priority-and-preemption': lesson({
    summary: 'A PriorityClass ranks Pods. When there is no room, a higher one can push out lower ones.',
    view: { az: 10, el: 32 },
    scene: (k) => {
      k.node('n1', 'full node', { at: [1.4, 0, 0], w: 9, d: 4 });
      [0, 1, 2].forEach((i) => k.pod(`l${i}`, 'batch', { at: [-1.4 + i * 2.8, 0, 0], w: 2.2, h: 1.5, d: 1.7, paint: 'slate', spin: 1 }));
      k.pod('h', 'payments', { at: [-6.4, 0, 0], w: 2.4, h: 1.7, d: 1.8, paint: 'red', lamp: 'yellow', hidden: true });
    },
    steps: [
      ['A PriorityClass', 'It is a name with a number. The larger the number, the more important the Pod.', file('prio.yaml', 'apiVersion: scheduling.k8s.io/v1\nkind: PriorityClass\nmetadata:\n  name: important\nvalue: 100000\nglobalDefault: false', 5), (s) => s.tag(['l0', 'l1', 'l2'], 'priority 0', 'plain')],
      ['Give it to a Pod', 'Name the class in priorityClassName.', file('pod.yaml', 'spec:\n  priorityClassName: important', 2), (s) => s.tag(['l0', 'l1', 'l2'], '').show('h', { from: 'drop' }).tag('h', 'priority 100000', 'info', { at: 0.7 })],
      ['No room', 'The node is full, so the important Pod cannot be placed.', sh('Warning  FailedScheduling  0/3 nodes are available: 3 Insufficient cpu.'), (s) => s.move('h', [-3.6, 0, 0], {}).tag('h', 'no room', 'warn')],
      ['Preemption', 'The scheduler removes a lower-priority Pod to make space. That Pod gets its usual grace period.', sh('Normal  Preempted  pod/batch-7xk  Preempted by pod payments on node kind-worker'), (s) => s.tag('l0', 'preempted', 'bad').hide('l0', { at: 0.8 }).move('h', [-1.4, 0, 0], { hop: 1, at: 1.4 }).set('h', { lamp: 'green', spin: 1 }, { at: 2.2 }).tag('h', '', 'plain', { at: 2.2 })],
      ['Already built in', 'system-node-critical and system-cluster-critical protect the cluster’s own Pods. Limit who may use high priorities.', sh('$ kubectl get priorityclasses\nNAME                      VALUE\nimportant                 100000\nsystem-cluster-critical   2000000000\nsystem-node-critical      2000001000'), (s) => s.tag('n1', 'guard the top levels', 'warn')],
    ],
    keep: [['PriorityClass', 'Name and value.'], ['Preemption', 'Lower ones are removed to fit a higher one.']],
    q: ['A high-priority Pod does not fit anywhere. What can the scheduler do?', ['Remove lower-priority Pods to make room', 'Add a new node itself', 'Shrink the Pod’s requests'], 0, 'That is preemption.'],
  }),

  eviction: lesson({
    summary: 'When a node runs low on memory or disk, the kubelet removes Pods to save it.',
    view: { az: 10, el: 32 },
    scene: (k) => {
      harbour(k, { tower: false });
      onDeck(k, 'a', 'within request', 'n1', 0, { spin: 1, paint: 'green' });
      onDeck(k, 'b', 'over request', 'n1', 1, { spin: 1, paint: 'orange' });
      k.bar('m', 'memory', { at: [-6.4, 0, -1], w: 0.8, h: 3.2, v: 0.55, paint: 'blue' });
      k.pod('b2', 'replacement', { at: [2.4, 0, -0.7], hidden: true, spin: 1, paint: 'orange' });
    },
    steps: [
      ['The kubelet watches', 'It keeps an eye on free memory, disk space and inodes, with thresholds for each.', sh('memory.available<100Mi\nnodefs.available<10%'), (s) => s.tag('m', 'fine', 'good')],
      ['Running out', 'Free memory drops under the threshold. The node reports MemoryPressure.', sh('$ kubectl describe node kind-worker\nMemoryPressure   True    KubeletHasInsufficientMemory'), (s) => s.tag('m', 'MemoryPressure', 'bad').set('m', { v: 0.97, color: 'red' })],
      ['A Pod is evicted', 'Pods using more than they requested go first, by priority and by how far over they are. The Pod’s phase becomes Failed.', sh('$ kubectl get pods\nNAME   READY   STATUS\nbusy   0/1     Evicted'), (s) => s.tag('b', 'Evicted', 'bad').hide('b', { at: 1 }).set('m', { v: 0.55, color: 'blue' }, { at: 1.3 })],
      ['Replaced elsewhere', 'If a controller owns it, a new Pod is created, usually on another node.', null, (s) => s.tag('m', '').show('b2', { from: 'drop' }).tag('b2', 'new Pod', 'good', { at: 0.8 })],
      ['No grace for promises', 'This eviction does not respect PodDisruptionBudgets, and with hard thresholds there is no grace period. Set honest requests to stay safe.', null, (s) => s.tag('a', 'safe: within its request', 'good')],
    ],
    keep: [['Node-pressure eviction', 'The kubelet removes Pods to free resources.'], ['Evicted', 'A Failed Pod, removed for space.']],
    q: ['Which Pod is most at risk when a node runs short of memory?', ['One using far more than it requested', 'One using less than it requested', 'One with a long name'], 0, 'Usage above requests, together with low priority, puts a Pod first in line.'],
  }),

  'drain-and-pdb': lesson({
    summary: 'Before working on a node, drain it. A PodDisruptionBudget stops a drain from taking too many copies at once.',
    view: { az: 10, el: 36 },
    scene: (k) => {
      harbour(k);
      [0, 1].forEach((i) => onDeck(k, `a${i}`, 'web', 'n1', i, { spin: 1 }));
      onDeck(k, 'a2', 'web', 'n2', 0, { spin: 1 });
      [1, 2].forEach((i) => onDeck(k, `b${i}`, 'web', 'n2', i, { spin: 1, hidden: true }));
      k.wall('c', 'cordoned', { at: [-1.8, 0, 1.9], w: 4.8, h: 0.6, d: 0.25, paint: 'orange', hidden: true });
      k.doc('pdb', 'budget', 'minAvailable: 2', { at: [1, 2.8, -3], w: 2.6, h: 0.9, size: 0.26 });
    },
    steps: [
      ['cordon', 'Marks a node so that no new Pods are placed on it. What runs there stays.', sh('$ kubectl cordon kind-worker\nnode/kind-worker cordoned\n$ kubectl get nodes\nkind-worker   Ready,SchedulingDisabled'), (s) => s.show('c', { from: 'rise' })],
      ['A budget', 'A PodDisruptionBudget says how many copies must stay up during planned work.', file('pdb.yaml', 'apiVersion: policy/v1\nkind: PodDisruptionBudget\nmetadata:\n  name: web\nspec:\n  minAvailable: 2\n  selector:\n    matchLabels: {app: web}', 6), (s) => s.set('pdb', { hl: 0 })],
      ['drain', 'Cordons the node and evicts its Pods politely, one allowed step at a time, while their controller starts replacements elsewhere.', sh('$ kubectl drain kind-worker --ignore-daemonsets\nevicting pod default/web-4kq2x\nevicting pod default/web-m9r7t\nerror when evicting pods: Cannot evict pod as it would violate the pod\'s disruption budget.'), (s) => s.hide('a0').show('b1', { from: 'drop', at: 0.8 }).tag('a1', 'waits for the budget', 'warn', { at: 0.6 }).hide('a1', { at: 2.2 }).show('b2', { from: 'drop', at: 2.8 })],
      ['Empty and safe', 'Now the node can be rebooted or upgraded.', sh('node/kind-worker drained'), (s) => s.tag('n1', 'drained', 'good')],
      ['uncordon', 'Let Pods be scheduled there again. Running Pods do not move back by themselves.', sh('$ kubectl uncordon kind-worker\nnode/kind-worker uncordoned'), (s) => s.tag('n1', '').hide('c')],
      ['What budgets do not cover', 'Crashes, node failures and deleting a Pod directly are not held back by a budget.', null, (s) => s.tag('pdb', 'planned evictions only', 'info')],
    ],
    keep: [['kubectl cordon / uncordon', 'Stop or allow new Pods.'], ['kubectl drain', 'Evict the Pods safely.'], ['PodDisruptionBudget', 'Minimum available during planned disruptions.']],
    q: ['What does a PodDisruptionBudget protect against?', ['Node hardware failure', 'Too many Pods being evicted at once by planned actions such as drain', 'Someone deleting the Deployment'], 1, 'It limits voluntary evictions.'],
  }),
};
