// Running a cluster: building, upgrading, backing up, watching and fixing it.

import type { LessonDef } from '../engine/script';
import { harbour, lesson, onDeck, sh } from './kit';

export const lessons: Record<string, LessonDef> = {
  kubeadm: lesson({
    summary: 'kubeadm turns prepared machines into a cluster with two commands: init and join.',
    view: { az: 10, el: 34 },
    scene: (k) => {
      k.server('m1', 'machine 1', { at: [-5, 0, 0] });
      k.server('m2', 'machine 2', { at: [1, 0, 0] });
      k.server('m3', 'machine 3', { at: [5, 0, 0] });
      k.tower('cp', { at: [-5, 0, -2.6], hidden: true });
      k.wire('w2', ['m2', 'top'], ['cp', 'top'], { paint: 'yellow', arc: 1, r: 0.035, hidden: true });
      k.wire('w3', ['m3', 'top'], ['cp', 'top'], { paint: 'yellow', arc: 1.4, r: 0.035, hidden: true });
    },
    steps: [
      ['Prepare the machines', 'Each needs a container runtime, kubelet and kubeadm installed, and network access to the others.', null, (s) => s.tag(['m1', 'm2', 'm3'], 'runtime + kubelet + kubeadm', 'info')],
      ['init', 'On the first machine, kubeadm init creates certificates, starts the control plane as static Pods and prints a join command.', sh('$ sudo kubeadm init --pod-network-cidr=10.244.0.0/16\nYour Kubernetes control-plane has initialized successfully!\n…\nkubeadm join 10.0.0.10:6443 --token <token> --discovery-token-ca-cert-hash sha256:<hash>'), (s) => s.tag(['m1', 'm2', 'm3'], '').show('cp', { from: 'rise' }).tag('m1', 'control plane', 'good', { at: 0.8 })],
      ['Add a network', 'Install a network add-on. Until then the nodes stay NotReady.', sh('$ kubectl apply -f <your network add-on>.yaml\n$ kubectl get nodes\nmachine-1   Ready   control-plane'), (s) => s.tag('cp', 'network add-on installed', 'info')],
      ['join', 'Run the join command on every other machine. The token expires after a day; a new one can be created.', sh('$ sudo kubeadm join 10.0.0.10:6443 --token <token> …\n$ sudo kubeadm token create --print-join-command'), (s) => s.tag('cp', '').show('w2').tag('m2', 'worker', 'good').show('w3', { at: 0.6 }).tag('m3', 'worker', 'good', { at: 0.6 })],
      ['Or let someone else', 'Cloud providers offer managed Kubernetes, where they run the control plane. Much of this lesson is then their work.', null, (s) => s.tag(['m2', 'm3'], '').tag('cp', 'managed service: theirs', 'plain')],
    ],
    keep: [['kubeadm init', 'Create the control plane.'], ['kubeadm join', 'Add a node.'], ['kubeadm reset', 'Undo it on a machine.']],
    q: ['What does kubeadm not do for you?', ['Start the control plane', 'Create the machines', 'Create certificates'], 1, 'It bootstraps Kubernetes on machines that already exist.'],
  }),

  upgrades: lesson({
    summary: 'Upgrade one minor version at a time: control plane first, then the nodes, draining each one.',
    view: { az: 10, el: 36 },
    scene: (k) => {
      harbour(k);
      [0, 1].forEach((i) => onDeck(k, `a${i}`, 'web', 'n1', i, { spin: 1 }));
      onDeck(k, 'b0', 'web', 'n2', 0, { spin: 1 });
      [1, 2].forEach((i) => onDeck(k, `b${i}`, 'web', 'n2', i, { spin: 1, hidden: true }));
    },
    steps: [
      ['Versions', 'A version reads major.minor.patch, such as 1.38.0. Only the latest three minor versions get fixes, for about a year each.', sh('$ kubectl get nodes\nNAME         VERSION\ncontrol      v1.37.4\nworker-1     v1.37.4'), (s) => s.tag(['cp', 'n1', 'n2'], 'v1.37', 'plain')],
      ['Read and back up', 'Read the release notes, look for removed API versions and back up etcd before you touch anything.', null, (s) => s.tag(['cp', 'n1', 'n2'], '').tag('cp', 'backup first', 'warn')],
      ['Control plane first', 'No component may be newer than the API server, so the control plane goes first.', sh('$ sudo kubeadm upgrade plan\n$ sudo kubeadm upgrade apply v1.38.0\n[upgrade] SUCCESS!'), (s) => s.tag('cp', 'v1.38', 'good').pulse('cp')],
      ['Then each node', 'Drain it, upgrade kubeadm and the kubelet, restart the kubelet, then uncordon. A kubelet may lag up to three minor versions behind.', sh('$ kubectl drain worker-1 --ignore-daemonsets\n$ sudo kubeadm upgrade node\n$ sudo systemctl restart kubelet\n$ kubectl uncordon worker-1'), (s) => s.hide(['a0', 'a1']).show(['b1', 'b2'], { from: 'drop', at: 0.8, stagger: 0.2 }).tag('n1', 'upgrading', 'warn').tag('n1', 'v1.38', 'good', { at: 1.8 })],
      ['Never skip', 'Going from 1.36 to 1.38 means passing through 1.37. Skipping minor versions is not supported.', null, (s) => s.tag('cp', '1.36 → 1.37 → 1.38', 'info')],
    ],
    keep: [['Order', 'Control plane, then nodes.'], ['One minor at a time', 'Never skip.'], ['Drain first', 'For a minor kubelet upgrade.']],
    q: ['Which is upgraded first?', ['The worker nodes', 'The API server and control plane', 'kubectl on every laptop'], 1, 'Nodes must never run ahead of the API server.'],
  }),

  'etcd-backup': lesson({
    summary: 'A snapshot of etcd holds every object. Taking it is easy; practising the restore is what makes it a backup.',
    view: { az: 10, el: 32 },
    scene: (k) => {
      k.block('api', 'API server', { at: [-4.6, 0, 0], w: 2.4, h: 1.2, d: 1.4, paint: 'blue' });
      k.drum('etcd', 'etcd', { at: [-1, 0, 0] });
      k.file('snap', 'snapshot.db', { at: [3, 0, 0], w: 1.4, h: 1.7, hidden: true });
      k.folder('safe', 'another place', { at: [7, 0, 0], s: 1.4, paint: 'green' });
      k.icon('x', 'cross', { at: [-1, 2.8, 0], s: 1.2, paint: 'red', hidden: true });
    },
    steps: [
      ['Save', 'etcdctl asks a running etcd for a snapshot. It needs the certificates to connect.', sh('$ ETCDCTL_API=3 etcdctl --endpoints=https://127.0.0.1:2379 \\\n    --cacert=ca.crt --cert=server.crt --key=server.key \\\n    snapshot save snapshot.db'), (s) => s.show('snap', { from: 'rise' }).send(['etcd', 'snap'], { shape: 'box', color: 'yellow' })],
      ['Check and move it', 'Verify the file and copy it off the machine. It contains your Secrets, so protect it like them.', sh('$ etcdutl --write-out=table snapshot status snapshot.db\n+----------+----------+------------+\n|   HASH   | REVISION | TOTAL KEYS |'), (s) => s.send(['snap', 'safe'], { shape: 'sheet', color: 'white' }).tag('safe', 'guard it: it holds Secrets', 'warn', { at: 0.9 })],
      ['Disaster', 'The etcd data is lost. Running containers carry on, but the cluster knows nothing and can change nothing.', null, (s) => s.tag('safe', '').show('x', { from: 'drop' }).set('etcd', { o: 0.35 }).tag('api', 'no data', 'bad')],
      ['Restore', 'Restore the snapshot into a fresh data folder, point etcd at it and restart the control plane.', sh('$ etcdutl snapshot restore snapshot.db --data-dir /var/lib/etcd-restored'), (s) => s.hide('x').send(['safe', 'etcd'], { shape: 'box', color: 'green' }).set('etcd', { o: 1 }, { at: 1 }).tag('api', 'back', 'good', { at: 1.2 })],
      ['What it misses', 'The snapshot has the objects, not the data on your volumes, and not anything changed since it was taken. Back those up separately.', null, (s) => s.tag('api', '').tag('etcd', 'objects only, not volume data', 'info')],
    ],
    keep: [['etcdctl snapshot save', 'Take a backup.'], ['etcdutl snapshot restore', 'Restore it.'], ['Rehearse', 'An untested backup may not work.']],
    q: ['What is not inside an etcd snapshot?', ['Deployments', 'Secrets', 'The files stored on your PersistentVolumes'], 2, 'etcd holds API objects. Volume contents live in the storage system.'],
  }),

  'high-availability': lesson({
    summary: 'Run several copies of the control plane behind one address, so that losing a machine stops nothing.',
    view: { az: 10, el: 34 },
    scene: (k) => {
      [0, 1, 2].forEach((i) => {
        k.tower(`cp${i}`, { at: [(i - 1) * 4.2, 0, -2.2], hidden: i > 0 });
        k.drum(`e${i}`, 'etcd', { at: [(i - 1) * 4.2 + 1.5, 0, -0.6], hidden: i > 0 });
      });
      k.block('lb', 'load balancer', { at: [0, 0, 2.4], w: 2.8, h: 0.9, d: 1.3, paint: 'plum', hidden: true });
      k.node('n1', 'worker 1', { at: [-5.6, 0, 3], w: 3.4, d: 2.6 });
      k.node('n2', 'worker 2', { at: [5.6, 0, 3], w: 3.4, d: 2.6 });
    },
    steps: [
      ['One of everything', 'With a single control-plane machine, losing it means nothing can be changed or healed, even though running Pods go on.', null, (s) => s.tag('cp0', 'single point of failure', 'warn')],
      ['Three of them', 'Add two more control-plane nodes, best in different zones. With stacked etcd each also runs an etcd member.', null, (s) => s.tag('cp0', '').show(['cp1', 'e1'], { from: 'rise' }).show(['cp2', 'e2'], { from: 'rise', at: 0.5 })],
      ['One address in front', 'Nodes and kubectl talk to a load balancer, which passes requests to a healthy API server.', sh('$ sudo kubeadm init --control-plane-endpoint "k8s.example.com:6443" --upload-certs'), (s) => s.show('lb', { from: 'drop' }).send(['n1', 'lb'], { at: 0.8 }).send(['n2', 'lb'], { at: 1 }).send(['lb', 'cp0'], { at: 1.7 }).send(['lb', 'cp2'], { at: 1.9 })],
      ['One is lost', 'The others carry on. All API servers answer, while the scheduler and controller manager elect one active copy.', null, (s) => s.hide(['cp0', 'e0']).send(['n1', 'lb'], { at: 0.6 }).send(['lb', 'cp1'], { at: 1.5, color: 'green' }).tag('cp1', 'leader', 'good', { at: 1.5 })],
      ['The application too', 'A sturdy control plane is half. Run several replicas, spread them over nodes and zones, and set PodDisruptionBudgets.', null, (s) => s.tag('cp1', '').tag(['n1', 'n2'], 'replicas on both', 'info')],
    ],
    keep: [['Stacked etcd', 'etcd on the control-plane nodes.'], ['External etcd', 'etcd on its own machines.'], ['Leader election', 'One active scheduler and controller manager.']],
    q: ['Why three control-plane nodes rather than two?', ['etcd needs a majority, and three can lose one', 'kubectl requires it', 'Two cannot have a load balancer'], 0, 'Quorum: with three members one may fail.'],
  }),

  logging: lesson({
    summary: 'Programs write to standard output, the node keeps the files, and a collector sends them somewhere lasting.',
    view: { az: 10, el: 32 },
    scene: (k) => {
      k.node('n1', 'node 1', { at: [-1.6, 0, 0], w: 9, d: 4.4 });
      k.pod('p', 'app', { at: [-4, 0, -0.4], w: 2.2, h: 1.5, d: 1.7, spin: 1 });
      k.file('log', '0.log', { at: [-1, 0, -0.4], w: 1.3, h: 1.6 });
      k.pod('ag', 'collector', { at: [1.6, 0, 0.8], w: 2, h: 1.4, d: 1.5, paint: 'plum', hidden: true, spin: 1 });
      k.server('store', 'log store', { at: [7, 0, 0] });
    },
    steps: [
      ['Write to standard output', 'The simplest and most portable habit: the program just prints. No log files of its own to manage.', sh('$ kubectl logs counter\n0: Fri Jan  1 11:42:23 UTC 2027\n1: Fri Jan  1 11:42:24 UTC 2027'), (s) => s.send(['p', 'log'], { shape: 'sheet', color: 'white' })],
      ['Kept on the node', 'The runtime writes that output to a file on the node, and the kubelet rotates it. kubectl logs reads it.', sh('$ kubectl logs counter --tail=20 -f\n$ kubectl logs counter --previous'), (s) => s.stream(['p', 'log'], { color: 'white' }).tag('log', 'rotated', 'info')],
      ['Gone with the Pod', 'Delete or evict the Pod, or lose the node, and those logs go too.', null, (s) => s.tag('log', 'lost with the Pod', 'warn').hide(['p', 'log'], { at: 0.9 })],
      ['Ship them out', 'Cluster-level logging is not built in. The usual way is a collector on every node, run as a DaemonSet.', null, (s) => s.show(['p', 'log'], { from: 'drop' }).tag('log', '').show('ag', { from: 'drop', at: 0.6 }).send(['log', 'ag'], { at: 1.4, shape: 'sheet', color: 'white' }).send(['ag', 'store'], { at: 2.4, color: 'green' })],
      ['Audit logs', 'The API server can also record every request: who did what and when.', null, (s) => s.tag('store', 'app logs and audit logs', 'info')],
    ],
    keep: [['stdout and stderr', 'Where to log.'], ['kubectl logs -f', 'Follow.'], ['Collector DaemonSet', 'For logs that last.']],
    q: ['A Pod was deleted and you need its old logs. What made that possible?', ['kubectl keeps them for you', 'A logging system that had collected them elsewhere', 'etcd'], 1, 'Logs on the node go with the Pod.'],
  }),

  monitoring: lesson({
    summary: 'metrics-server gives current CPU and memory. A full monitoring system keeps history and raises alerts.',
    view: { az: 10, el: 32 },
    scene: (k) => {
      k.node('n1', 'node 1', { at: [-3.4, 0, -1.8], w: 5.6, d: 3 });
      k.node('n2', 'node 2', { at: [-3.4, 0, 2], w: 5.6, d: 3 });
      k.pod('a', 'web', { at: [-4.4, 0, -1.8], w: 1.5, spin: 1 });
      k.pod('b', 'db', { at: [-2.4, 0, 2], w: 1.5, spin: 1, paint: 'teal' });
      k.block('ms', 'metrics-server', { at: [2.4, 0, -1.4], w: 2.8, h: 1, d: 1.4, paint: 'green', hidden: true });
      k.server('prom', 'monitoring', { at: [2.4, 0, 2.2] });
      k.gauge('g', 'CPU', { at: [6.6, 0, 0], w: 1.6, h: 2, v: 0, paint: 'green' });
    },
    steps: [
      ['Each kubelet measures', 'The kubelet knows how much CPU and memory its containers use.', null, (s) => s.tag(['a', 'b'], 'measured', 'info')],
      ['metrics-server', 'This add-on collects the latest figures and serves them through the Metrics API, which kubectl top and the autoscaler use.', sh('$ kubectl top pods\nNAME   CPU(cores)   MEMORY(bytes)\nweb    3m           9Mi\ndb     12m          64Mi'), (s) => s.tag(['a', 'b'], '').show('ms', { from: 'drop' }).send(['n1', 'ms'], { at: 0.7 }).send(['n2', 'ms'], { at: 0.9 }).set('g', { v: 0.3 }, { at: 1.6 })],
      ['Only the present', 'It keeps no history. For graphs and alerts, run a monitoring system such as Prometheus, which scrapes metrics and stores them.', null, (s) => s.stream(['a', 'prom'], { color: 'orange' }).stream(['b', 'prom'], { color: 'orange' }).tag('prom', 'history and alerts', 'info')],
      ['What to watch', 'Restarts, Pending Pods, nodes not Ready, usage against requests, error rates and response times.', sh('$ kubectl top nodes\n$ kubectl get events --sort-by=.lastTimestamp'), (s) => s.set('g', { v: 0.92, color: 'red' }).tag('g', 'alert', 'bad')],
      ['Events are short-lived', 'Events explain what just happened, but they are kept only for about an hour.', null, (s) => s.tag('g', '').tag('prom', 'keep what you need', 'warn')],
    ],
    keep: [['metrics-server', 'Current CPU and memory.'], ['kubectl top', 'Show them.'], ['Events', 'Recent happenings only.']],
    q: ['kubectl top says the Metrics API is not available. What is missing?', ['metrics-server', 'A LoadBalancer', 'A PersistentVolume'], 0, 'top reads what metrics-server serves.'],
  }),

  'self-healing': lesson({
    summary: 'Container restarts, replacement Pods, and traffic steered away from the broken: what Kubernetes repairs and what it cannot.',
    view: { az: 10, el: 36 },
    scene: (k) => {
      harbour(k);
      onDeck(k, 'a', 'web 1', 'n1', 0, { spin: 1 });
      onDeck(k, 'b', 'web 2', 'n1', 1, { spin: 1 });
      onDeck(k, 'c', 'web 3', 'n2', 0, { spin: 1 });
      onDeck(k, 'd', 'web 4', 'n1', 2, { spin: 1, hidden: true });
    },
    steps: [
      ['A container dies', 'The kubelet restarts it, following the restart policy.', sh('$ kubectl get pods\nweb-1   1/1   Running   1 (4s ago)'), (s) => s.set('a', { lamp: 'bad', spin: 0 }).tag('a', 'crashed', 'bad').set('a', { lamp: 'green', spin: 1 }, { at: 1.5 }).tag('a', 'restarted', 'good', { at: 1.5 })],
      ['A Pod disappears', 'Its controller makes another one to keep the count.', sh('$ kubectl delete pod web-2'), (s) => s.tag('a', '').hide('b').send(['cp', 'n1'], { at: 0.4 }).show('d', { from: 'drop', at: 1.2 })],
      ['A node dies', 'After it has been silent for a while, by default about five minutes, its Pods are removed and replaced on other nodes.', sh('$ kubectl get nodes\nkind-worker2   NotReady'), (s) => s.set('n2', { color: 'ink' }).set('c', { o: 0.35, lamp: 'steel' }).tag('n2', 'NotReady', 'bad')],
      ['Traffic avoids the sick', 'A Pod that fails its readiness check receives no Service traffic until it recovers.', null, (s) => s.set('d', { lamp: 'yellow' }).tag('d', 'not ready: no traffic', 'warn')],
      ['What it cannot fix', 'A bug stays a bug: restarting will not repair wrong code, bad settings or damaged data. Healing buys time, not correctness.', null, (s) => s.set('d', { lamp: 'bad' }).tag('d', 'same bug again', 'bad')],
    ],
    keep: [['kubelet', 'Restarts containers.'], ['Controllers', 'Replace Pods.'], ['Services', 'Route around unready Pods.']],
    q: ['An app crashes on start because of a wrong setting. What does self-healing achieve?', ['It fixes the setting', 'It keeps restarting it, but you must fix the setting', 'It rolls the cluster back'], 1, 'Restarting cannot repair the cause.'],
  }),

  troubleshooting: lesson({
    summary: 'Read the STATUS, then the events, then the logs. Each symptom points to a short list of causes.',
    view: { az: 10, el: 36 },
    scene: (k) => {
      ['Pending', 'ImagePullBackOff', 'CrashLoopBackOff', 'Running, no traffic'].forEach((t, i) => {
        k.zone(`z${i}`, t, { at: [-6.9 + i * 4.6, 0, 0], w: 4, d: 3.6, paint: ['sand', 'red', 'red', 'sky'][i] });
        k.pod(`p${i}`, '?', { at: [-6.9 + i * 4.6, 0, 0], w: 2, h: 1.4, d: 1.5, lamp: i === 3 ? 'green' : i === 0 ? 'yellow' : 'bad' });
      });
    },
    steps: [
      ['Pending', 'Not yet on a node, or waiting for something. describe shows why: not enough CPU or memory, a taint, a selector that matches nothing, or an unbound claim.', sh('$ kubectl describe pod x\nWarning  FailedScheduling  0/3 nodes are available: 3 Insufficient memory.'), (s) => s.tag('p0', 'look at events', 'info')],
      ['ImagePullBackOff', 'The image cannot be fetched: a typing mistake in the name or tag, or a private registry without credentials.', sh('Failed to pull image "ngnix": … repository does not exist'), (s) => s.tag('p0', '').tag('p1', 'check name and access', 'info')],
      ['CrashLoopBackOff', 'The container starts and exits again and again. Read its logs from the previous run and check its settings.', sh('$ kubectl logs x --previous\nError: missing environment variable DATABASE_URL'), (s) => s.tag('p1', '').tag('p2', 'read the logs', 'info')],
      ['Running, but no answer', 'Check readiness, the Service’s selector and endpoints, targetPort and network policies. Test from inside the cluster.', sh('$ kubectl get endpointslices\n$ kubectl run -it --rm look --image=busybox:1.28 -- wget -qO- http://web'), (s) => s.tag('p2', '').tag('p3', 'follow the path', 'info')],
      ['When it is the cluster', 'Many Pods failing together points lower: check the nodes, their conditions and the kube-system Pods.', sh('$ kubectl get nodes\n$ kubectl describe node worker-1\n$ kubectl get pods -n kube-system'), (s) => s.tag('p3', '').set(['p0', 'p1', 'p2', 'p3'], { lamp: 'bad' }).tag(['z0', 'z1', 'z2', 'z3'], 'check the nodes', 'warn')],
    ],
    keep: [['get', 'What state?'], ['describe', 'What happened?'], ['logs', 'What did it say?'], ['get endpointslices', 'Who is behind the Service?']],
    q: ['A Pod is in CrashLoopBackOff. What is the most useful next step?', ['kubectl logs with --previous', 'Delete the node', 'Create another Service'], 0, 'The crashed run’s output usually names the cause.'],
  }),

  'api-versions': lesson({
    summary: 'APIs mature from alpha to beta to stable, and old versions are removed. Check your manifests before upgrading.',
    view: { az: 10, el: 28 },
    scene: (k) => {
      ['v1alpha1', 'v1beta1', 'v1'].forEach((t, i) => k.block(`b${i}`, t, { at: [(i - 1) * 4, i * 0.6, 0], w: 3, h: 1.2 + i * 0.4, d: 2, paint: ['orange', 'yellow', 'green'][i] }));
      k.doc('m', 'old.yaml', 'apiVersion: …/v1beta1', { at: [-8, 0.6, 0.8], w: 3.2, h: 1, size: 0.24 });
    },
    steps: [
      ['Alpha', 'Experimental and off by default. It may change or vanish at any time.', null, (s) => s.tag('b0', 'try only', 'warn')],
      ['Beta', 'Further along and tested, but details can still change before it is stable.', null, (s) => s.tag('b0', '').tag('b1', 'almost there', 'info')],
      ['Stable', 'A version such as v1 is here to stay and safe to build on.', null, (s) => s.tag('b1', '').tag('b2', 'build on this', 'good')],
      ['Removal', 'Deprecated versions stop being served in a later release. A manifest that still uses one is then refused.', sh('$ kubectl apply -f old.yaml\nerror: resource mapping not found … no matches for kind "…" in version "…/v1beta1"', 1), (s) => s.tag('b2', '').send(['m', 'b1'], { blocked: true }).hide(['b0', 'b1'], { at: 1.2 }).tag('m', 'update me', 'bad', { at: 1.2 })],
      ['Before you upgrade', 'Read the deprecation guide for the target version, update apiVersion in your files, and watch for warnings kubectl prints.', sh('$ kubectl api-versions\napps/v1\nautoscaling/v2\nbatch/v1\nv1'), (s) => s.set('m', { text: 'apiVersion: …/v1' }).send(['m', 'b2'], { color: 'green' }).tag('m', 'updated', 'good')],
    ],
    keep: [['alpha, beta, stable', 'Levels of maturity.'], ['Deprecation guide', 'What is removed in which release.']],
    q: ['Why can a manifest that worked last year fail after an upgrade?', ['YAML changes every year', 'Its apiVersion is no longer served', 'Manifests expire'], 1, 'Old API versions are removed over time.'],
  }),
};
