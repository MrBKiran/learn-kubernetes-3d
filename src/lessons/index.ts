// Lessons are loaded one module at a time, so the page opens quickly.

import type { LessonDef } from '../engine/script';

const modules: Record<string, () => Promise<{ lessons: Record<string, LessonDef> }>> = {
  zero: () => import('./zero'),
  start: () => import('./start'),
  architecture: () => import('./architecture'),
  objects: () => import('./objects'),
  pods: () => import('./pods'),
  workloads: () => import('./workloads'),
  networking: () => import('./networking'),
  config: () => import('./config'),
  storage: () => import('./storage'),
  scheduling: () => import('./scheduling'),
  scaling: () => import('./scaling'),
  security: () => import('./security'),
  operations: () => import('./operations'),
  extending: () => import('./extending'),
};

export async function loadLesson(module: string, id: string): Promise<LessonDef | undefined> {
  const load = modules[module];
  return load ? (await load()).lessons[id] : undefined;
}

export async function loadAll(): Promise<Record<string, LessonDef>> {
  const all = await Promise.all(Object.values(modules).map((m) => m()));
  return Object.assign({}, ...all.map((m) => m.lessons));
}
