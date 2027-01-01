import type { Lab } from '.';
import { all, deployYaml, get, need, podReady, podYaml, ran, restarts, rolled, said, serviceYaml } from './help';

export const labs: Lab[] = [
  {
    id: 'control-plane',
    intro: 'The parts of the control plane run as Pods in the namespace kube-system. Go and look at them.',
    tasks: [
      { do: 'List the Pods of the system.', hint: 'kubectl get pods -n kube-system', answer: 'kubectl get pods -n kube-system', check: (t) => said(t, /^kubectl get (pods?|po)\b.*(-n[ =]?kube-system|--namespace[ =]kube-system|-A)/, /kube-apiserver/, 'Add -n kube-system.') },
      { do: 'Describe the scheduler’s Pod and find which node it runs on.', hint: 'kubectl describe pod kube-scheduler-kind-control-plane -n kube-system', answer: 'kubectl describe pod kube-scheduler-kind-control-plane -n kube-system', check: (t) => said(t, /^kubectl describe (pods?|po)\b.*kube-scheduler/, /kind-control-plane/, 'Describe the scheduler Pod. Do not forget -n kube-system.') },
      { do: 'Read the logs of the controller manager.', hint: 'kubectl logs kube-controller-manager-kind-control-plane -n kube-system', answer: 'kubectl logs kube-controller-manager-kind-control-plane -n kube-system', check: (t) => ran(t, /^kubectl logs .*kube-controller-manager/, 'Use kubectl logs with -n kube-system.') },
    ],
  },
  {
    id: 'api-server',
    intro: 'Look at the API itself: which kinds it serves, and what one object looks like as the server sends it.',
    setup: ['kubectl run web --image=nginx'],
    tasks: [
      { do: 'List the kinds of object the API serves.', hint: 'kubectl api-resources', answer: 'kubectl api-resources', check: (t) => ran(t, /^kubectl api-resources/, 'Use kubectl api-resources.') },
      { do: 'List the API groups and versions.', hint: 'kubectl api-versions', answer: 'kubectl api-versions', check: (t) => ran(t, /^kubectl api-versions/, 'Use kubectl api-versions.') },
      { do: 'Print the Pod web as JSON, which is how the API sends it.', hint: 'kubectl get pod web -o json', answer: 'kubectl get pod web -o json', check: (t) => said(t, /^kubectl get (pods?|po)[ /]web\b.*-o[ =]?json/, /"apiVersion"/, 'Use -o json.') },
    ],
  },
  {
    id: 'scheduler',
    intro: 'big.yaml asks for far more CPU than any node has. See what the scheduler does, then fix it.',
    files: { 'big.yaml': podYaml('big', 'nginx', '', '    resources:\n      requests:\n        cpu: "100"\n') },
    tasks: [
      { do: 'Apply the file and list the Pods.', hint: 'kubectl apply -f big.yaml, then kubectl get pods', answer: 'kubectl apply -f big.yaml\nsleep 3\nkubectl get pods', check: (t) => said(t, /^kubectl get (pods?|po)\b/, /big\s+0\/1\s+Pending/, 'Apply the file and list the Pods.') },
      { do: 'Find out why it is Pending.', hint: 'kubectl describe pod big', answer: 'kubectl describe pod big', check: (t) => said(t, /^kubectl describe (pods?|po)[ /]big\b/, /Insufficient cpu/, 'Describe the Pod and read its events.') },
      { do: 'Fix it: change the request to 100m, delete the Pod and apply again. Type edit big.yaml, or use sed.', hint: "sed -i 's/\"100\"/100m/' big.yaml, then kubectl delete pod big and kubectl apply -f big.yaml", answer: "sed -i 's/\"100\"/100m/' big.yaml\nkubectl delete pod big\nkubectl apply -f big.yaml", check: (t) => podReady(t, 'big') },
    ],
  },
  {
    id: 'controllers',
    intro: 'Create one Deployment and follow the chain of controllers through their events.',
    tasks: [
      { do: 'Create a Deployment web with two replicas of nginx.', hint: 'kubectl create deployment web --image=nginx --replicas=2', answer: 'kubectl create deployment web --image=nginx --replicas=2', check: (t) => rolled(t, 'web', 2) },
      { do: 'Find the ReplicaSet that the Deployment controller made.', hint: 'kubectl get replicasets', answer: 'kubectl get replicasets', check: (t) => said(t, /^kubectl get (rs|replicasets?)\b/, /web-/, 'Use kubectl get replicasets.') },
      { do: 'Read the events to see who did what, in order.', hint: 'kubectl get events', answer: 'kubectl get events', check: (t) => said(t, /^kubectl (get (events?|ev)|events)\b/, /ScalingReplicaSet[\s\S]*|SuccessfulCreate/, 'Use kubectl get events.') },
    ],
  },
  {
    id: 'kubelet',
    intro: 'This Pod’s program ends with an error every time. Watch what the kubelet does about it.',
    files: { 'crash.yaml': podYaml('crash', 'busybox:1.28', '', '    command: ["sh", "-c", "echo starting; sleep 2; exit 1"]\n') },
    tasks: [
      { do: 'Apply crash.yaml and wait a while, then list the Pods.', hint: 'kubectl apply -f crash.yaml, then kubectl get pods after half a minute', answer: 'kubectl apply -f crash.yaml\nsleep 45\nkubectl get pods', check: (t) => all(need(restarts(get(t, 'Pod', 'crash')) >= 2, 'Wait until the Pod has restarted a couple of times.'), said(t, /^kubectl get (pods?|po)\b/, /crash/, 'List the Pods and look at RESTARTS.')) },
      { do: 'Read what the last run that crashed had printed.', hint: 'kubectl logs crash --previous', answer: 'kubectl logs crash --previous', check: (t) => said(t, /^kubectl logs .*(--previous|-p)\b/, /starting/, 'Add --previous.') },
      { do: 'Describe the Pod and find the reason the container stopped.', hint: 'kubectl describe pod crash', answer: 'kubectl describe pod crash', check: (t) => said(t, /^kubectl describe (pods?|po)[ /]crash\b/, /Exit Code:\s+1/, 'Describe the Pod.') },
    ],
  },
  {
    id: 'kube-proxy-and-dns',
    intro: 'A Service called web is in front of two Pods. Look up its name from inside the cluster and see who makes that work.',
    files: { 'web.yaml': deployYaml('web', 'nginx', 2) + '---\n' + serviceYaml('web', 80) },
    setup: ['kubectl apply -f web.yaml'],
    tasks: [
      { do: 'Find the cluster IP of the Service.', hint: 'kubectl get service web', answer: 'kubectl get service web', check: (t) => said(t, /^kubectl get (svc|services?)\b/, /10\.96\./, 'Use kubectl get service web.') },
      { do: 'Look up the name web from a throwaway Pod.', hint: 'kubectl run -it --rm look --image=busybox:1.28 -- nslookup web', answer: 'kubectl run -it --rm look --image=busybox:1.28 -- nslookup web', check: (t) => said(t, /^kubectl run .*nslookup web/, /web\.default\.svc\.cluster\.local/, 'Run nslookup web in a Pod.') },
      { do: 'Find the kube-proxy and CoreDNS Pods that make this work.', hint: 'kubectl get pods -n kube-system -o wide', answer: 'kubectl get pods -n kube-system -o wide', check: (t) => said(t, /^kubectl get .*kube-system/, /kube-proxy[\s\S]*|coredns/, 'List the Pods in kube-system.') },
    ],
  },
  {
    id: 'life-of-a-request',
    intro: 'Follow one apply from the first check to the running container.',
    files: { 'web.yaml': deployYaml('web', 'nginx', 1) },
    tasks: [
      { do: 'Ask who the cluster thinks you are.', hint: 'kubectl auth whoami', answer: 'kubectl auth whoami', check: (t) => ran(t, /^kubectl auth whoami/, 'Use kubectl auth whoami.') },
      { do: 'Ask whether you may create Deployments.', hint: 'kubectl auth can-i create deployments', answer: 'kubectl auth can-i create deployments', check: (t) => said(t, /^kubectl auth can-i create/, /yes/, 'Use kubectl auth can-i create deployments.') },
      { do: 'Apply web.yaml.', hint: 'kubectl apply -f web.yaml', answer: 'kubectl apply -f web.yaml', check: (t) => rolled(t, 'web', 1) },
      { do: 'Read the events and find the scheduler’s and the kubelet’s part.', hint: 'kubectl get events', answer: 'kubectl get events', check: (t) => said(t, /^kubectl (get (events?|ev)|events)\b/, /Scheduled/, 'Use kubectl get events.') },
    ],
  },
];
