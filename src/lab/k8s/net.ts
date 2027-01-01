// The network of the pretend cluster: Services, names, NetworkPolicies, Ingress,
// Gateway routes, and what the programs answer.

import type { Command, Ctx } from '../core/shell';
import type { Cluster } from './cluster';
import type { Crt } from './kubelet';
import { selects, type Obj } from './util';

export interface Origin { pod?: Obj; node?: string }
export interface Reply { status: number; body: string; type: string; server?: string }
export type Failed = { error: 'resolve' | 'refused' | 'timeout'; ip?: string };
export interface Forward { port: number; ns: string; kind: 'Pod' | 'Service'; name: string; target: number; off: () => void }

export const ready = (p: Obj) => !p.metadata.deletionTimestamp && p.status?.phase === 'Running' && p.status?.conditions?.find((c: any) => c.type === 'Ready')?.status === 'True';

export class Net {
  private turn = new Map<string, number>();
  private sticky = new Map<string, string>();
  forwards: Forward[] = [];
  /** the last requests, so that the picture can show them */
  constructor(private c: Cluster) {}
  get api() { return this.c.api; }

  private container(p: Obj, port: number, only?: string): Crt | undefined {
    const rt = this.c.kubelet.rt(p); if (!rt) return undefined;
    return rt.containers.find((x) => x.state === 'running' && (!only || x.spec.name === only) && this.ports(x).includes(port)) ?? (only ? rt.containers.find((x) => x.state === 'running' && this.ports(x).includes(port)) : undefined);
  }
  private ports(x: Crt): number[] {
    if (!x.image || x.proc?.sh) return [];
    const flag = (x.spec.args ?? []).join(' ').match(/--(?:http-)?port=(\d+)/)?.[1];
    if (x.image.proc === 'hello-app') return [Number(x.env.PORT ?? 8080)];
    if (flag) return [Number(flag)];
    if (x.image.proc === 'agnhost' && (x.spec.args ?? []).includes('liveness')) return [8080];
    if (x.image.proc === 'nginx') { const conf = x.fs?.read('/etc/nginx/conf.d/default.conf') ?? ''; const m = [...conf.matchAll(/listen\s+(\d+)/g)].map((v) => +v[1]); return m.length ? m : x.image.ports; }
    return x.image.ports;
  }
  listening(p: Obj, port: number) { return !!this.container(p, port); }

  /** What the program in a Pod answers on a port, or null when nothing listens there. */
  serve(p: Obj, port: number, path: string, only?: string, probe = false): Reply | null {
    const x = this.container(p, port, only);
    if (!x) return null;
    const proc = x.image!.proc; const host = p.spec.hostname ?? p.metadata.name;
    const text = (body: string, status = 200): Reply => ({ status, body, type: 'text/plain' });
    const clean = path.split('?')[0];
    if (!probe) { x.load += 1; }
    if (proc === 'nginx' || proc === 'httpd') {
      if (!probe) x.log += `10.244.0.1 - - [${new Date(this.c.clock.now()).toUTCString().slice(5, 25)} +0000] "GET ${path} HTTP/1.1" ${this.file(x, clean) === undefined ? 404 : 200} ${this.file(x, clean)?.length ?? 153} "-" "curl/8.14.1" "-"\n`;
      const conf = x.fs?.read('/etc/nginx/conf.d/default.conf') ?? '';
      for (const m of conf.matchAll(/location\s+(=\s*)?(\S+)\s*\{[^}]*?return\s+(\d+)(?:\s+(["'])(.*?)\4)?\s*;/g)) if (m[1] ? clean === m[2] : clean.startsWith(m[2])) return text((m[5] ?? '').replace(/\\n/g, '\n').replace(/\$hostname/g, host), +m[3]);
      const body = this.file(x, clean);
      return body === undefined ? { status: 404, type: 'text/html', body: `<html>\r\n<head><title>404 Not Found</title></head>\r\n<body>\r\n<center><h1>404 Not Found</h1></center>\r\n<hr><center>${proc === 'nginx' ? 'nginx/1.29.4' : 'Apache'}</center>\r\n</body>\r\n</html>\r\n`, server: proc } : { status: 200, type: 'text/html', body, server: proc === 'nginx' ? 'nginx/1.29.4' : 'Apache/2.4' };
    }
    if (proc === 'hello-app') return text(`Hello, world!\nVersion: ${x.spec.image.split(':')[1] ?? '1.0'}.0\nHostname: ${host}\n`);
    if (proc === 'node') return text(x.spec.image.includes('v2') ? `Hello Kubernetes bootcamp! | Running on: ${host} | v=2\n` : `Hello Kubernetes bootcamp! | Running on: ${host} | v=1\n`);
    if (proc === 'apache2') return text('OK!');
    if (proc === 'agnhost') {
      if ((x.spec.args ?? []).includes('liveness')) { const ok = this.c.clock.now() - x.startedAt! < 10_000; return clean === '/healthz' ? text(ok ? 'ok' : 'error: 500', ok ? 200 : 500) : text('ok'); }
      return text(clean === '/hostname' || (x.spec.args ?? []).includes('serve-hostname') ? host : clean === '/healthz' ? 'ok' : `NOW: ${new Date(this.c.clock.now()).toISOString()}`);
    }
    if (proc === 'server') {
      const version = x.spec.image.split(':')[1] ?? '1.0';
      if (clean === '/healthz') return x.fs?.isFile('/tmp/broken') ? text('broken\n', 500) : text('ok\n');
      if (clean === '/ready') return x.fs?.isFile('/tmp/notready') ? text('not ready\n', 503) : text('ready\n');
      return { status: 200, type: 'application/json', body: `${JSON.stringify({ service: 'shop-api', version, pod: host, message: x.env.GREETING ?? 'hello' })}\n` };
    }
    if (proc === 'nginx') return null;
    return { status: 0, body: '', type: 'tcp' };
  }
  private file(x: Crt, path: string): string | undefined {
    const root = x.image!.proc === 'httpd' ? '/usr/local/apache2/htdocs' : '/usr/share/nginx/html';
    const at = `${root}${path.endsWith('/') ? `${path}index.html` : path}`;
    return x.fs?.read(at) ?? (x.fs?.isDir(at) ? x.fs.read(`${at}/index.html`) : undefined);
  }

  /** Name to address, as the cluster's DNS would answer inside a namespace. */
  resolve(name: string, ns: string): { ips: string[]; fqdn: string; svc?: Obj; pod?: Obj; external?: string } | null {
    const parts = name.replace(/\.$/, '').split('.');
    const full = name.replace(/\.$/, '').replace(/\.cluster\.local$/, '').replace(/\.(svc|pod)$/, '');
    const bits = full.split('.');
    if (/\.pod(\.cluster\.local)?$/.test(name)) { const ip = bits[0].replace(/-/g, '.'); const pod = this.api.list('Pod', bits[1] ?? ns).find((p) => p.status?.podIP === ip); return { ips: [ip], fqdn: `${bits[0]}.${bits[1]}.pod.cluster.local`, pod }; }
    const services = (s: string, n: string) => this.api.get('Service', n, s);
    const tries: [string, string, string?][] = [];
    if (bits.length === 1) tries.push([bits[0], ns]);
    if (bits.length === 2) tries.push([bits[0], bits[1]], [bits[1], ns, bits[0]]);
    if (bits.length === 3) tries.push([bits[1], bits[2], bits[0]]);
    for (const [s, n, host] of tries) {
      const svc = services(s, n); if (!svc) continue;
      const fqdn = `${host ? `${host}.` : ''}${s}.${n}.svc.cluster.local`;
      if (host) { const pod = this.api.list('Pod', n).find((p) => (p.spec.hostname ?? p.metadata.name) === host && p.spec.subdomain === s && ready(p)); return pod ? { ips: [pod.status.podIP], fqdn, pod } : null; }
      if (svc.spec.type === 'ExternalName') return { ips: [], fqdn, svc, external: svc.spec.externalName };
      if (svc.spec.clusterIP === 'None') { const ips = this.endpoints(svc).map((p) => p.status.podIP); return ips.length ? { ips, fqdn, svc } : null; }
      return { ips: [svc.spec.clusterIP], fqdn, svc };
    }
    void parts;
    return null;
  }

  endpoints(svc: Obj): Obj[] {
    if (!svc.spec.selector) {
      const slices = this.api.list('EndpointSlice', svc.metadata.namespace).filter((s) => s.metadata.labels?.['kubernetes.io/service-name'] === svc.metadata.name);
      return slices.flatMap((s) => (s.endpoints ?? []).filter((e: any) => e.conditions?.ready !== false).flatMap((e: any) => e.addresses.map((a: string) => this.api.list('Pod').find((p) => p.status?.podIP === a)).filter(Boolean) as Obj[]));
    }
    return this.api.list('Pod', svc.metadata.namespace).filter((p) => selects({ matchLabels: svc.spec.selector }, p.metadata.labels) && (svc.spec.publishNotReadyAddresses ? !!p.status?.podIP : ready(p)));
  }
  private targetPort(sp: any, pod: Obj): number {
    const t = sp.targetPort ?? sp.port;
    if (typeof t === 'number' || /^\d+$/.test(t)) return +t;
    return pod.spec.containers.flatMap((c: any) => c.ports ?? []).find((p: any) => p.name === t)?.containerPort ?? sp.port;
  }

  /** Whether NetworkPolicies let a connection through. */
  allowed(from: Origin, to: Obj, port: number): boolean {
    const policies = (p: Obj, type: string) => this.api.list('NetworkPolicy', p.metadata.namespace).filter((n) => n.spec.policyTypes.includes(type) && (Object.keys(n.spec.podSelector).length === 0 || selects(n.spec.podSelector, p.metadata.labels)));
    const nsLabels = (n: string) => this.api.get('Namespace', undefined, n)?.metadata.labels ?? {};
    const any = (sel: any) => !sel || (!sel.matchLabels && !sel.matchExpressions);
    const peer = (rule: any, other: Obj | undefined, ns: string, ip: string) => {
      if (rule.ipBlock) return inside(ip, rule.ipBlock.cidr) && !(rule.ipBlock.except ?? []).some((e: string) => inside(ip, e));
      if (!other) return false;
      if (rule.namespaceSelector) { if (!(any(rule.namespaceSelector) || selects(rule.namespaceSelector, nsLabels(other.metadata.namespace!)))) return false; } else if (other.metadata.namespace !== ns) return false;
      return !rule.podSelector || any(rule.podSelector) || selects(rule.podSelector, other.metadata.labels);
    };
    const portOk = (ports: any[] | undefined, n: number, pod: Obj) => !ports?.length || ports.some((q) => q.port === undefined || (typeof q.port === 'number' ? q.port === n || (q.endPort && n >= q.port && n <= q.endPort) : pod.spec.containers.flatMap((c: any) => c.ports ?? []).some((cp: any) => cp.name === q.port && cp.containerPort === n)));
    const fromIP = from.pod?.status?.podIP ?? '172.18.0.1';
    const ingress = policies(to, 'Ingress');
    if (ingress.length && !ingress.some((n) => (n.spec.ingress ?? []).some((r: any) => (!r.from?.length || r.from.some((f: any) => peer(f, from.pod, to.metadata.namespace!, fromIP))) && portOk(r.ports, port, to)))) return false;
    if (from.pod) {
      const egress = policies(from.pod, 'Egress');
      if (egress.length && !egress.some((n) => (n.spec.egress ?? []).some((r: any) => (!r.to?.length || r.to.some((t: any) => peer(t, to, from.pod!.metadata.namespace!, to.status?.podIP))) && portOk(r.ports, port, to)))) return false;
    }
    return true;
  }
  /** DNS queries leave a Pod too, so an egress policy can block them. */
  dnsAllowed(from: Origin): boolean {
    if (!from.pod) return true;
    const dns = this.api.list('Pod', 'kube-system').find((p) => p.metadata.labels?.['k8s-app'] === 'kube-dns');
    return !dns || this.allowed(from, dns, 53);
  }

  private pick(svc: Obj, from: Origin, list: Obj[]): Obj {
    const key = `${svc.metadata.namespace}/${svc.metadata.name}`;
    if (svc.spec.sessionAffinity === 'ClientIP') { const who = `${key}|${from.pod?.metadata.uid ?? 'host'}`; const old = list.find((p) => p.metadata.uid === this.sticky.get(who)); if (old) return old; const p = list[this.next(key) % list.length]; this.sticky.set(who, p.metadata.uid!); return p; }
    const local = svc.spec.internalTrafficPolicy === 'Local' && from.pod ? list.filter((p) => p.spec.nodeName === from.pod!.spec.nodeName) : list;
    return local[this.next(key) % local.length];
  }
  private next(key: string) { const n = (this.turn.get(key) ?? 0) + 1; this.turn.set(key, n); return n * 7 + (n % 3); }

  private viaService(from: Origin, svc: Obj, port: number, path: string, external = false): Reply | Failed {
    const sp = svc.spec.ports?.find((p: any) => (external ? p.nodePort === port || p.port === port : p.port === port));
    if (!sp) return { error: 'timeout', ip: svc.spec.clusterIP };
    let list = this.endpoints(svc);
    if (svc.spec.internalTrafficPolicy === 'Local' && from.pod && !external) list = list.filter((p) => p.spec.nodeName === from.pod!.spec.nodeName);
    if (!list.length) return { error: 'refused', ip: svc.spec.clusterIP };
    const pod = this.pick(svc, from, list);
    return this.toPod(from, pod, this.targetPort(sp, pod), path, svc);
  }
  private toPod(from: Origin, pod: Obj, port: number, path: string, svc?: Obj): Reply | Failed {
    if (!this.allowed(from, pod, port)) return { error: 'timeout', ip: pod.status?.podIP };
    const r = this.serve(pod, port, path);
    if (r) { this.c.traffic(from.pod, pod, svc); this.c.changedSoon(); }
    return r ?? { error: 'refused', ip: pod.status?.podIP };
  }

  request(from: Origin, url: string, headers: Record<string, string> = {}): (Reply | Failed) & { host: string; port: number } {
    const m = url.match(/^(?:(\w+):\/\/)?([^/:?#]+)(?::(\d+))?([/?#].*)?$/);
    if (!m) return { error: 'resolve', host: url, port: 80 };
    const host = m[2]; const port = m[3] ? +m[3] : m[1] === 'https' ? 443 : m[1] === 'redis' ? 6379 : 80; const path = m[4] ?? '/';
    const done = (r: Reply | Failed) => ({ ...r, host, port });
    const isIP = /^\d+\.\d+\.\d+\.\d+$/.test(host);
    if (!from.pod && !from.node && (host === 'localhost' || host === '127.0.0.1')) {
      const f = this.forwards.find((x) => x.port === port);
      if (!f) return done({ error: 'refused', ip: '127.0.0.1' });
      const o = this.api.get(f.kind, f.ns, f.name);
      if (!o) return done({ error: 'refused', ip: '127.0.0.1' });
      const pod = f.kind === 'Pod' ? o : this.endpoints(o)[0];
      if (!pod) return done({ error: 'refused', ip: '127.0.0.1' });
      const r = this.serve(pod, f.target, path);
      if (r) this.c.traffic(undefined, pod);
      return done(r ?? { error: 'refused', ip: '127.0.0.1' });
    }
    if (from.pod && (host === 'localhost' || host === '127.0.0.1')) return done(this.serve(from.pod, port, path) ?? { error: 'refused', ip: '127.0.0.1' });
    const entry = this.gatewayAt(host, from, port, path, headers);
    if (entry) return done(entry);
    let ip = host;
    if (!isIP) {
      if (!from.pod) return done({ error: 'resolve' });
      if (!this.dnsAllowed(from)) return done({ error: 'resolve' });
      const found = this.resolve(host, from.pod.metadata.namespace!);
      if (!found) return done({ error: 'resolve' });
      if (found.external) return done({ error: 'timeout', ip: found.external });
      if (found.pod) return done(this.toPod(from, found.pod, port, path));
      if (found.svc && found.svc.spec.clusterIP === 'None') { const list = this.endpoints(found.svc); return done(this.toPod(from, list[this.next(host) % list.length], port, path, found.svc)); }
      ip = found.ips[0];
    }
    const services = this.api.list('Service');
    const cluster = services.find((s) => s.spec.clusterIP === ip);
    if (cluster) return done(from.pod || from.node ? this.viaService(from, cluster, port, path) : { error: 'timeout', ip });
    const lb = services.find((s) => s.status?.loadBalancer?.ingress?.[0]?.ip === ip || s.spec.externalIPs?.includes(ip));
    if (lb) return done(this.viaService(from, lb, port, path, true));
    if (this.c.nodeNames().some((n) => this.c.nodeIP(n) === ip)) {
      const np = services.find((s) => s.spec.ports?.some((p: any) => p.nodePort === port));
      if (!np) return done({ error: 'refused', ip });
      return done(this.viaService(from, np, port, path, true));
    }
    const pod = this.api.list('Pod').find((p) => p.status?.podIP === ip);
    if (pod) return done(from.pod || from.node ? this.toPod(from, pod, port, path) : { error: 'timeout', ip });
    return done({ error: 'timeout', ip });
  }

  /** Requests that arrive at an Ingress controller or a Gateway from outside. */
  private gatewayAt(host: string, from: Origin, port: number, path: string, headers: Record<string, string>): Reply | Failed | null {
    const name = (headers.host ?? host).split(':')[0];
    const notFound = (server: string): Reply => ({ status: 404, type: 'text/html', body: server === 'gateway' ? '' : '<html>\r\n<head><title>404 Not Found</title></head>\r\n<body>\r\n<center><h1>404 Not Found</h1></center>\r\n<hr><center>nginx</center>\r\n</body>\r\n</html>\r\n' });
    const prefix = (pattern: string, type: string) => (type === 'Exact' ? path.split('?')[0] === pattern : path === pattern || path.startsWith(pattern.endsWith('/') ? pattern : `${pattern}/`) || pattern === '/');
    const toBackend = (ns: string, svc: string, p: number): Reply | Failed => { const s = this.api.get('Service', ns, svc); if (!s) return { status: 503, type: 'text/html', body: '<html>\r\n<head><title>503 Service Temporarily Unavailable</title></head>\r\n</html>\r\n' }; const r = this.viaService({ node: 'kind-worker' }, s, p, path); return 'error' in r ? { status: 503, type: 'text/html', body: '<html>\r\n<head><title>503 Service Temporarily Unavailable</title></head>\r\n</html>\r\n' } : r; };
    const ingresses = this.api.list('Ingress').filter((i) => i.status?.loadBalancer?.ingress?.[0]?.ip === host);
    if (ingresses.length || host === this.c.ingressIP) {
      if (host !== this.c.ingressIP) return null;
      if (port !== 80 && port !== 443) return { error: 'refused', ip: host };
      let best: { len: number; run: () => Reply | Failed } | null = null;
      for (const ing of ingresses) for (const rule of ing.spec.rules ?? []) {
        if (rule.host && !(rule.host === name || (rule.host.startsWith('*.') && name.split('.').slice(1).join('.') === rule.host.slice(2)))) continue;
        for (const p of rule.http?.paths ?? []) if (prefix(p.path ?? '/', p.pathType ?? 'Prefix') && (!best || (p.path ?? '/').length > best.len)) best = { len: (p.path ?? '/').length, run: () => toBackend(ing.metadata.namespace!, p.backend.service.name, p.backend.service.port.number ?? this.namedPort(ing.metadata.namespace!, p.backend.service)) };
      }
      if (best) return best.run();
      const def = ingresses.find((i) => i.spec.defaultBackend);
      return def ? toBackend(def.metadata.namespace!, def.spec.defaultBackend.service.name, def.spec.defaultBackend.service.port.number) : notFound('nginx');
    }
    const gateway = this.api.list('Gateway').find((g) => g.status?.addresses?.[0]?.value === host);
    if (gateway) {
      const listener = gateway.spec.listeners.find((l: any) => l.port === port);
      if (!listener) return { error: 'refused', ip: host };
      const routes = this.api.list('HTTPRoute').filter((r) => r.spec.parentRefs?.some((p: any) => p.name === gateway.metadata.name && (p.namespace ?? r.metadata.namespace) === gateway.metadata.namespace) && (!r.spec.hostnames?.length || r.spec.hostnames.includes(name)));
      for (const route of routes) for (const rule of route.spec.rules ?? []) {
        const matches = rule.matches ?? [{}];
        const ok = matches.some((mm: any) => prefix(mm.path?.value ?? '/', mm.path?.type === 'Exact' ? 'Exact' : 'Prefix') && (mm.headers ?? []).every((h: any) => headers[h.name.toLowerCase()] === h.value));
        if (!ok) continue;
        const refs = (rule.backendRefs ?? []).map((b: any) => ({ ...b, weight: b.weight ?? 1 })).filter((b: any) => b.weight > 0);
        const total = refs.reduce((a: number, b: any) => a + b.weight, 0);
        if (!total) return { status: 500, body: '', type: 'text/plain' };
        let n = (this.next(`gw|${route.metadata.name}`) * 37) % total;
        const ref = refs.find((b: any) => (n -= b.weight) < 0) ?? refs[0];
        return toBackend(ref.namespace ?? route.metadata.namespace!, ref.name, ref.port);
      }
      return notFound('gateway');
    }
    void from;
    return null;
  }
  private namedPort(ns: string, b: any) { return this.api.get('Service', ns, b.name)?.spec.ports.find((p: any) => p.name === b.port.name)?.port ?? 80; }
}

function inside(ip: string, cidr: string): boolean {
  const n = (x: string) => x.split('.').reduce((a, b) => (a << 8) + +b, 0) >>> 0;
  const [base, bits] = cidr.split('/'); const mask = +bits ? (~0 << (32 - +bits)) >>> 0 : 0;
  return ((n(ip) & mask) >>> 0) === ((n(base) & mask) >>> 0);
}

/** curl, wget, nslookup and nc, run on the host or inside a Pod. */
export function httpCommands(c: Cluster, from: Origin): Record<'curl' | 'wget' | 'nslookup' | 'nc', Command> {
  const net = c.net;
  const wait = async (cx: Ctx, ms: number) => { await cx.sleep(Math.min(ms, 5000)); };
  return {
    curl: async (a, cx) => {
      let head = false, include = false, write = '', out = '', max = 0, fail = false; const headers: Record<string, string> = {}; const urls: string[] = [];
      for (let i = 0; i < a.length; i++) {
        const v = a[i];
        if (v === '-I' || v === '--head') head = true;
        else if (v === '-i' || v === '--include') include = true;
        else if (v === '-s' || v === '--silent') continue;
        else if (v === '-w') write = a[++i] ?? '';
        else if (v === '-o') out = a[++i] ?? '';
        else if (v === '-H') { const [k, ...r] = (a[++i] ?? '').split(':'); headers[k.trim().toLowerCase()] = r.join(':').trim(); }
        else if (v === '--max-time' || v === '-m' || v === '--connect-timeout') max = +a[++i];
        else if (v === '--resolve') { const [h, , ip] = (a[++i] ?? '').split(':'); headers['x-resolve'] = `${h}=${ip}`; }
        else if (/^-[a-zA-Z]+$/.test(v)) { if (v.includes('I')) head = true; if (v.includes('i')) include = true; if (v.includes('f')) fail = true; }
        else if (v.startsWith('-')) continue;
        else urls.push(v);
      }
      if (!urls.length) { cx.err("curl: try 'curl --help' or 'curl --manual' for more information\n"); return 2; }
      let code = 0;
      for (let url of urls) {
        const fixed = headers['x-resolve']?.split('=');
        if (fixed) { headers.host = fixed[0]; url = url.replace(fixed[0], fixed[1]); }
        const r = net.request(from, url, headers);
        if ('error' in r) {
          if (write) cx.out(write.replace(/%\{http_code\}/g, '000').replace(/\\n/g, '\n'));
          if (r.error === 'resolve') { cx.err(`curl: (6) Could not resolve host: ${r.host}\n`); code = 6; }
          else if (r.error === 'refused') { cx.err(`curl: (7) Failed to connect to ${r.host} port ${r.port} after 1 ms: Couldn't connect to server\n`); code = 7; }
          else { const ms = (max || 5) * 1000; await wait(cx, ms); cx.err(`curl: (28) Connection timed out after ${ms + 1} milliseconds\n`); code = 28; }
          continue;
        }
        if (r.type === 'tcp') { cx.err('curl: (52) Empty reply from server\n'); code = 52; continue; }
        const status = `HTTP/1.1 ${r.status} ${r.status === 200 ? 'OK' : r.status === 404 ? 'Not Found' : r.status === 503 ? 'Service Temporarily Unavailable' : r.status === 500 ? 'Internal Server Error' : 'Error'}\n${r.server ? `Server: ${r.server}\n` : ''}Content-Type: ${r.type}\nContent-Length: ${r.body.length}\n\n`;
        if (fail && r.status >= 400) { cx.err(`curl: (22) The requested URL returned error: ${r.status}\n`); code = 22; continue; }
        const body = head ? status : include ? status + r.body : r.body;
        if (out && out !== '/dev/null') cx.fs.write(cx.sh.path(out), body); else if (!out) cx.out(body);
        if (write) cx.out(write.replace(/%\{http_code\}/g, String(r.status)).replace(/\\n/g, '\n'));
      }
      return code;
    },
    wget: async (a, cx) => {
      let quiet = false, out = '', timeout = 0, spider = false; let url = ''; const headers: Record<string, string> = {};
      for (let i = 0; i < a.length; i++) {
        const v = a[i];
        if (v === '-O') out = a[++i];
        else if (/^-[qSO-]+$/.test(v) && v.includes('O')) { if (v.includes('q')) quiet = true; out = v.split('O')[1] || a[++i]; }
        else if (v === '-q') quiet = true;
        else if (v === '-T' || v === '--timeout') timeout = +a[++i];
        else if (v.startsWith('--timeout=')) timeout = +v.split('=')[1];
        else if (v === '--spider') spider = true;
        else if (v === '--header') { const [k, ...r] = (a[++i] ?? '').split(':'); headers[k.toLowerCase()] = r.join(':').trim(); }
        else if (!v.startsWith('-')) url = v;
      }
      if (!url) { cx.err('BusyBox wget: missing URL\n'); return 1; }
      const r = net.request(from, url, headers);
      const where = `${r.host} (${'ip' in r && r.ip ? r.ip : r.host}:${r.port})`;
      if ('error' in r) {
        if (r.error === 'resolve') cx.err(`wget: bad address '${r.host}${r.port === 80 ? '' : `:${r.port}`}'\n`);
        else if (r.error === 'refused') cx.err(`${quiet ? '' : `Connecting to ${where}\n`}wget: can't connect to remote host (${r.ip}): Connection refused\n`);
        else { await wait(cx, (timeout || 5) * 1000); cx.err(`${quiet ? '' : `Connecting to ${where}\n`}wget: download timed out\n`); }
        return 1;
      }
      if (r.status >= 400) { cx.err(`wget: server returned error: HTTP/1.1 ${r.status} ${r.status === 404 ? 'Not Found' : 'Error'}\n`); return 1; }
      if (spider) { if (!quiet) cx.err('remote file exists\n'); return 0; }
      if (!quiet) cx.err(`Connecting to ${where}\n`);
      if (out === '-') cx.out(r.body); else { const f = out || url.replace(/\/$/, '').split('/').pop()!.replace(/^http:$/, '') || 'index.html'; cx.fs.write(cx.sh.path(url.replace(/^\w+:\/\//, '').includes('/') ? f : 'index.html'), r.body); if (!quiet) cx.err(`saving to 'index.html'\nindex.html           100% |********************************|   ${r.body.length}  0:00:00 ETA\n'index.html' saved\n`); }
      return 0;
    },
    nslookup: async (a, cx) => {
      const name = a.find((v) => !v.startsWith('-'));
      if (!name) { cx.err('Usage: nslookup HOST\n'); return 1; }
      if (!from.pod) { cx.err('nslookup: the names inside the cluster only work inside Pods. Run it in one with kubectl exec.\n'); return 1; }
      if (!net.dnsAllowed(from)) { await wait(cx, 5000); cx.out(';; connection timed out; no servers could be reached\n\n'); return 1; }
      const found = net.resolve(name, from.pod.metadata.namespace!);
      const head = 'Server:\t\t10.96.0.10\nAddress:\t10.96.0.10:53\n\n';
      if (!found) { cx.out(`${head}** server can't find ${name}: NXDOMAIN\n\n`); return 1; }
      if (found.external) { cx.out(`${head}${found.fqdn}\tcanonical name = ${found.external}\n\n`); return 0; }
      cx.out(`${head}${found.ips.map((ip) => `Name:\t${found.fqdn}\nAddress: ${ip}\n`).join('')}\n`);
      return 0;
    },
    nc: async (a, cx) => {
      const rest = a.filter((v) => !v.startsWith('-'));
      const [host, port] = rest;
      if (!host || !port) { cx.err('Usage: nc -zv HOST PORT\n'); return 1; }
      const r = net.request(from, `${host}:${port}`);
      if ('error' in r) { if (r.error === 'timeout') await wait(cx, 3000); cx.err(r.error === 'resolve' ? `nc: bad address '${host}'\n` : r.error === 'refused' ? `nc: ${host} (${r.ip}:${port}): Connection refused\n` : `nc: ${host} (${r.ip}:${port}): Operation timed out\n`); return 1; }
      if (a.some((v) => v.includes('v'))) cx.err(`${host} (${port}) open\n`);
      return 0;
    },
  };
}
