import type { Lab } from '.';
import { all, deployYaml, exists, get, gone, image, need, podReady, podYaml, ran, rolled, said, serviceYaml, write } from './help';

export const labs: Lab[] = [
  {
    id: 'what-is-a-container',
    intro: 'A cluster with two worker nodes is waiting. You type commands in this terminal, which plays the part of your own computer. Start a first container and look at what it prints.',
    tasks: [
      { do: 'Start one nginx web server in a Pod called web. Type: kubectl run web --image=nginx', hint: 'kubectl run NAME --image=IMAGE', answer: 'kubectl run web --image=nginx', check: (t) => podReady(t, 'web'), after: 'Kubernetes put your container in a Pod and found a node for it.' },
      { do: 'List your Pods and check that web is Running.', hint: 'kubectl get pods', answer: 'kubectl get pods', check: (t) => ran(t, /^kubectl get (pods?|po)\b/, 'List the Pods with kubectl get pods.') },
      { do: 'Read what the program inside has printed.', hint: 'kubectl logs web', answer: 'kubectl logs web', check: (t) => ran(t, /^kubectl logs (pod\/)?web\b/, 'Use kubectl logs with the name of the Pod.'), after: 'Whatever a program writes to its output can be read this way.' },
    ],
  },
  {
    id: 'what-is-an-image',
    intro: 'An image is the package a container starts from, and its tag says which version. Run a chosen version.',
    tasks: [
      { do: 'Run a Pod called web from nginx version 1.29.', hint: 'Add the tag after a colon: --image=nginx:1.29', answer: 'kubectl run web --image=nginx:1.29', check: (t) => all(podReady(t, 'web'), need(get(t, 'Pod', 'web')?.spec.containers[0].image === 'nginx:1.29', 'web should use the image nginx:1.29.')) },
      { do: 'Look at the details of the Pod and find the line that says which image it uses.', hint: 'kubectl describe pod web', answer: 'kubectl describe pod web', check: (t) => ran(t, /^kubectl describe (pods?|po)[ /]web\b/, 'Use kubectl describe pod web.') },
      { do: 'Now ask for a version that does not exist: run a Pod called oops with the image nginx:9.9, then list the Pods.', hint: 'kubectl run oops --image=nginx:9.9, wait a few seconds, then kubectl get pods', answer: 'kubectl run oops --image=nginx:9.9\nsleep 5\nkubectl get pods', check: (t) => all(exists(t, 'Pod', 'oops'), said(t, /^kubectl get (pods?|po)\b/, /oops\s+0\/1\s+(ErrImagePull|ImagePullBackOff)/, 'List the Pods and look at the STATUS of oops.')), after: 'ImagePullBackOff means the image could not be fetched, and Kubernetes waits longer before each new try.' },
    ],
  },
  {
    id: 'many-machines',
    intro: 'Your cluster has two worker nodes. Here each node is a container on your computer, so you can switch one off and see what that means.',
    files: { 'web.yaml': deployYaml('web', 'nginx', 4) },
    setup: ['kubectl apply -f web.yaml'],
    tasks: [
      { do: 'Four copies of a web server are already running. Find out which node each one is on.', hint: 'kubectl get pods -o wide', answer: 'kubectl get pods -o wide', check: (t) => said(t, /^kubectl get (pods?|po)\b.*-o[ =]?wide/, /kind-worker/, 'Add -o wide to see the NODE column.') },
      { do: 'Switch off one machine: docker stop kind-worker2. Then list the nodes until it shows NotReady.', hint: 'docker stop kind-worker2, then kubectl get nodes a little later', answer: 'docker stop kind-worker2\nsleep 60\nkubectl get nodes', check: (t) => said(t, /^kubectl get (nodes?|no)\b/, /kind-worker2\s+NotReady/, 'Stop kind-worker2, wait about a minute and run kubectl get nodes.'), after: 'Nobody told the cluster. It noticed that the node stopped reporting.' },
      { do: 'Switch it on again.', hint: 'docker start kind-worker2', answer: 'docker start kind-worker2', check: (t) => ran(t, /^docker start kind-worker2\b/, 'Start the node with docker start kind-worker2.') },
    ],
  },
  {
    id: 'what-is-kubernetes',
    intro: 'Say what you want and let Kubernetes do it, then break something and watch it put things right.',
    tasks: [
      { do: 'Ask for three copies of nginx under the name web.', hint: 'kubectl create deployment web --image=nginx --replicas=3', answer: 'kubectl create deployment web --image=nginx --replicas=3', check: (t) => rolled(t, 'web', 3) },
      { do: 'Delete one of the three Pods. Copy its name from kubectl get pods. (kubectl delete pods -l app=web deletes all three, which works too.)', hint: 'kubectl get pods, then kubectl delete pod NAME', answer: 'kubectl delete pods -l app=web', check: (t) => ran(t, /^kubectl delete (pods?|po)\b/, 'Delete a Pod with kubectl delete pod NAME.') },
      { do: 'List the Pods again. There should be three.', hint: 'kubectl get pods', answer: 'kubectl get pods', check: (t) => all(ran(t, /^kubectl get (pods?|po)\b/, 'List the Pods with kubectl get pods.'), rolled(t, 'web', 3)), after: 'The names are new. Kubernetes made replacements to keep the number you asked for.' },
    ],
  },
  {
    id: 'what-is-a-cluster',
    intro: 'Meet your cluster: one control plane node and two workers.',
    tasks: [
      { do: 'List the machines in the cluster.', hint: 'kubectl get nodes', answer: 'kubectl get nodes', check: (t) => ran(t, /^kubectl get (nodes?|no)\b/, 'Use kubectl get nodes.') },
      { do: 'Look closely at one worker: describe the node kind-worker.', hint: 'kubectl describe node kind-worker', answer: 'kubectl describe node kind-worker', check: (t) => ran(t, /^kubectl describe (nodes?|no)[ /]kind-worker\b/, 'Use kubectl describe node kind-worker.'), after: 'Capacity is what the machine has. Allocated resources is what Pods have reserved.' },
      { do: 'Ask where the control plane can be reached.', hint: 'kubectl cluster-info', answer: 'kubectl cluster-info', check: (t) => ran(t, /^kubectl cluster-info/, 'Use kubectl cluster-info.') },
    ],
  },
  {
    id: 'what-is-a-pod',
    intro: 'A Pod is the smallest thing Kubernetes runs. Make one, look at it and remove it.',
    tasks: [
      { do: 'Run a Pod called web with the image nginx.', hint: 'kubectl run web --image=nginx', answer: 'kubectl run web --image=nginx', check: (t) => podReady(t, 'web') },
      { do: 'Find the IP address of the Pod and the node it runs on.', hint: 'kubectl get pods -o wide', answer: 'kubectl get pods -o wide', check: (t) => said(t, /^kubectl get (pods?|po)\b.*-o[ =]?wide/, /10\.244\./, 'Add -o wide to kubectl get pods.') },
      { do: 'Delete the Pod, then check that nothing replaces it.', hint: 'kubectl delete pod web, then kubectl get pods', answer: 'kubectl delete pod web\nkubectl get pods', check: (t) => all(gone(t, 'Pod', 'web'), ran(t, /^kubectl get (pods?|po)\b/, 'List the Pods to see that it is gone.')), after: 'A Pod you make by hand has no one to bring it back.' },
    ],
  },
  {
    id: 'what-is-a-manifest',
    intro: 'There is a file web.yaml in your folder. It describes a Pod. Read it, hand it to the cluster and read back what the cluster stored.',
    files: { 'web.yaml': podYaml('web', 'nginx') },
    tasks: [
      { do: 'Read the file.', hint: 'cat web.yaml', answer: 'cat web.yaml', check: (t) => ran(t, /^cat web\.yaml/, 'Use cat web.yaml.') },
      { do: 'Send it to the cluster with kubectl apply.', hint: 'kubectl apply -f web.yaml', answer: 'kubectl apply -f web.yaml', check: (t) => podReady(t, 'web') },
      { do: 'Print the object as the cluster stored it, in YAML.', hint: 'kubectl get pod web -o yaml', answer: 'kubectl get pod web -o yaml', check: (t) => said(t, /^kubectl get (pods?|po)[ /]web\b/, /status:/, 'Use kubectl get pod web -o yaml.'), after: 'The cluster added much that you did not write, including a status.' },
    ],
  },
  {
    id: 'desired-state',
    intro: 'web wants three Pods. Change what is wanted, and change what is there, and watch the two meet.',
    files: { 'web.yaml': deployYaml('web', 'nginx', 3) },
    setup: ['kubectl apply -f web.yaml'],
    tasks: [
      { do: 'Change the wish: ask for five copies.', hint: 'kubectl scale deployment web --replicas=5', answer: 'kubectl scale deployment web --replicas=5', check: (t) => rolled(t, 'web', 5) },
      { do: 'Change the reality: delete all of web’s Pods at once with the label app=web.', hint: 'kubectl delete pods -l app=web', answer: 'kubectl delete pods -l app=web', check: (t) => ran(t, /^kubectl delete (pods?|po)\b/, 'Delete the Pods by label.') },
      { do: 'Check the Deployment until all five are ready again.', hint: 'kubectl get deployment web', answer: 'kubectl get deployment web', check: (t) => all(ran(t, /^kubectl get (deploy|deployments?)\b/, 'Look with kubectl get deployment web.'), rolled(t, 'web', 5)), after: 'You never asked for new Pods. The controller saw the gap and closed it.' },
    ],
  },
  {
    id: 'what-is-kubectl',
    intro: 'Learn the shape of a kubectl command: what to do, which kind, which one.',
    setup: ['kubectl run web --image=nginx'],
    tasks: [
      { do: 'Ask kubectl which commands it has.', hint: 'kubectl help', answer: 'kubectl help', check: (t) => ran(t, /^kubectl (help|--help)/, 'Use kubectl help.') },
      { do: 'Print the versions of kubectl and of the cluster.', hint: 'kubectl version', answer: 'kubectl version', check: (t) => ran(t, /^kubectl version/, 'Use kubectl version.') },
      { do: 'Describe the Pod called web.', hint: 'action, kind, name: kubectl describe pod web', answer: 'kubectl describe pod web', check: (t) => ran(t, /^kubectl describe (pods?|po)[ /]web\b/, 'Use kubectl describe pod web.') },
    ],
  },
  {
    id: 'what-is-a-deployment',
    intro: 'Let a Deployment look after the copies, including an update to a new version.',
    tasks: [
      { do: 'Create a Deployment web with three copies of nginx:1.29.', hint: 'kubectl create deployment web --image=nginx:1.29 --replicas=3', answer: 'kubectl create deployment web --image=nginx:1.29 --replicas=3', check: (t) => rolled(t, 'web', 3) },
      { do: 'Update it to nginx:1.30. The container is called nginx.', hint: 'kubectl set image deployment/web nginx=nginx:1.30', answer: 'kubectl set image deployment/web nginx=nginx:1.30', check: (t) => all(image(t, 'web', 'nginx:1.30'), rolled(t, 'web', 3)) },
      { do: 'Scale down to one copy.', hint: 'kubectl scale deployment web --replicas=1', answer: 'kubectl scale deployment web --replicas=1', check: (t) => rolled(t, 'web', 1) },
    ],
  },
  {
    id: 'what-is-a-service',
    intro: 'Three web servers are running. Give them one name and call it from another Pod.',
    files: { 'web.yaml': deployYaml('web', 'nginx', 3) },
    setup: ['kubectl apply -f web.yaml'],
    tasks: [
      { do: 'Make a Service for the Deployment web, on port 80.', hint: 'kubectl expose deployment web --port=80', answer: 'kubectl expose deployment web --port=80', check: (t) => exists(t, 'Service', 'web') },
      { do: 'Call http://web from a throwaway Pod inside the cluster.', hint: 'kubectl run -it --rm caller --image=busybox:1.28 -- wget -qO- http://web', answer: 'kubectl run -it --rm caller --image=busybox:1.28 -- wget -qO- http://web', check: (t) => said(t, /^kubectl run .*wget.*web/, /Welcome to nginx/, 'Run a Pod that calls http://web with wget.'), after: 'The name web answered, whichever Pod took the call.' },
      { do: 'See the list of addresses behind the Service.', hint: 'kubectl get endpointslices', answer: 'kubectl get endpointslices', check: (t) => ran(t, /^kubectl get endpointslices?\b/, 'Use kubectl get endpointslices.') },
    ],
  },
  {
    id: 'the-whole-picture',
    intro: 'Write the two files of a small app yourself and apply them together. app.yaml already holds the Deployment; you add the Service.',
    files: { 'app/deployment.yaml': deployYaml('web', 'nginx', 3) },
    tasks: [
      { do: 'Write app/service.yaml: a Service called web on port 80 that selects app: web. You can type edit app/service.yaml.', hint: 'kind: Service, metadata.name: web, spec.selector app: web, spec.ports port: 80', answer: write('app/service.yaml', serviceYaml('web', 80)), check: (t) => all(need(t.fs.isFile(`${t.home}/app/service.yaml`), 'There is no file app/service.yaml yet.'), need(/kind:\s*Service/.test(t.read('app/service.yaml')) && /app:\s*web/.test(t.read('app/service.yaml')), 'The file needs kind: Service and the selector app: web.')) },
      { do: 'Apply the whole folder.', hint: 'kubectl apply -f app/', answer: 'kubectl apply -f app/', check: (t) => all(rolled(t, 'web', 3), exists(t, 'Service', 'web')) },
      { do: 'Open a tunnel from your computer to the Service on port 8080, then call it.', hint: 'kubectl port-forward service/web 8080:80 & and then curl http://localhost:8080', answer: 'kubectl port-forward service/web 8080:80 &\nsleep 2\ncurl http://localhost:8080', check: (t) => said(t, /^curl .*localhost:8080/, /Welcome to nginx/, 'Forward port 8080 and call http://localhost:8080.'), after: 'Image, Pod, Deployment and Service, all working together.' },
    ],
  },
];
