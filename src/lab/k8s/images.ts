// The container images that this pretend cluster can pull, and what their programs do.

export interface Image {
  /** what runs when the Pod names no command; 'shell' images just exit */
  kind: 'http' | 'database' | 'server' | 'shell' | 'agent';
  tags: string[];
  ports: number[];
  /** process name shown by ps */
  proc: string;
  user?: number;
  files?: Record<string, string>;
  /** commands beside the shell's own: curl, wget, nslookup */
  tools: string[];
  /** megabytes in use when idle */
  mem: number;
}

const page = (title: string, body: string) => `<!DOCTYPE html>\n<html>\n<head>\n<title>${title}</title>\n</head>\n<body>\n<h1>${title}</h1>\n${body}\n</body>\n</html>\n`;
const NGINX = page('Welcome to nginx!', '<p>If you see this page, nginx is successfully installed and working.</p>');

const img = (kind: Image['kind'], tags: string, ports: number[], proc: string, mem: number, more: Partial<Image> = {}): Image => ({ kind, tags: tags.split(' '), ports, proc, mem, tools: [], ...more });

export const IMAGES: Record<string, Image> = {
  nginx: img('http', 'latest 1.31 1.30 1.29 1.28 1.27 alpine 1.30-alpine 1.29-alpine mainline stable', [80], 'nginx', 12, { files: { '/usr/share/nginx/html/index.html': NGINX, '/etc/nginx/nginx.conf': 'events {}\nhttp { include /etc/nginx/conf.d/*.conf; }\n', '/etc/nginx/conf.d/default.conf': 'server {\n  listen 80;\n  location / { root /usr/share/nginx/html; }\n}\n' }, tools: ['curl'] }),
  'nginxinc/nginx-unprivileged': img('http', 'latest 1.29 alpine', [8080], 'nginx', 12, { user: 101, files: { '/usr/share/nginx/html/index.html': NGINX }, tools: ['curl'] }),
  httpd: img('http', 'latest 2.4 alpine', [80], 'httpd', 18, { files: { '/usr/local/apache2/htdocs/index.html': '<html><body><h1>It works!</h1></body></html>\n' } }),
  'gcr.io/google-samples/hello-app': img('http', '1.0 2.0', [8080], 'hello-app', 6, { user: 65532 }),
  'gcr.io/google-samples/kubernetes-bootcamp': img('http', 'v1', [8080], 'node', 30, { tools: ['curl'] }),
  'docker.io/jocatalin/kubernetes-bootcamp': img('http', 'v2', [8080], 'node', 30, { tools: ['curl'] }),
  'registry.k8s.io/hpa-example': img('http', 'latest', [80], 'apache2', 24, { tools: ['curl'] }),
  'registry.k8s.io/echoserver': img('http', '1.10', [8080], 'nginx', 14),
  redis: img('database', 'latest 8 8-alpine 7 alpine', [6379], 'redis-server', 9, { tools: [] }),
  postgres: img('database', 'latest 18 17 18-alpine alpine', [5432], 'postgres', 44),
  mysql: img('database', 'latest 9 8 8.4', [3306], 'mysqld', 380),
  busybox: img('shell', 'latest 1.37 1.36 stable 1.28', [], 'sh', 1, { tools: ['wget', 'nslookup', 'nc'] }),
  alpine: img('shell', 'latest 3.23 3.22 3', [], 'sh', 1, { tools: ['wget', 'nslookup', 'nc'] }),
  ubuntu: img('shell', 'latest 24.04 26.04', [], 'bash', 2),
  debian: img('shell', 'latest 13 trixie-slim bookworm-slim', [], 'bash', 2),
  'curlimages/curl': img('shell', 'latest 8.17.0', [], 'sh', 2, { user: 100, tools: ['curl', 'nslookup', 'wget'] }),
  'registry.k8s.io/e2e-test-images/jessie-dnsutils': img('shell', '1.7 1.3', [], 'sh', 6, { tools: ['nslookup', 'curl', 'wget'] }),
  'registry.k8s.io/e2e-test-images/agnhost': img('server', '2.53 2.40 2.39', [8080, 9376], 'agnhost', 14, { tools: ['curl', 'nslookup', 'wget', 'nc'] }),
  'registry.k8s.io/pause': img('server', '3.10 3.9', [], 'pause', 1),
  'registry.k8s.io/etcd': img('server', '3.6.6-0', [2379], 'etcd', 60),
  'registry.k8s.io/kube-apiserver': img('server', 'v1.38.0', [6443], 'kube-apiserver', 30),
  'registry.k8s.io/kube-controller-manager': img('server', 'v1.38.0', [10257], 'kube-controller-manager', 26),
  'registry.k8s.io/kube-scheduler': img('server', 'v1.38.0', [10259], 'kube-scheduler', 22),
  'registry.k8s.io/coredns/coredns': img('server', 'v1.13.1', [53], 'coredns', 14),
  'registry.k8s.io/kube-proxy': img('server', 'v1.38.0', [], 'kube-proxy', 18),
  'docker.io/kindest/kindnetd': img('server', 'v20250512', [], 'kindnetd', 12),
  'registry.k8s.io/metrics-server/metrics-server': img('server', 'v0.8.0', [], 'pause', 24),
  'fluent/fluent-bit': img('agent', 'latest 4.2 4.1', [2020], 'fluent-bit', 22),
  fluentd: img('agent', 'latest v1.19', [24224], 'fluentd', 60),
  'quay.io/prometheus/node-exporter': img('agent', 'latest v1.10.2', [9100], 'node_exporter', 14, { user: 65534 }),
  perl: img('shell', 'latest 5.34.0 5.40', [], 'perl', 20),
  python: img('shell', 'latest 3.14 3.13 3.14-alpine', [], 'python3', 20),
  'bitnami/kubectl': img('shell', 'latest', [], 'sh', 20),
  'polinux/stress': img('shell', 'latest', [], 'sh', 2),
  'ghcr.io/example/shop-api': img('http', '1.0 1.1 2.0', [8080], 'server', 34, { tools: ['curl', 'wget'], user: 1000 }),
};

/** "nginx:1.29" to repository and tag, with the usual Docker Hub prefixes removed. */
export function parseImage(ref: string): { repo: string; tag: string } {
  const noDigest = ref.split('@')[0];
  const slash = noDigest.lastIndexOf('/'); const colon = noDigest.lastIndexOf(':');
  let repo = colon > slash ? noDigest.slice(0, colon) : noDigest;
  const tag = colon > slash ? noDigest.slice(colon + 1) : 'latest';
  repo = repo.replace(/^docker\.io\/library\//, '').replace(/^library\//, '');
  if (repo === 'jocatalin/kubernetes-bootcamp') repo = 'docker.io/jocatalin/kubernetes-bootcamp';
  return { repo, tag };
}
export function findImage(ref: string): Image | null {
  const { repo, tag } = parseImage(ref);
  const i = IMAGES[repo];
  return i && (i.tags.includes(tag) || ref.includes('@sha256:')) ? i : null;
}
export function fullRef(ref: string): string {
  const { repo, tag } = parseImage(ref);
  const head = repo.split('/')[0];
  const host = head.includes('.') && repo.includes('/') ? '' : repo.includes('/') ? 'docker.io/' : 'docker.io/library/';
  return `${host}${repo}:${tag}`;
}
