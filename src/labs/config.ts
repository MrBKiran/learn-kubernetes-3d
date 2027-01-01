import type { Lab } from '.';
import { all, deployYaml, exists, get, need, podReady, podYaml, said, tried } from './help';

export const labs: Lab[] = [
  {
    id: 'command-and-args',
    intro: 'Change what a container runs, without building a new image.',
    tasks: [
      { do: 'Run a Pod called hello from busybox:1.28 whose command is echo Hello there. Use --restart=Never.', hint: 'kubectl run hello --image=busybox:1.28 --restart=Never --command -- echo Hello there', answer: 'kubectl run hello --image=busybox:1.28 --restart=Never --command -- echo Hello there', check: (t) => exists(t, 'Pod', 'hello') },
      { do: 'Read its output.', hint: 'kubectl logs hello', answer: 'sleep 5\nkubectl logs hello', check: (t) => said(t, /^kubectl logs hello/, /Hello there/, 'Use kubectl logs hello.') },
      { do: 'Find the command field in its YAML.', hint: 'kubectl get pod hello -o yaml', answer: 'kubectl get pod hello -o yaml', check: (t) => said(t, /^kubectl get (pods?|po)[ /]hello.*yaml/, /command:/, 'Print the Pod as YAML.') },
    ],
  },
  {
    id: 'env-variables',
    intro: 'Hand a program its settings through the environment.',
    files: { 'app.yaml': podYaml('app', 'nginx', '', '    env:\n    - name: GREETING\n      value: "Hello"\n    - name: MESSAGE\n      value: "$(GREETING) from Kubernetes"\n') },
    tasks: [
      { do: 'Apply app.yaml.', hint: 'kubectl apply -f app.yaml', answer: 'kubectl apply -f app.yaml', check: (t) => podReady(t, 'app') },
      { do: 'Print the variable MESSAGE inside the container.', hint: 'kubectl exec app -- printenv MESSAGE', answer: 'kubectl exec app -- printenv MESSAGE', check: (t) => said(t, /^kubectl exec app .*(printenv|env)/, /Hello from Kubernetes/, 'Use printenv MESSAGE.') },
    ],
  },
  {
    id: 'configmaps',
    intro: 'Keep settings in a ConfigMap and give them to a Pod as variables and as a file.',
    files: {
      'app.yaml': podYaml('app', 'nginx', '  volumes:\n  - name: conf\n    configMap:\n      name: app\n', '    envFrom:\n    - configMapRef:\n        name: app\n    volumeMounts:\n    - {name: conf, mountPath: /etc/app}\n'),
    },
    tasks: [
      { do: 'Create a ConfigMap called app with LOG_LEVEL=debug and MODE=fast.', hint: 'kubectl create configmap app --from-literal=LOG_LEVEL=debug --from-literal=MODE=fast', answer: 'kubectl create configmap app --from-literal=LOG_LEVEL=debug --from-literal=MODE=fast', check: (t) => need(get(t, 'ConfigMap', 'app')?.data?.LOG_LEVEL === 'debug' && get(t, 'ConfigMap', 'app')?.data?.MODE === 'fast', 'The ConfigMap app should hold LOG_LEVEL=debug and MODE=fast.') },
      { do: 'Apply the Pod and read the variable.', hint: 'kubectl apply -f app.yaml, then kubectl exec app -- printenv LOG_LEVEL', answer: 'kubectl apply -f app.yaml\nsleep 5\nkubectl exec app -- printenv LOG_LEVEL', check: (t) => all(podReady(t, 'app'), said(t, /^kubectl exec app .*env/, /debug/, 'Print LOG_LEVEL inside the Pod.')) },
      { do: 'Each key is also a file. Read /etc/app/MODE.', hint: 'kubectl exec app -- cat /etc/app/MODE', answer: 'kubectl exec app -- cat /etc/app/MODE', check: (t) => said(t, /^kubectl exec app .*\/etc\/app\/MODE/, /fast/, 'Use cat on the file.') },
    ],
  },
  {
    id: 'updating-config',
    intro: 'Change a ConfigMap and see who notices.',
    files: {
      'sport.yaml': 'apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: sport\ndata:\n  sport: football\n',
      'app.yaml': deployYaml('app', 'nginx', 1, '        env:\n        - name: SPORT\n          valueFrom:\n            configMapKeyRef: {name: sport, key: sport}\n        volumeMounts:\n        - {name: conf, mountPath: /etc/config}\n', '      volumes:\n      - name: conf\n        configMap:\n          name: sport\n'),
    },
    setup: ['kubectl apply -f sport.yaml', 'kubectl apply -f app.yaml'],
    tasks: [
      { do: 'Change the value in sport.yaml to cricket and apply it.', hint: "sed -i 's/football/cricket/' sport.yaml, then kubectl apply -f sport.yaml", answer: "sed -i 's/football/cricket/' sport.yaml\nkubectl apply -f sport.yaml", check: (t) => need(get(t, 'ConfigMap', 'sport')?.data?.sport === 'cricket', 'The ConfigMap should now say cricket.') },
      { do: 'Wait a minute, then read the file and the variable.', hint: 'kubectl exec deployment/app -- cat /etc/config/sport and -- printenv SPORT', answer: 'sleep 90\nkubectl exec deployment/app -- cat /etc/config/sport\nkubectl exec deployment/app -- printenv SPORT', check: (t) => all(said(t, /cat \/etc\/config\/sport/, /cricket/, 'Read the file. It can take about a minute to change.'), said(t, /printenv SPORT/, /football/, 'Print the variable SPORT too.')), after: 'The file followed. The variable did not.' },
      { do: 'Restart the Deployment so that the variable is read afresh, and print it again.', hint: 'kubectl rollout restart deployment/app', answer: 'kubectl rollout restart deployment/app\nkubectl rollout status deployment/app\nkubectl exec deployment/app -- printenv SPORT', check: (t) => all(tried(t, /rollout restart/, 'Use kubectl rollout restart.'), said(t, /printenv SPORT/, /cricket/, 'Print the variable again.')) },
    ],
  },
  {
    id: 'secrets',
    intro: 'Store a password and see how little base64 hides.',
    files: { 'app.yaml': podYaml('app', 'nginx', '', '    env:\n    - name: DB_PASSWORD\n      valueFrom:\n        secretKeyRef: {name: db, key: password}\n') },
    tasks: [
      { do: 'Create a Secret called db with password=s3cr3t. This is a practice value.', hint: 'kubectl create secret generic db --from-literal=password=s3cr3t', answer: 'kubectl create secret generic db --from-literal=password=s3cr3t', check: (t) => exists(t, 'Secret', 'db') },
      { do: 'Print the stored value and decode it.', hint: "kubectl get secret db -o jsonpath='{.data.password}' | base64 -d", answer: "kubectl get secret db -o jsonpath='{.data.password}' | base64 -d", check: (t) => said(t, /base64/, /s3cr3t/, 'Pipe the value into base64 -d.'), after: 'Anyone who may read the Secret can do this.' },
      { do: 'Give it to a Pod and print the variable.', hint: 'kubectl apply -f app.yaml, then kubectl exec app -- printenv DB_PASSWORD', answer: 'kubectl apply -f app.yaml\nsleep 5\nkubectl exec app -- printenv DB_PASSWORD', check: (t) => said(t, /^kubectl exec app .*env/, /s3cr3t/, 'Print DB_PASSWORD inside the Pod.') },
    ],
  },
  {
    id: 'downward-api',
    intro: 'Let a container find out its own name and node.',
    files: { 'me.yaml': podYaml('me', 'nginx', '', '    env:\n    - name: MY_POD_NAME\n      valueFrom:\n        fieldRef: {fieldPath: metadata.name}\n    - name: MY_NODE_NAME\n      valueFrom:\n        fieldRef: {fieldPath: spec.nodeName}\n') },
    tasks: [
      { do: 'Apply me.yaml.', hint: 'kubectl apply -f me.yaml', answer: 'kubectl apply -f me.yaml', check: (t) => podReady(t, 'me') },
      { do: 'Print the environment and find the two values.', hint: 'kubectl exec me -- printenv', answer: 'kubectl exec me -- printenv', check: (t) => said(t, /^kubectl exec me .*env/, /MY_NODE_NAME=kind-worker/, 'Use printenv inside the Pod.') },
    ],
  },
];
