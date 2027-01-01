import type { Lab } from '.';
import { all, deployYaml, exists, get, gone, need, podReady, ran, rolled, said, tried } from './help';

export const labs: Lab[] = [
  {
    id: 'spec-and-status',
    intro: 'Compare what was asked for with what is there.',
    files: { 'web.yaml': deployYaml('web', 'nginx', 2) },
    setup: ['kubectl apply -f web.yaml'],
    tasks: [
      { do: 'Print the Deployment as YAML and find both spec and status.', hint: 'kubectl get deployment web -o yaml', answer: 'kubectl get deployment web -o yaml', check: (t) => said(t, /^kubectl get (deploy|deployments?)[ /]web\b/, /readyReplicas/, 'Use -o yaml.') },
      { do: 'Print only the number of ready replicas.', hint: "kubectl get deployment web -o jsonpath='{.status.readyReplicas}'", answer: "kubectl get deployment web -o jsonpath='{.status.readyReplicas}'", check: (t) => said(t, /jsonpath.*readyReplicas/, /2/, 'Use jsonpath with .status.readyReplicas.') },
      { do: 'Ask for four replicas by changing the spec.', hint: 'kubectl scale deployment web --replicas=4', answer: 'kubectl scale deployment web --replicas=4', check: (t) => rolled(t, 'web', 4) },
    ],
  },
  {
    id: 'names-and-ids',
    intro: 'Names must be unique for their kind. UIDs are never reused.',
    setup: ['kubectl run web --image=nginx'],
    tasks: [
      { do: 'Try to run a second Pod called web and read the error.', hint: 'kubectl run web --image=nginx', answer: 'kubectl run web --image=nginx', check: (t) => said(t, /^kubectl run web\b/, /AlreadyExists|already exists/, 'Run a Pod with the same name again.') },
      { do: 'Print the UID of the Pod.', hint: "kubectl get pod web -o jsonpath='{.metadata.uid}'", answer: "kubectl get pod web -o jsonpath='{.metadata.uid}'", check: (t) => ran(t, /metadata\.uid/, 'Use jsonpath with .metadata.uid.') },
      { do: 'Delete web, create it again and print the UID once more.', hint: 'kubectl delete pod web, kubectl run web --image=nginx, then the same jsonpath', answer: "kubectl delete pod web\nkubectl run web --image=nginx\nkubectl get pod web -o jsonpath='{.metadata.uid}'", check: (t) => all(tried(t, /^kubectl delete (pods?|po)[ /]web/, 'Delete the Pod first.'), ran(t, /metadata\.uid/, 'Print the UID of the new Pod.')), after: 'Same name, new UID: it is a different object.' },
    ],
  },
  {
    id: 'labels-and-selectors',
    intro: 'Five Pods are running with different labels. Pick them out.',
    files: {
      'pods.yaml': ['web-1:web:prod', 'web-2:web:test', 'web-3:web:prod', 'db-1:db:prod', 'db-2:db:test'].map((x) => { const [n, a, e] = x.split(':'); return `apiVersion: v1\nkind: Pod\nmetadata:\n  name: ${n}\n  labels:\n    app: ${a}\n    environment: ${e}\nspec:\n  containers:\n  - name: c\n    image: nginx\n`; }).join('---\n'),
    },
    setup: ['kubectl apply -f pods.yaml'],
    tasks: [
      { do: 'List all Pods with their labels.', hint: 'kubectl get pods --show-labels', answer: 'kubectl get pods --show-labels', check: (t) => said(t, /--show-labels/, /environment=prod/, 'Add --show-labels.') },
      { do: 'List only the web Pods that are in prod.', hint: 'kubectl get pods -l app=web,environment=prod', answer: 'kubectl get pods -l app=web,environment=prod', check: (t) => need(t.ran.some((r) => /-l|--selector/.test(r.line) && /web-1/.test(r.out) && /web-3/.test(r.out) && !/web-2|db-/.test(r.out)), 'Use -l with both labels, separated by a comma.') },
      { do: 'Take web-1 out of the web group: change its label app to debug.', hint: 'kubectl label pod web-1 app=debug --overwrite', answer: 'kubectl label pod web-1 app=debug --overwrite', check: (t) => need(get(t, 'Pod', 'web-1')?.metadata.labels?.app === 'debug', 'web-1 should have the label app=debug.') },
    ],
  },
  {
    id: 'annotations',
    intro: 'Add a note to an object that nothing will select by.',
    setup: ['kubectl run web --image=nginx'],
    tasks: [
      { do: 'Add the annotation owner=shop-team to the Pod web.', hint: 'kubectl annotate pod web owner=shop-team', answer: 'kubectl annotate pod web owner=shop-team', check: (t) => need(get(t, 'Pod', 'web')?.metadata.annotations?.owner === 'shop-team', 'web should have the annotation owner=shop-team.') },
      { do: 'Find the annotation in the description of the Pod.', hint: 'kubectl describe pod web', answer: 'kubectl describe pod web', check: (t) => said(t, /^kubectl describe (pods?|po)[ /]web/, /owner: shop-team/, 'Describe the Pod.') },
      { do: 'Remove the annotation. A minus after the key removes it.', hint: 'kubectl annotate pod web owner-', answer: 'kubectl annotate pod web owner-', check: (t) => need(!get(t, 'Pod', 'web')?.metadata.annotations?.owner, 'The annotation is still there.') },
    ],
  },
  {
    id: 'namespaces',
    intro: 'Make a room of your own inside the cluster.',
    setup: ['kubectl run web --image=nginx', 'kubectl expose pod web --port=80'],
    tasks: [
      { do: 'Create a namespace called team-a.', hint: 'kubectl create namespace team-a', answer: 'kubectl create namespace team-a', check: (t) => exists(t, 'Namespace', 'team-a') },
      { do: 'Run another Pod called web, this time in team-a.', hint: 'kubectl run web --image=nginx -n team-a', answer: 'kubectl run web --image=nginx -n team-a', check: (t) => podReady(t, 'web', 'team-a') },
      { do: 'List the Pods of every namespace.', hint: 'kubectl get pods -A', answer: 'kubectl get pods -A', check: (t) => said(t, /^kubectl get (pods?|po)\b.*(-A|--all-namespaces)/, /team-a/, 'Add -A.') },
      { do: 'From the Pod in team-a, call the web Service of the default namespace by name.', hint: 'kubectl exec web -n team-a -- curl -s http://web.default', answer: 'kubectl exec web -n team-a -- curl -s http://web.default', check: (t) => said(t, /^kubectl exec .*web\.default/, /Welcome to nginx/, 'Call http://web.default from inside the Pod in team-a.') },
      { do: 'Delete the namespace team-a and everything in it.', hint: 'kubectl delete namespace team-a', answer: 'kubectl delete namespace team-a', check: (t) => gone(t, 'Namespace', 'team-a') },
    ],
  },
  {
    id: 'imperative-and-declarative',
    intro: 'Do a thing with a command, then get the same thing as a file you can keep.',
    tasks: [
      { do: 'Write the manifest of a Deployment web with image nginx into web.yaml, without creating it.', hint: 'kubectl create deployment web --image=nginx --dry-run=client -o yaml > web.yaml', answer: 'kubectl create deployment web --image=nginx --dry-run=client -o yaml > web.yaml', check: (t) => all(need(/kind:\s*Deployment/.test(t.read('web.yaml')), 'web.yaml should hold the manifest of a Deployment.'), need(!get(t, 'Deployment', 'web'), 'Only write the file. Delete the Deployment and use --dry-run=client.')) },
      { do: 'Apply the file.', hint: 'kubectl apply -f web.yaml', answer: 'kubectl apply -f web.yaml', check: (t) => rolled(t, 'web', 1) },
      { do: 'Change replicas to 3 in the file and apply it again.', hint: "edit web.yaml, or sed -i 's/replicas: 1/replicas: 3/' web.yaml", answer: "sed -i 's/replicas: 1/replicas: 3/' web.yaml\nkubectl apply -f web.yaml", check: (t) => all(need(/replicas:\s*3/.test(t.read('web.yaml')), 'Change the file, so that it stays the record.'), rolled(t, 'web', 3)) },
    ],
  },
  {
    id: 'kubectl-apply',
    intro: 'See what apply would change before it changes it.',
    files: { 'web.yaml': deployYaml('web', 'nginx:1.29', 2) },
    setup: ['kubectl apply -f web.yaml'],
    tasks: [
      { do: 'Apply the file again and read what kubectl says.', hint: 'kubectl apply -f web.yaml', answer: 'kubectl apply -f web.yaml', check: (t) => said(t, /^kubectl apply -f web\.yaml/, /unchanged/, 'Apply the unchanged file.') },
      { do: 'Change the image in the file to nginx:1.30, then look at the difference without applying.', hint: "sed -i 's/1\\.29/1.30/' web.yaml, then kubectl diff -f web.yaml", answer: "sed -i 's/1.29/1.30/' web.yaml\nkubectl diff -f web.yaml", check: (t) => said(t, /^kubectl diff/, /\+\s.*nginx:1\.30/, 'Edit the file, then run kubectl diff -f web.yaml.') },
      { do: 'Now apply it.', hint: 'kubectl apply -f web.yaml', answer: 'kubectl apply -f web.yaml', check: (t) => all(need(get(t, 'Deployment', 'web')?.spec.template.spec.containers[0].image === 'nginx:1.30', 'The Deployment should use nginx:1.30.'), rolled(t, 'web', 2)) },
      { do: 'Scale to 5 by hand, then apply the file once more.', hint: 'kubectl scale deployment web --replicas=5, then kubectl apply -f web.yaml', answer: 'kubectl scale deployment web --replicas=5\nkubectl apply -f web.yaml', check: (t) => all(tried(t, /^kubectl scale/, 'Scale by hand first.'), rolled(t, 'web', 2)), after: 'The file said 2, so 2 it is.' },
    ],
  },
  {
    id: 'reading-output',
    intro: 'Ask for the same Pods in different shapes.',
    files: { 'web.yaml': deployYaml('web', 'nginx', 3) },
    setup: ['kubectl apply -f web.yaml'],
    tasks: [
      { do: 'Print a table with just the name and the image of each Pod.', hint: "kubectl get pods -o custom-columns=NAME:.metadata.name,IMAGE:.spec.containers[0].image", answer: 'kubectl get pods -o custom-columns=NAME:.metadata.name,IMAGE:.spec.containers[0].image', check: (t) => said(t, /custom-columns/, /NAME\s+IMAGE[\s\S]*nginx/, 'Use -o custom-columns.') },
      { do: 'Print only the IP addresses of the Pods.', hint: "kubectl get pods -o jsonpath='{.items[*].status.podIP}'", answer: "kubectl get pods -o jsonpath='{.items[*].status.podIP}'", check: (t) => said(t, /jsonpath.*podIP/, /10\.244\./, 'Use jsonpath with .items[*].status.podIP.') },
      { do: 'List the Pods sorted by name.', hint: 'kubectl get pods --sort-by=.metadata.name', answer: 'kubectl get pods --sort-by=.metadata.name', check: (t) => ran(t, /--sort-by/, 'Add --sort-by=.metadata.name.') },
    ],
  },
  {
    id: 'explore-the-api',
    intro: 'Let the cluster teach you its own fields.',
    tasks: [
      { do: 'Read the documentation of a Pod’s containers field.', hint: 'kubectl explain pod.spec.containers', answer: 'kubectl explain pod.spec.containers', check: (t) => said(t, /^kubectl explain pod\.spec\.containers/, /containers/, 'Use kubectl explain pod.spec.containers.') },
      { do: 'Find the short name of deployments and whether they live in a namespace.', hint: 'kubectl api-resources', answer: 'kubectl api-resources', check: (t) => said(t, /^kubectl api-resources/, /deploy/, 'Use kubectl api-resources.') },
      { do: 'Show every field under a Deployment’s strategy.', hint: 'kubectl explain deployment.spec.strategy --recursive', answer: 'kubectl explain deployment.spec.strategy --recursive', check: (t) => said(t, /^kubectl explain deploy.*strategy.*--recursive/, /maxSurge/, 'Add --recursive.') },
    ],
  },
];
