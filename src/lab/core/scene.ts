// Turns the state of a lab into a scene: things that are new drop in, things
// that are gone sink away, and what changed moves from its old look to the new.

import type { Kit, LessonDef, Props, Script, View } from '../../engine/script';
import type { SceneEvent, Thing } from './lab';

const shape = (t: Thing) => JSON.stringify([t.kind, t.opts, t.from, t.to]);

export function between(before: Thing[], after: Thing[], events: SceneEvent[], view: View): LessonDef {
  const old = new Map(before.map((t) => [t.id, t])); const now = new Map(after.map((t) => [t.id, t]));
  // A thing whose size or label changes is built twice: the old one is swapped for the new one.
  const swapped = new Set(after.filter((t) => old.has(t.id) && shape(old.get(t.id)!) !== shape(t)).map((t) => t.id));
  const gone = before.filter((t) => !now.has(t.id)); const list: { t: Thing; id: string; hidden: boolean }[] = [];
  for (const t of after) list.push({ t: swapped.has(t.id) || !old.has(t.id) ? t : { ...t, at: old.get(t.id)!.at, state: { ...clear(t), ...old.get(t.id)!.state } }, id: t.id, hidden: swapped.has(t.id) || !old.has(t.id) });
  for (const t of gone) list.push({ t, id: t.id, hidden: false });
  const known = new Set(list.map((x) => x.id)); const parent = (t: Thing) => t.opts?.in as string | undefined;
  const deep = (t: Thing): number => { const p = parent(t); const q = p ? now.get(p) ?? old.get(p) : undefined; return q ? 1 + deep(q) : 0; };
  const usable = list.filter(({ t }) => { const p = parent(t); return (!p || known.has(p)) && (!t.from || known.has(t.from)) && (!t.to || known.has(t.to)); }).sort((a, b) => deep(a.t) - deep(b.t) || +(a.t.kind === 'wire') - +(b.t.kind === 'wire'));
  const ids = new Set(usable.map((x) => x.id));
  const scene = (k: Kit) => {
    for (const { t, id, hidden } of usable) {
      const o = { ...t.opts, ...t.state, at: t.at, hidden } as Record<string, unknown>; if (t.kind === 'wire') { o.from = [t.from, 'top']; o.to = [t.to, 'top']; }
      k.add(t.kind, id, o as never);
    }
  };
  const run = (s: Script) => {
    let n = 0;
    for (const { t, id } of usable) {
      const z = now.get(id); const a = old.get(id);
      if (!z) { s.set(id, { tag: '' }, { at: 0, dur: 0 }); if (!parent(t) || now.has(parent(t)!)) { if (t.kind !== 'wire' && t.kind !== 'zone' && t.kind !== 'host' && !parent(t)) s.move(id, { y: t.at[1] - 0.5 }, { at: 0.05, dur: 0.45 }); s.hide(id, { at: 0.05, dur: 0.45 }); } continue; }
      if (swapped.has(id)) { s.set(id, { s: 1, x: z.at[0], y: z.at[1], z: z.at[2] }, { at: 0, dur: 0 }); continue; }
      if (!a) { if (parent(z) && !old.has(parent(z)!)) { s.set(id, { s: (z.state?.s as number) ?? 1 }, { at: 0, dur: 0 }); continue; } const big = ['zone', 'host', 'wire'].includes(z.kind); s.show(id, big ? { at: 0.1 } : { from: 'drop', at: 0.15 + Math.min(n++, 8) * 0.09, dur: 0.6 }); continue; }
      const [x, y, q] = z.at; const p = a.at; if (x !== p[0] || y !== p[1] || q !== p[2]) s.move(id, [x, y, q], { at: 0, dur: 0.7 });
      const want = { ...clear(a), ...z.state }; const was = { ...clear(z), ...a.state } as Record<string, unknown>; const diff = Object.fromEntries(Object.entries(want).filter(([k, v]) => was[k] !== v)) as Partial<Props>;
      if (Object.keys(diff).length) s.set(id, diff, { at: 0.1, dur: 0.45 });
    }
    let at = 0.45; for (const e of events) { if (!ids.has(e.send[0]) || !ids.has(e.send[1]) || e.send[0] === e.send[1]) continue; s.send(e.send, { at, label: e.label, color: e.color ?? 'yellow', shape: e.shape ?? 'ball', blocked: !!e.blocked, dur: 1.15 }); at += 0.28; }
  };
  return { summary: '', view, scene, steps: [{ title: '', text: '', run }], check: { q: '', options: [], answer: 0, why: '' } };
}
/** The neutral value of everything another version of this thing sets. */
const clear = (t: Thing): Partial<Props> => { const o: Record<string, unknown> = {}; for (const k of Object.keys(t.state ?? {})) o[k] = k === 'o' ? 1 : k === 'tone' ? 'plain' : ['text', 'sub', 'tag', 'color'].includes(k) ? '' : k === 'lamp' ? 'steel' : 0; return o as Partial<Props>; };
