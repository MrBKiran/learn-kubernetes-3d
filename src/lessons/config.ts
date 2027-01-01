// Configuration: keep settings and secrets outside the image.

import type { LessonDef } from '../engine/script';
import { file, lesson, sh } from './kit';

export const lessons: Record<string, LessonDef> = {
  'command-and-args': lesson({
    summary: 'command and args in a Pod replace what the image would run by default.',
    view: { az: 8, el: 26 },
    scene: (k) => {
      k.block('img', 'image default: ping localhost', { at: [-4.6, 0.4, 0], w: 4.2, h: 0.8, d: 1.4, paint: 'slate' });
      k.node('n1', 'node 1', { at: [3, 0, 0], w: 6, d: 3.6 });
      k.pod('p', 'demo', { at: [3, 0, 0], w: 2.4, h: 1.6, d: 1.8, hidden: true });
      k.doc('man', 'pod spec', 'command: ["printenv"]\nargs: ["HOSTNAME"]', { at: [-1.6, 2.4, -1.4], w: 3.6, h: 1.2, size: 0.24, hidden: true });
    },
    steps: [
      ['The image has a default', 'Every image says what to run when it starts. Docker calls the two parts ENTRYPOINT and CMD.', null, (s) => s.tag('img', 'Built into the image', 'info').show('p', { from: 'drop', at: 0.4 }).send(['img', 'p'])],
      ['Override it', 'command replaces the ENTRYPOINT and args replaces the CMD. Set them when the Pod is created; they cannot be changed afterwards.', file('pod.yaml', 'spec:\n  restartPolicy: OnFailure\n  containers:\n  - name: demo\n    image: debian\n    command: ["printenv"]\n    args: ["HOSTNAME", "KUBERNETES_PORT"]', 6, 7), (s) => s.tag('img', '').show('man', { from: 'pop' }).send(['man', 'p'], { shape: 'sheet', color: 'white', at: 0.6 })],
      ['Only args', 'Give args alone and the image’s own command is kept, with your arguments.', sh('$ kubectl run say --image=registry.k8s.io/e2e-test-images/agnhost:2.53 -- netexec --http-port=8080'), (s) => s.set('man', { text: 'args: ["netexec"]' })],
      ['From the command line', 'With kubectl run, what comes after -- becomes args. Add --command to set command instead.', sh('$ kubectl run demo --image=busybox:1.28 --command -- sleep 3600'), (s) => s.set('man', { text: 'command: ["sleep"]\n  "3600"' }).set('p', { spin: 1 })],
      ['A shell when you need one', 'command runs the program directly, without a shell. For pipes or && run a shell and give it the line.', file('pod.yaml', 'command: ["/bin/sh"]\nargs: ["-c", "while true; do echo hello; sleep 10; done"]', 1, 2), (s) => s.set('man', { text: 'command: ["sh","-c"]\nargs: ["a && b"]' }).tag('p', 'hello … hello', 'info')],
    ],
    keep: [['command', 'Replaces the image’s ENTRYPOINT.'], ['args', 'Replaces the image’s CMD.']],
    q: ['A manifest sets args but no command. What runs?', ['Nothing', 'The image’s default command with your args', 'Only the args, as a program'], 1, 'args replaces CMD and leaves the ENTRYPOINT.'],
  }),

  'env-variables': lesson({
    summary: 'Environment variables are the simplest way to hand settings to a program.',
    view: { az: 8, el: 26 },
    scene: (k) => {
      k.node('n1', 'node 1', { at: [2, 0, 0], w: 8, d: 3.8 });
      k.pod('p', 'app', { at: [2, 0, 0], w: 2.6, h: 1.7, d: 1.9 });
      k.doc('env', 'env', 'GREETING=Hello\nLOG_LEVEL=info', { at: [-4.4, 0.4, 0], w: 3.2, h: 1.4, size: 0.25 });
      k.block('out', 'Hello!', { at: [6.6, 0.6, 0], w: 2, h: 0.8, d: 0.6, paint: 'green', hidden: true });
    },
    steps: [
      ['A named value', 'An environment variable is a name and a text value that a program can read when it starts.', sh('$ echo $HOME\n/root')],
      ['Set them in the Pod', 'List them under env for each container.', file('pod.yaml', 'containers:\n- name: app\n  image: nginx\n  env:\n  - name: GREETING\n    value: "Hello"\n  - name: LOG_LEVEL\n    value: "info"', 4, 5, 6), (s) => s.send(['env', 'p'], { shape: 'sheet', color: 'white' })],
      ['The program reads them', 'Inside the container they are ordinary variables.', sh('$ kubectl exec app -- printenv GREETING\nHello'), (s) => s.show('out', { from: 'pop' }).send(['p', 'out'], { color: 'green' })],
      ['Use one inside another', 'Write $(NAME) to build a value or an argument from a variable defined earlier.', file('pod.yaml', 'env:\n- name: NAME\n  value: "Kube"\n- name: MESSAGE\n  value: "Hello $(NAME)"\nargs: ["echo $(MESSAGE)"]', 5), (s) => s.hide('out').set('env', { text: 'NAME=Kube\nMESSAGE=Hello Kube' })],
      ['Services appear too', 'A container also gets variables about Services that existed in its namespace when it started. DNS is the better way to find them, since it does not depend on the order.', sh('$ kubectl exec app -- printenv | grep WEB\nWEB_SERVICE_HOST=10.96.40.7\nWEB_SERVICE_PORT=80'), (s) => s.set('env', { text: 'WEB_SERVICE_HOST=…\nWEB_SERVICE_PORT=80' })],
    ],
    keep: [['env', 'Variables set one by one.'], ['envFrom', 'All keys of a ConfigMap or Secret at once.'], ['$(NAME)', 'Refers to an earlier variable.']],
    q: ['You change a value in env of a Deployment’s template. What happens?', ['Running Pods see it at once', 'New Pods are rolled out with the new value', 'Nothing ever changes'], 1, 'Variables are fixed when a container starts, so new Pods are needed.'],
  }),

  configmaps: lesson({
    summary: 'A ConfigMap holds settings as keys and values, separate from the image, for Pods to use as variables or files.',
    view: { az: 10, el: 28 },
    scene: (k) => {
      k.folder('cm', 'ConfigMap app', { at: [-5, 0, 0], s: 1.6, paint: 'sand' });
      k.node('dev', 'dev cluster', { at: [2, 0, -2.4], w: 7, d: 3 });
      k.node('prod', 'production', { at: [2, 0, 2.4], w: 7, d: 3 });
      k.pod('a', 'app:1.0', { at: [2, 0, -2.4], spin: 1 });
      k.pod('b', 'app:1.0', { at: [2, 0, 2.4], spin: 1 });
      k.file('conf', 'app.properties', { at: [6, 0, 0], w: 1.5, h: 1.8, hidden: true });
    },
    steps: [
      ['One image, many places', 'The same image should run in testing and in production. What differs, such as addresses and log levels, is configuration.', null, (s) => s.tag(['a', 'b'], 'same image', 'info')],
      ['Make a ConfigMap', 'It holds keys with text values, up to 1 MiB in all.', sh('$ kubectl create configmap app --from-literal=LOG_LEVEL=debug \\\n> --from-file=app.properties\nconfigmap/app created'), (s) => s.tag(['a', 'b'], '').pulse('cm')],
      ['As variables', 'envFrom turns every key into an environment variable. A single key can be picked with valueFrom.', file('pod.yaml', 'containers:\n- name: app\n  image: app:1.0\n  envFrom:\n  - configMapRef:\n      name: app', 4, 5, 6), (s) => s.send(['cm', 'a'], { color: 'yellow' }).send(['cm', 'b'], { at: 0.3, color: 'yellow' }).tag(['a', 'b'], 'LOG_LEVEL=…', 'info', { at: 1.2 })],
      ['As files', 'Mounted as a volume, each key becomes a file with the value as its content.', file('pod.yaml', 'spec:\n  volumes:\n  - name: conf\n    configMap:\n      name: app\n  containers:\n  - name: app\n    volumeMounts:\n    - {name: conf, mountPath: /etc/app}', 3, 4, 9), (s) => s.tag(['a', 'b'], '').show('conf', { from: 'rise' }).send(['cm', 'conf'], { shape: 'sheet', color: 'white', at: 0.5 }).send(['conf', 'a'], { at: 1.4, shape: 'sheet', color: 'white' })],
      ['Not for secrets', 'A ConfigMap is stored and shown in plain text. Passwords and keys belong in a Secret.', sh('$ kubectl get configmap app -o yaml\ndata:\n  LOG_LEVEL: debug'), (s) => s.hide('conf').tag('cm', 'No secrets here', 'warn')],
    ],
    keep: [['ConfigMap', 'Non-secret settings.'], ['envFrom / valueFrom', 'As environment variables.'], ['volume', 'As files.']],
    q: ['Where should a database password go?', ['In a ConfigMap', 'In a Secret', 'In the image'], 1, 'ConfigMaps give no secrecy at all.'],
  }),

  'updating-config': lesson({
    summary: 'Mounted files update by themselves after a while. Environment variables do not: the Pods must be replaced.',
    view: { az: 10, el: 28 },
    scene: (k) => {
      k.folder('cm', 'ConfigMap sport', { at: [-5.4, 0, 0], s: 1.6 });
      k.node('n1', 'node 1', { at: [2.4, 0, 0], w: 9, d: 4 });
      k.pod('v', 'reads a file', { at: [0.4, 0, 0], w: 2.4, h: 1.6, d: 1.8, spin: 1 });
      k.pod('e', 'reads env', { at: [4.4, 0, 0], w: 2.4, h: 1.6, d: 1.8, spin: 1, paint: 'orange' });
      k.block('vv', 'football', { at: [0.4, 2.2, 0], w: 1.8, h: 0.4, d: 0.3, paint: 'white' });
      k.block('ev', 'football', { at: [4.4, 2.2, 0], w: 1.8, h: 0.4, d: 0.3, paint: 'white' });
    },
    steps: [
      ['Two ways of reading', 'Both Pods take the value sport=football from the same ConfigMap, one as a mounted file, one as a variable.', sh('$ kubectl create configmap sport --from-literal=sport=football'), (s) => s.send(['cm', 'v'], { color: 'yellow' }).send(['cm', 'e'], { at: 0.3, color: 'yellow' })],
      ['Change it', 'Edit the ConfigMap. Nothing in the Pods changes at this instant.', sh('$ kubectl edit configmap sport\n  sport: cricket'), (s) => s.tag('cm', 'sport: cricket', 'info')],
      ['The file follows', 'The kubelet refreshes mounted files. It can take about a minute. The program must notice and re-read the file.', sh('$ kubectl exec v -- cat /etc/config/sport\ncricket'), (s) => s.send(['cm', 'v'], { color: 'green' }).set('vv', { text: 'cricket', color: 'green' }, { at: 1 })],
      ['The variable does not', 'Variables are set once, at start. The second Pod still says football.', sh('$ kubectl exec e -- printenv SPORT\nfootball'), (s) => s.tag('e', 'Old value', 'warn')],
      ['Restart the Deployment', 'Replace the Pods with a rolling restart. One exception for files: a mount made with subPath never updates.', sh('$ kubectl rollout restart deployment/e\ndeployment.apps/e restarted'), (s) => s.tag('e', '').hide(['e', 'ev']).show(['e', 'ev'], { from: 'drop', at: 0.8 }).set('ev', { text: 'cricket', color: 'green' }, { at: 1.4 })],
      ['Immutable versions', 'For safety you can mark a ConfigMap immutable and make a new one with a new name when settings change. The rollout then follows the change.', file('cm.yaml', 'kind: ConfigMap\nmetadata:\n  name: sport-v2\nimmutable: true\ndata:\n  sport: cricket', 3, 4), (s) => s.tag('cm', 'sport-v2, immutable', 'good')],
    ],
    keep: [['Mounted files', 'Updated after a delay.'], ['Environment variables', 'Need new Pods.'], ['kubectl rollout restart', 'Replaces all Pods.'], ['immutable: true', 'Cannot be edited.']],
    q: ['A Pod reads a setting from an environment variable and the ConfigMap changes. How does the Pod get the new value?', ['It updates in a minute', 'Only when the Pod is replaced', 'Never, even for new Pods'], 1, 'Environment variables are fixed at start.'],
  }),

  secrets: lesson({
    summary: 'A Secret keeps sensitive values apart from manifests and images. Base64 is not encryption, so access must be restricted.',
    view: { az: 10, el: 28 },
    scene: (k) => {
      k.drum('etcd', 'etcd', { at: [-5.4, 0, -1.4] });
      k.folder('sec', 'Secret db', { at: [-2.4, 0, 0.6], s: 1.4, paint: 'plum' });
      k.node('n1', 'node 1', { at: [3.6, 0, 0], w: 7, d: 3.8 });
      k.pod('p', 'app', { at: [3.6, 0, 0], w: 2.4, h: 1.6, d: 1.8, spin: 1 });
      k.icon('lock', 'lock', { at: [-5.4, 2.6, -1.4], s: 1.2, hidden: true });
    },
    steps: [
      ['Create one', 'A Secret is made like a ConfigMap, but meant for passwords, tokens and keys.', sh('$ kubectl create secret generic db --from-literal=password=s3cr3t\nsecret/db created'), (s) => s.pulse('sec')],
      ['Encoded, not hidden', 'Values are stored as base64, which anyone can reverse. It only makes any bytes fit in text.', sh('$ kubectl get secret db -o jsonpath={.data.password}\nczNjcjN0\n$ echo czNjcjN0 | base64 -d\ns3cr3t'), (s) => s.tag('sec', 'base64 is not encryption', 'warn')],
      ['Use it in a Pod', 'As a variable or as a file. Files are held in memory on the node, not written to its disk.', file('pod.yaml', 'env:\n- name: DB_PASSWORD\n  valueFrom:\n    secretKeyRef:\n      name: db\n      key: password', 4, 5, 6), (s) => s.tag('sec', '').send(['sec', 'p'], { color: 'plum' }).tag('p', 'DB_PASSWORD', 'info', { at: 1 })],
      ['Protect it', 'By default Secrets are stored unencrypted in etcd. Turn on encryption at rest, and let few people and programs read them.', null, (s) => s.tag('p', '').send(['sec', 'etcd']).show('lock', { from: 'pop', at: 0.9 }).tag('etcd', 'Encrypt at rest', 'good', { at: 0.9 })],
      ['A quiet way in', 'Anyone allowed to create Pods in a namespace can mount its Secrets. So that permission is as strong as reading them.', null, (s) => s.tag('etcd', '').tag('p', 'Can read what it mounts', 'warn')],
    ],
    keep: [['Secret', 'Sensitive values, base64-encoded.'], ['Encryption at rest', 'Encrypts them inside etcd.'], ['RBAC', 'Limit who can read Secrets and create Pods.']],
    q: ['Is a value in a Secret encrypted just because it is a Secret?', ['Yes, always', 'No: base64 is only an encoding, and encryption at rest must be turned on', 'Only if the name starts with secret-'], 1, 'Secrets need extra protection to be safe.'],
  }),

  'downward-api': lesson({
    summary: 'The downward API tells a container about its own Pod, without it having to ask the API server.',
    view: { az: 8, el: 26 },
    scene: (k) => {
      k.node('n1', 'kind-worker', { at: [1.6, 0, 0], w: 9, d: 4 });
      k.pod('p', 'app-7d6d-4kq2x', { at: [3, 0, 0], w: 2.8, h: 1.7, d: 1.9, spin: 1 });
      k.doc('info', 'about me', 'name: app-7d6d-4kq2x\nnamespace: shop\nnode: kind-worker\nip: 10.244.1.5', { at: [-4.2, 0.2, 0], w: 3.8, h: 2, size: 0.23 });
    },
    steps: [
      ['Who am I?', 'A program may want its own Pod name for logs, or its node or IP address to register somewhere.', null, (s) => s.tag('p', 'Which Pod am I?', 'warn')],
      ['fieldRef', 'Point an environment variable at a field of the Pod, and the value is filled in when the container starts.', file('pod.yaml', 'env:\n- name: MY_POD_NAME\n  valueFrom:\n    fieldRef:\n      fieldPath: metadata.name\n- name: MY_NODE_NAME\n  valueFrom:\n    fieldRef:\n      fieldPath: spec.nodeName', 4, 5, 8, 9), (s) => s.tag('p', '').send(['info', 'p'], { shape: 'sheet', color: 'white' })],
      ['Resources too', 'resourceFieldRef gives the container its own requests and limits, useful for sizing caches.', file('pod.yaml', 'env:\n- name: MEM_LIMIT\n  valueFrom:\n    resourceFieldRef:\n      containerName: app\n      resource: limits.memory', 4, 6), (s) => s.set('info', { text: 'limits.memory:\n  268435456' }).send(['info', 'p'], { shape: 'sheet', color: 'white' })],
      ['As files', 'A downwardAPI volume writes the values into files. Labels and annotations available this way are updated when they change.', file('pod.yaml', 'volumes:\n- name: podinfo\n  downwardAPI:\n    items:\n    - path: labels\n      fieldRef:\n        fieldPath: metadata.labels', 3, 5, 7), (s) => s.set('info', { text: 'labels file:\n  app="web"\n  tier="front"' }).send(['info', 'p'], { shape: 'sheet', color: 'orange' })],
    ],
    keep: [['fieldRef', 'Pod fields such as name, namespace, node, IP.'], ['resourceFieldRef', 'The container’s requests and limits.']],
    q: ['How can a container learn the name of the node it runs on, without calling the API?', ['From the downward API, with spec.nodeName', 'It cannot', 'By reading etcd'], 0, 'fieldRef on spec.nodeName puts it in a variable or file.'],
  }),
};
