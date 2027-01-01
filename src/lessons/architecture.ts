// Inside the cluster: what each part of the control plane and of a node does.

import type { LessonDef } from '../engine/script';
import { harbour, lesson, onDeck, sh } from './kit';

export const lessons: Record<string, LessonDef> = {
  'control-plane': lesson({
    summary: 'The control plane is a handful of programs with one job each: store, decide and correct.',
    view: { az: 10, el: 30 },
    scene: (k) => {
      k.zone('cpz', 'control plane', { at: [-2.6, 0, -0.2], w: 9.4, d: 5, paint: 'sky' });
      k.block('api', 'kube-apiserver', { at: [-2.6, 0, 0], w: 2.6, h: 1.1, d: 1.4, paint: 'blue' });
      k.drum('etcd', 'etcd', { at: [-6, 0, -1] });
      k.agent('sch', 'scheduler', { at: [-5.4, 0, 1.6] });
      k.agent('ctl', 'controllers', { at: [0.4, 0, 1.6], paint: 'plum' });
      k.node('n1', 'node 1', { at: [6, 0, 0], w: 4.4, d: 3.6 });
      k.chip('kubelet', 'kubelet', { at: [5, 0, 0.6] });
    },
    steps: [
      ['One front door', 'kube-apiserver serves the Kubernetes API. Everything else, including kubectl and every node, talks to it over HTTPS.', sh('$ kubectl get pods -n kube-system\nkube-apiserver-kind-control-plane   1/1   Running'), (s) => s.tag('api', 'The only front door', 'info').send(['kubelet', 'api'])],
      ['One memory', 'etcd is a key-value store that holds all cluster data. Only the API server reads and writes it.', sh('$ kubectl get pods -n kube-system\netcd-kind-control-plane   1/1   Running'), (s) => s.tag('api', '').send(['api', 'etcd'], { color: 'green' }).tag('etcd', 'Every object lives here', 'info')],
      ['One matchmaker', 'kube-scheduler watches for Pods that have no node yet and picks a suitable node for each.', sh('$ kubectl get pods -n kube-system\nkube-scheduler-kind-control-plane   1/1   Running'), (s) => s.tag('etcd', '').send(['sch', 'api']).tag('sch', 'Which node?', 'info')],
      ['Many caretakers', 'kube-controller-manager runs the controllers: one notices failed nodes, one runs Jobs, one fills in the lists behind Services, and many more.', sh('$ kubectl get pods -n kube-system\nkube-controller-manager-kind-control-plane   1/1   Running'), (s) => s.tag('sch', '').send(['ctl', 'api']).tag('ctl', 'Keep things as wanted', 'info')],
      ['And on the cloud', 'On a cloud provider, a cloud-controller-manager may also run. It talks to the provider, for example to create a load balancer. A cluster on your own computer has none.', null, (s) => s.tag('ctl', '').set(['sch', 'ctl'], { glow: 0.3 })],
    ],
    keep: [['kube-apiserver', 'Serves the API.'], ['etcd', 'Stores all cluster data.'], ['kube-scheduler', 'Assigns Pods to nodes.'], ['kube-controller-manager', 'Runs the controllers.']],
    q: ['Which part stores the cluster’s data?', ['etcd', 'kube-scheduler', 'kubelet'], 0, 'etcd is the consistent key-value store behind the API server.'],
  }),

  'api-server': lesson({
    summary: 'Every change is a request to the API. kubectl is just one way to send them.',
    view: { az: 10, el: 28 },
    scene: (k) => {
      k.terminal('you', { at: [-5.6, 0, 1.4], w: 3, h: 1.9, text: 'kubectl' });
      k.browser('dash', { at: [-5.6, 0, -2], w: 2.6, h: 1.8, text: 'your program' });
      k.block('api', 'API server', { at: [0, 0, 0], w: 2.8, h: 1.6, d: 1.6, paint: 'blue' });
      k.drum('etcd', 'etcd', { at: [4.4, 0, -1] });
      k.agent('ctl', 'controller', { at: [4.4, 0, 1.6] });
      k.doc('res', 'answer (JSON)', '{ "kind": "PodList",\n  "apiVersion": "v1",\n  "items": [ … ] }', { at: [-2.2, 2.6, -1.6], w: 3, h: 1.4, size: 0.22, hidden: true });
    },
    steps: [
      ['An HTTP API', 'The API server answers web requests. Asking for Pods is a GET on a path; creating one is a POST.', sh('$ kubectl get --raw /api/v1/namespaces/default/pods'), (s) => s.send(['you', 'api'], { label: 'GET /api/v1/…' }).show('res', { at: 1 })],
      ['kubectl translates', 'Add -v=6 or higher and kubectl shows the request it sends. Every command becomes requests like these.', sh('$ kubectl get pods -v=6\nGET https://127.0.0.1:6443/api/v1/namespaces/default/pods?limit=500 200 OK'), (s) => s.hide('res').send(['you', 'api']).send(['api', 'you'], { at: 1, color: 'green' })],
      ['Anyone can be a client', 'Programs, dashboards and the cluster’s own parts use the same API, through client libraries or plain HTTPS.', null, (s) => s.send(['dash', 'api'], { color: 'orange' }).send(['ctl', 'api'], { at: 0.3, color: 'orange' })],
      ['Groups and versions', 'The API is split into groups, each with versions. Pods are in the core group, v1. Deployments are apps/v1. The apiVersion in a manifest says which.', sh('$ kubectl api-resources\nNAME          SHORTNAMES   APIVERSION   NAMESPACED   KIND\npods          po           v1           true         Pod\ndeployments   deploy       apps/v1      true         Deployment'), (s) => s.tag('api', 'v1 · apps/v1 · batch/v1', 'info')],
      ['Watching', 'A client can ask to be told about changes as they happen instead of asking again and again. Controllers work this way.', sh('$ kubectl get pods --watch'), (s) => s.tag('api', '').send(['api', 'etcd'], { color: 'green' }).stream(['api', 'ctl'], { color: 'yellow' })],
    ],
    keep: [['API server', 'The front end of the control plane.'], ['API group and version', 'Where a kind of object lives in the API, such as apps/v1.'], ['kubectl api-resources', 'Lists the kinds of object the cluster knows.']],
    q: ['What happens when you run kubectl get pods?', ['kubectl logs into each node and looks', 'kubectl sends a request to the API server', 'kubectl reads a file on your computer'], 1, 'kubectl is an API client. The API server answers from what is stored.'],
  }),

  etcd: lesson({
    summary: 'etcd is the cluster’s memory. Lose it without a backup and the cluster forgets everything you told it.',
    view: { az: 10, el: 32 },
    scene: (k) => {
      k.block('api', 'API server', { at: [-4, 0, 0], w: 2.4, h: 1.2, d: 1.4, paint: 'blue' });
      k.drum('e1', 'etcd 1', { at: [1, 0, 0], sub: 'leader' });
      k.drum('e2', 'etcd 2', { at: [4.2, 0, -2], hidden: true });
      k.drum('e3', 'etcd 3', { at: [4.2, 0, 2], hidden: true });
      k.file('snap', 'snapshot.db', { at: [1, 0, 3], w: 1.4, h: 1.6, hidden: true });
    },
    steps: [
      ['Keys and values', 'etcd stores data as keys with values. Each Kubernetes object is one entry under a key such as /registry/pods/default/web.', sh('/registry/deployments/default/web\n/registry/pods/default/web-7d6d-4kq2x\n/registry/services/specs/default/web'), (s) => s.send(['api', 'e1'], { label: 'save', color: 'green' }).tag('e1', 'All objects', 'info', { at: 1 })],
      ['Only the API server', 'Nothing else in a cluster should talk to etcd. Anyone who can read it can read every Secret, and anyone who can write to it controls the cluster.', null, (s) => s.tag('e1', 'Guard it well', 'warn')],
      ['Several copies', 'In production etcd runs as a group, always an odd number such as three or five. One is the leader, and a change counts once most members have it.', null, (s) => s.tag('e1', '').show(['e2', 'e3'], { from: 'drop', stagger: 0.2 }).send(['e1', 'e2'], { at: 0.9, color: 'green' }).send(['e1', 'e3'], { at: 0.9, color: 'green' })],
      ['One may fail', 'With three members, one can fail and two still form a majority. With two of three gone, the cluster cannot change anything, although running containers carry on.', null, (s) => s.set('e3', { color: 'ink', o: 0.45 }).tag('e3', 'Down', 'bad').tag('e1', '2 of 3: still fine', 'good', { at: 0.6 })],
      ['Back it up', 'A snapshot is a copy of the whole store in one file. Take them regularly and keep them somewhere else.', sh('$ etcdctl snapshot save snapshot.db\nSnapshot saved at snapshot.db'), (s) => s.tag(['e1', 'e3'], '').show('snap', { from: 'rise' }).send(['e1', 'snap'], { shape: 'box', color: 'yellow' })],
    ],
    keep: [['etcd', 'A consistent key-value store for all cluster data.'], ['Quorum', 'The majority of members that must agree. Use an odd number.'], ['Snapshot', 'A backup of etcd in one file.']],
    q: ['Why run three etcd members and not two?', ['Three can lose one and still have a majority', 'Two cannot store Pods', 'It makes kubectl faster'], 0, 'A majority of two is two, so a pair cannot lose anyone. A trio can lose one.'],
  }),

  scheduler: lesson({
    summary: 'The scheduler picks a node for each new Pod in two moves: filter out the nodes that cannot take it, then score the rest.',
    view: { az: 10, el: 36 },
    scene: (k) => {
      k.agent('sch', 'scheduler', { at: [-6.4, 0, 0.4] });
      k.node('n1', 'node 1', { at: [-2.2, 0, -0.4], w: 3.4, d: 3.4 });
      k.node('n2', 'node 2', { at: [2, 0, -0.4], w: 3.4, d: 3.4 });
      k.node('n3', 'node 3', { at: [6.2, 0, -0.4], w: 3.4, d: 3.4 });
      k.zone('q', 'waiting', { at: [-4.4, 0, 3.4], w: 3, d: 1.8 });
      k.pod('new', 'new Pod', { at: [-4.4, 0, 3.4], paint: 'orange', lamp: 'yellow' });
      k.block('f1', 'full', { at: [-2.2, 0, -0.4], w: 2.2, h: 1.1, d: 2, paint: 'slate' });
      k.pod('a', 'app', { at: [2, 0, -0.9], w: 1.2 });
      k.pod('b', 'app', { at: [2, 0, 0.5], w: 1.2 });
    },
    steps: [
      ['A Pod with no home', 'A new Pod has no node in its record. It is Pending, and the scheduler is watching for exactly that.', sh('$ kubectl get pods -o wide\nNAME   READY   STATUS    NODE\nnew    0/1     Pending   <none>', 3), (s) => s.tag('new', 'Pending', 'warn').send(['new', 'sch'])],
      ['Filter', 'First it removes every node that cannot run the Pod: not enough free CPU or memory, a rule that forbids it, a needed label missing. Node 1 has no room.', null, (s) => s.tag('new', '').tag('n1', 'No room', 'bad').set('n1', { o: 0.45 }).tag(['n2', 'n3'], 'Possible', 'info', { at: 0.4 })],
      ['Score', 'Then it gives each remaining node a score, for example favouring one that is less busy, and picks the highest.', null, (s) => s.tag('n2', 'score 40', 'plain').tag('n3', 'score 85', 'good', { at: 0.3 })],
      ['Bind', 'The scheduler tells the API server which node it chose. That is called binding. The kubelet on that node does the rest.', sh('$ kubectl get events\nNormal  Scheduled  pod/new  Successfully assigned default/new to node-3'), (s) => s.tag(['n2', 'n1'], '').move('new', [6.2, 0, -0.4], { hop: 2 }).set('new', { lamp: 'green', color: 'blue' }, { at: 1 }).tag('n3', 'Chosen', 'good', { at: 1 })],
      ['No node fits', 'If none passes the filter, the Pod stays Pending until something changes. describe tells you why.', sh('$ kubectl describe pod new\nWarning  FailedScheduling  default-scheduler  0/3 nodes are available: 3 Insufficient cpu.', 1), (s) => s.tag('n3', '').move('new', [-4.4, 0, 3.4], { hop: 2 }).set('new', { lamp: 'yellow', color: 'orange' }).tag('new', 'Stays Pending', 'warn', { at: 0.8 })],
    ],
    keep: [['Filtering', 'Removes nodes that cannot run the Pod.'], ['Scoring', 'Ranks the nodes that are left.'], ['Binding', 'Records the chosen node.'], ['Pending', 'Accepted, not yet running.']],
    q: ['A Pod stays Pending and describe says “Insufficient cpu”. What does it mean?', ['No node has enough unreserved CPU for what the Pod asks', 'The image is broken', 'The Service is missing'], 0, 'The filter removed every node, so the scheduler has nowhere to put it.'],
  }),

  controllers: lesson({
    summary: 'Controllers watch objects and act through the API. One creates another’s work, like a relay.',
    view: { az: 8, el: 30 },
    scene: (k) => {
      k.block('api', 'API server', { at: [0, 0, -2.2], w: 2.6, h: 1.1, d: 1.2, paint: 'blue' });
      k.agent('c1', 'Deployment controller', { at: [-5, 0, 0.8] });
      k.agent('c2', 'ReplicaSet controller', { at: [0, 0, 0.8], paint: 'teal' });
      k.agent('c3', 'Node controller', { at: [5, 0, 0.8], paint: 'plum' });
      k.doc('dep', 'Deployment', 'replicas: 2', { at: [-5, 2.4, -0.6], w: 2.2, h: 0.9, size: 0.24, hidden: true });
      k.doc('rs', 'ReplicaSet', 'replicas: 2', { at: [0, 2.4, -0.6], w: 2.2, h: 0.9, size: 0.24, hidden: true });
      k.pod('p1', 'web', { at: [-1, 0, 3.4], hidden: true, lamp: 'yellow' });
      k.pod('p2', 'web', { at: [1, 0, 3.4], hidden: true, lamp: 'yellow' });
    },
    steps: [
      ['Each watches one kind', 'A controller follows at least one kind of object and works to make reality match its spec. Many of them run inside kube-controller-manager.', null, (s) => s.stream(['api', 'c1']).stream(['api', 'c2']).stream(['api', 'c3'])],
      ['You create a Deployment', 'The Deployment controller sees it and asks the API for a ReplicaSet. It does not create Pods itself.', sh('$ kubectl create deployment web --image=nginx --replicas=2'), (s) => s.show('dep', { from: 'pop' }).send(['dep', 'c1'], { at: 0.4 }).send(['c1', 'api'], { at: 1.2, label: 'make a ReplicaSet' })],
      ['Then the next one', 'The ReplicaSet controller sees the new ReplicaSet, which wants two Pods and has none, so it asks the API for two Pods.', sh('$ kubectl get replicasets\nNAME             DESIRED   CURRENT   READY\nweb-7d6dcd8b9b   2         2         0'), (s) => s.show('rs', { from: 'pop' }).send(['rs', 'c2'], { at: 0.4 }).show(['p1', 'p2'], { from: 'drop', at: 1.3, stagger: 0.2 })],
      ['Nobody gives orders', 'The controllers never call each other. Each only reads and writes objects, and the chain follows by itself. That keeps every part simple and replaceable.', null, (s) => s.set(['p1', 'p2'], { lamp: 'green', spin: 1 }).tag('c2', '2 of 2', 'good')],
      ['Some watch machines', 'The node controller notices when a node stops reporting, marks it not ready and, after a while, has its Pods removed so that replacements can start elsewhere.', sh('$ kubectl get nodes\nkind-worker   NotReady   <none>'), (s) => s.tag('c2', '').tag('c3', 'Node silent', 'warn').pulse('c3')],
    ],
    keep: [['Controller', 'A loop that watches objects and closes the gap.'], ['Control via the API', 'Controllers act by creating, changing and deleting objects.']],
    q: ['Who creates the Pods of a Deployment?', ['The Deployment controller, directly', 'The ReplicaSet controller, for the ReplicaSet the Deployment made', 'The scheduler'], 1, 'A Deployment manages ReplicaSets, and each ReplicaSet manages Pods. The scheduler only places them.'],
  }),

  kubelet: lesson({
    summary: 'The kubelet is the agent on every node. It makes the containers in its Pods exist and stay healthy.',
    view: { az: 10, el: 28 },
    scene: (k) => {
      k.block('api', 'API server', { at: [-5.6, 0, 0], w: 2.2, h: 1.2, d: 1.3, paint: 'blue' });
      k.node('n1', 'node 1', { at: [2, 0, 0], w: 9, d: 4 });
      k.agent('kl', 'kubelet', { at: [-1.2, 0, 0.6] });
      k.block('cri', 'container runtime', { at: [1.6, 0, 0.6], w: 2.6, h: 0.8, d: 1.4, paint: 'teal' });
      k.pod('p', 'web', { at: [4.8, 0, 0.4], hidden: true, lamp: 'yellow' });
    },
    steps: [
      ['Watching its own node', 'Each node runs a kubelet. It watches the API server for Pods bound to its node.', null, (s) => s.stream(['api', 'kl']).tag('kl', 'Any Pods for me?', 'info')],
      ['Making them real', 'For each Pod it asks the container runtime to fetch the images and start the containers.', null, (s) => s.tag('kl', '').send(['kl', 'cri'], { label: 'run nginx' }).show('p', { from: 'drop', at: 1 }).set('p', { lamp: 'green', spin: 1 }, { at: 1.8 })],
      ['Keeping them alive', 'If a container exits, the kubelet restarts it on the same node, waiting longer after each failure in a row.', sh('$ kubectl get pods\nNAME   READY   STATUS             RESTARTS\nweb    0/1     CrashLoopBackOff   4', 2), (s) => s.set('p', { lamp: 'bad', spin: 0 }).tag('p', 'Exited', 'bad').send(['kl', 'p'], { at: 0.8, label: 'restart' }).set('p', { lamp: 'green', spin: 1 }, { at: 1.8 }).tag('p', 'Restarts: 1', 'warn', { at: 1.8 })],
      ['Reporting back', 'The kubelet sends the status of its Pods and of the node to the API server. That is where kubectl’s STATUS column comes from.', null, (s) => s.tag('p', '').send(['kl', 'api'], { label: 'status', color: 'green' })],
      ['Only Kubernetes containers', 'The kubelet manages the containers that Kubernetes asked for. One you start by hand on the node is not its business.', null, (s) => s.tag('p', 'Managed by the kubelet', 'good')],
    ],
    keep: [['kubelet', 'The node agent that runs Pods and reports their state.'], ['CrashLoopBackOff', 'A container keeps failing and the kubelet is waiting before it tries again.']],
    q: ['A container in a Pod crashes. Who restarts it?', ['The scheduler, on another node', 'The kubelet on the same node', 'kubectl, the next time you run it'], 1, 'Restarting containers is the kubelet’s job. Replacing whole Pods is a controller’s job.'],
  }),

  'container-runtime': lesson({
    summary: 'Kubernetes does not run containers itself. A runtime on each node does, through a standard interface called CRI.',
    view: { az: 10, el: 26 },
    scene: (k) => {
      k.node('n1', 'node 1', { at: [0, 0, 0], w: 13, d: 4 });
      k.agent('kl', 'kubelet', { at: [-4.4, 0, 0.4] });
      k.block('cri', 'CRI', { at: [-2, 0, 0.4], w: 0.8, h: 1.6, d: 2.2, paint: 'yellow' });
      k.block('rt', 'containerd', { at: [0.8, 0, 0.4], w: 2.6, h: 1, d: 1.6, paint: 'teal' });
      k.block('rt2', 'CRI-O', { at: [0.8, 0, -1.6], w: 2.6, h: 1, d: 1.2, paint: 'plum', hidden: true });
      k.pod('p', 'containers', { at: [4.4, 0, 0.4], hidden: true, boxes: 2 });
    },
    steps: [
      ['A runtime on every node', 'A container runtime is the program that actually starts and stops containers. Each node needs one.', sh('$ kubectl get nodes -o wide\nNAME          CONTAINER-RUNTIME\nkind-worker   containerd://2.2.0'), (s) => s.tag('rt', 'Does the running', 'info')],
      ['A standard plug', 'The kubelet talks to the runtime through the Container Runtime Interface, CRI. Any runtime that speaks it will do.', null, (s) => s.tag('rt', '').send(['kl', 'cri'], { label: 'start' }).send(['cri', 'rt'], { at: 0.8 }).show('p', { from: 'drop', at: 1.6 })],
      ['The common choices', 'containerd and CRI-O are the usual ones. Docker Engine can be used too, through an adapter.', null, (s) => s.show('rt2', { from: 'rise' }).tag('rt2', 'Another choice', 'plain')],
      ['What about Docker?', 'Kubernetes removed its built-in Docker support, called dockershim, in version 1.24. Images you build with Docker still run, because they follow the same image standard.', sh('$ docker build -t my-app:1.0 .\n# the image runs on containerd or CRI-O too'), (s) => s.tag('rt2', '').set('p', { spin: 1 }).tag('p', 'Your Docker image', 'good')],
    ],
    keep: [['Container runtime', 'Runs the containers on a node.'], ['CRI', 'The interface between the kubelet and the runtime.']],
    q: ['Do images built with Docker run on a Kubernetes cluster that uses containerd?', ['No, only Docker can run them', 'Yes, they follow the same image standard', 'Only after rewriting the Dockerfile'], 1, 'The image format is a shared standard, so the runtime does not matter to the image.'],
  }),

  'kube-proxy-and-dns': lesson({
    summary: 'Two helpers make Service names work: DNS turns a name into an address, and kube-proxy sends that address on to a Pod.',
    view: { az: 10, el: 34 },
    scene: (k) => {
      harbour(k, { tower: false });
      k.pod('client', 'shop', { in: 'n1', at: [-1.4, 0, 0], paint: 'orange' });
      onDeck(k, 'w1', 'web', 'n2', 1);
      onDeck(k, 'w2', 'web', 'n2', 2);
      k.block('dns', 'CoreDNS', { at: [-4.6, 0, -2.6], w: 2, h: 0.9, d: 1.2, paint: 'teal' });
      k.chip('px1', 'kube-proxy', { at: [0.2, 0, 1.2] });
      k.chip('px2', 'kube-proxy', { at: [6, 0, 1.6] });
      k.beacon('svc', 'web', { at: [1, 0, -3.2], sub: '10.96.40.7' });
    },
    steps: [
      ['A name for every Service', 'The cluster runs a DNS server, usually CoreDNS. It gives each Service a name such as web.default.svc.cluster.local.', sh('$ kubectl get service -n kube-system\nNAME       TYPE        CLUSTER-IP\nkube-dns   ClusterIP   10.96.0.10'), (s) => s.tag('dns', 'The cluster’s phone book', 'info')],
      ['Ask for the name', 'A Pod looks up “web” and gets the Service’s cluster IP, an address that belongs to no machine.', sh('$ nslookup web\nServer:    10.96.0.10\nName:      web.default.svc.cluster.local\nAddress:   10.96.40.7'), (s) => s.tag('dns', '').send(['client', 'dns'], { label: 'web?' }).send(['dns', 'client'], { at: 1, label: '10.96.40.7', color: 'green' })],
      ['kube-proxy rewrites it', 'kube-proxy runs on each node and programs the node’s network rules, so traffic for that address is sent to one of the Service’s Pods.', null, (s) => s.tag(['px1', 'px2'], 'rules', 'info').send(['client', 'px1']).send(['px1', 'w1'], { at: 0.9, color: 'green' }).send(['client', 'px1'], { at: 1.4 }).send(['px1', 'w2'], { at: 2.3, color: 'green' })],
      ['Always up to date', 'When Pods come and go, every kube-proxy hears about it from the API server and updates its rules. Some network add-ons do this job themselves and replace kube-proxy.', null, (s) => s.tag(['px1', 'px2'], '').hide('w1').send(['svc', 'px1'], { color: 'yellow' }).send(['client', 'px1'], { at: 1 }).send(['px1', 'w2'], { at: 1.9, color: 'green' })],
    ],
    keep: [['CoreDNS', 'The cluster’s DNS server.'], ['kube-proxy', 'Sets up the rules that carry Service traffic to Pods.'], ['Cluster IP', 'The fixed virtual address of a Service.']],
    q: ['What does kube-proxy do?', ['Builds images', 'Sends traffic for a Service address on to one of its Pods', 'Stores the DNS names'], 1, 'DNS answers with the Service address, and kube-proxy’s rules carry the traffic to a Pod.'],
  }),

  'life-of-a-request': lesson({
    summary: 'From kubectl apply to a running container: every check and every hand-over, in order.',
    view: { az: 6, el: 30 },
    scene: (k) => {
      k.terminal('you', { at: [-8, 0, 1], w: 2.4, h: 1.6, text: 'apply' });
      k.wall('authn', 'who are you?', { at: [-5, 0, 0], w: 0.4, h: 2.2, d: 2.4 });
      k.wall('authz', 'may you?', { at: [-3, 0, 0], w: 0.4, h: 2.2, d: 2.4, paint: 'sand' });
      k.wall('adm', 'is it allowed?', { at: [-1, 0, 0], w: 0.4, h: 2.2, d: 2.4, paint: 'plum' });
      k.drum('etcd', 'etcd', { at: [1.4, 0, 0] });
      k.agent('ctl', 'controllers', { at: [3.8, 0, -2.4] });
      k.agent('sch', 'scheduler', { at: [3.8, 0, 2.4], paint: 'teal' });
      k.node('n1', 'node 1', { at: [7.2, 0, 0], w: 3.4, d: 3.4 });
      k.pod('p', 'web', { at: [7.2, 0, 0], hidden: true });
    },
    steps: [
      ['Who are you?', 'The request arrives over TLS and is authenticated: a client certificate or a token says who is asking. No proof means 401.', sh('$ kubectl apply -f web.yaml'), (s) => s.send(['you', 'authn'], { shape: 'sheet', color: 'white' }).tag('authn', 'Authentication', 'info')],
      ['May you?', 'Next comes authorization, usually RBAC: may this user create this kind of object in this namespace? If not, 403 Forbidden.', sh('Error from server (Forbidden): deployments.apps is forbidden: User "sam" cannot create resource "deployments"'), (s) => s.tag('authn', '').send(['authn', 'authz'], { shape: 'sheet', color: 'white' }).tag('authz', 'Authorization', 'info')],
      ['Is it acceptable?', 'Admission controllers can fill in defaults or refuse the object, for example one that breaks a security rule. The object is also checked against its schema.', null, (s) => s.tag('authz', '').send(['authz', 'adm'], { shape: 'sheet', color: 'white' }).tag('adm', 'Admission', 'info')],
      ['Saved', 'Only now is it stored in etcd, and kubectl gets its answer. Nothing is running yet.', sh('deployment.apps/web created'), (s) => s.tag('adm', '').send(['adm', 'etcd'], { shape: 'sheet', color: 'white' }).tag('etcd', 'Stored', 'good', { at: 1 })],
      ['Controllers and scheduler', 'Controllers create the ReplicaSet and the Pods. The scheduler gives each Pod a node.', null, (s) => s.tag('etcd', '').send(['etcd', 'ctl']).send(['ctl', 'etcd'], { at: 0.9, color: 'green' }).send(['etcd', 'sch'], { at: 1.8 }).send(['sch', 'etcd'], { at: 2.7, color: 'green' })],
      ['The node runs it', 'The kubelet on that node sees its new Pod, has the runtime fetch the image and starts the container. Only now is your app running.', sh('$ kubectl get pods\nNAME             READY   STATUS\nweb-7d6d-4kq2x   1/1     Running'), (s) => s.send(['etcd', 'n1']).show('p', { from: 'drop', at: 1 }).set('p', { spin: 1 }, { at: 1.8 })],
    ],
    keep: [['Authentication', 'Who is asking.'], ['Authorization', 'Whether they may.'], ['Admission', 'Whether the object is acceptable, and what to fill in.']],
    q: ['In which order does the API server check a request?', ['Admission, authorization, authentication', 'Authentication, authorization, admission', 'Authorization, authentication, admission'], 1, 'First who you are, then what you may do, then whether this object is acceptable.'],
  }),
};
