// Storage: where files live, what survives, and how a Pod asks for a disk.

import type { LessonDef } from '../engine/script';
import { file, lesson, sh } from './kit';

export const lessons: Record<string, LessonDef> = {
  volumes: lesson({
    summary: 'A container’s own files vanish when it is restarted. A volume is a folder that outlives the container.',
    view: { az: 10, el: 30 },
    scene: (k) => {
      k.node('n1', 'node 1', { at: [0, 0, 0], w: 10, d: 4.4 });
      k.pod('p', 'app', { at: [0, 0, -0.4], w: 2.8, h: 1.7, d: 1.9, spin: 1 });
      k.file('own', 'notes.txt', { at: [-3.4, 0, 0], w: 1.3, h: 1.6 });
      k.drum('vol', 'volume', { at: [3.4, 0, 0], hidden: true });
      k.file('kept', 'notes.txt', { at: [3.4, 1.7, 0], w: 1.1, h: 1.3, hidden: true });
    },
    steps: [
      ['Files inside a container', 'What a program writes goes into the container’s own file system, on top of the image.', sh('$ kubectl exec app -- sh -c "echo hi > /tmp/notes.txt"'), (s) => s.send(['p', 'own'], { shape: 'sheet', color: 'white' })],
      ['A restart wipes them', 'When the container is restarted it starts from the image again, clean. The file is gone.', sh('$ kubectl exec app -- cat /tmp/notes.txt\ncat: can\'t open \'/tmp/notes.txt\': No such file or directory', 1), (s) => s.set('p', { lamp: 'bad', spin: 0 }).hide('own', { at: 0.6 }).set('p', { lamp: 'green', spin: 1 }, { at: 1.3 }).tag('p', 'Restarted, empty', 'bad', { at: 1.3 })],
      ['A volume', 'A volume is a folder made available to the containers of a Pod. It is declared on the Pod and mounted at a path.', file('pod.yaml', 'spec:\n  volumes:\n  - name: data\n    emptyDir: {}\n  containers:\n  - name: app\n    volumeMounts:\n    - name: data\n      mountPath: /data', 2, 3, 4, 9), (s) => s.tag('p', '').show('vol', { from: 'rise' }).send(['p', 'vol'], { at: 0.7, color: 'green' })],
      ['It survives restarts', 'Files in a volume are still there after the container restarts. How much longer they last depends on the kind of volume.', sh('$ kubectl exec app -- cat /data/notes.txt\nhi'), (s) => s.show('kept', { from: 'drop' }).set('p', { lamp: 'bad', spin: 0 }, { at: 0.9 }).set('p', { lamp: 'green', spin: 1 }, { at: 1.8 }).tag('vol', 'Still there', 'good', { at: 1.8 })],
    ],
    keep: [['Ephemeral', 'Gone when the container or Pod goes.'], ['volumes', 'Declared on the Pod.'], ['volumeMounts', 'Where a container sees them.']],
    q: ['A container writes to its own file system and is restarted. What happens to the file?', ['It stays', 'It is lost', 'It moves to etcd'], 1, 'A restarted container begins with a clean file system.'],
  }),

  'emptydir-and-hostpath': lesson({
    summary: 'emptyDir is scratch space that lives as long as the Pod. hostPath reaches into the node’s own disk, which is risky.',
    view: { az: 10, el: 30 },
    scene: (k) => {
      k.node('n1', 'node 1', { at: [-3.4, 0, 0], w: 6, d: 4.4 });
      k.node('n2', 'node 2', { at: [3.8, 0, 0], w: 6, d: 4.4 });
      k.pod('p', 'app', { at: [-4.4, 0, -0.4], w: 2.2, h: 1.5, d: 1.7, spin: 1 });
      k.drum('e', 'emptyDir', { at: [-2, 0, 0.8] });
      k.folder('h', '/var/log', { at: [-1.6, 0, -1.4], s: 1, paint: 'plum', hidden: true });
      k.pod('p2', 'app', { at: [3.4, 0, -0.4], w: 2.2, h: 1.5, d: 1.7, spin: 1, hidden: true });
      k.drum('e2', 'emptyDir', { at: [5.8, 0, 0.8], hidden: true });
    },
    steps: [
      ['emptyDir', 'Created empty when the Pod is put on a node. All containers of the Pod can use it, and it survives their restarts.', file('pod.yaml', 'volumes:\n- name: cache\n  emptyDir:\n    sizeLimit: 500Mi', 3, 4), (s) => s.send(['p', 'e'], { color: 'green' }).tag('e', 'scratch space', 'info')],
      ['Gone with the Pod', 'Delete the Pod and the folder is deleted too. A replacement Pod starts with a new empty one.', sh('$ kubectl delete pod app'), (s) => s.tag('e', '').hide(['p', 'e']).show(['p2', 'e2'], { from: 'drop', at: 0.9 }).tag('e2', 'empty again', 'warn', { at: 1.5 })],
      ['In memory', 'With medium: Memory it is kept in RAM: fast, cleared at reboot, and counted against the container’s memory.', file('pod.yaml', 'volumes:\n- name: fast\n  emptyDir:\n    medium: Memory', 4), (s) => s.tag('e2', 'in RAM', 'info')],
      ['hostPath', 'Mounts a file or folder of the node itself. Useful for agents that must read node logs.', file('pod.yaml', 'volumes:\n- name: logs\n  hostPath:\n    path: /var/log\n    type: Directory', 3, 4), (s) => s.tag('e2', '').show(['p'], {}).show('h', { from: 'rise' }).send(['h', 'p'], { at: 0.7, color: 'plum' })],
      ['Why to avoid it', 'The data stays on that one node, and a Pod with access to the node’s files can do great harm. Security policies often forbid it.', null, (s) => s.tag('h', 'Node’s own files', 'bad')],
    ],
    keep: [['emptyDir', 'Lives as long as the Pod.'], ['hostPath', 'A path on the node. Avoid unless you must.']],
    q: ['A Pod with an emptyDir is deleted. What happens to the data?', ['It is deleted with the Pod', 'It moves to the next Pod', 'It stays on the node for you'], 0, 'emptyDir shares the Pod’s lifetime.'],
  }),

  'persistent-volumes': lesson({
    summary: 'A PersistentVolumeClaim asks for storage; a PersistentVolume is the storage. The Pod only names the claim.',
    view: { az: 10, el: 30 },
    scene: (k) => {
      k.drum('pv', 'PersistentVolume', { at: [-5, 0, -1.4], hidden: true });
      k.doc('pvc', 'claim: data', 'size: 1Gi\nReadWriteOnce', { at: [-1.6, 0.4, 1], w: 2.8, h: 1.4, size: 0.25, hidden: true });
      k.node('n1', 'node 1', { at: [3.6, 0, 0], w: 6.4, d: 4 });
      k.pod('p', 'db', { at: [3.6, 0, 0], w: 2.4, h: 1.6, d: 1.8, paint: 'teal', spin: 1, hidden: true });
      k.wire('b', 'pvc', ['pv', 'top'], { paint: 'yellow', arc: 1, r: 0.04, hidden: true });
    },
    steps: [
      ['Storage with a life of its own', 'Some data must outlive any Pod. Kubernetes handles it with two objects, so that apps need not know what kind of disk is behind.', null, (s) => s.tag('n1', '')],
      ['The claim', 'You write a claim: how much space, and how it will be accessed.', file('pvc.yaml', 'apiVersion: v1\nkind: PersistentVolumeClaim\nmetadata:\n  name: data\nspec:\n  accessModes: [ReadWriteOnce]\n  resources:\n    requests:\n      storage: 1Gi', 2, 6, 9), (s) => s.show('pvc', { from: 'pop' })],
      ['The volume', 'A PersistentVolume is a real piece of storage. It is made by an administrator or, more often, created on demand. The claim is then Bound to it.', sh('$ kubectl get pvc\nNAME   STATUS   VOLUME          CAPACITY\ndata   Bound    pvc-9a3f1c7e…   1Gi'), (s) => s.show('pv', { from: 'drop' }).show('b', { at: 0.9 }).tag('pvc', 'Bound', 'good', { at: 1 })],
      ['The Pod uses the claim', 'The Pod names the claim, not the disk.', file('pod.yaml', 'spec:\n  volumes:\n  - name: data\n    persistentVolumeClaim:\n      claimName: data\n  containers:\n  - name: db\n    volumeMounts:\n    - {name: data, mountPath: /var/lib/data}', 4, 5), (s) => s.tag('pvc', '').show('p', { from: 'drop' }).send(['pvc', 'p'], { at: 0.9, color: 'green' })],
      ['The data stays', 'Delete the Pod and make a new one with the same claim. It finds the same files.', sh('$ kubectl delete pod db\n$ kubectl apply -f pod.yaml\n$ kubectl exec db -- ls /var/lib/data\nrecords.db'), (s) => s.hide('p').tag('pv', 'Data safe', 'good').show('p', { from: 'drop', at: 1.2 }).send(['pv', 'p'], { at: 1.9, color: 'green' })],
    ],
    keep: [['PersistentVolume (PV)', 'A piece of storage in the cluster.'], ['PersistentVolumeClaim (PVC)', 'A request for storage.'], ['Bound', 'The claim has its volume.']],
    q: ['Which object does a Pod refer to?', ['The PersistentVolume', 'The PersistentVolumeClaim', 'The disk’s serial number'], 1, 'The claim keeps the Pod independent of where storage comes from.'],
  }),

  'storage-classes': lesson({
    summary: 'A StorageClass says how volumes are made on demand. One of them can be the default.',
    view: { az: 10, el: 30 },
    scene: (k) => {
      k.block('std', 'class: standard', { at: [-2, 1.4, -2], w: 3, h: 0.8, d: 1.2, paint: 'blue' });
      k.block('fast', 'class: fast-ssd', { at: [2, 1.4, -2], w: 3, h: 0.8, d: 1.2, paint: 'orange' });
      k.doc('pvc', 'claim', 'size: 5Gi\nclass: fast-ssd', { at: [-5.6, 0.2, 1], w: 2.8, h: 1.3, size: 0.25 });
      k.drum('d', '5Gi disk', { at: [4.4, 0, 1], hidden: true });
      k.pod('p', 'db', { at: [0, 0, 2], w: 2.2, h: 1.5, d: 1.7, paint: 'teal', hidden: true });
    },
    steps: [
      ['Kinds of storage', 'Clusters often offer several: cheap and slow, fast and costly, backed up or not. Each is described by a StorageClass.', sh('$ kubectl get storageclass\nNAME                 PROVISIONER             RECLAIMPOLICY   VOLUMEBINDINGMODE\nstandard (default)   rancher.io/local-path   Delete          WaitForFirstConsumer'), (s) => s.tag('std', 'default', 'info')],
      ['A claim picks one', 'Name the class in storageClassName. Leave it out and the default class is used.', file('pvc.yaml', 'spec:\n  storageClassName: fast-ssd\n  accessModes: [ReadWriteOnce]\n  resources:\n    requests:\n      storage: 5Gi', 2), (s) => s.tag('std', '').send(['pvc', 'fast'], { shape: 'sheet', color: 'white' })],
      ['Waiting for a Pod', 'With WaitForFirstConsumer the disk is not made until a Pod uses the claim, so that it is created where that Pod can reach it.', sh('$ kubectl get pvc\nNAME   STATUS    STORAGECLASS\ndata   Pending   standard'), (s) => s.tag('pvc', 'Pending: no Pod yet', 'warn')],
      ['Made on demand', 'The class’s provisioner creates a volume of the right size and binds it. Nobody had to prepare disks in advance.', null, (s) => s.show('p', { from: 'drop' }).send(['p', 'fast'], { at: 0.6 }).show('d', { from: 'drop', at: 1.5 }).tag('pvc', 'Bound', 'good', { at: 1.9 }).send(['d', 'p'], { at: 2.1, color: 'green' })],
      ['Growing a claim', 'If the class sets allowVolumeExpansion, raise the size in the claim and the volume grows. Volumes cannot be shrunk.', sh('$ kubectl patch pvc data -p \'{"spec":{"resources":{"requests":{"storage":"10Gi"}}}}\''), (s) => s.tag('pvc', '').set('d', { text: '10Gi disk' }).pulse('d')],
    ],
    keep: [['StorageClass', 'A kind of storage and how to create it.'], ['provisioner', 'What makes the volumes.'], ['WaitForFirstConsumer', 'Create the volume when a Pod needs it.']],
    q: ['A claim stays Pending and the class says WaitForFirstConsumer. What is probably missing?', ['A Pod that uses the claim', 'A Service', 'A ConfigMap'], 0, 'The volume is only provisioned when a Pod needs it.'],
  }),

  'reclaim-and-access': lesson({
    summary: 'Access modes say who may mount a volume at once. The reclaim policy says what happens to it when the claim is deleted.',
    view: { az: 10, el: 32 },
    scene: (k) => {
      k.node('n1', 'node 1', { at: [-3.8, 0, 1], w: 5.4, d: 3.4 });
      k.node('n2', 'node 2', { at: [3.8, 0, 1], w: 5.4, d: 3.4 });
      k.pod('a', 'writer', { at: [-3.8, 0, 1], w: 2, h: 1.4, d: 1.5 });
      k.pod('b', 'writer', { at: [3.8, 0, 1], w: 2, h: 1.4, d: 1.5, hidden: true });
      k.drum('v', 'volume', { at: [0, 0, -2.6] });
      k.doc('c', 'claim', 'data', { at: [-4.4, 0.4, -2.6], w: 2, h: 0.9, size: 0.26 });
    },
    steps: [
      ['ReadWriteOnce', 'One node may mount it for reading and writing. Several Pods on that node can share it. Most disks work this way.', sh('accessModes: [ReadWriteOnce]'), (s) => s.send(['a', 'v'], { color: 'green' }).show('b', { from: 'drop' }).send(['b', 'v'], { at: 0.9, blocked: true }).tag('b', 'other node: no', 'bad', { at: 1.6 })],
      ['The other modes', 'ReadWriteMany lets many nodes write, ReadOnlyMany lets many read, and ReadWriteOncePod allows a single Pod. What is possible depends on the storage.', sh('accessModes: [ReadWriteMany]'), (s) => s.tag('b', '').send(['a', 'v'], { color: 'green' }).send(['b', 'v'], { color: 'green', at: 0.3 }).tag('v', 'shared file storage', 'info')],
      ['Delete', 'With reclaim policy Delete, removing the claim removes the volume and its data. It is the usual setting for volumes made on demand.', sh('$ kubectl delete pvc data\npersistentvolumeclaim "data" deleted from default namespace\n$ kubectl get pv\nNo resources found'), (s) => s.tag('v', '').hide(['a', 'b']).hide('c').hide('v', { at: 0.8 })],
      ['Retain', 'With Retain the volume and data are kept, in state Released, for an administrator to recover or remove by hand.', sh('$ kubectl get pv\nNAME      RECLAIM POLICY   STATUS\npv-data   Retain           Released'), (s) => s.show('v', { from: 'drop' }).tag('v', 'Released, data kept', 'warn', { at: 0.8 })],
      ['In use protection', 'A claim that a Pod is still using is not removed at once: it stays Terminating until the Pod is gone.', sh('$ kubectl delete pvc data\n$ kubectl get pvc\ndata   Terminating'), (s) => s.tag('v', '').show(['a', 'c'], {}).tag('c', 'Terminating', 'warn', { at: 0.5 })],
    ],
    keep: [['RWO, ROX, RWX, RWOP', 'The four access modes.'], ['Delete or Retain', 'What happens to the volume afterwards.']],
    q: ['Which reclaim policy keeps the data when its claim is deleted?', ['Delete', 'Retain', 'Recycle'], 1, 'Retain leaves the volume for you to handle. Recycle is deprecated.'],
  }),

  'stateful-storage': lesson({
    summary: 'A StatefulSet gives every replica its own claim, and reconnects it to the same Pod name again and again.',
    view: { az: 10, el: 32 },
    scene: (k) => {
      k.node('n1', 'node 1', { at: [-3.4, 0, 0.8], w: 5.6, d: 3.6 });
      k.node('n2', 'node 2', { at: [3.4, 0, 0.8], w: 5.6, d: 3.6 });
      k.pod('p0', 'db-0', { at: [-3.4, 0, 0.8], w: 2, h: 1.4, d: 1.5, paint: 'teal', spin: 1 });
      k.pod('p1', 'db-1', { at: [3.4, 0, 0.8], w: 2, h: 1.4, d: 1.5, paint: 'teal', spin: 1 });
      k.drum('d0', 'data-db-0', { at: [-3.4, 0, -2.8] });
      k.drum('d1', 'data-db-1', { at: [3.4, 0, -2.8] });
      k.wire('w0', ['p0', 'top'], ['d0', 'top'], { paint: 'yellow', arc: 1.2, r: 0.035 });
      k.wire('w1', ['p1', 'top'], ['d1', 'top'], { paint: 'yellow', arc: 1.2, r: 0.035 });
    },
    steps: [
      ['One template, many claims', 'volumeClaimTemplates makes a claim for each Pod, named after the template and the Pod.', sh('$ kubectl get pvc\nNAME        STATUS   CAPACITY\ndata-db-0   Bound    1Gi\ndata-db-1   Bound    1Gi'), (s) => s.tag(['d0', 'd1'], 'its own', 'info')],
      ['Pods swap nothing', 'db-1 is deleted. Its disk stays where it is.', sh('$ kubectl delete pod db-1'), (s) => s.tag(['d0', 'd1'], '').hide(['p1', 'w1']).tag('d1', 'waiting for db-1', 'warn')],
      ['The same disk again', 'The replacement is also called db-1, so it gets claim data-db-1 and sees the same data.', sh('$ kubectl exec db-1 -- cat /var/lib/data/id\ndb-1'), (s) => s.show('p1', { from: 'drop' }).show('w1', { at: 0.8 }).tag('d1', 'reconnected', 'good', { at: 0.9 })],
      ['What it does not do', 'Kubernetes keeps names and disks stable. Copying data between replicas, choosing a leader and taking backups are the database’s job, or an operator’s.', null, (s) => s.tag('d1', '').send(['p0', 'p1'], { label: 'replication: the app’s job', color: 'plum' })],
    ],
    keep: [['volumeClaimTemplates', 'One claim per replica.'], ['Stable identity', 'Same name, same claim.']],
    q: ['Does a StatefulSet copy data from db-0 to db-1 for you?', ['Yes', 'No: replication is up to the application or an operator', 'Only for claims over 1Gi'], 1, 'It provides stable identity and storage, not replication.'],
  }),

  'volume-snapshots': lesson({
    summary: 'A VolumeSnapshot captures a volume at one moment, and a new claim can start from it.',
    view: { az: 10, el: 30 },
    scene: (k) => {
      k.drum('v', 'data', { at: [-4.6, 0, 0] });
      k.file('snap', 'snapshot', { at: [-0.4, 0, -1.6], w: 1.6, h: 2, hidden: true });
      k.drum('v2', 'data-restored', { at: [4.4, 0, 0], hidden: true });
      k.icon('warn', 'cross', { at: [-4.6, 2.6, 0], s: 1.2, paint: 'red', hidden: true });
    },
    steps: [
      ['An add-on', 'Snapshots are not built into every cluster: they need a storage driver that supports them, plus their definitions and controller.', sh('$ kubectl api-resources | grep snapshot\nvolumesnapshots   vs   snapshot.storage.k8s.io/v1   true   VolumeSnapshot'), (s) => s.tag('v', 'needs a CSI driver', 'info')],
      ['Take one', 'Ask for a snapshot of a claim.', file('snap.yaml', 'apiVersion: snapshot.storage.k8s.io/v1\nkind: VolumeSnapshot\nmetadata:\n  name: before-upgrade\nspec:\n  source:\n    persistentVolumeClaimName: data', 2, 7), (s) => s.tag('v', '').show('snap', { from: 'rise' }).send(['v', 'snap'], { shape: 'box', color: 'green' })],
      ['Something goes wrong', 'An upgrade damages the data.', null, (s) => s.show('warn', { from: 'pop' }).tag('v', 'damaged', 'bad')],
      ['Restore into a new claim', 'A new claim names the snapshot as its data source and starts with that content.', file('pvc.yaml', 'kind: PersistentVolumeClaim\nmetadata:\n  name: data-restored\nspec:\n  dataSource:\n    name: before-upgrade\n    kind: VolumeSnapshot\n    apiGroup: snapshot.storage.k8s.io', 5, 6, 7), (s) => s.show('v2', { from: 'drop' }).send(['snap', 'v2'], { at: 0.8, shape: 'box', color: 'green' }).tag('v2', 'as before', 'good', { at: 1.8 })],
      ['Still plan backups', 'A snapshot often lives in the same storage system as the volume. Keep real backups somewhere else.', null, (s) => s.hide('warn').tag('snap', 'not a full backup', 'warn')],
    ],
    keep: [['VolumeSnapshot', 'A point-in-time copy of a claim.'], ['dataSource', 'Start a claim from a snapshot.']],
    q: ['What do you need for VolumeSnapshots to work?', ['Nothing, every cluster has them', 'A CSI driver that supports snapshots, plus the snapshot definitions and controller', 'A LoadBalancer'], 1, 'They are custom resources served by add-ons.'],
  }),
};
