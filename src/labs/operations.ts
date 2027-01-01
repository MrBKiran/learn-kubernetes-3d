import type { Lab } from '.';
import { all, deployYaml, exists, get, need, pods, podReady, ready, rolled, said, serviceYaml, tried } from './help';

const W = { files: { 'web.yaml': deployYaml('web', 'nginx', 4) }, setup: ['kubectl apply -f web.yaml'] };

export const labs: Lab[] = [
  {
    id: 'upgrades',
    intro: 'Practise the part of an upgrade that happens in the cluster: empty a node, then give it back. The upgrade commands on the machine itself are not part of this lab.',
    ...W,
    tasks: [
      { do: 'Check the versions of the nodes.', hint: 'kubectl get nodes', answer: 'kubectl get nodes', check: (t) => said(t, /^kubectl get (nodes?|no)\b/, /v1\.38/, 'Use kubectl get nodes.') },
      { do: 'Drain kind-worker.', hint: 'kubectl drain kind-worker --ignore-daemonsets', answer: 'kubectl drain kind-worker --ignore-daemonsets', check: (t) => need(get(t, 'Node', 'kind-worker')?.spec.unschedulable && !pods(t, { app: 'web' }).some((p) => p.spec.nodeName === 'kind-worker'), 'Drain the node.') },
      { do: 'Imagine the upgrade is done. Uncordon the node.', hint: 'kubectl uncordon kind-worker', answer: 'kubectl uncordon kind-worker', check: (t) => need(!get(t, 'Node', 'kind-worker')?.spec.unschedulable, 'Uncordon the node.') },
    ],
  },
  {
    id: 'logging',
    intro: 'A Pod that prints a line every second.',
    files: { 'counter.yaml': 'apiVersion: v1\nkind: Pod\nmetadata:\n  name: counter\nspec:\n  containers:\n  - name: count\n    image: busybox:1.28\n    args: [/bin/sh, -c, \'i=0; while true; do echo "$i: $(date)"; i=$((i+1)); sleep 1; done\']\n' },
    tasks: [
      { do: 'Apply counter.yaml.', hint: 'kubectl apply -f counter.yaml', answer: 'kubectl apply -f counter.yaml', check: (t) => podReady(t, 'counter') },
      { do: 'Read only its last five lines.', hint: 'kubectl logs counter --tail=5', answer: 'sleep 10\nkubectl logs counter --tail=5', check: (t) => said(t, /logs counter .*--tail/, /\d+: /, 'Use --tail=5.') },
      { do: 'Follow the output as it comes. Press Ctrl+C to stop.', hint: 'kubectl logs counter -f', answer: 'kubectl logs counter -f', stop: 4, check: (t) => tried(t, /logs .*(-f\b|--follow)/, 'Use kubectl logs counter -f.') },
    ],
  },
  {
    id: 'monitoring',
    intro: 'Measure what the Pods use.',
    ...W,
    tasks: [
      { do: 'Try kubectl top pods. Nothing measures yet.', hint: 'kubectl top pods', answer: 'kubectl top pods', check: (t) => said(t, /^kubectl top pods?/, /Metrics API not available/, 'Run kubectl top pods.') },
      { do: 'Install metrics-server.', hint: 'kubectl apply -f https://github.com/kubernetes-sigs/metrics-server/releases/latest/download/components.yaml', answer: 'kubectl apply -f https://github.com/kubernetes-sigs/metrics-server/releases/latest/download/components.yaml', check: (t) => exists(t, 'Deployment', 'metrics-server', 'kube-system') },
      { do: 'Wait a little, then measure Pods and nodes.', hint: 'kubectl top pods, then kubectl top nodes', answer: 'sleep 40\nkubectl top pods\nkubectl top nodes', check: (t) => all(said(t, /^kubectl top pods?/, /web-/, 'Run kubectl top pods.'), said(t, /^kubectl top nodes?/, /kind-worker/, 'Run kubectl top nodes.')) },
    ],
  },
  {
    id: 'self-healing',
    intro: 'Switch a node off and watch the cluster put the Pods somewhere else. The cluster waits a few minutes before it gives up on a node, so the clock runs while you sleep.',
    ...W,
    tasks: [
      { do: 'Stop kind-worker2.', hint: 'docker stop kind-worker2', answer: 'docker stop kind-worker2', check: (t) => need(t.sim.c.stopped.has('kind-worker2'), 'Use docker stop kind-worker2.') },
      { do: 'Wait about six minutes (sleep 360), then list the Pods with their nodes.', hint: 'sleep 360, then kubectl get pods -o wide', answer: 'sleep 400\nkubectl get pods -o wide', check: (t) => all(need(pods(t, { app: 'web' }).filter((p) => ready(p) && p.spec.nodeName === 'kind-worker').length === 4, 'Four Pods should be running on kind-worker. Wait longer.'), said(t, /^kubectl get (pods?|po)\b/, /kind-worker/, 'List the Pods.')) },
      { do: 'Start the node again.', hint: 'docker start kind-worker2', answer: 'docker start kind-worker2', check: (t) => need(!t.sim.c.stopped.has('kind-worker2'), 'Use docker start kind-worker2.') },
    ],
  },
  {
    id: 'troubleshooting',
    intro: 'The shop does not answer. There is more than one fault. Find them all.',
    files: {
      'shop.yaml': deployYaml('shop', 'ngnix', 2) + '---\n' + serviceYaml('shop', 80, 8080),
    },
    setup: ['kubectl apply -f shop.yaml'],
    tasks: [
      { do: 'Find out why the Pods do not start.', hint: 'kubectl get pods, then kubectl describe pods', answer: 'sleep 10\nkubectl describe pods', check: (t) => said(t, /^kubectl (describe|get) /, /ngnix/, 'Describe the Pods and read the events.') },
      { do: 'Fix the image in shop.yaml and apply.', hint: "sed -i 's/ngnix/nginx/' shop.yaml, then kubectl apply -f shop.yaml", answer: "sed -i 's/ngnix/nginx/' shop.yaml\nkubectl apply -f shop.yaml", check: (t) => rolled(t, 'shop', 2) },
      { do: 'Call the shop from a Pod. It still fails: work out which port is wrong and fix it.', hint: "kubectl run -it --rm look --image=busybox:1.28 -- wget -qO- -T 2 http://shop. Then sed -i 's/targetPort: 8080/targetPort: 80/' shop.yaml", answer: "sed -i 's/targetPort: 8080/targetPort: 80/' shop.yaml\nkubectl apply -f shop.yaml\nkubectl run -it --rm look --image=busybox:1.28 -- wget -qO- -T 2 http://shop", check: (t) => said(t, /wget.*http:\/\/shop/, /Welcome to nginx/, 'Call http://shop from a Pod and get the page.') },
    ],
  },
  {
    id: 'api-versions',
    intro: 'One of these manifests uses an API version that is no longer served.',
    files: { 'old.yaml': 'apiVersion: apps/v1beta1\nkind: Deployment\nmetadata:\n  name: web\nspec:\n  replicas: 1\n  selector:\n    matchLabels: {app: web}\n  template:\n    metadata:\n      labels: {app: web}\n    spec:\n      containers:\n      - name: web\n        image: nginx\n' },
    tasks: [
      { do: 'Apply old.yaml and read the error.', hint: 'kubectl apply -f old.yaml', answer: 'kubectl apply -f old.yaml', check: (t) => said(t, /old\.yaml/, /no matches for kind/, 'Apply the file.') },
      { do: 'Find the versions the cluster serves for apps.', hint: 'kubectl api-versions', answer: 'kubectl api-versions', check: (t) => said(t, /api-versions/, /apps\/v1/, 'Use kubectl api-versions.') },
      { do: 'Correct apiVersion in the file and apply it.', hint: "sed -i 's/apps\\/v1beta1/apps\\/v1/' old.yaml", answer: "sed -i 's/v1beta1/v1/' old.yaml\nkubectl apply -f old.yaml", check: (t) => rolled(t, 'web', 1) },
    ],
  },
];
