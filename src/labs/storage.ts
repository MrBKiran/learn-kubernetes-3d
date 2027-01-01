import type { Lab } from '.';
import { all, get, gone, list, need, podReady, podYaml, said, tried } from './help';

const PVC = (cls = '') => `apiVersion: v1
kind: PersistentVolumeClaim
metadata:
  name: data
spec:
${cls}  accessModes: ["ReadWriteOnce"]
  resources:
    requests:
      storage: 1Gi
`;
const DB = podYaml('db', 'nginx', '  volumes:\n  - name: data\n    persistentVolumeClaim:\n      claimName: data\n', '    volumeMounts:\n    - {name: data, mountPath: /data}\n');

export const labs: Lab[] = [
  {
    id: 'emptydir-and-hostpath',
    intro: 'Write into an emptyDir and see how long it lasts.',
    files: { 'app.yaml': podYaml('app', 'nginx', '  volumes:\n  - name: cache\n    emptyDir: {}\n', '    volumeMounts:\n    - {name: cache, mountPath: /cache}\n') },
    setup: ['kubectl apply -f app.yaml'],
    tasks: [
      { do: 'Write a file into /cache and read it back.', hint: "kubectl exec app -- sh -c 'echo hi > /cache/f', then kubectl exec app -- cat /cache/f", answer: "kubectl exec app -- sh -c 'echo hi > /cache/f'\nkubectl exec app -- cat /cache/f", check: (t) => said(t, /^kubectl exec app .*cat \/cache/, /hi/, 'Read the file you wrote.') },
      { do: 'Delete the Pod, create it again and look in /cache.', hint: 'kubectl delete pod app, kubectl apply -f app.yaml, kubectl exec app -- ls /cache', answer: 'kubectl delete pod app\nkubectl apply -f app.yaml\nsleep 5\nkubectl exec app -- ls /cache', check: (t) => all(tried(t, /^kubectl delete (pods?|po)[ /]app/, 'Delete the Pod.'), need(t.ran.some((r) => /ls \/cache/.test(r.line) && !r.code && !/\bf\b/.test(r.out)), 'List /cache in the new Pod.')), after: 'Empty again: the folder belonged to the old Pod.' },
    ],
  },
  {
    id: 'persistent-volumes',
    intro: 'Give a Pod storage that outlives it.',
    files: { 'pvc.yaml': PVC(), 'db.yaml': DB },
    tasks: [
      { do: 'Create the claim, then the Pod that uses it.', hint: 'kubectl apply -f pvc.yaml -f db.yaml', answer: 'kubectl apply -f pvc.yaml -f db.yaml', check: (t) => all(need(get(t, 'PersistentVolumeClaim', 'data')?.status?.phase === 'Bound', 'The claim is not Bound yet.'), podReady(t, 'db')) },
      { do: 'Find the volume that was made for the claim.', hint: 'kubectl get pv', answer: 'kubectl get pv', check: (t) => said(t, /^kubectl get (pv|persistentvolumes?)\b/, /default\/data/, 'Use kubectl get pv.') },
      { do: 'Write a file in /data, replace the Pod, and read the file in the new one.', hint: "kubectl exec db -- sh -c 'echo kept > /data/f', kubectl delete pod db, kubectl apply -f db.yaml, kubectl exec db -- cat /data/f", answer: "kubectl exec db -- sh -c 'echo kept > /data/f'\nkubectl delete pod db\nkubectl apply -f db.yaml\nsleep 8\nkubectl exec db -- cat /data/f", check: (t) => all(tried(t, /^kubectl delete (pods?|po)[ /]db/, 'Delete the Pod.'), said(t, /^kubectl exec db .*cat \/data/, /kept/, 'Read the file in the new Pod.')) },
    ],
  },
  {
    id: 'storage-classes',
    intro: 'This cluster has one StorageClass. A claim waits until a Pod wants it.',
    files: { 'pvc.yaml': PVC(), 'db.yaml': DB },
    tasks: [
      { do: 'List the StorageClasses.', hint: 'kubectl get storageclass', answer: 'kubectl get storageclass', check: (t) => said(t, /^kubectl get (sc|storageclass(es)?)\b/, /standard/, 'Use kubectl get storageclass.') },
      { do: 'Create the claim and look at its status.', hint: 'kubectl apply -f pvc.yaml, then kubectl get pvc', answer: 'kubectl apply -f pvc.yaml\nkubectl get pvc', check: (t) => said(t, /^kubectl get (pvc|persistentvolumeclaims?)\b/, /Pending/, 'Apply the claim and list it.') },
      { do: 'Create the Pod, and the claim gets its volume.', hint: 'kubectl apply -f db.yaml, then kubectl get pvc', answer: 'kubectl apply -f db.yaml\nsleep 5\nkubectl get pvc', check: (t) => said(t, /^kubectl get (pvc|persistentvolumeclaims?)\b/, /Bound/, 'Apply the Pod, then list the claim again.') },
    ],
  },
  {
    id: 'reclaim-and-access',
    intro: 'Delete a claim and see what happens to its volume.',
    files: { 'pvc.yaml': PVC(), 'db.yaml': DB },
    setup: ['kubectl apply -f pvc.yaml -f db.yaml'],
    tasks: [
      { do: 'Try to delete the claim while the Pod uses it, without waiting, and look at its status.', hint: 'kubectl delete pvc data --wait=false, then kubectl get pvc', answer: 'kubectl delete pvc data --wait=false\nkubectl get pvc', check: (t) => said(t, /^kubectl get (pvc|persistentvolumeclaims?)\b/, /Terminating/, 'Delete with --wait=false and list the claims.') },
      { do: 'Delete the Pod. Then the claim and its volume go.', hint: 'kubectl delete pod db, then kubectl get pv', answer: 'kubectl delete pod db\nsleep 5\nkubectl get pv', check: (t) => all(gone(t, 'PersistentVolumeClaim', 'data'), need(!list(t, 'PersistentVolume').length, 'The volume is still there.'), tried(t, /^kubectl get (pv|persistentvolumes?)\b/, 'Check with kubectl get pv.')), after: 'The reclaim policy was Delete.' },
    ],
  },
  {
    id: 'stateful-storage',
    intro: 'Each replica of a StatefulSet keeps its own data.',
    files: {
      'db.yaml': 'apiVersion: apps/v1\nkind: StatefulSet\nmetadata:\n  name: db\nspec:\n  serviceName: db\n  replicas: 2\n  selector:\n    matchLabels: {app: db}\n  template:\n    metadata:\n      labels: {app: db}\n    spec:\n      containers:\n      - name: db\n        image: nginx\n        volumeMounts:\n        - {name: data, mountPath: /data}\n  volumeClaimTemplates:\n  - metadata: {name: data}\n    spec:\n      accessModes: ["ReadWriteOnce"]\n      resources:\n        requests: {storage: 1Gi}\n',
    },
    setup: ['kubectl apply -f db.yaml'],
    tasks: [
      { do: 'Write each Pod’s own name into /data/id.', hint: "kubectl exec db-0 -- sh -c 'hostname > /data/id' and the same for db-1", answer: "sleep 15\nkubectl exec db-0 -- sh -c 'hostname > /data/id'\nkubectl exec db-1 -- sh -c 'hostname > /data/id'", check: (t) => need(t.ran.filter((r) => /exec db-[01] .*\/data\/id/.test(r.line) && !r.code).length >= 2, 'Write the file in db-0 and in db-1.') },
      { do: 'Delete db-1 and read the file in its replacement.', hint: 'kubectl delete pod db-1, wait, kubectl exec db-1 -- cat /data/id', answer: 'kubectl delete pod db-1\nsleep 10\nkubectl exec db-1 -- cat /data/id', check: (t) => all(tried(t, /^kubectl delete (pods?|po)[ /]db-1/, 'Delete db-1.'), said(t, /^kubectl exec db-1 .*cat \/data\/id/, /db-1/, 'Read the file in the new db-1.')) },
    ],
  },
];
