import type { Lab } from '.';
import { all, deployYaml, exists, get, gone, image, list, need, pods, ready, rolled, said, tried } from './help';

const RS = `apiVersion: apps/v1
kind: ReplicaSet
metadata:
  name: web
spec:
  replicas: 3
  selector:
    matchLabels:
      app: web
  template:
    metadata:
      labels:
        app: web
    spec:
      containers:
      - name: nginx
        image: nginx
`;
const STS = `apiVersion: v1
kind: Service
metadata:
  name: db
spec:
  clusterIP: None
  selector:
    app: db
  ports:
  - port: 80
---
apiVersion: apps/v1
kind: StatefulSet
metadata:
  name: db
spec:
  serviceName: db
  replicas: 3
  selector:
    matchLabels:
      app: db
  template:
    metadata:
      labels:
        app: db
    spec:
      containers:
      - name: db
        image: nginx
        volumeMounts:
        - {name: data, mountPath: /data}
  volumeClaimTemplates:
  - metadata:
      name: data
    spec:
      accessModes: ["ReadWriteOnce"]
      resources:
        requests:
          storage: 1Gi
`;
const DS = `apiVersion: apps/v1
kind: DaemonSet
metadata:
  name: agent
spec:
  selector:
    matchLabels:
      app: agent
  template:
    metadata:
      labels:
        app: agent
    spec:
      containers:
      - name: agent
        image: fluent/fluent-bit
`;
const JOB = `apiVersion: batch/v1
kind: Job
metadata:
  name: work
spec:
  completions: 4
  parallelism: 2
  template:
    spec:
      restartPolicy: Never
      containers:
      - name: work
        image: busybox:1.28
        command: ["sh", "-c", "echo working; sleep 5; echo finished"]
`;

export const labs: Lab[] = [
  {
    id: 'replicasets',
    intro: 'Make a ReplicaSet and try to push it away from three Pods.',
    files: { 'rs.yaml': RS },
    tasks: [
      { do: 'Apply rs.yaml.', hint: 'kubectl apply -f rs.yaml', answer: 'kubectl apply -f rs.yaml', check: (t) => need(pods(t, { app: 'web' }).filter(ready).length === 3, 'Three Pods with app=web should be ready.') },
      { do: 'Add a stray Pod with the same label and watch it be removed.', hint: 'kubectl run extra --image=nginx -l app=web, then kubectl get pods', answer: 'kubectl run extra --image=nginx -l app=web\nsleep 10\nkubectl get pods', check: (t) => all(tried(t, /^kubectl run .*app=web/, 'Run a Pod with the label app=web.'), need(!get(t, 'Pod', 'extra'), 'The extra Pod has not been removed yet.')) },
      { do: 'Delete the ReplicaSet, and with it its Pods.', hint: 'kubectl delete replicaset web', answer: 'kubectl delete replicaset web', check: (t) => all(gone(t, 'ReplicaSet', 'web'), need(!pods(t, { app: 'web' }).length, 'The Pods are still going.')) },
    ],
  },
  {
    id: 'deployments',
    intro: 'Follow a Deployment down to its ReplicaSets.',
    files: { 'web.yaml': deployYaml('web', 'nginx:1.29', 3) },
    setup: ['kubectl apply -f web.yaml'],
    tasks: [
      { do: 'List the Deployment, its ReplicaSet and its Pods with one command.', hint: 'kubectl get deployments,replicasets,pods', answer: 'kubectl get deployments,replicasets,pods', check: (t) => said(t, /^kubectl get /, /deployment\.apps\/web[\s\S]*replicaset\.apps\/web-/, 'Ask for the three kinds in one command, separated by commas.') },
      { do: 'Change the image to nginx:1.30.', hint: 'kubectl set image deployment/web web=nginx:1.30', answer: 'kubectl set image deployment/web web=nginx:1.30', check: (t) => all(image(t, 'web', 'nginx:1.30'), rolled(t, 'web', 3)) },
      { do: 'List the ReplicaSets. The old one stays, with no Pods.', hint: 'kubectl get replicasets', answer: 'kubectl get replicasets', check: (t) => need(list(t, 'ReplicaSet').length === 2 && !!t.did(/^kubectl get (rs|replicasets?)\b/), 'List the ReplicaSets with kubectl get replicasets.') },
    ],
  },
  {
    id: 'rolling-updates',
    intro: 'Set the pace of an update so that the app never has fewer than four Pods serving.',
    files: { 'web.yaml': deployYaml('web', 'nginx:1.29', 4).replace('  replicas: 4\n', '  replicas: 4\n  strategy:\n    rollingUpdate:\n      maxSurge: 25%\n      maxUnavailable: 25%\n') },
    setup: ['kubectl apply -f web.yaml'],
    tasks: [
      { do: 'In web.yaml set maxUnavailable to 0 and apply.', hint: "sed -i 's/maxUnavailable: 25%/maxUnavailable: 0/' web.yaml, then kubectl apply -f web.yaml", answer: "sed -i 's/maxUnavailable: 25%/maxUnavailable: 0/' web.yaml\nkubectl apply -f web.yaml", check: (t) => need(String(get(t, 'Deployment', 'web')?.spec.strategy?.rollingUpdate?.maxUnavailable) === '0', 'maxUnavailable should be 0 in the cluster.') },
      { do: 'Update the image to nginx:1.30 and watch the rollout.', hint: 'kubectl set image deployment/web web=nginx:1.30, then kubectl rollout status deployment/web', answer: 'kubectl set image deployment/web web=nginx:1.30\nkubectl rollout status deployment/web', check: (t) => all(said(t, /^kubectl rollout status/, /successfully rolled out/, 'Watch with kubectl rollout status.'), rolled(t, 'web', 4)) },
      { do: 'Read the events to see the Pods moving over step by step.', hint: 'kubectl describe deployment web', answer: 'kubectl describe deployment web', check: (t) => said(t, /^kubectl describe (deploy|deployments?)[ /]web/, /Scaled (up|down)/, 'Describe the Deployment.') },
    ],
  },
  {
    id: 'rollbacks',
    intro: 'A Deployment with some history. Release something broken and go back.',
    files: { 'web.yaml': deployYaml('web', 'nginx:1.29', 3) },
    setup: ['kubectl apply -f web.yaml', 'kubectl set image deployment/web web=nginx:1.30'],
    tasks: [
      { do: 'Show the history of the Deployment.', hint: 'kubectl rollout history deployment/web', answer: 'kubectl rollout history deployment/web', check: (t) => said(t, /^kubectl rollout history/, /REVISION/, 'Use kubectl rollout history.') },
      { do: 'Release the image nginx:9.9, which does not exist.', hint: 'kubectl set image deployment/web web=nginx:9.9', answer: 'kubectl set image deployment/web web=nginx:9.9\nsleep 8', check: (t) => need(get(t, 'Deployment', 'web')?.spec.template.spec.containers[0].image === 'nginx:9.9', 'Set the image to nginx:9.9.') },
      { do: 'Undo the last rollout.', hint: 'kubectl rollout undo deployment/web', answer: 'kubectl rollout undo deployment/web', check: (t) => all(image(t, 'web', 'nginx:1.30'), rolled(t, 'web', 3)) },
      { do: 'Go back to revision 1.', hint: 'kubectl rollout undo deployment/web --to-revision=1', answer: 'kubectl rollout undo deployment/web --to-revision=1', check: (t) => all(image(t, 'web', 'nginx:1.29'), rolled(t, 'web', 3)) },
    ],
  },
  {
    id: 'statefulsets',
    intro: 'Three numbered Pods, each with its own disk.',
    files: { 'db.yaml': STS },
    tasks: [
      { do: 'Apply db.yaml and wait for all three Pods.', hint: 'kubectl apply -f db.yaml, then kubectl get pods', answer: 'kubectl apply -f db.yaml\nsleep 20\nkubectl get pods', check: (t) => all(need(['db-0', 'db-1', 'db-2'].every((n) => ready(get(t, 'Pod', n))), 'db-0, db-1 and db-2 should all be ready.'), said(t, /^kubectl get (pods?|po)\b/, /db-2/, 'List the Pods.')) },
      { do: 'See that each has its own claim.', hint: 'kubectl get pvc', answer: 'kubectl get pvc', check: (t) => said(t, /^kubectl get (pvc|persistentvolumeclaims?)\b/, /data-db-2/, 'Use kubectl get pvc.') },
      { do: 'Write a file on db-1, delete the Pod, and read the file in the new db-1.', hint: "kubectl exec db-1 -- sh -c 'echo saved > /data/f', kubectl delete pod db-1, wait, kubectl exec db-1 -- cat /data/f", answer: "kubectl exec db-1 -- sh -c 'echo saved > /data/f'\nkubectl delete pod db-1\nsleep 10\nkubectl exec db-1 -- cat /data/f", check: (t) => all(tried(t, /^kubectl delete (pods?|po)[ /]db-1/, 'Delete db-1.'), said(t, /^kubectl exec db-1 .*cat/, /saved/, 'Read the file in the new db-1.')), after: 'Same name, same disk.' },
      { do: 'Scale to 2. Which Pod goes?', hint: 'kubectl scale statefulset db --replicas=2', answer: 'kubectl scale statefulset db --replicas=2', check: (t) => need(!get(t, 'Pod', 'db-2') && !!get(t, 'PersistentVolumeClaim', 'data-db-2'), 'db-2 should be gone, and its claim still there.') },
    ],
  },
  {
    id: 'daemonsets',
    intro: 'Run one agent on every worker node.',
    files: { 'agent.yaml': DS },
    tasks: [
      { do: 'Apply agent.yaml and list the Pods with their nodes.', hint: 'kubectl apply -f agent.yaml, then kubectl get pods -o wide', answer: 'kubectl apply -f agent.yaml\nsleep 8\nkubectl get pods -o wide', check: (t) => all(need(pods(t, { app: 'agent' }).filter(ready).length === 2, 'There should be one ready agent on each worker.'), said(t, /^kubectl get (pods?|po)\b/, /agent-/, 'List the Pods.')) },
      { do: 'Look at the DaemonSets of the system.', hint: 'kubectl get daemonsets -n kube-system', answer: 'kubectl get daemonsets -n kube-system', check: (t) => said(t, /^kubectl get (ds|daemonsets?)\b.*kube-system/, /kube-proxy/, 'Add -n kube-system.') },
      { do: 'Limit the agent to nodes labelled disktype=ssd, and label kind-worker2 that way.', hint: "kubectl label nodes kind-worker2 disktype=ssd, then kubectl patch daemonset agent -p '{\"spec\":{\"template\":{\"spec\":{\"nodeSelector\":{\"disktype\":\"ssd\"}}}}}'", answer: 'kubectl label nodes kind-worker2 disktype=ssd\nkubectl patch daemonset agent -p \'{"spec":{"template":{"spec":{"nodeSelector":{"disktype":"ssd"}}}}}\'', check: (t) => need(pods(t, { app: 'agent' }).length === 1 && pods(t, { app: 'agent' })[0].spec.nodeName === 'kind-worker2', 'Only kind-worker2 should run an agent now.') },
    ],
  },
  {
    id: 'jobs',
    intro: 'A piece of work that must succeed four times, two at a time.',
    files: { 'job.yaml': JOB },
    tasks: [
      { do: 'Apply job.yaml.', hint: 'kubectl apply -f job.yaml', answer: 'kubectl apply -f job.yaml', check: (t) => exists(t, 'Job', 'work') },
      { do: 'Wait until the Job is complete.', hint: 'kubectl wait --for=condition=complete job/work --timeout=60s', answer: 'kubectl wait --for=condition=complete job/work --timeout=60s', check: (t) => all(need((get(t, 'Job', 'work')?.status?.succeeded ?? 0) === 4, 'The Job is not done yet.'), tried(t, /^kubectl (wait|get (jobs?|pods?))/, 'Look at it with kubectl get jobs or kubectl wait.')) },
      { do: 'Read the output of one of its Pods.', hint: 'kubectl logs job/work', answer: 'kubectl logs job/work', check: (t) => said(t, /^kubectl logs /, /finished/, 'Use kubectl logs job/work.') },
      { do: 'Delete the Job and its Pods.', hint: 'kubectl delete job work', answer: 'kubectl delete job work', check: (t) => gone(t, 'Job', 'work') },
    ],
  },
  {
    id: 'cronjobs',
    intro: 'Make a CronJob, run it now, and pause it.',
    tasks: [
      { do: 'Create a CronJob called hello that echoes Hello every minute.', hint: 'kubectl create cronjob hello --image=busybox:1.28 --schedule="*/1 * * * *" -- echo Hello', answer: 'kubectl create cronjob hello --image=busybox:1.28 --schedule="*/1 * * * *" -- echo Hello', check: (t) => exists(t, 'CronJob', 'hello') },
      { do: 'Do not wait: create a Job called now from the CronJob and read its logs.', hint: 'kubectl create job now --from=cronjob/hello, then kubectl logs job/now', answer: 'kubectl create job now --from=cronjob/hello\nsleep 8\nkubectl logs job/now', check: (t) => all(exists(t, 'Job', 'now'), said(t, /^kubectl logs .*now/, /Hello/, 'Read the logs of the Job now.')) },
      { do: 'Suspend the CronJob.', hint: 'kubectl patch cronjob hello -p \'{"spec":{"suspend":true}}\'', answer: 'kubectl patch cronjob hello -p \'{"spec":{"suspend":true}}\'', check: (t) => need(get(t, 'CronJob', 'hello')?.spec.suspend === true, 'spec.suspend should be true.') },
    ],
  },
  {
    id: 'owners-and-cleanup',
    intro: 'Find out who owns what, then delete an owner and keep its children.',
    files: { 'web.yaml': deployYaml('web', 'nginx', 2) },
    setup: ['kubectl apply -f web.yaml'],
    tasks: [
      { do: 'Find the owner of the Pods in their YAML.', hint: 'kubectl get pods -o yaml', answer: 'kubectl get pods -o yaml', check: (t) => said(t, /^kubectl get (pods?|po)\b.*-o[ =]?yaml/, /ownerReferences/, 'Print the Pods as YAML.') },
      { do: 'Delete the Deployment, but leave its ReplicaSet and Pods running.', hint: 'kubectl delete deployment web --cascade=orphan', answer: 'kubectl delete deployment web --cascade=orphan', check: (t) => all(gone(t, 'Deployment', 'web'), need(list(t, 'ReplicaSet').length === 1 && pods(t, { app: 'web' }).length === 2, 'The ReplicaSet and both Pods should still be there.')) },
      { do: 'Now delete the orphaned ReplicaSet in the normal way.', hint: 'kubectl delete replicasets -l app=web', answer: 'kubectl delete replicasets -l app=web', check: (t) => need(!list(t, 'ReplicaSet').length && !pods(t, { app: 'web' }).length, 'The ReplicaSet and its Pods should be gone.') },
    ],
  },
  {
    id: 'canary-releases',
    intro: 'Three stable Pods are behind the Service shop. Add one canary Pod of the new version.',
    files: {
      'stable.yaml': `apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: shop-stable\nspec:\n  replicas: 3\n  selector:\n    matchLabels: {app: shop, track: stable}\n  template:\n    metadata:\n      labels: {app: shop, track: stable}\n    spec:\n      containers:\n      - name: shop\n        image: gcr.io/google-samples/hello-app:1.0\n---\napiVersion: v1\nkind: Service\nmetadata:\n  name: shop\nspec:\n  selector: {app: shop}\n  ports:\n  - port: 80\n    targetPort: 8080\n`,
      'canary.yaml': `apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: shop-canary\nspec:\n  replicas: 1\n  selector:\n    matchLabels: {app: shop, track: canary}\n  template:\n    metadata:\n      labels: {app: shop, track: canary}\n    spec:\n      containers:\n      - name: shop\n        image: gcr.io/google-samples/hello-app:2.0\n`,
    },
    setup: ['kubectl apply -f stable.yaml'],
    tasks: [
      { do: 'Apply the canary.', hint: 'kubectl apply -f canary.yaml', answer: 'kubectl apply -f canary.yaml', check: (t) => rolled(t, 'shop-canary', 1) },
      { do: 'Call the Service a few times from a Pod and look for both versions.', hint: "kubectl run -it --rm caller --image=busybox:1.28 -- sh -c 'for i in 1 2 3 4 5 6 7 8; do wget -qO- http://shop; done'", answer: "kubectl run -it --rm caller --image=busybox:1.28 -- sh -c 'for i in 1 2 3 4 5 6 7 8; do wget -qO- http://shop; done'", check: (t) => need(t.ran.some((r) => /Version: 1\.0/.test(r.out) && /Version: 2\.0/.test(r.out)), 'Call the Service several times, until you see Version 1.0 and 2.0.') },
      { do: 'Withdraw the canary by scaling it to zero.', hint: 'kubectl scale deployment shop-canary --replicas=0', answer: 'kubectl scale deployment shop-canary --replicas=0', check: (t) => need(!pods(t, { app: 'shop', track: 'canary' }).length, 'No canary Pod should be left.') },
    ],
  },
];
