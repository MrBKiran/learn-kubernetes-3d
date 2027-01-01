// The commands that only look: get, describe, events, logs, explain and friends.

import { ApiError, type Ev } from './api';
import { all, get, has } from './args';
import { fetch, filter, list, nsOf, printAs, refs, resource, shortName, Stop, type Ref, type Run } from './base';
import { usageOf } from './controllers';
import { kustomize, readFiles } from './manifests';
import { ready } from './net';
import { jsonpath, toJson, toYaml } from './output';
import { columns, describe } from './print';
import apiData from './real/api.json';
import explainData from './real/explain.json';
import helpData from './real/help.json';
import { allowed, must, rulesFor, userNamed } from './rbac';
import type { Res } from './resources';
import { age, bytes, cpu, table, type Obj } from './util';

const EXPLAIN = explainData as Record<string, string>;
const API = apiData as { wide: string; plain: string; versions: string };
const HELP = helpData as Record<string, string>;

export function help(words: string[]): string {
  for (let n = words.length; n >= 0; n--) { const h = HELP[words.slice(0, n).join(' ')]; if (h) return h.endsWith('\n') ? h : `${h}\n`; }
  return HELP[''];
}

// ---------------------------------------------------------------- get

const evColumns = (r: Run, events: Ev[], kubectlEvents: boolean) => {
  const when = (e: Ev) => (e.count > 1 ? `${age(r.c.clock.now() - e.last)} (x${e.count} over ${age(r.c.clock.now() - e.first)})` : age(r.c.clock.now() - e.last));
  const head = [...(r.allNs ? ['NAMESPACE'] : []), 'LAST SEEN', 'TYPE', 'REASON', 'OBJECT', 'MESSAGE'];
  return { head, rows: events.map((e) => [...(r.allNs ? [e.namespace] : []), when(e), e.type, e.reason, `${kubectlEvents ? e.kind : e.kind.toLowerCase()}/${e.name}`, e.message]) };
};

/** `kubectl events` and `kubectl get events` */
export async function events(r: Run, kubectlEvents: boolean) {
  must(r.c.api, r.user, 'list', resource(r, 'events'), r.allNs ? undefined : r.ns);
  const forWhat = get(r.a, 'for');
  const types = get(r.a, 'types')?.split(',').map((t) => t.toLowerCase());
  let want: { res: Res; name: string } | null = null;
  if (forWhat) { const [k, n] = forWhat.split('/'); if (!n) throw new Stop(`error: --for must be in resource/name form`); want = { res: resource(r, k), name: n }; r.c.api.must(want.res.kind, nsOf(r, want.res), n); }
  const pick = () => filter(r, r.c.api.events.filter((e) => (r.allNs || e.namespace === r.ns) && (!want || (e.kind === want.res.kind && e.name === want.name)) && (!types || types.includes(e.type.toLowerCase()))).map((e) => ({ kind: 'Event', metadata: { name: `${e.name}.${e.n}`, namespace: e.namespace }, type: e.type, e } as Obj))).map((o) => o.e as Ev).sort((a, b) => a.last - b.last || a.n - b.n);
  const first = pick();
  const { head, rows } = evColumns(r, first, kubectlEvents);
  const width = head.map((h, i) => Math.max(h.length, ...rows.map((row) => row[i].length), i === head.indexOf('LAST SEEN') ? 9 : 0, i === head.indexOf('OBJECT') ? 30 : 0, i === head.indexOf('REASON') ? 17 : 0, i === head.indexOf('TYPE') ? 7 : 0));
  const line = (row: string[]) => row.map((v, i) => (i === row.length - 1 ? v : v.padEnd(width[i] + 3))).join('').replace(/\s+$/, '') + '\n';
  if (first.length) r.cx.out(table([head, ...rows]));
  else if (!has(r.a, 'w', 'watch')) r.cx.err(kubectlEvents ? `No events found in ${r.ns} namespace.\n` : r.allNs ? 'No resources found\n' : `No resources found in ${r.ns} namespace.\n`);
  if (has(r.a, 'w', 'watch')) {
    const seen = new Set(first.map((e) => `${e.n}:${e.count}`));
    const look = () => { for (const e of pick()) { const k = `${e.n}:${e.count}`; if (seen.has(k)) continue; seen.add(k); r.cx.out(line(evColumns(r, [e], kubectlEvents).rows[0])); } };
    r.c.api.listeners.add(look);
    try { await r.cx.hold(); } finally { r.c.api.listeners.delete(look); }
  }
}

function endpoints(r: Run, names: string[]) {
  r.cx.err('Warning: v1 Endpoints is deprecated in v1.33+; use discovery.k8s.io/v1 EndpointSlice\n');
  const svcRes = resource(r, 'services');
  const svcs = names.length ? names.map((n) => fetch(r, svcRes, n)) : list(r, svcRes);
  const rows = svcs.filter((s) => s.spec.selector || s.metadata.name === 'kubernetes').map((s) => {
    const eps = s.metadata.name === 'kubernetes' && s.metadata.namespace === 'default' ? ['172.18.0.2:6443'] : r.c.net.endpoints(s).flatMap((p) => (s.spec.ports ?? [{ targetPort: 80 }]).map((port: any) => `${p.status.podIP}:${typeof port.targetPort === 'number' ? port.targetPort : p.spec.containers.flatMap((c: any) => c.ports ?? []).find((q: any) => q.name === port.targetPort)?.containerPort ?? port.port}`));
    return [...(r.allNs ? [s.metadata.namespace!] : []), s.metadata.name, eps.length ? `${eps.slice(0, 3).join(',')}${eps.length > 3 ? ` + ${eps.length - 3} more...` : ''}` : '<none>', age(r.c.clock.now() - new Date(s.metadata.creationTimestamp!).getTime())];
  });
  if (rows.length) r.cx.out(table([[...(r.allNs ? ['NAMESPACE'] : []), 'NAME', 'ENDPOINTS', 'AGE'], ...rows]));
  else r.cx.err(`No resources found in ${r.ns} namespace.\n`);
}

const sortKey = (o: Obj, path: string) => jsonpath(path.startsWith('{') ? path : `{${path.startsWith('.') ? '' : '.'}${path}}`, o);

interface Group { res: Res; items: Obj[] }

/** The rows of one kind, with the headings. */
function rowsFor(r: Run, g: Group, prefix: boolean) {
  const wide = get(r.a, 'o', 'output') === 'wide';
  const cols = columns(r.c, g.res.kind);
  const cut = cols.wide !== undefined && !wide ? cols.wide : cols.head.length;
  const labels = all(r.a, 'L', 'label-columns').flatMap((x) => x.split(','));
  const head = [...(r.allNs && g.res.namespaced ? ['NAMESPACE'] : []), ...cols.head.slice(0, cut), ...labels.map((l) => l.split('/').pop()!.toUpperCase()), ...(has(r.a, 'show-labels') ? ['LABELS'] : [])];
  const row = (o: Obj) => {
    const cells = cols.row(o).slice(0, cut);
    if (prefix) cells[0] = shortName(g.res, o);
    return [...(r.allNs && g.res.namespaced ? [o.metadata.namespace!] : []), ...cells, ...labels.map((l) => o.metadata.labels?.[l] ?? ''), ...(has(r.a, 'show-labels') ? [Object.entries(o.metadata.labels ?? {}).sort().map(([k, v]) => `${k}=${v}`).join(',') || '<none>'] : [])];
  };
  return { head, row };
}

export async function getCommand(r: Run) {
  const words = r.a.pos.slice(1);
  const raw = get(r.a, 'raw');
  if (raw) { r.cx.out(raw.startsWith('/version') ? toJson({ major: '1', minor: '38', gitVersion: 'v1.38.0' }) : /^\/(healthz|readyz|livez)/.test(raw) ? 'ok' : ''); return 0; }
  const files = all(r.a, 'f', 'filename'); const kdir = get(r.a, 'k', 'kustomize');
  if (!words.length && !files.length && !kdir) throw new Stop('You must specify the type of resource to get. Use "kubectl api-resources" for a complete list of supported resources.\n\nerror: Required resource not specified.\nUse "kubectl explain <resource>" for a detailed description of that resource (e.g. kubectl explain pods).\nSee \'kubectl get -h\' for help and examples');
  const first = words[0]?.toLowerCase();
  if (first === 'events' || first === 'ev' || first === 'event') { await events(r, false); return 0; }
  if (first === 'endpoints' || first === 'ep') { endpoints(r, words.slice(1)); return 0; }

  let wanted: Ref[] = refs(r, words);
  if (files.length || kdir) {
    const objs = kdir ? kustomize(r.cx.fs, r.cx.sh.path(kdir), kdir) : readFiles(r.cx.fs, r.cx.sh.cwd, files, r.cx.stdin).map((x) => x.obj);
    wanted = objs.map((o) => ({ res: r.c.api.resOf(o), name: o.metadata.name }));
  }
  let code = 0;
  const single = wanted.length === 1 && !!wanted[0].name;
  const collect = (quiet = false): Group[] => {
    const groups: Group[] = [];
    for (const w of wanted) {
      let g = groups.find((x) => x.res === w.res);
      if (!g) groups.push((g = { res: w.res, items: [] }));
      if (w.name) {
        try { const o = fetch(r, w.res, w.name); if (r.allNs) throw new Stop('error: a resource cannot be retrieved by name across all namespaces'); g.items.push(o); }
        catch (e) { if (!(e instanceof ApiError) || quiet) { if (!quiet) throw e; } else if (has(r.a, 'ignore-not-found')) continue; else { r.cx.err(e.line()); code = 1; } }
      } else g.items.push(...list(r, w.res));
    }
    const by = get(r.a, 'sort-by');
    if (by) for (const g of groups) g.items.sort((a, b) => sortKey(a, by).localeCompare(sortKey(b, by), 'en', { numeric: true }));
    return groups;
  };
  const groups = collect();
  const items = groups.flatMap((g) => g.items);
  const watching = has(r.a, 'w', 'watch', 'watch-only');
  if (printAs(r, items, single)) return code;

  const prefix = groups.length > 1;
  const widths: number[][] = [];
  const noHead = has(r.a, 'no-headers');
  if (!has(r.a, 'watch-only')) {
    let printed = false;
    for (const [i, g] of groups.entries()) {
      if (!g.items.length) continue;
      const { head, row } = rowsFor(r, g, prefix);
      const rows = g.items.map(row);
      widths[i] = head.map((h, k) => Math.max(h.length, ...rows.map((x) => x[k].length)));
      const text = table([head, ...rows]);
      r.cx.out(`${printed ? '\n' : ''}${noHead ? text.slice(text.indexOf('\n') + 1) : text}`);
      printed = true;
    }
    if (!printed && !code && !watching) r.cx.err(wanted.every((w) => !w.res.namespaced) || r.allNs ? 'No resources found\n' : `No resources found in ${r.ns} namespace.\n`);
  }
  if (watching) {
    const seen = new Map<string, string>();
    const skipAge = (head: string[], row: string[]) => row.filter((_, i) => head[i] !== 'AGE' && head[i] !== 'RESTARTS').join('|');
    for (const g of groups) { const { head, row } = rowsFor(r, g, prefix); for (const o of g.items) seen.set(o.metadata.uid!, skipAge(head, row(o))); }
    let headed = groups.some((g) => g.items.length) || noHead;
    const look = () => {
      for (const [i, g] of collect(true).entries()) {
        const { head, row } = rowsFor(r, g, prefix);
        for (const o of g.items) {
          const cells = row(o); const sig = skipAge(head, cells);
          if (seen.get(o.metadata.uid!) === sig) continue;
          seen.set(o.metadata.uid!, sig);
          widths[i] ??= head.map((h) => h.length + 4);
          const line = (x: string[]) => x.map((v, k) => (k === x.length - 1 ? v : v.padEnd(widths[i][k] + 3))).join('').replace(/\s+$/, '') + '\n';
          r.cx.out(`${headed ? '' : line(head)}${line(cells)}`); headed = true;
        }
      }
    };
    r.c.api.listeners.add(look);
    try { await r.cx.hold(); } finally { r.c.api.listeners.delete(look); }
  }
  return code;
}

// ---------------------------------------------------------------- describe

export function describeCommand(r: Run) {
  const words = r.a.pos.slice(1);
  const files = all(r.a, 'f', 'filename');
  let wanted = refs(r, words);
  if (files.length) wanted = readFiles(r.cx.fs, r.cx.sh.cwd, files, r.cx.stdin).map(({ obj }) => ({ res: r.c.api.resOf(obj), name: obj.metadata.name }));
  if (!wanted.length) throw new Stop('error: You must specify the type of resource to describe. Use "kubectl api-resources" for a complete list of supported resources.');
  const pages: string[] = []; let code = 0;
  for (const w of wanted) {
    if (w.name) {
      must(r.c.api, r.user, 'get', w.res, r.ns, w.name);
      const o = r.c.api.get(w.res.kind, nsOf(r, w.res), w.name);
      if (o) { pages.push(describe(r.c, o)); continue; }
      // describe also takes the start of a name
      const like = r.c.api.list(w.res.kind, nsOf(r, w.res)).filter((x) => x.metadata.name.startsWith(w.name!));
      if (like.length) pages.push(...like.map((x) => describe(r.c, x)));
      else { r.cx.err(new ApiError('NotFound', `${w.res.group ? `${w.res.plural}.${w.res.group}` : w.res.plural} "${w.name}" not found`).line()); code = 1; }
    } else pages.push(...list(r, w.res).map((x) => describe(r.c, x)));
  }
  if (pages.length) r.cx.out(pages.join('\n\n'));
  else if (!code) r.cx.err(`No resources found in ${r.ns} namespace.\n`);
  return code;
}

// ---------------------------------------------------------------- logs

/** The Pod behind `pod-name`, `deploy/x`, `job/x` or `svc/x`. */
export function podFor(r: Run, word: string, verb: string, sub: string): { pod: Obj; note: string } {
  const podRes = resource(r, 'pods');
  if (!word.includes('/') || /^(po|pods?)\//.test(word)) {
    const name = word.split('/').pop()!;
    must(r.c.api, r.user, verb, podRes, r.ns, name, sub);
    const pod = r.c.api.get('Pod', r.ns, name);
    if (!pod) throw new Stop(verb === 'get' ? `error: error from server (NotFound): pods "${name}" not found in namespace "${r.ns}"` : `Error from server (NotFound): pods "${name}" not found`);
    return { pod, note: '' };
  }
  const [kind, name] = word.split('/');
  const res = resource(r, kind);
  const o = fetch(r, res, name);
  must(r.c.api, r.user, verb, podRes, r.ns, undefined, sub);
  const selector = res.kind === 'Service' ? o.spec.selector : o.spec.selector?.matchLabels;
  const pods = res.kind === 'Job' || !selector ? r.c.api.owned(o, 'Pod') : r.c.api.list('Pod', r.ns).filter((p) => Object.entries(selector).every(([k, v]) => p.metadata.labels?.[k] === v));
  if (!pods.length) throw new Stop(`error: timed out waiting for the condition (no Pod belongs to ${word} yet)`);
  const pod = [...pods].sort((a, b) => +ready(b) - +ready(a))[0];
  return { pod, note: pods.length > 1 ? `Found ${pods.length} pods, using pod/${pod.metadata.name}\n` : '' };
}

export function containerOf(r: Run, pod: Obj, want: string | undefined): string {
  const inits = (pod.spec.initContainers ?? []).map((c: any) => c.name);
  const apps = pod.spec.containers.map((c: any) => c.name);
  const extra = (pod.spec.ephemeralContainers ?? []).map((c: any) => c.name);
  if (want) { if (![...apps, ...inits, ...extra].includes(want)) throw new Stop(`error: container ${want} is not valid for pod ${pod.metadata.name}`); return want; }
  if (apps.length + inits.length > 1) r.cx.err(`Defaulted container "${apps[0]}" out of: ${[...apps, ...inits.map((n: string) => `${n} (init)`)].join(', ')}\n`);
  return apps[0];
}

export async function logs(r: Run) {
  const word = r.a.pos[1];
  const selector = get(r.a, 'l', 'selector');
  if (!word && !selector) throw new Stop('error: expected \'logs [-f] [-p] (POD | TYPE/NAME) [-c CONTAINER]\'.\nPOD or TYPE/NAME is a required argument for the logs command\nSee \'kubectl logs -h\' for help and examples');
  const follow = has(r.a, 'f', 'follow'); const previous = has(r.a, 'p', 'previous');
  const tail = get(r.a, 'tail') !== undefined ? Number(get(r.a, 'tail')) : selector ? 10 : -1;
  let pods: Obj[];
  if (selector) pods = list(r, resource(r, 'pods'));
  else { const found = podFor(r, word!, 'get', 'log'); if (found.note) r.cx.err(found.note); pods = [found.pod]; }
  if (!pods.length) { r.cx.err(`No resources found in ${r.ns} namespace.\n`); return 0; }
  const want = get(r.a, 'c', 'container') ?? r.a.pos[2];
  const cut = (text: string) => { if (tail < 0) return text; const lines = text.split('\n'); if (lines.at(-1) === '') lines.pop(); return lines.slice(lines.length - Math.min(tail, lines.length)).map((l) => `${l}\n`).join(''); };
  const sources: (() => string)[] = [];
  for (const pod of pods) {
    const names = has(r.a, 'all-containers') ? [...(pod.spec.initContainers ?? []), ...pod.spec.containers].map((c: any) => c.name) : [containerOf(r, pod, want)];
    for (const name of names) {
      const crt = () => r.c.kubelet.rt(pod)?.containers.find((x) => x.spec.name === name);
      const x = crt();
      const head = has(r.a, 'prefix') || (selector && has(r.a, 'prefix')) ? `[pod/${pod.metadata.name}/${name}] ` : '';
      const mark = (t: string) => (head ? t.replace(/^(?=.)/gm, head) : t);
      if (!pod.spec.nodeName) throw new Stop(`Error from server (BadRequest): pod ${pod.metadata.name} is not scheduled on a node yet`);
      if (r.c.stopped.has(pod.spec.nodeName)) throw new Stop(`Error from server: Get "https://${r.c.nodeIP(pod.spec.nodeName)}:10250/containerLogs/${pod.metadata.namespace}/${pod.metadata.name}/${name}": dial tcp ${r.c.nodeIP(pod.spec.nodeName)}:10250: connect: no route to host`);
      const own = r.c.logs.get(pod.metadata.uid!);
      if (own !== undefined && !x) {
        if (previous) throw new Stop(`Error from server (BadRequest): previous terminated container "${name}" in pod "${pod.metadata.name}" not found`);
        r.cx.out(mark(cut(own)));
        continue;
      }
      if (previous) {
        if (!x || !x.restarts) throw new Stop(`Error from server (BadRequest): previous terminated container "${name}" in pod "${pod.metadata.name}" not found`);
        r.cx.out(mark(cut(x.state === 'running' || x.state === 'terminated' ? x.prevLog : x.prevLog || x.log)));
        continue;
      }
      if (!x || (x.state === 'waiting' && !x.restarts)) {
        const why = x?.reason === 'ImagePullBackOff' || x?.reason === 'ErrImagePull' ? 'trying and failing to pull image' : x?.reason ?? 'ContainerCreating';
        throw new Stop(`Error from server (BadRequest): container "${name}" in pod "${pod.metadata.name}" is waiting to start: ${why}`);
      }
      const text = () => { const now = crt(); return now ? (now.state === 'waiting' ? now.prevLog : now.log) : ''; };
      r.cx.out(mark(cut(text())));
      sources.push((() => { let at = text().length; return () => { const t = text(); const more = t.length >= at ? t.slice(at) : t; at = t.length; return mark(more); }; })());
    }
  }
  if (!follow || !sources.length) return 0;
  const pump = () => { for (const s of sources) { const more = s(); if (more) r.cx.out(more); } };
  if (r.c.clock.fast) { await r.cx.hold(); pump(); return 0; }
  while (!r.cx.sh.stopped) { await r.cx.sleep(400); pump(); }
  return 0;
}

// ---------------------------------------------------------------- explain, api

const PLURAL: Record<string, string> = { po: 'pods', deploy: 'deployments', svc: 'services', rs: 'replicasets', sts: 'statefulsets', ds: 'daemonsets', cm: 'configmaps', cj: 'cronjobs', ing: 'ingresses', pvc: 'persistentvolumeclaims', pv: 'persistentvolumes', ns: 'namespaces', no: 'nodes', hpa: 'horizontalpodautoscalers', netpol: 'networkpolicies', sc: 'storageclasses', quota: 'resourcequotas', limits: 'limitranges', pdb: 'poddisruptionbudgets', pc: 'priorityclasses', crd: 'customresourcedefinitions' };

export function explain(r: Run) {
  const path = r.a.pos[1];
  if (!path) throw new Stop('error: You must specify the type of resource to explain. Use "kubectl api-resources" for a complete list of supported resources.');
  const [head, ...rest] = path.split('.');
  const res = resource(r, PLURAL[head] ?? head);
  const key = [res.plural, ...rest].join('.');
  // keys ending in * hold what --recursive prints
  const deep = has(r.a, 'recursive');
  const text = EXPLAIN[deep ? `${key}*` : key];
  if (text) { r.cx.out(text); return 0; }
  if (deep && EXPLAIN[key]) throw new Stop(`This lab does not keep the whole tree under ${key}, because it is very long.\nLeave out --recursive, or ask for a smaller field such as deployment.spec.strategy.`);
  const known = Object.keys(EXPLAIN).filter((k) => !k.endsWith('*') && (k === res.plural || k.startsWith(`${res.plural}.`)));
  throw new Stop(known.length ? `This lab keeps the explain text of the fields learners ask about most, and ${key} is not one of them.\nTry one of: ${known.join('  ')}` : `This lab does not keep explain text for ${res.plural}. A real cluster explains every kind of object.`);
}

export function apiResources(r: Run) {
  const group = get(r.a, 'api-group');
  const namespaced = get(r.a, 'namespaced');
  const wide = get(r.a, 'o', 'output') === 'wide';
  let lines = (wide ? API.wide : API.plain).replace(/\n$/, '').split('\n');
  const head = lines.shift()!;
  const at = head.indexOf('APIVERSION'); const nsAt = head.indexOf('NAMESPACED');
  if (group !== undefined) lines = lines.filter((l) => { const v = l.slice(at).split(/\s+/)[0]; return (v.includes('/') ? v.split('/')[0] : '') === group; });
  if (namespaced !== undefined) lines = lines.filter((l) => l.slice(nsAt).split(/\s+/)[0] === namespaced);
  const custom = r.c.api.resources.filter((x) => x.custom && (group === undefined || x.group === group) && (namespaced === undefined || String(x.namespaced) === namespaced));
  const col = (text: string, from: number, to: number) => text.padEnd(to - from);
  const sn = head.indexOf('SHORTNAMES'); const kindAt = head.indexOf('KIND');
  lines.push(...custom.map((x) => `${col(x.plural, 0, sn)}${col(x.short.join(','), sn, at)}${col(`${x.group}/${x.version}`, at, nsAt)}${col(String(x.namespaced), nsAt, kindAt)}${x.kind}`));
  const o = get(r.a, 'o', 'output');
  if (o === 'name') r.cx.out(lines.map((l) => { const n = l.split(/\s+/)[0]; const v = l.slice(at).split(/\s+/)[0]; return `${n}${v.includes('/') ? `.${v.split('/')[0]}` : ''}\n`; }).join(''));
  else r.cx.out(`${has(r.a, 'no-headers') ? '' : `${head}\n`}${lines.map((l) => `${l}\n`).join('')}`);
  return 0;
}
export function apiVersions(r: Run) {
  const extra = [...new Set(r.c.api.resources.filter((x) => x.custom).map((x) => `${x.group}/${x.version}`))];
  r.cx.out([...API.versions.trim().split('\n'), ...extra].sort().join('\n') + '\n');
  return 0;
}

// ---------------------------------------------------------------- config

export function config(r: Run) {
  const [, sub, name, value] = r.a.pos;
  const conf = r.conf;
  const find = (n: string | undefined) => { const c = conf.contexts.find((x) => x.name === n); if (!c) throw new Stop(`error: no context exists with the name: "${n}"`); return c; };
  switch (sub) {
    case 'view': {
      const minify = has(r.a, 'minify');
      const ctx = find(conf.current);
      const data = { apiVersion: 'v1', clusters: conf.clusters.filter((c) => !minify || c.name === ctx.cluster).map((c) => ({ cluster: { 'insecure-skip-tls-verify': true, server: c.server }, name: c.name })), contexts: conf.contexts.filter((c) => !minify || c === ctx).map((c) => ({ context: { cluster: c.cluster, ...(c.namespace ? { namespace: c.namespace } : {}), user: c.user }, name: c.name })), 'current-context': conf.current, kind: 'Config', users: conf.users.filter((u) => !minify || u.name === ctx.user).map((u) => ({ name: u.name, user: { token: has(r.a, 'raw') ? u.token ?? '(the token of the lab)' : 'REDACTED' } })) };
      const o = get(r.a, 'o', 'output');
      r.cx.out(o === 'json' ? toJson(data) : o?.startsWith('jsonpath=') ? jsonpath(o.slice(9), data) : toYaml(data));
      return 0;
    }
    case 'current-context': r.cx.out(`${conf.current}\n`); return 0;
    case 'get-contexts': r.cx.out(table([['CURRENT', 'NAME', 'CLUSTER', 'AUTHINFO', 'NAMESPACE'], ...conf.contexts.map((c) => [c.name === conf.current ? '*' : '', c.name, c.cluster, c.user, c.namespace ?? ''])])); return 0;
    case 'get-clusters': r.cx.out(`NAME\n${conf.clusters.map((c) => `${c.name}\n`).join('')}`); return 0;
    case 'get-users': r.cx.out(`NAME\n${conf.users.map((c) => `${c.name}\n`).join('')}`); return 0;
    case 'use-context': case 'use': find(name); conf.current = name; r.cx.out(`Switched to context "${name}".\n`); return 0;
    case 'set-context': {
      const target = has(r.a, 'current') ? conf.current : name;
      if (!target) throw new Stop('error: you must specify a non-empty context name or --current');
      let c = conf.contexts.find((x) => x.name === target);
      const made = !c;
      if (!c) conf.contexts.push((c = { name: target, cluster: '', user: '' }));
      const ns = get(r.a, 'n', 'namespace'); if (ns !== undefined) c.namespace = ns;
      const cl = get(r.a, 'cluster'); if (cl !== undefined) c.cluster = cl;
      const u = get(r.a, 'user'); if (u !== undefined) c.user = u;
      r.cx.out(`Context "${target}" ${made ? 'created' : 'modified'}.\n`);
      return 0;
    }
    case 'delete-context': find(name); conf.contexts = conf.contexts.filter((c) => c.name !== name); r.cx.out(`deleted context ${name} from /home/learner/.kube/config\n`); return 0;
    case 'set-credentials': {
      if (!name) throw new Stop('error: Unexpected args: []');
      const token = get(r.a, 'token');
      if (!token) throw new Stop('This lab signs users in by token only: kubectl config set-credentials NAME --token=...\nA token for a ServiceAccount comes from: kubectl create token NAME');
      let who = userNamed(name);
      try { const sub2 = JSON.parse(atob(token.split('.')[1])).sub; who = userNamed(sub2); } catch { who = userNamed('system:anonymous'); }
      const old = conf.users.find((u) => u.name === name);
      if (old) Object.assign(old, { who, token }); else conf.users.push({ name, who, token });
      r.cx.out(`User "${name}" set.\n`);
      return 0;
    }
    case 'set': case 'set-cluster': case 'unset': case 'rename-context': break;
  }
  if (sub === 'rename-context') { const c = find(name); c.name = value; if (conf.current === name) conf.current = value; r.cx.out(`Context "${name}" renamed to "${value}".\n`); return 0; }
  if (sub) throw new Stop(`This lab does not simulate "kubectl config ${sub}". It knows view, get-contexts, current-context, use-context, set-context, set-credentials, rename-context and delete-context.`);
  r.cx.out(help(['config']));
  return 0;
}

// ---------------------------------------------------------------- auth

export function auth(r: Run) {
  const sub = r.a.pos[1];
  if (sub === 'whoami') {
    r.cx.out(table([['ATTRIBUTE', 'VALUE'], ['Username', r.user.name], ['Groups', `[${r.user.groups.join(' ')}]`]]));
    return 0;
  }
  if (sub !== 'can-i') { r.cx.out(help(['auth'])); return 0; }
  const api = r.c.api;
  if (has(r.a, 'list')) {
    const rules = [...rulesFor(api, r.user, r.ns), { apiGroups: ['authorization.k8s.io'], resources: ['selfsubjectaccessreviews', 'selfsubjectrulesreviews'], verbs: ['create'] }, { apiGroups: ['authentication.k8s.io'], resources: ['selfsubjectreviews'], verbs: ['create'] }];
    const rows = rules.flatMap((rule) => (rule.resources ?? []).map((res: string) => [`${res}${rule.apiGroups?.[0] && rule.apiGroups[0] !== '*' ? `.${rule.apiGroups[0]}` : rule.apiGroups?.[0] === '*' ? '.*' : ''}`, '[]', `[${(rule.resourceNames ?? []).join(' ')}]`, `[${rule.verbs.join(' ')}]`]));
    rows.sort((a, b) => a[0].localeCompare(b[0]));
    r.cx.out(table([['Resources', 'Non-Resource URLs', 'Resource Names', 'Verbs'], ...rows]));
    return 0;
  }
  const [, , verb, what, named] = r.a.pos;
  if (!verb || !what) throw new Stop('error: you must specify two arguments: <verb> <resource> or <verb> <resource>/<resourceName>.\nSee \'kubectl auth can-i -h\' for help and examples');
  const [kindWord, name0] = what.split('/');
  const name = name0 ?? named;
  const res = r.c.api.res(kindWord);
  const sub2 = get(r.a, 'subresource');
  let ok: boolean;
  if (!res && kindWord !== '*') { r.cx.err(`Warning: the server doesn't have a resource type '${kindWord}'\n`); ok = allowed(api, r.user, verb, '', kindWord, r.ns, name); }
  else {
    if (res && !res.namespaced && !r.allNs) r.cx.err(`Warning: resource '${res.plural}' is not namespace scoped\n\n`);
    ok = allowed(api, r.user, verb, res?.group ?? '*', `${res?.plural ?? '*'}${sub2 ? `/${sub2}` : ''}`, r.allNs || (res && !res.namespaced) ? undefined : r.ns, name);
  }
  if (!has(r.a, 'q', 'quiet')) r.cx.out(ok ? 'yes\n' : 'no\n');
  return ok ? 0 : 1;
}

// ---------------------------------------------------------------- version, info, top

export function version(r: Run) {
  const o = get(r.a, 'o', 'output');
  const client = has(r.a, 'client');
  if (o) { const v = { clientVersion: { gitVersion: 'v1.38.0', major: '1', minor: '38' }, kustomizeVersion: 'v5.8.3', ...(client ? {} : { serverVersion: { gitVersion: 'v1.38.0', major: '1', minor: '38' } }) }; r.cx.out(o === 'json' ? toJson(v) : toYaml(v)); return 0; }
  r.cx.out(`Client Version: v1.38.0\nKustomize Version: v5.8.3\n${client ? '' : 'Server Version: v1.38.0\n'}`);
  return 0;
}
export function clusterInfo(r: Run) {
  r.cx.out(`Kubernetes control plane is running at https://127.0.0.1:6443\nCoreDNS is running at https://127.0.0.1:6443/api/v1/namespaces/kube-system/services/kube-dns:dns/proxy\n\nTo further debug and diagnose cluster problems, use 'kubectl cluster-info dump'.\n`);
  return 0;
}

export function top(r: Run) {
  const what = r.a.pos[1];
  const server = r.c.api.get('Deployment', 'kube-system', 'metrics-server');
  if (!server || !(server.status?.availableReplicas > 0)) throw new Stop('error: Metrics API not available');
  if (what === 'node' || what === 'nodes' || what === 'no') {
    const rows = r.c.api.list('Node').filter((n) => !r.a.pos[2] || n.metadata.name === r.a.pos[2]).map((n) => {
      if (r.c.stopped.has(n.metadata.name)) return [n.metadata.name, '<unknown>', '<unknown>', '<unknown>', '<unknown>'];
      const pods = r.c.api.list('Pod').filter((p) => p.spec.nodeName === n.metadata.name);
      const used = pods.reduce((a, p) => { const u = p.metadata.annotations?.['kubernetes.io/config.mirror'] ? { cpu: 12, memory: 40 * 1048576 } : usageOf(r.c, p); return { cpu: a.cpu + u.cpu, memory: a.memory + u.memory }; }, { cpu: 90, memory: 420 * 1048576 });
      return [n.metadata.name, `${Math.round(used.cpu)}m`, `${Math.floor((used.cpu / cpu(n.status.allocatable.cpu)) * 100)}%`, `${Math.round(used.memory / 1048576)}Mi`, `${Math.floor((used.memory / bytes(n.status.allocatable.memory)) * 100)}%`];
    });
    r.cx.out(table([['NAME', 'CPU(cores)', 'CPU(%)', 'MEMORY(bytes)', 'MEMORY(%)'], ...rows]));
    return 0;
  }
  if (what === 'pod' || what === 'pods' || what === 'po') {
    const res = resource(r, 'pods');
    const pods = (r.a.pos[2] ? [fetch(r, res, r.a.pos[2])] : list(r, res)).filter((p) => p.status?.phase === 'Running');
    if (!pods.length) { r.cx.err(`No resources found in ${r.ns} namespace.\n`); return 0; }
    const rows = pods.map((p) => { const u = p.metadata.annotations?.['kubernetes.io/config.mirror'] ? { cpu: 12, memory: 40 * 1048576 } : usageOf(r.c, p); return { p, u }; });
    const by = get(r.a, 'sort-by');
    if (by === 'cpu' || by === 'memory') rows.sort((a, b) => b.u[by] - a.u[by]);
    r.cx.out(table([[...(r.allNs ? ['NAMESPACE'] : []), 'NAME', 'CPU(cores)', 'MEMORY(bytes)'], ...rows.map(({ p, u }) => [...(r.allNs ? [p.metadata.namespace!] : []), p.metadata.name, `${Math.round(u.cpu)}m`, `${Math.round(u.memory / 1048576)}Mi`])]));
    return 0;
  }
  throw new Stop('error: unknown command. Use "kubectl top pods" or "kubectl top nodes".');
}

