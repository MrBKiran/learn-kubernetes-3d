import type { Lab } from '.';
import { all, deployYaml, exists, get, gone, image, need, pods, ran, rolled, said, tried } from './help';

const BOOT = 'gcr.io/google-samples/kubernetes-bootcamp:v1';
const V2 = 'docker.io/jocatalin/kubernetes-bootcamp:v2';
const D = 'kubernetes-bootcamp';
const running = [`kubectl create deployment ${D} --image=${BOOT}`];

export const labs: Lab[] = [
  {
    id: 'create-a-cluster',
    intro: 'A cluster is already running. Make sure you can reach it and that its nodes are healthy.',
    tasks: [
      { do: 'Print the version of kubectl and of the server.', hint: 'kubectl version', answer: 'kubectl version', check: (t) => said(t, /^kubectl version/, /Server Version/, 'Use kubectl version.') },
      { do: 'Print the address of the control plane.', hint: 'kubectl cluster-info', answer: 'kubectl cluster-info', check: (t) => ran(t, /^kubectl cluster-info/, 'Use kubectl cluster-info.') },
      { do: 'Check that every node is Ready.', hint: 'kubectl get nodes', answer: 'kubectl get nodes', check: (t) => said(t, /^kubectl get (nodes?|no)\b/, /Ready/, 'Use kubectl get nodes.') },
    ],
  },
  {
    id: 'first-deployment',
    intro: 'Deploy the sample app of the official tutorial.',
    tasks: [
      { do: `Create a Deployment called ${D} from the image ${BOOT}.`, hint: 'kubectl create deployment NAME --image=IMAGE', answer: running[0], check: (t) => all(rolled(t, D, 1), image(t, D, BOOT)) },
      { do: 'List your Deployments.', hint: 'kubectl get deployments', answer: 'kubectl get deployments', check: (t) => ran(t, /^kubectl get (deploy|deployments?)\b/, 'Use kubectl get deployments.') },
      { do: 'List the Pod that the Deployment made.', hint: 'kubectl get pods', answer: 'kubectl get pods', check: (t) => said(t, /^kubectl get (pods?|po)\b/, /kubernetes-bootcamp-/, 'Use kubectl get pods.') },
    ],
  },
  {
    id: 'explore-the-app',
    intro: 'The app is running. Use get, describe, logs and exec to find out about it. The label app=kubernetes-bootcamp saves you from typing the long Pod name.',
    setup: running,
    tasks: [
      { do: 'Show the Pod with its node and IP address.', hint: 'kubectl get pods -o wide', answer: 'kubectl get pods -o wide', check: (t) => said(t, /^kubectl get (pods?|po)\b.*-o[ =]?wide/, /10\.244\./, 'Add -o wide.') },
      { do: 'Describe the Pod and read its events at the bottom.', hint: 'kubectl describe pods', answer: 'kubectl describe pods', check: (t) => said(t, /^kubectl describe (pods?|po)\b/, /Events:/, 'Use kubectl describe pods.') },
      { do: 'Read the logs of the app.', hint: `kubectl logs deployment/${D}`, answer: `kubectl logs deployment/${D}`, check: (t) => ran(t, /^kubectl logs /, 'Use kubectl logs with the Pod name or deployment/NAME.') },
      { do: 'Run env inside the container to see its environment variables.', hint: `kubectl exec deployment/${D} -- env`, answer: `kubectl exec deployment/${D} -- env`, check: (t) => said(t, /^kubectl exec .*-- env/, /PATH=/, 'Use kubectl exec ... -- env.') },
    ],
  },
  {
    id: 'expose-the-app',
    intro: 'Make the app reachable from your own computer.',
    setup: running,
    tasks: [
      { do: 'Expose the Deployment as a NodePort Service on port 8080.', hint: `kubectl expose deployment/${D} --type=NodePort --port 8080`, answer: `kubectl expose deployment/${D} --type="NodePort" --port 8080`, check: (t) => all(exists(t, 'Service', D), need(get(t, 'Service', D)?.spec.type === 'NodePort', 'The Service should be of type NodePort. Delete it and expose it again.')) },
      { do: 'Find out which node port it got.', hint: `kubectl get services, or kubectl describe services/${D}`, answer: `kubectl describe services/${D}`, check: (t) => said(t, /^kubectl (get|describe) (svc|services?)\b/, /\b3\d{4}\b/, 'Look at the Service with kubectl get services.') },
      { do: 'Call the app through a node: find the INTERNAL-IP of kind-worker with kubectl get nodes -o wide, then curl that address with the node port.', hint: 'curl http://NODE-IP:NODE-PORT', answer: `curl http://$(kubectl get nodes kind-worker -o jsonpath='{.status.addresses[0].address}'):$(kubectl get service ${D} -o jsonpath='{.spec.ports[0].nodePort}')`, check: (t) => said(t, /^curl /, /Hello Kubernetes bootcamp/, 'Use curl with the node’s address and the node port.'), after: 'Any node would have done. Every node listens on that port.' },
    ],
  },
  {
    id: 'scale-the-app',
    intro: 'Run more copies and watch the Service share the calls between them.',
    setup: [...running, `kubectl expose deployment/${D} --type=NodePort --port 8080`],
    tasks: [
      { do: 'Scale to four replicas.', hint: `kubectl scale deployments/${D} --replicas=4`, answer: `kubectl scale deployments/${D} --replicas=4`, check: (t) => rolled(t, D, 4) },
      { do: 'See the four Pods and where they are.', hint: 'kubectl get pods -o wide', answer: 'kubectl get pods -o wide', check: (t) => ran(t, /^kubectl get (pods?|po)\b/, 'Use kubectl get pods -o wide.') },
      { do: 'Check how many endpoints the Service has now.', hint: `kubectl describe services/${D}`, answer: `kubectl describe services/${D}`, check: (t) => said(t, /^kubectl (describe|get) (svc|services?|endpointslices?|endpoints|ep)\b/, /10\.244\./, 'Describe the Service and look at Endpoints.') },
      { do: 'Scale back down to two.', hint: `kubectl scale deployments/${D} --replicas=2`, answer: `kubectl scale deployments/${D} --replicas=2`, check: (t) => rolled(t, D, 2) },
    ],
  },
  {
    id: 'update-the-app',
    intro: 'Four copies of version 1 are running. Update them, break an update and go back.',
    setup: [...running, `kubectl scale deployment/${D} --replicas=4`],
    tasks: [
      { do: `Update to ${V2}. The container is called ${D}.`, hint: `kubectl set image deployments/${D} ${D}=${V2}`, answer: `kubectl set image deployments/${D} ${D}=${V2}`, check: (t) => all(image(t, D, V2), rolled(t, D, 4)) },
      { do: 'Confirm that the rollout finished.', hint: `kubectl rollout status deployments/${D}`, answer: `kubectl rollout status deployments/${D}`, check: (t) => said(t, /^kubectl rollout status /, /successfully rolled out/, 'Use kubectl rollout status.') },
      { do: 'Now try a version that does not exist: gcr.io/google-samples/kubernetes-bootcamp:v10. Then list the Pods.', hint: `kubectl set image deployments/${D} ${D}=gcr.io/google-samples/kubernetes-bootcamp:v10, then kubectl get pods`, answer: `kubectl set image deployments/${D} ${D}=gcr.io/google-samples/kubernetes-bootcamp:v10\nsleep 10\nkubectl get pods`, check: (t) => said(t, /^kubectl get (pods?|po)\b/, /ImagePullBackOff|ErrImagePull/, 'Set the bad image, wait a little and list the Pods.'), after: 'Most of the old Pods are still serving.' },
      { do: 'Roll back.', hint: `kubectl rollout undo deployments/${D}`, answer: `kubectl rollout undo deployments/${D}`, check: (t) => all(image(t, D, V2), rolled(t, D, 4)) },
    ],
  },
  {
    id: 'clean-up',
    intro: 'A Deployment and a Service are running. Remove them, and see why deleting a Pod is not enough.',
    files: { 'web.yaml': deployYaml('web', 'nginx', 3) },
    setup: ['kubectl apply -f web.yaml', 'kubectl expose deployment web --port=80'],
    tasks: [
      { do: 'Delete all Pods with the label app=web, then list the Pods.', hint: 'kubectl delete pods -l app=web, then kubectl get pods', answer: 'kubectl delete pods -l app=web\nsleep 10\nkubectl get pods', check: (t) => all(tried(t, /^kubectl delete (pods?|po)\b/, 'Delete the Pods by label.'), said(t, /^kubectl get (pods?|po)\b/, /web-/, 'List the Pods again. There are new ones.')) },
      { do: 'Delete the Deployment itself.', hint: 'kubectl delete deployment web', answer: 'kubectl delete deployment web', check: (t) => all(gone(t, 'Deployment', 'web'), need(pods(t, { app: 'web' }).length === 0, 'The Pods are still going away. Give them a moment.')) },
      { do: 'Delete the Service too.', hint: 'kubectl delete service web', answer: 'kubectl delete service web', check: (t) => gone(t, 'Service', 'web') },
    ],
  },
];
