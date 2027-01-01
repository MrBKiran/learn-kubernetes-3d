// -o yaml, -o json, -o jsonpath and the shape of what leaves the API.

import { stringify } from 'yaml';
import type { Obj } from './util';

/** kubectl lists the keys of an object in alphabetical order. */
export const sorted = (v: any): any => (Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => [k, sorted(v[k])])) : v);

/** The object as a client gets it: without what only this program needs. */
export function wire(o: Obj): any {
  const x = JSON.parse(JSON.stringify(o));
  if (x.status) { delete x.status.counted; delete x.status.indexes; delete x.status.history; delete x.status.checked; }
  if (x.kind === 'VolumeSnapshot') delete x.files;
  if (x.kind === 'HorizontalPodAutoscaler' && x.status?.currentMetrics) x.status.currentMetrics = x.status.currentMetrics.map((m: any) => ({ type: 'Resource', resource: { name: m.name, current: m.current === undefined ? {} : { averageUtilization: m.current } } }));
  return sorted(x);
}
export const toYaml = (x: unknown) => stringify(x, { indentSeq: false, lineWidth: 80, version: '1.1', defaultStringType: 'PLAIN', doubleQuotedAsJSON: true, nullStr: 'null' });
export const toJson = (x: unknown) => `${JSON.stringify(x, null, 4)}\n`;

/** kubectl's JSONPath: {.a.b}, {.items[*].x}, [0], [?(@.type=="Ready")], {range}…{end}, {"\n"}. */
export function jsonpath(template: string, data: unknown): string {
  const parts = template.match(/\{[^{}]*\}|[^{}]+/g) ?? [];
  let i = 0;
  const walk = (node: unknown, expr: string): unknown[] => {
    let cur: any[] = [node];
    let e = expr.replace(/^\$/, '').replace(/^@/, '');
    if (e && !e.startsWith('.') && !e.startsWith('[')) e = `.${e}`;
    const steps = e.match(/\.\.[\w-]+|\.(?:\\\.|[\w-]|\/)+|\.\*|\[[^\]]*\]/g) ?? [];
    for (const step of steps) {
      const next: any[] = [];
      for (const v of cur) {
        if (v === null || v === undefined) continue;
        if (step === '.*' || step === '[*]') next.push(...(Array.isArray(v) ? v : Object.values(v)));
        else if (step.startsWith('..')) { const key = step.slice(2); const deep = (x: any) => { if (!x || typeof x !== 'object') return; if (key in x) next.push(x[key]); Object.values(x).forEach(deep); }; deep(v); }
        else if (step.startsWith('.')) { const key = step.slice(1).replace(/\\\./g, '.'); if (v[key] !== undefined) next.push(v[key]); }
        else {
          const inner = step.slice(1, -1);
          const f = inner.match(/^\?\(@\.([\w.-]+)\s*(==|!=)\s*["']?([^"']*)["']?\)$/);
          if (f) next.push(...(v as any[]).filter((x) => { const got = f[1].split('.').reduce((a: any, k) => a?.[k], x); return f[2] === '==' ? String(got) === f[3] : String(got) !== f[3]; }));
          else if (/^['"]/.test(inner)) { const key = inner.slice(1, -1); if (v[key] !== undefined) next.push(v[key]); }
          else if (inner.includes(':')) { const [a, b] = inner.split(':'); next.push(...(v as any[]).slice(a ? +a : 0, b ? +b : undefined)); }
          else { const n = +inner; const item = (v as any[])[n < 0 ? (v as any[]).length + n : n]; if (item !== undefined) next.push(item); }
        }
      }
      cur = next;
    }
    return cur;
  };
  const text = (v: unknown) => (typeof v === 'object' ? JSON.stringify(v) : String(v));
  const run = (dot: unknown, skip: boolean): string => {
    let out = '';
    while (i < parts.length) {
      const p = parts[i++];
      if (!p.startsWith('{')) { if (!skip) out += p; continue; }
      const e = p.slice(1, -1).trim();
      if (e === 'end') return out;
      if (e.startsWith('range ')) {
        const items = skip ? [] : walk(dot, e.slice(6).trim());
        const start = i;
        if (!items.length) run(dot, true);
        for (const item of items) { i = start; out += run(item, false); }
        continue;
      }
      if (skip) continue;
      if (/^".*"$/.test(e)) out += e.slice(1, -1).replace(/\\n/g, '\n').replace(/\\t/g, '\t');
      else out += walk(dot, e).map(text).join(' ');
    }
    return out;
  };
  const t = template.includes('{') ? template : `{${template}}`;
  if (t !== template) { return walk(data, template).map(text).join(' '); }
  return run(data, false);
}
