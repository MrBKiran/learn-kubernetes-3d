// Beyond the basics: tailoring manifests, teaching the API new kinds, and getting ready for real use.

import type { LessonDef } from '../engine/script';
import { file, harbour, lesson, onDeck, sh } from './kit';

export const lessons: Record<string, LessonDef> = {
  kustomize: lesson({
    summary: 'Kustomize builds variations of the same manifests without copying them. It is built into kubectl.',
    view: { az: 10, el: 30 },
    scene: (k) => {
      k.folder('base', 'base', { at: [-5.4, 0, 0], s: 1.5 });
      k.folder('dev', 'overlays/dev', { at: [-0.6, 0, -2.6], s: 1.2, paint: 'green' });
      k.folder('prod', 'overlays/prod', { at: [-0.6, 0, 2.6], s: 1.2, paint: 'orange' });
      k.doc('od', 'dev result', 'replicas: 1\nname: dev-web', { at: [4.4, 0, -2.6], w: 2.8, h: 1.3, size: 0.25, hidden: true });
      k.doc('op', 'prod result', 'replicas: 5\nname: prod-web', { at: [4.4, 0, 2.6], w: 2.8, h: 1.3, size: 0.25, hidden: true });
    },
    steps: [
      ['Nearly the same files', 'Testing and production need almost identical manifests, with small differences. Copies drift apart.', null, (s) => s.tag('base', 'shared manifests', 'info')],
      ['A base', 'A folder with the ordinary manifests and a kustomization.yaml that lists them.', file('base/kustomization.yaml', 'resources:\n- deployment.yaml\n- service.yaml', 1, 2, 3), (s) => s.tag('base', '').pulse('base')],
      ['Overlays', 'Each environment refers to the base and states only what differs.', file('overlays/prod/kustomization.yaml', 'resources:\n- ../../base\nnamePrefix: prod-\nreplicas:\n- name: web\n  count: 5\nimages:\n- name: nginx\n  newTag: "1.30"', 2, 3, 6), (s) => s.send(['base', 'dev'], { shape: 'sheet', color: 'white' }).send(['base', 'prod'], { shape: 'sheet', color: 'white', at: 0.3 })],
      ['See and apply', 'kubectl kustomize prints the result; apply -k creates it.', sh('$ kubectl kustomize overlays/prod\n$ kubectl apply -k overlays/prod\nservice/prod-web created\ndeployment.apps/prod-web created'), (s) => s.show(['od', 'op'], { from: 'rise', stagger: 0.3 })],
      ['Generated ConfigMaps', 'configMapGenerator adds a hash of the content to the name. Change the content and the name changes, so Pods roll over by themselves.', file('kustomization.yaml', 'configMapGenerator:\n- name: app\n  literals:\n  - LOG_LEVEL=debug', 1, 4), (s) => s.set('od', { text: 'ConfigMap\n  app-7f9h2c8k4d' })],
    ],
    keep: [['base and overlays', 'Shared files and differences.'], ['kubectl apply -k DIR', 'Build and apply.'], ['Generators', 'ConfigMaps and Secrets with hashed names.']],
    q: ['Which command applies a kustomization folder?', ['kubectl apply -f folder', 'kubectl apply -k folder', 'kubectl create folder'], 1, '-k tells kubectl to run Kustomize first.'],
  }),

  'custom-resources': lesson({
    summary: 'A CustomResourceDefinition adds a new kind to the API. Your objects then work with kubectl like built-in ones.',
    view: { az: 10, el: 30 },
    scene: (k) => {
      k.block('api', 'API server', { at: [0, 0, 0], w: 3, h: 1.4, d: 1.8, paint: 'blue' });
      k.doc('crd', 'CRD', 'kind: Backup\ngroup: demo.example.com', { at: [-5.4, 0.6, 0], w: 3.4, h: 1.4, size: 0.24, hidden: true });
      k.block('new', '/backups', { at: [0, 1.8, 0], w: 2, h: 0.5, d: 1.2, paint: 'plum', hidden: true });
      k.doc('cr', 'my-backup', 'schedule: nightly', { at: [5, 0.4, 0], w: 2.8, h: 1, size: 0.25, hidden: true });
      k.drum('etcd', 'etcd', { at: [0, 0, -3] });
    },
    steps: [
      ['The API can grow', 'The built-in kinds cover common needs. For your own concepts, you can add kinds without changing Kubernetes.', null, (s) => s.tag('api', 'knows Pods, Services…', 'info')],
      ['Define the kind', 'A CustomResourceDefinition names the kind, its group and versions, and a schema for its fields.', file('crd.yaml', 'apiVersion: apiextensions.k8s.io/v1\nkind: CustomResourceDefinition\nmetadata: {name: backups.demo.example.com}\nspec:\n  group: demo.example.com\n  scope: Namespaced\n  names: {kind: Backup, plural: backups}\n  versions: [ … with an openAPIV3Schema … ]', 5, 7, 8), (s) => s.tag('api', '').show('crd', { from: 'pop' }).send(['crd', 'api'], { shape: 'sheet', color: 'white', at: 0.4 }).show('new', { from: 'drop', at: 1.3 })],
      ['Create your object', 'Now a Backup is a thing: kubectl get, describe and delete work, and RBAC applies to it.', sh('$ kubectl apply -f my-backup.yaml\nbackup.demo.example.com/my-backup created\n$ kubectl get backups\nNAME        AGE\nmy-backup   4s'), (s) => s.show('cr', { from: 'pop' }).send(['cr', 'api'], { shape: 'sheet', color: 'white', at: 0.4 }).send(['api', 'etcd'], { at: 1.3, color: 'green' })],
      ['The schema checks it', 'A value of the wrong type is rejected, just as for built-in kinds.', sh('The Backup "x" is invalid: spec.keep: Invalid value: "string": spec.keep in body must be of type integer'), (s) => s.send(['cr', 'api'], { blocked: true }).tag('api', 'rejected', 'bad', { at: 0.9 })],
      ['Data, not behaviour', 'Creating a Backup object backs nothing up. Something has to watch these objects and act: a controller.', null, (s) => s.tag('api', '').tag('cr', 'just stored', 'warn')],
    ],
    keep: [['CRD', 'Defines a new kind.'], ['Custom resource', 'An object of that kind.'], ['Controller', 'Needed to make it do something.']],
    q: ['You create a custom resource and nothing happens in the cluster. Why?', ['No controller is watching that kind', 'Custom resources need a LoadBalancer', 'etcd rejects them'], 0, 'A CRD only teaches the API to store it.'],
  }),

  operators: lesson({
    summary: 'An operator is a controller for custom resources that carries out an application’s chores.',
    view: { az: 10, el: 34 },
    scene: (k) => {
      harbour(k, { tower: false });
      k.doc('cr', 'Database', 'replicas: 3\nbackups: nightly', { at: [1, 2.8, -3.4], w: 3, h: 1.4, size: 0.25, hidden: true });
      k.agent('op', 'operator', { at: [-6.4, 0, 0.6], paint: 'plum' });
      onDeck(k, 'd0', 'db-0', 'n1', 0, { paint: 'teal', hidden: true, spin: 1 });
      onDeck(k, 'd1', 'db-1', 'n1', 1, { paint: 'teal', hidden: true, spin: 1 });
      onDeck(k, 'd2', 'db-2', 'n2', 0, { paint: 'teal', hidden: true, spin: 1 });
      k.folder('bk', 'backups', { at: [9, 0, 0], s: 1.2 });
    },
    steps: [
      ['Know-how as software', 'Running a database takes knowledge: how to set up replicas, take backups, upgrade and fail over. An operator encodes it.', null, (s) => s.tag('op', 'a database expert', 'info')],
      ['You ask simply', 'You create one object of a custom kind that says what you want.', file('db.yaml', 'apiVersion: demo.example.com/v1\nkind: Database\nmetadata: {name: shop}\nspec:\n  replicas: 3\n  backups: nightly', 2, 5, 6), (s) => s.tag('op', '').show('cr', { from: 'pop' }).send(['cr', 'op'], { shape: 'sheet', color: 'white', at: 0.4 })],
      ['It builds everything', 'The operator creates the StatefulSet, Services, Secrets and settings.', sh('$ kubectl get statefulset,service,secret'), (s) => s.send(['op', 'n1']).send(['op', 'n2'], { at: 0.2 }).show(['d0', 'd1', 'd2'], { from: 'drop', at: 0.8, stagger: 0.4 })],
      ['And keeps looking after it', 'It takes the backups, and if the leader dies it promotes a replica. It is a control loop like any controller.', null, (s) => s.send(['d0', 'bk'], { shape: 'box', color: 'green' }).set('d0', { lamp: 'bad', spin: 0 }, { at: 1.4 }).tag('d1', 'new leader', 'good', { at: 2 })],
      ['Choose with care', 'Operators often get broad rights in your cluster. Install ones you trust, and check what they may do.', null, (s) => s.tag('d1', '').tag('op', 'check its permissions', 'warn')],
    ],
    keep: [['Operator', 'Custom resources plus a controller with domain knowledge.']],
    q: ['What is an operator?', ['A person on call', 'A controller that manages an application through custom resources', 'A type of node'], 1, 'It automates what a skilled operator would do by hand.'],
  }),

  finalizers: lesson({
    summary: 'A finalizer holds an object back from deletion until some cleanup is done.',
    view: { az: 10, el: 28 },
    scene: (k) => {
      k.node('n1', 'in the API', { at: [-1, 0, 0], w: 8, d: 4 });
      k.folder('obj', 'object', { at: [-2.4, 0, 0], s: 1.5 });
      k.icon('lock', 'lock', { at: [-2.4, 2.6, 0], s: 1.2, hidden: true });
      k.agent('c', 'controller', { at: [1.4, 0, 0.6] });
      k.server('ext', 'outside resource', { at: [6.6, 0, 0] });
    },
    steps: [
      ['Things outside the cluster', 'Some objects stand for something elsewhere, such as a cloud disk. Removing the object alone would leave that thing behind.', null, (s) => s.send(['obj', 'ext'], { color: 'plum' }).tag('obj', 'stands for it', 'info')],
      ['A marker in metadata', 'A finalizer is a name in metadata.finalizers that says: someone must do something first.', file('object.yaml', 'metadata:\n  finalizers:\n  - example.com/cleanup', 2, 3), (s) => s.tag('obj', '').show('lock', { from: 'drop' })],
      ['Delete waits', 'On delete, the object gets a deletionTimestamp and stays, shown as Terminating.', sh('$ kubectl delete configmap x\nconfigmap "x" deleted\n$ kubectl get configmap x -o yaml\n  deletionTimestamp: "2027-01-01T10:00:00Z"\n  finalizers: [example.com/cleanup]', 3), (s) => s.tag('obj', 'Terminating', 'warn').send(['obj', 'c'], { color: 'orange' })],
      ['Cleanup, then gone', 'The responsible controller cleans up and removes its finalizer. With none left, the object is deleted.', null, (s) => s.send(['c', 'ext'], { label: 'clean up', color: 'green' }).hide('ext', { at: 1 }).hide('lock', { at: 1.4 }).hide('obj', { at: 2 })],
      ['Stuck on Terminating', 'If that controller is gone, the object waits for ever. Removing a finalizer by hand frees it, but skips the cleanup, so find out why first.', sh('$ kubectl patch configmap x -p \'{"metadata":{"finalizers":null}}\' --type=merge'), (s) => s.show(['obj', 'lock'], {}).tag('obj', 'why is it stuck?', 'bad', { at: 0.5 })],
    ],
    keep: [['finalizers', 'Cleanup that must happen before deletion.'], ['deletionTimestamp', 'Deletion has been asked for.']],
    q: ['An object has been Terminating for an hour. What is a likely reason?', ['A finalizer whose controller is not doing its job', 'Your terminal is slow', 'The name is too long'], 0, 'Deletion waits until every finalizer is removed.'],
  }),

  'special-hardware': lesson({
    summary: 'Device plugins tell Kubernetes about hardware such as GPUs, so Pods can ask for it like CPU.',
    view: { az: 10, el: 34 },
    scene: (k) => {
      k.node('n1', 'node 1', { at: [-3.4, 0, 0], w: 5.6, d: 4 });
      k.node('n2', 'node 2 with GPUs', { at: [3.4, 0, 0], w: 5.6, d: 4 });
      k.chip('g1', 'GPU', { at: [2.4, 0, -0.8] });
      k.chip('g2', 'GPU', { at: [4.4, 0, -0.8] });
      k.pod('dp', 'device plugin', { at: [4.4, 0, 0.9], w: 1.7, paint: 'plum', spin: 1, hidden: true });
      k.pod('job', 'training', { at: [-8, 0, 0], w: 2, paint: 'orange', lamp: 'yellow', hidden: true });
    },
    steps: [
      ['Kubernetes sees CPU and memory', 'On its own it knows nothing about a graphics processor or a special network card.', null, (s) => s.tag(['g1', 'g2'], 'unseen', 'warn')],
      ['A device plugin', 'The hardware’s vendor supplies a plugin, often run as a DaemonSet. It reports the devices to the kubelet.', sh('$ kubectl describe node worker-2\nCapacity:\n  cpu:             16\n  nvidia.com/gpu:  2', 4), (s) => s.tag(['g1', 'g2'], '').show('dp', { from: 'drop' }).send(['g1', 'dp'], { at: 0.8, color: 'green' })],
      ['Ask for it', 'Put the device under limits. Only whole numbers, and a device is not shared between containers.', file('pod.yaml', 'resources:\n  limits:\n    nvidia.com/gpu: 1', 3), (s) => s.show('job', { from: 'drop' }).move('job', [2.4, 0, 0.9], { hop: 2.4, at: 0.7 }).set('job', { lamp: 'green', spin: 1 }, { at: 1.8 })],
      ['The newer way', 'Dynamic Resource Allocation lets Pods describe the kind of device they need and have one picked for them.', null, (s) => s.tag('g1', 'taken', 'info').tag('g2', 'free', 'good')],
    ],
    keep: [['Device plugin', 'Advertises hardware to the kubelet.'], ['vendor.example/name', 'How such a resource is named.']],
    q: ['How does a Pod ask for a GPU?', ['With a label', 'By naming the device resource under resources.limits', 'By running on the control plane'], 1, 'The plugin makes it a countable resource.'],
  }),

  'production-checklist': lesson({
    summary: 'What separates a demo from a service people rely on, gathered from the whole course.',
    view: { az: 12, el: 36 },
    scene: (k) => {
      harbour(k);
      [0, 1].forEach((i) => onDeck(k, `a${i}`, 'web', 'n1', i, { spin: 1 }));
      [0, 1].forEach((i) => onDeck(k, `b${i}`, 'web', 'n2', i, { spin: 1 }));
      k.beacon('svc', 'web', { at: [1, 0, -3.2] });
      k.drum('bk', 'backups', { at: [-6.8, 0, -3] });
      k.icon('lock', 'lock', { at: [-6.6, 4.4, -0.2], s: 1.1, hidden: true });
      k.icon('ok', 'check', { at: [1, 4, 0], s: 1.6, paint: 'green', hidden: true });
    },
    steps: [
      ['Survive failure', 'Several replicas, spread over nodes and zones, a PodDisruptionBudget, and a control plane without a single point of failure.', null, (s) => s.tag(['n1', 'n2'], 'replicas spread', 'good')],
      ['Tell the truth about needs', 'Requests and limits on everything, readiness and liveness probes, and clean shutdown on SIGTERM.', null, (s) => s.tag(['n1', 'n2'], '').tag(['a0', 'b0'], 'probes · requests', 'info')],
      ['Close the doors', 'RBAC with least privilege, Pod Security at restricted where you can, network policies, and Secrets encrypted at rest.', null, (s) => s.tag(['a0', 'b0'], '').show('lock', { from: 'drop' })],
      ['Keep it in files', 'Manifests in version control, applied the same way every time, with pinned image tags or digests rather than latest.', sh('image: registry.example.com/web:1.4.2\n# not: web:latest'), (s) => s.tag('svc', 'declared in Git', 'info')],
      ['See and recover', 'Collect logs and metrics, alert on symptoms, back up etcd and volume data, and rehearse the restore. Upgrade while your version is still supported.', null, (s) => s.tag('svc', '').tag('bk', 'tested restore', 'good').show('ok', { from: 'pop', at: 0.6 })],
    ],
    keep: [['Replicas and budgets', 'For availability.'], ['Requests, probes', 'For honest behaviour.'], ['RBAC, policies', 'For safety.'], ['Backups, monitoring', 'For recovery.']],
    q: ['Why pin an image version instead of using latest?', ['latest is slower', 'So you know what runs and every Pod gets the same thing', 'latest is not allowed'], 1, 'A fixed tag or digest makes deployments repeatable.'],
  }),
};
