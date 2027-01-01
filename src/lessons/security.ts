// Security: who may do what, what containers may do, and what gets checked on the way in.

import type { LessonDef } from '../engine/script';
import { file, lesson, sh } from './kit';

export const lessons: Record<string, LessonDef> = {
  'api-access': lesson({
    summary: 'Three gates stand in front of the API: who are you, may you do this, and is the object acceptable.',
    view: { az: 10, el: 28 },
    scene: (k) => {
      k.terminal('you', { at: [-7.6, 0, 1], w: 2.6, h: 1.7, text: 'kubectl' });
      k.wall('g1', 'authentication', { at: [-4, 0, 0], w: 0.4, h: 2.4, d: 3 });
      k.wall('g2', 'authorization', { at: [-1, 0, 0], w: 0.4, h: 2.4, d: 3, paint: 'sand' });
      k.wall('g3', 'admission', { at: [2, 0, 0], w: 0.4, h: 2.4, d: 3, paint: 'plum' });
      k.block('api', 'the API', { at: [5.4, 0, 0], w: 2.4, h: 1.6, d: 1.8, paint: 'blue' });
      k.icon('key', 'key', { at: [-4, 3, 0], s: 1.1 });
    },
    steps: [
      ['Encrypted first', 'Everything travels over TLS. Your kubeconfig holds the certificate authority that lets you trust the server.', sh('server: https://10.0.0.10:6443\ncertificate-authority-data: …'), (s) => s.send(['you', 'g1'])],
      ['Authentication', 'Who is asking? A client certificate, a token or an outside identity provider answers. Kubernetes has no User objects of its own.', sh('$ kubectl auth whoami\nATTRIBUTE   VALUE\nUsername    kubernetes-admin\nGroups      [kubeadm:cluster-admins system:authenticated]'), (s) => s.tag('g1', '401 if unknown', 'info').pulse('key')],
      ['Authorization', 'May this user do this verb on this kind of object here? Usually decided by RBAC.', sh('$ kubectl auth can-i delete pods -n shop\nyes'), (s) => s.tag('g1', '').send(['g1', 'g2']).tag('g2', '403 if not allowed', 'info')],
      ['Admission', 'Checks on the content of the request: defaults may be added, and rules may refuse it. Reads skip this step.', null, (s) => s.tag('g2', '').send(['g2', 'g3']).send(['g3', 'api'], { at: 0.9, color: 'green' }).tag('g3', 'content checks', 'info')],
      ['Lock the door', 'Keep the API server off the open internet where you can, and turn on audit logging to record who did what.', null, (s) => s.tag('g3', '').tag('api', 'audit the requests', 'warn')],
    ],
    keep: [['Authentication', 'Identity.'], ['Authorization', 'Permission.'], ['Admission', 'Content rules.'], ['kubectl auth can-i', 'Ask what you are allowed.']],
    q: ['You get “Error from server (Forbidden)”. Which gate stopped you?', ['Authentication', 'Authorization or an admission rule', 'DNS'], 1, 'The server knew who you were, then refused the action.'],
  }),

  'kubeconfig-and-contexts': lesson({
    summary: 'A kubeconfig file lists clusters, users and contexts. A context picks one of each, plus a namespace.',
    view: { az: 8, el: 28 },
    scene: (k) => {
      k.doc('cfg', '~/.kube/config', 'clusters: dev, prod\nusers: me, admin\ncontexts: dev, prod', { at: [-5.2, 0, 0], w: 3.6, h: 2, size: 0.24 });
      k.node('dev', 'dev cluster', { at: [2.6, 0, -2.6], w: 6, d: 2.8 });
      k.node('prod', 'production', { at: [2.6, 0, 2.6], w: 6, d: 2.8 });
      k.agent('u', 'kubectl', { at: [-1.6, 0, 0] });
    },
    steps: [
      ['Three lists', 'The file has clusters (address and certificate), users (your credentials) and contexts that join them.', file('config', 'clusters:\n- name: dev\n  cluster: {server: https://10.0.0.10:6443}\nusers:\n- name: me\ncontexts:\n- name: dev\n  context: {cluster: dev, user: me, namespace: shop}', 6, 7, 8), (s) => s.send(['cfg', 'u'], { shape: 'sheet', color: 'white' })],
      ['The current context', 'Every command goes to the current one.', sh('$ kubectl config get-contexts\nCURRENT   NAME   CLUSTER   AUTHINFO   NAMESPACE\n*         dev    dev       me         shop\n          prod   prod      admin'), (s) => s.send(['u', 'dev'], { color: 'green' }).tag('dev', 'current', 'good')],
      ['Switch', 'use-context moves you. Look before you type: the same command means something else in production.', sh('$ kubectl config use-context prod\nSwitched to context "prod".'), (s) => s.tag('dev', '').send(['u', 'prod'], { color: 'red' }).tag('prod', 'careful now', 'bad')],
      ['Several files', 'The KUBECONFIG variable or --kubeconfig can point at other files. Use only files you trust: one can make kubectl run programs.', sh('$ export KUBECONFIG=$HOME/.kube/config:$HOME/work.yaml'), (s) => s.tag('prod', '').tag('cfg', 'only trusted files', 'warn')],
    ],
    keep: [['context', 'Cluster + user + namespace.'], ['kubectl config use-context', 'Switch.'], ['kubectl config current-context', 'Where am I?']],
    q: ['What does a context contain?', ['A cluster, a user and optionally a namespace', 'A list of Pods', 'Your container images'], 0, 'It is a named set of access settings.'],
  }),

  'rbac-roles': lesson({
    summary: 'A Role lists what may be done in one namespace. A RoleBinding gives that Role to someone.',
    view: { az: 10, el: 38 },
    scene: (k) => {
      k.zone('ns', 'namespace: shop', { at: [2, 0, 0], w: 10, d: 5 });
      k.agent('sam', 'sam', { at: [-6, 0, 0] });
      k.doc('role', 'Role pod-reader', 'pods: get, list, watch', { at: [-1.4, 1.2, -1.6], w: 3.4, h: 1, size: 0.25, hidden: true });
      k.block('rb', 'RoleBinding', { at: [-1.4, 0, 1.4], w: 2.6, h: 0.7, d: 1, paint: 'plum', hidden: true });
      k.pod('p', 'web', { at: [3.6, 0, 0], spin: 1 });
      k.folder('sec', 'Secret', { at: [6, 0, 0], s: 1.1, paint: 'plum' });
    },
    steps: [
      ['Nothing by default', 'A new user can do nothing. Rights are only ever added; there are no “deny” rules.', sh('$ kubectl get pods -n shop --as sam\nError from server (Forbidden): pods is forbidden: User "sam" cannot list resource "pods" in API group "" in the namespace "shop"'), (s) => s.send(['sam', 'p'], { blocked: true }).tag('sam', 'Forbidden', 'bad', { at: 0.8 })],
      ['A Role', 'Rules name API groups, resources and verbs.', file('role.yaml', 'apiVersion: rbac.authorization.k8s.io/v1\nkind: Role\nmetadata:\n  name: pod-reader\n  namespace: shop\nrules:\n- apiGroups: [""]\n  resources: ["pods"]\n  verbs: ["get", "list", "watch"]', 7, 8, 9), (s) => s.tag('sam', '').show('role', { from: 'pop' })],
      ['A RoleBinding', 'It grants the Role to users, groups or service accounts.', sh('$ kubectl create rolebinding sam-reads --role=pod-reader --user=sam -n shop\nrolebinding.rbac.authorization.k8s.io/sam-reads created'), (s) => s.show('rb', { from: 'drop' }).send(['role', 'rb'], { at: 0.6 }).send(['rb', 'sam'], { at: 1.4, color: 'green' })],
      ['Exactly that much', 'sam can now read Pods in shop, and nothing else: no Secrets, no deleting, no other namespace.', sh('$ kubectl auth can-i list pods -n shop --as sam\nyes\n$ kubectl auth can-i get secrets -n shop --as sam\nno', 2, 4), (s) => s.send(['sam', 'p'], { color: 'green' }).send(['sam', 'sec'], { at: 0.9, blocked: true })],
    ],
    keep: [['Role', 'Rules within one namespace.'], ['RoleBinding', 'Gives a role to subjects.'], ['verbs', 'get, list, watch, create, update, patch, delete.'], ['--as', 'Test as another user, if you may.']],
    q: ['A Role allows get and list on pods. Can its holder delete a Pod?', ['Yes', 'No, delete was not granted', 'Only Pods they created'], 1, 'Only what is listed is allowed.'],
  }),

  'rbac-clusterroles': lesson({
    summary: 'A ClusterRole is not tied to a namespace. Bind it in one namespace, or across the whole cluster.',
    view: { az: 10, el: 40 },
    scene: (k) => {
      ['shop', 'billing', 'web'].forEach((t, i) => k.zone(`z${i}`, t, { at: [(i - 1) * 4.6, 0, 1], w: 4, d: 3.6, paint: ['sky', 'green', 'sand'][i] }));
      k.block('cr', 'ClusterRole view', { at: [0, 2.6, -2.4], w: 3.4, h: 0.8, d: 1.2, paint: 'blue' });
      k.agent('u', 'dev', { at: [-7.8, 0, 1] });
      k.block('n', 'Nodes', { at: [7.6, 0, -2.4], w: 2, h: 1, d: 1.2, paint: 'slate' });
    },
    steps: [
      ['One definition, many places', 'Some rights are needed in every namespace, and some things, like nodes, are in none. A ClusterRole covers both.', sh('$ kubectl get clusterroles\nadmin\ncluster-admin\nedit\nview'), (s) => s.tag('cr', 'not namespaced', 'info')],
      ['Bound in one namespace', 'A RoleBinding that refers to a ClusterRole grants it only in the binding’s namespace.', sh('$ kubectl create rolebinding dev-view --clusterrole=view --user=dev -n shop'), (s) => s.tag('cr', '').send(['u', 'z0'], { color: 'green' }).tag('z0', 'dev may view', 'good').send(['u', 'z1'], { at: 0.6, blocked: true })],
      ['Bound everywhere', 'A ClusterRoleBinding grants it in all namespaces and for cluster-wide objects.', sh('$ kubectl create clusterrolebinding dev-view-all --clusterrole=view --user=dev'), (s) => s.send(['u', 'z0'], { color: 'green' }).send(['u', 'z1'], { color: 'green', at: 0.2 }).send(['u', 'z2'], { color: 'green', at: 0.4 }).tag(['z1', 'z2'], 'too', 'good')],
      ['The ready-made ones', 'view reads, edit changes most things, admin manages a namespace including its roles, cluster-admin may do anything.', sh('$ kubectl describe clusterrole view'), (s) => s.tag(['z0', 'z1', 'z2'], '')],
      ['Least privilege', 'Give the smallest set that does the job. Avoid wildcards, and think twice before cluster-admin or letting someone create Pods or bind roles.', null, (s) => s.tag('n', 'guard wide rights', 'warn')],
    ],
    keep: [['ClusterRole', 'Cluster-wide definition of rules.'], ['ClusterRoleBinding', 'Grants everywhere.'], ['RoleBinding + ClusterRole', 'Grants in one namespace.']],
    q: ['A RoleBinding in namespace shop refers to the ClusterRole edit. Where does it apply?', ['Everywhere', 'Only in shop', 'Only on nodes'], 1, 'The binding decides the scope.'],
  }),

  'service-accounts': lesson({
    summary: 'A ServiceAccount is an identity for a program. Pods use it to call the API.',
    view: { az: 10, el: 30 },
    scene: (k) => {
      k.node('n1', 'node 1', { at: [-2.4, 0, 0], w: 7, d: 4 });
      k.pod('p', 'reporter', { at: [-2.4, 0, 0], w: 2.4, h: 1.6, d: 1.8, spin: 1 });
      k.file('tok', 'token', { at: [1.4, 1.6, 0.8], w: 1, h: 1.2, hidden: true });
      k.wall('g', 'RBAC', { at: [3.4, 0, 0], w: 0.4, h: 2.2, d: 3, paint: 'sand' });
      k.block('api', 'API server', { at: [6.4, 0, 0], w: 2.6, h: 1.4, d: 1.6, paint: 'blue' });
    },
    steps: [
      ['Programs need identities too', 'People use user accounts, which live outside the cluster. Programs in Pods use ServiceAccounts, which are objects in a namespace.', sh('$ kubectl get serviceaccounts\nNAME      AGE\ndefault   5m'), (s) => s.tag('p', 'which account?', 'info')],
      ['Give a Pod its own', 'Every namespace has one called default. Make a separate one per application.', file('pod.yaml', 'spec:\n  serviceAccountName: reporter\n  containers:\n  - name: app\n    image: reporter:1.0', 2), (s) => s.tag('p', 'reporter', 'info')],
      ['A token in a file', 'A short-lived token for that account is placed inside the Pod and renewed automatically. Client libraries find it.', sh('$ kubectl exec reporter -- ls /var/run/secrets/kubernetes.io/serviceaccount\nca.crt  namespace  token'), (s) => s.tag('p', '').show('tok', { from: 'pop' }).send(['tok', 'g'], { at: 0.6 })],
      ['Rights by RBAC', 'The account can do only what roles bound to it allow. By default that is almost nothing.', sh('$ kubectl create rolebinding reporter-reads --role=pod-reader \\\n> --serviceaccount=default:reporter'), (s) => s.send(['g', 'api'], { color: 'green' }).tag('g', 'allowed: read pods', 'good')],
      ['Switch it off when unused', 'Most apps never call the API. Then do not mount a token at all.', file('pod.yaml', 'spec:\n  automountServiceAccountToken: false', 2), (s) => s.tag('g', '').hide('tok').tag('p', 'no token', 'good')],
    ],
    keep: [['ServiceAccount', 'An identity for workloads.'], ['default', 'Used when none is named.'], ['automountServiceAccountToken: false', 'No token in the Pod.']],
    q: ['A Pod’s program gets Forbidden when listing Pods. What do you change?', ['Bind a Role to its ServiceAccount', 'Run it as root', 'Restart the node'], 0, 'Its rights come from RBAC bindings.'],
  }),

  'security-context': lesson({
    summary: 'A security context limits what a container’s process may do: which user, which powers, which files.',
    view: { az: 10, el: 30 },
    scene: (k) => {
      k.node('n1', 'node 1', { at: [0, 0, 0], w: 11, d: 4.4 });
      k.pod('p', 'app', { at: [0, 0, 0], w: 2.8, h: 1.8, d: 2, spin: 1 });
      k.icon('bug', 'bug', { at: [0, 3.2, 0], s: 1.4, paint: 'red', hidden: true });
      k.wall('w1', 'non-root', { at: [-2.4, 0, 0], w: 0.3, h: 2, d: 2.6, paint: 'green', hidden: true });
      k.wall('w2', 'no new powers', { at: [2.4, 0, 0], w: 0.3, h: 2, d: 2.6, paint: 'green', hidden: true });
    },
    steps: [
      ['A break-in', 'Suppose an attacker gets to run code inside your container. How much they can do depends on how it is set up.', null, (s) => s.show('bug', { from: 'drop' }).tag('p', 'root inside?', 'bad')],
      ['Do not run as root', 'Set a user number, and have the kubelet refuse to start the container if it would run as root.', file('pod.yaml', 'spec:\n  securityContext:\n    runAsNonRoot: true\n    runAsUser: 1000\n    fsGroup: 2000', 3, 4, 5), (s) => s.tag('p', 'user 1000', 'good').show('w1', { from: 'rise' })],
      ['Take away powers', 'Forbid gaining privileges, drop Linux capabilities and use the default system-call filter.', file('pod.yaml', 'containers:\n- name: app\n  securityContext:\n    allowPrivilegeEscalation: false\n    capabilities: {drop: [ALL]}\n    seccompProfile: {type: RuntimeDefault}', 4, 5, 6), (s) => s.show('w2', { from: 'rise' })],
      ['Read-only files', 'readOnlyRootFilesystem stops changes to the program’s own files. Mount a volume where it really must write.', file('pod.yaml', 'securityContext:\n  readOnlyRootFilesystem: true', 2), (s) => s.tag('bug', 'cannot change the app', 'info')],
      ['Avoid privileged', 'privileged: true removes most of the walls between the container and the node. Very few workloads need it.', null, (s) => s.hide('bug').tag('p', 'contained', 'good')],
    ],
    keep: [['runAsNonRoot', 'Refuse to run as root.'], ['allowPrivilegeEscalation: false', 'No gaining powers.'], ['capabilities drop ALL', 'Remove extra Linux rights.']],
    q: ['Which setting makes the kubelet refuse a container that would run as root?', ['runAsNonRoot: true', 'privileged: true', 'imagePullPolicy: Always'], 0, 'It is checked before the container starts.'],
  }),

  'pod-security-standards': lesson({
    summary: 'Three levels, Privileged, Baseline and Restricted, applied to a namespace with a label.',
    view: { az: 10, el: 38 },
    scene: (k) => {
      ['privileged', 'baseline', 'restricted'].forEach((t, i) => k.zone(`z${i}`, t, { at: [(i - 1) * 4.8, 0, 0], w: 4.2, d: 4.4, paint: ['red', 'sand', 'green'][i] }));
      k.pod('p', 'runs as root', { at: [-4.8, 0, 0], paint: 'orange', w: 2.2, h: 1.5, d: 1.7 });
      k.wall('w', 'check', { at: [2.4, 0, 0], w: 0.3, h: 2, d: 3.4, paint: 'plum' });
    },
    steps: [
      ['Three levels', 'Privileged allows everything. Baseline blocks known ways to gain power. Restricted asks for current hardening practice.', null, (s) => s.tag('z0', 'anything', 'warn').tag('z1', 'no known escalations', 'info').tag('z2', 'hardened', 'good')],
      ['Label the namespace', 'A built-in admission controller enforces the level named in the label.', sh('$ kubectl label namespace shop pod-security.kubernetes.io/enforce=restricted\nnamespace/shop labeled'), (s) => s.tag(['z0', 'z1', 'z2'], '').pulse('w')],
      ['A Pod is refused', 'A Pod that does not meet the level is rejected, and the message lists what to fix.', sh('Error from server (Forbidden): pods "x" is forbidden: violates PodSecurity "restricted:latest": allowPrivilegeEscalation != false, unrestricted capabilities, runAsNonRoot != true, seccompProfile', 1), (s) => s.move('p', [1, 0, 0], { hop: 1.5 }).tag('p', 'rejected', 'bad', { at: 0.9 })],
      ['Fix it and it passes', 'Add the security context the message asks for.', file('pod.yaml', 'securityContext:\n  runAsNonRoot: true\n  allowPrivilegeEscalation: false\n  capabilities: {drop: [ALL]}\n  seccompProfile: {type: RuntimeDefault}', 2, 3, 4, 5), (s) => s.tag('p', '').set('p', { color: 'green', text: 'hardened' }).move('p', [4.8, 0, 0], { hop: 2, at: 0.4 }).set('p', { spin: 1 }, { at: 1.4 })],
      ['Try before enforcing', 'The warn and audit modes report violations without blocking anything. Start there.', sh('$ kubectl label namespace shop pod-security.kubernetes.io/warn=restricted'), (s) => s.tag('z1', 'warn first', 'info')],
    ],
    keep: [['enforce, warn, audit', 'The three modes.'], ['restricted', 'The strictest level.']],
    q: ['What happens to running Pods when you add enforce=restricted to a namespace?', ['They are deleted at once', 'They keep running; new Pods are checked', 'They are rewritten'], 1, 'The check happens when Pods are created.'],
  }),

  'secrets-safety': lesson({
    summary: 'Protect Secrets on all their paths: in storage, through the API, in Pods and in your own files.',
    view: { az: 10, el: 32 },
    scene: (k) => {
      k.folder('git', 'Git repository', { at: [-7, 0, 0], paint: 'slate' });
      k.block('api', 'API server', { at: [-2.4, 0, 0], w: 2.4, h: 1.2, d: 1.4, paint: 'blue' });
      k.drum('etcd', 'etcd', { at: [-2.4, 0, -3.2] });
      k.node('n1', 'node 1', { at: [4, 0, 0], w: 7, d: 3.6 });
      k.pod('p', 'app', { at: [4, 0, 0], w: 2.4, h: 1.6, d: 1.8, spin: 1 });
      k.folder('sec', 'Secret', { at: [1, 2.4, 0], s: 0.9, paint: 'plum' });
    },
    steps: [
      ['In etcd', 'Stored unencrypted unless you configure encryption at rest. Restrict who can reach etcd and its backups.', null, (s) => s.send(['api', 'etcd'], { color: 'plum' }).tag('etcd', 'encrypt at rest', 'warn')],
      ['Through the API', 'list and watch on secrets reveal every value, as get does. Grant them only to what truly needs them.', sh('$ kubectl auth can-i list secrets --as system:serviceaccount:default:web\nno'), (s) => s.tag('etcd', '').tag('api', 'narrow RBAC', 'warn')],
      ['In the Pod', 'Give a Secret only to the container that needs it, and take care not to print it to logs.', null, (s) => s.tag('api', '').send(['sec', 'p'], { color: 'plum' }).tag('p', 'never log it', 'warn', { at: 1 })],
      ['In your files', 'A manifest with a base64 Secret in Git is a leaked password. Keep secrets out, or use a tool that encrypts them or an external store.', null, (s) => s.tag('p', '').send(['sec', 'git'], { blocked: true }).tag('git', 'never commit', 'bad', { at: 0.9 })],
      ['If one leaks', 'Change the password or key itself. Deleting the Secret does not take back what was already seen.', null, (s) => s.tag('git', '').tag('sec', 'rotate it', 'info')],
    ],
    keep: [['Encrypt at rest', 'For etcd.'], ['Least privilege', 'For get, list, watch.'], ['Never commit', 'Secrets to Git.']],
    q: ['A Secret’s manifest was pushed to a public repository. What is the right response?', ['Delete the file and move on', 'Change the exposed credential', 'Rename the Secret'], 1, 'Assume it was copied. Only a new credential helps.'],
  }),

  'admission-control': lesson({
    summary: 'Admission rules can change or refuse objects. You can write your own with ValidatingAdmissionPolicy.',
    view: { az: 10, el: 30 },
    scene: (k) => {
      k.terminal('you', { at: [-7.6, 0, 1], w: 2.6, h: 1.7, text: 'apply' });
      k.wall('m', 'change', { at: [-3.4, 0, 0], w: 0.4, h: 2.4, d: 3, paint: 'sand' });
      k.wall('v', 'check', { at: [0.4, 0, 0], w: 0.4, h: 2.4, d: 3, paint: 'plum' });
      k.drum('etcd', 'etcd', { at: [4.6, 0, 0] });
      k.doc('pol', 'policy', 'replicas <= 5', { at: [0.4, 3, -1.6], w: 2.6, h: 0.9, size: 0.26, hidden: true });
    },
    steps: [
      ['Two kinds', 'Mutating admission may change the object, for example add a default. Validating admission only says yes or no. Changes come first.', null, (s) => s.send(['you', 'm']).send(['m', 'v'], { at: 0.9 })],
      ['Many are built in', 'LimitRange, ResourceQuota and Pod Security are all admission controllers.', null, (s) => s.tag('m', 'defaults', 'info').tag('v', 'limits, quotas, security', 'info')],
      ['Your own rule', 'A ValidatingAdmissionPolicy holds a check written in CEL, a small expression language. It runs inside the API server.', file('policy.yaml', 'apiVersion: admissionregistration.k8s.io/v1\nkind: ValidatingAdmissionPolicy\nmetadata: {name: max-replicas}\nspec:\n  matchConstraints:\n    resourceRules:\n    - apiGroups: [apps]\n      apiVersions: [v1]\n      operations: [CREATE, UPDATE]\n      resources: [deployments]\n  validations:\n  - expression: "object.spec.replicas <= 5"', 2, 12), (s) => s.tag(['m', 'v'], '').show('pol', { from: 'pop' })],
      ['Bind it', 'A ValidatingAdmissionPolicyBinding says where it applies and whether to Deny, Warn or Audit.', file('binding.yaml', 'kind: ValidatingAdmissionPolicyBinding\nspec:\n  policyName: max-replicas\n  validationActions: [Deny]', 3, 4), (s) => s.send(['pol', 'v'], { shape: 'sheet', color: 'white' })],
      ['It refuses', 'A request that breaks the rule never reaches storage.', sh('$ kubectl scale deployment web --replicas=9\nThe deployments "web" is invalid: : ValidatingAdmissionPolicy \'max-replicas\' with binding \'…\' denied request: failed expression: object.spec.replicas <= 5', 1), (s) => s.send(['you', 'v']).send(['v', 'etcd'], { at: 0.9, blocked: true }).tag('v', 'denied', 'bad', { at: 1 })],
      ['Webhooks', 'For logic that CEL cannot express, an admission webhook calls your own service, or a policy engine.', null, (s) => s.tag('v', 'or call a webhook', 'plain')],
    ],
    keep: [['Mutating / validating', 'Change, or only judge.'], ['ValidatingAdmissionPolicy', 'Your own CEL rules.'], ['Webhook', 'Ask an outside service.']],
    q: ['What do you need besides the ValidatingAdmissionPolicy for it to act?', ['A binding that says where it applies', 'A new node', 'A Service'], 0, 'The policy is the rule; the binding puts it into force.'],
  }),

  certificates: lesson({
    summary: 'Cluster parts and many users prove who they are with certificates. A CertificateSigningRequest asks the cluster to sign one.',
    view: { az: 10, el: 30 },
    scene: (k) => {
      k.agent('u', 'new teammate', { at: [-7, 0, 0.6] });
      k.file('key', 'private key', { at: [-4.6, 0, 1.4], w: 1.1, h: 1.4, paint: 'yellow', hidden: true });
      k.block('csr', 'CSR', { at: [-1.4, 0, 0], w: 2, h: 0.9, d: 1.2, paint: 'white', hidden: true });
      k.agent('adm', 'admin', { at: [1.8, 0, 2], paint: 'plum' });
      k.block('ca', 'cluster CA', { at: [4.6, 0, -0.6], w: 2.6, h: 1.4, d: 1.6, paint: 'blue' });
      k.file('crt', 'certificate', { at: [1.8, 0, -1.4], w: 1.1, h: 1.4, paint: 'green', hidden: true });
    },
    steps: [
      ['A trusted signer', 'A cluster has its own certificate authority. Anything it has signed is believed, and the name inside says who you are.', null, (s) => s.tag('ca', 'signs identities', 'info')],
      ['Make a key and a request', 'The user creates a private key, which never leaves their machine, and a signing request naming them.', sh('$ openssl genrsa -out sam.key 2048\n$ openssl req -new -key sam.key -out sam.csr -subj "/CN=sam"'), (s) => s.tag('ca', '').show('key', { from: 'pop' }).show('csr', { from: 'drop', at: 0.7 }).send(['u', 'csr'], { at: 1, shape: 'sheet', color: 'white' })],
      ['Submit it', 'The request is wrapped in a CertificateSigningRequest object with a signerName.', file('csr.yaml', 'apiVersion: certificates.k8s.io/v1\nkind: CertificateSigningRequest\nmetadata: {name: sam}\nspec:\n  request: <base64 of sam.csr>\n  signerName: kubernetes.io/kube-apiserver-client\n  expirationSeconds: 86400\n  usages: [client auth]', 5, 6, 7), (s) => s.send(['csr', 'ca'])],
      ['Someone approves', 'A person with the right to do so approves or denies it. Then the certificate is issued.', sh('$ kubectl certificate approve sam\ncertificatesigningrequest.certificates.k8s.io/sam approved'), (s) => s.send(['adm', 'csr'], { color: 'green' }).show('crt', { from: 'pop', at: 1 }).send(['ca', 'crt'], { at: 0.8, color: 'green' }).send(['crt', 'u'], { at: 1.8, color: 'green' })],
      ['Keep them short', 'Client certificates cannot be revoked in Kubernetes, so keep lifetimes short. Identity providers are a better fit for people.', null, (s) => s.tag('crt', 'expires', 'warn')],
    ],
    keep: [['CA', 'The signer everyone trusts.'], ['CSR', 'A request for a signed certificate.'], ['kubectl certificate approve', 'Approve it.']],
    q: ['Why keep client certificates short-lived?', ['They slow the API down', 'A cluster cannot revoke one once issued', 'kubectl forgets them'], 1, 'Expiry is what ends their power.'],
  }),
};
