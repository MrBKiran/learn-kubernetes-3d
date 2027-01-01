// The objects that `kubectl create`, `run` and `expose` build from flags.

import { all, get, has } from './args';
import { resource, Stop, type Run } from './base';
import { join } from '../core/files';
import { b64, copy, type Obj } from './util';

const obj = (apiVersion: string, kind: string, name: string, rest: Record<string, unknown>, labels?: Record<string, string>): Obj => ({ apiVersion, kind, metadata: { ...(labels ? { labels } : {}), name }, ...rest });
const pairs = (list: string[], flag: string) => Object.fromEntries(list.flatMap((x) => x.split(',')).map((x) => { const i = x.indexOf('='); if (i < 0) throw new Stop(`error: invalid ${flag} ${x}, expected key=value`); return [x.slice(0, i), x.slice(i + 1)]; }));
export const labelsOf = (r: Run) => (all(r.a, 'l', 'labels').length ? pairs(all(r.a, 'l', 'labels'), 'label') : undefined);
const baseName = (image: string) => image.split('/').pop()!.split(/[:@]/)[0];
const quantities = (text: string | undefined) => (text ? pairs([text], 'quantity') : undefined);

const need = (name: string | undefined, usage: string) => { if (!name) throw new Stop(`error: exactly one NAME is required, got 0\nSee 'kubectl create ${usage} -h' for help and examples`); return name; };
const required = (r: Run, flag: string) => { const v = get(r.a, flag); if (v === undefined) throw new Stop(`error: required flag(s) "${flag}" not set`); return v; };

/** --from-literal, --from-file and --from-env-file */
function sources(r: Run): Record<string, string> {
  const data: Record<string, string> = {};
  const put = (k: string, v: string) => { if (k in data) throw new Stop(`error: cannot add key ${k}, another key by that name already exists`); if (!/^[-._a-zA-Z0-9]+$/.test(k)) throw new Stop(`error: "${k}" is not a valid key name for a ConfigMap or Secret`); data[k] = v; };
  for (const lit of all(r.a, 'from-literal')) { const i = lit.indexOf('='); if (i <= 0) throw new Stop(`error: invalid literal source ${lit}, expected key=value`); put(lit.slice(0, i), lit.slice(i + 1)); }
  for (const f of all(r.a, 'from-file')) {
    const [key, path] = f.includes('=') ? [f.slice(0, f.indexOf('=')), f.slice(f.indexOf('=') + 1)] : ['', f];
    const at = r.cx.sh.path(path);
    if (r.cx.fs.isFile(at)) put(key || path.split('/').pop()!, r.cx.fs.read(at)!);
    else if (r.cx.fs.isDir(at)) { for (const n of r.cx.fs.list(at)) if (!n.endsWith('/')) put(n, r.cx.fs.read(join(at, n))!); }
    else throw new Stop(`error: error reading ${path}: no such file or directory`);
  }
  for (const f of all(r.a, 'from-env-file', 'env-file')) {
    const text = r.cx.fs.read(r.cx.sh.path(f));
    if (text === undefined) throw new Stop(`error: error reading ${f}: no such file or directory`);
    for (const line of text.split('\n')) { const l = line.trim(); if (!l || l.startsWith('#')) continue; const i = l.indexOf('='); put(i < 0 ? l : l.slice(0, i), i < 0 ? '' : l.slice(i + 1)); }
  }
  return data;
}

function container(r: Run, image: string, name: string) {
  const ports = all(r.a, 'port').map((p) => ({ containerPort: Number(p) }));
  const command = r.a.rest ?? [];
  return { ...(command.length ? { command } : {}), image, name, ...(ports.length ? { ports } : {}), resources: {} };
}

export function podFromRun(r: Run, name: string): Obj {
  const image = required(r, 'image');
  const restart = get(r.a, 'restart') ?? 'Always';
  if (!['Always', 'OnFailure', 'Never'].includes(restart)) throw new Stop(`error: invalid restart policy: ${restart}`);
  const env = all(r.a, 'env').map((e) => { const i = e.indexOf('='); if (i < 0) throw new Stop(`error: invalid env: ${e}`); return { name: e.slice(0, i), value: e.slice(i + 1) }; });
  const rest = r.a.rest ?? [];
  const ports = all(r.a, 'port').map((p) => ({ containerPort: Number(p) }));
  const c: any = { ...(rest.length ? (has(r.a, 'command') ? { command: rest } : { args: rest }) : {}), ...(env.length ? { env } : {}), image, name, ...(ports.length ? { ports } : {}), resources: {} };
  if (has(r.a, 'i', 'stdin')) { c.stdin = true; c.stdinOnce = true; }
  if (has(r.a, 't', 'tty')) c.tty = true;
  return obj('v1', 'Pod', name, { spec: { containers: [c], dnsPolicy: 'ClusterFirst', restartPolicy: restart }, status: {} }, labelsOf(r) ?? { run: name });
}

function servicePorts(r: Run, type: string) {
  const tcp = all(r.a, 'tcp').flatMap((x) => x.split(','));
  if (!tcp.length) throw new Stop('error: at least one tcp port specifier must be provided');
  const nodePort = get(r.a, 'node-port');
  return tcp.map((t) => { const [port, target] = t.split(':'); return { name: `${port}-${target ?? port}`, ...(nodePort && type === 'NodePort' ? { nodePort: Number(nodePort) } : {}), port: Number(port), protocol: 'TCP', targetPort: /^\d+$/.test(target ?? port) ? Number(target ?? port) : target }; });
}

export function generate(r: Run, words: string[]): Obj {
  const [kind, n1, n2] = words;
  switch (kind) {
    case 'deployment': case 'deploy': {
      const name = need(n1, 'deployment');
      const images = all(r.a, 'image');
      if (!images.length) throw new Stop('error: required flag(s) "image" not set');
      if (all(r.a, 'port').length && images.length > 1) throw new Stop('error: cannot specify multiple --image options and --port');
      const replicas = Number(get(r.a, 'replicas') ?? 1);
      return obj('apps/v1', 'Deployment', name, { spec: { replicas, selector: { matchLabels: { app: name } }, strategy: {}, template: { metadata: { labels: { app: name } }, spec: { containers: images.map((i) => container(r, i, baseName(i))) } } }, status: {} }, { app: name });
    }
    case 'namespace': case 'ns': {
      if (words.length !== 2) throw new Stop(`error: exactly one NAME is required, got ${words.length - 1}\nSee 'kubectl create namespace -h' for help and examples`);
      return obj('v1', 'Namespace', n1, { spec: {}, status: {} });
    }
    case 'configmap': case 'cm': {
      const name = need(n1, 'configmap');
      const data = sources(r);
      return obj('v1', 'ConfigMap', name, Object.keys(data).length ? { data } : {});
    }
    case 'secret': {
      if (n1 === 'generic') {
        const name = need(n2, 'secret generic');
        const data = Object.fromEntries(Object.entries(sources(r)).map(([k, v]) => [k, b64(v)]));
        return obj('v1', 'Secret', name, { data, ...(get(r.a, 'type') ? { type: get(r.a, 'type') } : {}) });
      }
      if (n1 === 'tls') {
        const name = need(n2, 'secret tls');
        const read = (flag: string) => { const p = required(r, flag); const t = r.cx.fs.read(r.cx.sh.path(p)); if (t === undefined) throw new Stop(`error: open ${p}: no such file or directory`); return b64(t); };
        return obj('v1', 'Secret', name, { data: { 'tls.crt': read('cert'), 'tls.key': read('key') }, type: 'kubernetes.io/tls' });
      }
      if (n1 === 'docker-registry') {
        const name = need(n2, 'secret docker-registry');
        const server = get(r.a, 'docker-server') ?? 'https://index.docker.io/v1/';
        const username = required(r, 'docker-username'); const password = required(r, 'docker-password');
        const email = get(r.a, 'docker-email');
        const config = JSON.stringify({ auths: { [server]: { username, password, ...(email ? { email } : {}), auth: b64(`${username}:${password}`) } } });
        return obj('v1', 'Secret', name, { data: { '.dockerconfigjson': b64(config) }, type: 'kubernetes.io/dockerconfigjson' });
      }
      throw new Stop('error: unknown command. Use create secret generic, create secret tls or create secret docker-registry.');
    }
    case 'service': case 'svc': {
      const types: Record<string, string> = { clusterip: 'ClusterIP', nodeport: 'NodePort', loadbalancer: 'LoadBalancer', externalname: 'ExternalName' };
      const type = types[n1];
      if (!type) throw new Stop('error: unknown command. Use create service clusterip, nodeport, loadbalancer or externalname.');
      const name = need(n2, `service ${n1}`);
      if (type === 'ExternalName') return obj('v1', 'Service', name, { spec: { externalName: required(r, 'external-name'), selector: { app: name }, type }, status: { loadBalancer: {} } }, { app: name });
      const clusterIP = get(r.a, 'clusterip');
      return obj('v1', 'Service', name, { spec: { ...(clusterIP ? { clusterIP } : {}), ports: servicePorts(r, type), selector: { app: name }, type }, status: { loadBalancer: {} } }, { app: name });
    }
    case 'job': {
      const name = need(n1, 'job');
      const from = get(r.a, 'from');
      if (from) {
        const [k, cj] = from.split('/');
        if (!/^(cronjobs?|cj)$/.test(k) || !cj) throw new Stop('error: from must be an existing cronjob');
        const source = r.c.api.must('CronJob', r.ns, cj);
        const made = obj('batch/v1', 'Job', name, { spec: copy(source.spec.jobTemplate.spec) });
        made.metadata.annotations = { 'cronjob.kubernetes.io/instantiate': 'manual' };
        made.metadata.ownerReferences = [r.c.api.ref(source)];
        return made;
      }
      const image = required(r, 'image');
      const command = r.a.rest ?? [];
      return obj('batch/v1', 'Job', name, { spec: { template: { metadata: {}, spec: { containers: [{ ...(command.length ? { command } : {}), image, name, resources: {} }], restartPolicy: 'Never' } } }, status: {} });
    }
    case 'cronjob': case 'cj': {
      const name = need(n1, 'cronjob');
      const image = required(r, 'image'); const schedule = required(r, 'schedule');
      const command = r.a.rest ?? [];
      return obj('batch/v1', 'CronJob', name, { spec: { jobTemplate: { metadata: { name }, spec: { template: { metadata: {}, spec: { containers: [{ ...(command.length ? { command } : {}), image, name, resources: {} }], restartPolicy: get(r.a, 'restart') ?? 'OnFailure' } } } }, schedule }, status: {} });
    }
    case 'serviceaccount': case 'sa': return obj('v1', 'ServiceAccount', need(n1, 'serviceaccount'), {});
    case 'role': case 'clusterrole': {
      const name = need(n1, kind);
      const verbs = all(r.a, 'verb').flatMap((v) => v.split(','));
      if (!verbs.length) throw new Stop('error: at least one verb must be specified');
      const wanted = all(r.a, 'resource').flatMap((v) => v.split(','));
      if (!wanted.length) throw new Stop('error: at least one resource must be specified');
      const named = all(r.a, 'resource-name');
      const rules: any[] = [];
      for (const w of wanted) {
        const [head, sub] = w.split('/');
        const [word, ...group] = head.split('.');
        const res = resource(r, group.length ? `${word}.${group.join('.')}` : word);
        const full = sub ? `${res.plural}/${sub}` : res.plural;
        const same = rules.find((x) => x.apiGroups[0] === res.group);
        if (same) same.resources.push(full); else rules.push({ apiGroups: [res.group], resources: [full], ...(named.length ? { resourceNames: named } : {}), verbs });
      }
      return obj('rbac.authorization.k8s.io/v1', kind === 'role' ? 'Role' : 'ClusterRole', name, { rules });
    }
    case 'rolebinding': case 'clusterrolebinding': {
      const name = need(n1, kind);
      const role = get(r.a, 'role'); const cluster = get(r.a, 'clusterrole');
      if (!role === !cluster) throw new Stop('error: exactly one of clusterrole or role must be specified');
      if (kind === 'clusterrolebinding' && role) throw new Stop('error: unknown flag: --role');
      const subjects = [
        ...all(r.a, 'user').map((n) => ({ apiGroup: 'rbac.authorization.k8s.io', kind: 'User', name: n })),
        ...all(r.a, 'group').map((n) => ({ apiGroup: 'rbac.authorization.k8s.io', kind: 'Group', name: n })),
        ...all(r.a, 'serviceaccount').map((s) => { const [namespace, n] = s.split(':'); if (!n) throw new Stop('error: serviceaccount must be <namespace>:<name>'); return { kind: 'ServiceAccount', name: n, namespace }; }),
      ];
      return obj('rbac.authorization.k8s.io/v1', kind === 'rolebinding' ? 'RoleBinding' : 'ClusterRoleBinding', name, { roleRef: { apiGroup: 'rbac.authorization.k8s.io', kind: role ? 'Role' : 'ClusterRole', name: role ?? cluster }, ...(subjects.length ? { subjects } : {}) });
    }
    case 'quota': case 'resourcequota': {
      const name = need(n1, 'quota');
      return obj('v1', 'ResourceQuota', name, { spec: { hard: quantities(required(r, 'hard')) }, status: {} });
    }
    case 'priorityclass': case 'pc': {
      const name = need(n1, 'priorityclass');
      return obj('scheduling.k8s.io/v1', 'PriorityClass', name, { value: Number(get(r.a, 'value') ?? 0), ...(get(r.a, 'description') ? { description: get(r.a, 'description') } : {}), ...(has(r.a, 'global-default') ? { globalDefault: true } : {}), preemptionPolicy: get(r.a, 'preemption-policy') ?? 'PreemptLowerPriority' });
    }
    case 'poddisruptionbudget': case 'pdb': {
      const name = need(n1, 'poddisruptionbudget');
      const selector = required(r, 'selector');
      const min = get(r.a, 'min-available'); const max = get(r.a, 'max-unavailable');
      if ((min === undefined) === (max === undefined)) throw new Stop('error: one of min-available or max-unavailable must be specified');
      const num = (v: string) => (/^\d+$/.test(v) ? Number(v) : v);
      return obj('policy/v1', 'PodDisruptionBudget', name, { spec: { ...(min !== undefined ? { minAvailable: num(min) } : { maxUnavailable: num(max!) }), selector: { matchLabels: pairs([selector], 'selector') } }, status: {} });
    }
    case 'ingress': case 'ing': {
      const name = need(n1, 'ingress');
      const rules: any[] = []; const tls: any[] = [];
      for (const rule of all(r.a, 'rule')) {
        const [left, ...flags] = rule.split(',');
        const m = left.match(/^([^/]*)(\/[^=]*)=([^:]+):(\w[\w-]*)$/);
        if (!m) throw new Stop(`error: rule ${rule} is invalid and should be in format host/path=svcname:svcport[,tls[=secret]]`);
        const [, host, path0, svc, port] = m;
        const prefix = path0.endsWith('*'); const path = prefix ? path0.slice(0, -1) || '/' : path0;
        const entry = { backend: { service: { name: svc, port: /^\d+$/.test(port) ? { number: Number(port) } : { name: port } } }, path, pathType: prefix ? 'Prefix' : 'Exact' };
        const old = rules.find((x) => (x.host ?? '') === host);
        if (old) old.http.paths.push(entry); else rules.push({ ...(host ? { host } : {}), http: { paths: [entry] } });
        const t = flags.find((f) => f.startsWith('tls'));
        if (t) tls.push({ ...(host ? { hosts: [host] } : {}), ...(t.includes('=') ? { secretName: t.split('=')[1] } : {}) });
      }
      const backend = get(r.a, 'default-backend');
      if (!rules.length && !backend) throw new Stop('error: either a default backend or rules are required');
      const cls = get(r.a, 'class');
      return obj('networking.k8s.io/v1', 'Ingress', name, { spec: { ...(backend ? { defaultBackend: { service: { name: backend.split(':')[0], port: { number: Number(backend.split(':')[1]) } } } } : {}), ...(cls ? { ingressClassName: cls } : {}), ...(rules.length ? { rules } : {}), ...(tls.length ? { tls } : {}) }, status: { loadBalancer: {} } });
    }
    default: throw new Stop(`error: unknown command "${kind}" for "kubectl create"\nThis lab creates: clusterrole, clusterrolebinding, configmap, cronjob, deployment, ingress, job, namespace, poddisruptionbudget, priorityclass, quota, role, rolebinding, secret, service, serviceaccount and token.`);
  }
}
