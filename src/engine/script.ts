// The data model of a lesson. Nothing here touches WebGL, so a lesson can be
// folded, checked and timed without drawing it.
//
// A lesson creates actors with `Kit`, then each step records timed changes with
// `Script`. `compile` turns that into the state before and after every step.

import { paint } from './theme';

export type V3 = [number, number, number];
export type Tone = 'plain' | 'good' | 'bad' | 'warn' | 'info';

export interface Props {
  x: number; y: number; z: number;
  ry: number; rx: number;
  /** overall size; 0 hides the actor */
  s: number;
  /** opacity of a visible actor */
  o: number;
  /** 0..1 emissive boost */
  glow: number;
  /** 0..1 fade towards the background */
  dim: number;
  /** kind specific: fill level, bar length, wire growth */
  v: number;
  /** 1 while a process runs */
  spin: number;
  /** kind specific: highlighted line of a document */
  hl: number;
  color: string;
  lamp: string;
  text: string;
  sub: string;
  tag: string;
  tone: Tone;
}

export const DEFAULTS: Props = {
  x: 0, y: 0, z: 0, ry: 0, rx: 0, s: 1, o: 1, glow: 0, dim: 0, v: 1, spin: 0, hl: -1,
  color: '', lamp: '', text: '', sub: '', tag: '', tone: 'plain',
};

export type Ease = 'inout' | 'out' | 'in' | 'back' | 'linear' | 'bounce';

export interface Opts {
  /** corrugated width, height and depth, in scene units */
  w?: number; h?: number; d?: number;
  paint?: string;
  [key: string]: unknown;
}

export interface ActorSpec { id: string; kind: string; opts: Opts; init: Props; }

export type End = string | [string, string] | V3;

export interface Flow {
  path: End[];
  label?: string;
  color: string;
  t0: number;
  dur: number;
  loop: boolean;
  /** number of parcels on a looping path */
  count: number;
  size: number;
  shape: 'ball' | 'box' | 'sheet';
  /** stops at the last point, turns red and falls */
  blocked: boolean;
  /** height of the arc between two ends; 0 is a straight line */
  arc: number;
  tone: Tone;
}

export interface Track { id: string; prop: keyof Props; from: number | string; to: number | string; t0: number; t1: number; ease: Ease; }

export interface View {
  /** degrees around the scene, 0 looks from the front */
  az?: number;
  /** degrees above the ground */
  el?: number;
  /** above 1 moves closer than the automatic framing */
  zoom?: number;
  /** frame only these actors and fade the rest back */
  focus?: string[];
  /** frame only these actors without fading the rest */
  frame?: string[];
}

export interface CodeBlock {
  /** 'sh' shows prompts; anything else is a file name */
  file: string;
  lines: string[];
  /** 1-based line numbers to highlight */
  hl: number[];
}

export interface StepDef {
  title: string;
  text: string;
  code?: CodeBlock;
  /** what the terminal prints */
  out?: string;
  view?: View;
  run?: (s: Script) => void;
}

export interface Check { q: string; options: string[]; answer: number; why: string; }

export interface LessonDef {
  summary: string;
  view?: View;
  scene: (k: Kit) => void;
  steps: StepDef[];
  /** the commands or lines worth keeping, with what each does */
  keep?: [string, string][];
  check: Check;
}

/** A shell block. Lines starting with "> " are continuations, "# " comments. */
export const sh = (text: string, ...hl: number[]): CodeBlock => ({ file: 'sh', lines: text.trim().split('\n'), hl });
export const file = (name: string, text: string, ...hl: number[]): CodeBlock => ({ file: name, lines: text.replace(/^\n|\s+$/g, '').split('\n'), hl });

interface Where {
  at?: V3; ry?: number; hidden?: boolean; tag?: string; tone?: Tone; o?: number;
  /** the actor this one sits inside; `at` is then relative to it and both move together */
  in?: string;
  /** hang the caption on the front face instead of above */
  tagAt?: 'top' | 'front';
}
type ActorOpts = Opts & Where & Partial<Pick<Props, 'v' | 'spin' | 'hl' | 'glow' | 'text' | 'sub' | 'lamp' | 's' | 'rx'>>;

export class Kit {
  specs: ActorSpec[] = [];

  add(kind: string, id: string, opts: ActorOpts = {}): string {
    if (this.specs.some((a) => a.id === id)) throw new Error(`duplicate actor ${id}`);
    if (opts.in && !this.specs.some((a) => a.id === opts.in)) throw new Error(`${id} sits in ${opts.in}, which does not exist yet`);
    const { at = [0, 0, 0], hidden, ...rest } = opts;
    const init: Props = { ...DEFAULTS, x: at[0], y: at[1], z: at[2] };
    for (const key of ['ry', 'rx', 'v', 'spin', 'hl', 'glow', 'text', 'sub', 'lamp', 'tag', 'tone', 'o', 's'] as const) {
      if (rest[key] !== undefined) (init as unknown as Record<string, unknown>)[key] = rest[key];
    }
    if (rest.paint) init.color = paint(rest.paint);
    if (rest.lamp) init.lamp = paint(rest.lamp);
    if (hidden) init.s = 0;
    this.specs.push({ id, kind, opts: { ...rest, shownScale: rest.s ?? 1 }, init });
    return id;
  }

  // Shorthands. Sizes are in scene units; a container is about 3.2 wide.
  /** A node: a barge, 5.4 wide. Its deck is at height 0. */
  node(id: string, text: string, o: ActorOpts = {}) { return this.add('ship', id, { paint: 'steel', text, ...o }); }
  /** A Pod, 1.35 wide. `boxes` is the number of containers in it. */
  pod(id: string, text: string, o: ActorOpts & { boxes?: number } = {}) { return this.add('pod', id, { paint: 'blue', text, lamp: 'green', ...o }); }
  /** A Service. */
  beacon(id: string, text: string, o: ActorOpts = {}) { return this.add('beacon', id, { text, paint: 'yellow', ...o }); }
  /** The control plane. */
  tower(id: string, o: ActorOpts = {}) { return this.add('tower', id, { text: 'control plane', paint: 'blue', ...o }); }
  container(id: string, o: ActorOpts = {}) { return this.add('container', id, { paint: 'red', text: id, lamp: 'steel', ...o }); }
  /** A container with its image as a slab on the floor and one process, `id.p`, standing on it. */
  app(id: string, o: ActorOpts & { proc?: string; pid?: string; image?: string } = {}) {
    const { proc, pid, image, ...rest } = o;
    const w = rest.w ?? 3.2; const d = rest.d ?? 1.9;
    this.container(id, rest);
    this.layer(`${id}.i`, image ?? '', { in: id, at: [0, 0.12, 0], w: w - 0.4, d: d - 0.45, h: 0.3 });
    if (proc !== undefined) this.process(`${id}.p`, proc, { in: id, at: [0, 0.44, -0.2], w: Math.min(1.5, w - 0.8), h: 0.6, sub: pid ?? '' });
    return id;
  }
  layer(id: string, text: string, o: ActorOpts = {}) { return this.add('layer', id, { paint: 'blue', text, ...o }); }
  process(id: string, text: string, o: ActorOpts = {}) { return this.add('process', id, { text, ...o }); }
  host(id: string, text: string, o: ActorOpts = {}) { return this.add('host', id, { paint: 'steel', text, ...o }); }
  block(id: string, text: string, o: ActorOpts = {}) { return this.add('block', id, { paint: 'white', text, ...o }); }
  daemon(id: string, o: ActorOpts = {}) { return this.add('daemon', id, { text: 'kubelet', paint: 'yellow', ...o }); }
  terminal(id: string, o: ActorOpts = {}) { return this.add('terminal', id, { ...o }); }
  browser(id: string, o: ActorOpts = {}) { return this.add('browser', id, { ...o }); }
  registry(id: string, text: string, o: ActorOpts = {}) { return this.add('registry', id, { text, paint: 'blue', ...o }); }
  drum(id: string, text: string, o: ActorOpts = {}) { return this.add('drum', id, { text, paint: 'green', ...o }); }
  folder(id: string, text: string, o: ActorOpts = {}) { return this.add('folder', id, { text, paint: 'sand', ...o }); }
  file(id: string, text: string, o: ActorOpts = {}) { return this.add('file', id, { text, paint: 'white', ...o }); }
  doc(id: string, title: string, lines: string, o: ActorOpts = {}) { return this.add('doc', id, { title, text: lines, ...o }); }
  cube(id: string, o: ActorOpts = {}) { return this.add('cube', id, { paint: 'yellow', ...o }); }
  port(id: string, text: string, o: ActorOpts = {}) { return this.add('port', id, { text, paint: 'yellow', ...o }); }
  bridge(id: string, text: string, o: ActorOpts = {}) { return this.add('bridge', id, { text, paint: 'slate', ...o }); }
  zone(id: string, text: string, o: ActorOpts = {}) { return this.add('zone', id, { text, paint: 'sky', ...o }); }
  wall(id: string, text: string, o: ActorOpts = {}) { return this.add('wall', id, { text, paint: 'sky', ...o }); }
  gauge(id: string, text: string, o: ActorOpts = {}) { return this.add('gauge', id, { text, paint: 'green', v: 0, ...o }); }
  bar(id: string, text: string, o: ActorOpts = {}) { return this.add('bar', id, { text, paint: 'blue', v: 0, ...o }); }
  icon(id: string, shape: string, o: ActorOpts = {}) { return this.add('icon', id, { shape, paint: 'yellow', ...o }); }
  server(id: string, text: string, o: ActorOpts = {}) { return this.add('server', id, { text, paint: 'slate', ...o }); }
  chip(id: string, text: string, o: ActorOpts = {}) { return this.add('chip', id, { text, paint: 'green', ...o }); }
  agent(id: string, text: string, o: ActorOpts = {}) { return this.add('agent', id, { text, paint: 'orange', ...o }); }
  wire(id: string, from: End, to: End, o: ActorOpts & { arc?: number; arrow?: boolean; flat?: boolean; r?: number } = {}) {
    return this.add('wire', id, { from, to, paint: 'slate', v: 1, ...o });
  }

  /** An image: slabs stacked from the bottom up. Returns the layer ids. */
  image(prefix: string, texts: string[], o: ActorOpts & { gap?: number } = {}): string[] {
    const { at = [0, 0, 0], gap = 0.02, h = LAYER_H, ...rest } = o;
    return texts.map((t, i) => this.layer(`${prefix}${i + 1}`, t, { ...rest, h, at: [at[0], at[1] + i * (h + gap), at[2]] }));
  }
}

export const LAYER_H = 0.3;

interface Timing { at?: number; dur?: number; ease?: Ease; stagger?: number; }
type Ids = string | string[];

export class Script {
  tracks: Track[] = [];
  flows: Flow[] = [];
  clock = 0;
  end = 0;
  constructor(public state: Map<string, Props>, private specs: Map<string, ActorSpec>) {}

  private get(id: string): Props {
    const p = this.state.get(id);
    if (!p) throw new Error(`no actor called "${id}"`);
    return p;
  }

  private track(id: string, prop: keyof Props, to: number | string, t0: number, dur: number, ease: Ease) {
    const p = this.get(id) as unknown as Record<string, number | string>;
    const from = p[prop];
    if (from === to) return;
    this.tracks.push({ id, prop, from, to, t0, t1: t0 + dur, ease });
    p[prop] = to;
    this.end = Math.max(this.end, t0 + dur);
  }

  /** Later calls start here. */
  at(t: number) { this.clock = t; return this; }
  wait(dt: number) { this.clock += dt; return this; }
  /** Later calls start once everything so far has finished. */
  then(gap = 0.1) { this.clock = this.end + gap; return this; }

  private each(ids: Ids, t: Timing, dur: number, f: (id: string, at: number, dur: number) => void) {
    const list = Array.isArray(ids) ? ids : [ids];
    list.forEach((id, i) => f(id, (t.at ?? this.clock) + i * (t.stagger ?? 0), t.dur ?? dur));
    return this;
  }

  set(ids: Ids, props: Partial<Props>, t: Timing = {}) {
    return this.each(ids, t, 0.6, (id, at, dur) => {
      for (const [k, raw] of Object.entries(props)) {
        const v = (k === 'color' || k === 'lamp') ? paint(raw as string) : raw;
        this.track(id, k as keyof Props, v as number | string, at, dur, t.ease ?? 'inout');
      }
    });
  }

  show(ids: Ids, t: Timing & { from?: 'drop' | 'rise' | 'pop' } = {}) {
    const from = t.from ?? 'pop';
    return this.each(ids, t, 0.55, (id, at, dur) => {
      const p = this.get(id);
      const full = (this.specs.get(id)!.opts.shownScale as number) ?? 1;
      if (from !== 'pop' && p.s === 0) {
        const y = p.y;
        const start = from === 'drop' ? y + 3.2 : y - 1.4;
        this.tracks.push({ id, prop: 'y', from: start, to: start, t0: 0, t1: 0, ease: 'linear' });
        p.y = start;
        this.track(id, 'y', y, at, dur, from === 'drop' ? 'out' : 'out');
      }
      this.track(id, 's', full, at, from === 'pop' ? dur : dur * 0.4, from === 'pop' ? 'back' : 'out');
      if (p.o < 1 && p.o === 0) this.track(id, 'o', 1, at, dur, 'inout');
    });
  }

  hide(ids: Ids, t: Timing = {}) { return this.each(ids, t, 0.4, (id, at, dur) => this.track(id, 's', 0, at, dur, 'in')); }

  move(ids: Ids, to: Partial<{ x: number; y: number; z: number }> | V3, t: Timing & { hop?: number } = {}) {
    const [x, y, z] = Array.isArray(to) ? to : [to.x, to.y, to.z];
    return this.each(ids, t, 0.9, (id, at, dur) => {
      const p = this.get(id);
      const targetY = y ?? p.y;
      if (t.hop) {
        const peak = Math.max(p.y, targetY) + t.hop;
        this.track(id, 'y', peak, at, dur * 0.4, 'out');
        if (x !== undefined) this.track(id, 'x', x, at + dur * 0.2, dur * 0.6, 'inout');
        if (z !== undefined) this.track(id, 'z', z, at + dur * 0.2, dur * 0.6, 'inout');
        this.track(id, 'y', targetY, at + dur * 0.6, dur * 0.4, 'in');
      } else {
        if (x !== undefined) this.track(id, 'x', x, at, dur, t.ease ?? 'inout');
        if (y !== undefined) this.track(id, 'y', y, at, dur, t.ease ?? 'inout');
        if (z !== undefined) this.track(id, 'z', z, at, dur, t.ease ?? 'inout');
      }
    });
  }

  /** The caption that floats above an actor. An empty text removes it. */
  tag(ids: Ids, text: string, tone: Tone = 'plain', t: Timing = {}) {
    return this.each(ids, t, 0, (id, at) => { this.track(id, 'tag', text, at, 0, 'linear'); this.track(id, 'tone', tone, at, 0, 'linear'); });
  }

  /** Start a container: lamp on, its processes turning. */
  run(id: string, processes: Ids = [], t: Timing = {}) {
    this.set(id, { lamp: 'green', o: 1 }, t);
    return this.set(processes, { spin: 1, glow: 0.35, o: 1 }, t);
  }
  /** Start or stop containers made with `Kit.app`. */
  start(ids: Ids, t: Timing = {}) { return this.each(ids, t, 0.6, (id, at) => { this.run(id, this.specs.has(`${id}.p`) ? `${id}.p` : [], { ...t, at }); }); }
  stop(ids: Ids, t: Timing & { lamp?: string } = {}) { return this.each(ids, t, 0.6, (id, at) => { this.halt(id, this.specs.has(`${id}.p`) ? `${id}.p` : [], { ...t, at }); }); }
  /** Stop it: lamp off, processes still. */
  halt(id: string, processes: Ids = [], t: Timing & { lamp?: string } = {}) {
    this.set(id, { lamp: t.lamp ?? 'steel' }, t);
    return this.set(processes, { spin: 0, glow: 0 }, t);
  }

  /** A short flash that settles back. */
  pulse(ids: Ids, t: Timing = {}) {
    return this.each(ids, t, 0.7, (id, at, dur) => {
      const g = this.get(id).glow;
      this.track(id, 'glow', 1, at, dur * 0.3, 'out');
      this.track(id, 'glow', g, at + dur * 0.4, dur * 0.6, 'inout');
    });
  }

  send(path: End[], o: Partial<Omit<Flow, 'path'>> & { at?: number } = {}) {
    const { at, color, ...rest } = o;
    const f: Flow = {
      path, t0: at ?? this.clock, dur: 1.1, loop: false, count: 3, size: 0.17, shape: 'ball', blocked: false, arc: 0.9, tone: 'plain',
      ...rest, color: paint(color ?? 'yellow'),
    };
    for (const e of path) if (typeof e === 'string') this.get(e); else if (typeof e[0] === 'string') this.get(e[0] as string);
    this.flows.push(f);
    if (!f.loop) this.end = Math.max(this.end, f.t0 + f.dur + (f.blocked ? 0.5 : 0));
    return this;
  }
  /** Traffic that keeps moving while the step is on screen. */
  stream(path: End[], o: Partial<Omit<Flow, 'path'>> & { at?: number } = {}) { return this.send(path, { loop: true, dur: 2.4, ...o }); }
}

export interface CompiledStep {
  def: StepDef;
  before: Map<string, Props>;
  after: Map<string, Props>;
  tracks: Track[];
  flows: Flow[];
  /** seconds until the step has settled */
  length: number;
}

export interface Compiled { def: LessonDef; specs: ActorSpec[]; steps: CompiledStep[]; }

const copy = (m: Map<string, Props>) => new Map([...m].map(([k, v]) => [k, { ...v }]));

export function compile(def: LessonDef): Compiled {
  const kit = new Kit();
  def.scene(kit);
  const specs = new Map(kit.specs.map((s) => [s.id, s]));
  let state = new Map(kit.specs.map((s) => [s.id, { ...s.init }]));
  const steps = def.steps.map((step) => {
    const before = copy(state);
    const script = new Script(copy(state), specs);
    const focus = step.view?.focus;
    for (const [id, spec] of specs) {
      const seen = (x: string): boolean => !focus || focus.includes(x) || (!!specs.get(x)!.opts.in && seen(specs.get(x)!.opts.in as string));
      const holds = [...specs.values()].some((c) => c.opts.in === id && focus?.includes(c.id));
      script.set(id, { dim: seen(id) || holds ? 0 : 1 }, { at: 0, dur: 0.5 });
      void spec;
    }
    script.end = 0;
    step.run?.(script);
    state = script.state;
    for (const id of [...(step.view?.focus ?? []), ...(step.view?.frame ?? [])]) if (!specs.has(id)) throw new Error(`no actor called "${id}"`);
    return { def: step, before, after: copy(state), tracks: script.tracks, flows: script.flows, length: Math.max(script.end, 0.4) };
  });
  return { def, specs: kit.specs, steps };
}

const EASES: Record<Ease, (t: number) => number> = {
  linear: (t) => t,
  in: (t) => t * t * t,
  out: (t) => 1 - (1 - t) ** 3,
  inout: (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2),
  back: (t) => 1 + 2.2 * (t - 1) ** 3 + 1.2 * (t - 1) ** 2,
  bounce: (t) => (t < 0.7 ? (t / 0.7) ** 2 : 1 - 0.12 * Math.sin(((t - 0.7) / 0.3) * Math.PI)),
};

const mixHex = (a: string, b: string, t: number) => {
  const p = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [x, y] = [p(a), p(b)];
  return '#' + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join('');
};

/** The state of every actor `t` seconds into a step. */
export function poseAt(step: CompiledStep, t: number, out = new Map<string, Props>()): Map<string, Props> {
  if (t >= step.length) return step.after;
  out.clear();
  for (const [k, v] of step.before) out.set(k, { ...v });
  for (const tr of step.tracks) {
    if (t < tr.t0) continue;
    const p = out.get(tr.id) as unknown as Record<string, number | string>;
    if (t >= tr.t1) { p[tr.prop] = tr.to; continue; }
    const k = EASES[tr.ease]((t - tr.t0) / (tr.t1 - tr.t0));
    if (typeof tr.to === 'number') p[tr.prop] = (tr.from as number) + (tr.to - (tr.from as number)) * k;
    else if (tr.to.startsWith('#') && (tr.from as string).startsWith('#')) p[tr.prop] = mixHex(tr.from as string, tr.to, k);
    else p[tr.prop] = tr.to;
  }
  return out;
}
