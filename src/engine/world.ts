// One lesson in 3D: lights, ground, actors, moving parcels and the camera
// framing. Works with any WebGL2 renderer it is handed.

import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { buildActor, makeCurve, rbox, Wire, type Actor } from './actors';
import { compile, poseAt, type Compiled, type End, type Flow, type LessonDef, type Props, type Tone, type View } from './script';
import { DAY, PAINTS, type SceneTheme } from './theme';

export interface Caption { key: string; text: string; tone: Tone; at: THREE.Vector3; alpha: number; kind: 'tag' | 'parcel'; front?: boolean; }
export interface Shot { pos: THREE.Vector3; target: THREE.Vector3; }

interface Runner { flow: Flow; curve: THREE.Curve<THREE.Vector3> | null; parcels: THREE.Mesh[]; mat: THREE.MeshStandardMaterial; trail: THREE.Mesh | null; trailMat: THREE.MeshStandardMaterial; key: string; }

const DEFAULT_VIEW = { az: 20, el: 26, zoom: 1 };
export const FOV = 30;

export class World {
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(FOV, 1.5, 0.5, 400);
  captions: Caption[] = [];
  compiled: Compiled | null = null;
  step = 0;
  private actors = new Map<string, Actor>();
  private group = new THREE.Group();
  private runners: Runner[] = [];
  private runnersFor = '';
  private sun = new THREE.DirectionalLight('#ffffff', 2.6);
  private hemi = new THREE.HemisphereLight('#ffffff', '#9fb4bd', 0.5);
  private ground: THREE.Mesh<THREE.CircleGeometry, THREE.MeshStandardMaterial>;
  private fog = new THREE.Color(DAY.sky);
  private pose = new Map<string, Props>();
  extra = new THREE.Group();

  constructor(private renderer: THREE.WebGLRenderer) {
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.toneMappingExposure = 1.02;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    const pmrem = new THREE.PMREMGenerator(renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.03).texture;
    pmrem.dispose();
    this.ground = new THREE.Mesh(new THREE.CircleGeometry(160, 64), new THREE.MeshStandardMaterial({ roughness: 0.95 }));
    this.ground.rotation.x = -Math.PI / 2;
    this.ground.receiveShadow = true;
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.03;
    this.sun.shadow.radius = 5;
    this.scene.add(this.ground, this.sun, this.sun.target, this.hemi, this.group, this.extra);
    this.theme(DAY);
  }

  theme(t: SceneTheme) {
    this.fog.set(t.sky);
    this.scene.background = this.fog.clone();
    this.scene.fog = new THREE.Fog(t.sky, 30, 90);
    this.ground.material.color.set(t.ground);
    this.sun.intensity = t.keyLight; this.sun.color.set(t.keyColor);
    this.hemi.intensity = t.hemi; this.hemi.color.set(t.sky);
    this.scene.environmentIntensity = t.envLight;
    for (const a of this.actors.values()) (a as unknown as { last: object }).last = {};
  }

  load(def: LessonDef) {
    this.clear();
    this.compiled = compile(def);
    for (const spec of this.compiled.specs) {
      const a = buildActor(spec);
      this.actors.set(spec.id, a);
      const parent = spec.opts.in ? this.actors.get(spec.opts.in as string)! : null;
      (parent ? parent.root : this.group).add(a.root);
    }
    // The ground sits under the lowest thing in the scene.
    let low = 0;
    for (const s of this.compiled.specs) if (s.kind === 'host' && !s.opts.in) low = Math.min(low, s.init.y - ((s.opts.h as number) ?? 0.5));
    this.ground.position.y = low - 0.001;
    this.lightFor();
  }

  clear() {
    for (const a of this.actors.values()) { a.root.removeFromParent(); a.dispose(); }
    this.actors.clear();
    this.dropRunners();
    this.captions = [];
    this.compiled = null;
  }

  private lightFor(box = this.box([...this.actors.keys()], null, true)) {
    const c = box.getCenter(new THREE.Vector3());
    const r = Math.max(4, box.getSize(new THREE.Vector3()).length() / 2 + 0.5);
    this.sun.target.position.copy(c);
    this.sun.position.copy(c).add(new THREE.Vector3(-0.42, 1, 0.72).normalize().multiplyScalar(r * 2.4));
    const s = this.sun.shadow.camera;
    s.left = -r; s.right = r; s.top = r; s.bottom = -r; s.near = r * 0.6; s.far = r * 4.6;
    s.updateProjectionMatrix();
  }
  /** Aim the light at any box, for scenes that are not lessons. */
  lightBox(box: THREE.Box3) { this.lightFor(box); }

  private box(ids: string[], state: Map<string, Props> | null, all = false) {
    const box = new THREE.Box3();
    for (const id of ids) for (const p of this.corners(id, state, all)) box.expandByPoint(p);
    return box.isEmpty() ? new THREE.Box3(new THREE.Vector3(-3, 0, -3), new THREE.Vector3(3, 2, 3)) : box;
  }

  /** Placement of an actor in the scene, through everything it sits in. `full` ignores hidden states. */
  private matrix(id: string, state: Map<string, Props> | null, full = false): THREE.Matrix4 {
    const a = this.actors.get(id)!;
    const p = state?.get(id) ?? a.spec.init;
    const s = full && p.s < 0.05 ? ((a.spec.opts.shownScale as number) ?? 1) : Math.max(p.s, 1e-4);
    const m = new THREE.Matrix4().compose(new THREE.Vector3(p.x, p.y, p.z), new THREE.Quaternion().setFromEuler(new THREE.Euler(p.rx, p.ry, 0)), new THREE.Vector3(s, s, s));
    const up = a.spec.opts.in as string | undefined;
    return up ? this.matrix(up, state, full).multiply(m) : m;
  }
  /** Whether an actor and everything around it is visible. */
  private shown(id: string, state: Map<string, Props>): boolean {
    const p = state.get(id)!;
    const up = this.actors.get(id)!.spec.opts.in as string | undefined;
    return p.s >= 0.05 && p.o >= 0.05 && (!up || this.shown(up, state));
  }

  /** Corner points of a visible actor, with room for its caption. */
  private corners(id: string, state: Map<string, Props> | null, all = false): THREE.Vector3[] {
    const a = this.actors.get(id)!;
    const p = state?.get(id) ?? a.spec.init;
    if (a instanceof Wire || (!all && state && !this.shown(id, state))) return [];
    const m = this.matrix(id, state, all);
    const s = m.getMaxScaleOnAxis();
    const out: THREE.Vector3[] = [];
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) out.push(new THREE.Vector3(a.centre.x + sx * a.half.x, a.centre.y + sy * a.half.y, a.centre.z + sz * a.half.z).applyMatrix4(m));
    if (p.tag && a.spec.opts.tagAt !== 'front') out.push(new THREE.Vector3(0, a.top + 0.75 / Math.max(s, 0.3), 0).applyMatrix4(m));
    return out;
  }

  /** Where the camera stands so that everything a step shows fits the frame. */
  shot(i: number, aspect: number): Shot {
    const c = this.compiled!; const st = c.steps[i];
    const v: View = { ...DEFAULT_VIEW, ...c.def.view, ...st.def.view };
    const ids = v.frame ?? v.focus ?? c.specs.map((s) => s.id);
    const pts: THREE.Vector3[] = [];
    for (const id of ids) { pts.push(...this.corners(id, st.after)); }
    // things that leave during the step stay in frame if they were there before
    if (!v.frame && !v.focus) for (const id of ids) if (!this.shown(id, st.after)) pts.push(...this.corners(id, st.before));
    for (const f of st.flows) for (const e of f.path) { const q = this.point(e, st.after, f.arc); if (q && (!v.frame || typeof e !== 'string' || ids.includes(e))) pts.push(q.clone().add(new THREE.Vector3(0, 0.45, 0))); }
    return this.frame(pts, v.az!, v.el!, v.zoom!, aspect);
  }

  /** Exact perspective fit of a set of points seen from a direction. */
  frame(pts: THREE.Vector3[], az: number, el: number, zoom: number, aspect: number): Shot {
    if (!pts.length) pts = [new THREE.Vector3(-2, 0, 0), new THREE.Vector3(2, 2, 0)];
    const a = THREE.MathUtils.degToRad(az); const e = THREE.MathUtils.degToRad(el);
    const back = new THREE.Vector3(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e));
    const right = new THREE.Vector3(Math.cos(a), 0, -Math.sin(a));
    const up = new THREE.Vector3().crossVectors(back, right);
    const ty = Math.tan(THREE.MathUtils.degToRad(FOV / 2)) * 0.9; const tx = Math.tan(THREE.MathUtils.degToRad(FOV / 2)) * aspect * 0.94;
    let [A, B, C, D, zMid] = [-1e9, -1e9, -1e9, -1e9, 0];
    for (const p of pts) {
      const x = p.dot(right); const y = p.dot(up); const z = p.dot(back);
      A = Math.max(A, x + z * tx); B = Math.max(B, -x + z * tx); C = Math.max(C, y + z * ty); D = Math.max(D, -y + z * ty); zMid += z / pts.length;
    }
    const cx = (A - B) / 2; const cy = (C - D) / 2;
    const near = Math.max((A + B) / (2 * tx), (C + D) / (2 * ty));
    let dist = near - zMid;
    dist = Math.max(dist, 7) / zoom;
    const at = (z: number) => new THREE.Vector3().addScaledVector(right, cx).addScaledVector(up, cy).addScaledVector(back, z);
    return { pos: at(zMid + dist), target: at(zMid) };
  }

  private point(e: End, state: Map<string, Props>, arc: number): THREE.Vector3 | null {
    if (Array.isArray(e) && typeof e[0] === 'number') return new THREE.Vector3(...(e as [number, number, number]));
    const [id, name] = Array.isArray(e) ? (e as [string, string]) : [e as string, arc === 0 ? 'centre' : 'top'];
    const a = this.actors.get(id);
    if (!a || a instanceof Wire) return null;
    return a.anchor(name).applyMatrix4(this.matrix(id, state, true));
  }

  private wireEnds(spec: { opts: Record<string, unknown> }, state: Map<string, Props>): [THREE.Vector3, THREE.Vector3] {
    const { from, to } = spec.opts as { from: End; to: End };
    return [this.point(from, state, 1)!, this.point(to, state, 1)!];
  }

  private pathCurve(f: Flow, state: Map<string, Props>): THREE.Curve<THREE.Vector3> | null {
    const path = new THREE.CurvePath<THREE.Vector3>();
    let prev: THREE.Vector3 | null = null;
    for (const e of f.path) {
      const id = Array.isArray(e) ? e[0] : e;
      const a = typeof id === 'string' ? this.actors.get(id) : undefined;
      if (a instanceof Wire) {
        const c = a.curve;
        if (!c) return null;
        const p0 = c.getPoint(0); const p1 = c.getPoint(1);
        const rev: boolean = Array.isArray(e) ? e[1] === 'rev' : !!prev && prev.distanceTo(p1) < prev.distanceTo(p0);
        const pts: THREE.Vector3[] = Array.from({ length: 25 }, (_, i) => c.getPointAt(rev ? 1 - i / 24 : i / 24));
        if (prev && prev.distanceTo(pts[0]) > 0.05) path.add(new THREE.LineCurve3(prev, pts[0]));
        path.add(new THREE.CatmullRomCurve3(pts));
        prev = pts[24];
      } else {
        const q = this.point(e, state, f.arc);
        if (!q) return null;
        if (prev && prev.distanceTo(q) > 0.01) path.add(makeCurve(prev, q, f.arc));
        prev = q;
      }
    }
    return path.curves.length ? path : null;
  }

  private dropRunners() {
    for (const r of this.runners) { r.parcels.forEach((m) => this.scene.remove(m)); r.mat.dispose(); if (r.trail) { this.scene.remove(r.trail); r.trail.geometry.dispose(); } r.trailMat.dispose(); }
    this.runners = [];
    this.runnersFor = '';
  }

  private makeRunners(i: number) {
    this.dropRunners();
    this.runnersFor = String(i);
    this.runners = this.compiled!.steps[i].flows.map((flow) => {
      const mat = new THREE.MeshStandardMaterial({ color: flow.color, emissive: flow.color, emissiveIntensity: 0.55, roughness: 0.35 });
      const trailMat = new THREE.MeshStandardMaterial({ color: flow.color, emissive: flow.color, emissiveIntensity: 0.25, transparent: true, opacity: 0.28, depthWrite: false });
      const s = flow.size;
      const geo = flow.shape === 'box' ? rbox(s * 2, s * 1.6, s * 1.6, 0.05) : flow.shape === 'sheet' ? rbox(s * 2, s * 2.5, 0.05, 0.02) : rbox(s * 1.7, s * 1.7, s * 1.7, s * 0.85);
      const parcels = Array.from({ length: flow.loop ? flow.count : 1 }, () => { const m = new THREE.Mesh(geo, mat); m.castShadow = true; m.visible = false; this.scene.add(m); return m; });
      return { flow, curve: null, parcels, mat, trail: null, trailMat, key: '' };
    });
  }

  /** Put the scene in the state `t` seconds into step `i`. Returns whether it is still moving. */
  update(i: number, t: number, dt: number, still = false): boolean {
    if (!this.compiled) return false;
    this.step = i;
    const st = this.compiled.steps[i];
    const pose = poseAt(st, t, this.pose);
    if (this.runnersFor !== String(i)) this.makeRunners(i);
    this.captions = [];
    let busy = t < st.length;
    for (const [id, a] of this.actors) {
      const p = pose.get(id)!;
      if (a instanceof Wire && p.s > 0.002) { const [q, r] = this.wireEnds(a.spec, pose); a.route(q, r, p); }
      const up = a.spec.opts.in ? pose.get(a.spec.opts.in as string)! : null;
      if (up && a.kidOf !== up) a.kidOf = up;
      a.apply(up ? { ...p, o: p.o * up.o, dim: Math.max(p.dim, up.dim) } : p, this.fog);
      if (!still) a.tick(dt);
      busy ||= a.busy && !still;
      if (p.tag && a.root.visible && (a instanceof Wire || this.shown(id, pose))) {
        const at = a instanceof Wire ? a.curve!.getPointAt(0.5).add(new THREE.Vector3(0, 0.12, 0))
          : (a.spec.opts.tagAt === 'front' ? new THREE.Vector3(0, a.centre.y, a.half.z) : new THREE.Vector3(0, a.top + 0.08, 0)).applyMatrix4(this.matrix(id, pose));
        this.captions.push({ key: id, text: p.tag, tone: p.tone, at, alpha: Math.min(1, p.s / 0.7) * (1 - p.dim * 0.55), kind: 'tag', front: a.spec.opts.tagAt === 'front' });
      }
    }
    this.runners.forEach((r, n) => {
      const f = r.flow;
      const on = t >= f.t0 && (f.loop || t <= f.t0 + f.dur + (f.blocked ? 0.5 : 0));
      if (on) this.ensureCurve(r, pose);
      if (f.loop) busy ||= !still;
      if (r.trail) r.trail.visible = on;
      r.parcels.forEach((m, k) => {
        m.visible = false;
        if (!on || !r.curve) return;
        const total = f.dur + (f.blocked ? 0.5 : 0);
        let u: number;
        if (f.loop) {
          if (still) u = ((k + 0.5) / f.count) * f.dur;
          else { const w = (t - f.t0) - (k / f.count) * total; if (w < 0) return; u = w % total; }
        } else u = t - f.t0;
        const along = Math.min(1, u / f.dur);
        const e = f.loop ? along : along < 0.5 ? 2 * along * along : 1 - (-2 * along + 2) ** 2 / 2;
        const at = r.curve.getPointAt(Math.min(1, e));
        const fall = Math.max(0, (u - f.dur) / 0.5);
        m.visible = true;
        m.position.copy(at);
        if (fall > 0) m.position.y -= fall * fall * 1.1;
        m.rotation.y = f.shape === 'ball' ? 0 : along * 1.5;
        const edge = Math.min(1, along * 9, f.blocked ? 1 - fall * 0.85 : (1 - along) * 9 + 0.25);
        m.scale.setScalar(Math.max(0.05, edge));
        if (k === 0) { const c = fall > 0 ? PAINTS.bad : f.color; r.mat.color.set(c); r.mat.emissive.set(c); }
        if (f.label && k === 0 && (!f.loop || along > 0.06)) this.captions.push({ key: `f${n}`, text: f.label, tone: fall > 0 ? 'bad' : f.tone, at: m.position.clone().add(new THREE.Vector3(0, f.size + 0.1, 0)), alpha: Math.min(1, along * 6, f.blocked ? 1 : (1 - along) * 6), kind: 'parcel' });
      });
    });
    return busy;
  }

  private ensureCurve(r: Runner, pose: Map<string, Props>) {
    const ends = r.flow.path.map((e) => { const q = this.point(e, pose, r.flow.arc); return q ? q.toArray().map((n) => n.toFixed(2)).join() : 'w'; }).join('|');
    if (r.curve && r.key === ends) return;
    const c = this.pathCurve(r.flow, pose);
    if (!c) return;
    r.curve = c; r.key = ends;
    if (r.trail) { this.scene.remove(r.trail); r.trail.geometry.dispose(); r.trail = null; }
    if (r.flow.path.every((e) => !(this.actors.get(Array.isArray(e) ? String(e[0]) : e) instanceof Wire))) {
      const pts = Array.from({ length: 41 }, (_, i) => c.getPointAt(i / 40));
      r.trail = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 48, 0.022, 6), r.trailMat);
      this.scene.add(r.trail);
    }
  }

  /** `view` draws beyond the framed area, for example under a panel that covers the bottom. */
  setCamera(s: Shot, aspect: number, view?: { w: number; h: number; fullW: number; fullH: number }) {
    this.camera.aspect = aspect;
    if (view) this.camera.setViewOffset(view.w, view.h, 0, 0, view.fullW, view.fullH);
    this.camera.position.copy(s.pos);
    this.camera.lookAt(s.target);
    this.camera.updateProjectionMatrix();
    const d = s.pos.distanceTo(s.target);
    const fog = this.scene.fog as THREE.Fog;
    fog.near = d + 14; fog.far = d + 70;
  }

  render() { this.renderer.render(this.scene, this.camera); }

  /** Actors whose centre can be clicked, for the hover names. */
  pickables() { return [...this.actors.values()].filter((a) => a.root.visible).map((a) => a.root); }
}
