// Workloads: the controllers that run your Pods, and which one to reach for.

import type { LessonDef } from '../engine/script';
import { file, harbour, lesson, onDeck, sh, slot } from './kit';

export const lessons: Record<string, LessonDef> = {
  replicasets: lesson({
    summary: 'A ReplicaSet keeps a set number of matching Pods running. A Deployment makes them for you.',
    view: { az: 10, el: 34 },
    scene: (k) => {
      harbour(k, { tower: false });
      [0, 1].forEach((i) => onDeck(k, `p${i}`, 'app=web', 'n1', i, { spin: 1 }));
      onDeck(k, 'p2', 'app=web', 'n2', 0, { spin: 1 });
      onDeck(k, 'p3', 'app=web', 'n2', 1, { spin: 1, hidden: true });
      onDeck(k, 'x', 'app=web', 'n2', 2, { spin: 1, hidden: true, paint: 'orange' });
      k.agent('rs', 'ReplicaSet', { at: [-6.4, 0, 0.6], paint: 'teal' });
    },
    steps: [
      ['A number, a selector, a template', 'A ReplicaSet is defined by how many Pods it wants, which Pods count as its own, and what a new one should look like.', file('rs.yaml', 'kind: ReplicaSet\nspec:\n  replicas: 3\n  selector:\n    matchLabels:\n      app: web\n  template:\n    metadata:\n      labels:\n        app: web', 3, 4, 7), (s) => s.tag('rs', 'wants 3', 'info')],
      ['It replaces what is missing', 'When a Pod is deleted or lost, it creates another from the template.', sh('$ kubectl delete pod web-4kq2x\n$ kubectl get rs\nNAME   DESIRED   CURRENT   READY\nweb    3         3         3'), (s) => s.hide('p1').send(['rs', 'n2'], { at: 0.3, label: 'one more' }).show('p3', { from: 'drop', at: 1.1 })],
      ['It removes what is too much', 'A stray Pod with the same labels and no owner is taken in. Now there are four, so one has to go.', sh('$ kubectl run x --image=nginx -l app=web\npod/x created\n$ kubectl get pods\nx   0/1   Terminating'), (s) => s.show('x', { from: 'drop' }).tag('x', 'Matches the selector', 'warn', { at: 0.7 }).hide('x', { at: 2.2 })],
      ['Let a Deployment manage it', 'You rarely write a ReplicaSet yourself. A Deployment creates one and adds updates and rollbacks on top.', sh('$ kubectl get rs\nNAME             DESIRED   CURRENT   READY\nweb-7d6dcd8b9b   3         3         3'), (s) => s.tag('rs', 'made by a Deployment', 'good')],
    ],
    keep: [['ReplicaSet', 'Keeps N Pods that match a selector.'], ['template', 'The pattern for new Pods.'], ['Do not edit a Deployment’s ReplicaSets', 'Change the Deployment instead.']],
    q: ['A ReplicaSet wants 3 Pods and finds 4 that match. What happens?', ['It raises its number to 4', 'It deletes one', 'It stops working'], 1, 'The desired number is what counts.'],
  }),

  deployments: lesson({
    summary: 'A Deployment owns ReplicaSets, one per version of the Pod template, and moves Pods between them.',
    view: { az: 8, el: 30 },
    scene: (k) => {
      k.doc('dep', 'Deployment web', 'replicas: 3', { at: [0, 3.2, -2], w: 3, h: 1, size: 0.25 });
      k.node('a', 'ReplicaSet web-7d6d (v1)', { at: [-3.6, 0, 0], w: 6, d: 3.6 });
      k.node('b', 'ReplicaSet web-9f2c (v2)', { at: [3.6, 0, 0], w: 6, d: 3.6, hidden: true });
      [0, 1, 2].forEach((i) => {
        k.pod(`a${i}`, 'v1', { at: [-5.2 + i * 1.6, 0, 0], w: 1.3, spin: 1 });
        k.pod(`b${i}`, 'v2', { at: [2 + i * 1.6, 0, 0], w: 1.3, paint: 'green', spin: 1, hidden: true });
      });
    },
    steps: [
      ['Three layers', 'You manage the Deployment. It manages a ReplicaSet, and the ReplicaSet manages the Pods.', sh('$ kubectl get deployment,replicaset,pod\ndeployment.apps/web          3/3\nreplicaset.apps/web-7d6d     3  3  3\npod/web-7d6d-4kq2x           1/1'), (s) => s.send(['dep', 'a'], { shape: 'sheet', color: 'white' })],
      ['A template change', 'Change anything under template, such as the image, and the Deployment makes a new ReplicaSet. Changing only replicas does not.', sh('$ kubectl set image deployment/web nginx=nginx:1.30'), (s) => s.set('dep', { text: 'replicas: 3\nimage: nginx:1.30' }).show('b', { from: 'rise' })],
      ['Pods move across', 'The new ReplicaSet is scaled up while the old one is scaled down.', sh('$ kubectl get rs\nNAME       DESIRED   CURRENT   READY\nweb-9f2c   2         2         2\nweb-7d6d   1         1         1'), (s) => s.show('b0', { from: 'drop' }).hide('a0', { at: 0.8 }).show('b1', { from: 'drop', at: 1.4 }).hide('a1', { at: 2.2 }).show('b2', { from: 'drop', at: 2.8 }).hide('a2', { at: 3.6 })],
      ['The old one is kept', 'The old ReplicaSet stays with zero Pods, ready for a rollback. Ten old versions are kept by default (revisionHistoryLimit).', sh('$ kubectl get rs\nweb-9f2c   3   3   3\nweb-7d6d   0   0   0'), (s) => s.set('a', { o: 0.45 }).tag('a', '0 Pods, kept for rollback', 'plain')],
    ],
    keep: [['Deployment', 'Manages ReplicaSets and updates.'], ['pod-template-hash', 'The label that keeps each version’s Pods apart.'], ['revisionHistoryLimit', 'How many old versions to keep.']],
    q: ['Which change makes a Deployment create a new ReplicaSet?', ['Changing the number of replicas', 'Changing the image in the Pod template', 'Adding an annotation to the Deployment'], 1, 'Only changes to the Pod template make a new version.'],
  }),

  'rolling-updates': lesson({
    summary: 'Two numbers control the pace of an update: how many extra Pods are allowed, and how many may be missing.',
    view: { az: 8, el: 36 },
    scene: (k) => {
      harbour(k, { tower: false });
      [0, 1].forEach((i) => { onDeck(k, `a${i}`, 'v1', 'n1', i, { spin: 1 }); onDeck(k, `a${i + 2}`, 'v1', 'n2', i, { spin: 1 }); });
      [0, 1, 2, 3].forEach((i) => k.pod(`b${i}`, 'v2', { in: i < 2 ? 'n1' : 'n2', at: slot(3 + (i % 2)), paint: 'green', spin: 1, hidden: true }));
      k.bar('g', 'ready', { at: [9, 0, 1], w: 0.8, h: 3, v: 1, paint: 'green' });
    },
    steps: [
      ['The default strategy', 'A Deployment uses RollingUpdate unless you say otherwise. The other choice, Recreate, stops everything before starting the new version.', file('web.yaml', 'spec:\n  replicas: 4\n  strategy:\n    type: RollingUpdate\n    rollingUpdate:\n      maxSurge: 1\n      maxUnavailable: 1', 4, 6, 7), (s) => s.tag(['a0', 'a1', 'a2', 'a3'], '')],
      ['maxSurge', 'How many Pods above the wanted number may exist during the update. Here one, so up to five.', null, (s) => s.show('b0', { from: 'drop' }).tag('b0', 'the extra one', 'info', { at: 0.8 })],
      ['maxUnavailable', 'How many of the wanted number may be not ready. Here one, so at least three keep serving.', null, (s) => s.tag('b0', '').hide('a0').set('g', { v: 0.75 })],
      ['Step by step', 'It repeats: add a new Pod, wait until it is ready, remove an old one. Both settings default to 25%.', sh('$ kubectl rollout status deployment/web\nWaiting for deployment "web" rollout to finish: 2 out of 4 new replicas have been updated...\ndeployment "web" successfully rolled out'), (s) => s.show('b1', { from: 'drop' }).hide('a1', { at: 0.9 }).show('b2', { from: 'drop', at: 1.4 }).hide('a2', { at: 2.3 }).show('b3', { from: 'drop', at: 2.8 }).hide('a3', { at: 3.7 }).set('g', { v: 1 }, { at: 3.9 })],
      ['When it is stuck', 'If no progress is made for progressDeadlineSeconds (600 by default), the Deployment reports the failure. It does not roll back by itself.', sh('$ kubectl rollout status deployment/web\nerror: deployment "web" exceeded its progress deadline'), (s) => s.set('b3', { lamp: 'bad', spin: 0 }).tag('b3', 'Never ready', 'bad').set('g', { v: 0.75, color: 'orange' })],
    ],
    keep: [['maxSurge', 'Extra Pods allowed during an update.'], ['maxUnavailable', 'Pods that may be missing.'], ['Recreate', 'Stop all, then start all. Causes a pause.']],
    q: ['With 4 replicas, maxSurge 1 and maxUnavailable 0, what is guaranteed?', ['At least 4 Pods stay available during the update', 'Never more than 4 Pods exist', 'The update finishes instantly'], 0, 'With maxUnavailable 0 an old Pod only goes after a new one is ready.'],
  }),

  rollbacks: lesson({
    summary: 'Each version of a Deployment is numbered. You can look at the history and go back.',
    view: { az: 8, el: 28 },
    scene: (k) => {
      ['rev 1 · nginx:1.29', 'rev 2 · nginx:1.30', 'rev 3 · nginx:9.9'].forEach((t, i) => k.node(`r${i}`, t, { at: [-5.2 + i * 5.2, 0, 0], w: 4.4, d: 3.4, hidden: i > 0 }));
      [0, 1].forEach((i) => {
        k.pod(`a${i}`, 'v1', { at: [-6.1 + i * 1.8, 0, 0], w: 1.4, spin: 1 });
        k.pod(`b${i}`, 'v2', { at: [-0.9 + i * 1.8, 0, 0], w: 1.4, paint: 'green', spin: 1, hidden: true });
      });
      k.pod('c0', 'v3', { at: [5.2, 0, 0], w: 1.4, paint: 'orange', lamp: 'bad', hidden: true });
    },
    steps: [
      ['History', 'Every rollout gets a revision number. A note about why can be kept in an annotation.', sh('$ kubectl annotate deployment web kubernetes.io/change-cause="update to 1.30"\n$ kubectl rollout history deployment/web\nREVISION  CHANGE-CAUSE\n1         <none>\n2         update to 1.30'), (s) => s.show('r1', { from: 'rise' }).show(['b0', 'b1'], { from: 'drop', at: 0.6, stagger: 0.2 }).hide(['a0', 'a1'], { at: 1.4 })],
      ['A bad release', 'Revision 3 asks for an image that does not exist. The new Pod cannot start, and the old ones keep serving.', sh('$ kubectl set image deployment/web nginx=nginx:9.9\n$ kubectl get pods\nweb-5c8b-x2k7m   0/1   ImagePullBackOff'), (s) => s.show('r2', { from: 'rise' }).show('c0', { from: 'drop', at: 0.6 }).tag('c0', 'Cannot pull', 'bad', { at: 1.2 })],
      ['Undo', 'rollout undo goes back to the previous revision. It gets a new number, and number 2 disappears from the list.', sh('$ kubectl rollout undo deployment/web\ndeployment.apps/web rolled back'), (s) => s.hide(['c0', 'r2']).tag('r1', 'Current again', 'good')],
      ['Any revision', 'Name a revision to jump further back. You can inspect one first.', sh('$ kubectl rollout history deployment/web --revision=1\n$ kubectl rollout undo deployment/web --to-revision=1'), (s) => s.tag('r1', '').show(['a0', 'a1'], { from: 'drop', stagger: 0.2 }).hide(['b0', 'b1'], { at: 1 }).tag('r0', 'Back on 1.29', 'good', { at: 1.4 })],
      ['Pause and resume', 'Pause a rollout to make several changes, then resume so they go out together.', sh('$ kubectl rollout pause deployment/web\n$ kubectl set image deployment/web nginx=nginx:1.31\n$ kubectl set resources deployment/web --limits=cpu=200m\n$ kubectl rollout resume deployment/web'), (s) => s.tag('r0', 'Paused, then one rollout', 'info')],
    ],
    keep: [['kubectl rollout history', 'Past revisions.'], ['kubectl rollout undo', 'Back to an earlier one.'], ['kubectl rollout restart', 'Replace all Pods with the same version.']],
    q: ['Which command returns a Deployment to revision 1?', ['kubectl rollout undo deployment/web --to-revision=1', 'kubectl delete deployment web', 'kubectl scale deployment web --replicas=1'], 0, 'undo with --to-revision picks the version.'],
  }),

  statefulsets: lesson({
    summary: 'A StatefulSet gives each Pod a fixed number, name and disk, and starts them in order.',
    view: { az: 8, el: 30 },
    scene: (k) => {
      k.node('n1', 'node 1', { at: [-3.2, 0, 0], w: 5, d: 4 });
      k.node('n2', 'node 2', { at: [3.2, 0, 0], w: 5, d: 4 });
      k.pod('p0', 'db-0', { at: [-4.2, 0, 0.6], w: 1.6, paint: 'teal', hidden: true });
      k.pod('p1', 'db-1', { at: [-2.2, 0, 0.6], w: 1.6, paint: 'teal', hidden: true });
      k.pod('p2', 'db-2', { at: [3.2, 0, 0.6], w: 1.6, paint: 'teal', hidden: true });
      k.drum('d0', 'data-db-0', { at: [-4.2, 0, -2.8], hidden: true });
      k.drum('d1', 'data-db-1', { at: [-2.2, 0, -2.8], hidden: true });
      k.drum('d2', 'data-db-2', { at: [3.2, 0, -2.8], hidden: true });
    },
    steps: [
      ['Pods that are not alike', 'Databases and similar systems care which copy is which: one may be the leader, and each has its own data.', file('db.yaml', 'kind: StatefulSet\nspec:\n  serviceName: db\n  replicas: 3\n  volumeClaimTemplates:\n  - metadata: {name: data}\n    spec:\n      accessModes: [ReadWriteOnce]\n      resources: {requests: {storage: 1Gi}}', 1, 3, 5), (s) => s.tag(['n1', 'n2'], '')],
      ['One at a time, in order', 'db-0 starts first. Only when it is ready does db-1 start, then db-2. Each gets its own claim for storage.', sh('$ kubectl get pods\nNAME   READY   STATUS\ndb-0   1/1     Running\ndb-1   1/1     Running\ndb-2   1/1     Running'), (s) => s.show(['p0', 'd0'], { from: 'drop' }).show(['p1', 'd1'], { from: 'drop', at: 1.1 }).show(['p2', 'd2'], { from: 'drop', at: 2.2 })],
      ['A stable name', 'With a headless Service, each Pod has its own DNS name that stays the same, such as db-1.db.', sh('$ kubectl run -it --rm look --image=busybox:1.28 -- nslookup db-1.db'), (s) => s.tag('p1', 'db-1.db', 'info')],
      ['Replaced, but the same', 'Delete db-1 and the new Pod is called db-1 again and is given the same disk, so its data is still there.', sh('$ kubectl delete pod db-1\n$ kubectl get pods\ndb-1   0/1   ContainerCreating'), (s) => s.hide('p1').tag('d1', 'Disk stays', 'good').show('p1', { from: 'drop', at: 1 }).send(['d1', 'p1'], { at: 1.6, color: 'green' })],
      ['Scaling down', 'The highest number goes first, and its disk is not deleted. That is a safety net: remove it yourself when you are sure.', sh('$ kubectl scale statefulset db --replicas=2\n$ kubectl get pvc\ndata-db-2   Bound'), (s) => s.tag('p1', '').hide('p2').tag('d2', 'Kept', 'warn', { at: 0.6 })],
    ],
    keep: [['StatefulSet', 'Numbered Pods with stable names and storage.'], ['Headless Service', 'Gives each Pod its own DNS name.'], ['volumeClaimTemplates', 'A separate claim per Pod.']],
    q: ['A StatefulSet named db is scaled from 3 to 2. Which Pod is removed?', ['db-0', 'db-2', 'A random one'], 1, 'The highest ordinal goes first, and its volume is kept.'],
  }),

  daemonsets: lesson({
    summary: 'A DaemonSet runs one copy of a Pod on every node, or on every node you choose.',
    view: { az: 10, el: 38 },
    scene: (k) => {
      [0, 1, 2].forEach((i) => {
        k.node(`n${i}`, `node ${i + 1}`, { at: [(i - 1) * 4.4, 0, 0], w: 3.8, d: 3.8, hidden: i === 2 });
        k.pod(`d${i}`, 'agent', { at: [(i - 1) * 4.4, 0, 0.5], w: 1.5, paint: 'plum', hidden: true, spin: 1 });
      });
    },
    steps: [
      ['One per node', 'Some things must run everywhere: a log collector, a monitoring agent, a network helper.', file('agent.yaml', 'kind: DaemonSet\nmetadata:\n  name: agent\nspec:\n  selector:\n    matchLabels: {app: agent}\n  template:\n    …', 1), (s) => s.show(['d0', 'd1'], { from: 'drop', stagger: 0.3 })],
      ['No replica number', 'There is nothing to scale. The number of Pods follows the number of nodes.', sh('$ kubectl get daemonset\nNAME    DESIRED   CURRENT   READY   NODE SELECTOR\nagent   2         2         2       <none>'), (s) => s.tag(['n0', 'n1'], '1 each', 'info')],
      ['A node joins', 'When a node is added to the cluster, it gets its copy without you doing anything.', sh('$ kubectl get daemonset agent\nagent   3   3   3'), (s) => s.tag(['n0', 'n1'], '').show('n2', { from: 'rise' }).show('d2', { from: 'drop', at: 0.9 })],
      ['The system uses them', 'kube-proxy, and most network add-ons, run as DaemonSets.', sh('$ kubectl get daemonsets -n kube-system\nNAME         DESIRED   CURRENT   READY\nkindnet      3         3         3\nkube-proxy   3         3         3'), (s) => s.tag(['d0', 'd1', 'd2'], '')],
      ['Only some nodes', 'A nodeSelector in the template limits it, for instance to nodes with a certain kind of hardware.', file('agent.yaml', 'spec:\n  template:\n    spec:\n      nodeSelector:\n        disktype: ssd', 4, 5), (s) => s.hide(['d0', 'd2']).tag('n1', 'disktype=ssd', 'info')],
    ],
    keep: [['DaemonSet', 'One Pod per matching node.'], ['nodeSelector', 'Restricts which nodes.']],
    q: ['You add two nodes to a cluster. What happens to a DaemonSet’s Pods?', ['Nothing until you scale it', 'A Pod is created on each new node', 'Existing Pods move to the new nodes'], 1, 'The DaemonSet follows the nodes.'],
  }),

  jobs: lesson({
    summary: 'A Job runs Pods until the work has succeeded, then stops. It retries when they fail.',
    view: { az: 8, el: 30 },
    scene: (k) => {
      k.node('n1', 'node 1', { at: [0, 0, 0], w: 12, d: 4.4 });
      k.agent('j', 'Job', { at: [-4.6, 0, 0.8] });
      [0, 1, 2, 3, 4].forEach((i) => k.pod(`p${i}`, 'work', { at: [-2.4 + (i % 3) * 2.4, 0, i < 3 ? -0.8 : 1.2], w: 1.6, paint: 'orange', hidden: true }));
      k.gauge('g', 'done 0/4', { at: [6.6, 0, -1.4], w: 1.2, h: 1.6 });
    },
    steps: [
      ['Work that ends', 'A Deployment keeps programs running for ever. A Job is for work with an end: a backup, a report, a data migration.', file('job.yaml', 'apiVersion: batch/v1\nkind: Job\nmetadata:\n  name: pi\nspec:\n  completions: 4\n  parallelism: 2\n  backoffLimit: 4\n  template:\n    spec:\n      restartPolicy: Never\n      containers:\n      - name: pi\n        image: perl:5.34.0', 6, 7, 11), (s) => s.tag('j', 'Job pi', 'info')],
      ['Two at a time', 'parallelism says how many Pods may run at once, completions how many must succeed.', sh('$ kubectl get pods\nNAME       READY   STATUS    \npi-7xk2p   1/1     Running\npi-m4r9t   1/1     Running'), (s) => s.tag('j', '').show(['p0', 'p1'], { from: 'drop', stagger: 0.2 }).set(['p0', 'p1'], { spin: 1 }, { at: 0.9 })],
      ['One fails', 'A failed Pod is replaced, until backoffLimit failures have happened. Then the whole Job is marked failed.', sh('pi-m4r9t   0/1   Error'), (s) => s.set('p1', { spin: 0, lamp: 'bad' }).tag('p1', 'Error', 'bad').show('p2', { from: 'drop', at: 0.8 }).set('p2', { spin: 1 }, { at: 1.6 }).set('p0', { spin: 0, lamp: 'steel' }, { at: 1.2 }).set('g', { v: 0.25, text: 'done 1/4' }, { at: 1.4 })],
      ['Until enough succeed', 'The Job carries on until four Pods have finished well. The finished Pods stay so that you can read their logs.', sh('$ kubectl get jobs\nNAME   STATUS     COMPLETIONS\npi     Complete   4/4'), (s) => s.tag('p1', '').set('p2', { spin: 0, lamp: 'steel' }).set('g', { v: 0.5, text: 'done 2/4' }).show(['p3', 'p4'], { from: 'drop', at: 0.5, stagger: 0.2 }).set(['p3', 'p4'], { lamp: 'steel' }, { at: 1.8 }).set('g', { v: 1, text: 'done 4/4' }, { at: 2 })],
      ['Clean up', 'Delete the Job to remove its Pods, or set ttlSecondsAfterFinished to have that happen on a timer.', sh('$ kubectl delete job pi\njob.batch "pi" deleted from default namespace'), (s) => s.hide(['p0', 'p1', 'p2', 'p3', 'p4'], { stagger: 0.1 }).hide('j', { at: 0.6 })],
    ],
    keep: [['completions', 'Successful Pods needed.'], ['parallelism', 'Pods at the same time.'], ['backoffLimit', 'Retries before giving up (6 by default).'], ['restartPolicy', 'Never or OnFailure in a Job.']],
    q: ['Which restartPolicy is not allowed in a Job’s Pods?', ['Never', 'OnFailure', 'Always'], 2, 'A Pod that restarts for ever could never finish.'],
  }),

  cronjobs: lesson({
    summary: 'A CronJob starts a Job on a timetable.',
    view: { az: 8, el: 30 },
    scene: (k) => {
      k.agent('cj', 'CronJob', { at: [-5, 0, 0.6], paint: 'plum' });
      k.gauge('clock', '02:59', { at: [-5, 2.2, -1.4], w: 1.4, h: 1.4, paint: 'sky' });
      k.node('n1', 'node 1', { at: [2, 0, 0], w: 10, d: 4 });
      [0, 1, 2].forEach((i) => k.pod(`p${i}`, `backup ${i + 1}`, { at: [-1.2 + i * 3, 0, 0], w: 2, paint: 'orange', hidden: true }));
    },
    steps: [
      ['Five fields', 'The schedule uses cron notation: minute, hour, day of month, month, day of week. A star means every.', file('the schedule', '0 3 * * 1\n│ │ │ │ └ day of week (Monday)\n│ │ │ └── month (any)\n│ │ └──── day of month (any)\n│ └────── hour (3)\n└──────── minute (0)'), (s) => s.tag('cj', 'Mondays at 03:00', 'info')],
      ['A Job template inside', 'The CronJob holds the Job to create, which holds the Pod to run.', sh('$ kubectl create cronjob backup --image=busybox:1.28 \\\n> --schedule="0 3 * * *" -- sh -c "echo backing up"\ncronjob.batch/backup created'), (s) => s.tag('cj', '')],
      ['The time comes', 'At each matching minute a new Job is created, and it runs its Pod.', sh('$ kubectl get jobs\nNAME              STATUS     COMPLETIONS\nbackup-29311200   Complete   1/1'), (s) => s.set('clock', { text: '03:00', v: 1 }).send(['cj', 'n1'], { label: 'new Job' }).show('p0', { from: 'drop', at: 0.9 }).set('p0', { lamp: 'steel' }, { at: 2 })],
      ['When the last one is slow', 'concurrencyPolicy decides: Allow starts another anyway, Forbid skips this turn, Replace stops the old one first.', file('backup.yaml', 'spec:\n  schedule: "0 3 * * *"\n  concurrencyPolicy: Forbid\n  successfulJobsHistoryLimit: 3\n  failedJobsHistoryLimit: 1', 3), (s) => s.send(['cj', 'n1']).show('p1', { from: 'drop', at: 0.8 }).set('p1', { spin: 1 }, { at: 1.4 })],
      ['Pause and test', 'Suspend it to stop new runs. To try it now, create a Job from the CronJob by hand.', sh('$ kubectl patch cronjob backup -p \'{"spec":{"suspend":true}}\'\n$ kubectl create job test --from=cronjob/backup'), (s) => s.set('p1', { spin: 0, lamp: 'steel' }).tag('cj', 'Suspended', 'warn').show('p2', { from: 'drop', at: 0.8 }).tag('p2', 'By hand', 'info', { at: 1.4 })],
    ],
    keep: [['schedule', 'Cron notation, five fields.'], ['concurrencyPolicy', 'Allow, Forbid or Replace.'], ['kubectl create job NAME --from=cronjob/NAME', 'Run it now.']],
    q: ['What does the schedule */5 * * * * mean?', ['At 05:00 each day', 'Every five minutes', 'On the fifth of each month'], 1, '*/5 in the minute field means every fifth minute.'],
  }),

  'owners-and-cleanup': lesson({
    summary: 'Objects remember who made them. Deleting an owner removes its dependants, unless you say otherwise.',
    view: { az: 8, el: 26 },
    scene: (k) => {
      k.block('dep', 'Deployment', { at: [0, 3.4, 0], w: 2.4, h: 0.7, d: 1, paint: 'blue' });
      k.block('rs', 'ReplicaSet', { at: [0, 1.9, 0], w: 2.4, h: 0.7, d: 1, paint: 'teal' });
      [0, 1, 2].forEach((i) => k.pod(`p${i}`, 'Pod', { at: [(i - 1) * 2.2, 0, 0], w: 1.6 }));
      k.wire('o1', ['rs', 'top'], 'dep', { paint: 'yellow', arrow: true, r: 0.03 });
      [0, 1, 2].forEach((i) => k.wire(`w${i}`, [`p${i}`, 'top'], 'rs', { paint: 'yellow', arrow: true, r: 0.03 }));
    },
    steps: [
      ['An owner reference', 'A Pod’s metadata names the ReplicaSet that owns it, and the ReplicaSet names its Deployment.', sh('$ kubectl get pod web-4kq2x -o yaml\nmetadata:\n  ownerReferences:\n  - kind: ReplicaSet\n    name: web-7d6dcd8b9b\n    controller: true', 3, 4, 5), (s) => s.tag(['w0', 'o1'], '').pulse('rs')],
      ['Delete the top', 'Delete the Deployment and the garbage collector removes the ReplicaSet, then the Pods. By default this happens in the background.', sh('$ kubectl delete deployment web'), (s) => s.tag('rs', '').set(['dep', 'o1'], { o: 0.16 }).set(['rs', 'w0', 'w1', 'w2'], { o: 0.16 }, { at: 0.8 }).set(['p0', 'p1', 'p2'], { o: 0.16, lamp: 'steel' }, { at: 1.6 }).tag('rs', 'all removed', 'bad', { at: 1.6 })],
      ['Foreground', 'With --cascade=foreground the owner stays visible, marked for deletion, until its dependants are gone.', sh('$ kubectl delete deployment web --cascade=foreground'), (s) => s.tag('rs', '').set(['dep', 'rs', 'o1', 'w0', 'w1', 'w2'], { o: 1 }).set(['p0', 'p1', 'p2'], { o: 1, lamp: 'green' }).tag('dep', 'marked for deletion', 'warn', { at: 0.4 }).set(['p0', 'p1', 'p2', 'w0', 'w1', 'w2'], { o: 0.16, lamp: 'steel' }, { at: 1.2 }).set(['rs', 'o1'], { o: 0.16 }, { at: 2 }).tag('dep', 'goes last', 'bad', { at: 2.4 })],
      ['Orphan', '--cascade=orphan deletes only the owner. The others carry on with no one looking after them.', sh('$ kubectl delete deployment web --cascade=orphan'), (s) => s.tag('dep', '').set(['dep', 'rs', 'o1', 'w0', 'w1', 'w2'], { o: 1 }).set(['p0', 'p1', 'p2'], { o: 1, lamp: 'green' }).set(['dep', 'o1'], { o: 0.16 }, { at: 0.9 }).tag('rs', 'Orphaned, still running', 'warn', { at: 1.4 })],
    ],
    keep: [['ownerReferences', 'Who owns an object.'], ['--cascade=background', 'The default: dependants go afterwards.'], ['--cascade=orphan', 'Leave dependants behind.']],
    q: ['You delete a Deployment with --cascade=orphan. What is left?', ['Nothing', 'Its ReplicaSet and Pods', 'Only its Service'], 1, 'Orphaning removes the owner and keeps what it owned.'],
  }),

  'canary-releases': lesson({
    summary: 'Send a small share of real traffic to a new version first. One Service over two Deployments does it.',
    view: { az: 8, el: 36 },
    scene: (k) => {
      harbour(k, { tower: false });
      [0, 1, 2].forEach((i) => onDeck(k, `s${i}`, 'stable', 'n1', i, { spin: 1 }));
      onDeck(k, 'c', 'canary', 'n2', 0, { spin: 1, paint: 'orange', hidden: true });
      onDeck(k, 'c2', 'canary', 'n2', 1, { spin: 1, paint: 'orange', hidden: true });
      k.terminal('you', { at: [-7.4, 0, 1.4], w: 2.4, h: 1.6, text: 'users' });
      k.beacon('svc', 'app=shop', { at: [1, 0, -3.2] });
    },
    steps: [
      ['The stable version', 'Three Pods serve everyone. Their labels say app: shop and track: stable.', file('labels', '# Deployment shop-stable\nlabels: {app: shop, track: stable}\nreplicas: 3'), (s) => s.send(['you', 'svc']).send(['svc', 's0'], { at: 0.9 }).send(['you', 'svc'], { at: 0.3 }).send(['svc', 's2'], { at: 1.2 })],
      ['Add a canary', 'A second Deployment runs the new version with app: shop and track: canary. The Service selects only app: shop, so it takes in both.', file('labels', '# Service selector\nselector: {app: shop}\n\n# Deployment shop-canary\nlabels: {app: shop, track: canary}\nreplicas: 1', 2, 5), (s) => s.show('c', { from: 'drop' }).tag('c', 'about 1 in 4 calls', 'info', { at: 0.8 }).send(['you', 'svc'], { at: 1 }).send(['svc', 'c'], { at: 1.9, color: 'orange' })],
      ['Watch it', 'Compare errors and timings of the canary with the stable Pods.', sh('$ kubectl logs -l track=canary\n$ kubectl get pods -l app=shop --show-labels'), (s) => s.tag('c', 'Watch logs and errors', 'warn')],
      ['Promote or withdraw', 'If it behaves, update the stable Deployment and remove the canary. If not, scale the canary to zero and few users ever saw it.', sh('$ kubectl set image deployment/shop-stable app=shop:v2\n$ kubectl scale deployment shop-canary --replicas=0'), (s) => s.tag('c', '').set(['s0', 's1', 's2'], { color: 'orange', text: 'v2' }).hide('c', { at: 0.8 })],
      ['Finer control', 'Here the share follows the number of Pods. To split by an exact percentage, use a Gateway’s weighted routes or a service mesh.', null, (s) => s.tag('svc', 'share = share of Pods', 'info')],
    ],
    keep: [['Canary', 'A small release alongside the stable one.'], ['Shared label', 'What makes the Service include both.']],
    q: ['9 stable Pods and 1 canary Pod sit behind one Service. Roughly what share of requests reaches the canary?', ['Half', 'About a tenth', 'None'], 1, 'The Service spreads requests over all ten Pods.'],
  }),
};
