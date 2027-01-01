import { useSyncExternalStore } from 'react';
import course from '../curriculum.json';

export interface Progress { done: Record<string, number>; at: Record<string, number>; /** tasks finished in each lab */ labs: Record<string, number>; last: string; theme: 'day' | 'night'; }
const KEY = 'kube-harbour';

const read = (): Progress => {
  const theme = (document.documentElement.dataset.theme as Progress['theme']) || 'day';
  const empty: Progress = { done: {}, at: {}, labs: {}, last: '', theme };
  try { return { ...empty, ...JSON.parse(localStorage.getItem(KEY) || '{}'), theme }; } catch { return empty; }
};

let state = read();
const subs = new Set<() => void>();
const save = (next: Partial<Progress>) => {
  state = { ...state, ...next };
  // Private windows can refuse storage; the course still works, it just forgets.
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* nothing to do */ }
  subs.forEach((f) => f());
};

export const useProgress = () => useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => state, () => state);

export const visit = (id: string, step: number) => { if (state.last !== id || state.at[id] !== step) save({ last: id, at: { ...state.at, [id]: step } }); };
export const finish = (id: string) => { if (!state.done[id]) save({ done: { ...state.done, [id]: 1 } }); };
export const saveLab = (id: string, tasks: number) => { if (state.labs[id] !== tasks) save({ labs: { ...state.labs, [id]: tasks } }); };
export const forget = () => save({ done: {}, at: {}, labs: {}, last: '' });
export const setTheme = (theme: Progress['theme']) => { document.documentElement.dataset.theme = theme; save({ theme }); };

export interface LessonInfo { id: string; title: string; docs: string[]; module: string; moduleTitle: string; level: string; n: number; }
export const LESSONS: LessonInfo[] = course.modules.flatMap((m) => m.lessons.map((l) => ({ ...l, module: m.id, moduleTitle: m.title, level: m.level, n: 0 }))).map((l, i) => ({ ...l, n: i + 1 }));
export const byId = new Map(LESSONS.map((l) => [l.id, l]));

/** The lesson to offer next: the one left open, or the first unfinished one after it. */
export function nextUp(p: Progress): LessonInfo {
  const last = byId.get(p.last);
  if (last && !p.done[last.id]) return last;
  return LESSONS.find((l) => l.n > (last?.n ?? 0) && !p.done[l.id]) ?? LESSONS.find((l) => !p.done[l.id]) ?? LESSONS[0];
}
