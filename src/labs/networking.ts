import type { Lab } from '.';
import { all, deployYaml, exists, get, list, need, said, serviceYaml, write } from './help';

const WEB = deployYaml('web', 'nginx', 3);
const withWeb = { files: { 'web.yaml': WEB }, setup: ['kubectl apply -f web.yaml'] };
const CALL = 'kubectl run -it --rm caller --image=busybox:1.28 --';

export const labs: Lab[] = [
  {
    id: 'clusterip-services',
    intro: 'Three web Pods are running. Put one address in front of them.',
    ...withWeb,
    tasks: [
      { do: 'Write svc.yaml for a Service called web: port 80, targetPort 80, selecting app: web. Then apply it.', hint: 'edit svc.yaml, then kubectl apply -f svc.yaml', answer: write('svc.yaml', serviceYaml('web', 80)) + '\nkubectl apply -f svc.yaml', check: (t) => all(exists(t, 'Service', 'web'), need(get(t, 'Service', 'web')?.spec.selector?.app === 'web', 'The selector should be app: web.')) },
      { do: 'Call it by name from inside the cluster.', hint: `${CALL} wget -qO- http://web`, answer: `${CALL} wget -qO- http://web`, check: (t) => said(t, /wget.*http:\/\/web/, /Welcome to nginx/, 'Call http://web from a Pod.') },
      { do: 'Reach it from your computer with a port forward to local port 8080.', hint: 'kubectl port-forward service/web 8080:80 & then curl http://localhost:8080', answer: 'kubectl port-forward service/web 8080:80 &\nsleep 2\ncurl http://localhost:8080', check: (t) => said(t, /^curl .*localhost:8080/, /Welcome to nginx/, 'Forward the port and curl it.') },
    ],
  },
  {
    id: 'endpointslices',
    intro: 'The Service web answers nothing. Find out why and repair it.',
    files: { 'web.yaml': WEB + '---\n' + serviceYaml('web', 80).replace('    app: web', '    app: wbe') },
    setup: ['kubectl apply -f web.yaml'],
    tasks: [
      { do: 'Look at the Service’s endpoints.', hint: 'kubectl describe service web', answer: 'kubectl describe service web', check: (t) => said(t, /^kubectl (describe (svc|services?)|get (endpointslices?|ep|endpoints))/, /<none>|<unset>/, 'Describe the Service and read Endpoints.') },
      { do: 'Compare with the labels of the Pods.', hint: 'kubectl get pods --show-labels', answer: 'kubectl get pods --show-labels', check: (t) => said(t, /--show-labels/, /app=web/, 'Show the labels of the Pods.') },
      { do: 'Fix the selector in web.yaml and apply.', hint: "sed -i 's/app: wbe/app: web/' web.yaml, then kubectl apply -f web.yaml", answer: "sed -i 's/app: wbe/app: web/' web.yaml\nkubectl apply -f web.yaml", check: (t) => need(get(t, 'Service', 'web')?.spec.selector?.app === 'web' && list(t, 'EndpointSlice').some((s) => s.metadata.labels?.['kubernetes.io/service-name'] === 'web' && (s.endpoints?.length ?? 0) === 3), 'The Service should have three endpoints.') },
    ],
  },
  {
    id: 'cluster-dns',
    intro: 'A Service called db lives in the namespace data. Find it from elsewhere.',
    files: { 'db.yaml': 'apiVersion: v1\nkind: Namespace\nmetadata:\n  name: data\n---\napiVersion: v1\nkind: Pod\nmetadata:\n  name: db\n  namespace: data\n  labels: {app: db}\nspec:\n  containers:\n  - name: db\n    image: nginx\n---\napiVersion: v1\nkind: Service\nmetadata:\n  name: db\n  namespace: data\nspec:\n  selector: {app: db}\n  ports:\n  - port: 80\n' },
    setup: ['kubectl apply -f db.yaml'],
    tasks: [
      { do: 'From a Pod in the default namespace, look up the short name db.', hint: `${CALL} nslookup db`, answer: `${CALL} nslookup db`, check: (t) => said(t, /nslookup db\s*$/, /can't resolve|NXDOMAIN|server can't find/i, 'Look up db and see it fail.') },
      { do: 'Look up db.data instead.', hint: `${CALL} nslookup db.data`, answer: `${CALL} nslookup db.data`, check: (t) => said(t, /nslookup db\.data/, /db\.data\.svc\.cluster\.local/, 'Add the namespace to the name.') },
      { do: 'Read the DNS settings that a Pod gets.', hint: `${CALL} cat /etc/resolv.conf`, answer: `${CALL} cat /etc/resolv.conf`, check: (t) => said(t, /resolv\.conf/, /search default\.svc\.cluster\.local/, 'Print /etc/resolv.conf in a Pod.') },
    ],
  },
  {
    id: 'service-types',
    intro: 'Open the same app in three ways.',
    ...withWeb,
    tasks: [
      { do: 'Expose web as a ClusterIP Service on port 80.', hint: 'kubectl expose deployment web --port=80', answer: 'kubectl expose deployment web --port=80', check: (t) => exists(t, 'Service', 'web') },
      { do: 'Change its type to NodePort.', hint: 'kubectl patch service web -p \'{"spec":{"type":"NodePort"}}\'', answer: 'kubectl patch service web -p \'{"spec":{"type":"NodePort"}}\'', check: (t) => need(get(t, 'Service', 'web')?.spec.type === 'NodePort' && !!get(t, 'Service', 'web')?.spec.ports[0].nodePort, 'The Service should be of type NodePort.') },
      { do: 'Change it to LoadBalancer and look at EXTERNAL-IP.', hint: 'kubectl patch service web -p \'{"spec":{"type":"LoadBalancer"}}\', then kubectl get service web', answer: 'kubectl patch service web -p \'{"spec":{"type":"LoadBalancer"}}\'\nkubectl get service web', check: (t) => all(need(get(t, 'Service', 'web')?.spec.type === 'LoadBalancer', 'The type should be LoadBalancer.'), said(t, /^kubectl get (svc|services?)\b/, /LoadBalancer/, 'Look at it with kubectl get service web.')), after: 'A real cloud would fill in the address. A cluster on a laptop leaves it pending, unless an add-on provides one.' },
    ],
  },
  {
    id: 'headless-services',
    intro: 'Ask DNS for the Pods themselves.',
    ...withWeb,
    tasks: [
      { do: 'Create a headless Service called web for the Deployment.', hint: 'kubectl expose deployment web --port=80 --cluster-ip=None', answer: 'kubectl expose deployment web --port=80 --cluster-ip=None', check: (t) => need(get(t, 'Service', 'web')?.spec.clusterIP === 'None', 'Create the Service web with --cluster-ip=None.') },
      { do: 'Look it up from a Pod. Count the addresses.', hint: `${CALL} nslookup web`, answer: `${CALL} nslookup web`, check: (t) => need(t.ran.some((r) => /nslookup web/.test(r.line) && (r.out.match(/10\.244\./g)?.length ?? 0) >= 3), 'Look up web and you should get the addresses of the three Pods.') },
    ],
  },
  {
    id: 'ingress',
    intro: 'Two apps, one way in. This cluster already has an ingress controller with the class nginx.',
    files: {
      'apps.yaml': deployYaml('web', 'nginx', 2) + '---\n' + serviceYaml('web', 80) + '---\n' + deployYaml('api', 'gcr.io/google-samples/hello-app:1.0', 2) + '---\n' + serviceYaml('api', 80, 8080),
      'ingress.yaml': 'apiVersion: networking.k8s.io/v1\nkind: Ingress\nmetadata:\n  name: shop\nspec:\n  ingressClassName: nginx\n  rules:\n  - host: shop.example.com\n    http:\n      paths:\n      - path: /\n        pathType: Prefix\n        backend:\n          service: {name: web, port: {number: 80}}\n      - path: /api\n        pathType: Prefix\n        backend:\n          service: {name: api, port: {number: 80}}\n',
    },
    setup: ['kubectl apply -f apps.yaml'],
    tasks: [
      { do: 'Apply the Ingress.', hint: 'kubectl apply -f ingress.yaml', answer: 'kubectl apply -f ingress.yaml', check: (t) => exists(t, 'Ingress', 'shop') },
      { do: 'Find the address the controller gave it.', hint: 'kubectl get ingress', answer: 'sleep 5\nkubectl get ingress', check: (t) => said(t, /^kubectl get (ing|ingress|ingresses)\b/, /\d+\.\d+\.\d+\.\d+/, 'Use kubectl get ingress.') },
      { do: 'Call both paths. Send the host name in a header: curl -H "Host: shop.example.com" http://ADDRESS/ and then /api.', hint: "curl -H 'Host: shop.example.com' http://$(kubectl get ingress shop -o jsonpath='{.status.loadBalancer.ingress[0].ip}')/api", answer: "curl -H 'Host: shop.example.com' http://$(kubectl get ingress shop -o jsonpath='{.status.loadBalancer.ingress[0].ip}')/\ncurl -H 'Host: shop.example.com' http://$(kubectl get ingress shop -o jsonpath='{.status.loadBalancer.ingress[0].ip}')/api", check: (t) => all(said(t, /^curl /, /Welcome to nginx/, 'Call the path / with the Host header.'), said(t, /^curl /, /Hello, world/, 'Call the path /api too.')) },
    ],
  },
  {
    id: 'gateway-api',
    intro: 'This cluster has the Gateway API installed, with a GatewayClass called lab-gateway. Split traffic 90 to 10 between two versions.',
    files: {
      'apps.yaml': deployYaml('shop-v1', 'gcr.io/google-samples/hello-app:1.0', 2) + '---\n' + serviceYaml('shop-v1', 80, 8080) + '---\n' + deployYaml('shop-v2', 'gcr.io/google-samples/hello-app:2.0', 2) + '---\n' + serviceYaml('shop-v2', 80, 8080),
      'gateway.yaml': 'apiVersion: gateway.networking.k8s.io/v1\nkind: Gateway\nmetadata:\n  name: front\nspec:\n  gatewayClassName: lab-gateway\n  listeners:\n  - name: http\n    protocol: HTTP\n    port: 80\n',
      'route.yaml': 'apiVersion: gateway.networking.k8s.io/v1\nkind: HTTPRoute\nmetadata:\n  name: shop\nspec:\n  parentRefs:\n  - name: front\n  hostnames: ["shop.example.com"]\n  rules:\n  - backendRefs:\n    - {name: shop-v1, port: 80, weight: 90}\n    - {name: shop-v2, port: 80, weight: 10}\n',
    },
    setup: ['kubectl apply -f apps.yaml'],
    tasks: [
      { do: 'See which GatewayClass exists.', hint: 'kubectl get gatewayclass', answer: 'kubectl get gatewayclass', check: (t) => said(t, /^kubectl get (gc|gatewayclass(es)?)\b/, /lab-gateway/, 'Use kubectl get gatewayclass.') },
      { do: 'Apply the Gateway and the route.', hint: 'kubectl apply -f gateway.yaml -f route.yaml', answer: 'kubectl apply -f gateway.yaml -f route.yaml', check: (t) => all(exists(t, 'Gateway', 'front'), exists(t, 'HTTPRoute', 'shop')) },
      { do: 'Call the gateway with the host header.', hint: "curl -H 'Host: shop.example.com' http://$(kubectl get gateway front -o jsonpath='{.status.addresses[0].value}')/", answer: "sleep 5\ncurl -H 'Host: shop.example.com' http://$(kubectl get gateway front -o jsonpath='{.status.addresses[0].value}')/", check: (t) => said(t, /^curl /, /Hello, world/, 'Call the gateway’s address with the Host header.') },
    ],
  },
  {
    id: 'network-policies',
    intro: 'web, api and db are running, and anyone can talk to the database. Close it to everyone but api. This cluster enforces NetworkPolicy.',
    files: {
      'apps.yaml': ['web', 'api', 'db'].map((n) => `apiVersion: v1\nkind: Pod\nmetadata:\n  name: ${n}\n  labels: {app: ${n}}\nspec:\n  containers:\n  - name: ${n}\n    image: nginx\n`).join('---\n') + '---\n' + serviceYaml('db', 80),
      'policy.yaml': 'apiVersion: networking.k8s.io/v1\nkind: NetworkPolicy\nmetadata:\n  name: db-from-api\nspec:\n  podSelector:\n    matchLabels: {app: db}\n  policyTypes: ["Ingress"]\n  ingress:\n  - from:\n    - podSelector:\n        matchLabels: {app: api}\n    ports:\n    - {protocol: TCP, port: 80}\n',
    },
    setup: ['kubectl apply -f apps.yaml'],
    tasks: [
      { do: 'Check that web can reach db.', hint: 'kubectl exec web -- curl -s -m 2 http://db', answer: 'kubectl exec web -- curl -s -m 2 http://db', check: (t) => said(t, /^kubectl exec web .*db/, /Welcome to nginx/, 'Call http://db from web.') },
      { do: 'Apply the policy.', hint: 'kubectl apply -f policy.yaml', answer: 'kubectl apply -f policy.yaml', check: (t) => exists(t, 'NetworkPolicy', 'db-from-api') },
      { do: 'Try again from web, then from api.', hint: 'kubectl exec web -- curl -s -m 2 http://db and kubectl exec api -- curl -s -m 2 http://db', answer: 'kubectl exec web -- curl -s -m 2 http://db\nkubectl exec api -- curl -s -m 2 http://db', check: (t) => all(need(t.ran.some((r) => /exec web .*db/.test(r.line) && r.code !== 0), 'Call db from web and see it fail.'), said(t, /^kubectl exec api .*db/, /Welcome to nginx/, 'Call db from api too.')) },
    ],
  },
];
