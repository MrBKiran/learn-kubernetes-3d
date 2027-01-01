// The pretend cluster: its nodes, the system Pods that a real one runs, and the
// loop that moves everything towards the state that was asked for.

import type { Clock } from '../core/clock';
import { Files } from '../core/files';
import { Api } from './api';
import { control } from './controllers';
import { Kubelet } from './kubelet';
import { Net } from './net';
import { builtinRoles } from './rbac';
import type { Obj } from './util';
import { hashOf, iso } from './util';

export interface NodeSpec { name: string; cpu?: string; memory?: string; labels?: Record<string, string>; taints?: { key: string; value?: string; effect: string }[]; controlPlane?: boolean }

export class Cluster {
  api: Api; kubelet: Kubelet; net: Net;
  /** nodes that were switched off, and when */
  stopped = new Map<string, number>();
  redis = new Map<string, Map<string, string>>();
  private hostDirs = new Map<string, Files>();
  private volumes = new Map<string, Files>();
  private timer: (() => void) | null = null;
  private at = Infinity;
  private soon = Infinity;
  /** things that travelled, for the picture */
  onTraffic: (from: Obj | undefined, to: Obj, svc?: Obj) => void = () => {};
  ingressIP = '172.18.255.100';
  closed = false;

  constructor(public clock: Clock, nodes: NodeSpec[]) {
    this.api = new Api(clock);
    this.kubelet = new Kubelet(this);
    // whatever is written to the API gets a pass of the controllers and kubelets
    this.api.listeners.add(() => this.wake());
    this.net = new Net(this);
    this.boot(nodes);
  }

  private boot(nodes: NodeSpec[]) {
    const api = this.api;
    for (const name of ['default', 'kube-system', 'kube-public', 'kube-node-lease']) api.create({ apiVersion: 'v1', kind: 'Namespace', metadata: { name } });
    nodes.forEach((n, i) => this.addNode(n, i));
    api.create({ apiVersion: 'v1', kind: 'Service', metadata: { name: 'kubernetes', namespace: 'default', labels: { component: 'apiserver', provider: 'kubernetes' } }, spec: { clusterIP: '10.96.0.1', ports: [{ name: 'https', port: 443, targetPort: 6443 }] } });
    api.create({ apiVersion: 'storage.k8s.io/v1', kind: 'StorageClass', metadata: { name: 'standard', annotations: { 'storageclass.kubernetes.io/is-default-class': 'true' } }, provisioner: 'rancher.io/local-path', reclaimPolicy: 'Delete', volumeBindingMode: 'WaitForFirstConsumer' });
    builtinRoles(api);
    // the lab's cluster already has an ingress controller and a gateway controller installed
    api.create({ apiVersion: 'networking.k8s.io/v1', kind: 'IngressClass', metadata: { name: 'nginx' }, spec: { controller: 'k8s.io/ingress-nginx' } });
    api.create({ apiVersion: 'gateway.networking.k8s.io/v1', kind: 'GatewayClass', metadata: { name: 'lab-gateway' }, spec: { controllerName: 'example.com/lab-gateway' } });
    for (const [name, value] of [['system-cluster-critical', 2000000000], ['system-node-critical', 2000001000]] as const) api.create({ apiVersion: 'scheduling.k8s.io/v1', kind: 'PriorityClass', metadata: { name }, value });
    // the Pods that make up the cluster itself, as kind shows them
    const cp = nodes.find((n) => n.controlPlane)?.name ?? nodes[0].name;
    const staticPod = (name: string, image: string, cpu: string) => this.system({ name: `${name}-${cp}`, labels: { component: name, tier: 'control-plane' }, node: cp, image, cpu, annotations: { 'kubernetes.io/config.mirror': 'x', 'kubernetes.io/config.source': 'file' }, owner: api.get('Node', undefined, cp) });
    staticPod('etcd', 'registry.k8s.io/etcd:3.6.6-0', '100m');
    staticPod('kube-apiserver', 'registry.k8s.io/kube-apiserver:v1.38.0', '250m');
    staticPod('kube-controller-manager', 'registry.k8s.io/kube-controller-manager:v1.38.0', '200m');
    staticPod('kube-scheduler', 'registry.k8s.io/kube-scheduler:v1.38.0', '100m');
    for (const n of nodes) {
      for (const [app, image] of [['kube-proxy', 'registry.k8s.io/kube-proxy:v1.38.0'], ['kindnet', 'docker.io/kindest/kindnetd:v20250512']] as const) {
        const ds = api.get('DaemonSet', 'kube-system', app) ?? api.create({ apiVersion: 'apps/v1', kind: 'DaemonSet', metadata: { name: app, namespace: 'kube-system', labels: { 'k8s-app': app } }, spec: { selector: { matchLabels: { 'k8s-app': app } }, template: { metadata: { labels: { 'k8s-app': app } }, spec: { containers: [{ name: app, image }], tolerations: [{ operator: 'Exists' }], nodeSelector: { 'kubernetes.io/os': 'linux' } } } } });
        this.system({ name: `${app}-${api.random.name()}`, labels: { 'k8s-app': app, 'controller-revision-hash': hashOf(ds.spec.template, 10), 'pod-template-generation': '1' }, node: n.name, image, owner: ds });
      }
    }
    const dep = api.create({ apiVersion: 'apps/v1', kind: 'Deployment', metadata: { name: 'coredns', namespace: 'kube-system', labels: { 'k8s-app': 'kube-dns' } }, spec: { replicas: 2, selector: { matchLabels: { 'k8s-app': 'kube-dns' } }, template: { metadata: { labels: { 'k8s-app': 'kube-dns' } }, spec: { containers: [{ name: 'coredns', image: 'registry.k8s.io/coredns/coredns:v1.13.1', ports: [{ containerPort: 53, name: 'dns', protocol: 'UDP' }], resources: { requests: { cpu: '100m', memory: '70Mi' }, limits: { memory: '170Mi' } } }], tolerations: [{ key: 'node-role.kubernetes.io/control-plane', effect: 'NoSchedule' }] } } } });
    const rs = api.create({ apiVersion: 'apps/v1', kind: 'ReplicaSet', metadata: { name: 'coredns-7d6dcd8b9b', namespace: 'kube-system', labels: { 'k8s-app': 'kube-dns', 'pod-template-hash': '7d6dcd8b9b' }, ownerReferences: [api.ref(dep)], annotations: { 'deployment.kubernetes.io/revision': '1' } }, spec: { replicas: 2, selector: { matchLabels: { 'k8s-app': 'kube-dns', 'pod-template-hash': '7d6dcd8b9b' } }, template: { metadata: { labels: { 'k8s-app': 'kube-dns', 'pod-template-hash': '7d6dcd8b9b' } }, spec: dep.spec.template.spec } } });
    dep.metadata.annotations = { 'deployment.kubernetes.io/revision': '1' };
    nodes.slice(0, 2).forEach(() => this.system({ name: `coredns-7d6dcd8b9b-${api.random.name()}`, labels: { 'k8s-app': 'kube-dns', 'pod-template-hash': '7d6dcd8b9b' }, node: cp, image: 'registry.k8s.io/coredns/coredns:v1.13.1', owner: rs, cpu: '100m', ip: true }));
    api.create({ apiVersion: 'v1', kind: 'Service', metadata: { name: 'kube-dns', namespace: 'kube-system', labels: { 'k8s-app': 'kube-dns' } }, spec: { clusterIP: '10.96.0.10', selector: { 'k8s-app': 'kube-dns' }, ports: [{ name: 'dns', port: 53, protocol: 'UDP' }, { name: 'dns-tcp', port: 53 }] } });
    // let every controller write down what it sees, before anyone looks
    for (let i = 0; i < 4; i++) control(this);
    // the lab meets a cluster that was made a few minutes ago
    const then = iso(this.clock.now() - 300_000);
    for (const o of api.everything()) o.metadata.creationTimestamp = then;
    this.api.events.length = 0;
    this.wake();
  }

  private dnsIP = 2;
  /** what kubectl logs shows for the Pods that were there from the start */
  logs = new Map<string, string>();
  private system(o: { name: string; labels: Record<string, string>; node: string; image: string; owner?: Obj; annotations?: Record<string, string>; cpu?: string; ip?: boolean }) {
    const pod = this.api.create({ apiVersion: 'v1', kind: 'Pod', metadata: { name: o.name, namespace: 'kube-system', labels: o.labels, annotations: { ...o.annotations, 'kubernetes.io/config.mirror': 'x' }, ownerReferences: o.owner ? [this.api.ref(o.owner)] : undefined }, spec: { nodeName: o.node, priorityClassName: 'system-node-critical', containers: [{ name: o.labels.component ?? o.labels['k8s-app'], image: o.image, resources: o.cpu ? { requests: { cpu: o.cpu } } : {} }], hostNetwork: !o.ip, tolerations: [{ operator: 'Exists' }] } });
    const ip = o.ip ? `10.244.0.${this.dnsIP++}` : this.nodeIP(o.node);
    const now = iso(this.clock.now());
    pod.status = { phase: 'Running', podIP: ip, podIPs: [{ ip }], hostIP: this.nodeIP(o.node), startTime: now, qosClass: o.cpu ? 'Burstable' : 'BestEffort', conditions: ['PodReadyToStartContainers', 'Initialized', 'Ready', 'ContainersReady', 'PodScheduled'].map((type) => ({ type, status: 'True', lastTransitionTime: now })), containerStatuses: [{ name: pod.spec.containers[0].name, image: o.image, imageID: `${o.image.split(':')[0]}@sha256:${this.api.random.hex(64)}`, containerID: `containerd://${this.api.random.hex(64)}`, ready: true, started: true, restartCount: 0, state: { running: { startedAt: now } } }] };
    this.logs.set(pod.metadata.uid!, systemLog(o.labels.component ?? o.labels['k8s-app'], this.clock.now()));
  }

  addNode(n: NodeSpec, i = this.nodeNames().length) {
    const labels: Record<string, string> = { 'beta.kubernetes.io/arch': 'amd64', 'beta.kubernetes.io/os': 'linux', 'kubernetes.io/arch': 'amd64', 'kubernetes.io/hostname': n.name, 'kubernetes.io/os': 'linux', ...(n.controlPlane ? { 'node-role.kubernetes.io/control-plane': '' } : {}), ...n.labels };
    const taints = [...(n.controlPlane ? [{ key: 'node-role.kubernetes.io/control-plane', effect: 'NoSchedule' }] : []), ...(n.taints ?? [])];
    const res = { cpu: n.cpu ?? '4', 'ephemeral-storage': '61202244Ki', memory: n.memory ?? '8131560Ki', pods: '110' };
    const node = this.api.create({ apiVersion: 'v1', kind: 'Node', metadata: { name: n.name, labels }, spec: { podCIDR: `10.244.${i}.0/24`, podCIDRs: [`10.244.${i}.0/24`], ...(taints.length ? { taints } : {}) } });
    const now = iso(this.clock.now());
    const cond = (type: string, status: string, reason: string, message: string) => ({ type, status, reason, message, lastHeartbeatTime: now, lastTransitionTime: now });
    node.status = { capacity: res, allocatable: res, addresses: [{ type: 'InternalIP', address: `172.18.0.${i + 2}` }, { type: 'Hostname', address: n.name }], conditions: [cond('MemoryPressure', 'False', 'KubeletHasSufficientMemory', 'kubelet has sufficient memory available'), cond('DiskPressure', 'False', 'KubeletHasNoDiskPressure', 'kubelet has no disk pressure'), cond('PIDPressure', 'False', 'KubeletHasSufficientPID', 'kubelet has sufficient PID available'), cond('Ready', 'True', 'KubeletReady', 'kubelet is posting ready status')], nodeInfo: { kubeletVersion: 'v1.38.0', osImage: 'Debian GNU/Linux 13 (trixie)', kernelVersion: '6.8.0', containerRuntimeVersion: 'containerd://2.2.0', operatingSystem: 'linux', architecture: 'amd64' } };
    this.api.event({ kind: 'Node', metadata: { name: n.name } }, 'Normal', 'RegisteredNode', `Node ${n.name} event: Registered Node ${n.name} in Controller`, 'node-controller');
    return node;
  }

  nodeNames(): string[] { return this.api.list('Node').map((n) => n.metadata.name); }
  nodeIndex(name: string) { const n = this.api.get('Node', undefined, name); return Number(n?.spec.podCIDR?.split('.')[2] ?? 0); }
  nodeIP(name: string) { return this.api.get('Node', undefined, name)?.status?.addresses?.[0]?.address ?? '172.18.0.9'; }
  hostDir(node: string, path: string) {
    const k = `${node}:${path}`;
    const have = this.hostDirs.get(k);
    if (have) return have;
    const made = new Files(path === '/' ? { '/etc/hostname': `${node}\n`, '/etc/os-release': 'PRETTY_NAME="Debian GNU/Linux 13 (trixie)"\n', '/etc/kubernetes/kubelet.conf': '# how the kubelet of this node reaches the API server\n', '/var/lib/kubelet/config.yaml': 'apiVersion: kubelet.config.k8s.io/v1beta1\nkind: KubeletConfiguration\nstaticPodPath: /etc/kubernetes/manifests\n', '/var/log/pods/': '' } : {});
    this.hostDirs.set(k, made);
    return made;
  }
  volumeFiles(name: string) { return this.volumes.get(name) ?? this.volumes.set(name, new Files()).get(name)!; }
  dropVolume(name: string) { this.volumes.delete(name); }
  token(ns: string, sa: string) { return `eyJhbGciOiJSUzI1NiJ9.${btoa(JSON.stringify({ sub: `system:serviceaccount:${ns}:${sa}`, iss: 'https://kubernetes.default.svc.cluster.local' })).replace(/=+$/, '')}.pretend-signature`; }

  traffic(from: Obj | undefined, to: Obj, svc?: Obj) { this.onTraffic(from, to, svc); }

  /** Ask for a pass of the loop in a moment. */
  wake(ms = 60) {
    const at = this.clock.now() + ms;
    if (this.timer && this.at <= at) return;
    this.timer?.(); this.at = at;
    this.timer = this.clock.timer(ms, () => { this.timer = null; this.at = Infinity; this.pass(); });
  }
  /** Something will need a look at this time. */
  due(time: number) { if (time < this.soon) this.soon = time; }
  changedSoon() { this.wake(700); }

  pass() {
    if (this.closed) return;
    this.soon = Infinity;
    let changed = control(this);
    if (this.kubelet.sync()) changed = true;
    if (changed) { this.api.changed(); this.wake(120); }
    else if (this.soon < Infinity) this.wake(Math.max(60, this.soon - this.clock.now()));
  }

  close() { this.closed = true; this.timer?.(); for (const p of this.kubelet.pods.values()) for (const c of p.containers) c.proc?.stop(); }
}

const LOG_LINES: Record<string, string[]> = {
  etcd: ['{"level":"info","msg":"ready to serve client requests"}', '{"level":"info","msg":"serving client traffic securely","address":"127.0.0.1:2379"}'],
  'kube-apiserver': ['handler.go:303] Adding GroupVersion apps v1 to ResourceManager', 'handler.go:303] Adding GroupVersion batch v1 to ResourceManager', 'secure_serving.go:220] Serving securely on [::]:6443'],
  'kube-controller-manager': ['secure_serving.go:220] Serving securely on 127.0.0.1:10257', 'deployment_controller.go:198] "Starting controller" controller="deployment"', 'replica_set.go:312] "Starting controller" name="replicaset"', 'shared_informer.go:543] "Caches are synced"'],
  'kube-scheduler': ['secure_serving.go:220] Serving securely on 127.0.0.1:10259', 'leaderelection.go:271] "Successfully acquired lease" lock="kube-system/kube-scheduler"'],
  'kube-proxy': ['server.go:715] "Successfully retrieved node IP(s)"', 'server_linux.go:132] "Using iptables Proxier"'],
  'kube-dns': ['.:53', '[INFO] plugin/reload: Running configuration', 'CoreDNS-1.13.1', 'linux/amd64'],
};

function systemLog(name: string, now: number): string {
  const at = new Date(now - 300_000).toISOString();
  const stamp = `I${at.slice(5, 7)}${at.slice(8, 10)} ${at.slice(11, 19)}.000000       1 `;
  const lines = LOG_LINES[name] ?? [`main.go:1] "Started" component="${name}"`];
  return lines.map((l) => `${/^[a-z_]+\.go:/.test(l) ? stamp : ''}${l}\n`).join('');
}
