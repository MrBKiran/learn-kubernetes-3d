// Labs load one module at a time, like the lessons.

import course from '../curriculum.json';
import type { LabDef } from '../lab/core/lab';
import type { KubeSim } from '../lab/k8s';
import { LABS, moduleOf } from './list';

/** A lab for a lesson takes its title and its documentation from the lesson. */
export type Lab = Omit<LabDef<KubeSim>, 'title' | 'docs'> & { title?: string; docs?: string[] };
type Bundle = { labs: Lab[] };
const modules: Record<string, () => Promise<Bundle>> = {
  free: () => import('./free'),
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
const lessons = new Map(course.modules.flatMap((m) => m.lessons.map((l) => [l.id, l] as const)));
const whole = (l: Lab): LabDef<KubeSim> => ({ ...l, title: l.title ?? lessons.get(l.id)!.title, docs: l.docs ?? lessons.get(l.id)!.docs });

export async function loadLab(id: string): Promise<LabDef<KubeSim>> {
  const lab = (await modules[moduleOf(id)]()).labs.find((l) => l.id === id);
  if (!lab) throw new Error(`no lab called ${id}`);
  return whole(lab);
}
export async function loadLabs(): Promise<Record<string, LabDef<KubeSim>[]>> {
  return Object.fromEntries(await Promise.all(Object.keys(LABS).map(async (m) => [m, (await modules[m]()).labs.map(whole)] as const)));
}
