import type { Lab } from '.';
import { all, deployYaml, exists, get, gone, need, podReady, podYaml, pods, ran, ready, restarts, said, serviceYaml } from './help';

export const labs: Lab[] = [
  {
    id: 'pod-lifecycle',
    intro: 'Two Pods that finish: one well, one badly.',
    files: {
      'ok.yaml': podYaml('ok', 'busybox:1.28', '  restartPolicy: Never\n', '    command: ["sh", "-c", "echo done"]\n'),
      'bad.yaml': podYaml('bad', 'busybox:1.28', '  restartPolicy: Never\n', '    command: ["sh", "-c", "echo broken; exit 1"]\n'),
    },
    tasks: [
      { do: 'Apply both files and list the Pods.', hint: 'kubectl apply -f ok.yaml -f bad.yaml, then kubectl get pods', answer: 'kubectl apply -f ok.yaml -f bad.yaml\nsleep 8\nkubectl get pods', check: (t) => said(t, /^kubectl get (pods?|po)\b/, /ok\s+0\/1\s+Completed/, 'Apply both and list the Pods.') },
      { do: 'Print the phase of the Pod bad.', hint: "kubectl get pod bad -o jsonpath='{.status.phase}'", answer: "kubectl get pod bad -o jsonpath='{.status.phase}'", check: (t) => said(t, /bad.*phase/, /Failed/, 'Use jsonpath with .status.phase.') },
      { do: 'Find the exit code of its container.', hint: 'kubectl describe pod bad', answer: 'kubectl describe pod bad', check: (t) => said(t, /^kubectl describe (pods?|po)[ /]bad/, /Exit Code:\s+1/, 'Describe the Pod bad.') },
    ],
  },
  {
    id: 'restart-policy',
    intro: 'The same failing program under two restart policies.',
    files: {
      'onfailure.yaml': podYaml('retry', 'busybox:1.28', '  restartPolicy: OnFailure\n', '    command: ["sh", "-c", "sleep 1; exit 1"]\n'),
      'never.yaml': podYaml('once', 'busybox:1.28', '  restartPolicy: Never\n', '    command: ["sh", "-c", "sleep 1; exit 1"]\n'),
    },
    tasks: [
      { do: 'Apply both files.', hint: 'kubectl apply -f onfailure.yaml -f never.yaml', answer: 'kubectl apply -f onfailure.yaml -f never.yaml', check: (t) => all(exists(t, 'Pod', 'retry'), exists(t, 'Pod', 'once')) },
      { do: 'Wait half a minute, then compare the RESTARTS column.', hint: 'kubectl get pods', answer: 'sleep 40\nkubectl get pods', check: (t) => all(need(restarts(get(t, 'Pod', 'retry')) >= 2, 'Wait until retry has restarted a few times.'), ran(t, /^kubectl get (pods?|po)\b/, 'List the Pods.')) },
      { do: 'See the events that explain the waiting between restarts.', hint: 'kubectl describe pod retry', answer: 'kubectl describe pod retry', check: (t) => said(t, /^kubectl describe (pods?|po)[ /]retry/, /Back-?off/i, 'Describe the Pod retry and read its events.') },
    ],
  },
  {
    id: 'init-containers',
    intro: 'This Pod waits for a Service called db before its app may start.',
    files: {
      'app.yaml': `apiVersion: v1
kind: Pod
metadata:
  name: app
spec:
  initContainers:
  - name: wait-for-db
    image: busybox:1.28
    command: ["sh", "-c", "until nslookup db; do echo waiting; sleep 2; done"]
  containers:
  - name: app
    image: nginx
`,
      'db.yaml': 'apiVersion: v1\nkind: Service\nmetadata:\n  name: db\nspec:\n  ports:\n  - port: 5432\n',
    },
    tasks: [
      { do: 'Apply app.yaml and check its STATUS.', hint: 'kubectl apply -f app.yaml, then kubectl get pods', answer: 'kubectl apply -f app.yaml\nsleep 5\nkubectl get pods', check: (t) => said(t, /^kubectl get (pods?|po)\b/, /Init:0\/1/, 'Apply the file and list the Pods.') },
      { do: 'Read the logs of the init container.', hint: 'kubectl logs app -c wait-for-db', answer: 'kubectl logs app -c wait-for-db', check: (t) => said(t, /^kubectl logs .*wait-for-db/, /waiting/, 'Choose the container with -c wait-for-db.') },
      { do: 'Create the Service it is waiting for, and let the app start.', hint: 'kubectl apply -f db.yaml', answer: 'kubectl apply -f db.yaml', check: (t) => podReady(t, 'app') },
    ],
  },
  {
    id: 'sidecar-containers',
    intro: 'A web server with a helper that prints its log file.',
    files: {
      'app.yaml': `apiVersion: v1
kind: Pod
metadata:
  name: app
spec:
  volumes:
  - name: logs
    emptyDir: {}
  initContainers:
  - name: shipper
    image: busybox:1.28
    restartPolicy: Always
    command: ["sh", "-c", "tail -F /logs/app.log"]
    volumeMounts:
    - {name: logs, mountPath: /logs}
  containers:
  - name: app
    image: busybox:1.28
    command: ["sh", "-c", "while true; do echo request handled >> /logs/app.log; sleep 3; done"]
    volumeMounts:
    - {name: logs, mountPath: /logs}
`,
    },
    tasks: [
      { do: 'Apply the file. The Pod should show 2/2 ready.', hint: 'kubectl apply -f app.yaml, then kubectl get pods', answer: 'kubectl apply -f app.yaml\nsleep 8\nkubectl get pods', check: (t) => all(podReady(t, 'app'), said(t, /^kubectl get (pods?|po)\b/, /2\/2/, 'List the Pods and look for 2/2.')) },
      { do: 'Read what the sidecar prints.', hint: 'kubectl logs app -c shipper', answer: 'kubectl logs app -c shipper', check: (t) => said(t, /^kubectl logs .*shipper/, /request handled/, 'Use -c shipper.') },
    ],
  },
  {
    id: 'sharing-in-a-pod',
    intro: 'One container writes a web page, the other serves it. They share a folder and an address.',
    files: {
      'two.yaml': `apiVersion: v1
kind: Pod
metadata:
  name: two
spec:
  volumes:
  - name: html
    emptyDir: {}
  containers:
  - name: nginx
    image: nginx
    volumeMounts:
    - {name: html, mountPath: /usr/share/nginx/html}
  - name: writer
    image: busybox:1.28
    command: ["sh", "-c", "echo 'Hello from the writer' > /out/index.html; sleep 3600"]
    volumeMounts:
    - {name: html, mountPath: /out}
`,
    },
    tasks: [
      { do: 'Apply two.yaml.', hint: 'kubectl apply -f two.yaml', answer: 'kubectl apply -f two.yaml', check: (t) => podReady(t, 'two') },
      { do: 'From the writer, fetch the page from nginx through localhost.', hint: 'kubectl exec two -c writer -- wget -qO- http://localhost', answer: 'kubectl exec two -c writer -- wget -qO- http://localhost', check: (t) => said(t, /^kubectl exec .*writer.*localhost/, /Hello from the writer/, 'Run wget against http://localhost in the writer container.') },
      { do: 'Change the page from the writer and fetch it again.', hint: "kubectl exec two -c writer -- sh -c 'echo changed > /out/index.html'", answer: "kubectl exec two -c writer -- sh -c 'echo changed > /out/index.html'\nkubectl exec two -c nginx -- cat /usr/share/nginx/html/index.html", check: (t) => said(t, /^kubectl exec .*two.*nginx.*(cat|curl)/, /changed/, 'Write the new page, then read it from the nginx container.') },
    ],
  },
  {
    id: 'liveness-probes',
    intro: 'This program creates a file, and removes it after a while. The liveness probe checks for the file.',
    files: {
      'live.yaml': podYaml('live', 'busybox:1.28', '', '    command: ["sh", "-c", "touch /tmp/healthy; sleep 20; rm /tmp/healthy; sleep 600"]\n    livenessProbe:\n      exec:\n        command: ["cat", "/tmp/healthy"]\n      initialDelaySeconds: 5\n      periodSeconds: 5\n'),
    },
    tasks: [
      { do: 'Apply live.yaml.', hint: 'kubectl apply -f live.yaml', answer: 'kubectl apply -f live.yaml', check: (t) => exists(t, 'Pod', 'live') },
      { do: 'Wait about a minute, then look for the failed probe in the events.', hint: 'kubectl describe pod live', answer: 'sleep 60\nkubectl describe pod live', check: (t) => said(t, /^kubectl describe (pods?|po)[ /]live/, /Liveness probe failed/, 'Wait, then describe the Pod.') },
      { do: 'Check how often it has been restarted.', hint: 'kubectl get pod live', answer: 'kubectl get pod live', check: (t) => all(need(restarts(get(t, 'Pod', 'live')) >= 1, 'Wait for the first restart.'), ran(t, /^kubectl get (pods?|po)\b/, 'List the Pod.')) },
    ],
  },
  {
    id: 'readiness-probes',
    intro: 'Two web Pods behind a Service. A Pod only counts as ready while the file /tmp/ready exists, and neither has it yet.',
    files: { 'web.yaml': deployYaml('web', 'nginx', 2, '        readinessProbe:\n          exec:\n            command: ["cat", "/tmp/ready"]\n          periodSeconds: 3\n') + '---\n' + serviceYaml('web', 80) },
    setup: ['kubectl apply -f web.yaml'],
    tasks: [
      { do: 'List the Pods and the EndpointSlices. The Pods run, but are not ready.', hint: 'kubectl get pods, then kubectl get endpointslices', answer: 'sleep 5\nkubectl get pods\nkubectl get endpointslices', check: (t) => all(said(t, /^kubectl get (pods?|po)\b/, /0\/1\s+Running/, 'List the Pods.'), ran(t, /endpointslices?/, 'List the EndpointSlices.')) },
      { do: 'Make one Pod ready: create the file in it.', hint: 'kubectl exec POD-NAME -- touch /tmp/ready (kubectl exec deployment/web -- touch /tmp/ready picks one)', answer: 'kubectl exec deployment/web -- touch /tmp/ready', check: (t) => need(pods(t, { app: 'web' }).filter(ready).length === 1, 'Exactly one Pod should become ready. Wait a few seconds after creating the file.') },
      { do: 'Look at the Service again. Only the ready Pod is an endpoint.', hint: 'kubectl describe service web', answer: 'kubectl describe service web', check: (t) => said(t, /^kubectl (describe|get) (svc|services?|endpointslices?|ep|endpoints)\b/, /10\.244\./, 'Describe the Service.') },
    ],
  },
  {
    id: 'pod-termination',
    intro: 'See what deleting looks like, with a normal grace period and with none.',
    setup: ['kubectl run a --image=nginx', 'kubectl run b --image=nginx'],
    tasks: [
      { do: 'Read the grace period of Pod a.', hint: "kubectl get pod a -o jsonpath='{.spec.terminationGracePeriodSeconds}'", answer: "kubectl get pod a -o jsonpath='{.spec.terminationGracePeriodSeconds}'", check: (t) => said(t, /terminationGracePeriodSeconds/, /30/, 'Use jsonpath with .spec.terminationGracePeriodSeconds.') },
      { do: 'Delete a in the normal way.', hint: 'kubectl delete pod a', answer: 'kubectl delete pod a', check: (t) => gone(t, 'Pod', 'a') },
      { do: 'Delete b at once, without waiting. Read the warning.', hint: 'kubectl delete pod b --grace-period=0 --force', answer: 'kubectl delete pod b --grace-period=0 --force', check: (t) => all(gone(t, 'Pod', 'b'), said(t, /--force/, /Immediate deletion/, 'Use --grace-period=0 --force.')) },
    ],
  },
  {
    id: 'static-pods',
    intro: 'The control plane runs from files on its node. Delete one of its Pods and see what happens.',
    tasks: [
      { do: 'List the system Pods. Static Pods end in the node’s name.', hint: 'kubectl get pods -n kube-system', answer: 'kubectl get pods -n kube-system', check: (t) => said(t, /^kubectl get (pods?|po)\b.*kube-system/, /kube-scheduler-kind-control-plane/, 'List the Pods in kube-system.') },
      { do: 'Delete the scheduler’s Pod.', hint: 'kubectl delete pod kube-scheduler-kind-control-plane -n kube-system', answer: 'kubectl delete pod kube-scheduler-kind-control-plane -n kube-system', check: (t) => ran(t, /^kubectl delete (pods?|po)\b.*kube-scheduler/, 'Delete the scheduler Pod.') },
      { do: 'List the system Pods again.', hint: 'kubectl get pods -n kube-system', answer: 'sleep 5\nkubectl get pods -n kube-system', check: (t) => said(t, /^kubectl get (pods?|po)\b.*kube-system/, /kube-scheduler-kind-control-plane/, 'List them again.'), after: 'It is back: the kubelet still has the file.' },
    ],
  },
  {
    id: 'debugging-pods',
    intro: 'Two broken Pods. Find out what is wrong with each and repair them.',
    files: {
      'broken.yaml': podYaml('one', 'ngnix') + '---\n' + podYaml('two', 'busybox:1.28', '', '    command: ["sh", "-c", "if [ -z \\"$DB_HOST\\" ]; then echo DB_HOST is not set; exit 1; fi; sleep 3600"]\n'),
    },
    setup: ['kubectl apply -f broken.yaml'],
    tasks: [
      { do: 'Find the reason Pod one does not start.', hint: 'kubectl describe pod one', answer: 'sleep 10\nkubectl describe pod one', check: (t) => said(t, /^kubectl describe (pods?|po)[ /]one/, /ngnix/, 'Describe Pod one and read the events.') },
      { do: 'Fix Pod one: set the image of its container (called one) to nginx.', hint: 'kubectl set image pod/one one=nginx', answer: 'kubectl set image pod/one one=nginx', check: (t) => podReady(t, 'one') },
      { do: 'Find what Pod two printed before it stopped.', hint: 'kubectl logs two --previous', answer: 'sleep 5\nkubectl logs two --previous', check: (t) => said(t, /^kubectl logs .*two/, /DB_HOST is not set/, 'Read the logs of the crashed run.') },
      { do: 'Fix Pod two: delete it and run it again with the variable DB_HOST=db.', hint: 'kubectl delete pod two, then kubectl run two --image=busybox:1.28 --env=DB_HOST=db --command -- sleep 3600', answer: 'kubectl delete pod two\nkubectl run two --image=busybox:1.28 --env=DB_HOST=db --command -- sleep 3600', check: (t) => all(podReady(t, 'two'), need((get(t, 'Pod', 'two')?.spec.containers[0].env ?? []).some((e: { name: string }) => e.name === 'DB_HOST'), 'Give the new Pod the variable DB_HOST.')) },
    ],
  },
];
