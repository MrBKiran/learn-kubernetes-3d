// Start from zero: every word the rest of the course uses, explained before it is needed.

import type { LessonDef } from '../engine/script';
import { file, harbour, lesson, onDeck, sh, slot, TOWER } from './kit';

const WEB_POD = `apiVersion: v1
kind: Pod
metadata:
  name: web
spec:
  containers:
  - name: nginx
    image: nginx`;

export const lessons: Record<string, LessonDef> = {
  'what-is-a-container': lesson({
    summary: 'A container is a program packed with everything it needs, and kept apart from the other programs on the same machine.',
    view: { az: 14, el: 26 },
    scene: (k) => {
      k.node('pc', 'A computer', { at: [0, 0, 0], w: 9.6, d: 4 });
      k.file('code', 'app.js', { at: [-3.4, 0, 0.4], w: 1.4, h: 1.5, paint: 'yellow' });
      k.block('lib', 'libraries', { at: [-1.5, 0, 0.4], w: 1.7, h: 0.6, d: 1.4, paint: 'plum', hidden: true });
      k.block('run', 'Node.js', { at: [0.3, 0, 0.4], w: 1.7, h: 0.6, d: 1.4, paint: 'green', hidden: true });
      k.pod('box', 'one container', { at: [2.9, 0, 0.2], w: 2.2, h: 1.5, d: 1.7, paint: 'blue', hidden: true });
      k.pod('box2', 'same again', { at: [2.9, 0, -1.6], w: 2.2, h: 1.5, d: 1.7, paint: 'blue', hidden: true });
    },
    steps: [
      ['A program is a file', 'A program starts as a file with instructions. This one, app.js, answers people who open a web page. Lying on the disk, it does nothing yet.', file('app.js', "const http = require('http');\nhttp.createServer((req, res) => res.end('Hello')).listen(3000);"), (s) => s.tag('code', 'Just instructions', 'info')],
      ['It needs other things to run', 'Something has to read the file, here a program called Node.js. The code may also use libraries that other people wrote. If one of them is missing or has the wrong version, the program fails.', sh('$ node app.js\nbash: node: command not found', 2), (s) => s.tag('code', '').show('lib', { from: 'drop' }).show('run', { from: 'drop', at: 0.25 })],
      ['Pack it all together', 'A container holds the program together with everything it needs. It runs the same on your laptop and on a server, because it brings its own surroundings with it.', null, (s) => s.show('box', { from: 'drop' }).then().move(['code'], [2.9, 0.55, 0.2], { hop: 1.2 }).hide(['code', 'lib', 'run'], { at: 1.1 }).tag('box', 'Everything inside', 'good', { at: 1.4 })],
      ['Many on one machine', 'Each container is kept apart from the others, with its own files and its own network. So several can run side by side on one computer without getting in each other’s way.', sh('$ docker run -d nginx\n$ docker run -d nginx'), (s) => s.tag('box', '').show('box2', { from: 'drop' }).then().set(['box', 'box2'], { spin: 1, glow: 0.2 })],
    ],
    keep: [['Container', 'A program with everything it needs, kept apart from other programs.'], ['Repeatable', 'The same container behaves the same on every machine.']],
    q: ['What does a container bring with it?', ['Only the program’s own file', 'The program and everything it needs to run', 'A whole computer'], 1, 'A container holds the code, the runtime and the libraries together, so it runs the same everywhere.'],
  }),

  'what-is-an-image': lesson({
    summary: 'An image is the sealed package that containers are started from. It never changes after it is made.',
    view: { az: 16, el: 24 },
    scene: (k) => {
      k.node('pc', 'A computer', { at: [1.5, 0, 0], w: 8.4, d: 4 });
      k.folder('reg', 'registry', { at: [-5.2, 0, 0], s: 1.5, paint: 'sky' });
      k.block('img', 'image nginx:1.29', { at: [-5.2, 1.9, 0], w: 2.4, h: 0.6, d: 1.4, paint: 'green' });
      k.pod('c1', 'container 1', { at: [0.4, 0, 0], hidden: true, paint: 'green' });
      k.pod('c2', 'container 2', { at: [2.4, 0, 0], hidden: true, paint: 'green' });
      k.block('img2', 'image nginx:1.30', { at: [-5.2, 2.7, 0], w: 2.4, h: 0.6, d: 1.4, paint: 'orange', hidden: true });
    },
    steps: [
      ['A ready-to-run package', 'A container image is a package that holds the code, its runtime, its libraries and default settings. It is made once, before anything runs.', null, (s) => s.tag('img', 'The package', 'info')],
      ['It lives in a registry', 'Images are stored in a registry, a server that hands them out. If a name says no registry, Docker Hub is assumed. The part after the colon is the tag, usually a version.', file('the name of an image', 'nginx:1.29\n└───┘ └──┘\n name  tag'), (s) => s.tag('img', '').tag('reg', 'A registry', 'info')],
      ['Containers start from it', 'The computer downloads the image once and starts containers from it. One image can start many containers, and they all begin exactly alike.', sh('$ docker pull nginx:1.29\n$ docker run -d nginx:1.29\n$ docker run -d nginx:1.29'), (s) => s.tag('reg', '').send(['img', 'pc'], { label: 'download', color: 'green' }).show('c1', { from: 'drop', at: 1 }).show('c2', { from: 'drop', at: 1.3 }).set(['c1', 'c2'], { spin: 1 }, { at: 1.9 })],
      ['You never change one', 'An image never changes. For a new version you build a new image with a new tag, then replace the old containers with new ones.', null, (s) => s.show('img2', { from: 'pop' }).tag('img2', 'A new image for a new version', 'good')],
    ],
    keep: [['Image', 'A sealed package that containers start from.'], ['Registry', 'A server that stores images and hands them out.'], ['Tag', 'The version name after the colon. Without one, “latest” is assumed.']],
    q: ['You fixed a bug in your app. What happens to the image?', ['You edit the old image', 'You build a new image and start new containers from it', 'Nothing: containers update themselves'], 1, 'Images are immutable. A change means a new image, and new containers from it.'],
  }),

  'many-machines': lesson({
    summary: 'A few containers are easy to look after by hand. Hundreds, on many machines, are not.',
    view: { az: 8, el: 34 },
    scene: (k) => {
      harbour(k, { tower: false });
      ['web', 'web', 'api'].forEach((n, i) => onDeck(k, `a${i}`, n, 'n1', i, { paint: n === 'web' ? 'blue' : 'orange' }));
      ['api', 'db', 'web'].forEach((n, i) => onDeck(k, `b${i}`, n, 'n2', i, { paint: n === 'web' ? 'blue' : n === 'db' ? 'teal' : 'orange' }));
      k.terminal('you', { at: [-6.4, 0, 1.6], w: 2.8, h: 1.7, text: 'you, by hand' });
    },
    steps: [
      ['Start by hand', 'With one machine and a few containers, you can start them yourself, one command at a time, and check on them now and then.', sh('$ ssh node1\n$ docker run -d web\n$ docker run -d api'), (s) => s.send(['you', 'n1'], { label: 'start' })],
      ['Something breaks at night', 'A container crashes. Nobody notices until a customer complains, and then you have to find the machine and start it again.', sh('$ docker ps\nCONTAINER ID   STATUS\n9f2a           Exited (1) 3 hours ago', 3), (s) => s.set('a1', { lamp: 'bad', o: 0.6, spin: 0 }).tag('a1', 'Crashed', 'bad')],
      ['A whole machine stops', 'Now a machine loses power. Everything on it is gone until somebody starts it again somewhere else, and remembers what was running there.', null, (s) => s.set('n2', { color: 'ink' }).set(['b0', 'b1', 'b2'], { lamp: 'steel', o: 0.4 }).tag('n2', 'Powered off', 'bad')],
      ['More of everything', 'Add new versions to roll out, traffic that doubles at lunchtime and fifty machines. Doing all of this by hand is the problem Kubernetes was made to solve.', null, (s) => s.tag('you', 'Too much for one person', 'warn')],
    ],
    q: ['What goes wrong with running containers by hand?', ['Containers cannot run on two machines', 'Nobody is there to restart, move and scale them when things change', 'Images cannot be downloaded twice'], 1, 'Failures and changes keep happening. Somebody, or something, has to keep watching.'],
  }),

  'what-is-kubernetes': lesson({
    summary: 'Kubernetes is a system that runs your containers on a group of machines and keeps them the way you asked.',
    view: { az: 10, el: 32 },
    scene: (k) => {
      harbour(k);
      k.terminal('you', { at: [-6.6, 0, 2.6], w: 2.6, h: 1.6, text: '"run 3 web"' });
      [0, 1, 2].forEach((i) => onDeck(k, `w${i}`, `web ${i + 1}`, i < 2 ? 'n1' : 'n2', i < 2 ? i : 0, { hidden: true }));
      onDeck(k, 'w3', 'web 4', 'n2', 1, { hidden: true });
    },
    steps: [
      ['A helmsman for containers', 'The name Kubernetes comes from the Greek word for helmsman, the person who steers a ship. People often write it K8s. It steers containers across a group of machines.', null, (s) => s.tag('cp', 'Kubernetes', 'info')],
      ['You say what you want', 'You do not say how to do it. You say what should be true, such as “three copies of my web app”, and hand that to Kubernetes.', sh('$ kubectl create deployment web --image=nginx --replicas=3'), (s) => s.tag('cp', '').send(['you', 'cp'], { label: '3 copies', color: 'yellow' })],
      ['It finds room and starts them', 'Kubernetes picks a machine with room for each copy and starts it there. You did not have to choose the machines.', null, (s) => s.send(['cp', 'n1'], { color: 'blue' }).send(['cp', 'n2'], { color: 'blue', at: 0.2 }).show(['w0', 'w1', 'w2'], { from: 'drop', at: 0.9, stagger: 0.2 }).set(['w0', 'w1', 'w2'], { spin: 1 }, { at: 1.8 })],
      ['It keeps watching', 'If a copy dies, Kubernetes starts another, possibly on another machine. It also shares out traffic, rolls out new versions and hands out settings and passwords.', null, (s) => s.set('w1', { lamp: 'bad', o: 0.5 }).tag('w1', 'Died', 'bad').then().hide('w1').show('w3', { from: 'drop' }).tag('w3', 'Replacement', 'good')],
    ],
    keep: [['Kubernetes (K8s)', 'Runs containers on a group of machines and keeps them as you asked.'], ['Self-healing', 'Failed containers are restarted or replaced without you.']],
    q: ['What do you give Kubernetes?', ['Step-by-step commands for each machine', 'A description of what you want to be true', 'Only the name of one server'], 1, 'You describe the result you want, and Kubernetes works towards it.'],
  }),

  'what-is-a-cluster': lesson({
    summary: 'The machines that Kubernetes manages are called a cluster: a control plane that decides, and nodes that do the work.',
    view: { az: 12, el: 34 },
    scene: (k) => {
      harbour(k);
      k.zone('whole', 'one cluster', { at: [-0.2, 0, 0.2], w: 17, d: 6, paint: 'sky', hidden: true });
      [0, 1].forEach((i) => onDeck(k, `p${i}`, 'app', 'n1', i));
      onDeck(k, 'p2', 'app', 'n2', 0);
    },
    steps: [
      ['Nodes do the work', 'A node is one machine in the cluster, real or virtual. Your containers run on nodes. Each barge here is a node.', sh('$ kubectl get nodes\nNAME                 STATUS   ROLES\nkind-control-plane   Ready    control-plane\nkind-worker          Ready    <none>\nkind-worker2         Ready    <none>'), (s) => s.tag(['n1', 'n2'], 'A node', 'info')],
      ['The control plane decides', 'The control plane is the part that takes your wishes, picks nodes and reacts when something fails. It is the tower here. It usually runs on its own machines.', null, (s) => s.tag(['n1', 'n2'], '').tag('cp', 'Makes the decisions', 'info').set('cp', { spin: 1 })],
      ['Together: a cluster', 'The control plane and the nodes together are a cluster. Every cluster needs at least one node to run anything.', null, (s) => s.tag('cp', '').show('whole').tag('whole', 'A cluster', 'good', { at: 0.5 })],
      ['A node can come and go', 'Add a node and there is more room. Lose one and the control plane moves work elsewhere. That is why you talk to the cluster and not to single machines.', null, (s) => s.tag('whole', '').set('n2', { color: 'ink' }).set('p2', { o: 0.35, lamp: 'steel' }).tag('n2', 'Gone', 'bad').then().show('p2', {}).move('p2', slot(2), {})],
    ],
    keep: [['Cluster', 'A control plane plus the nodes it manages.'], ['Node', 'One machine, real or virtual, that runs your containers.'], ['Control plane', 'The part that makes the decisions.']],
    q: ['Where do your app’s containers normally run?', ['On the nodes', 'Inside the control plane’s database', 'On your own laptop’s terminal'], 0, 'Nodes run the workload. The control plane decides what should run where.'],
  }),

  'what-is-a-pod': lesson({
    summary: 'Kubernetes does not run bare containers. It runs Pods, each holding one container or a few that belong together.',
    view: { az: 10, el: 30 },
    scene: (k) => {
      k.node('n1', 'node 1', { at: [0, 0, 0], w: 9, d: 4 });
      k.pod('p1', 'web', { at: [-2.4, 0, 0], w: 2.4, h: 1.6, d: 1.8, boxes: 1, hidden: true });
      k.pod('p2', 'app + helper', { at: [1.2, 0, 0], w: 2.8, h: 1.6, d: 1.8, boxes: 2, paint: 'teal', hidden: true });
      k.block('ip1', 'IP 10.244.1.5', { at: [-2.4, 2.1, 0], w: 1.8, h: 0.35, d: 0.3, paint: 'ink', hidden: true });
      k.block('ip2', 'IP 10.244.1.6', { at: [1.2, 2.1, 0], w: 1.8, h: 0.35, d: 0.3, paint: 'ink', hidden: true });
    },
    steps: [
      ['The smallest thing you run', 'A Pod is the smallest unit that Kubernetes creates and manages. The name comes from a pod of peas or of whales: a small group that stays together.', file('web.yaml', WEB_POD), (s) => s.show('p1', { from: 'drop' }).tag('p1', 'A Pod', 'info', { at: 0.8 })],
      ['Usually one container', 'Most Pods hold a single container. Think of the Pod as a wrapper around it that Kubernetes can move, label and count.', sh('$ kubectl run web --image=nginx\npod/web created\n$ kubectl get pods\nNAME   READY   STATUS    RESTARTS   AGE\nweb    1/1     Running   0          9s', 5), (s) => s.tag('p1', 'One container inside', 'plain').set('p1', { spin: 1 })],
      ['Sometimes a few', 'Containers that must work closely together can share a Pod, such as an app and a small helper that ships its logs. They are always placed on the same node and started together.', null, (s) => s.tag('p1', '').show('p2', { from: 'drop' }).tag('p2', 'Two that belong together', 'info', { at: 0.8 })],
      ['One address per Pod', 'Every Pod gets its own IP address. The containers inside share it, so they can talk to each other through localhost and can share folders.', null, (s) => s.tag('p2', '').show('ip1').show('ip2', { at: 0.2 })],
      ['Pods are replaceable', 'A Pod is not repaired or moved. If it is lost, a new one with a new name and address takes its place. So you rarely create Pods by hand.', null, (s) => s.set(['p1', 'ip1'], { o: 0.3 }).tag('p1', 'Gone for good', 'bad')],
    ],
    keep: [['Pod', 'One or more containers that share an address and storage, and run on one node.'], ['kubectl run', 'Makes a single Pod, mostly for trying things.']],
    q: ['How many containers does a Pod usually hold?', ['One', 'Always exactly two', 'Every container of the app'], 0, 'One container per Pod is the most common case. Extra containers only when they are tightly coupled.'],
  }),

  'what-is-a-manifest': lesson({
    summary: 'A manifest is a text file, usually YAML, that describes one thing you want Kubernetes to have.',
    view: { az: 6, el: 22 },
    scene: (k) => {
      k.node('n1', 'node 1', { at: [3.2, 0, 0], w: 4.4, d: 3.4 });
      k.tower('cp', { at: [-0.8, 0, -0.4] });
      k.doc('man', 'web.yaml', 'apiVersion: v1\nkind: Pod\nmetadata:\n  name: web\nspec:\n  containers:\n  - name: nginx\n    image: nginx', { at: [-5, 0, 0.6], w: 3, h: 3.4, size: 0.24 });
      k.pod('p', 'web', { at: [3.2, 0, 0], hidden: true });
    },
    steps: [
      ['A thing in writing', 'Everything you create in Kubernetes is called an object. You usually describe an object in a file, called a manifest, written in YAML: names, colons and indentation.', file('web.yaml', WEB_POD), (s) => s.tag('man', 'A manifest', 'info')],
      ['What kind of thing', 'apiVersion says which part of the Kubernetes API you are using, and kind says what sort of object this is: here a Pod.', file('web.yaml', WEB_POD, 1, 2), (s) => s.set('man', { hl: 1 })],
      ['Which one', 'metadata is information about the object, above all its name. Two Pods in the same place cannot share a name.', file('web.yaml', WEB_POD, 3, 4), (s) => s.set('man', { hl: 3 })],
      ['What you want', 'spec is the wish itself: what the object should be like. For a Pod that is its containers and their images. Indentation shows what belongs to what.', file('web.yaml', WEB_POD, 5, 6, 7, 8), (s) => s.set('man', { hl: 4 })],
      ['Hand it over', 'kubectl apply sends the file to the control plane, which stores the object and makes it real.', sh('$ kubectl apply -f web.yaml\npod/web created'), (s) => s.set('man', { hl: -1 }).send(['man', 'cp'], { shape: 'sheet', color: 'white' }).send(['cp', 'n1'], { at: 1, color: 'blue' }).show('p', { from: 'drop', at: 1.7 })],
    ],
    keep: [['apiVersion, kind', 'What sort of object the file describes.'], ['metadata', 'Its name and other facts about it.'], ['spec', 'What you want it to be like.'], ['kubectl apply -f file.yaml', 'Creates or updates what the file describes.']],
    q: ['Which part of a manifest says what you want the object to be like?', ['metadata', 'kind', 'spec'], 2, 'spec holds the desired state. metadata names the object, and kind says what sort it is.'],
  }),

  'desired-state': lesson({
    summary: 'You declare the state you want. Controllers compare it with what is there and close the gap, again and again.',
    view: { az: 10, el: 30 },
    scene: (k) => {
      k.node('n1', 'node 1', { at: [2.6, 0, 0], w: 6.4, d: 3.4 });
      k.agent('ctl', 'controller', { at: [-2.4, 0, 0.4] });
      k.block('want', 'wanted: 3', { at: [-5.6, 0.6, 0], w: 2.4, h: 0.7, d: 0.6, paint: 'blue' });
      k.block('have', 'there now: 0', { at: [-5.6, 0, 0.9], w: 2.4, h: 0.7, d: 0.6, paint: 'white' });
      [0, 1, 2, 3].forEach((i) => k.pod(`p${i}`, 'web', { in: 'n1', at: slot(i), hidden: true }));
    },
    steps: [
      ['Like a thermostat', 'You set a thermostat to 21 degrees and it works to get there. You never tell it when to switch the heater on. Kubernetes works the same way.', null, (s) => s.tag('want', 'Desired state', 'info').tag('have', 'Current state', 'info')],
      ['A controller looks', 'A controller is a small program that never stops comparing the state you asked for with the state that is there.', file('web.yaml', 'spec:\n  replicas: 3', 2), (s) => s.tag(['want', 'have'], '').send(['want', 'ctl']).send(['have', 'ctl'], { at: 0.3 }).tag('ctl', '3 wanted, 0 there', 'warn', { at: 1.4 })],
      ['It closes the gap', 'Three are wanted and none exist, so the controller creates three. Now both numbers agree.', null, (s) => s.send(['ctl', 'n1'], { label: 'create' }).show(['p0', 'p1', 'p2'], { from: 'drop', at: 1, stagger: 0.2 }).set('have', { text: 'there now: 3' }, { at: 1.8 }).tag('ctl', 'Nothing to do', 'good', { at: 2 })],
      ['And again when things change', 'One Pod disappears. The controller notices the difference and makes another. Nobody had to press anything.', sh('$ kubectl delete pod web-x7k2p\npod "web-x7k2p" deleted from default namespace\n$ kubectl get pods\nNAME        READY   STATUS              AGE\nweb-9fdzq   1/1     Running             2m\nweb-lm4t8   1/1     Running             2m\nweb-r2v6n   0/1     ContainerCreating   1s', 7), (s) => s.hide('p1').set('have', { text: 'there now: 2' }).tag('ctl', 'One is missing', 'warn', { at: 0.5 }).show('p3', { from: 'drop', at: 1.2 }).set('have', { text: 'there now: 3' }, { at: 1.8 }).tag('ctl', 'Nothing to do', 'good', { at: 2 })],
    ],
    keep: [['Desired state', 'What you asked for, in the spec.'], ['Current state', 'What is really there, in the status.'], ['Controller', 'A loop that keeps moving current towards desired.']],
    q: ['You delete one of three Pods that a controller looks after. What happens?', ['Two keep running and that is the end of it', 'The controller creates a new one', 'The whole cluster restarts'], 1, 'The desired number is still three, so the controller makes up the difference.'],
  }),

  'what-is-kubectl': lesson({
    summary: 'kubectl is the command you type to talk to a cluster.',
    view: { az: 8, el: 30 },
    scene: (k) => {
      harbour(k);
      k.terminal('you', { at: [-6.6, 0, 2.6], w: 3, h: 1.9, text: '$ kubectl get pods' });
      [0, 1].forEach((i) => onDeck(k, `p${i}`, 'web', 'n1', i));
      onDeck(k, 'p2', 'web', 'n2', 0);
    },
    steps: [
      ['Your end of the line', 'kubectl, said “kube control” or “kube cuttle”, is a program on your own computer. It turns what you type into requests to the cluster’s API, and prints the answers.', sh('$ kubectl version\nClient Version: v1.38.0\nServer Version: v1.38.0'), (s) => s.tag('you', 'Your computer', 'info')],
      ['It only talks to the control plane', 'kubectl never logs in to your nodes. It asks the API server, which is part of the control plane, and the control plane does the rest.', sh('$ kubectl get pods'), (s) => s.tag('you', '').send(['you', 'cp'], { label: 'which Pods?' }).send(['cp', 'you'], { at: 1.2, label: 'these three', color: 'green' })],
      ['How a command is built', 'Most commands say what to do, then which kind of thing, then which one. get lists, describe tells the whole story, delete removes.', file('the parts of a command', 'kubectl  describe  pod   web\n         action    kind  name'), (s) => s.send(['you', 'cp']).tag('p0', 'pod web', 'info', { at: 1 })],
      ['Where it finds the cluster', 'kubectl reads a file at $HOME/.kube/config. It holds the cluster’s address and your identity. The practice terminal on this page already has one.', sh('$ kubectl config view'), (s) => s.tag('p0', '').send(['you', 'cp'], { color: 'green' })],
    ],
    keep: [['kubectl get pods', 'Lists Pods.'], ['kubectl describe pod NAME', 'Everything about one Pod, including what happened to it.'], ['kubectl help', 'Lists the commands.']],
    q: ['What does kubectl talk to?', ['The API server in the control plane', 'Each container directly', 'The image registry'], 0, 'Every request goes to the API server. Other parts of the cluster act on what it stores.'],
  }),

  'what-is-a-deployment': lesson({
    summary: 'A Deployment keeps a number of identical Pods running and replaces them smoothly when you change the version.',
    view: { az: 10, el: 32 },
    scene: (k) => {
      harbour(k);
      k.doc('dep', 'Deployment web', 'replicas: 3\nimage: nginx:1.29', { at: [1.1, 2.9, -2.4], w: 3.2, h: 1.3, size: 0.24 });
      [0, 1].forEach((i) => onDeck(k, `p${i}`, 'web v1', 'n1', i, { hidden: true }));
      onDeck(k, 'p2', 'web v1', 'n2', 0, { hidden: true });
      [0, 1].forEach((i) => onDeck(k, `q${i}`, 'web v2', 'n1', i + 2, { hidden: true, paint: 'green' }));
      onDeck(k, 'q2', 'web v2', 'n2', 1, { hidden: true, paint: 'green' });
    },
    steps: [
      ['Pods need a keeper', 'A lone Pod that dies stays dead. A Deployment is an object that says how many copies of a Pod you want and what they should look like.', file('web.yaml', 'apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: web\nspec:\n  replicas: 3\n  selector:\n    matchLabels: {app: web}\n  template:\n    metadata:\n      labels: {app: web}\n    spec:\n      containers:\n      - name: nginx\n        image: nginx:1.29', 6), (s) => s.send(['dep', 'cp'], { shape: 'sheet', color: 'white' })],
      ['It makes the copies', 'The Deployment’s controller creates the Pods and spreads them where there is room.', sh('$ kubectl apply -f web.yaml\ndeployment.apps/web created'), (s) => s.show(['p0', 'p1', 'p2'], { from: 'drop', stagger: 0.25 }).set(['p0', 'p1', 'p2'], { spin: 1 }, { at: 1.4 })],
      ['Scaling is one number', 'Want more or fewer? Change the number, and the Deployment adds or removes Pods to match.', sh('$ kubectl scale deployment web --replicas=2\ndeployment.apps/web scaled'), (s) => s.hide('p1')],
      ['A new version, a few at a time', 'Change the image and the Deployment starts new Pods and stops old ones gradually, so the app keeps answering while it is updated. This is a rolling update.', sh('$ kubectl set image deployment/web nginx=nginx:1.30\ndeployment.apps/web image updated'), (s) => s.set('dep', { hl: 2 }).show('q0', { from: 'drop' }).hide('p0', { at: 0.8 }).show('q2', { from: 'drop', at: 1.2 }).hide('p2', { at: 2 })],
    ],
    keep: [['Deployment', 'Keeps a number of identical Pods running and updates them gradually.'], ['kubectl scale', 'Changes how many copies you want.'], ['Rolling update', 'Old Pods are replaced by new ones a few at a time.']],
    q: ['Why use a Deployment instead of creating Pods yourself?', ['It makes containers smaller', 'It replaces lost Pods and rolls out new versions for you', 'Pods cannot run without one'], 1, 'Pods can run alone, but nothing brings them back. A Deployment does, and handles updates.'],
  }),

  'what-is-a-service': lesson({
    summary: 'A Service gives a changing set of Pods one fixed name and address.',
    view: { az: 10, el: 32 },
    scene: (k) => {
      harbour(k, { tower: false });
      [0, 1].forEach((i) => onDeck(k, `p${i}`, `web ${i + 1}`, 'n1', i));
      onDeck(k, 'p2', 'web 3', 'n2', 0);
      onDeck(k, 'p3', 'web 4', 'n2', 1, { hidden: true });
      k.pod('client', 'shop', { at: [-7, 0, 1], paint: 'orange' });
      k.beacon('svc', 'web', { at: [1, 0, -3], sub: 'port 80', hidden: true });
      ['p0', 'p1', 'p2', 'p3'].forEach((p) => k.wire(`w-${p}`, ['svc', 'top'], [p, 'top'], { paint: 'yellow', arc: 0.7, r: 0.025, hidden: true }));
    },
    steps: [
      ['Addresses keep changing', 'Every Pod has its own IP address, and replaced Pods get new ones. A program that wants to reach your app cannot keep track of that.', sh('$ kubectl get pods -o wide\nNAME    READY   IP\nweb-1   1/1     10.244.1.5\nweb-2   1/1     10.244.1.6\nweb-3   1/1     10.244.2.5'), (s) => s.tag('client', 'Which address?', 'warn')],
      ['One fixed front', 'A Service is an object with a name and an address that stay put. It finds its Pods by their labels and keeps the list up to date.', sh('$ kubectl expose deployment web --port=80\nservice/web exposed'), (s) => s.tag('client', '').show('svc', { from: 'drop' }).show(['w-p0', 'w-p1', 'w-p2'], { at: 0.7, stagger: 0.15 })],
      ['Callers use the name', 'Other Pods in the cluster just ask for http://web. Each call goes to one of the Pods behind the Service.', sh('$ wget -qO- http://web'), (s) => s.send(['client', 'svc']).send(['svc', 'p0'], { at: 1 }).send(['client', 'svc'], { at: 0.6 }).send(['svc', 'p2'], { at: 1.6 })],
      ['The list follows the Pods', 'A Pod is replaced. The Service drops the old one and adds the new one, and the caller notices nothing.', null, (s) => s.hide(['p1', 'w-p1']).show('p3', { from: 'drop' }).show('w-p3', { at: 0.8 }).send(['client', 'svc'], { at: 1.2 }).send(['svc', 'p3'], { at: 2.1, color: 'green' })],
    ],
    keep: [['Service', 'A fixed name and address in front of a set of Pods.'], ['kubectl expose', 'Makes a Service for something that is already running.']],
    q: ['What problem does a Service solve?', ['Pods come and go, so their addresses cannot be relied on', 'Containers cannot listen on ports', 'Images are too large'], 0, 'The Service keeps one address and sends each call to a Pod that is there now.'],
  }),

  'the-whole-picture': lesson({
    summary: 'Image, container, Pod, Deployment, Service: how the words fit together in one running app.',
    view: { az: 12, el: 34 },
    scene: (k) => {
      harbour(k);
      k.folder('reg', 'registry', { at: [-6.6, 0, -3], paint: 'sky' });
      k.terminal('you', { at: [TOWER[0], 0, 2.8], w: 2.6, h: 1.6, text: '$ kubectl apply' });
      [0, 1].forEach((i) => onDeck(k, `p${i}`, 'web', 'n1', i, { hidden: true }));
      onDeck(k, 'p2', 'web', 'n2', 0, { hidden: true });
      k.beacon('svc', 'web', { at: [1, 0, -3], sub: 'port 80', hidden: true });
      k.terminal('user', { at: [9, 0, 1], w: 2.2, h: 1.5, text: 'a visitor', hidden: true });
    },
    steps: [
      ['You describe it', 'You write manifests that say: run three copies of this image, and put a Service in front of them. kubectl sends them to the control plane.', sh('$ kubectl apply -f web/\ndeployment.apps/web created\nservice/web created'), (s) => s.send(['you', 'cp'], { shape: 'sheet', color: 'white' })],
      ['The cluster places it', 'The control plane stores your wishes, creates the Pods and picks a node for each.', null, (s) => s.send(['cp', 'n1']).send(['cp', 'n2'], { at: 0.2 }).show(['p0', 'p1', 'p2'], { from: 'drop', at: 0.8, stagger: 0.25 })],
      ['The nodes fetch the image', 'Each node downloads the image from the registry and starts the containers inside the Pods.', null, (s) => s.send(['reg', 'n1'], { shape: 'box', color: 'green' }).send(['reg', 'n2'], { shape: 'box', color: 'green', at: 0.2 }).set(['p0', 'p1', 'p2'], { spin: 1 }, { at: 1.2 })],
      ['The Service ties it together', 'A Service gives the Pods one address, and calls are shared between them.', null, (s) => s.show('svc', { from: 'drop' }).show('user').send(['user', 'svc'], { at: 0.8 }).send(['svc', 'p1'], { at: 1.7 })],
      ['And it stays that way', 'From now on controllers keep checking. Crashed containers are restarted, missing Pods replaced, and your wishes remain the reference until you change them.', null, (s) => s.set('cp', { spin: 1 }).tag('cp', 'Watching', 'good')],
    ],
    q: ['Which of these gives your Pods one fixed address?', ['A Deployment', 'A Service', 'An image'], 1, 'The Deployment keeps the Pods running. The Service gives them a stable name and address.'],
  }),
};
