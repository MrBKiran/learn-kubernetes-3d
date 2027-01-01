// Your first app: the six steps of the official "Kubernetes Basics" tutorial, then tidying up.

import type { LessonDef } from '../engine/script';
import { harbour, lesson, onDeck, sh, slot, TOWER } from './kit';

const IMG = 'gcr.io/google-samples/kubernetes-bootcamp:v1';

export const lessons: Record<string, LessonDef> = {
  'create-a-cluster': lesson({
    summary: 'Before running anything, look at the cluster you have: how many nodes, and whether they are ready.',
    view: { az: 10, el: 32 },
    scene: (k) => {
      harbour(k);
      k.terminal('you', { at: [TOWER[0], 0, 2.8], w: 2.8, h: 1.7, text: '$ kubectl get nodes' });
    },
    steps: [
      ['Somewhere to practise', 'A real cluster can be huge, but you can learn on one that runs on a single computer. Tools such as minikube and kind make one for you. The practice terminal here imitates a kind cluster.', sh('$ minikube start\n# or\n$ kind create cluster')],
      ['Is it there?', 'kubectl version shows the version of your kubectl and of the cluster. If the server line is there, you are connected.', sh('$ kubectl version\nClient Version: v1.38.0\nKustomize Version: v5.8.3\nServer Version: v1.38.0'), (s) => s.send(['you', 'cp']).send(['cp', 'you'], { at: 1.2, color: 'green' })],
      ['Where is it?', 'kubectl cluster-info prints the address of the control plane, which is where your requests go.', sh('$ kubectl cluster-info\nKubernetes control plane is running at https://127.0.0.1:6443'), (s) => s.tag('cp', 'https://127.0.0.1:6443', 'info')],
      ['Which machines?', 'kubectl get nodes lists the machines. Ready means the node can take Pods.', sh('$ kubectl get nodes\nNAME                 STATUS   ROLES           AGE   VERSION\nkind-control-plane   Ready    control-plane   5m    v1.38.0\nkind-worker          Ready    <none>          5m    v1.38.0\nkind-worker2         Ready    <none>          5m    v1.38.0'), (s) => s.tag('cp', '').send(['cp', 'n1']).send(['cp', 'n2'], { at: 0.2 }).tag(['n1', 'n2'], 'Ready', 'good', { at: 1.1 })],
    ],
    keep: [['kubectl version', 'Client and server versions.'], ['kubectl cluster-info', 'Where the control plane is.'], ['kubectl get nodes', 'The machines and their state.']],
    q: ['A node shows STATUS Ready. What does that mean?', ['It is healthy and can accept Pods', 'It has finished all its work', 'It is switched off safely'], 0, 'Ready means the node is healthy enough for the scheduler to place Pods on it.'],
  }),

  'first-deployment': lesson({
    summary: 'One command creates a Deployment, and the Deployment puts your app on a node.',
    view: { az: 10, el: 32 },
    scene: (k) => {
      harbour(k);
      k.terminal('you', { at: [TOWER[0], 0, 2.8], w: 2.8, h: 1.7, text: '$ kubectl create' });
      k.folder('reg', 'registry', { at: [1, 0, -3.4], paint: 'sky' });
      onDeck(k, 'p', 'bootcamp', 'n2', 0, { hidden: true, paint: 'teal' });
    },
    steps: [
      ['Give it a name and an image', 'kubectl create deployment needs a name for the Deployment and the image to run.', sh(`$ kubectl create deployment kubernetes-bootcamp \\\n> --image=${IMG}\ndeployment.apps/kubernetes-bootcamp created`), (s) => s.send(['you', 'cp'], { shape: 'sheet', color: 'white' })],
      ['A node is chosen', 'The control plane looks for a node with room and gives the Pod to it. Here that is the second worker.', null, (s) => s.send(['cp', 'n2'], { label: 'run this', color: 'blue' }).show('p', { from: 'drop', at: 1 })],
      ['The image is fetched', 'The node downloads the image and starts the container. Until then the Pod says ContainerCreating.', sh('$ kubectl get pods\nNAME                                   READY   STATUS              RESTARTS   AGE\nkubernetes-bootcamp-5b48cfdcbd-x2k7m   0/1     ContainerCreating   0          2s'), (s) => s.set('p', { lamp: 'yellow' }).send(['reg', 'p'], { shape: 'box', color: 'green' }).set('p', { lamp: 'green', spin: 1 }, { at: 1.3 })],
      ['Ready', 'The Deployment now reports one copy wanted, one up to date and one available.', sh('$ kubectl get deployments\nNAME                  READY   UP-TO-DATE   AVAILABLE   AGE\nkubernetes-bootcamp   1/1     1            1           30s'), (s) => s.tag('p', '1/1 ready', 'good')],
    ],
    keep: [['kubectl create deployment NAME --image=IMAGE', 'Runs an app, looked after by a Deployment.'], ['kubectl get deployments', 'How many copies are wanted and ready.']],
    q: ['What does READY 1/1 on a Deployment mean?', ['One node out of one', 'One Pod is ready of the one that is wanted', 'Version 1.1'], 1, 'The first number is how many Pods are ready, the second how many are wanted.'],
  }),

  'explore-the-app': lesson({
    summary: 'Four commands answer most questions about a running app: get, describe, logs and exec.',
    view: { az: 10, el: 30 },
    scene: (k) => {
      k.node('n1', 'node 1', { at: [1.6, 0, 0], w: 7, d: 4 });
      k.pod('p', 'bootcamp', { at: [1.6, 0, 0], w: 2.6, h: 1.7, d: 1.9, paint: 'teal', spin: 1 });
      k.terminal('you', { at: [-5.4, 0, 0.6], w: 3.2, h: 2, text: '$ kubectl' });
      k.doc('info', 'describe', 'Node: kind-worker\nIP: 10.244.1.5\nImage: …bootcamp:v1\nState: Running', { at: [-1.9, 2.4, -1.6], w: 3, h: 1.9, size: 0.23, hidden: true });
      k.doc('log', 'logs', 'Server started\nRequest from 10.244.1.1\nRequest from 10.244.1.1', { at: [5.4, 2.4, -1.6], w: 3, h: 1.6, size: 0.22, hidden: true });
    },
    steps: [
      ['get: what is there', 'get lists things. Add -o wide to see the node and the IP address of each Pod.', sh('$ kubectl get pods -o wide\nNAME                  READY   STATUS    IP           NODE\nkubernetes-bootcamp   1/1     Running   10.244.1.5   kind-worker'), (s) => s.send(['you', 'p']).tag('p', 'Running', 'good', { at: 1 })],
      ['describe: the whole story', 'describe shows the containers, the image, the IP address and, at the bottom, events: what happened to the Pod and when. Start here when something is wrong.', sh('$ kubectl describe pods'), (s) => s.tag('p', '').show('info', { from: 'rise' })],
      ['logs: what it says', 'Whatever the program prints can be read with logs. There is no need to log in to the node.', sh('$ kubectl logs kubernetes-bootcamp-5b48cfdcbd-x2k7m'), (s) => s.show('log', { from: 'rise' })],
      ['exec: step inside', 'exec runs a command inside the container. With -it and a shell you get a prompt in there; exit brings you back.', sh('$ kubectl exec -it POD -- sh\n# hostname\nkubernetes-bootcamp-5b48cfdcbd-x2k7m\n# exit'), (s) => s.send(['you', 'p'], { label: 'sh', color: 'green' }).tag('p', 'A shell inside', 'info', { at: 1 })],
    ],
    keep: [['kubectl get pods -o wide', 'Pods with their node and IP address.'], ['kubectl describe pod NAME', 'Details and events.'], ['kubectl logs NAME', 'What the program printed.'], ['kubectl exec -it NAME -- sh', 'A shell inside the container.']],
    q: ['A Pod will not start and you want to know why. Which command first?', ['kubectl describe pod', 'kubectl logs', 'kubectl exec'], 0, 'describe shows the events, such as a failed image download. logs and exec need a container that has started.'],
  }),

  'expose-the-app': lesson({
    summary: 'A Service makes your Pods reachable: inside the cluster by name, and from outside through a port on the nodes.',
    view: { az: 10, el: 34 },
    scene: (k) => {
      harbour(k, { tower: false });
      onDeck(k, 'p', 'bootcamp', 'n1', 0, { paint: 'teal', spin: 1 });
      k.terminal('you', { at: [-7.4, 0, 1.4], w: 2.6, h: 1.7, text: 'your computer' });
      k.beacon('svc', 'bootcamp', { at: [1, 0, -3], sub: '8080', hidden: true, paint: 'teal' });
      k.wire('w', ['svc', 'top'], ['p', 'top'], { paint: 'teal', arc: 0.8, r: 0.03, hidden: true });
      k.port('np', '30080', { at: [-4.7, 0, 1], hidden: true });
    },
    steps: [
      ['Not reachable yet', 'The Pod has an IP address, but it only works inside the cluster. From your computer you cannot reach it.', sh('$ curl http://10.244.1.5:8080\ncurl: (28) Connection timed out', 2), (s) => s.send(['you', 'p'], { blocked: true })],
      ['Make a Service', 'expose creates a Service for the Deployment. With --type=NodePort, every node also opens one port that leads to it.', sh('$ kubectl expose deployment/kubernetes-bootcamp \\\n> --type="NodePort" --port 8080\nservice/kubernetes-bootcamp exposed'), (s) => s.show('svc', { from: 'drop' }).show('w', { at: 0.7 }).show('np', { at: 0.9 })],
      ['Find the port', 'get services shows 8080 and, after the colon, the node port, a number between 30000 and 32767.', sh('$ kubectl get services\nNAME                  TYPE       CLUSTER-IP      PORT(S)\nkubernetes-bootcamp   NodePort   10.96.184.201   8080:30080/TCP'), (s) => s.tag('np', 'Open on every node', 'info')],
      ['Call it', 'Now a call to any node’s address on that port ends up in your Pod.', sh('$ curl http://172.18.0.3:30080\nHello Kubernetes bootcamp! | Running on: …-x2k7m | v=1'), (s) => s.tag('np', '').send(['you', 'np']).send(['np', 'svc'], { at: 0.9 }).send(['svc', 'p'], { at: 1.8 }).send(['p', 'you'], { at: 2.8, color: 'green' })],
    ],
    keep: [['kubectl expose deployment/NAME --type=NodePort --port PORT', 'A Service reachable through the nodes.'], ['kubectl get services', 'Services with their ports.']],
    q: ['What does --type=NodePort add?', ['A new node', 'A port on every node that leads to the Service', 'A second copy of the Pod'], 1, 'Without it a Service is only reachable inside the cluster.'],
  }),

  'scale-the-app': lesson({
    summary: 'More traffic? Ask for more replicas. The Service spreads the calls across them.',
    view: { az: 10, el: 34 },
    scene: (k) => {
      harbour(k, { tower: false });
      onDeck(k, 'p0', 'bootcamp', 'n1', 0, { paint: 'teal', spin: 1 });
      onDeck(k, 'p1', 'bootcamp', 'n2', 0, { paint: 'teal', spin: 1, hidden: true });
      onDeck(k, 'p2', 'bootcamp', 'n1', 1, { paint: 'teal', spin: 1, hidden: true });
      onDeck(k, 'p3', 'bootcamp', 'n2', 1, { paint: 'teal', spin: 1, hidden: true });
      k.terminal('you', { at: [-7.4, 0, 1.4], w: 2.6, h: 1.7, text: 'callers' });
      k.beacon('svc', 'bootcamp', { at: [1, 0, -3], sub: '8080', paint: 'teal' });
      [0, 1, 2, 3].forEach((i) => k.wire(`w${i}`, ['svc', 'top'], [`p${i}`, 'top'], { paint: 'teal', arc: 0.8, r: 0.025, hidden: i > 0 }));
    },
    steps: [
      ['One copy does all the work', 'Every call goes to the single Pod. If it is busy, callers wait; if it dies, they fail until a new one is ready.', null, (s) => s.send(['you', 'svc']).send(['svc', 'p0'], { at: 0.9 }).send(['you', 'svc'], { at: 0.3 }).send(['svc', 'p0'], { at: 1.2 })],
      ['Ask for four', 'Changing the replica count is all it takes. The Deployment adds three Pods and places them on the nodes.', sh('$ kubectl scale deployments/kubernetes-bootcamp --replicas=4\ndeployment.apps/kubernetes-bootcamp scaled'), (s) => s.show(['p1', 'p2', 'p3'], { from: 'drop', stagger: 0.25 }).show(['w1', 'w2', 'w3'], { at: 1.2 })],
      ['The Service shares the calls', 'The new Pods carry the same label, so the Service picks them up by itself and spreads calls among all four.', sh('$ curl http://172.18.0.3:30080\n$ curl http://172.18.0.3:30080'), (s) => ['p0', 'p1', 'p2', 'p3'].forEach((p, i) => { s.send(['you', 'svc'], { at: i * 0.35 }).send(['svc', p], { at: 0.9 + i * 0.35, color: 'green' }); })],
      ['And back down', 'Scale down and Pods are removed. Zero is allowed too: the Deployment stays, with nothing running.', sh('$ kubectl scale deployments/kubernetes-bootcamp --replicas=2\ndeployment.apps/kubernetes-bootcamp scaled'), (s) => s.hide(['p2', 'p3', 'w2', 'w3'])],
    ],
    keep: [['kubectl scale deployments/NAME --replicas=N', 'Runs N copies.'], ['Replica', 'One of several identical copies of a Pod.']],
    q: ['After scaling up, what must you change so the Service uses the new Pods?', ['Nothing: they carry the label the Service looks for', 'Create a new Service', 'Restart the nodes'], 0, 'A Service selects Pods by label, so new copies join on their own.'],
  }),

  'update-the-app': lesson({
    summary: 'A rolling update replaces Pods a few at a time, so the app never stops answering. And you can go back.',
    view: { az: 10, el: 34 },
    scene: (k) => {
      harbour(k, { tower: false });
      (['n1', 'n2'] as const).forEach((n, j) => [0, 1].forEach((i) => {
        onDeck(k, `a${j * 2 + i}`, 'v1', n, i, { paint: 'teal', spin: 1 });
        k.pod(`b${j * 2 + i}`, 'v2', { in: n, at: slot(i + 3), paint: 'green', spin: 1, hidden: true });
      }));
      k.terminal('you', { at: [-7.4, 0, 1.4], w: 2.6, h: 1.7, text: 'callers' });
    },
    steps: [
      ['Change the image', 'set image tells the Deployment to use a new version. That single change starts the update.', sh('$ kubectl set image deployments/kubernetes-bootcamp \\\n> kubernetes-bootcamp=docker.io/jocatalin/kubernetes-bootcamp:v2\ndeployment.apps/kubernetes-bootcamp image updated'), (s) => s.show('b0', { from: 'drop' }).tag('b0', 'New', 'info', { at: 0.8 })],
      ['Old out, new in, bit by bit', 'As each new Pod becomes ready, an old one is stopped. Callers are only sent to Pods that are ready.', sh('$ kubectl rollout status deployments/kubernetes-bootcamp'), (s) => s.tag('b0', '').hide('a0').show('b1', { from: 'drop', at: 0.5 }).hide('a1', { at: 1.3 }).show('b2', { from: 'drop', at: 1.6 }).hide('a2', { at: 2.4 }).show('b3', { from: 'drop', at: 2.7 }).hide('a3', { at: 3.5 })],
      ['A version that cannot start', 'Ask for an image that does not exist and the rollout stops early. The old Pods keep serving.', sh('$ kubectl set image deployments/kubernetes-bootcamp \\\n> kubernetes-bootcamp=gcr.io/google-samples/kubernetes-bootcamp:v10\n$ kubectl get pods\nkubernetes-bootcamp-7d44784b7c-9qk2p   0/1   ImagePullBackOff', 4), (s) => s.show('a0', {}).set('a0', { lamp: 'bad', text: 'v10' }).tag('a0', 'Cannot fetch image', 'bad')],
      ['Go back', 'rollout undo returns the Deployment to the version it had before.', sh('$ kubectl rollout undo deployments/kubernetes-bootcamp\ndeployment.apps/kubernetes-bootcamp rolled back'), (s) => s.hide('a0').tag(['b0', 'b1', 'b2', 'b3'], 'v2', 'good')],
    ],
    keep: [['kubectl set image deployment/NAME CONTAINER=IMAGE', 'Starts a rolling update.'], ['kubectl rollout status deployment/NAME', 'Watches it happen.'], ['kubectl rollout undo deployment/NAME', 'Goes back to the previous version.']],
    q: ['A new image cannot be downloaded during a rolling update. What happens to your app?', ['It goes down at once', 'The old Pods keep serving while the new ones fail', 'All Pods are deleted'], 1, 'Old Pods are only removed as new ones become ready, so a broken version does not take the app down.'],
  }),

  'clean-up': lesson({
    summary: 'Delete what you made. Deleting an owner removes what it owns, and deleting a Pod that has an owner only gets you a new one.',
    view: { az: 10, el: 32 },
    scene: (k) => {
      harbour(k);
      [0, 1].forEach((i) => onDeck(k, `p${i}`, 'web', 'n1', i, { spin: 1 }));
      onDeck(k, 'p2', 'web', 'n2', 0, { spin: 1 });
      onDeck(k, 'p3', 'web', 'n2', 1, { spin: 1, hidden: true });
      k.beacon('svc', 'web', { at: [1, 0, -3], sub: 'port 80' });
    },
    steps: [
      ['Deleting a Pod is not enough', 'The Deployment still wants three, so a deleted Pod is replaced within seconds.', sh('$ kubectl delete pod web-7d6dcd8b9b-4kq2x\npod "web-7d6dcd8b9b-4kq2x" deleted from default namespace'), (s) => s.hide('p1').show('p3', { from: 'drop', at: 1 }).tag('p3', 'Replacement', 'warn', { at: 1.6 })],
      ['Delete the owner', 'Delete the Deployment and its Pods go with it. Kubernetes records who owns what, and removes the dependents.', sh('$ kubectl delete deployment web\ndeployment.apps "web" deleted from default namespace'), (s) => s.tag('p3', '').send(['cp', 'n1'], { color: 'red' }).send(['cp', 'n2'], { color: 'red', at: 0.2 }).hide(['p0', 'p2', 'p3'], { at: 1.2 })],
      ['The Service is separate', 'A Service is its own object and stays until you delete it.', sh('$ kubectl delete service web\nservice "web" deleted from default namespace'), (s) => s.hide('svc')],
      ['Several at once', 'You can delete by file, by label, or by kind with --all. Read the command twice: there is no recycle bin.', sh('$ kubectl delete -f web.yaml\n$ kubectl delete pods,services -l app=web\n$ kubectl delete pods --all')],
    ],
    keep: [['kubectl delete deployment NAME', 'Removes the Deployment and its Pods.'], ['kubectl delete -f file.yaml', 'Removes what a file describes.'], ['kubectl delete pods -l app=web', 'Removes by label.']],
    q: ['You delete a Pod that a Deployment made. What happens?', ['The Deployment makes a replacement', 'The Deployment is deleted too', 'Nothing runs until you recreate it'], 0, 'To make the Pods stay gone, delete or scale down the Deployment.'],
  }),
};
