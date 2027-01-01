// Small helpers shared by the pretend cluster.

export type Obj = { apiVersion?: string; kind: string; metadata: Meta; spec?: any; status?: any; data?: any; stringData?: any; type?: string; [k: string]: any };
export interface Owner { apiVersion: string; kind: string; name: string; uid: string; controller?: boolean; blockOwnerDeletion?: boolean }
export interface Meta {
  name: string; namespace?: string; generateName?: string; uid?: string; resourceVersion?: string; creationTimestamp?: string; generation?: number;
  labels?: Record<string, string>; annotations?: Record<string, string>; ownerReferences?: Owner[]; finalizers?: string[];
  deletionTimestamp?: string; deletionGracePeriodSeconds?: number;
}

export const copy = <T>(x: T): T => (x === undefined ? x : JSON.parse(JSON.stringify(x)));

/** kube's alphabet for generated names: no vowels, so no words happen by accident */
const SAFE = 'bcdfghjklmnpqrstvwxz2456789';
export class Random {
  constructor(private seed = 7) {}
  next() { this.seed = (this.seed * 48271) % 2147483647; return this.seed / 2147483647; }
  int(n: number) { return Math.floor(this.next() * n); }
  name(n = 5) { let s = ''; for (let i = 0; i < n; i++) s += SAFE[this.int(SAFE.length)]; return s; }
  hex(n: number) { let s = ''; for (let i = 0; i < n; i++) s += '0123456789abcdef'[this.int(16)]; return s; }
  uid() { return `${this.hex(8)}-${this.hex(4)}-4${this.hex(3)}-9${this.hex(3)}-${this.hex(12)}`; }
}

/** A short stable hash of a value, used for pod-template-hash */
export function hashOf(x: unknown, n = 10): string {
  const s = stable(x); let h1 = 2166136261; let h2 = 5381;
  for (let i = 0; i < s.length; i++) { h1 = Math.imul(h1 ^ s.charCodeAt(i), 16777619) >>> 0; h2 = (Math.imul(h2, 33) + s.charCodeAt(i)) >>> 0; }
  let out = ''; let v = h1; for (let i = 0; i < n; i++) { if (i === 6) v = h2; out += SAFE[v % SAFE.length]; v = Math.floor(v / SAFE.length) + (i < 6 ? 0 : 7); }
  return out;
}
export const stable = (x: unknown): string => {
  if (Array.isArray(x)) return `[${x.map(stable).join(',')}]`;
  if (x && typeof x === 'object') return `{${Object.keys(x as object).filter((k) => (x as any)[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${stable((x as any)[k])}`).join(',')}}`;
  return JSON.stringify(x) ?? 'null';
};
export const sameJSON = (a: unknown, b: unknown) => stable(a) === stable(b);

export const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z');
/** "Fri, 01 Jan 2027 08:04:20 +0000" */
export const rfc1123 = (t: string | number | undefined) => (t === undefined ? '<unknown>' : new Date(t).toUTCString().replace('GMT', '+0000'));

/** The way kubectl writes an age. */
export function age(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 120) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 10) return s % 60 ? `${m}m${s % 60}s` : `${m}m`;
  if (m < 180) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 8) return m % 60 ? `${h}h${m % 60}m` : `${h}h`;
  if (h < 48) return `${h}h`;
  const d = Math.floor(h / 24);
  if (d < 8) return h % 24 ? `${d}d${h % 24}h` : `${d}d`;
  return `${d}d`;
}

/** "250m", "1", "0.5" to millicores */
export function cpu(v: unknown): number {
  if (v === undefined || v === null || v === '') return 0;
  const s = String(v);
  return s.endsWith('m') ? parseFloat(s) : parseFloat(s) * 1000;
}
/** "64Mi", "1G", "128974848" to bytes */
export function bytes(v: unknown): number {
  if (v === undefined || v === null || v === '') return 0;
  const m = String(v).match(/^([\d.]+)\s*([A-Za-z]*)$/);
  if (!m) return NaN;
  const unit: Record<string, number> = { '': 1, k: 1e3, M: 1e6, G: 1e9, T: 1e12, Ki: 1024, Mi: 1024 ** 2, Gi: 1024 ** 3, Ti: 1024 ** 4, m: 0.001 };
  return parseFloat(m[1]) * (unit[m[2]] ?? NaN);
}
export const fmtCpu = (m: number) => (m % 1000 === 0 ? String(m / 1000) : `${Math.round(m)}m`);
export function fmtBytes(b: number): string {
  if (!b) return '0';
  for (const [u, n] of [['Gi', 1024 ** 3], ['Mi', 1024 ** 2], ['Ki', 1024]] as const) if (b % n === 0) return `${b / n}${u}`;
  return String(b);
}

/** Label selector: {matchLabels, matchExpressions} */
export function selects(selector: any, labels: Record<string, string> = {}): boolean {
  if (!selector) return false;
  for (const [k, v] of Object.entries(selector.matchLabels ?? {})) if (labels[k] !== v) return false;
  for (const e of selector.matchExpressions ?? []) {
    const has = e.key in labels; const v = labels[e.key];
    if (e.operator === 'In' && !(has && e.values.includes(v))) return false;
    if (e.operator === 'NotIn' && has && e.values.includes(v)) return false;
    if (e.operator === 'Exists' && !has) return false;
    if (e.operator === 'DoesNotExist' && has) return false;
    if (e.operator === 'Gt' && !(has && +v > +e.values[0])) return false;
    if (e.operator === 'Lt' && !(has && +v < +e.values[0])) return false;
  }
  return true;
}
/** "app=web,tier!=db,env in (a,b),!gone" */
export function parseSelector(text: string): ((labels: Record<string, string>) => boolean) | string {
  const parts = text.match(/[^,(]+(\([^)]*\))?/g)?.map((x) => x.trim()).filter(Boolean) ?? [];
  const tests: ((l: Record<string, string>) => boolean)[] = [];
  for (const p of parts) {
    let m: RegExpMatchArray | null;
    if ((m = p.match(/^([\w./-]+)\s+(in|notin)\s+\(([^)]*)\)$/))) { const [, k, op, list] = m; const vals = list.split(',').map((x) => x.trim()); tests.push(op === 'in' ? (l) => k in l && vals.includes(l[k]) : (l) => !(k in l) || !vals.includes(l[k])); }
    else if ((m = p.match(/^([\w./-]+)\s*(==|=|!=)\s*([\w./-]*)$/))) { const [, k, op, v] = m; tests.push(op === '!=' ? (l) => l[k] !== v : (l) => l[k] === v); }
    else if ((m = p.match(/^!([\w./-]+)$/))) { const k = m[1]; tests.push((l) => !(k in l)); }
    else if ((m = p.match(/^([\w./-]+)$/))) { const k = m[1]; tests.push((l) => k in l); }
    else return `error: unable to parse requirement: ${p}`;
  }
  return (l) => tests.every((t) => t(l));
}
export const selectorText = (selector: any): string => {
  if (!selector) return '<none>';
  if (!selector.matchLabels && !selector.matchExpressions) { const e = Object.entries(selector); return e.length ? e.map(([k, v]) => `${k}=${v}`).join(',') : '<none>'; }
  const out = Object.entries(selector.matchLabels ?? {}).map(([k, v]) => `${k}=${v}`);
  for (const e of selector.matchExpressions ?? []) out.push(e.operator === 'Exists' ? e.key : e.operator === 'DoesNotExist' ? `!${e.key}` : `${e.key} ${e.operator.toLowerCase()} (${e.values.join(',')})`);
  return out.length ? out.join(',') : '<none>';
};

/** A word that a Kubernetes name may be */
export const DNS_SUB = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?(\.[a-z0-9]([-a-z0-9]*[a-z0-9])?)*$/;
export const b64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));
export const unb64 = (s: string) => { try { return new TextDecoder().decode(Uint8Array.from(atob(s), (c) => c.charCodeAt(0))); } catch { return s; } };

/** Columns the way kubectl pads them: three spaces between. */
export function table(rows: string[][], gap = 3): string {
  const w: number[] = [];
  for (const row of rows) row.forEach((c, i) => { w[i] = Math.max(w[i] ?? 0, c.length); });
  return rows.map((row) => row.map((c, i) => (i === row.length - 1 ? c : c.padEnd(w[i] + gap))).join('').replace(/\s+$/, '') + '\n').join('');
}
