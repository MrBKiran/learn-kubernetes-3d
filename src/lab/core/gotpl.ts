// The part of Go's text/template that `--format` needs: fields, json, range,
// if, index, len, println, join, upper, lower, slice, and `table` headings.

type Any = unknown;
const get = (o: Any, path: string[]): Any => { let v = o; for (const k of path) { if (v === null || v === undefined || typeof v !== 'object') throw new Error(`can't evaluate field ${k}`); if (!(k in (v as object))) throw new Error(`map has no entry for key "${k}"`); v = (v as Record<string, Any>)[k]; } return v; };
export const show = (v: Any): string => (v === null || v === undefined ? '<no value>' : Array.isArray(v) ? `[${v.map(show).join(' ')}]` : typeof v === 'object' ? `map[${Object.entries(v as object).map(([k, x]) => `${k}:${show(x)}`).join(' ')}]` : String(v));
const truthy = (v: Any) => !(v === null || v === undefined || v === false || v === 0 || v === '' || (Array.isArray(v) && !v.length) || (typeof v === 'object' && v !== null && !Array.isArray(v) && !Object.keys(v).length));

const words = (s: string) => s.match(/"(?:\\.|[^"\\])*"|\([^)]*\)(?:\.[\w.]+)?|[^\s|]+|\|/g) ?? [];

function term(t: string, dot: Any, vars: Record<string, Any>, root: Any): Any {
  if (t.startsWith('"')) return JSON.parse(t);
  if (t.startsWith("(")) { const m = t.match(/^\((.*)\)((?:\.\w+)*)$/)!; return get(run(m[1], dot, vars, root), m[2].split(".").filter(Boolean)); }
  if (/^-?\d+$/.test(t)) return +t;
  if (t === 'true' || t === 'false') return t === 'true';
  if (t === '.') return dot;
  if (t.startsWith('$')) { const [n, ...rest] = t.split('.'); return get(n === '$' ? root : vars[n], rest); }
  if (t.startsWith('.')) return get(dot, t.slice(1).split('.'));
  throw new Error(`function "${t}" not defined`);
}
function call(name: string, a: Any[]): Any {
  switch (name) {
    case 'json': return JSON.stringify(a[0]);
    case 'len': return Array.isArray(a[0]) || typeof a[0] === 'string' ? a[0].length : Object.keys((a[0] as object) ?? {}).length;
    case 'println': return `${a.map(show).join(' ')}\n`;
    case 'print': return a.map(show).join('');
    case 'join': return (a[0] as Any[]).map(show).join(String(a[1]));
    case 'upper': return show(a[0]).toUpperCase();
    case 'lower': return show(a[0]).toLowerCase();
    case 'title': return show(a[0]).replace(/\b\w/g, (c) => c.toUpperCase());
    case 'slice': return (a[0] as string).slice(a[1] as number, a[2] as number | undefined);
    case 'index': return a.slice(1).reduce<Any>((v, k) => (v as Record<string, Any>)?.[k as string], a[0]);
    case 'eq': return a.slice(1).some((x) => x === a[0]);
    case 'ne': return a[0] !== a[1];
    case 'not': return !truthy(a[0]);
    case 'and': return a.find((x) => !truthy(x)) ?? a[a.length - 1];
    case 'or': return a.find(truthy) ?? a[a.length - 1];
    default: throw new Error(`function "${name}" not defined`);
  }
}
const FUNCS = new Set(['json', 'len', 'println', 'print', 'join', 'upper', 'lower', 'title', 'slice', 'index', 'eq', 'ne', 'not', 'and', 'or']);
function run(src: string, dot: Any, vars: Record<string, Any>, root: Any): Any {
  let piped: Any[] = []; let out: Any = '';
  const parts: string[][] = [[]];
  for (const w of words(src)) if (w === '|') parts.push([]); else parts[parts.length - 1].push(w);
  for (const p of parts) { if (FUNCS.has(p[0])) out = call(p[0], [...p.slice(1).map((t) => term(t, dot, vars, root)), ...piped]); else if (/^[a-z]\w*$/i.test(p[0] ?? '')) throw new Error(`function "${p[0]}" not defined`); else out = term(p[0], dot, vars, root); piped = [out]; }
  return out;
}

export class TemplateTrouble extends Error {}

export function gotpl(src: string, data: Any): string {
  const toks = src.replace(/\\t/g, '\t').replace(/\\n/g, '\n').split(/(\{\{-?.*?-?\}\})/s);
  let i = 0;
  const block = (dot: Any, vars: Record<string, Any>, live: boolean): [string, string] => {
    let out = '';
    while (i < toks.length) {
      const t = toks[i++];
      if (!t.startsWith('{{')) { if (live) out += t; continue; }
      const c = t.replace(/^\{\{-?\s*|\s*-?\}\}$/g, '');
      if (c === 'end' || c === 'else') return [out, c];
      const m = c.match(/^(range|if|with)\s+(.*)$/s);
      if (!m) { if (live) out += show(run(c, dot, vars, data)); continue; }
      const v = m[2].match(/^(\$\w+)(?:\s*,\s*(\$\w+))?\s*:=\s*(.*)$/s);
      const val = live ? run(v ? v[3] : m[2], dot, vars, data) : null;
      const start = i;
      if (m[1] === 'range') {
        const items = Array.isArray(val) ? val.map((x, k) => [k, x] as const) : Object.entries((val as object) ?? {});
        let end = '';
        for (const [k, x] of items) { i = start; const scope = v ? { ...vars, ...(v[2] ? { [v[1]]: k, [v[2]]: x } : { [v[1]]: x }) } : vars; let s: string; [s, end] = block(x, scope, live); out += s; }
        if (!items.length) { i = start; [, end] = block(null, vars, false); if (end === 'else') out += block(dot, vars, live)[0]; } else if (end === 'else') block(dot, vars, false);
      } else {
        const yes = live && truthy(val);
        const [a, end] = block(m[1] === 'with' ? val : dot, vars, yes); if (yes) out += a;
        if (end === 'else') { const [b] = block(dot, vars, live && !yes); if (live && !yes) out += b; }
      }
    }
    return [out, ''];
  };
  try { return block(data, {}, true)[0]; } catch (e) { throw new TemplateTrouble(e instanceof Error ? e.message : String(e)); }
}
