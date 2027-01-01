// Pods in depth: their life, the helpers inside them, health checks, shutdown and debugging.

import type { LessonDef } from '../engine/script';
import { file, harbour, lesson, onDeck, sh } from './kit';

export const lessons: Record<string, LessonDef> = {
  'pod-lifecycle': lesson({
    summary: 'A Pod goes through phases: Pending, Running, then Succeeded or Failed. Each container has its own state inside that.',
    view: { az: 8, el: 30 },
    scene: (k) => {
      ['Pending', 'Running', 'Succeeded', 'Failed'].forEach((t, i) => k.zone(`z${i}`, t, { at: [-6.6 + i * 4.4, 0, 0], w: 3.6, d: 3.4, paint: ['sand', 'sky', 'green', 'red'][i] }));
      k.pod('p', 'job', { at: [-6.6, 0, 0], w: 2, h: 1.4, d: 1.5, lamp: 'yellow' });
      k.pod('q', 'job', { at: [6.6, 0, 0], w: 2, h: 1.4, d: 1.5, lamp: 'bad', paint: 'orange', hidden: true });
    },
    steps: [
      ['Pending', 'The cluster has accepted the Pod, but its containers are not all ready to run: it may be waiting for a node or downloading an image.', sh('$ kubectl get pods\nNAME   READY   STATUS              RESTARTS\njob    0/1     ContainerCreating   0'), (s) => s.tag('p', 'Pending', 'warn')],
      ['Running', 'The Pod is on a node, its containers have been created, and at least one is running or starting again.', sh('$ kubectl get pod job -o jsonpath={.status.phase}\nRunning'), (s) => s.tag('p', '').move('p', [-2.2, 0, 0], { hop: 1.5 }).set('p', { lamp: 'green', spin: 1 }, { at: 0.8 })],
      ['Succeeded', 'Every container has finished without an error and will not be restarted. Typical for one-off tasks.', sh('NAME   READY   STATUS      RESTARTS\njob    0/1     Completed   0'), (s) => s.move('p', [2.2, 0, 0], { hop: 1.5 }).set('p', { spin: 0, lamp: 'steel' }, { at: 0.8 }).tag('p', 'Exit code 0', 'good', { at: 0.8 })],
      ['Failed', 'All containers have stopped and at least one ended with an error, with no restart to come.', sh('NAME   READY   STATUS   RESTARTS\njob    0/1     Error    0'), (s) => s.tag('p', '').show('q', { from: 'drop' }).tag('q', 'Exit code 1', 'bad', { at: 0.8 })],
      ['Container states', 'Inside a Pod, each container is Waiting, Running or Terminated. describe shows the state and, for a stopped one, the reason and exit code.', sh('$ kubectl describe pod job\n    State:          Terminated\n      Reason:       Error\n      Exit Code:    1', 1, 2, 3), (s) => s.tag('q', 'Terminated: Error', 'bad')],
    ],
    keep: [['Phase', 'Pending, Running, Succeeded, Failed or Unknown.'], ['STATUS column', 'kubectl’s friendlier summary, which can differ from the phase.'], ['Exit code', '0 means success, anything else means an error.']],
    q: ['A Pod is in phase Pending. Which is a possible reason?', ['Its containers have all finished', 'No node has been found for it yet', 'It is serving traffic'], 1, 'Pending covers waiting to be scheduled and downloading images.'],
  }),

  'restart-policy': lesson({
    summary: 'restartPolicy says what the kubelet does when a container stops: Always, OnFailure or Never.',
    view: { az: 8, el: 28 },
    scene: (k) => {
      ['Always', 'OnFailure', 'Never'].forEach((t, i) => {
        k.node(`n${i}`, t, { at: [(i - 1) * 4.6, 0, 0], w: 3.8, d: 3.4 });
        k.pod(`p${i}`, 'task', { at: [(i - 1) * 4.6, 0, 0], w: 2, h: 1.4, d: 1.5, spin: 1 });
      });
    },
    steps: [
      ['A policy per Pod', 'restartPolicy sits in the Pod’s spec. The default is Always, which suits programs that should never stop.', file('pod.yaml', 'spec:\n  restartPolicy: Always\n  containers:\n  - name: task\n    image: busybox', 2), (s) => s.tag('p0', 'default', 'info')],
      ['The containers finish well', 'Each container exits with code 0. Always starts it again. OnFailure and Never leave it finished.', null, (s) => s.set(['p0', 'p1', 'p2'], { spin: 0, lamp: 'steel' }).tag(['p0', 'p1', 'p2'], 'exit 0', 'info').set('p0', { spin: 1, lamp: 'green' }, { at: 1.5 }).tag('p0', 'Restarted', 'good', { at: 1.5 }).tag(['p1', 'p2'], 'Completed', 'plain', { at: 1.5 })],
      ['The containers fail', 'Now they exit with an error. Always and OnFailure restart them. Never does not.', null, (s) => s.set(['p0', 'p1', 'p2'], { spin: 0, lamp: 'bad' }).tag(['p0', 'p1', 'p2'], 'exit 1', 'bad').set(['p0', 'p1'], { spin: 1, lamp: 'green' }, { at: 1.5 }).tag(['p0', 'p1'], 'Restarted', 'good', { at: 1.5 }).tag('p2', 'Failed', 'bad', { at: 1.5 })],
      ['Waiting longer each time', 'A container that keeps failing is restarted with growing pauses: 10 seconds, 20, 40 and so on, up to five minutes. That is CrashLoopBackOff.', sh('$ kubectl get pods\nNAME   READY   STATUS             RESTARTS\ntask   0/1     CrashLoopBackOff   5', 2), (s) => s.set('p0', { spin: 0, lamp: 'bad' }).tag('p0', 'Back-off', 'warn').tag(['p1', 'p2'], '')],
    ],
    keep: [['Always', 'Restart whatever the exit code. For servers.'], ['OnFailure', 'Restart only after an error. For tasks.'], ['Never', 'Leave it stopped.']],
    q: ['A one-off database migration should be retried if it fails, but not run again after success. Which policy?', ['Always', 'OnFailure', 'Never'], 1, 'OnFailure restarts only when the exit code is not 0.'],
  }),

  'init-containers': lesson({
    summary: 'Init containers run one after another, to completion, before the app containers start.',
    view: { az: 8, el: 28 },
    scene: (k) => {
      k.node('n1', 'node 1', { at: [0, 0, 0], w: 12, d: 4 });
      k.pod('i1', 'init: wait', { at: [-3.8, 0, 0], w: 2.4, h: 1.5, d: 1.7, paint: 'orange', lamp: 'yellow', hidden: true });
      k.pod('i2', 'init: setup', { at: [-0.4, 0, 0], w: 2.4, h: 1.5, d: 1.7, paint: 'plum', lamp: 'yellow', hidden: true });
      k.pod('app', 'app', { at: [3.4, 0, 0], w: 2.6, h: 1.6, d: 1.8, lamp: 'yellow', o: 0.35 });
    },
    steps: [
      ['Jobs to do first', 'Sometimes something must happen before the app starts: wait for a database, download a file, prepare a folder.', file('pod.yaml', 'spec:\n  initContainers:\n  - name: wait\n    image: busybox:1.28\n    command: [sh, -c, "until nslookup db; do sleep 2; done"]\n  - name: setup\n    image: busybox:1.28\n    command: [sh, -c, "echo ready > /work/flag"]\n  containers:\n  - name: app\n    image: nginx', 2, 6), (s) => s.tag('app', 'Not yet', 'warn')],
      ['The first runs', 'The kubelet starts the first init container alone. It must finish successfully before anything else happens.', sh('$ kubectl get pods\nNAME   READY   STATUS     RESTARTS\napp    0/1     Init:0/2   0', 2), (s) => s.tag('app', '').show('i1', { from: 'drop' }).set('i1', { spin: 1 }).tag('i1', 'Running', 'info')],
      ['Then the next', 'When it is done, the second starts. A failed one is retried, and the Pod does not move on.', sh('NAME   READY   STATUS     RESTARTS\napp    0/1     Init:1/2   0', 1), (s) => s.set('i1', { spin: 0, lamp: 'green', o: 0.5 }).tag('i1', 'Done', 'good').show('i2', { from: 'drop', at: 0.6 }).set('i2', { spin: 1 }, { at: 0.6 }).tag('i2', 'Running', 'info', { at: 1 })],
      ['Now the app', 'Only when all init containers have succeeded do the app containers start.', sh('NAME   READY   STATUS    RESTARTS\napp    1/1     Running   0'), (s) => s.set('i2', { spin: 0, lamp: 'green', o: 0.5 }).tag('i2', 'Done', 'good').set('app', { o: 1, lamp: 'green', spin: 1 }, { at: 0.8 })],
      ['Why not in the app image?', 'Setup tools and secrets used only for preparation stay out of the app’s image, which keeps it small and safer.', null, (s) => s.tag(['i1', 'i2'], '').hide(['i1', 'i2'], { at: 0.4 })],
    ],
    keep: [['initContainers', 'Run in order, to completion, before the app.'], ['Init:1/2', 'One of two init containers has finished.']],
    q: ['An init container keeps failing. What happens to the app container?', ['It starts anyway', 'It does not start', 'It starts without storage'], 1, 'Every init container must succeed first.'],
  }),

  'sidecar-containers': lesson({
    summary: 'A sidecar is a helper that starts before the app and keeps running beside it.',
    view: { az: 8, el: 28 },
    scene: (k) => {
      k.node('n1', 'node 1', { at: [0, 0, 0], w: 11, d: 4 });
      k.pod('side', 'log shipper', { at: [-2.4, 0, 0], w: 2.4, h: 1.5, d: 1.7, paint: 'teal', hidden: true });
      k.pod('app', 'app', { at: [0.8, 0, 0], w: 2.6, h: 1.6, d: 1.8, hidden: true });
      k.folder('vol', 'shared folder', { at: [-0.8, 0, 2.6], s: 0.9 });
      k.server('logs', 'log store', { at: [6.4, 0, 0] });
    },
    steps: [
      ['A helper that stays', 'A sidecar adds something to the app without changing its code: shipping logs, handling encrypted traffic, syncing files.', null, (s) => s.show('side', { from: 'drop' }).show('app', { from: 'drop', at: 0.5 })],
      ['How to write one', 'List it under initContainers and give it restartPolicy: Always. That one line turns an init container into a sidecar.', file('pod.yaml', 'spec:\n  initContainers:\n  - name: shipper\n    image: busybox:1.28\n    restartPolicy: Always\n    command: [sh, -c, "tail -F /logs/app.log"]\n  containers:\n  - name: app\n    image: nginx', 5), (s) => s.tag('side', 'Sidecar', 'info').set(['side', 'app'], { spin: 1 })],
      ['Starts first, stays up', 'It starts in order with the other init containers, and the next one begins once the sidecar has started, without waiting for it to finish.', sh('$ kubectl get pods\nNAME   READY   STATUS    RESTARTS\napp    2/2     Running   0', 2), (s) => s.tag('side', '2/2 ready', 'good')],
      ['Working together', 'The app writes its logs into a shared folder, and the sidecar reads them and sends them on.', null, (s) => s.tag('side', '').send(['app', 'vol'], { shape: 'sheet', color: 'white' }).send(['vol', 'side'], { at: 1, shape: 'sheet', color: 'white' }).send(['side', 'logs'], { at: 2, color: 'green' })],
      ['Stops last', 'When the Pod shuts down, the app containers are stopped first and sidecars after them, so the last log lines still get out.', null, (s) => s.set('app', { spin: 0, o: 0.3, lamp: 'steel' }).send(['side', 'logs'], { at: 0.6 }).set('side', { spin: 0, o: 0.3, lamp: 'steel' }, { at: 2 })],
    ],
    keep: [['Sidecar', 'An init container with restartPolicy: Always.'], ['READY 2/2', 'Both the app and the sidecar are ready.']],
    q: ['What makes an entry under initContainers a sidecar?', ['A restartPolicy of Always on that container', 'Its name contains “sidecar”', 'It is listed last'], 0, 'With restartPolicy: Always it keeps running for the life of the Pod.'],
  }),

  'sharing-in-a-pod': lesson({
    summary: 'Containers in one Pod share a network address and can share folders. They do not share their file systems or memory limits.',
    view: { az: 14, el: 26 },
    scene: (k) => {
      k.zone('pod', 'one Pod · IP 10.244.1.5', { at: [0, 0, 0], w: 9, d: 5, paint: 'sky' });
      k.pod('a', 'writer', { at: [-2.6, 0, 0], w: 2.4, h: 1.5, d: 1.7, paint: 'orange', spin: 1 });
      k.pod('b', 'nginx :80', { at: [2.6, 0, 0], w: 2.4, h: 1.5, d: 1.7, spin: 1 });
      k.folder('v', 'emptyDir', { at: [0, 0, 1.6], s: 1 });
    },
    steps: [
      ['One address', 'Both containers have the Pod’s IP address. They reach each other through localhost, and cannot both listen on the same port.', sh('$ kubectl exec two -c writer -- wget -qO- http://localhost\n<!DOCTYPE html> …'), (s) => s.send(['a', 'b'], { label: 'localhost:80' }).send(['b', 'a'], { at: 1, color: 'green' })],
      ['Shared folders', 'A volume declared on the Pod can be mounted into several containers. What one writes, the other reads.', file('pod.yaml', 'spec:\n  volumes:\n  - name: html\n    emptyDir: {}\n  containers:\n  - name: writer\n    volumeMounts:\n    - {name: html, mountPath: /out}\n  - name: nginx\n    volumeMounts:\n    - {name: html, mountPath: /usr/share/nginx/html}', 2, 3, 4), (s) => s.send(['a', 'v'], { shape: 'sheet', color: 'white' }).send(['v', 'b'], { at: 1, shape: 'sheet', color: 'white' })],
      ['Otherwise separate', 'Each container still has its own files from its own image, its own processes and its own resource limits.', sh('$ kubectl exec two -c writer -- ls /usr/share/nginx\nls: /usr/share/nginx: No such file or directory'), (s) => s.tag(['a', 'b'], 'own files', 'info')],
      ['Name the container', 'With several containers, say which one with -c for logs and exec.', sh('$ kubectl logs two -c nginx\n$ kubectl exec -it two -c writer -- sh'), (s) => s.tag(['a', 'b'], '').send(['a', 'v'], { color: 'orange' })],
    ],
    keep: [['localhost', 'How containers in a Pod reach each other.'], ['emptyDir', 'A scratch folder that lives as long as the Pod.'], ['-c NAME', 'Choose a container.']],
    q: ['Two containers in a Pod both try to listen on port 80. What happens?', ['Both work', 'The second fails, because they share one network address', 'Kubernetes gives one another port'], 1, 'A Pod has one set of ports, shared by its containers.'],
  }),

  'liveness-probes': lesson({
    summary: 'A liveness probe asks “are you still working?”. When the answer is no too many times, the container is restarted.',
    view: { az: 10, el: 28 },
    scene: (k) => {
      k.node('n1', 'node 1', { at: [1.6, 0, 0], w: 8, d: 4 });
      k.agent('kl', 'kubelet', { at: [-0.6, 0, 0.6] });
      k.pod('p', 'web', { at: [3.6, 0, 0.4], w: 2.4, h: 1.6, d: 1.8, spin: 1 });
    },
    steps: [
      ['Running is not working', 'A program can be stuck: the process is still there but answers nothing. The kubelet cannot see that unless you tell it how to check.', null, (s) => s.set('p', { spin: 0 }).tag('p', 'Stuck', 'warn')],
      ['Describe the check', 'A probe can call a web path (httpGet), open a port (tcpSocket), run a command (exec) or use gRPC.', file('pod.yaml', 'livenessProbe:\n  httpGet:\n    path: /healthz\n    port: 8080\n  periodSeconds: 10\n  failureThreshold: 3', 1, 2, 3, 4), (s) => s.tag('p', '').set('p', { spin: 1 }).send(['kl', 'p'], { label: 'GET /healthz' }).send(['p', 'kl'], { at: 1, label: '200 OK', color: 'green' })],
      ['It fails', 'Here the program stops answering properly. One failure is not enough: it takes failureThreshold in a row.', sh('$ kubectl describe pod web\nWarning  Unhealthy  Liveness probe failed: HTTP probe failed with statuscode: 500'), (s) => s.set('p', { spin: 0, lamp: 'bad' }).send(['kl', 'p']).send(['p', 'kl'], { at: 0.9, label: '500', color: 'red' }).send(['kl', 'p'], { at: 1.8 }).send(['p', 'kl'], { at: 2.7, label: '500', color: 'red' })],
      ['Restart', 'After the third failure the kubelet stops the container and starts a fresh one. The restart counter goes up.', sh('$ kubectl get pods\nNAME   READY   STATUS    RESTARTS\nweb    1/1     Running   1 (5s ago)', 2), (s) => s.send(['kl', 'p'], { label: 'restart', color: 'orange' }).set('p', { lamp: 'green', spin: 1 }, { at: 1.2 }).tag('p', 'Restarts: 1', 'warn', { at: 1.2 })],
      ['Use with care', 'If the check depends on something else, such as a database, then one slow database restarts every copy of your app. Check only the app itself.', null, (s) => s.tag('p', 'Check itself only', 'info')],
    ],
    keep: [['livenessProbe', 'Failing it restarts the container.'], ['periodSeconds', 'How often to check.'], ['failureThreshold', 'Failures in a row before acting.']],
    q: ['What does the kubelet do when a liveness probe keeps failing?', ['Removes the Pod from its Service only', 'Restarts the container', 'Moves the Pod to another node'], 1, 'Liveness decides when to restart.'],
  }),

  'readiness-probes': lesson({
    summary: 'A readiness probe asks “can you take traffic now?”. While the answer is no, the Service sends nothing to that Pod.',
    view: { az: 10, el: 34 },
    scene: (k) => {
      harbour(k, { tower: false });
      onDeck(k, 'a', 'web 1', 'n1', 0, { spin: 1 });
      onDeck(k, 'b', 'web 2', 'n2', 0, { lamp: 'yellow' });
      k.terminal('you', { at: [-7.4, 0, 1.4], w: 2.4, h: 1.6, text: 'callers' });
      k.beacon('svc', 'web', { at: [1, 0, -3.2] });
      k.wire('wa', ['svc', 'top'], ['a', 'top'], { paint: 'yellow', arc: 0.8, r: 0.03 });
      k.wire('wb', ['svc', 'top'], ['b', 'top'], { paint: 'yellow', arc: 0.8, r: 0.03, hidden: true });
    },
    steps: [
      ['Started is not ready', 'A new Pod may need time to load data or warm up. Send it traffic now and callers get errors.', sh('$ kubectl get pods\nNAME    READY   STATUS    RESTARTS\nweb-1   1/1     Running   0\nweb-2   0/1     Running   0', 3), (s) => s.tag('b', 'Warming up', 'warn').send(['you', 'svc']).send(['svc', 'a'], { at: 0.9 })],
      ['Add a readiness probe', 'It looks like a liveness probe, but failing it does not restart anything.', file('pod.yaml', 'readinessProbe:\n  httpGet:\n    path: /ready\n    port: 8080\n  periodSeconds: 5', 1), (s) => s.send(['you', 'svc']).send(['svc', 'a'], { at: 0.9 }).send(['you', 'svc'], { at: 0.5 }).send(['svc', 'a'], { at: 1.4 })],
      ['Ready', 'Once the check passes, READY shows 1/1 and the Pod’s address is added to the Service’s list.', sh('$ kubectl get endpointslices\nNAME        ENDPOINTS\nweb-x7k2p   10.244.1.5,10.244.2.6'), (s) => s.set('b', { lamp: 'green', spin: 1 }).tag('b', 'Ready', 'good').show('wb').send(['you', 'svc'], { at: 0.8 }).send(['svc', 'b'], { at: 1.7, color: 'green' })],
      ['Not ready again', 'If it starts failing later, the address is taken out again until it recovers. The container keeps running.', null, (s) => s.set('a', { lamp: 'yellow', spin: 0 }).tag('a', 'Busy', 'warn').hide('wa').send(['you', 'svc'], { at: 0.6 }).send(['svc', 'b'], { at: 1.5 }).tag('b', '')],
    ],
    keep: [['readinessProbe', 'Failing it takes the Pod out of its Services.'], ['READY 0/1', 'Running but not receiving traffic.']],
    q: ['A Pod is Running but READY is 0/1. What does that usually mean?', ['It has crashed', 'It is not passing its readiness check, so it gets no Service traffic', 'It has finished its work'], 1, 'Running and ready are different things.'],
  }),

  'startup-probes': lesson({
    summary: 'A startup probe gives a slow program time to start before the other checks begin.',
    view: { az: 8, el: 28 },
    scene: (k) => {
      k.node('n1', 'node 1', { at: [1.6, 0, 0], w: 8, d: 4 });
      k.agent('kl', 'kubelet', { at: [-0.6, 0, 0.6] });
      k.pod('p', 'slow app', { at: [3.6, 0, 0.4], w: 2.4, h: 1.6, d: 1.8, lamp: 'yellow' });
      k.gauge('g', 'starting', { at: [3.6, 2.4, -1], w: 1.2, h: 1.4, paint: 'orange' });
    },
    steps: [
      ['A slow starter', 'Some programs need minutes to start. A liveness probe would judge them dead and restart them before they ever come up, again and again.', sh('$ kubectl get pods\nNAME       READY   STATUS             RESTARTS\nslow-app   0/1     CrashLoopBackOff   7', 2), (s) => s.tag('p', 'Killed while starting', 'bad').set('p', { lamp: 'bad' })],
      ['Give it room', 'A startup probe holds the other probes back until it has succeeded once. Here it allows 30 tries, 10 seconds apart: five minutes.', file('pod.yaml', 'startupProbe:\n  httpGet:\n    path: /healthz\n    port: 8080\n  failureThreshold: 30\n  periodSeconds: 10', 1, 5, 6), (s) => s.tag('p', '').set('p', { lamp: 'yellow' }).send(['kl', 'p'], { label: 'started?' }).set('g', { v: 0.4 })],
      ['It comes up', 'The check passes, and the startup probe’s job is over for good.', null, (s) => s.send(['kl', 'p']).set('g', { v: 1 }, { at: 0.6 }).send(['p', 'kl'], { at: 1, label: 'yes', color: 'green' }).set('p', { lamp: 'green', spin: 1 }, { at: 1.8 })],
      ['Now the others take over', 'Liveness and readiness run as usual from here, and can be strict because the slow part is behind.', null, (s) => s.hide('g').tag('p', 'Liveness checks on', 'good').stream(['kl', 'p'])],
    ],
    keep: [['startupProbe', 'Runs first; other probes wait for it.'], ['failureThreshold × periodSeconds', 'The longest start you allow.']],
    q: ['Why use a startup probe instead of a long delay on the liveness probe?', ['It allows a long start and still lets liveness react quickly afterwards', 'It uses less memory', 'Liveness probes cannot have delays'], 0, 'The allowance applies only while starting.'],
  }),

  'pod-termination': lesson({
    summary: 'Deleting a Pod asks it to stop politely, waits a grace period, then forces it.',
    view: { az: 10, el: 32 },
    scene: (k) => {
      harbour(k, { tower: false });
      onDeck(k, 'a', 'web 1', 'n1', 0, { spin: 1 });
      onDeck(k, 'b', 'web 2', 'n2', 0, { spin: 1 });
      k.terminal('you', { at: [-7.4, 0, 1.4], w: 2.4, h: 1.6, text: 'callers' });
      k.beacon('svc', 'web', { at: [1, 0, -3.2] });
      k.wire('wa', ['svc', 'top'], ['a', 'top'], { paint: 'yellow', arc: 0.8, r: 0.03 });
      k.wire('wb', ['svc', 'top'], ['b', 'top'], { paint: 'yellow', arc: 0.8, r: 0.03 });
      k.gauge('g', 'grace 30s', { at: [-1.8, 2.6, -1], w: 1.2, h: 1.4, paint: 'orange', hidden: true });
    },
    steps: [
      ['Delete is a request', 'When you delete a Pod, it is marked Terminating with a grace period, 30 seconds by default. At the same time it is taken out of its Services.', sh('$ kubectl delete pod web-1\npod "web-1" deleted from default namespace\n$ kubectl get pods\nweb-1   1/1   Terminating'), (s) => s.tag('a', 'Terminating', 'warn').hide('wa').show('g').set('g', { v: 1 })],
      ['preStop, if you have one', 'A preStop hook runs first, inside the container: a command or web call to wind things down.', file('pod.yaml', 'lifecycle:\n  preStop:\n    exec:\n      command: [sh, -c, "nginx -s quit; sleep 5"]', 2), (s) => s.pulse('a').set('g', { v: 0.8 })],
      ['SIGTERM', 'Then the main process of each container is sent the TERM signal. A well-written program finishes its current requests and exits.', null, (s) => s.tag('a', 'SIGTERM: finishing', 'info').set('g', { v: 0.5 }).send(['you', 'svc']).send(['svc', 'b'], { at: 0.9, color: 'green' })],
      ['SIGKILL', 'Anything still running when the grace period ends is killed at once. Change the period with terminationGracePeriodSeconds.', file('pod.yaml', 'spec:\n  terminationGracePeriodSeconds: 60', 2), (s) => s.set('g', { v: 0 }).tag('a', 'Killed', 'bad', { at: 0.8 }).hide(['a', 'g'], { at: 1.6 })],
      ['Forcing it', '--grace-period=0 --force removes the record without waiting for the node to confirm. The containers may still be running, so use it only when a node is lost.', sh('$ kubectl delete pod web-2 --grace-period=0 --force\nWarning: Immediate deletion does not wait for confirmation that the running resource has been terminated.'), (s) => s.tag('b', 'Careful with --force', 'warn')],
    ],
    keep: [['Grace period', 'Time to stop cleanly, 30 seconds by default.'], ['preStop', 'Runs before the stop signal.'], ['SIGTERM, then SIGKILL', 'Ask, then force.']],
    q: ['What should a program do when it receives SIGTERM in a Pod?', ['Ignore it', 'Finish current work and exit', 'Restart itself'], 1, 'It has the grace period to shut down cleanly before it is killed.'],
  }),

  'static-pods': lesson({
    summary: 'A static Pod is run by a kubelet from a file on its own node, with no control plane needed to start it.',
    view: { az: 10, el: 30 },
    scene: (k) => {
      k.node('n1', 'control-plane node', { at: [0, 0, 0], w: 11, d: 4.4 });
      k.folder('dir', '/etc/kubernetes/manifests', { at: [-3.8, 0, 0.4], s: 1.2, paint: 'sand' });
      k.agent('kl', 'kubelet', { at: [-0.8, 0, 0.8] });
      k.pod('p1', 'apiserver', { at: [2, 0, -0.8], hidden: true });
      k.pod('p2', 'etcd', { at: [3.8, 0, -0.8], hidden: true, paint: 'teal' });
      k.pod('p3', 'web', { at: [2.9, 0, 1], hidden: true, paint: 'orange' });
    },
    steps: [
      ['A folder of manifests', 'Each kubelet can watch a folder on its node. Every manifest put there is run on that node.', sh('$ ls /etc/kubernetes/manifests\netcd.yaml  kube-apiserver.yaml  kube-controller-manager.yaml  kube-scheduler.yaml'), (s) => s.send(['dir', 'kl'], { shape: 'sheet', color: 'white' })],
      ['How the control plane starts', 'This solves a chicken-and-egg problem: kubeadm and kind run the control plane itself as static Pods.', null, (s) => s.show(['p1', 'p2'], { from: 'drop', stagger: 0.3 }).set(['p1', 'p2'], { spin: 1 }, { at: 1 })],
      ['Add your own', 'Put a file in the folder and a Pod appears, with the node’s name added to its own. Remove the file and it goes.', sh('$ cp web.yaml /etc/kubernetes/manifests/\n$ kubectl get pods\nNAME                     READY   STATUS\nweb-kind-control-plane   1/1     Running', 3), (s) => s.send(['dir', 'kl'], { shape: 'sheet', color: 'orange' }).show('p3', { from: 'drop', at: 1 })],
      ['Deleting does not work', 'What kubectl shows is a mirror of the real Pod. Delete it and the kubelet simply puts the mirror back, because the file is still there.', sh('$ kubectl delete pod web-kind-control-plane\npod "web-kind-control-plane" deleted from default namespace\n$ kubectl get pods\nweb-kind-control-plane   1/1   Running'), (s) => s.hide('p3').show('p3', { from: 'drop', at: 0.9 }).tag('p3', 'Still here', 'warn', { at: 1.6 })],
    ],
    keep: [['Static Pod', 'Managed by one kubelet from a local file.'], ['Mirror Pod', 'The read-only copy you see through the API.']],
    q: ['How do you permanently remove a static Pod?', ['kubectl delete pod', 'Remove its manifest file from the node', 'Scale it to zero'], 1, 'The file is the source of truth for a static Pod.'],
  }),

  'debugging-pods': lesson({
    summary: 'Work from the outside in: status, events, logs, then step inside with exec or a temporary debug container.',
    view: { az: 10, el: 30 },
    scene: (k) => {
      k.node('n1', 'node 1', { at: [1.4, 0, 0], w: 9, d: 4 });
      k.pod('p', 'web', { at: [0.4, 0, 0], w: 2.6, h: 1.7, d: 1.9, lamp: 'bad' });
      k.pod('dbg', 'debugger', { at: [3.4, 0, 0], w: 2, h: 1.4, d: 1.5, paint: 'yellow', hidden: true });
      k.terminal('you', { at: [-6, 0, 0.6], w: 3, h: 1.9, text: 'why?' });
    },
    steps: [
      ['Start with get and describe', 'STATUS gives a first clue. The events at the end of describe usually name the problem.', sh('$ kubectl describe pod web\nEvents:\n  Warning  Failed  Failed to pull image "nginx:1.99": not found', 2), (s) => s.send(['you', 'p']).tag('p', 'ImagePullBackOff', 'bad', { at: 1 })],
      ['Then the logs', 'If the container started and then died, read what it printed. --previous shows the run before the latest restart.', sh('$ kubectl logs web --previous\nError: DATABASE_URL is not set'), (s) => s.tag('p', 'CrashLoopBackOff', 'bad').send(['p', 'you'], { shape: 'sheet', color: 'white' })],
      ['Look inside', 'exec runs commands in the running container: check files, settings and network from its point of view.', sh('$ kubectl exec -it web -- sh\n# env\n# wget -qO- http://db:5432'), (s) => s.tag('p', '').set('p', { lamp: 'yellow' }).send(['you', 'p'], { label: 'sh', color: 'green' })],
      ['No shell in the image?', 'Small images may have no tools at all. kubectl debug adds a temporary container to the Pod, with the tools you choose.', sh('$ kubectl debug -it web --image=busybox:1.28 --target=web\nDefaulting debug container name to debugger-8xzrl.\n/ #'), (s) => s.show('dbg', { from: 'drop' }).tag('dbg', 'Temporary', 'info', { at: 0.8 }).send(['you', 'dbg'], { at: 0.8, color: 'yellow' })],
      ['Copies and nodes', 'You can also debug a copy of the Pod, or open a shell on a node itself.', sh('$ kubectl debug web -it --copy-to=web-debug --image=ubuntu\n$ kubectl debug node/kind-worker -it --image=ubuntu'), (s) => s.tag('dbg', '').send(['you', 'n1'], { color: 'orange' })],
    ],
    keep: [['kubectl describe pod', 'Events and states.'], ['kubectl logs --previous', 'Output of the crashed run.'], ['kubectl exec -it POD -- sh', 'A shell inside.'], ['kubectl debug', 'A temporary container with tools.']],
    q: ['A container crashed and was restarted. How do you see what the crashed run printed?', ['kubectl logs POD --previous', 'kubectl get events only', 'kubectl exec into the old container'], 0, '--previous reads the log of the last terminated instance.'],
  }),
};
