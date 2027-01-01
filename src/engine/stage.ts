// The live canvas: owns the renderer, the clock, the camera moves and the
// captions that float over the scene.

import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { LessonDef } from './script';
import { DAY, NIGHT } from './theme';
import { World, type Caption, type Shot } from './world';

const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

export class Stage {
  renderer: THREE.WebGLRenderer;
  world: World;
  controls: OrbitControls;
  private layer: HTMLDivElement;
  private pool = new Map<string, HTMLSpanElement>();
  private step = 0;
  private t = 0;
  private playing = false;
  private inset = 0;
  private insetNow = 0;
  private from: Shot | null = null;
  private to: Shot | null = null;
  private camT = 1;
  private frame = 0;
  private last = 0;
  private dirty = true;
  private sizes: ResizeObserver;
  private slow = 0;
  private ratio = Math.min(devicePixelRatio, 2);
  /** Called each frame while a scene that is not a lesson is on stage. */
  onFrame: ((dt: number) => boolean) | null = null;
  onSettled: (() => void) | null = null;
  /** Told once when drawing fails. The clock has stopped by then. */
  onError: ((e: unknown) => void) | null = null;

  constructor(private host: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(this.ratio);
    this.renderer.domElement.className = 'stage-canvas';
    this.renderer.domElement.setAttribute('aria-hidden', 'true');
    this.layer = document.createElement('div');
    this.layer.className = 'captions';
    host.append(this.renderer.domElement, this.layer);
    this.world = new World(this.renderer);
    this.controls = new OrbitControls(this.world.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.12;
    this.controls.enablePan = false;
    this.controls.zoomSpeed = 0.6;
    this.controls.maxPolarAngle = Math.PI * 0.49;
    this.controls.minPolarAngle = 0.15;
    this.controls.addEventListener('start', () => { this.camT = 1; this.held = true; });
    this.controls.addEventListener('change', () => this.wake());
    this.sizes = new ResizeObserver(() => { this.resize(); });
    this.sizes.observe(host);
    document.addEventListener('visibilitychange', this.visible);
    this.resize();
  }

  private visible = () => { this.last = 0; if (!document.hidden) this.wake(); };

  private get view() {
    const w = Math.max(this.host.clientWidth, 10); const h = Math.max(this.host.clientHeight, 10);
    const safe = Math.max(h - this.insetNow, h * 0.4);
    return { w, h: safe, fullW: w, fullH: h };
  }

  private resize() {
    const w = Math.max(this.host.clientWidth, 10); const h = Math.max(this.host.clientHeight, 10);
    this.renderer.setSize(w, h, false);
    if (this.world.compiled) { if (this.fit) this.fit = null; this.reframe(false); }
    this.dirty = true;
    this.wake();
  }

  theme(name: 'day' | 'night') { this.world.theme(name === 'night' ? NIGHT : DAY); this.dirty = true; this.wake(); }

  load(def: LessonDef) {
    this.onFrame = null;
    this.world.load(def);
    this.pool.forEach((e) => e.remove());
    this.pool.clear();
    this.from = this.to = this.fit = null;
    this.held = false;
  }

  /** Show a step. With `animate` it plays from the state before it. */
  go(step: number, animate: boolean) {
    const c = this.world.compiled;
    if (!c) return;
    this.step = step;
    const play = animate && !still();
    this.t = play ? 0 : c.steps[step].length + 60;
    this.playing = play;
    this.reframe(!!this.to && !still());
    this.wake();
  }

  replay() { this.go(this.step, true); }

  /**
   * Shows a scene that grew out of the one on stage. The camera stays where it
   * is unless the scene no longer fits, and then it keeps the angle the viewer
   * chose. Returns how long the change takes, in seconds.
   */
  change(def: LessonDef): number {
    this.onFrame = null;
    this.world.load(def);
    this.step = 0;
    const len = this.world.compiled!.steps[0].length;
    this.playing = !still();
    this.t = this.playing ? 0 : len + 60;
    const h = Math.max(this.host.clientHeight, 10);
    const shot = this.world.shot(0, this.host.clientWidth / Math.max(h - this.inset, h * 0.4));
    if (!this.fit || !this.to) { this.fit = shot; this.from = null; this.to = shot; this.camT = 1; this.insetNow = this.inset; this.place(shot); } else {
      const far = (s: Shot) => s.pos.distanceTo(s.target);
      const grown = far(shot) / far(this.fit);
      if (grown > 1.05 || grown < 0.8 || shot.target.distanceTo(this.fit.target) > far(shot) * 0.07) {
        const now = this.current();
        const back = this.held ? now.pos.sub(now.target).normalize() : shot.pos.clone().sub(shot.target).normalize();
        this.fit = shot;
        this.glide({ target: shot.target, pos: shot.target.clone().addScaledVector(back, far(shot)) });
      }
    }
    this.dirty = true;
    this.wake();
    return len;
  }
  /** the camera place that the scene on stage was fitted to, while it changes under `change` */
  private fit: Shot | null = null;
  /** true once the viewer has turned the scene */
  private held = false;

  /** Keep this many pixels at the bottom free for a panel. */
  setInset(px: number) {
    if (px === this.inset) return;
    this.inset = px;
    if (!this.to || still()) this.insetNow = px;
    this.reframe(!!this.to && !still());
    this.wake();
  }

  private current(): Shot { return { pos: this.world.camera.position.clone(), target: this.controls.target.clone() }; }

  private reframe(animate: boolean) {
    // A panel can report its size before the lesson is loaded. The first `go` frames it then.
    if (!this.world.compiled) return;
    const h = Math.max(this.host.clientHeight, 10);
    const shot = this.world.shot(this.step, this.host.clientWidth / Math.max(h - this.inset, h * 0.4));
    if (animate && this.to) { this.from = this.current(); this.to = shot; this.camT = 0; } else { this.from = null; this.to = shot; this.camT = 1; this.insetNow = this.inset; this.place(shot); }
  }

  private place(s: Shot) {
    const v = this.view;
    this.world.setCamera(s, v.w / v.h, v);
    this.controls.target.copy(s.target);
    const d = s.pos.distanceTo(s.target);
    this.controls.minDistance = d * 0.35; this.controls.maxDistance = d * 1.8;
  }

  /** Put the camera somewhere directly, for scenes that are not lessons. */
  look(s: Shot) { this.to = s; this.from = null; this.camT = 1; this.insetNow = this.inset; this.place(s); this.dirty = true; this.wake(); }
  glide(s: Shot) { if (still() || !this.to) return this.look(s); this.from = this.current(); this.to = s; this.camT = 0; this.wake(); }

  wake() { if (!this.frame && !this.broken && !document.hidden) this.frame = requestAnimationFrame(this.tick); }

  private broken = false;
  private tick = (now: number) => {
    this.frame = 0;
    try { this.draw(now); } catch (e) { this.broken = true; this.onError?.(e); }
  };

  private draw(now: number) {
    const dt = this.last ? Math.min((now - this.last) / 1000, 0.1) : 0.016;
    this.last = now;
    let busy = this.dirty;
    this.dirty = false;
    if (this.camT < 1 && this.from && this.to) {
      this.camT = Math.min(1, this.camT + dt / 0.95);
      const k = this.camT < 0.5 ? 4 * this.camT ** 3 : 1 - (-2 * this.camT + 2) ** 3 / 2;
      this.insetNow += (this.inset - this.insetNow) * Math.min(1, dt * 7);
      if (this.camT === 1) this.insetNow = this.inset;
      this.place({ pos: this.from.pos.clone().lerp(this.to.pos, k), target: this.from.target.clone().lerp(this.to.target, k) });
      busy = true;
    }
    busy = this.controls.update() || busy;
    if (this.playing || this.world.compiled) this.t += dt;
    if (this.world.compiled) {
      const len = this.world.compiled.steps[this.step].length;
      busy = this.world.update(this.step, this.t, dt, still()) || busy;
      if (this.playing && this.t >= len) { this.playing = false; busy = true; this.onSettled?.(); }
      this.paintCaptions(this.world.captions);
    }
    if (this.onFrame) busy = this.onFrame(dt) || busy;
    this.world.render();
    this.pace(dt, busy);
    if (busy) this.wake(); else this.last = 0;
  }

  /** Draw fewer pixels when the machine can't keep up. */
  private pace(dt: number, busy: boolean) {
    if (!busy) return;
    this.slow = dt > 0.03 ? this.slow + 1 : Math.max(0, this.slow - 0.5);
    if (this.slow > 40 && this.ratio > 0.8) { this.slow = 0; this.ratio = Math.max(0.75, this.ratio * 0.75); this.renderer.setPixelRatio(this.ratio); this.resize(); }
  }

  private paintCaptions(list: Caption[]) {
    const seen = new Set<string>();
    const w = this.host.clientWidth; const h = this.host.clientHeight;
    const placed: { x: number; y: number; w: number; h: number }[] = [];
    const v = new THREE.Vector3();
    const items = list.map((c) => { v.copy(c.at).project(this.world.camera); return { c, x: (v.x * 0.5 + 0.5) * w, y: (-v.y * 0.5 + 0.5) * h }; }).sort((a, b) => b.y - a.y);
    for (const { c, x, y } of items) {
      seen.add(c.key);
      let el = this.pool.get(c.key);
      if (!el) { el = document.createElement('span'); this.layer.append(el); this.pool.set(c.key, el); }
      if (el.textContent !== c.text) el.textContent = c.text;
      const cls = `caption ${c.tone} ${c.kind}`;
      if (el.className !== cls) el.className = cls;
      const bw = el.offsetWidth; const bh = el.offsetHeight;
      let bx = Math.min(Math.max(x - bw / 2, 6), w - bw - 6); let by = Math.max(c.front ? y - bh / 2 : y - bh - 7, 6);
      for (let i = 0; i < 4 && c.kind === 'tag'; i++) {
        const hit = placed.find((q) => bx < q.x + q.w + 4 && q.x < bx + bw + 4 && by < q.y + q.h + 3 && q.y < by + bh + 3);
        if (!hit) break;
        by = hit.y - bh - 4;
      }
      by = Math.max(by, 6);
      if (c.kind === 'tag') placed.push({ x: bx, y: by, w: bw, h: bh });
      bx = Math.round(bx * 2) / 2; by = Math.round(by * 2) / 2;
      el.style.transform = `translate(${bx}px, ${by}px)`;
      el.style.opacity = String(Math.max(0, Math.min(1, c.alpha)));
    }
    for (const [k, el] of this.pool) if (!seen.has(k)) { el.remove(); this.pool.delete(k); }
  }

  clear() { this.world.clear(); this.pool.forEach((e) => e.remove()); this.pool.clear(); this.to = this.from = this.fit = null; this.held = false; }

  dispose() {
    cancelAnimationFrame(this.frame);
    this.sizes.disconnect();
    document.removeEventListener('visibilitychange', this.visible);
    this.controls.dispose();
    this.world.clear();
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.layer.remove();
  }
}
