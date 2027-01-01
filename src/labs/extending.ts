import type { Lab } from '.';
import { all, deployYaml, exists, get, gone, need, rolled, said, serviceYaml } from './help';

const CRD = `apiVersion: apiextensions.k8s.io/v1
kind: CustomResourceDefinition
metadata:
  name: backups.demo.example.com
spec:
  group: demo.example.com
  scope: Namespaced
  names:
    plural: backups
    singular: backup
    kind: Backup
  versions:
  - name: v1
    served: true
    storage: true
    schema:
      openAPIV3Schema:
        type: object
        properties:
          spec:
            type: object
            properties:
              schedule:
                type: string
              keep:
                type: integer
`;

export const labs: Lab[] = [
  {
    id: 'kustomize',
    intro: 'A base and a production overlay are in your folder.',
    files: {
      'base/deployment.yaml': deployYaml('web', 'nginx', 1),
      'base/service.yaml': serviceYaml('web', 80),
      'base/kustomization.yaml': 'resources:\n- deployment.yaml\n- service.yaml\n',
      'prod/kustomization.yaml': 'resources:\n- ../base\nnamePrefix: prod-\nreplicas:\n- name: web\n  count: 3\nimages:\n- name: nginx\n  newTag: "1.30"\n',
    },
    tasks: [
      { do: 'Print what the production overlay produces.', hint: 'kubectl kustomize prod', answer: 'kubectl kustomize prod', check: (t) => said(t, /^kubectl kustomize prod/, /name: prod-web/, 'Use kubectl kustomize prod.') },
      { do: 'Apply it.', hint: 'kubectl apply -k prod', answer: 'kubectl apply -k prod', check: (t) => all(rolled(t, 'prod-web', 3), exists(t, 'Service', 'prod-web')) },
      { do: 'Delete everything the overlay made.', hint: 'kubectl delete -k prod', answer: 'kubectl delete -k prod', check: (t) => all(gone(t, 'Deployment', 'prod-web'), gone(t, 'Service', 'prod-web')) },
    ],
  },
  {
    id: 'custom-resources',
    intro: 'Teach the API a new kind called Backup.',
    files: {
      'crd.yaml': CRD,
      'backup.yaml': 'apiVersion: demo.example.com/v1\nkind: Backup\nmetadata:\n  name: nightly\nspec:\n  schedule: "0 2 * * *"\n  keep: 7\n',
      'wrong.yaml': 'apiVersion: demo.example.com/v1\nkind: Backup\nmetadata:\n  name: wrong\nspec:\n  keep: many\n',
    },
    tasks: [
      { do: 'Register the kind.', hint: 'kubectl apply -f crd.yaml', answer: 'kubectl apply -f crd.yaml', check: (t) => exists(t, 'CustomResourceDefinition', 'backups.demo.example.com') },
      { do: 'Create a Backup and list the backups.', hint: 'kubectl apply -f backup.yaml, then kubectl get backups', answer: 'kubectl apply -f backup.yaml\nkubectl get backups', check: (t) => all(exists(t, 'Backup', 'nightly'), said(t, /^kubectl get backups?/, /nightly/, 'List them with kubectl get backups.')) },
      { do: 'Apply wrong.yaml and read why it is refused.', hint: 'kubectl apply -f wrong.yaml', answer: 'kubectl apply -f wrong.yaml', check: (t) => said(t, /wrong\.yaml/, /integer/, 'Apply wrong.yaml.') },
    ],
  },
  {
    id: 'finalizers',
    intro: 'A ConfigMap with a finalizer that no controller will ever remove.',
    files: { 'held.yaml': 'apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: held\n  finalizers:\n  - example.com/cleanup\n' },
    setup: ['kubectl apply -f held.yaml'],
    tasks: [
      { do: 'Delete it without waiting, and see that it is still there.', hint: 'kubectl delete configmap held --wait=false, then kubectl get configmap held -o yaml', answer: 'kubectl delete configmap held --wait=false\nkubectl get configmap held -o yaml', check: (t) => said(t, /get (cm|configmaps?)[ /]held/, /deletionTimestamp/, 'Delete with --wait=false and print the ConfigMap as YAML.') },
      { do: 'Remove the finalizer by hand.', hint: 'kubectl patch configmap held --type=merge -p \'{"metadata":{"finalizers":null}}\'', answer: 'kubectl patch configmap held --type=merge -p \'{"metadata":{"finalizers":null}}\'', check: (t) => gone(t, 'ConfigMap', 'held'), after: 'It is gone. Whatever cleanup the finalizer stood for was skipped.' },
    ],
  },
  {
    id: 'production-checklist',
    intro: 'web is running the careless way: one copy, the tag latest, no probes and no requests. Make it fit for real use by editing web.yaml.',
    files: { 'web.yaml': deployYaml('web', 'nginx:latest', 1) },
    setup: ['kubectl apply -f web.yaml'],
    tasks: [
      { do: 'Pin the image to nginx:1.30 and ask for three replicas.', hint: 'edit web.yaml, then kubectl apply -f web.yaml', answer: "sed -i 's/nginx:latest/nginx:1.30/' web.yaml\nsed -i 's/replicas: 1/replicas: 3/' web.yaml\nkubectl apply -f web.yaml", check: (t) => all(need(get(t, 'Deployment', 'web')?.spec.template.spec.containers[0].image === 'nginx:1.30', 'Use the image nginx:1.30.'), rolled(t, 'web', 3)) },
      { do: 'Add a readinessProbe (httpGet path / port 80) and resource requests to the container, then apply.', hint: 'In web.yaml, under the container add readinessProbe: {httpGet: {path: /, port: 80}} and resources: {requests: {cpu: 100m, memory: 64Mi}}', answer: "cat >> web.yaml <<'EOF'\n        readinessProbe:\n          httpGet: {path: /, port: 80}\n        resources:\n          requests: {cpu: 100m, memory: 64Mi}\nEOF\nkubectl apply -f web.yaml", check: (t) => { const c = get(t, 'Deployment', 'web')?.spec.template.spec.containers[0]; return all(need(c.readinessProbe, 'Add a readinessProbe.'), need(c.resources?.requests?.cpu && c.resources?.requests?.memory, 'Add requests for cpu and memory.'), rolled(t, 'web', 3)); } },
      { do: 'Create a PodDisruptionBudget called web that keeps at least two available.', hint: 'kubectl create poddisruptionbudget web --selector=app=web --min-available=2', answer: 'kubectl create poddisruptionbudget web --selector=app=web --min-available=2', check: (t) => exists(t, 'PodDisruptionBudget', 'web') },
    ],
  },
];
