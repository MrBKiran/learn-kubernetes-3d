// What every kubectl command shares: who is asking, in which namespace, and how
// the words on the command line name objects.

import type { Ctx } from '../core/shell';
import { ApiError } from './api';
import type { Args } from './args';
import { all, get, has } from './args';
import type { Cluster } from './cluster';
import { jsonpath, toJson, toYaml, wire } from './output';
import { ADMIN, must, userNamed, type User } from './rbac';
import { findResource, fullName, type Res } from './resources';
import { parseSelector, type Obj } from './util';

/** ~/.kube/config, kept as data. */
export interface Conf {
  current: string;
  clusters: { name: string; server: string }[];
  contexts: { name: string; cluster: string; user: string; namespace?: string }[];
  users: { name: string; who: User; token?: string }[];
}
export const freshConf = (): Conf => ({ current: 'kind-kind', clusters: [{ name: 'kind-kind', server: 'https://127.0.0.1:6443' }], contexts: [{ name: 'kind-kind', cluster: 'kind-kind', user: 'kind-kind' }], users: [{ name: 'kind-kind', who: ADMIN }] });

/** A line for the terminal that ends the command. */
export class Stop extends Error { constructor(message: string, public code = 1) { super(message.endsWith('\n') || !message ? message : `${message}\n`); } }

export interface Run {
  c: Cluster; conf: Conf; cx: Ctx; a: Args; argv: string[];
  user: User; ns: string; allNs: boolean;
}

export function makeRun(c: Cluster, conf: Conf, cx: Ctx, a: Args, argv: string[]): Run {
  const ctxName = get(a, 'context') ?? conf.current;
  const ctx = conf.contexts.find((x) => x.name === ctxName);
  if (!ctx) throw new Stop(get(a, 'context') ? `error: context "${ctxName}" does not exist` : 'error: current-context is not set');
  let user = conf.users.find((u) => u.name === ctx.user)?.who;
  if (!user) throw new Stop('error: You must be logged in to the server (Unauthorized)');
  const as = get(a, 'as');
  if (as) user = userNamed(as, all(a, 'as-group'));
  const ns = get(a, 'n', 'namespace') ?? ctx.namespace ?? 'default';
  return { c, conf, cx, a, argv, user, ns, allNs: has(a, 'A', 'all-namespaces') };
}

export function resource(r: Run, word: string): Res {
  const res = findResource(r.c.api.resources, word);
  if (!res) throw new Stop(`error: the server doesn't have a resource type "${word}"`);
  return res;
}

export interface Ref { res: Res; name?: string }

/** `pod web`, `pod/web deploy/api` or `deploy,svc`. */
export function refs(r: Run, words: string[]): Ref[] {
  if (!words.length) return [];
  if (words[0].includes('/')) return words.map((w) => { const [k, n] = w.split('/'); if (!n) throw new Stop('error: there is no need to specify a resource type as a separate argument when passing arguments in resource/name form (e.g. \'kubectl get resource/<resource_name>\' instead of \'kubectl get resource resource/<resource_name>\''); return { res: resource(r, k), name: n }; });
  const types = words[0].split(',').filter(Boolean).flatMap((t) => (t === 'all' ? ALL : [t])).map((t) => resource(r, t));
  if (words.length === 1) return types.map((res) => ({ res }));
  if (words.slice(1).some((w) => w.includes('/'))) throw new Stop('error: there is no need to specify a resource type as a separate argument when passing arguments in resource/name form (e.g. \'kubectl get resource/<resource_name>\' instead of \'kubectl get resource resource/<resource_name>\'');
  return types.flatMap((res) => words.slice(1).map((name) => ({ res, name })));
}
const ALL = ['pods', 'services', 'daemonsets', 'deployments', 'replicasets', 'statefulsets', 'horizontalpodautoscalers', 'cronjobs', 'jobs'];

export const nsOf = (r: Run, res: Res) => (res.namespaced ? r.ns : undefined);

export function fetch(r: Run, res: Res, name: string, verb = 'get'): Obj {
  must(r.c.api, r.user, verb, res, r.ns, name);
  return r.c.api.must(res.kind, nsOf(r, res), name);
}

export function list(r: Run, res: Res, verb = 'list'): Obj[] {
  must(r.c.api, r.user, verb, res, r.allNs ? undefined : r.ns);
  return filter(r, r.c.api.list(res.kind, r.allNs ? undefined : nsOf(r, res)));
}

/** -l and --field-selector */
export function filter(r: Run, items: Obj[]): Obj[] {
  const sel = get(r.a, 'l', 'selector');
  if (sel !== undefined) {
    const f = parseSelector(sel);
    if (typeof f === 'string') throw new Stop(`error: ${f}`);
    items = items.filter((o) => f(o.metadata.labels ?? {}));
  }
  const fields = get(r.a, 'field-selector');
  if (fields) for (const part of fields.split(',')) {
    const m = part.match(/^([\w.]+)\s*(!=|==|=)\s*(.*)$/);
    if (!m) throw new Stop(`error: invalid field selector: ${part}`);
    const [, path, op, want] = m;
    if (!['metadata.name', 'metadata.namespace', 'status.phase', 'spec.nodeName', 'type', 'involvedObject.name'].includes(path)) throw new Stop(`Error from server (BadRequest): Unable to find "/v1, Resource=pods" that match label selector "", field selector "${fields}": field label not supported: ${path}`);
    items = items.filter((o) => { const got = path.split('.').reduce((v: any, k) => v?.[k], o as any); return op === '!=' ? String(got ?? '') !== want : String(got ?? '') === want; });
  }
  return items;
}

export const shortName = (res: Res, o: Obj) => `${fullName(res)}/${o.metadata.name}`;
export const resOf = (r: Run, o: Obj) => r.c.api.resOf(o);

/** -o yaml, json, name, jsonpath and custom-columns. Returns false for tables. */
export function printAs(r: Run, objs: Obj[], single: boolean): boolean {
  const o = get(r.a, 'o', 'output');
  if (!o || o === 'wide') return false;
  const data = () => (single && objs.length === 1 ? wire(objs[0]) : { apiVersion: 'v1', items: objs.map(wire), kind: 'List', metadata: { resourceVersion: '' } });
  if (o === 'yaml') r.cx.out(toYaml(data()));
  else if (o === 'json') r.cx.out(toJson(data()));
  else if (o === 'name') r.cx.out(objs.map((x) => `${shortName(resOf(r, x), x)}\n`).join(''));
  else if (o.startsWith('jsonpath')) {
    const t = o.slice(o.indexOf('=') + 1);
    if (!o.includes('=') || !t) throw new Stop('error: template format specified but no template given');
    r.cx.out(jsonpath(t, data()));
  } else if (o.startsWith('custom-columns=')) {
    const cols = o.slice('custom-columns='.length).split(',').map((p) => { const i = p.indexOf(':'); if (i < 0) throw new Stop(`error: unexpected custom-columns spec: ${p}, expected <header>:<json-path-expr>`); return [p.slice(0, i), p.slice(i + 1).replace(/^\{?\.?/, '.').replace(/\}$/, '')]; });
    const rows = objs.map((x) => { const w = wire(x); return cols.map(([, path]) => jsonpath(`{${path}}`, w).trim().replace(/ /g, ',') || '<none>'); });
    const head = has(r.a, 'no-headers') ? [] : [cols.map((c) => c[0])];
    const width = cols.map((_, i) => Math.max(...[...head, ...rows].map((row) => row[i].length), 0));
    r.cx.out([...head, ...rows].map((row) => row.map((v, i) => (i === row.length - 1 ? v : v.padEnd(width[i] + 3))).join('') + '\n').join(''));
  } else throw new Stop(`error: unable to match a printer suitable for the output format "${o}", allowed formats are: custom-columns,custom-columns-file,go-template,go-template-file,json,jsonpath,jsonpath-as-json,jsonpath-file,name,template,templatefile,wide,yaml`);
  return true;
}

export const doing = (e: unknown, what: string) => (e instanceof ApiError ? e.line(what) : null);
