// Networking: how Pods reach each other, how Services and DNS work, and how traffic gets in and is limited.

import type { LessonDef } from '../engine/script';
import { file, harbour, lesson, onDeck, sh } from './kit';

export const lessons: Record<string, LessonDef> = {
  'network-model': lesson({
    summary: 'Every Pod gets its own IP address, and every Pod can reach every other Pod directly, on any node.',
    view: { az: 10, el: 34 },
    scene: (k) => {
      harbour(k, { tower: false });
      onDeck(k, 'a', '10.244.1.5', 'n1', 0);
      onDeck(k, 'b', '10.244.1.6', 'n1', 1);
      onDeck(k, 'c', '10.244.2.5', 'n2', 0, { paint: 'teal' });
    },
    steps: [
      ['An address per Pod', 'Each Pod has a cluster-wide IP address of its own. Containers inside one Pod share it.', sh('$ kubectl get pods -o wide\nNAME   READY   IP           NODE\na      1/1     10.244.1.5   kind-worker\nb      1/1     10.244.1.6   kind-worker\nc      1/1     10.244.2.5   kind-worker2'), (s) => s.tag(['a', 'b', 'c'], 'own IP', 'info')],
      ['Same node', 'Pods on one node talk to each other directly.', sh('$ kubectl exec a -- wget -qO- http://10.244.1.6'), (s) => s.tag(['a', 'b', 'c'], '').send(['a', 'b']).send(['b', 'a'], { at: 0.9, color: 'green' })],
      ['Different nodes', 'Across nodes it works the same way, with no address translation. The app cannot tell the difference.', sh('$ kubectl exec a -- wget -qO- http://10.244.2.5'), (s) => s.send(['a', 'c']).send(['c', 'a'], { at: 1.1, color: 'green' })],
      ['Who builds this?', 'Kubernetes only states the rules. A network plugin, installed with the cluster and following the CNI standard, does the wiring.', sh('$ kubectl get daemonset -n kube-system\nkindnet   3   3   3'), (s) => s.tag(['n1', 'n2'], 'network plugin', 'info')],
    ],
    keep: [['Pod network', 'All Pods can reach all Pods without address translation.'], ['CNI plugin', 'The software that builds the Pod network.']],
    q: ['What do you need so that a Pod on one node can call a Pod on another?', ['A Service of type NodePort', 'Nothing extra in your app: the Pod network does it', 'Both Pods on the same node'], 1, 'Pod-to-Pod traffic works across nodes by design, provided by the network plugin.'],
  }),

  'clusterip-services': lesson({
    summary: 'A ClusterIP Service is a fixed virtual address inside the cluster that spreads connections over matching Pods.',
    view: { az: 10, el: 34 },
    scene: (k) => {
      harbour(k, { tower: false });
      k.pod('client', 'shop', { in: 'n1', at: [-1.6, 0, 0], paint: 'orange' });
      onDeck(k, 'a', 'web', 'n1', 2, { spin: 1 });
      onDeck(k, 'b', 'web', 'n2', 0, { spin: 1 });
      onDeck(k, 'c', 'web', 'n2', 1, { spin: 1 });
      k.beacon('svc', 'web', { at: [1, 0, -3.2], sub: '10.96.40.7:80', hidden: true });
      ['a', 'b', 'c'].forEach((p) => k.wire(`w${p}`, ['svc', 'top'], [p, 'top'], { paint: 'yellow', arc: 0.8, r: 0.025, hidden: true }));
    },
    steps: [
      ['The manifest', 'A Service says which Pods it stands for (selector), which port it listens on (port) and which port of the Pod to use (targetPort).', file('svc.yaml', 'apiVersion: v1\nkind: Service\nmetadata:\n  name: web\nspec:\n  selector:\n    app: web\n  ports:\n  - port: 80\n    targetPort: 8080', 6, 7, 9, 10), (s) => s.show('svc', { from: 'drop' }).show(['wa', 'wb', 'wc'], { at: 0.7, stagger: 0.15 })],
      ['A cluster IP', 'The cluster gives it an address that stays for as long as the Service exists. This is type ClusterIP, the default.', sh('$ kubectl get service web\nNAME   TYPE        CLUSTER-IP    PORT(S)   AGE\nweb    ClusterIP   10.96.40.7    80/TCP    8s'), (s) => s.tag('svc', 'ClusterIP', 'info')],
      ['Calls are spread', 'Each new connection goes to one of the Pods. Your program just calls the name or the address.', sh('$ wget -qO- http://web'), (s) => s.tag('svc', '').send(['client', 'svc']).send(['svc', 'a'], { at: 0.9 }).send(['client', 'svc'], { at: 0.5 }).send(['svc', 'b'], { at: 1.4 }).send(['client', 'svc'], { at: 1 }).send(['svc', 'c'], { at: 1.9 })],
      ['Only inside', 'A ClusterIP cannot be reached from outside the cluster. For a quick look from your own computer, forward a port.', sh('$ kubectl port-forward service/web 8080:80\nForwarding from 127.0.0.1:8080 -> 8080'), (s) => s.tag('svc', 'inside the cluster only', 'warn')],
    ],
    keep: [['port', 'The Service’s port.'], ['targetPort', 'The Pod’s port.'], ['ClusterIP', 'A virtual address reachable inside the cluster.']],
    q: ['A Service has port: 80 and targetPort: 8080. Where does your app need to listen?', ['On 80', 'On 8080', 'On both'], 1, 'Callers use 80 on the Service; the traffic arrives on 8080 in the Pod.'],
  }),

  endpointslices: lesson({
    summary: 'The list of Pods behind a Service is kept in EndpointSlice objects. An empty list is the most common reason a Service does not answer.',
    view: { az: 10, el: 34 },
    scene: (k) => {
      harbour(k, { tower: false });
      onDeck(k, 'a', 'web', 'n1', 0, { spin: 1 });
      onDeck(k, 'b', 'web', 'n2', 0, { spin: 1 });
      k.beacon('svc', 'web', { at: [-2.6, 0, -3.2] });
      k.doc('eps', 'EndpointSlice', '10.244.1.5  ready\n10.244.2.5  ready', { at: [2.6, 1.4, -3.2], w: 3.4, h: 1.4, size: 0.24 });
    },
    steps: [
      ['The list', 'For each Service with a selector, the control plane writes EndpointSlices: the addresses and ports of matching Pods, and whether each is ready.', sh('$ kubectl get endpointslices -l kubernetes.io/service-name=web\nNAME        ADDRESSTYPE   PORTS   ENDPOINTS\nweb-x7k2p   IPv4          80      10.244.1.5,10.244.2.5'), (s) => s.send(['svc', 'eps']).tag('eps', 'Who is behind web', 'info')],
      ['It updates itself', 'A Pod that is deleted or stops being ready is taken out. kube-proxy on every node reads the list.', null, (s) => s.tag('eps', '').set('b', { lamp: 'yellow', spin: 0 }).tag('b', 'Not ready', 'warn').set('eps', { text: '10.244.1.5  ready\n10.244.2.5  not ready' }, { at: 0.6 })],
      ['The empty list', 'If the selector matches no Pods, the Service exists but has nothing to send to, and calls fail.', sh('$ kubectl describe service web\nSelector:    app=wbe\nEndpoints:   <none>', 1, 2), (s) => s.tag('b', '').set('eps', { text: '(empty)' }).tag('svc', 'selector: app=wbe', 'bad').send(['svc', 'eps'], { blocked: true })],
      ['Three things to check', 'Compare the selector with the Pods’ labels, see whether the Pods are ready, and check that targetPort is the port the app listens on.', sh('$ kubectl get pods -l app=web --show-labels\n$ kubectl get endpointslices'), (s) => s.set('b', { lamp: 'green', spin: 1 }).set('eps', { text: '10.244.1.5  ready\n10.244.2.5  ready' }, { at: 0.5 }).tag('svc', 'selector: app=web', 'good', { at: 0.5 })],
    ],
    keep: [['EndpointSlice', 'The addresses behind a Service.'], ['Endpoints: <none>', 'Check selector, readiness and port.']],
    q: ['A Service shows no endpoints although Pods are running. What is the likeliest cause?', ['The selector does not match the Pods’ labels, or they are not ready', 'The Service needs more memory', 'kubectl is out of date'], 0, 'Endpoints come from ready Pods that match the selector.'],
  }),

  'cluster-dns': lesson({
    summary: 'Services get DNS names. A short name works inside the same namespace; add the namespace to reach another.',
    view: { az: 10, el: 38 },
    scene: (k) => {
      k.zone('a', 'namespace: shop', { at: [-3.8, 0, 0], w: 6.6, d: 5 });
      k.zone('b', 'namespace: data', { at: [3.8, 0, 0], w: 6.6, d: 5, paint: 'green' });
      k.pod('c', 'web', { at: [-5, 0, 0.6], paint: 'orange' });
      k.beacon('s1', 'api', { at: [-2.2, 0, -0.6] });
      k.beacon('s2', 'db', { at: [3.8, 0, -0.6], paint: 'teal' });
      k.block('dns', 'CoreDNS', { at: [0, 0, -3.8], w: 2.4, h: 0.9, d: 1.2, paint: 'teal' });
    },
    steps: [
      ['The full name', 'A Service’s full name is service.namespace.svc.cluster.local.', sh('$ nslookup api.shop.svc.cluster.local\nName:      api.shop.svc.cluster.local\nAddress:   10.96.12.8'), (s) => s.send(['c', 'dns']).send(['dns', 'c'], { at: 0.9, color: 'green' }).tag('s1', 'api.shop.svc.cluster.local', 'info')],
      ['The short name', 'Within its own namespace, a Pod can just say api. Its DNS settings add the rest.', sh('$ cat /etc/resolv.conf\nsearch shop.svc.cluster.local svc.cluster.local cluster.local\nnameserver 10.96.0.10\noptions ndots:5', 1), (s) => s.tag('s1', 'api', 'good').send(['c', 's1'], { at: 0.5 })],
      ['Across namespaces', 'The short name db fails from shop, because db lives in data. db.data works.', sh('$ nslookup db\n** server can\'t find db: NXDOMAIN\n$ nslookup db.data\nAddress:   10.96.88.3', 1), (s) => s.tag('s1', '').send(['c', 's2'], { blocked: true }).send(['c', 's2'], { at: 1.6, label: 'db.data', color: 'green' })],
      ['A trap', 'Because names are searched namespace first, a Service in your own namespace hides one with the same short name elsewhere.', null, (s) => s.tag('s2', 'db.data', 'info')],
    ],
    keep: [['service.namespace', 'Reaches a Service in another namespace.'], ['/etc/resolv.conf', 'Where a Pod’s DNS search list is.']],
    q: ['A Pod in namespace shop calls http://db, but db is in namespace data. What happens?', ['It reaches it', 'The name is not found; it should use db.data', 'It reaches a random Service'], 1, 'The short name is looked up in the Pod’s own namespace.'],
  }),

  'service-types': lesson({
    summary: 'ClusterIP, NodePort, LoadBalancer and ExternalName: how far out a Service reaches.',
    view: { az: 10, el: 32 },
    scene: (k) => {
      harbour(k, { tower: false });
      onDeck(k, 'a', 'web', 'n1', 1, { spin: 1 });
      onDeck(k, 'b', 'web', 'n2', 1, { spin: 1 });
      k.beacon('svc', 'web', { at: [1, 0, -3.2], sub: 'ClusterIP' });
      k.port('np1', '30080', { at: [-4.4, 0, 1.4], hidden: true });
      k.port('np2', '30080', { at: [6.2, 0, 1.8], hidden: true });
      k.block('lb', 'load balancer', { at: [-7.6, 0, -1], w: 2.4, h: 1, d: 1.4, paint: 'plum', hidden: true });
      k.terminal('user', { at: [-9.6, 0, 2.6], w: 2.2, h: 1.5, text: 'outside' });
      k.server('ext', 'db.example.com', { at: [9.4, 0, -2.4], hidden: true });
    },
    steps: [
      ['ClusterIP', 'The default: one virtual address, usable only inside the cluster.', sh('type: ClusterIP'), (s) => s.send(['user', 'svc'], { blocked: true }).tag('svc', 'inside only', 'info')],
      ['NodePort', 'Also opens the same port, between 30000 and 32767, on every node.', sh('$ kubectl expose deployment web --port=80 --type=NodePort\nweb   NodePort   10.96.40.7   80:30080/TCP'), (s) => s.tag('svc', '').show(['np1', 'np2'], { from: 'pop', stagger: 0.2 }).send(['user', 'np1'], { at: 0.8 }).send(['np1', 'svc'], { at: 1.7 }).send(['svc', 'b'], { at: 2.6 })],
      ['LoadBalancer', 'On a cloud, asks the provider for a load balancer with a public address in front of the nodes. Without a provider, EXTERNAL-IP stays pending.', sh('NAME   TYPE           EXTERNAL-IP     PORT(S)\nweb    LoadBalancer   203.0.113.10    80:30080/TCP'), (s) => s.show('lb', { from: 'drop' }).send(['user', 'lb'], { at: 0.8 }).send(['lb', 'np1'], { at: 1.7 }).send(['np1', 'a'], { at: 2.6 })],
      ['ExternalName', 'No Pods at all: the cluster name is an alias for a DNS name outside.', file('svc.yaml', 'kind: Service\nmetadata:\n  name: db\nspec:\n  type: ExternalName\n  externalName: db.example.com', 5, 6), (s) => s.hide(['np1', 'np2', 'lb']).show('ext', { from: 'rise' }).send(['a', 'ext'], { at: 0.8, color: 'plum' })],
    ],
    keep: [['ClusterIP', 'Inside the cluster.'], ['NodePort', 'A port on every node.'], ['LoadBalancer', 'An external load balancer from the cloud.'], ['ExternalName', 'A DNS alias.']],
    q: ['On your own laptop cluster a LoadBalancer Service shows EXTERNAL-IP <pending>. Why?', ['The Pods are broken', 'Nothing there provides load balancers', 'DNS is slow'], 1, 'A load balancer comes from the cloud provider or an add-on.'],
  }),

  'headless-services': lesson({
    summary: 'A headless Service has no cluster IP. DNS answers with the Pods’ own addresses, and the caller chooses.',
    view: { az: 10, el: 34 },
    scene: (k) => {
      harbour(k, { tower: false });
      k.pod('client', 'app', { in: 'n1', at: [-1.6, 0, 0], paint: 'orange' });
      onDeck(k, 'a', 'db-0', 'n1', 2, { paint: 'teal' });
      onDeck(k, 'b', 'db-1', 'n2', 0, { paint: 'teal' });
      onDeck(k, 'c', 'db-2', 'n2', 1, { paint: 'teal' });
      k.block('dns', 'DNS', { at: [1, 0, -3.4], w: 2, h: 0.9, d: 1.1, paint: 'teal' });
    },
    steps: [
      ['Leave out the address', 'Set clusterIP to None. No virtual address is given, and kube-proxy does nothing for it.', file('db.yaml', 'kind: Service\nmetadata:\n  name: db\nspec:\n  clusterIP: None\n  selector:\n    app: db\n  ports:\n  - port: 5432', 5), (s) => s.tag('dns', 'db: no cluster IP', 'info')],
      ['DNS lists the Pods', 'A lookup returns one record for each ready Pod.', sh('$ nslookup db\nName:      db.default.svc.cluster.local\nAddress:   10.244.1.9\nName:      db.default.svc.cluster.local\nAddress:   10.244.2.4'), (s) => s.tag('dns', '').send(['client', 'dns'], { label: 'db?' }).send(['dns', 'client'], { at: 1, label: '3 addresses', color: 'green' })],
      ['Each Pod has a name', 'With a StatefulSet, every Pod can be reached by name, such as db-0.db, which matters when only one of them accepts writes.', sh('$ nslookup db-0.db'), (s) => s.send(['client', 'a'], { label: 'db-0.db', color: 'yellow' }).tag('a', 'the writer', 'info')],
    ],
    keep: [['clusterIP: None', 'Makes a Service headless.'], ['Use it for', 'StatefulSets and clients that pick their own backend.']],
    q: ['What does DNS return for a headless Service?', ['One virtual IP', 'The IP addresses of the ready Pods', 'Nothing'], 1, 'There is no virtual IP, so the Pods’ addresses are given directly.'],
  }),

  ingress: lesson({
    summary: 'An Ingress routes web traffic by host and path to Services. It needs an ingress controller, and new work should prefer Gateway API.',
    view: { az: 8, el: 36 },
    scene: (k) => {
      k.terminal('user', { at: [-8, 0, 1], w: 2.4, h: 1.6, text: 'browser' });
      k.block('ic', 'ingress controller', { at: [-3.4, 0, 0], w: 3, h: 1.2, d: 1.8, paint: 'plum', hidden: true });
      k.doc('ing', 'Ingress', 'shop.example.com\n  /      -> web\n  /api   -> api', { at: [-3.4, 2.4, -1.4], w: 3.4, h: 1.7, size: 0.24, hidden: true });
      k.beacon('s1', 'web', { at: [2.4, 0, -2] });
      k.beacon('s2', 'api', { at: [2.4, 0, 2], paint: 'teal' });
      k.pod('a', 'web', { at: [6, 0, -2], spin: 1 });
      k.pod('b', 'api', { at: [6, 0, 2], spin: 1, paint: 'teal' });
    },
    steps: [
      ['Many services, one door', 'A load balancer per Service is wasteful. An Ingress lets one entry point send requests to many Services.', null, (s) => s.tag(['s1', 's2'], 'needs a way in', 'info')],
      ['Write the rules', 'An Ingress says: for this host and this path, send to this Service.', file('ing.yaml', 'apiVersion: networking.k8s.io/v1\nkind: Ingress\nmetadata:\n  name: shop\nspec:\n  rules:\n  - host: shop.example.com\n    http:\n      paths:\n      - path: /api\n        pathType: Prefix\n        backend:\n          service: {name: api, port: {number: 80}}', 7, 10, 13), (s) => s.tag(['s1', 's2'], '').show('ing', { from: 'pop' })],
      ['Someone has to act', 'The object alone does nothing. An ingress controller running in the cluster reads it and does the routing.', sh('$ kubectl get ingress\nNAME   CLASS   HOSTS              ADDRESS\nshop   nginx   shop.example.com   203.0.113.10'), (s) => s.show('ic', { from: 'drop' }).send(['ing', 'ic'], { shape: 'sheet', color: 'white', at: 0.8 })],
      ['By host and path', 'A request for /api goes to api, anything else to web. The controller can also handle TLS certificates.', sh('$ curl http://shop.example.com/api/items'), (s) => s.send(['user', 'ic'], { label: '/api' }).send(['ic', 's2'], { at: 0.9 }).send(['s2', 'b'], { at: 1.8 }).send(['user', 'ic'], { at: 1.5, label: '/' }).send(['ic', 's1'], { at: 2.4 }).send(['s1', 'a'], { at: 3.3 })],
      ['Its successor', 'The Ingress API is frozen: it stays, but gains no new features. The project recommends Gateway API, the next lesson.', null, (s) => s.tag('ing', 'Frozen: prefer Gateway API', 'warn')],
    ],
    keep: [['Ingress', 'HTTP routing rules by host and path.'], ['Ingress controller', 'The software that carries them out.']],
    q: ['You create an Ingress and nothing happens. What is most likely missing?', ['An ingress controller', 'A second node', 'A ConfigMap'], 0, 'Only creating the resource has no effect.'],
  }),

  'gateway-api': lesson({
    summary: 'Gateway API splits routing into parts owned by different people: a GatewayClass, a Gateway and Routes.',
    view: { az: 8, el: 34 },
    scene: (k) => {
      k.block('gc', 'GatewayClass', { at: [-5.6, 2.4, -1], w: 2.8, h: 0.7, d: 1, paint: 'plum' });
      k.block('gw', 'Gateway :80', { at: [-2.6, 0, 0], w: 3, h: 1.2, d: 2, paint: 'blue', hidden: true });
      k.doc('r1', 'HTTPRoute', 'hosts: shop\n90% v1, 10% v2', { at: [-2.6, 2.4, -1.6], w: 3, h: 1.4, size: 0.24, hidden: true });
      k.terminal('user', { at: [-8, 0, 1], w: 2.4, h: 1.6, text: 'browser' });
      k.pod('a', 'v1', { at: [4, 0, -1.6], spin: 1 });
      k.pod('b', 'v2', { at: [4, 0, 1.6], spin: 1, paint: 'green' });
      k.beacon('s1', 'shop-v1', { at: [1.2, 0, -1.6] });
      k.beacon('s2', 'shop-v2', { at: [1.2, 0, 1.6], paint: 'green' });
    },
    steps: [
      ['An add-on with its own kinds', 'Gateway API is not built in. You install its definitions and an implementation that carries them out.', sh('$ kubectl get gatewayclass\nNAME          CONTROLLER\nlab-gateway   example.net/gateway'), (s) => s.tag('gc', 'which kind of gateway', 'info')],
      ['The Gateway', 'A cluster operator creates a Gateway: where traffic enters, on which ports and protocols.', file('gw.yaml', 'apiVersion: gateway.networking.k8s.io/v1\nkind: Gateway\nmetadata:\n  name: front\nspec:\n  gatewayClassName: lab-gateway\n  listeners:\n  - name: http\n    protocol: HTTP\n    port: 80', 6, 9, 10), (s) => s.tag('gc', '').show('gw', { from: 'drop' }).send(['gc', 'gw'], { at: 0.6, color: 'plum' })],
      ['The Route', 'An app team adds an HTTPRoute that attaches to the Gateway and says which requests go to which Service.', file('route.yaml', 'kind: HTTPRoute\nspec:\n  parentRefs:\n  - name: front\n  hostnames: [shop.example.com]\n  rules:\n  - backendRefs:\n    - {name: shop-v1, port: 80}', 3, 4, 8), (s) => s.show('r1', { from: 'pop' }).send(['r1', 'gw'], { shape: 'sheet', color: 'white', at: 0.6 })],
      ['Weights built in', 'Give two backends weights to split traffic by percentage, which Ingress could not do without extras.', file('route.yaml', '  - backendRefs:\n    - {name: shop-v1, port: 80, weight: 90}\n    - {name: shop-v2, port: 80, weight: 10}', 2, 3), (s) => s.send(['user', 'gw']).send(['gw', 's1'], { at: 0.8 }).send(['s1', 'a'], { at: 1.7 }).send(['user', 'gw'], { at: 1.6 }).send(['gw', 's2'], { at: 2.4 }).send(['s2', 'b'], { at: 3.3, color: 'green' })],
    ],
    keep: [['GatewayClass', 'Which implementation.'], ['Gateway', 'The entry point and its listeners.'], ['HTTPRoute', 'Rules from requests to Services.']],
    q: ['Who typically writes the HTTPRoute for an application?', ['The application developer', 'The cloud provider', 'The kubelet'], 0, 'The roles are split: infrastructure, cluster operator and application developer.'],
  }),

  'network-policies': lesson({
    summary: 'By default every Pod may talk to every Pod. A NetworkPolicy narrows that down, if the network plugin enforces it.',
    view: { az: 10, el: 38 },
    scene: (k) => {
      k.zone('ns', 'namespace: shop', { at: [0, 0, 0], w: 13, d: 5.4 });
      k.pod('web', 'web', { at: [-4.4, 0, 0], paint: 'blue', spin: 1 });
      k.pod('api', 'api', { at: [0, 0, 0], paint: 'orange', spin: 1 });
      k.pod('db', 'db', { at: [4.4, 0, 0], paint: 'teal', spin: 1 });
      k.wall('wall', 'only from api', { at: [2.5, 0, 0], w: 0.4, h: 2, d: 3, paint: 'red', hidden: true });
    },
    steps: [
      ['Open by default', 'With no policy, web can talk straight to the database. So can anything else in the cluster.', sh('$ kubectl exec web -- nc -zv db 5432\ndb (10.96.9.4:5432) open'), (s) => s.send(['web', 'db'], { color: 'red' }).tag('db', 'anyone can connect', 'warn')],
      ['Close the door', 'A policy that selects the db Pods and allows ingress only from Pods labelled app: api.', file('db-policy.yaml', 'apiVersion: networking.k8s.io/v1\nkind: NetworkPolicy\nmetadata:\n  name: db-from-api\nspec:\n  podSelector:\n    matchLabels: {app: db}\n  policyTypes: [Ingress]\n  ingress:\n  - from:\n    - podSelector:\n        matchLabels: {app: api}\n    ports:\n    - {protocol: TCP, port: 5432}', 6, 7, 11, 12), (s) => s.tag('db', '').show('wall', { from: 'rise' })],
      ['api still works', 'The policy allows it by label.', sh('$ kubectl exec api -- nc -zv db 5432\ndb (10.96.9.4:5432) open'), (s) => s.send(['api', 'db'], { color: 'green' })],
      ['web is stopped', 'web’s connection now times out. Policies only ever allow: once a Pod is selected, whatever no policy allows is refused.', sh('$ kubectl exec web -- nc -zv -w 2 db 5432\nnc: db (10.96.9.4:5432): Connection timed out', 1), (s) => s.send(['web', 'db'], { blocked: true }).tag('web', 'Blocked', 'bad', { at: 0.8 })],
      ['Outgoing too', 'policyTypes: [Egress] limits where Pods may connect to. Remember to allow DNS, or names stop resolving.', file('egress.yaml', 'spec:\n  podSelector: {}\n  policyTypes: [Egress]\n  egress:\n  - to:\n    - namespaceSelector: {}\n      podSelector:\n        matchLabels: {k8s-app: kube-dns}\n    ports:\n    - {protocol: UDP, port: 53}', 3, 8, 10), (s) => s.tag('web', '').tag('ns', 'default deny, then allow', 'info')],
    ],
    keep: [['NetworkPolicy', 'Rules for which connections are allowed.'], ['podSelector: {}', 'Selects every Pod in the namespace.'], ['The plugin', 'Must support policies, or they have no effect.']],
    q: ['A policy selects Pod db and allows ingress from app=api. Can app=web still reach db?', ['Yes', 'No, unless another policy allows it', 'Only over UDP'], 1, 'Once selected, only what some policy allows gets in.'],
  }),

  'traffic-policies': lesson({
    summary: 'Keep traffic on the node or close to the caller, and keep the caller’s address, with a Service’s traffic settings.',
    view: { az: 10, el: 36 },
    scene: (k) => {
      harbour(k, { tower: false });
      k.pod('client', 'app', { in: 'n1', at: [-1.6, 0, 0], paint: 'orange' });
      onDeck(k, 'a', 'web', 'n1', 2, { spin: 1 });
      onDeck(k, 'b', 'web', 'n2', 1, { spin: 1 });
      k.beacon('svc', 'web', { at: [1, 0, -3.2] });
      k.terminal('user', { at: [-8.6, 0, 2], w: 2.2, h: 1.5, text: 'outside' });
    },
    steps: [
      ['The default: anywhere', 'Calls may go to any ready Pod, even one on another node.', sh('internalTrafficPolicy: Cluster'), (s) => s.send(['client', 'svc']).send(['svc', 'b'], { at: 0.9 })],
      ['Stay on the node', 'internalTrafficPolicy: Local sends in-cluster calls only to Pods on the caller’s node. With none there, the call fails.', file('svc.yaml', 'spec:\n  internalTrafficPolicy: Local', 2), (s) => s.send(['client', 'a'], { color: 'green' }).tag('a', 'same node', 'good', { at: 0.9 })],
      ['Keep the real client address', 'For outside traffic, externalTrafficPolicy: Local delivers only to Pods on the node that received it, and the Pod sees the caller’s IP.', file('svc.yaml', 'spec:\n  type: LoadBalancer\n  externalTrafficPolicy: Local', 3), (s) => s.tag('a', '').send(['user', 'n1'], { color: 'yellow' }).send(['n1', 'a'], { at: 1 })],
      ['Prefer near', 'trafficDistribution: PreferSameZone or PreferSameNode asks for nearby Pods when there are some, and uses others when not.', file('svc.yaml', 'spec:\n  trafficDistribution: PreferSameZone', 2), (s) => s.send(['client', 'a']).send(['client', 'svc'], { at: 0.6 }).send(['svc', 'b'], { at: 1.5, color: 'plum' })],
    ],
    keep: [['internalTrafficPolicy', 'Cluster or Local, for calls from inside.'], ['externalTrafficPolicy', 'Cluster or Local, for calls from outside.'], ['trafficDistribution', 'A preference for nearby endpoints.']],
    q: ['internalTrafficPolicy is Local and the caller’s node has no Pod for the Service. What happens?', ['The call goes to another node', 'The call fails', 'A Pod is created there'], 1, 'Local is strict. trafficDistribution is the softer preference.'],
  }),
};
