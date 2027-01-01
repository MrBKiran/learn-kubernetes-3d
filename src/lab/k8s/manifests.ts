// Reading manifests from files, and putting kustomizations together.

import { parseAllDocuments } from 'yaml';
import { base, join, parent, type Files } from '../core/files';
import type { Obj } from './util';
import { b64, copy, hashOf } from './util';

export class ManifestError extends Error {}

export function parseManifests(text: string, name: string): Obj[] {
  const out: Obj[] = [];
  for (const doc of parseAllDocuments(text, { version: '1.1', uniqueKeys: true })) {
    const err = doc.errors[0];
    if (err) { const line = err.linePos?.[0]?.line ?? 1; throw new ManifestError(`error: error parsing ${name}: error converting YAML to JSON: yaml: line ${line}: ${err.message.split('\n')[0].replace(/ at line \d+, column \d+:?$/, '').toLowerCase()}`); }
    const v = doc.toJS({ maxAliasCount: 50 });
    if (v === null || v === undefined) continue;
    if (typeof v !== 'object' || Array.isArray(v)) throw new ManifestError(`error: error validating "${name}": error validating data: invalid object to validate`);
    if (v.kind === 'List') { out.push(...v.items); continue; }
    const missing = [!v.apiVersion && 'apiVersion not set', !v.kind && 'kind not set'].filter(Boolean);
    if (missing.length) throw new ManifestError(`error: error validating "${name}": error validating data: [${missing.join(', ')}]; if you choose to ignore these errors, turn validation off with --validate=false`);
    out.push(v as Obj);
  }
  return out;
}

/** Every manifest that -f or -k names, with the file it came from. */
export function readFiles(fs: Files, cwd: string, names: string[], stdin: string, recursive = false): { obj: Obj; file: string }[] {
  const out: { obj: Obj; file: string }[] = [];
  const at = (p: string) => (p.startsWith('/') ? join(p) : join(cwd, p));
  for (const name of names) {
    if (name === '-') { out.push(...parseManifests(stdin, 'STDIN').map((obj) => ({ obj, file: 'STDIN' }))); continue; }
    if (/^https?:\/\//.test(name)) { const known = REMOTE[name.replace(/\/(latest\/download|download\/v[\d.]+)\//, '/latest/download/')]; if (!known) throw new ManifestError(`error: unable to read URL "${name}": this lab has no internet. It knows the address of the metrics-server install file only.`); out.push(...parseManifests(known, name).map((obj) => ({ obj, file: name }))); continue; }
    const p = at(name);
    if (fs.isFile(p)) out.push(...parseManifests(fs.read(p)!, name).map((obj) => ({ obj, file: name })));
    else if (fs.isDir(p)) {
      const files = (recursive ? fs.walk(p) : fs.list(p).filter((n) => !n.endsWith('/')).map((n) => join(p, n))).filter((f) => /\.(ya?ml|json)$/.test(f));
      if (!files.length) throw new ManifestError(`error: error reading [${name}]: recognized file extensions are [.json .yaml .yml]`);
      for (const f of files) out.push(...parseManifests(fs.read(f)!, `${name.replace(/\/$/, '')}/${base(f)}`).map((obj) => ({ obj, file: f })));
    } else throw new ManifestError(`error: the path "${name}" does not exist`);
  }
  return out;
}

export const METRICS_URL = 'https://github.com/kubernetes-sigs/metrics-server/releases/latest/download/components.yaml';
const REMOTE: Record<string, string> = {
  [METRICS_URL]: `apiVersion: v1
kind: ServiceAccount
metadata: {name: metrics-server, namespace: kube-system, labels: {k8s-app: metrics-server}}
---
apiVersion: v1
kind: Service
metadata: {name: metrics-server, namespace: kube-system, labels: {k8s-app: metrics-server}}
spec: {ports: [{name: https, port: 443, targetPort: 10250}], selector: {k8s-app: metrics-server}}
---
apiVersion: apps/v1
kind: Deployment
metadata: {name: metrics-server, namespace: kube-system, labels: {k8s-app: metrics-server}}
spec:
  selector: {matchLabels: {k8s-app: metrics-server}}
  template:
    metadata: {labels: {k8s-app: metrics-server}}
    spec:
      serviceAccountName: metrics-server
      containers:
      - name: metrics-server
        image: registry.k8s.io/metrics-server/metrics-server:v0.8.0
        resources: {requests: {cpu: 100m, memory: 200Mi}}
`,
};

const merge = (into: any, patch: any): any => {
  if (Array.isArray(patch)) {
    if (!Array.isArray(into) || !patch.every((x) => x && typeof x === 'object' && (x.name !== undefined || x.containerPort !== undefined || x.mountPath !== undefined))) return copy(patch);
    const key = patch[0].name !== undefined ? 'name' : patch[0].containerPort !== undefined ? 'containerPort' : 'mountPath';
    const out = copy(into);
    for (const p of patch) { const i = out.findIndex((x: any) => x[key] === p[key]); if (p.$patch === 'delete') { if (i >= 0) out.splice(i, 1); } else if (i >= 0) out[i] = merge(out[i], p); else out.push(copy(p)); }
    return out;
  }
  if (patch && typeof patch === 'object') {
    const out: any = into && typeof into === 'object' && !Array.isArray(into) ? { ...into } : {};
    for (const [k, v] of Object.entries(patch)) { if (v === null) delete out[k]; else out[k] = merge(out[k], v); }
    return out;
  }
  return patch;
};
export const strategicMerge = merge;

/** What `kubectl kustomize` makes from a folder with a kustomization.yaml. */
export function kustomize(fs: Files, dir: string, shown: string): Obj[] {
  const file = ['kustomization.yaml', 'kustomization.yml', 'Kustomization'].map((n) => join(dir, n)).find((p) => fs.isFile(p));
  if (!file) throw new ManifestError(`error: unable to find one of 'kustomization.yaml', 'kustomization.yml' or 'Kustomization' in directory '${shown}'`);
  const k: any = parseAllDocuments(fs.read(file)!, { version: '1.1' })[0]?.toJS() ?? {};
  let objs: Obj[] = [];
  for (const r of [...(k.resources ?? []), ...(k.bases ?? [])]) {
    const p = join(dir, r);
    if (fs.isFile(p)) objs.push(...parseManifests(fs.read(p)!, r));
    else if (fs.isDir(p)) objs.push(...kustomize(fs, p, r));
    else throw new ManifestError(`error: accumulating resources: accumulation err='accumulating resources from '${r}': evalsymlink failure on '${p}' : lstat ${p}: no such file or directory'`);
  }
  const renamed = new Map<string, string>();
  const generate = (list: any[], kind: 'ConfigMap' | 'Secret') => {
    for (const g of list ?? []) {
      const data: Record<string, string> = {};
      for (const lit of g.literals ?? []) { const i = lit.indexOf('='); data[lit.slice(0, i)] = lit.slice(i + 1); }
      for (const f of g.files ?? []) { const [key, path] = f.includes('=') ? f.split('=') : [base(f), f]; const text = fs.read(join(dir, path)); if (text === undefined) throw new ManifestError(`error: loading KV pairs: file sources: [${f}]: evalsymlink failure on '${join(dir, path)}'`); data[key] = text; }
      for (const f of g.envs ?? []) for (const line of (fs.read(join(dir, f)) ?? '').split('\n')) { const i = line.indexOf('='); if (i > 0 && !line.startsWith('#')) data[line.slice(0, i)] = line.slice(i + 1); }
      const value = kind === 'Secret' ? Object.fromEntries(Object.entries(data).map(([a, b]) => [a, b64(b)])) : data;
      const suffix = k.generatorOptions?.disableNameSuffixHash ? '' : `-${hashOf([g.name, value], 10)}`;
      const existing = objs.find((o) => o.kind === kind && o.metadata.name === g.name);
      if (existing && (g.behavior === 'merge' || g.behavior === 'replace')) { existing.data = g.behavior === 'merge' ? { ...existing.data, ...value } : value; continue; }
      renamed.set(`${kind}/${g.name}`, `${g.name}${suffix}`);
      objs.push({ apiVersion: 'v1', kind, metadata: { name: `${g.name}${suffix}` }, data: value, ...(kind === 'Secret' ? { type: g.type ?? 'Opaque' } : {}) });
    }
  };
  generate(k.configMapGenerator, 'ConfigMap'); generate(k.secretGenerator, 'Secret');
  for (const p of [...(k.patches ?? []), ...(k.patchesStrategicMerge ?? []).map((x: string) => ({ path: x }))]) {
    const text = p.patch ?? fs.read(join(dir, p.path));
    if (text === undefined) throw new ManifestError(`error: trouble configuring builtin PatchTransformer: failed to get the patch file from path(${p.path})`);
    const patch: any = parseAllDocuments(text, { version: '1.1' })[0]?.toJS();
    if (Array.isArray(patch)) {
      for (const o of objs.filter((o) => (!p.target?.kind || o.kind === p.target.kind) && (!p.target?.name || o.metadata.name === p.target.name))) for (const op of patch) jsonPatch(o, op);
    } else {
      const target = objs.find((o) => o.kind === (p.target?.kind ?? patch.kind) && o.metadata.name === (p.target?.name ?? patch.metadata?.name));
      if (!target) throw new ManifestError(`error: no resource matches strategic merge patch "${patch.kind}.[noVer].[noGrp]/${patch.metadata?.name}.[noNs]": no matches for Id ${patch.kind}.[noVer].[noGrp]/${patch.metadata?.name}.[noNs]; failed to find unique target for patch`);
      Object.assign(target, merge(target, patch));
    }
  }
  for (const r of k.replicas ?? []) for (const o of objs) if (o.metadata.name === r.name && o.spec && ['Deployment', 'ReplicaSet', 'StatefulSet'].includes(o.kind)) o.spec.replicas = r.count;
  const eachPod = (f: (spec: any) => void) => { for (const o of objs) { const spec = o.kind === 'Pod' ? o.spec : o.kind === 'CronJob' ? o.spec.jobTemplate.spec.template.spec : o.spec?.template?.spec; if (spec) f(spec); } };
  for (const im of k.images ?? []) eachPod((spec) => { for (const c of [...(spec.initContainers ?? []), ...spec.containers]) { const colon = c.image.lastIndexOf(':'); const [repo, tag] = colon > c.image.lastIndexOf('/') ? [c.image.slice(0, colon), c.image.slice(colon + 1)] : [c.image, '']; if (repo === im.name) c.image = `${im.newName ?? repo}${im.newTag ?? tag ? `:${im.newTag ?? tag}` : ''}`; } });
  const prefix = k.namePrefix ?? ''; const suffix = k.nameSuffix ?? '';
  if (prefix || suffix) for (const o of objs) { if (o.kind === 'Namespace' || o.kind === 'CustomResourceDefinition') continue; const from = o.metadata.name; o.metadata.name = `${prefix}${from}${suffix}`; const orig = [...renamed].find(([, v]) => v === from)?.[0]; renamed.set(orig ?? `${o.kind}/${from}`, o.metadata.name); }
  // what points at a renamed ConfigMap, Secret or Service follows it
  const follow = (kind: string, name: string) => renamed.get(`${kind}/${name}`) ?? name;
  eachPod((spec) => {
    for (const v of spec.volumes ?? []) { if (v.configMap) v.configMap.name = follow('ConfigMap', v.configMap.name); if (v.secret) v.secret.secretName = follow('Secret', v.secret.secretName); if (v.persistentVolumeClaim) v.persistentVolumeClaim.claimName = follow('PersistentVolumeClaim', v.persistentVolumeClaim.claimName); }
    for (const c of [...(spec.initContainers ?? []), ...spec.containers]) { for (const e of c.env ?? []) { const a = e.valueFrom?.configMapKeyRef; if (a) a.name = follow('ConfigMap', a.name); const b = e.valueFrom?.secretKeyRef; if (b) b.name = follow('Secret', b.name); } for (const e of c.envFrom ?? []) { if (e.configMapRef) e.configMapRef.name = follow('ConfigMap', e.configMapRef.name); if (e.secretRef) e.secretRef.name = follow('Secret', e.secretRef.name); } }
    if (spec.serviceAccountName) spec.serviceAccountName = follow('ServiceAccount', spec.serviceAccountName);
  });
  for (const o of objs) { if (o.kind === 'HorizontalPodAutoscaler') o.spec.scaleTargetRef.name = follow(o.spec.scaleTargetRef.kind, o.spec.scaleTargetRef.name); if (o.kind === 'Ingress') for (const r of o.spec.rules ?? []) for (const p of r.http?.paths ?? []) p.backend.service.name = follow('Service', p.backend.service.name); }
  if (k.namespace) for (const o of objs) { if (o.kind === 'Namespace') o.metadata.name = k.namespace; else o.metadata.namespace = k.namespace; }
  const labels: Record<string, string> = { ...k.commonLabels }; for (const l of k.labels ?? []) Object.assign(labels, l.pairs);
  const selectors: Record<string, string> = { ...k.commonLabels }; for (const l of k.labels ?? []) if (l.includeSelectors) Object.assign(selectors, l.pairs);
  const templates: Record<string, string> = { ...k.commonLabels }; for (const l of k.labels ?? []) if (l.includeSelectors || l.includeTemplates) Object.assign(templates, l.pairs);
  for (const o of objs) {
    if (Object.keys(labels).length) o.metadata.labels = { ...o.metadata.labels, ...labels };
    if (k.commonAnnotations) o.metadata.annotations = { ...o.metadata.annotations, ...k.commonAnnotations };
    if (Object.keys(selectors).length) { if (o.kind === 'Service') o.spec.selector = { ...o.spec.selector, ...selectors }; if (o.spec?.selector?.matchLabels) o.spec.selector.matchLabels = { ...o.spec.selector.matchLabels, ...selectors }; }
    if (Object.keys(templates).length && o.spec?.template) o.spec.template.metadata = { ...o.spec.template.metadata, labels: { ...o.spec.template.metadata?.labels, ...templates } };
  }
  const order = ['Namespace', 'CustomResourceDefinition', 'ServiceAccount', 'Role', 'ClusterRole', 'RoleBinding', 'ClusterRoleBinding', 'ConfigMap', 'Secret', 'Service', 'LimitRange', 'PriorityClass', 'PersistentVolume', 'PersistentVolumeClaim', 'Deployment', 'StatefulSet', 'CronJob', 'PodDisruptionBudget'];
  const rank = (o: Obj) => { const i = order.indexOf(o.kind); return i < 0 ? order.length : i; };
  objs = objs.map((o, i) => [o, i] as const).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map(([o]) => o);
  void parent;
  return objs;
}

export function jsonPatch(doc: any, op: { op: string; path: string; value?: unknown; from?: string }) {
  const keys = op.path.split('/').slice(1).map((k) => k.replace(/~1/g, '/').replace(/~0/g, '~'));
  const last = keys.pop()!;
  let at = doc;
  for (const k of keys) { at = at?.[Array.isArray(at) ? +k : k]; if (at === undefined) throw new ManifestError(`error: the server rejected our request due to an error in our request: missing path ${op.path}`); }
  if (op.op === 'remove') { if (Array.isArray(at)) at.splice(+last, 1); else if (at && last in at) delete at[last]; else throw new ManifestError(`error: remove operation does not apply: doc is missing key: ${op.path}`); }
  else if (op.op === 'add' && Array.isArray(at)) { if (last === '-') at.push(op.value); else at.splice(+last, 0, op.value); }
  else if (op.op === 'add' || op.op === 'replace') { if (op.op === 'replace' && !(Array.isArray(at) ? +last < at.length : last in at)) throw new ManifestError(`error: replace operation does not apply: doc is missing key: ${op.path}`); at[Array.isArray(at) ? +last : last] = op.value; }
  else if (op.op === 'test') { if (JSON.stringify(at[last]) !== JSON.stringify(op.value)) throw new ManifestError(`error: testing value ${op.path} failed`); }
}
