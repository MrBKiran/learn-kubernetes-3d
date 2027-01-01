// A short way to write a lesson, and the places things usually stand: the
// control plane's tower on the left, node barges in a row, Pods in slots on deck.

import type { CodeBlock, Kit, LessonDef, Script, V3, View } from '../engine/script';

export { file, sh } from '../engine/script';

/** [title, text, code, what happens in the scene, camera] */
export type Step = [string, string, (CodeBlock | null)?, ((s: Script) => void)?, View?];
export interface Short {
  summary: string;
  view?: View;
  scene: (k: Kit) => void;
  steps: Step[];
  keep?: [string, string][];
  /** question, three options, which is right (from 0), why */
  q: [string, string[], number, string];
}
export const lesson = (l: Short): LessonDef => ({
  summary: l.summary,
  view: l.view,
  scene: l.scene,
  steps: l.steps.map(([title, text, code, run, view]) => ({ title, text, ...(code ? { code } : {}), ...(run ? { run } : {}), ...(view ? { view } : {}) })),
  ...(l.keep ? { keep: l.keep } : {}),
  check: { q: l.q[0], options: l.q[1], answer: l.q[2], why: l.q[3] },
});

export const TOWER: V3 = [-6.6, 0, -0.2];
export const NODE1: V3 = [-1.8, 0, 0];
export const NODE2: V3 = [4, 0, 0];

/** Places on a deck, three to a row. */
export const slot = (i: number): V3 => [((i % 3) - 1) * 1.6, 0, Math.floor(i / 3) * 1.45 - 0.7];

/** Two worker nodes, and the control plane if asked for. */
export function harbour(k: Kit, o: { tower?: boolean; one?: boolean; w?: number } = {}) {
  if (o.tower !== false) k.tower('cp', { at: TOWER });
  k.node('n1', 'node 1', { at: o.one ? [0, 0, 0] : NODE1, w: o.w ?? 5.2 });
  if (!o.one) k.node('n2', 'node 2', { at: NODE2, w: o.w ?? 5.2 });
}

/** A Pod in a slot of a node. */
export const onDeck = (k: Kit, id: string, text: string, node: string, i: number, o: Record<string, unknown> = {}) => k.pod(id, text, { in: node, at: slot(i), ...o });
