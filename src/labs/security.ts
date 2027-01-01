import type { Lab } from '.';
import { all, exists, get, need, podReady, podYaml, said } from './help';

const ROLE = 'kubectl create role pod-reader --verb=get,list,watch --resource=pods -n shop';

export const labs: Lab[] = [
  {
    id: 'kubeconfig-and-contexts',
    intro: 'Look at your own kubeconfig and make a second context that points at another namespace.',
    setup: ['kubectl create namespace shop', 'kubectl run web --image=nginx -n shop'],
    tasks: [
      { do: 'See which context you are in.', hint: 'kubectl config current-context', answer: 'kubectl config current-context', check: (t) => said(t, /current-context/, /kind-kind/, 'Use kubectl config current-context.') },
      { do: 'Make a context called shop for the same cluster and user, with namespace shop.', hint: 'kubectl config set-context shop --cluster=kind-kind --user=kind-kind --namespace=shop', answer: 'kubectl config set-context shop --cluster=kind-kind --user=kind-kind --namespace=shop', check: (t) => need(t.sim.conf.contexts.some((c) => c.name === 'shop' && c.namespace === 'shop'), 'There should be a context shop with namespace shop.') },
      { do: 'Switch to it and list the Pods without -n.', hint: 'kubectl config use-context shop, then kubectl get pods', answer: 'kubectl config use-context shop\nkubectl get pods', check: (t) => all(need(t.sim.conf.current === 'shop', 'Switch with kubectl config use-context shop.'), said(t, /^kubectl get (pods?|po)\b/, /web/, 'List the Pods.')) },
    ],
  },
  {
    id: 'rbac-roles',
    intro: 'sam may do nothing yet. Let sam read Pods in the namespace shop, and no more.',
    setup: ['kubectl create namespace shop', 'kubectl run web --image=nginx -n shop'],
    tasks: [
      { do: 'Check what sam may do now: list Pods in shop as sam.', hint: 'kubectl get pods -n shop --as sam', answer: 'kubectl get pods -n shop --as sam', check: (t) => said(t, /--as[ =]sam/, /Forbidden/, 'Add --as sam.') },
      { do: 'Create a Role called pod-reader in shop for get, list and watch on pods.', hint: ROLE, answer: ROLE, check: (t) => exists(t, 'Role', 'pod-reader', 'shop') },
      { do: 'Bind the role to sam with a RoleBinding called sam-reads.', hint: 'kubectl create rolebinding sam-reads --role=pod-reader --user=sam -n shop', answer: 'kubectl create rolebinding sam-reads --role=pod-reader --user=sam -n shop', check: (t) => exists(t, 'RoleBinding', 'sam-reads', 'shop') },
      { do: 'Try again as sam, then ask whether sam may delete Pods.', hint: 'kubectl get pods -n shop --as sam, then kubectl auth can-i delete pods -n shop --as sam', answer: 'kubectl get pods -n shop --as sam\nkubectl auth can-i delete pods -n shop --as sam', check: (t) => all(said(t, /^kubectl get (pods?|po) .*--as[ =]sam/, /web/, 'List the Pods as sam.'), said(t, /can-i delete pods/, /^no/m, 'Ask whether sam may delete Pods.')) },
    ],
  },
  {
    id: 'rbac-clusterroles',
    intro: 'Use the ready-made ClusterRole view, first in one namespace, then everywhere.',
    setup: ['kubectl create namespace shop', 'kubectl create namespace billing'],
    tasks: [
      { do: 'Bind the ClusterRole view to the user dev in shop only.', hint: 'kubectl create rolebinding dev-view --clusterrole=view --user=dev -n shop', answer: 'kubectl create rolebinding dev-view --clusterrole=view --user=dev -n shop', check: (t) => exists(t, 'RoleBinding', 'dev-view', 'shop') },
      { do: 'Ask whether dev may list pods in shop, and in billing.', hint: 'kubectl auth can-i list pods -n shop --as dev', answer: 'kubectl auth can-i list pods -n shop --as dev\nkubectl auth can-i list pods -n billing --as dev', check: (t) => all(said(t, /can-i list pods -n shop/, /^yes/m, 'Ask for shop.'), said(t, /can-i list pods -n billing/, /^no/m, 'Ask for billing.')) },
      { do: 'Now bind it for the whole cluster and ask about billing again.', hint: 'kubectl create clusterrolebinding dev-view-all --clusterrole=view --user=dev', answer: 'kubectl create clusterrolebinding dev-view-all --clusterrole=view --user=dev\nkubectl auth can-i list pods -n billing --as dev', check: (t) => all(need(get(t, 'ClusterRoleBinding', 'dev-view-all', 'default'), 'Create the ClusterRoleBinding dev-view-all.'), said(t, /can-i list pods -n billing/, /^yes/m, 'Ask about billing again.')) },
    ],
  },
  {
    id: 'service-accounts',
    intro: 'Give a program its own identity and just the rights it needs.',
    tasks: [
      { do: 'Create a ServiceAccount called reporter.', hint: 'kubectl create serviceaccount reporter', answer: 'kubectl create serviceaccount reporter', check: (t) => exists(t, 'ServiceAccount', 'reporter') },
      { do: 'Ask whether it may list Pods.', hint: 'kubectl auth can-i list pods --as=system:serviceaccount:default:reporter', answer: 'kubectl auth can-i list pods --as=system:serviceaccount:default:reporter', check: (t) => said(t, /can-i list pods/, /^no/m, 'Ask with --as=system:serviceaccount:default:reporter.') },
      { do: 'Create a Role that may list pods and bind it to the account.', hint: 'kubectl create role lister --verb=list --resource=pods, then kubectl create rolebinding reporter-lists --role=lister --serviceaccount=default:reporter', answer: 'kubectl create role lister --verb=list --resource=pods\nkubectl create rolebinding reporter-lists --role=lister --serviceaccount=default:reporter\nkubectl auth can-i list pods --as=system:serviceaccount:default:reporter', check: (t) => said(t, /can-i list pods/, /^yes/m, 'Bind the role, then ask again.') },
      { do: 'Run a Pod that uses the account, and look at the files of its token.', hint: 'kubectl run app --image=nginx --overrides=\'{"spec":{"serviceAccountName":"reporter"}}\', then kubectl exec app -- ls /var/run/secrets/kubernetes.io/serviceaccount', answer: 'kubectl run app --image=nginx --overrides=\'{"spec":{"serviceAccountName":"reporter"}}\'\nsleep 5\nkubectl exec app -- ls /var/run/secrets/kubernetes.io/serviceaccount', check: (t) => all(need(get(t, 'Pod', 'app')?.spec.serviceAccountName === 'reporter', 'The Pod should use the ServiceAccount reporter.'), said(t, /ls \/var\/run\/secrets/, /token/, 'List the token folder.')) },
    ],
  },
  {
    id: 'security-context',
    intro: 'Run a container as an ordinary user with a read-only file system.',
    files: { 'safe.yaml': podYaml('safe', 'busybox:1.28', '  securityContext:\n    runAsNonRoot: true\n    runAsUser: 1000\n', '    command: ["sleep", "3600"]\n    securityContext:\n      readOnlyRootFilesystem: true\n      allowPrivilegeEscalation: false\n      capabilities: {drop: ["ALL"]}\n') },
    tasks: [
      { do: 'Apply safe.yaml.', hint: 'kubectl apply -f safe.yaml', answer: 'kubectl apply -f safe.yaml', check: (t) => podReady(t, 'safe') },
      { do: 'Check which user the process runs as.', hint: 'kubectl exec safe -- id', answer: 'kubectl exec safe -- id', check: (t) => said(t, /^kubectl exec safe .*id\b/, /uid=1000/, 'Run id inside the Pod.') },
      { do: 'Try to write a file in the root file system.', hint: "kubectl exec safe -- touch /hack", answer: 'kubectl exec safe -- touch /hack', check: (t) => said(t, /touch/, /Read-only file system/, 'Try kubectl exec safe -- touch /hack.') },
    ],
  },
  {
    id: 'pod-security-standards',
    intro: 'Enforce the restricted level on a namespace.',
    files: {
      'good.yaml': 'apiVersion: v1\nkind: Pod\nmetadata:\n  name: good\n  namespace: shop\nspec:\n  securityContext:\n    runAsNonRoot: true\n    seccompProfile: {type: RuntimeDefault}\n  containers:\n  - name: web\n    image: nginxinc/nginx-unprivileged\n    securityContext:\n      allowPrivilegeEscalation: false\n      capabilities: {drop: ["ALL"]}\n',
    },
    setup: ['kubectl create namespace shop'],
    tasks: [
      { do: 'Label the namespace shop so that restricted is enforced.', hint: 'kubectl label namespace shop pod-security.kubernetes.io/enforce=restricted', answer: 'kubectl label namespace shop pod-security.kubernetes.io/enforce=restricted', check: (t) => need(get(t, 'Namespace', 'shop')?.metadata.labels?.['pod-security.kubernetes.io/enforce'] === 'restricted', 'Add the enforce=restricted label.') },
      { do: 'Try to run a plain nginx Pod there and read why it is refused.', hint: 'kubectl run x --image=nginx -n shop', answer: 'kubectl run x --image=nginx -n shop', check: (t) => said(t, /run x .*shop/, /violates PodSecurity/, 'Run a Pod in shop.') },
      { do: 'Apply good.yaml, which meets the level.', hint: 'kubectl apply -f good.yaml', answer: 'kubectl apply -f good.yaml', check: (t) => podReady(t, 'good', 'shop') },
    ],
  },
  {
    id: 'secrets-safety',
    intro: 'Check who can read Secrets, and keep a token out of a Pod that does not need one.',
    setup: ['kubectl create serviceaccount web'],
    tasks: [
      { do: 'Ask whether the web ServiceAccount may list secrets.', hint: 'kubectl auth can-i list secrets --as=system:serviceaccount:default:web', answer: 'kubectl auth can-i list secrets --as=system:serviceaccount:default:web', check: (t) => said(t, /can-i list secrets/, /^no/m, 'Ask with --as=system:serviceaccount:default:web.') },
      { do: 'Run a Pod that gets no API token at all.', hint: 'kubectl run quiet --image=nginx --overrides=\'{"spec":{"automountServiceAccountToken":false}}\'', answer: 'kubectl run quiet --image=nginx --overrides=\'{"spec":{"automountServiceAccountToken":false}}\'', check: (t) => all(podReady(t, 'quiet'), need(get(t, 'Pod', 'quiet')?.spec.automountServiceAccountToken === false, 'Set automountServiceAccountToken to false.')) },
      { do: 'Confirm that the token folder is not there.', hint: 'kubectl exec quiet -- ls /var/run/secrets/kubernetes.io/serviceaccount', answer: 'kubectl exec quiet -- ls /var/run/secrets/kubernetes.io/serviceaccount', check: (t) => said(t, /^kubectl exec quiet .*ls/, /No such file/, 'Try to list the folder.') },
    ],
  },
  {
    id: 'admission-control',
    intro: 'Write a rule of your own: no Deployment may have more than five replicas.',
    files: {
      'policy.yaml': 'apiVersion: admissionregistration.k8s.io/v1\nkind: ValidatingAdmissionPolicy\nmetadata:\n  name: max-replicas\nspec:\n  failurePolicy: Fail\n  matchConstraints:\n    resourceRules:\n    - apiGroups: ["apps"]\n      apiVersions: ["v1"]\n      operations: ["CREATE", "UPDATE"]\n      resources: ["deployments"]\n  validations:\n  - expression: "object.spec.replicas <= 5"\n---\napiVersion: admissionregistration.k8s.io/v1\nkind: ValidatingAdmissionPolicyBinding\nmetadata:\n  name: max-replicas\nspec:\n  policyName: max-replicas\n  validationActions: ["Deny"]\n',
    },
    tasks: [
      { do: 'Apply the policy and its binding.', hint: 'kubectl apply -f policy.yaml', answer: 'kubectl apply -f policy.yaml', check: (t) => exists(t, 'ValidatingAdmissionPolicyBinding', 'max-replicas') },
      { do: 'Create a Deployment web with three replicas. It is allowed.', hint: 'kubectl create deployment web --image=nginx --replicas=3', answer: 'kubectl create deployment web --image=nginx --replicas=3', check: (t) => exists(t, 'Deployment', 'web') },
      { do: 'Try to scale it to nine.', hint: 'kubectl scale deployment web --replicas=9', answer: 'kubectl scale deployment web --replicas=9', check: (t) => all(said(t, /scale .*replicas=9/, /denied|failed expression/, 'Scale to 9 and read the refusal.'), need(get(t, 'Deployment', 'web')?.spec.replicas === 3, 'The Deployment should still have 3.')) },
    ],
  },
];
