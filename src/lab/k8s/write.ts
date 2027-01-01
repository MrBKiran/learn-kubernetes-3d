// The commands that change things: create, run, apply, delete, patch and the like.

import { parse as parseYaml } from 'yaml';
import { ApiError } from './api';
import { all, get, has } from './args';
import { fetch, filter, printAs, refs, resource, shortName, Stop, type Run } from './base';
import { generate, labelsOf, podFromRun } from './generate';
import { jsonPatch, kustomize, readFiles, strategicMerge } from './manifests';
import { toYaml, wire } from './output';
import { must } from './rbac';
import { groupPlural, type Res } from './resources';
import { copy, type Obj } from './util';
import { interactive, waitFor } from './session';

export interface Source { obj: Obj; file: string }

export function fromFiles(r: Run): Source[] | null {
  const files = all(r.a, 'f', 'filename'); const dir = get(r.a, 'k', 'kustomize');
  if (files.length && dir) throw new Stop('error: only one of -f or -k may be specified');
  if (dir) return kustomize(r.cx.fs, r.cx.sh.path(dir), dir).map((obj) => ({ obj, file: dir }));
  if (files.length) return readFiles(r.cx.fs, r.cx.sh.cwd, files, r.cx.stdin, has(r.a, 'R', 'recursive'));
  return null;
}

type DryRun = '' | 'client' | 'server';
export function dryRunOf(r: Run): DryRun {
  const v = get(r.a, 'dry-run');
  if (v === undefined || v === 'none' || v === 'false') return '';
  if (v === 'server') return 'server';
  if (v === 'client') return 'client';
  if (v === 'true') { r.cx.err('Warning: --dry-run is deprecated and can be replaced with --dry-run=client.\n'); return 'client'; }
  throw new Stop(`error: Invalid dry-run value (${v}). Must be "none", "server", or "client".`);
}
const suffix = (d: DryRun) => (d === 'client' ? ' (dry run)' : d === 'server' ? ' (server dry run)' : '');

const nameOf = (r: Run, o: Obj) => shortName(r.c.api.resOf(o), o);
const nsFor = (r: Run, o: Obj) => {
  const explicit = get(r.a, 'n', 'namespace');
  if (o.metadata?.namespace && explicit && o.metadata.namespace !== explicit) throw new Stop(`error: the namespace from the provided object "${o.metadata.namespace}" does not match the namespace "${explicit}". You must pass '--namespace=${o.metadata.namespace}' to perform this operation.`);
  return o.metadata?.namespace ?? r.ns;
};
const printWarnings = (r: Run) => { for (const w of r.c.api.warnings.splice(0)) r.cx.err(w.endsWith('\n') ? w : `${w}\n`); };

/** Prints an API error the way kubectl does for a file, and reports failure. */
function failed(r: Run, e: unknown, verb: string, file: string) {
  if (!(e instanceof ApiError)) throw e;
  if (e.reason === 'Invalid' || (e.reason === 'BadRequest' && /^resource mapping/.test(e.message))) r.cx.err(e.reason === 'Invalid' ? `${e.message}\n` : `error: ${e.message.replace('namespace: "" :', `namespace: "" from "${file}":`)}\n`);
  else r.cx.err(e.line(`error when ${verb} "${file}": `));
}

// ---------------------------------------------------------------- create, run

/** A JSON merge patch: maps are merged, null removes, everything else replaces. */
export function mergePatch(a: any, b: any): any {
  if (!isMap(b)) return b;
  const out: any = isMap(a) ? { ...a } : {};
  for (const [k, v] of Object.entries(b)) { if (v === null) delete out[k]; else out[k] = mergePatch(out[k], v); }
  return out;
}

export function create(r: Run) {
  const words = r.a.pos.slice(1);
  if (words[0] === 'token') return token(r, words[1]);
  const dry = dryRunOf(r);
  const sources = words.length ? null : fromFiles(r);
  if (!words.length && !sources) throw new Stop('error: must specify one of -f and -k');
  let code = 0; const made: Obj[] = [];
  const out = get(r.a, 'o', 'output');
  for (const { obj, file } of sources ?? [{ obj: generate(r, words), file: '' }]) {
    try {
      const o = copy(obj);
      const res = r.c.api.resOf(o);
      const ns = nsFor(r, o);
      must(r.c.api, r.user, 'create', res, ns);
      if (has(r.a, 'save-config')) o.metadata.annotations = { ...o.metadata.annotations, 'kubectl.kubernetes.io/last-applied-configuration': `${JSON.stringify(obj)}\n` };
      let result: Obj;
      if (dry === 'client') { result = copy(o); } else result = r.c.api.create(o, { namespace: ns, dryRun: dry === 'server' });
      printWarnings(r);
      made.push(result);
      if (!out) r.cx.out(`${nameOf(r, result)} created${suffix(dry)}\n`);
    } catch (e) {
      code = 1;
      if (sources) { failed(r, e, 'creating', file); continue; }
      if (!(e instanceof ApiError)) throw e;
      printWarnings(r);
      const kind = words[0].replace(/^deploy$/, 'deployment').replace(/^cm$/, 'configmap').replace(/^cj$/, 'cronjob');
      if (e.reason === 'Invalid') r.cx.err(`${e.message}\n`);
      else if (kind === 'secret' && e.reason === 'AlreadyExists') r.cx.err(`error: failed to create secret ${e.message}\n`);
      else if (['deployment', 'configmap', 'job', 'cronjob', 'serviceaccount', 'role', 'clusterrole', 'rolebinding', 'clusterrolebinding', 'quota', 'ingress', 'priorityclass', 'poddisruptionbudget', 'pdb'].includes(kind)) r.cx.err(`error: failed to create ${kind}: ${e.message}\n`);
      else r.cx.err(e.line());
    }
  }
  if (out && made.length) printAs(r, made, made.length === 1);
  return code;
}

function token(r: Run, name: string | undefined) {
  if (!name) throw new Stop('error: you must specify the name of a serviceaccount');
  const res = resource(r, 'serviceaccounts');
  must(r.c.api, r.user, 'create', res, r.ns, name, 'token');
  r.c.api.must('ServiceAccount', r.ns, name);
  r.cx.out(`${r.c.token(r.ns, name)}\n`);
  return 0;
}

export async function run(r: Run) {
  const name = r.a.pos[1];
  if (!name) throw new Stop('error: NAME is required for run\nSee \'kubectl run -h\' for help and examples');
  const dry = dryRunOf(r);
  let pod = podFromRun(r, name);
  const over = get(r.a, 'overrides');
  if (over) {
    try { pod = mergePatch(pod, JSON.parse(over)); }
    catch { throw new Stop('error: Invalid JSON Patch'); }
  }
  const attach = has(r.a, 'i', 'stdin') || has(r.a, 'attach');
  const remove = has(r.a, 'rm');
  if (remove && !attach) throw new Stop('error: --rm should only be used for attached containers');
  must(r.c.api, r.user, 'create', resource(r, 'pods'), r.ns);
  const labels = labelsOf(r);
  if (labels) pod.metadata.labels = labels;
  let made: Obj;
  if (dry === 'client') made = pod;
  else {
    try { made = r.c.api.create(pod, { namespace: r.ns, dryRun: dry === 'server' }); }
    catch (e) { printWarnings(r); throw e; }
  }
  printWarnings(r);
  if (has(r.a, 'expose')) {
    const port = Number(all(r.a, 'port')[0]);
    if (!port) throw new Stop('error: --port must be set when exposing a service');
    if (!dry) r.c.api.create({ apiVersion: 'v1', kind: 'Service', metadata: { name, namespace: r.ns }, spec: { selector: { ...made.metadata.labels }, ports: [{ port, targetPort: port }] } });
    r.cx.out(`service/${name} created${suffix(dry)}\n`);
  }
  if (get(r.a, 'o', 'output')) { printAs(r, [made], true); return 0; }
  if (dry || !attach) { r.cx.out(`pod/${name} created${suffix(dry)}\n`); return 0; }
  const code = await interactive(r, made, remove);
  return code;
}

// ---------------------------------------------------------------- apply, diff

const LAST = 'kubectl.kubernetes.io/last-applied-configuration';
const isMap = (v: any) => v && typeof v === 'object' && !Array.isArray(v);
const listKey = (items: any[]) => (items.length && items.every(isMap) ? ['name', 'containerPort', 'port', 'mountPath', 'ip', 'topologyKey', 'key'].find((k) => items.every((x) => x[k] !== undefined)) : undefined);

/** What was applied last, what is applied now and what the cluster holds. */
export function threeWay(prev: any, next: any, live: any): any {
  if (isMap(next)) {
    const out: any = isMap(live) ? { ...live } : {};
    for (const k of Object.keys(prev ?? {})) if (!(k in next)) delete out[k];
    for (const [k, v] of Object.entries(next)) { if (v === null) delete out[k]; else out[k] = threeWay(prev?.[k], v, out[k]); }
    return out;
  }
  if (Array.isArray(next)) {
    if (!Array.isArray(live)) return copy(next);
    const k = listKey([...next, ...live]);
    if (!k) return copy(next);
    const before: any[] = prev ?? [];
    const out = next.map((item: any) => threeWay(before.find((p) => p[k] === item[k]), item, live.find((l) => l[k] === item[k])));
    for (const item of live) if (!next.some((n: any) => n[k] === item[k]) && !before.some((p) => p[k] === item[k])) out.push(item);
    return out;
  }
  return next;
}

interface Plan { action: 'create' | 'update'; next: Obj; live?: Obj; res: Res }

function planApply(r: Run, source: Obj): Plan {
  const res = r.c.api.resOf(source);
  const ns = res.namespaced ? nsFor(r, source) : undefined;
  if (!source.metadata?.name) throw new ApiError('BadRequest', 'cannot use generate name with apply');
  const applied = copy(source);
  if (ns) applied.metadata.namespace = ns;
  const record = `${JSON.stringify(applied)}\n`;
  const live = r.c.api.get(res.kind, ns, source.metadata.name);
  if (!live) {
    must(r.c.api, r.user, 'create', res, ns);
    const next = copy(applied);
    next.metadata.annotations = { ...next.metadata.annotations, [LAST]: record };
    return { action: 'create', next, res };
  }
  must(r.c.api, r.user, 'patch', res, ns, source.metadata.name);
  let prev: any = {};
  const old = live.metadata.annotations?.[LAST];
  if (old) prev = JSON.parse(old);
  else if (!has(r.a, 'server-side')) r.cx.err(`Warning: resource ${groupPlural(res)}/${source.metadata.name} is missing the ${LAST} annotation which is required by kubectl apply. kubectl apply should only be used on resources created declaratively by either kubectl create --save-config or kubectl apply. The missing annotation will be patched automatically.\n`);
  const next = threeWay(prev, applied, live) as Obj;
  next.metadata.annotations = { ...next.metadata.annotations, [LAST]: record };
  return { action: 'update', next, live, res };
}

export function apply(r: Run) {
  const dry = dryRunOf(r);
  const sources = fromFiles(r);
  if (!sources) throw new Stop('error: must specify one of -f and -k');
  if (!sources.length) throw new Stop('error: no objects passed to apply');
  let code = 0; const made: Obj[] = [];
  const out = get(r.a, 'o', 'output');
  const serverSide = has(r.a, 'server-side');
  for (const { obj, file } of sources) {
    try {
      const plan = planApply(r, obj);
      let result: Obj; let word: string;
      if (plan.action === 'create') {
        if (dry === 'client') result = plan.next; else result = r.c.api.create(plan.next, { dryRun: dry === 'server' });
        word = 'created';
      } else {
        const done = r.c.api.update(plan.next, { dryRun: !!dry });
        result = done.obj;
        word = done.changed ? 'configured' : 'unchanged';
        if (done.changed && !dry) r.c.wake();
      }
      printWarnings(r);
      made.push(result);
      if (!out) r.cx.out(`${nameOf(r, result)} ${serverSide ? 'serverside-applied' : word}${suffix(dry)}\n`);
    } catch (e) { code = 1; failed(r, e, 'creating', file); }
  }
  if (has(r.a, 'prune')) r.cx.err('This lab does not simulate --prune.\n');
  if (out && made.length) printAs(r, made, made.length === 1);
  return code;
}

/** A plain line diff with three lines of context. */
export function unified(a: string[], b: string[]): string {
  const n = a.length; const m = b.length;
  const lcs = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
  const ops: { t: ' ' | '-' | '+'; s: string; i: number; j: number }[] = [];
  let i = 0, j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) ops.push({ t: ' ', s: a[i], i: i++, j: j++ });
    else if (i < n && (j >= m || lcs[i + 1][j] >= lcs[i][j + 1])) ops.push({ t: '-', s: a[i], i: i++, j });
    else ops.push({ t: '+', s: b[j], i, j: j++ });
  }
  const keep = ops.map((_, k) => ops.slice(Math.max(0, k - 3), k + 4).some((o) => o.t !== ' '));
  let out = ''; let k = 0;
  while (k < ops.length) {
    if (!keep[k]) { k++; continue; }
    let end = k; while (end < ops.length && keep[end]) end++;
    const part = ops.slice(k, end);
    out += `@@ -${part[0].i + 1},${part.filter((o) => o.t !== '+').length} +${part[0].j + 1},${part.filter((o) => o.t !== '-').length} @@\n${part.map((o) => `${o.t}${o.s}\n`).join('')}`;
    k = end;
  }
  return out;
}

export function diff(r: Run) {
  const sources = fromFiles(r);
  if (!sources) throw new Stop('error: must specify one of -f and -k');
  let different = false;
  const stamp = new Date(r.c.clock.now()).toISOString().replace('T', ' ').replace('Z', ' +0000');
  for (const { obj, file } of sources) {
    try {
      const plan = planApply(r, obj);
      const merged = plan.action === 'create' ? r.c.api.create(plan.next, { dryRun: true }) : r.c.api.update(plan.next, { dryRun: true }).obj;
      const clean = (o: Obj) => { const x = wire(o); delete x.metadata.annotations?.[LAST]; if (x.metadata.annotations && !Object.keys(x.metadata.annotations).length) delete x.metadata.annotations; delete x.metadata.resourceVersion; return toYaml(x).replace(/\n$/, '').split('\n'); };
      const before = plan.live ? clean(plan.live) : [];
      const after = clean(merged);
      const text = unified(before, after);
      if (!text) continue;
      different = true;
      const id = `${(plan.res.group ? `${plan.res.group}.` : '')}${plan.res.version}.${plan.res.kind}.${plan.res.namespaced ? nsFor(r, obj) : ''}.${obj.metadata.name}`;
      r.cx.out(`diff -u -N /tmp/LIVE/${id} /tmp/MERGED/${id}\n--- /tmp/LIVE/${id}\t${stamp}\n+++ /tmp/MERGED/${id}\t${stamp}\n${text}`);
    } catch (e) { failed(r, e, 'retrieving current configuration of', file); return 2; }
  }
  return different ? 1 : 0;
}

// ---------------------------------------------------------------- delete, replace

interface Target { res: Res; obj: Obj; file?: string }

function targets(r: Run, words: string[]): { found: Target[]; code: number } {
  const found: Target[] = []; let code = 0;
  const sources = fromFiles(r);
  const ignore = has(r.a, 'ignore-not-found');
  if (sources) {
    for (const { obj, file } of sources) {
      const res = r.c.api.resOf(obj);
      const ns = res.namespaced ? nsFor(r, obj) : undefined;
      const live = r.c.api.get(res.kind, ns, obj.metadata.name);
      if (live) found.push({ res, obj: live, file });
      else if (!ignore) { r.cx.err(new ApiError('NotFound', `${groupPlural(res)} "${obj.metadata.name}" not found`).line(`error when deleting "${file}": `)); code = 1; }
    }
    return { found, code };
  }
  const wanted = refs(r, words);
  if (!wanted.length) throw new Stop('error: You must provide one or more resources by argument or filename.\nExample resource specifications include:\n   \'-f rsrc.yaml\'\n   \'--filename=rsrc.json\'\n   \'<resource> <name>\'\n   \'<resource>\'');
  const everything = has(r.a, 'all'); const selector = get(r.a, 'l', 'selector') ?? get(r.a, 'field-selector');
  for (const w of wanted) {
    if (w.name) {
      if (everything) throw new Stop('error: name cannot be provided when a selector is specified');
      must(r.c.api, r.user, 'delete', w.res, r.ns, w.name);
      const live = r.c.api.get(w.res.kind, w.res.namespaced ? r.ns : undefined, w.name);
      if (live) found.push({ res: w.res, obj: live });
      else if (!ignore) { r.cx.err(new ApiError('NotFound', `${groupPlural(w.res)} "${w.name}" not found`).line()); code = 1; }
    } else {
      if (!everything && selector === undefined) throw new Stop('error: resource(s) were provided, but no name was specified');
      must(r.c.api, r.user, 'delete', w.res, r.allNs ? undefined : r.ns);
      for (const obj of filter(r, r.c.api.list(w.res.kind, r.allNs || !w.res.namespaced ? undefined : r.ns))) found.push({ res: w.res, obj });
    }
  }
  return { found, code };
}

export async function del(r: Run) {
  const dry = dryRunOf(r);
  const { found, code } = targets(r, r.a.pos.slice(1));
  if (!found.length && !code) { r.cx.out('No resources found\n'); return 0; }
  const force = has(r.a, 'force');
  const graceText = get(r.a, 'grace-period');
  let grace = graceText !== undefined && graceText !== '-1' ? Number(graceText) : undefined;
  if (has(r.a, 'now')) grace = 1;
  if (force && grace === 0) r.cx.err('Warning: Immediate deletion does not wait for confirmation that the running resource has been terminated. The resource may continue to run on the cluster indefinitely.\n');
  else if (grace === 0) grace = 1;
  const orphan = get(r.a, 'cascade') === 'orphan';
  const waiting: { key: string; uid: string }[] = [];
  for (const { res, obj } of found) {
    // The system's own things are kept, so that the lab cannot be broken by a typing slip.
    if (res.kind === 'Namespace' && ['default', 'kube-system', 'kube-public', 'kube-node-lease'].includes(obj.metadata.name)) { r.cx.err(`Error from server (Forbidden): namespaces "${obj.metadata.name}" is forbidden: this namespace may not be deleted\n`); continue; }
    const key = r.c.api.key(res.kind, obj.metadata.namespace, obj.metadata.name);
    if (!dry) {
      r.c.api.delete(obj, { orphan, grace, force: force && grace === 0 });
      waiting.push({ key, uid: obj.metadata.uid! });
    }
    const name = `${shortName(res, obj).split('/')[0]} "${obj.metadata.name}"`;
    r.cx.out(get(r.a, 'o', 'output') === 'name' ? `${shortName(res, obj)}\n` : `${name} ${force && grace === 0 ? 'force deleted' : 'deleted'}${res.namespaced ? ` from ${obj.metadata.namespace} namespace` : ''}${suffix(dry)}\n`);
  }
  r.c.wake();
  if (get(r.a, 'wait') !== 'false' && !(force && grace === 0)) await waitFor(r, () => waiting.every((w) => r.c.api.objects.get(w.key)?.metadata.uid !== w.uid), 120_000);
  return code;
}

export async function replace(r: Run) {
  const dry = dryRunOf(r);
  const sources = fromFiles(r);
  if (!sources) throw new Stop('error: must specify one of -f and -k');
  let code = 0;
  for (const { obj, file } of sources) {
    try {
      const res = r.c.api.resOf(obj);
      const ns = res.namespaced ? nsFor(r, obj) : undefined;
      const next = copy(obj); if (ns) next.metadata.namespace = ns;
      const live = r.c.api.get(res.kind, ns, obj.metadata.name);
      must(r.c.api, r.user, 'update', res, ns, obj.metadata.name);
      if (has(r.a, 'force')) {
        if (live) {
          r.c.api.delete(live, { grace: 0, force: true });
          r.cx.out(`${shortName(res, live).split('/')[0]} "${live.metadata.name}" deleted${ns ? ` from ${ns} namespace` : ''}\n`);
        }
        delete next.metadata.uid; delete next.metadata.resourceVersion; delete next.status;
        r.c.api.create(next);
        r.cx.out(`${shortName(res, next)} replaced\n`);
        continue;
      }
      if (!live) { r.c.api.must(res.kind, ns, obj.metadata.name); continue; }
      if (next.metadata.resourceVersion && next.metadata.resourceVersion !== live.metadata.resourceVersion) { r.cx.err(`Error from server (Conflict): error when replacing "${file}": Operation cannot be fulfilled on ${groupPlural(res)} "${obj.metadata.name}": the object has been modified; please apply your changes to the latest version and try again\n`); code = 1; continue; }
      if (res.kind === 'Service') { next.spec.clusterIP ??= live.spec.clusterIP; next.spec.clusterIPs ??= live.spec.clusterIPs; }
      r.c.api.update(next, { dryRun: !!dry });
      r.cx.out(`${shortName(res, next)} replaced${suffix(dry)}\n`);
    } catch (e) { code = 1; failed(r, e, 'replacing', file); }
  }
  r.c.wake();
  return code;
}

// ---------------------------------------------------------------- patch, edit

export function patch(r: Run) {
  const dry = dryRunOf(r);
  let text = get(r.a, 'p', 'patch');
  const file = get(r.a, 'patch-file');
  if (text === undefined && file) text = r.cx.fs.read(r.cx.sh.path(file));
  if (text === undefined) throw new Stop('error: must specify --patch or --patch-file containing the contents of the patch');
  const type = get(r.a, 'type') ?? 'strategic';
  if (!['strategic', 'merge', 'json'].includes(type)) throw new Stop(`error: --type must be one of [json merge strategic], not "${type}"`);
  let body: any;
  try { body = parseYaml(text, { version: '1.1' }); } catch { throw new Stop(`Error from server (BadRequest): invalid character in patch: ${text}`); }
  const sources = fromFiles(r);
  const wanted = sources ? sources.map(({ obj }) => ({ res: r.c.api.resOf(obj), name: obj.metadata.name })) : refs(r, r.a.pos.slice(1));
  if (!wanted.length || !wanted[0].name) throw new Stop('error: resource(s) were provided, but no name was specified');
  for (const w of wanted) {
    const live = fetch(r, w.res, w.name!);
    must(r.c.api, r.user, 'patch', w.res, r.ns, w.name);
    let next = copy(live);
    if (type === 'json') { if (!Array.isArray(body)) throw new Stop('error: the patch of type json must be a list of operations'); for (const op of body) jsonPatch(next, op); }
    else if (type === 'merge') next = mergePatch(next, body);
    else {
      if (w.res.custom) throw new Stop(`Error from server (UnsupportedMediaType): application/strategic-merge-patch+json is not supported by ${groupPlural(w.res)}; use --type=merge`);
      next = strategicMerge(next, body);
    }
    const done = r.c.api.update(next, { dryRun: !!dry });
    printWarnings(r);
    const o = get(r.a, 'o', 'output');
    if (o) printAs(r, [done.obj], true);
    else r.cx.out(`${shortName(w.res, live)} patched${done.changed ? '' : ' (no change)'}${suffix(dry)}\n`);
  }
  r.c.wake();
  return 0;
}

export function edit(r: Run): never {
  const words = r.a.pos.slice(1).join(' ') || 'TYPE NAME';
  throw new Stop(`This lab cannot open an editor from kubectl. Do it in three steps, which is what edit does for you:\n  kubectl get ${words} -o yaml > object.yaml\n  edit object.yaml\n  kubectl apply -f object.yaml`);
}

