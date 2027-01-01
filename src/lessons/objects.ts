// Objects and YAML: how every thing in a cluster is written down, named, grouped and changed.

import type { LessonDef } from '../engine/script';
import { file, harbour, lesson, onDeck, sh } from './kit';

export const lessons: Record<string, LessonDef> = {
  'spec-and-status': lesson({
    summary: 'Every object has two halves: spec is what you asked for, status is what the cluster reports back.',
    view: { az: 6, el: 26 },
    scene: (k) => {
      k.doc('spec', 'spec: what you want', 'replicas: 3\nimage: nginx:1.29', { at: [-4.4, 0, 0], w: 3.4, h: 1.8, size: 0.26 });
      k.doc('stat', 'status: what there is', 'replicas: 0\nreadyReplicas: 0', { at: [4.4, 0, 0], w: 3.4, h: 1.8, size: 0.26 });
      k.agent('ctl', 'controller', { at: [0, 0, -0.6] });
      [0, 1, 2].forEach((i) => k.pod(`p${i}`, 'web', { at: [(i - 1) * 1.8, 0, 2.6], hidden: true }));
    },
    steps: [
      ['You write the spec', 'spec is yours. You fill it in when you create the object and change it when you want something different.', file('web.yaml', 'spec:\n  replicas: 3', 1, 2), (s) => s.tag('spec', 'Written by you', 'info').set('spec', { hl: 0 })],
      ['The cluster writes the status', 'status is written by Kubernetes and its parts. You read it; you do not set it.', sh('$ kubectl get deployment web -o yaml\nstatus:\n  replicas: 0\n  readyReplicas: 0'), (s) => s.tag('spec', '').tag('stat', 'Written by Kubernetes', 'info').send(['ctl', 'stat'])],
      ['The gap drives the work', 'When the two differ, controllers act: here, three Pods are wanted and none exist.', null, (s) => s.tag('stat', '').send(['spec', 'ctl']).show(['p0', 'p1', 'p2'], { from: 'drop', at: 0.9, stagger: 0.25 }).set('stat', { text: 'replicas: 3\nreadyReplicas: 3' }, { at: 1.9 }).tag('stat', 'Matches', 'good', { at: 2 })],
      ['Read both when debugging', 'If something is wrong, compare them. spec tells you what was asked for, status and events tell you how far it got.', sh('$ kubectl describe deployment web\nReplicas: 3 desired | 3 updated | 3 total | 2 available | 1 unavailable', 1), (s) => s.set('p1', { lamp: 'bad' }).set('stat', { text: 'replicas: 3\nreadyReplicas: 2' }).tag('stat', 'One short', 'warn')],
    ],
    keep: [['spec', 'The desired state, set by you.'], ['status', 'The current state, set by the cluster.']],
    q: ['Who fills in the status of an object?', ['You, in the manifest', 'The Kubernetes system', 'The container image'], 1, 'Controllers and the kubelet report the status. A manifest normally has no status at all.'],
  }),

  'names-and-ids': lesson({
    summary: 'A name is unique for one kind of object in one namespace. A UID is unique for ever.',
    view: { az: 8, el: 30 },
    scene: (k) => {
      k.zone('ns', 'namespace: default', { at: [0, 0, 0], w: 12, d: 5 });
      k.pod('p', 'web', { at: [-3, 0, 0.4], w: 2.2, h: 1.5, d: 1.6 });
      k.beacon('s', 'web', { at: [2.6, 0, 0.4], sub: 'Service' });
      k.pod('p2', 'web', { at: [0, 0, 0.4], w: 2.2, h: 1.5, d: 1.6, paint: 'orange', hidden: true });
      k.block('uid', 'uid 3f1c…a9', { at: [-3, 2.1, 0.4], w: 2.2, h: 0.4, d: 0.3, paint: 'ink', hidden: true });
      k.block('uid2', 'uid 8b07…42', { at: [-3, 2.1, 0.4], w: 2.2, h: 0.4, d: 0.3, paint: 'ink', hidden: true });
    },
    steps: [
      ['Every object has a name', 'You give the name in metadata.name. You use it in every later command.', file('pod.yaml', 'metadata:\n  name: web', 2), (s) => s.tag('p', 'Pod “web”', 'info')],
      ['Unique per kind', 'Two Pods in one namespace cannot both be called web. A Pod and a Service can, because they are different kinds.', sh('$ kubectl run web --image=nginx\nError from server (AlreadyExists): pods "web" already exists', 2), (s) => s.tag('s', 'Service “web”: fine', 'good').show('p2', { from: 'drop' }).tag('p2', 'Refused', 'bad', { at: 0.8 }).hide('p2', { at: 2 })],
      ['The rules for names', 'Most names must be lowercase letters, digits, “-” or “.”, starting and ending with a letter or digit. Many kinds are limited to 63 characters.', sh('$ kubectl run My_App --image=nginx\nThe Pod "My_App" is invalid: metadata.name: Invalid value: "My_App"', 2), (s) => s.tag(['s', 'p'], '')],
      ['Generated names', 'Pods made by a controller get the owner’s name plus random letters, so that they never clash.', sh('$ kubectl get pods\nweb-7d6dcd8b9b-4kq2x\nweb-7d6dcd8b9b-m9r7t'), (s) => s.set('p', { text: 'web-7d6d…-4kq2x' })],
      ['The UID tells them apart', 'Each object also gets a UID from the system. Delete web and create it again: same name, different UID, and a different object.', sh('$ kubectl get pod web -o jsonpath={.metadata.uid}'), (s) => s.set('p', { text: 'web' }).show('uid').hide('p', { at: 0.9 }).hide('uid', { at: 0.9 }).show('p', { from: 'drop', at: 1.7 }).show('uid2', { at: 2.2 })],
    ],
    keep: [['name', 'Chosen by you, unique for one kind in one namespace.'], ['UID', 'Given by the system, never reused.']],
    q: ['Can a Pod and a Service in the same namespace both be called “db”?', ['Yes, names only have to be unique within one kind', 'No, names are unique across everything', 'Only if they are in different clusters'], 0, 'The kind is part of what identifies an object.'],
  }),

  'labels-and-selectors': lesson({
    summary: 'Labels are small key-value tags. Selectors pick every object that carries the right tags.',
    view: { az: 10, el: 36 },
    scene: (k) => {
      harbour(k, { tower: false });
      const L: [string, string, number, string][] = [['a', 'n1', 0, 'web · prod'], ['b', 'n1', 1, 'web · test'], ['c', 'n1', 2, 'db · prod'], ['d', 'n2', 0, 'web · prod'], ['e', 'n2', 1, 'db · test']];
      L.forEach(([id, n, i, t]) => onDeck(k, id, t, n, i, { paint: t.startsWith('web') ? 'blue' : 'teal' }));
      k.beacon('sel', 'selector', { at: [1, 0, -3.2] });
    },
    steps: [
      ['Tags on objects', 'A label is a key and a value in metadata, such as app: web or environment: production. Add as many as you find useful.', file('pod.yaml', 'metadata:\n  name: web-1\n  labels:\n    app: web\n    environment: production', 3, 4, 5), (s) => s.tag('a', 'app=web, environment=production', 'info')],
      ['See them', 'Add --show-labels to list them, or -L app to show one as a column.', sh('$ kubectl get pods --show-labels\nNAME   READY   STATUS    LABELS\nweb-1  1/1     Running   app=web,environment=production'), (s) => s.tag('a', '')],
      ['Select by label', 'A selector asks for all objects with certain labels. -l app=web picks the three web Pods, wherever they run.', sh('$ kubectl get pods -l app=web'), (s) => s.set(['c', 'e'], { o: 0.28 }).set(['a', 'b', 'd'], { glow: 0.35 }).tag('sel', 'app=web', 'info')],
      ['Combine conditions', 'Separate conditions with commas and all must match. There are also set forms such as “in” and “notin”.', sh("$ kubectl get pods -l app=web,environment=production\n$ kubectl get pods -l 'environment in (production, test)'"), (s) => s.set('b', { o: 0.28, glow: 0 }).tag('sel', 'app=web, environment=production', 'info')],
      ['How the cluster uses them', 'Services find their Pods by label, and Deployments count them by label. Change a Pod’s label and it drops out of both.', sh('$ kubectl label pod web-1 app=debug --overwrite\npod/web-1 labeled'), (s) => s.set(['c', 'e', 'b'], { o: 1 }).set(['a', 'b', 'd'], { glow: 0 }).set('a', { text: 'debug · prod', color: 'orange' }).tag('a', 'Left the group', 'warn').tag('sel', 'app=web', 'info')],
    ],
    keep: [['label', 'A key-value tag used for grouping and selecting.'], ['kubectl get pods -l key=value', 'Select by label.'], ['kubectl label', 'Add or change a label.']],
    q: ['What does a Service use to find its Pods?', ['Their names', 'A label selector', 'The node they run on'], 1, 'Names are random for managed Pods. Labels are what stays the same.'],
  }),

  annotations: lesson({
    summary: 'Annotations hold notes on an object that nothing selects by: who owns it, which build it is, settings for tools.',
    view: { az: 8, el: 24 },
    scene: (k) => {
      k.node('n1', 'node 1', { at: [0, 0, 0], w: 6, d: 3.6 });
      k.pod('p', 'web', { at: [0, 0, 0], w: 2.4, h: 1.6, d: 1.8 });
      k.doc('lab', 'labels', 'app: web', { at: [-4.6, 0.6, 0], w: 2.6, h: 1, size: 0.26 });
      k.doc('ann', 'annotations', 'owner: shop-team\nbuild: 2027.01.4\ndocs: wiki page', { at: [4.8, 0.6, 0], w: 3.2, h: 1.7, size: 0.24, hidden: true });
    },
    steps: [
      ['Labels identify', 'Labels are for grouping and selecting, so they are short and limited in what characters they may hold.', null, (s) => s.tag('lab', 'For selecting', 'info').send(['lab', 'p'])],
      ['Annotations describe', 'Annotations are also key-value pairs in metadata, but nothing selects by them. The value may be long and structured.', file('pod.yaml', 'metadata:\n  annotations:\n    owner: shop-team\n    build: "2027.01.4"', 2, 3, 4), (s) => s.tag('lab', '').show('ann', { from: 'rise' }).tag('ann', 'For information', 'info', { at: 0.6 })],
      ['Add one', 'Use kubectl annotate, or put it in the manifest. Values must be text, so numbers need quotes in YAML.', sh('$ kubectl annotate pod web owner=shop-team\npod/web annotated'), (s) => s.tag('ann', '').send(['ann', 'p'], { color: 'orange' })],
      ['Tools use them too', 'kubectl apply stores the last applied file in an annotation, and many add-ons read their settings from annotations.', sh('$ kubectl get deployment web -o yaml\nannotations:\n  deployment.kubernetes.io/revision: "1"\n  kubectl.kubernetes.io/last-applied-configuration: |\n    {"apiVersion":"apps/v1", …}'), (s) => s.tag('p', 'Read by tools', 'plain')],
    ],
    keep: [['annotation', 'A note on an object, not used for selecting.'], ['kubectl annotate', 'Add or change one.']],
    q: ['Where should a long note about who to call for this app go?', ['In a label', 'In an annotation', 'In the object’s name'], 1, 'Labels are for short identifying values. Annotations can hold longer notes.'],
  }),

  namespaces: lesson({
    summary: 'Namespaces split one cluster into separate rooms, so teams and projects do not trip over each other’s names.',
    view: { az: 10, el: 40 },
    scene: (k) => {
      k.zone('def', 'default', { at: [-4.6, 0, 0], w: 4, d: 4.6 });
      k.zone('team', 'team-a', { at: [0, 0, 0], w: 4, d: 4.6, paint: 'green', hidden: true });
      k.zone('sys', 'kube-system', { at: [4.6, 0, 0], w: 4, d: 4.6, paint: 'plum' });
      k.pod('a', 'web', { at: [-4.6, 0, 0] });
      k.pod('b', 'web', { at: [0, 0, 0], paint: 'green', hidden: true });
      k.pod('c', 'coredns', { at: [3.8, 0, -0.8], paint: 'plum' });
      k.pod('d', 'kube-proxy', { at: [5.4, 0, 0.8], paint: 'plum' });
    },
    steps: [
      ['You have been in one all along', 'Objects you create without saying where go into the namespace called default.', sh('$ kubectl get namespaces\nNAME              STATUS   AGE\ndefault           Active   5m\nkube-node-lease   Active   5m\nkube-public       Active   5m\nkube-system       Active   5m'), (s) => s.tag('def', 'default', 'info')],
      ['The system has its own', 'kube-system holds the cluster’s own Pods. Use -n to look into a namespace, or -A for all of them.', sh('$ kubectl get pods -n kube-system'), (s) => s.tag('def', '').tag('sys', 'Cluster parts', 'info')],
      ['Make your own', 'Create a namespace for a team or project. Then the same name can be used in it again.', sh('$ kubectl create namespace team-a\nnamespace/team-a created\n$ kubectl run web --image=nginx -n team-a\npod/web created'), (s) => s.tag('sys', '').show('team', { from: 'pop' }).show('b', { from: 'drop', at: 0.7 }).tag('b', 'Also “web”', 'good', { at: 1.4 })],
      ['Change your default', 'Typing -n every time gets old. Set the namespace for your current context.', sh('$ kubectl config set-context --current --namespace=team-a'), (s) => s.tag('b', '')],
      ['Reaching across', 'A Service in another namespace is reached by name.namespace, such as web.team-a. Some objects, like nodes, belong to no namespace.', sh('$ wget -qO- http://web.team-a'), (s) => s.send(['a', 'b'], { label: 'web.team-a' })],
      ['Deleting one deletes all', 'Delete a namespace and everything inside goes with it. Check twice.', sh('$ kubectl delete namespace team-a\nnamespace "team-a" deleted'), (s) => s.hide(['b', 'team']).tag('def', 'Untouched', 'good', { at: 0.5 })],
    ],
    keep: [['kubectl get pods -n NAME', 'Look in one namespace.'], ['kubectl get pods -A', 'Look in all.'], ['kubectl create namespace NAME', 'Make one.']],
    q: ['Which of these does not belong to any namespace?', ['A Pod', 'A Deployment', 'A Node'], 2, 'Nodes, namespaces and some other things are cluster-wide.'],
  }),

  'imperative-and-declarative': lesson({
    summary: 'Tell the cluster what to do, or tell it how things should be. The second way leaves a file you can keep, review and reuse.',
    view: { az: 10, el: 28 },
    scene: (k) => {
      harbour(k);
      k.terminal('you', { at: [-6.6, 0, 2.6], w: 3, h: 1.9, text: 'commands' });
      k.doc('man', 'web.yaml', 'kind: Deployment\nreplicas: 3\nimage: nginx:1.29', { at: [-6.8, 2.2, 0.8], w: 3, h: 1.5, size: 0.24, hidden: true });
      k.folder('git', 'version control', { at: [-9.2, 0, -1.6], paint: 'plum', hidden: true });
      [0, 1].forEach((i) => onDeck(k, `p${i}`, 'web', 'n1', i, { hidden: true }));
      onDeck(k, 'p2', 'web', 'n2', 0, { hidden: true });
    },
    steps: [
      ['Imperative: do this', 'You give orders one at a time: create, scale, set image. Quick for trying things out.', sh('$ kubectl create deployment web --image=nginx:1.29\n$ kubectl scale deployment web --replicas=3'), (s) => s.send(['you', 'cp'], { label: 'create' }).show('p0', { from: 'drop', at: 0.9 }).send(['you', 'cp'], { at: 1.3, label: 'scale 3' }).show(['p1', 'p2'], { from: 'drop', at: 2.2, stagger: 0.2 })],
      ['The catch', 'Afterwards, the only record of what you wanted is inside the cluster. To build it again you must remember every command.', null, (s) => s.tag('cp', 'Who ran what?', 'warn')],
      ['Declarative: be like this', 'Write the wished-for state in a file and apply it. Run it again and nothing changes; edit it and only the difference is made.', sh('$ kubectl apply -f web.yaml\ndeployment.apps/web unchanged'), (s) => s.tag('cp', '').show('man', { from: 'pop' }).send(['man', 'cp'], { shape: 'sheet', color: 'white', at: 0.6 })],
      ['Files can be reviewed', 'Keep the files in version control. Then changes are reviewed, dated and easy to undo. This is how teams usually run real clusters.', sh('$ git log --oneline web.yaml\n4c1e scale web to 3\n9a02 add web deployment'), (s) => s.show('git', { from: 'rise' }).send(['man', 'git'], { shape: 'sheet', color: 'plum', at: 0.6 })],
      ['Start files from commands', 'No need to write from nothing: ask kubectl to print the file instead of creating the object.', sh('$ kubectl create deployment web --image=nginx:1.29 \\\n> --dry-run=client -o yaml > web.yaml'), (s) => s.send(['you', 'man'], { shape: 'sheet', color: 'white' })],
    ],
    keep: [['Imperative', 'Commands that change things directly.'], ['Declarative', 'Files that describe the result, applied with kubectl apply.'], ['--dry-run=client -o yaml', 'Print the object without creating it.']],
    q: ['What is the main advantage of the declarative way?', ['Less typing the first time', 'The files record what you want and can be reviewed and applied again', 'It runs faster'], 1, 'The file is the record. Applying it again is safe and only makes the differences.'],
  }),

  'kubectl-apply': lesson({
    summary: 'apply compares your file, what you applied last time and what is in the cluster, then changes only what it must.',
    view: { az: 6, el: 24 },
    scene: (k) => {
      k.doc('file', 'your file', 'replicas: 2\nimage: nginx:1.30', { at: [-5.4, 0, 0], w: 3, h: 1.6, size: 0.25 });
      k.doc('last', 'last applied', 'replicas: 2\nimage: nginx:1.29', { at: [-1.6, 0, -2.4], w: 3, h: 1.6, size: 0.25, paint: 'plum' });
      k.doc('live', 'in the cluster', 'replicas: 5\nimage: nginx:1.29', { at: [2.2, 0, 0], w: 3, h: 1.6, size: 0.25 });
      k.agent('ap', 'apply', { at: [-1.6, 0, 1.6] });
      k.doc('out', 'result', 'replicas: 2\nimage: nginx:1.30', { at: [6.2, 0, 0], w: 3, h: 1.6, size: 0.25, hidden: true });
    },
    steps: [
      ['Apply a file', 'The first apply creates the object and remembers what you sent.', sh('$ kubectl apply -f web.yaml\ndeployment.apps/web created'), (s) => s.send(['file', 'ap'], { shape: 'sheet', color: 'white' }).send(['ap', 'last'], { at: 0.9, color: 'plum', shape: 'sheet' })],
      ['See the difference first', 'diff shows what apply would change, without changing it. Lines with - are the cluster now, lines with + are your file.', sh('$ kubectl diff -f web.yaml\n-      - image: nginx:1.29\n+      - image: nginx:1.30', 1, 2), (s) => s.send(['file', 'ap']).send(['live', 'ap'], { at: 0.2 }).tag('file', 'New image', 'info')],
      ['Apply again', 'Only the difference is sent. Fields you never mentioned are left alone.', sh('$ kubectl apply -f web.yaml\ndeployment.apps/web configured'), (s) => s.tag('file', '').send(['ap', 'live'], { color: 'green' }).set('live', { text: 'replicas: 2\nimage: nginx:1.30' }, { at: 1 }).show('out', { from: 'pop', at: 1.2 })],
      ['Changes made by hand', 'Someone scaled to 5 by hand, but your file says replicas: 2, so the next apply puts it back to 2. If a field should be set elsewhere, leave it out of the file.', sh('$ kubectl scale deployment web --replicas=5\n$ kubectl apply -f web.yaml\ndeployment.apps/web configured'), (s) => s.set('live', { text: 'replicas: 5\nimage: nginx:1.30' }).tag('live', 'Edited by hand', 'warn').set('live', { text: 'replicas: 2\nimage: nginx:1.30' }, { at: 1.6 }).tag('live', 'Back to the file', 'good', { at: 1.6 })],
      ['Server-side apply', 'With --server-side the API server does the merging and records who set each field, so two tools cannot silently overwrite each other.', sh('$ kubectl apply --server-side -f web.yaml\ndeployment.apps/web serverside-applied'), (s) => s.tag('live', 'Each field has an owner', 'info')],
    ],
    keep: [['kubectl apply -f FILE', 'Create or update from a file.'], ['kubectl diff -f FILE', 'Preview the change.'], ['--server-side', 'Let the API server merge and track field owners.']],
    q: ['The file says replicas: 2, someone scaled to 5 by hand, and you apply the file. What is the result?', ['5', '2', '7'], 1, 'The file states 2, so apply sets 2.'],
  }),

  'reading-output': lesson({
    summary: 'get, -o wide, -o yaml and describe: the same object shown with more and more detail.',
    view: { az: 8, el: 26 },
    scene: (k) => {
      k.node('n1', 'node 1', { at: [-3.6, 0, 0], w: 5, d: 3.6 });
      k.pod('p', 'web', { at: [-3.6, 0, 0], w: 2.2, h: 1.5, d: 1.6 });
      k.doc('d1', 'get', 'web 1/1 Running', { at: [1.4, 0.2, 1.8], w: 3, h: 0.9, size: 0.24, hidden: true });
      k.doc('d2', '-o wide', 'web 1/1 Running\n10.244.1.5  kind-worker', { at: [2.4, 0.2, -0.2], w: 3.4, h: 1.2, size: 0.23, hidden: true });
      k.doc('d3', '-o yaml', 'apiVersion: v1\nkind: Pod\nmetadata: …\nspec: …\nstatus: …', { at: [6.4, 0.2, -1.8], w: 2.8, h: 2.2, size: 0.23, hidden: true });
    },
    steps: [
      ['The short view', 'get prints one line per object. READY is ready containers out of all containers, RESTARTS counts restarts.', sh('$ kubectl get pods\nNAME   READY   STATUS    RESTARTS   AGE\nweb    1/1     Running   0          2m'), (s) => s.show('d1', { from: 'rise' }).send(['p', 'd1'])],
      ['A bit more', '-o wide adds the IP address and the node.', sh('$ kubectl get pods -o wide'), (s) => s.show('d2', { from: 'rise' }).send(['p', 'd2'])],
      ['Everything', '-o yaml or -o json prints the whole object as stored, spec and status included.', sh('$ kubectl get pod web -o yaml'), (s) => s.show('d3', { from: 'rise' }).send(['p', 'd3'])],
      ['Just one value', 'jsonpath picks single fields, which is handy in scripts. custom-columns builds your own table.', sh("$ kubectl get pod web -o jsonpath='{.status.podIP}'\n10.244.1.5\n$ kubectl get pods -o custom-columns=NAME:.metadata.name,IMAGE:.spec.containers[*].image\nNAME   IMAGE\nweb    nginx"), (s) => s.tag('d3', 'Pick what you need', 'info')],
      ['Sorted and live', '--sort-by orders the list, -w keeps printing changes as they happen.', sh('$ kubectl get pods --sort-by=.metadata.creationTimestamp\n$ kubectl get pods -w'), (s) => s.tag('d3', '').set('p', { spin: 1 })],
    ],
    keep: [['-o wide', 'More columns.'], ['-o yaml', 'The whole object.'], ['-o jsonpath=…', 'Single fields.'], ['-w', 'Watch for changes.']],
    q: ['You need only a Pod’s IP address in a script. Which is best?', ['kubectl describe pod and read it by eye', 'kubectl get pod web -o jsonpath=’{.status.podIP}’', 'kubectl logs web'], 1, 'jsonpath prints exactly the field you name.'],
  }),

  'explore-the-api': lesson({
    summary: 'The cluster can describe itself. api-resources lists the kinds, explain documents every field.',
    view: { az: 8, el: 28 },
    scene: (k) => {
      k.terminal('you', { at: [-5.6, 0, 1.4], w: 3.2, h: 2, text: 'explain' });
      k.block('api', 'API server', { at: [-0.8, 0, 0], w: 2.6, h: 1.4, d: 1.6, paint: 'blue' });
      ['Pod', 'Service', 'Deployment', 'ConfigMap'].forEach((t, i) => k.doc(`k${i}`, t, 'fields…', { at: [3.4 + (i % 2) * 2.8, 0, i < 2 ? -1.2 : 1.6], w: 2.2, h: 1.1, size: 0.22, hidden: true }));
    },
    steps: [
      ['Which kinds exist?', 'api-resources lists every kind the cluster serves, its short name, its group and whether it lives in a namespace.', sh('$ kubectl api-resources\nNAME          SHORTNAMES   APIVERSION   NAMESPACED   KIND\nconfigmaps    cm           v1           true         ConfigMap\npods          po           v1           true         Pod\nservices      svc          v1           true         Service\ndeployments   deploy       apps/v1      true         Deployment'), (s) => s.send(['you', 'api']).show(['k0', 'k1', 'k2', 'k3'], { from: 'rise', at: 0.9, stagger: 0.15 })],
      ['What does a field mean?', 'explain prints the documentation of a kind. Follow the dots to go deeper.', sh('$ kubectl explain pod.spec.containers\nKIND:       Pod\nVERSION:    v1\nFIELD: containers <[]Container>'), (s) => s.tag('k0', 'pod.spec.containers', 'info').send(['k0', 'you'], { color: 'green' })],
      ['The whole tree', 'Add --recursive to see every field name under one path, which helps when you forget the spelling.', sh('$ kubectl explain deployment.spec.strategy --recursive'), (s) => s.tag('k0', '').tag('k2', 'strategy', 'info')],
      ['It matches your cluster', 'The answers come from the cluster you are connected to, so they fit its version, including kinds that add-ons have added.', sh('$ kubectl api-versions'), (s) => s.tag('k2', '').send(['api', 'you'], { color: 'green' })],
    ],
    keep: [['kubectl api-resources', 'All kinds.'], ['kubectl explain KIND.field', 'Documentation for a field.']],
    q: ['You cannot remember how to spell a field in a Deployment. What do you run?', ['kubectl logs', 'kubectl explain deployment.spec --recursive', 'kubectl get nodes'], 1, 'explain lists the fields the API accepts.'],
  }),
};
