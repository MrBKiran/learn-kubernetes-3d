// The things a scene is made of. Most use a model made in Blender (models/build.py).
// Each one can also be built from simple solids in code, for when that file is missing.

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { ActorSpec, Props } from './script';
import { inkOn, paint, PAINTS } from './theme';
import { lettering, page, pageMetrics, type LineStyle } from './text';
import { hasModel, modelPart } from './models';

type MatKind = 'paint' | 'steel' | 'matte' | 'glass' | 'light' | 'print';
interface Mat { m: THREE.MeshPhysicalMaterial | THREE.MeshStandardMaterial | THREE.MeshBasicMaterial; base: THREE.Color; opacity: number; kind: MatKind; follow: boolean; lift: number; }

const geoCache = new Map<string, THREE.BufferGeometry>();
const cached = (key: string, make: () => THREE.BufferGeometry) => {
  let g = geoCache.get(key);
  if (!g) { g = make(); geoCache.set(key, g); }
  return g;
};

export const rbox = (w: number, h: number, d: number, r = 0.05) =>
  cached(`rb${w},${h},${d},${r}`, () => new RoundedBoxGeometry(w, h, d, 3, Math.min(r, w / 2.01, h / 2.01, d / 2.01)));
const box = (w: number, h: number, d: number) => cached(`b${w},${h},${d}`, () => new THREE.BoxGeometry(w, h, d));

const place = (g: THREE.BufferGeometry, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) => {
  const c = g.clone();
  c.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)).setPosition(x, y, z));
  return c;
};
const merge = (gs: THREE.BufferGeometry[]) => mergeGeometries(gs.map((g) => (g.index ? g.toNonIndexed() : g)).map((g) => { const c = new THREE.BufferGeometry(); c.setAttribute('position', g.getAttribute('position')); c.setAttribute('normal', g.getAttribute('normal')); return c; }))!;

/** A corrugated steel sheet in the xy plane, facing +z. */
function corrugated(w: number, h: number, pitch = 0.2, depth = 0.055): THREE.BufferGeometry {
  return cached(`co${w},${h},${pitch}`, () => {
    const n = Math.max(2, Math.round(w / pitch));
    const p = w / n;
    const s = new THREE.Shape();
    const t = 0.03;
    const pts: [number, number][] = [];
    for (let i = 0; i < n; i++) {
      const x = -w / 2 + i * p;
      pts.push([x, 0], [x + p * 0.28, 0], [x + p * 0.5, -depth], [x + p * 0.78, -depth]);
    }
    pts.push([w / 2, 0]);
    s.moveTo(pts[0][0], pts[0][1]);
    pts.slice(1).forEach(([x, y]) => s.lineTo(x, y));
    [...pts].reverse().forEach(([x, y]) => s.lineTo(x, y - t));
    const g = new THREE.ExtrudeGeometry(s, { depth: h, bevelEnabled: false });
    g.rotateX(-Math.PI / 2); // profile in xz, extruded along y
    g.translate(0, 0, 0);
    g.computeVertexNormals();
    return g;
  });
}

const extruded = (key: string, make: () => THREE.Shape | THREE.Shape[], depth = 0.16) => cached(`ex${key}`, () => {
  const g = new THREE.ExtrudeGeometry(make(), { depth, bevelEnabled: true, bevelSize: 0.03, bevelThickness: 0.03, bevelSegments: 3, curveSegments: 24 });
  g.translate(0, 0, -depth / 2);
  return g;
});

export abstract class Actor {
  root = new THREE.Group();
  body = new THREE.Group();
  protected mats: Mat[] = [];
  protected last: Partial<Props> = {};
  /** where the caption hangs, in local units */
  top = 1;
  /** half extents used for framing and connecting wires */
  half = new THREE.Vector3(0.5, 0.5, 0.5);
  centre = new THREE.Vector3(0, 0.5, 0);
  spins: THREE.Object3D[] = [];
  busy = false;
  /** the state of the actor this one sits in */
  kidOf: Props | null = null;

  constructor(public spec: ActorSpec) {
    this.root.add(this.body);
    this.root.name = spec.id;
  }

  protected mat(kind: MatKind, color: string, o: { opacity?: number; follow?: boolean; map?: THREE.Texture; lift?: number } = {}): THREE.Material {
    const base = new THREE.Color(paint(color));
    const opacity = o.opacity ?? (kind === 'glass' ? 0.2 : 1);
    let m: Mat['m'];
    if (kind === 'print') m = new THREE.MeshStandardMaterial({ color: base, map: o.map ?? null, transparent: true, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -2, depthWrite: false });
    else if (kind === 'light') m = new THREE.MeshStandardMaterial({ color: base, emissive: base, emissiveIntensity: 0.9, roughness: 0.4 });
    else if (kind === 'glass') m = new THREE.MeshPhysicalMaterial({ color: base, transparent: true, opacity, roughness: 0.12, metalness: 0, depthWrite: false, side: THREE.DoubleSide, clearcoat: 1 });
    else if (kind === 'steel') m = new THREE.MeshStandardMaterial({ color: base, roughness: 0.42, metalness: 0.55 });
    else if (kind === 'matte') m = new THREE.MeshStandardMaterial({ color: base, roughness: 0.85 });
    else m = new THREE.MeshPhysicalMaterial({ color: base, roughness: 0.48, clearcoat: 0.35, clearcoatRoughness: 0.4 });
    if (o.map && kind !== 'print') (m as THREE.MeshStandardMaterial).map = o.map;
    this.mats.push({ m, base, opacity, kind, follow: o.follow ?? false, lift: o.lift ?? 1 });
    return m;
  }

  private worn = new Map<THREE.Material, boolean>();
  /** Blender models carry their own shading in the corners; a material is either for those or for plain shapes. */
  private fitting(g: THREE.BufferGeometry, m: THREE.Material): THREE.Material {
    const shaded = !!g.getAttribute('color');
    const seen = this.worn.get(m);
    if (seen === undefined) { m.vertexColors = shaded; this.worn.set(m, shaded); return m; }
    if (seen === shaded) return m;
    const known = this.mats.find((x) => x.m === m);
    if (!known) return m;
    const twin = m.clone() as Mat['m'];
    twin.vertexColors = shaded;
    this.mats.push({ ...known, m: twin });
    this.worn.set(twin, shaded);
    return twin;
  }

  /** Adds a Blender model, one mesh for each material. False when the models are not there. */
  protected model(name: string, mats: Record<string, THREE.Material>, to?: [number, number, number], from?: [number, number, number], o: { edge?: number; at?: [number, number, number]; parent?: THREE.Object3D } = {}): boolean {
    if (!Object.keys(mats).some((k) => hasModel(`${name}.${k}`))) return false;
    for (const [k, m] of Object.entries(mats)) {
      const g = modelPart(`${name}.${k}`, to, from, o.edge);
      if (g) this.mesh(g, m, ...(o.at ?? [0, 0, 0]), o.parent);
    }
    return true;
  }

  protected mesh(g: THREE.BufferGeometry, given: THREE.Material, x = 0, y = 0, z = 0, parent: THREE.Object3D = this.body) {
    const m = this.fitting(g, given);
    const mesh = new THREE.Mesh(g, m);
    mesh.position.set(x, y, z);
    const solid = !(m as THREE.Material).transparent;
    mesh.castShadow = solid;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  }

  /** Lettering on a flat plate. */
  protected print(lines: LineStyle[], w: number, h: number, color: string, x: number, y: number, z: number, o: { align?: 'left' | 'center'; rx?: number; ry?: number } = {}) {
    const m = this.mat('print', '#ffffff', { map: lettering(lines, w, h, o.align, color) });
    const mesh = this.mesh(cached(`pl${w},${h}`, () => new THREE.PlaneGeometry(w, h)), m, x, y, z);
    mesh.rotation.set(o.rx ?? 0, o.ry ?? 0, 0);
    mesh.castShadow = false;
    return mesh;
  }

  protected reprint(mesh: THREE.Mesh, lines: LineStyle[], w: number, h: number, color: string, align?: 'left' | 'center') {
    (mesh.material as THREE.MeshStandardMaterial).map = lettering(lines, w, h, align, color);
    (mesh.material as THREE.MeshStandardMaterial).needsUpdate = true;
  }

  /** Half size and height for framing, from the model's box. */
  protected size(w: number, h: number, d: number) {
    this.half.set(w / 2, h / 2, d / 2);
    this.centre.set(0, h / 2, 0);
    this.top = h;
  }

  /** A point on the actor, in its own space. */
  anchor(name = 'centre'): THREE.Vector3 {
    const { half: h, centre: c } = this;
    const v = c.clone();
    if (name === 'top') v.y += h.y;
    if (name === 'base') v.y -= h.y;
    if (name === 'left') v.x -= h.x;
    if (name === 'right') v.x += h.x;
    if (name === 'front') v.z += h.z;
    if (name === 'back') v.z -= h.z;
    return v;
  }

  protected change(_p: Props) {}

  apply(p: Props, fog: THREE.Color) {
    this.root.visible = p.s > 0.002 && p.o > 0.01;
    if (!this.root.visible) { this.busy = false; return; }
    this.root.position.set(p.x, p.y, p.z);
    this.root.rotation.set(p.rx, p.ry, 0);
    this.root.scale.setScalar(p.s);
    const l = this.last;
    if (l.o !== p.o || l.dim !== p.dim || l.glow !== p.glow || l.color !== p.color) {
      const paintNow = p.color ? new THREE.Color(p.color) : null;
      for (const { m, base, opacity, kind, follow, lift } of this.mats) {
        const c = follow && paintNow ? paintNow.clone().multiplyScalar(lift) : base;
        m.color.copy(c).lerp(fog, p.dim * 0.72);
        if ('emissive' in m) {
          if (kind === 'light') m.emissive.copy(m.color);
          else if (kind === 'print') { m.emissive.set('#ffffff'); m.emissiveMap = m.map; m.emissiveIntensity = 0.12 + p.glow * 0.2; }
          else { m.emissive.copy(c); m.emissiveIntensity = p.glow * 0.42 + p.dim * 0.1; }
        }
        const o = opacity * p.o * (kind === 'print' ? 1 - p.dim * 0.45 : 1);
        const see = o < 0.995;
        if (kind !== 'print' && kind !== 'glass' && m.transparent !== see) { m.transparent = see; m.needsUpdate = true; }
        m.opacity = o;
      }
    }
    this.change(p);
    this.busy = this.spins.length > 0 && p.spin > 0.01;
    this.last = { ...p };
  }

  tick(dt: number) { for (const s of this.spins) s.rotation.y += dt * 5 * (this.last.spin ?? 0); }

  dispose() { this.mats.forEach(({ m }) => m.dispose()); }
}

// ---------------------------------------------------------------- containers

class Container extends Actor {
  private lamp: THREE.MeshStandardMaterial;
  private name: THREE.Mesh;
  private W: number;
  constructor(spec: ActorSpec) {
    super(spec);
    const { w: W = 3.2, h: H = 1.75, d: D = 1.9, paint: p = 'red' } = spec.opts;
    this.W = W;
    const col = this.mat('paint', p, { follow: true });
    const deep = this.mat('paint', p, { follow: true, lift: 0.72 });
    const dark = this.mat('steel', 'ink');
    const r = 0.11;
    const low = H * 0.36;
    const key = `ct${W},${H},${D}`;
    if (!this.model('container', { paint: col, deep, dark, wood: this.mat('matte', '#b59a6d') }, [W, H, D], [3.2, 1.75, 1.9])) {
    // frame: posts and rails
    this.mesh(cached(key + 'f', () => merge([
      ...[-1, 1].flatMap((sx) => [-1, 1].map((sz) => place(box(r, H, r), sx * (W / 2 - r / 2), H / 2, sz * (D / 2 - r / 2)))),
      ...[-1, 1].map((sz) => place(box(W, r, r), 0, H - r / 2, sz * (D / 2 - r / 2))),
      ...[-1, 1].map((sx) => place(box(r, r, D), sx * (W / 2 - r / 2), H - r / 2, 0)),
      ...[-1, 1].map((sz) => place(box(W, r, r), 0, r / 2, sz * (D / 2 - r / 2))),
      ...[-1, 1].map((sx) => place(box(r, r, D), sx * (W / 2 - r / 2), r / 2, 0)),
    ])), col);
    // walls: back, sides, and a low front so the inside can be seen
    this.mesh(cached(key + 'w', () => merge([
      place(corrugated(W - 2 * r, H - 2 * r), 0, r, -D / 2 + r * 0.6),
      place(corrugated(D - 2 * r, H - 2 * r), -W / 2 + r * 0.4, r, 0, 0, -Math.PI / 2, 0),
      place(corrugated(D - 2 * r, H - 2 * r), W / 2 - r * 0.4, r, 0, 0, Math.PI / 2, 0),
    ])), deep);
    this.mesh(rbox(W - 2 * r + 0.02, low, 0.06, 0.02), col, 0, r + low / 2, D / 2 - 0.05);
    this.mesh(box(W - 2 * r, 0.05, D - 2 * r), this.mat('matte', '#8d7a5c'), 0, 0.09, 0);
    // corner castings
    this.mesh(cached(key + 'c', () => merge([-1, 1].flatMap((sx) => [-1, 1].flatMap((sz) => [0.08, H - 0.08].map((y) =>
      place(rbox(0.18, 0.18, 0.18, 0.03), sx * (W / 2 - 0.08), y, sz * (D / 2 - 0.08))))))), dark);
    }
    this.lamp = this.mat('light', 'steel') as THREE.MeshStandardMaterial;
    this.mesh(cached('lamp', () => new THREE.SphereGeometry(0.09, 16, 12)), this.lamp, W / 2 - 0.08, H + 0.06, D / 2 - 0.08);
    this.name = this.print(this.lines(spec.init), W - 0.4, low, inkOn(paint(p)), 0, r + low / 2, D / 2 - 0.012);
    this.size(W, H, D);
    this.top = H + 0.16;
  }
  private lines(p: Props): LineStyle[] {
    return p.sub ? [{ text: p.text, size: 0.28, weight: 760 }, { text: p.sub, size: 0.21, weight: 600, alpha: 0.95 }] : [{ text: p.text, size: 0.38, weight: 760 }];
  }
  protected override change(p: Props) {
    if (this.last.lamp !== p.lamp || this.last.dim !== p.dim) {
      const c = new THREE.Color(p.lamp || PAINTS.steel);
      this.lamp.color.copy(c); this.lamp.emissive.copy(c);
      this.lamp.emissiveIntensity = p.lamp === PAINTS.steel ? 0.1 : 1.4;
    }
    if (this.last.text !== p.text || this.last.sub !== p.sub) this.reprint(this.name, this.lines(p), this.W - 0.4, (this.spec.opts.h ?? 1.75) * 0.36, inkOn(p.color || paint('red')));
  }
}

class Layer extends Actor {
  private label: THREE.Mesh;
  constructor(spec: ActorSpec) {
    super(spec);
    const { w = 2.7, h = 0.3, d = 1.4, paint: p = 'blue' } = spec.opts;
    const coat = this.mat('paint', p, { follow: true });
    if (h < 0.16 || !this.model('layer', { paint: coat }, [w, h, d], [2.7, 0.3, 1.4], { edge: 0.29 })) this.mesh(rbox(w, h, d, 0.05), coat, 0, h / 2, 0);
    this.label = this.print([{ text: spec.init.text, size: h * 0.62 }], w - 0.1, h, inkOn(paint(p)), 0, h / 2, d / 2 + 0.004, { align: (spec.opts.align as 'left') ?? 'center' });
    this.size(w, h, d);
  }
  protected override change(p: Props) {
    if (this.last.text !== undefined && (this.last.text !== p.text || inkOn(this.last.color!) !== inkOn(p.color))) {
      const { w = 2.7, h = 0.3 } = this.spec.opts;
      this.reprint(this.label, [{ text: p.text, size: h * 0.62 }], w - 0.1, h, inkOn(p.color), (this.spec.opts.align as 'left') ?? 'center');
    }
  }
}

class Process extends Actor {
  private lamp: THREE.MeshStandardMaterial;
  private label: THREE.Mesh;
  constructor(spec: ActorSpec) {
    super(spec);
    const { w = 1.15, h = 0.62, d = 0.7, paint: p = 'ink' } = spec.opts;
    const coat = this.mat('paint', p, { follow: true }); const lid = this.mat('steel', 'steel');
    const made = this.model('process', { paint: coat, steel: lid, dark: this.mat('steel', '#2c4657') }, [w, h, d], [1.15, 0.62, 0.7], { edge: 0.15 });
    if (!made) {
      this.mesh(rbox(w, h, d, 0.08), coat, 0, h / 2, 0);
      this.mesh(rbox(w * 0.9, 0.06, d * 0.86, 0.03), lid, 0, h + 0.02, 0);
    }
    const wheel = new THREE.Group();
    wheel.position.set(0, h + (made ? 0.13 : 0.09), 0);
    this.body.add(wheel);
    this.lamp = this.mat('light', 'yellow') as THREE.MeshStandardMaterial;
    if (!this.model('gear', { light: this.lamp }, undefined, undefined, { parent: wheel })) this.mesh(cached('wheel', () => merge([
      place(new THREE.CylinderGeometry(0.1, 0.1, 0.1, 20), 0, 0, 0),
      ...[0, 1, 2, 3, 4, 5].map((i) => place(rbox(0.09, 0.07, 0.27, 0.02), Math.sin((i * Math.PI) / 3) * 0.17, 0, Math.cos((i * Math.PI) / 3) * 0.17, 0, (i * Math.PI) / 3, 0)),
    ])), this.lamp, 0, 0, 0, wheel);
    this.spins.push(wheel);
    this.label = this.print(this.lines(spec.init), w - 0.08, h, inkOn(paint(p)), 0, h / 2, d / 2 + 0.004);
    this.size(w, h + (made ? 0.2 : 0.15), d);
  }
  private lines(p: Props): LineStyle[] {
    return p.sub ? [{ text: p.text, size: 0.26 }, { text: p.sub, size: 0.16, weight: 500, alpha: 0.85 }] : [{ text: p.text, size: 0.28 }];
  }
  protected override change(p: Props) {
    const on = p.spin;
    this.lamp.color.set('#8a97a0').lerp(new THREE.Color(PAINTS.yellow), on);
    this.lamp.emissive.copy(this.lamp.color);
    this.lamp.emissiveIntensity = 0.05 + on * 0.55;
    if (this.last.text !== undefined && (this.last.text !== p.text || this.last.sub !== p.sub)) this.reprint(this.label, this.lines(p), (this.spec.opts.w ?? 1.15) - 0.08, this.spec.opts.h ?? 0.62, inkOn(p.color || PAINTS.ink));
  }
}

// ---------------------------------------------------------------- machines

class Host extends Actor {
  private label: THREE.Mesh;
  constructor(spec: ActorSpec) {
    super(spec);
    const { w = 9, h = 0.5, d = 4, paint: p = 'steel' } = spec.opts;
    const c = paint(p);
    this.mesh(rbox(w, h, d, 0.09), this.mat('paint', p, { follow: true }), 0, -h / 2, 0);
    const line = this.mat('matte', inkOn(c) === '#ffffff' ? '#ffffff' : 'white', { opacity: 0.75 });
    const i = 0.16; const t = 0.05;
    const m = this.mesh(cached(`hl${w},${d}`, () => merge([
      place(box(w - 2 * i, 0.012, t), 0, 0.006, d / 2 - i), place(box(w - 2 * i, 0.012, t), 0, 0.006, -d / 2 + i),
      place(box(t, 0.012, d - 2 * i), w / 2 - i, 0.006, 0), place(box(t, 0.012, d - 2 * i), -w / 2 + i, 0.006, 0),
    ])), line);
    m.castShadow = false;
    if (w > 3 && d > 2) for (const [x, z] of [[-1, -1], [1, -1]] as const) this.model('bollard', { dark: this.mat('steel', 'ink') }, undefined, undefined, { at: [x * (w / 2 - 0.36), 0, z * (d / 2 - 0.36)] });
    this.label = this.print([{ text: spec.init.text, size: h * 0.68, weight: 720 }], w - 0.4, h, inkOn(c), 0, -h / 2, d / 2 + 0.004, { align: 'left' });
    this.size(w, h, d);
    this.centre.y = -h / 2;
    this.top = 0;
  }
  protected override change(p: Props) {
    if (this.last.text !== undefined && this.last.text !== p.text) {
      const { w = 9, h = 0.5 } = this.spec.opts;
      this.reprint(this.label, [{ text: p.text, size: h * 0.68, weight: 720 }], w - 0.4, h, inkOn(p.color), 'left');
    }
  }
}

class Block extends Actor {
  private label: THREE.Mesh;
  private lid?: THREE.Mesh;
  constructor(spec: ActorSpec) {
    super(spec);
    const { w = 2, h = 0.8, d = 1, paint: p = 'white' } = spec.opts;
    this.mesh(rbox(w, h, d, (spec.opts.r as number) ?? 0.08), this.mat(spec.opts.glass ? 'glass' : 'paint', p, { follow: true, opacity: spec.opts.glass ? 0.2 : undefined }), 0, h / 2, 0);
    this.label = this.print(this.lines(spec.init), w - 0.1, h, spec.opts.glass ? PAINTS.ink : inkOn(paint(p)), 0, h / 2, d / 2 + 0.004);
    if (spec.opts.lid) this.lid = this.print([{ text: spec.opts.lid as string, size: Math.min(0.34, d * 0.4) }], w - 0.1, d - 0.1, inkOn(paint(p)), 0, h + 0.006, 0, { rx: -Math.PI / 2 });
    this.size(w, h, d);
  }
  private lines(p: Props): LineStyle[] {
    const { h = 0.8 } = this.spec.opts;
    const size = (this.spec.opts.size as number) ?? Math.min(0.32, h * 0.5);
    const rows = p.text.split('\n').map((text) => ({ text, size }));
    return p.sub ? [...rows, { text: p.sub, size: size * 0.66, weight: 500, alpha: 0.88 }] : rows;
  }
  protected override change(p: Props) {
    void this.lid;
    if (this.last.text !== undefined && (this.last.text !== p.text || this.last.sub !== p.sub || inkOn(this.last.color!) !== inkOn(p.color))) {
      const { w = 2, h = 0.8 } = this.spec.opts;
      this.reprint(this.label, this.lines(p), w - 0.1, h, this.spec.opts.glass ? PAINTS.ink : inkOn(p.color));
    }
  }
}

class Daemon extends Actor {
  private win: THREE.MeshStandardMaterial;
  constructor(spec: ActorSpec) {
    super(spec);
    const p = (spec.opts.paint as string) ?? 'yellow';
    const coat = this.mat('paint', p, { follow: true });
    this.win = this.mat('light', '#7fc4ea') as THREE.MeshStandardMaterial;
    if (!this.model('daemon', { paint: coat, white: this.mat('paint', 'white'), light: this.win, dark: this.mat('paint', 'ink'), steel: this.mat('steel', 'steel') })) {
    this.mesh(rbox(1.9, 0.7, 1.3, 0.07), coat, 0, 0.35, 0);
    this.mesh(rbox(1.66, 0.62, 1.1, 0.06), this.mat('paint', 'white'), 0, 0.98, 0);
    this.mesh(rbox(1.68, 0.3, 1.12, 0.04), this.win, 0, 1.03, 0);
    this.mesh(cached('dmposts', () => merge([-0.55, -0.18, 0.18, 0.55].map((x) => place(box(0.05, 0.3, 1.15), x, 1.03, 0)))), this.mat('paint', 'white'));
    this.mesh(rbox(1.86, 0.12, 1.3, 0.05), this.mat('paint', 'ink'), 0, 1.35, 0);
    this.mesh(cached('mast', () => merge([place(new THREE.CylinderGeometry(0.025, 0.025, 0.55, 8), 0.6, 1.65, -0.3), place(new THREE.SphereGeometry(0.06, 12, 10), 0.6, 1.95, -0.3)])), this.mat('steel', 'ink'));
    }
    this.print([{ text: spec.init.text, size: 0.34, weight: 740 }], 1.8, 0.7, inkOn(paint(p)), 0, 0.35, 0.655);
    this.size(1.9, 1.5, 1.3);
    this.top = 1.7;
  }
  protected override change(p: Props) { this.win.emissiveIntensity = 0.5 + p.glow * 1.2; }
}

class Terminal extends Actor {
  private scr: THREE.MeshStandardMaterial;
  constructor(spec: ActorSpec) {
    super(spec);
    const { w = 2.7, h = 1.7 } = spec.opts;
    const shell = this.mat('steel', '#c3ced4');
    if (!this.model('terminal', { steel: shell, dark: this.mat('matte', 'ink'), pad: this.mat('steel', '#aab7be') }, [w, 1, 1.5], [2.7, 1, 1.5])) {
    this.mesh(rbox(w, 0.1, 1.5, 0.05), shell, 0, 0.05, 0.35);
    this.mesh(rbox(w * 0.88, 0.02, 0.78, 0.01), this.mat('matte', 'ink'), 0, 0.105, 0.26);
    this.mesh(rbox(w * 0.3, 0.015, 0.36, 0.01), this.mat('steel', '#aab7be'), 0, 0.105, 0.86);
    }
    const lid = new THREE.Group();
    lid.position.set(0, 0.1, -0.38);
    lid.rotation.x = -0.24;
    this.body.add(lid);
    if (!this.model('lid', { steel: shell }, [w, h, 0.08], [2.7, 1.7, 0.08], { parent: lid })) this.mesh(rbox(w, h, 0.08, 0.05), shell, 0, h / 2, 0, lid);
    this.scr = this.mat('matte', '#ffffff') as THREE.MeshStandardMaterial;
    this.mesh(cached(`scr${w},${h}`, () => new THREE.PlaneGeometry(w - 0.16, h - 0.16)), this.scr, 0, h / 2, 0.045, lid);
    this.half.set(w / 2, (h + 0.1) / 2, 0.75);
    this.centre.set(0, (h + 0.1) / 2, 0.2);
    this.top = h + 0.15;
  }
  protected draw(p: Props) {
    const { w = 2.7, h = 1.7 } = this.spec.opts;
    return page(p.text || '$ ', w - 0.16, h - 0.16, { bg: '#0f2835', fg: '#eaf2f5', prompt: '#f2b01e', size: (this.spec.opts.size as number) ?? 0.2 });
  }
  protected override change(p: Props) {
    if (this.last.text !== p.text || this.last.sub !== p.sub || this.last.tone !== p.tone) { this.scr.map = this.draw(p); this.scr.emissiveMap = this.scr.map; this.scr.needsUpdate = true; }
    this.scr.emissive.set('#ffffff'); this.scr.emissiveIntensity = 0.45 * (1 - p.dim * 0.5);
  }
}

/** A laptop showing a web page. `sub` is the address, `text` the page. */
class Browser extends Terminal {
  protected override draw(p: Props) {
    const { w = 2.7, h = 1.7 } = this.spec.opts;
    const bad = p.lamp === PAINTS.bad;
    return page(p.text, w - 0.16, h - 0.16, { bg: '#ffffff', fg: bad ? '#b01e13' : '#12303f', title: p.sub || 'localhost', bar: bad ? PAINTS.bad : PAINTS.blue, sans: true, size: (this.spec.opts.size as number) ?? 0.24 });
  }
  protected override change(p: Props) {
    if (this.last.lamp !== p.lamp) this.last.text = undefined;
    super.change(p);
  }
}

class Registry extends Actor {
  constructor(spec: ActorSpec) {
    super(spec);
    const p = (spec.opts.paint as string) ?? 'blue';
    const W = spec.opts.w ?? 3.2; const D = 1.3; const rows = (spec.opts.rows as number) ?? 2; const step = 0.95;
    const H = rows * step + 0.25;
    const sign = this.mat('paint', p, { follow: true });
    const rack = rows === 2 && this.model('registry', { steel: this.mat('steel', 'slate'), paint: sign }, [W, H + 0.55, D], [3.2, 2.7, 1.3]);
    if (!rack) this.mesh(cached(`rg${W},${rows}`, () => merge([
      ...[-1, 1].flatMap((sx) => [-1, 1].map((sz) => place(box(0.1, H + 0.55, 0.1), sx * (W / 2 - 0.05), (H + 0.55) / 2, sz * (D / 2 - 0.05)))),
      ...Array.from({ length: rows + 1 }, (_, i) => place(box(W, 0.07, D), 0, 0.08 + i * step, 0)),
    ])), this.mat('steel', 'slate'));
    if (!rack) this.mesh(rbox(W + 0.06, 0.5, 0.12, 0.04), sign, 0, H + 0.3, D / 2 - 0.02);
    this.print([{ text: spec.init.text, size: 0.32, weight: 740 }], W - 0.1, 0.5, inkOn(paint(p)), 0, H + 0.3, D / 2 + (rack ? 0.036 : 0.045));
    const cols = Math.round(W / 1.05);
    const tones = ['blue', 'sky', 'teal', 'slate', 'sky', 'blue'];
    const stock = spec.opts.stock === false ? 0 : rows * cols;
    for (let i = 0; i < stock; i++) {
      const cx = ((i % cols) - (cols - 1) / 2) * (W / cols); const cy = 0.12 + Math.floor(i / cols) * step;
      if (spec.opts.gap === i) continue;
      const m = this.mat('paint', tones[i % tones.length]);
      if (rack && this.model('pile', { paint: m, wood: this.mat('matte', '#b59a6d') }, undefined, undefined, { at: [cx, cy, 0] })) continue;
      this.mesh(cached('pile' + (i % 3), () => merge(Array.from({ length: 2 + (i % 3) }, (_, k) => place(rbox(0.8, 0.13, 0.8, 0.03), 0, 0.07 + k * 0.15, 0)))), m, cx, cy, 0);
    }
    this.size(W, H + 0.55, D);
  }
}

class Server extends Actor {
  constructor(spec: ActorSpec) {
    super(spec);
    const { w = 1.1, h = 1.7, d = 1.2, paint: p = 'slate' } = spec.opts;
    const coat = this.mat('paint', p, { follow: true });
    if (!this.model('server', { paint: coat, dark: this.mat('matte', 'ink'), light: this.mat('light', '#59d39a'), steel: this.mat('steel', 'steel') }, [w, h, d], [1.1, 1.7, 1.2], { edge: 0.12 })) {
    this.mesh(rbox(w, h, d, 0.07), coat, 0, h / 2, 0);
    this.mesh(cached(`sv${w},${h},${d}`, () => merge([0, 1, 2, 3].map((i) => place(rbox(w * 0.72, 0.07, 0.03, 0.01), 0, h * 0.42 + i * 0.17, d / 2)))), this.mat('matte', 'ink'));
    this.mesh(cached('svl', () => merge([0, 1, 2].map((i) => place(new THREE.SphereGeometry(0.04, 10, 8), -0.18 + i * 0.18, 0, 0)))), this.mat('light', '#59d39a'), 0, h - 0.14, d / 2);
    }
    this.print([{ text: spec.init.text, size: 0.24 }], w - 0.06, 0.34, inkOn(paint(p)), 0, 0.28, d / 2 + 0.006);
    this.size(w, h, d);
  }
}

// ---------------------------------------------------------------- data

class Drum extends Actor {
  private label: THREE.Mesh;
  private R: number; private H: number;
  constructor(spec: ActorSpec) {
    super(spec);
    const R = (spec.opts.w ?? 1.7) / 2; const H = spec.opts.h ?? 1.25; const p = (spec.opts.paint as string) ?? 'green';
    this.R = R; this.H = H;
    if (!this.model('drum', { paint: this.mat('paint', p, { follow: true }), steel: this.mat('steel', 'steel'), dark: this.mat('paint', 'ink') }, [R * 2, H, R * 2], [1.7, 1.25, 1.7], { edge: 0.3 })) {
    this.mesh(cached(`dr${R},${H}`, () => new THREE.CylinderGeometry(R, R, H, 56)), this.mat('paint', p, { follow: true }), 0, H / 2, 0);
    this.mesh(cached(`drr${R},${H}`, () => merge([0.03, H * 0.3, H * 0.7, H - 0.03].map((y) => place(new THREE.TorusGeometry(R + 0.005, 0.035, 10, 56), 0, y, 0, Math.PI / 2)))), this.mat('paint', p, { follow: true, lift: 0.78 }));
    this.mesh(cached(`drl${R}`, () => new THREE.CylinderGeometry(R - 0.08, R - 0.08, 0.05, 56)), this.mat('steel', 'steel'), 0, H + 0.005, 0);
    }
    const arc = 1.9;
    const m = this.mat('print', '#ffffff', { map: this.lines(spec.init) });
    this.label = this.mesh(cached(`drp${R},${H}`, () => new THREE.CylinderGeometry(R + 0.012, R + 0.012, H * 0.4, 32, 1, true, -arc / 2, arc)), m, 0, H / 2, 0);
    this.label.castShadow = false;
    this.size(R * 2, H, R * 2);
  }
  private lines(p: Props) {
    const w = this.R * 1.9; const c = inkOn(p.color || PAINTS.green);
    return lettering(p.sub ? [{ text: p.text, size: 0.24, weight: 720 }, { text: p.sub, size: 0.15, weight: 520 }] : [{ text: p.text, size: 0.28, weight: 720 }], w, this.H * 0.4, 'center', c, 0.12);
  }
  protected override change(p: Props) {
    if (this.last.text !== undefined && (this.last.text !== p.text || this.last.sub !== p.sub)) { const m = this.label.material as THREE.MeshStandardMaterial; m.map = this.lines(p); m.needsUpdate = true; }
  }
}

class Folder extends Actor {
  constructor(spec: ActorSpec) {
    super(spec);
    const { w = 1.7, h = 1.15, paint: p = 'sand' } = spec.opts;
    if (!this.model('folder', { paint: this.mat('paint', p, { follow: true }), deep: this.mat('paint', p, { follow: true, lift: 0.82 }), white: this.mat('matte', 'white') }, [w, h, 0.5], [1.7, 1.15, 0.5], { edge: 0.1 })) {
    this.mesh(rbox(w, h, 0.08, 0.04), this.mat('paint', p, { follow: true, lift: 0.82 }), 0, h / 2 + 0.08, -0.12);
    this.mesh(rbox(w * 0.4, 0.2, 0.08, 0.04), this.mat('paint', p, { follow: true, lift: 0.82 }), -w * 0.28, h + 0.1, -0.12);
    this.mesh(rbox(w * 0.86, h * 0.86, 0.03, 0.01), this.mat('matte', 'white'), 0, h / 2 + 0.1, -0.03);
    const front = this.mesh(rbox(w, h * 0.84, 0.08, 0.04), this.mat('paint', p, { follow: true }), 0, h * 0.42, 0.12);
    front.rotation.x = 0.14;
    }
    const t = this.print([{ text: spec.init.text, size: 0.24 }], w - 0.12, 0.5, inkOn(paint(p)), 0, h * 0.42, 0.166);
    t.rotation.x = 0.14;
    this.size(w, h + 0.2, 0.45);
  }
}

class FileSheet extends Actor {
  private label: THREE.Mesh;
  constructor(spec: ActorSpec) {
    super(spec);
    const { w = 1.05, h = 1.3, paint: p = 'white' } = spec.opts;
    const c = 0.26;
    this.mesh(cached(`fs${w},${h}`, () => {
      const s = new THREE.Shape();
      s.moveTo(-w / 2, 0); s.lineTo(w / 2, 0); s.lineTo(w / 2, h - c); s.lineTo(w / 2 - c, h); s.lineTo(-w / 2, h); s.closePath();
      const g = new THREE.ExtrudeGeometry(s, { depth: 0.05, bevelEnabled: true, bevelSize: 0.012, bevelThickness: 0.012, bevelSegments: 2 });
      g.translate(0, 0, -0.025);
      return g;
    }), this.mat('paint', p, { follow: true }));
    this.mesh(cached('fold', () => { const s = new THREE.Shape(); s.moveTo(0, 0); s.lineTo(c, 0); s.lineTo(0, c); s.closePath(); return new THREE.ExtrudeGeometry(s, { depth: 0.02, bevelEnabled: false }); }), this.mat('paint', p, { follow: true, lift: 0.8 }), w / 2 - c, h - c, 0.03);
    this.mesh(cached(`fl${w},${h}`, () => merge([0.62, 0.5, 0.38].map((f, i) => place(box(w * (0.72 - i * 0.12), 0.035, 0.01), -w * (0.06 + i * 0.06), h * f * 0.62, 0.042)))), this.mat('matte', inkOn(paint(p)), { opacity: 0.28 }));
    this.label = this.print([{ text: spec.init.text, size: 0.21 }], w - 0.06, 0.34, inkOn(paint(p)), 0, h * 0.62, 0.045);
    this.size(w, h, 0.12);
  }
  protected override change(p: Props) {
    if (this.last.text !== undefined && this.last.text !== p.text) this.reprint(this.label, [{ text: p.text, size: 0.21 }], (this.spec.opts.w ?? 1.05) - 0.06, 0.34, inkOn(p.color));
  }
}

/** A large sheet with real lines of text and a highlight that moves from line to line. */
class Doc extends Actor {
  private face: THREE.MeshStandardMaterial;
  private mark: THREE.Mesh;
  constructor(spec: ActorSpec) {
    super(spec);
    const { w = 3, h = 2.6 } = spec.opts;
    this.mesh(rbox(w + 0.1, h + 0.1, 0.09, 0.04), this.mat('paint', 'white'), 0, h / 2 + 0.05, 0);
    this.face = this.mat('matte', '#ffffff') as THREE.MeshStandardMaterial;
    this.mesh(cached(`dc${w},${h}`, () => new THREE.PlaneGeometry(w, h)), this.face, 0, h / 2 + 0.05, 0.05);
    this.mark = this.mesh(cached(`dm${w}`, () => new THREE.PlaneGeometry(w - 0.08, 1)), this.mat('matte', 'yellow', { opacity: 0.38 }), 0, 0, 0.058);
    this.mark.castShadow = false;
    this.half.set(w / 2 + 0.05, h / 2 + 0.05, 0.1);
    this.centre.set(0, h / 2 + 0.05, 0);
    this.top = h + 0.12;
  }
  protected override change(p: Props) {
    const { w = 3, h = 2.6 } = this.spec.opts;
    if (this.last.text !== p.text) {
      this.face.map = page(p.text, w, h, { bg: '#fbfdfd', fg: '#12303f', title: this.spec.opts.title as string, bar: paint((this.spec.opts.paint as string) ?? 'blue'), size: (this.spec.opts.size as number) ?? 0.2 });
      this.face.emissiveMap = this.face.map; this.face.needsUpdate = true;
    }
    this.face.emissive.set('#ffffff'); this.face.emissiveIntensity = 0.18;
    this.mark.visible = p.hl >= 0;
    const { lh } = pageMetrics(p.text.split('\n'), w, h, 0.38, (this.spec.opts.size as number) ?? 0.2);
    this.mark.scale.y = lh;
    this.mark.position.y = h + 0.05 - 0.38 - lh * (p.hl + 0.5);
  }
}

class Cube extends Actor {
  constructor(spec: ActorSpec) {
    super(spec);
    const { w = 0.42, paint: p = 'yellow' } = spec.opts;
    const h = spec.opts.h ?? w; const d = spec.opts.d ?? w;
    this.mesh(rbox(w, h, d, 0.05), this.mat('paint', p, { follow: true }), 0, h / 2, 0);
    if (spec.init.text) this.print([{ text: spec.init.text, size: Math.min(h * 0.5, 0.2) }], w - 0.03, h, inkOn(paint(p)), 0, h / 2, d / 2 + 0.004);
    this.size(w, h, d);
  }
}

// ---------------------------------------------------------------- networking

class Port extends Actor {
  private inner: THREE.MeshPhysicalMaterial;
  private label: THREE.Mesh;
  constructor(spec: ActorSpec) {
    super(spec);
    const p = (spec.opts.paint as string) ?? 'yellow'; const w = 0.95; const h = 1; const t = 0.15;
    const coat = this.mat('paint', p, { follow: true });
    const gate = this.model('port', { paint: coat, dark: this.mat('steel', 'ink'), steel: this.mat('steel', 'steel') });
    if (!gate) this.mesh(cached('port', () => merge([place(box(t, h, 0.24), -w / 2 + t / 2, h / 2, 0), place(box(t, h, 0.24), w / 2 - t / 2, h / 2, 0), place(box(w, t, 0.24), 0, h - t / 2, 0), place(box(w, 0.08, 0.24), 0, 0.04, 0)])), coat);
    this.inner = this.mat('glass', '#7fc4ea', { opacity: 0.35 }) as THREE.MeshPhysicalMaterial;
    this.mesh(box(w - 2 * t, h - t, 0.04), this.inner, 0, h / 2, 0);
    if (!gate) this.mesh(rbox(1.15, 0.38, 0.16, 0.05), coat, 0, h + 0.2, 0);
    this.label = this.print([{ text: spec.init.text, size: 0.28, weight: 740 }], 1.12, 0.38, inkOn(paint(p)), 0, h + 0.2, 0.085);
    this.size(1.15, h + 0.4, 0.24);
  }
  protected override change(p: Props) {
    this.inner.emissive.set('#7fe0ff'); this.inner.emissiveIntensity = p.glow;
    if (this.last.text !== undefined && this.last.text !== p.text) this.reprint(this.label, [{ text: p.text, size: 0.28, weight: 740 }], 1.12, 0.38, inkOn(p.color));
  }
}

class Bridge extends Actor {
  constructor(spec: ActorSpec) {
    super(spec);
    const { w = 3, h = 0.55, d = 0.9, paint: p = 'slate' } = spec.opts;
    this.mesh(rbox(w, h, d, 0.07), this.mat('paint', p, { follow: true }), 0, h / 2, 0);
    const n = Math.floor(w / 0.36);
    if (hasModel('jack.dark') && d >= 0.6) {
      const ink = this.mat('matte', 'ink'); const led = this.mat('light', '#59d39a');
      for (let i = 0; i < n; i++) this.model('jack', { dark: ink, light: led }, undefined, undefined, { at: [(i - (n - 1) / 2) * 0.34, h, -d * 0.12] });
    } else {
    this.mesh(cached(`br${w},${d}`, () => merge(Array.from({ length: n }, (_, i) => place(rbox(0.2, 0.07, 0.16, 0.02), (i - (n - 1) / 2) * 0.34, h + 0.01, -d * 0.24)))), this.mat('matte', 'ink'));
    this.mesh(cached(`brl${w},${d}`, () => merge(Array.from({ length: n }, (_, i) => place(box(0.08, 0.03, 0.05), (i - (n - 1) / 2) * 0.34, h + 0.01, d * 0.1)))), this.mat('light', '#59d39a'));
    }
    this.print([{ text: spec.init.text, size: Math.min(0.3, h * 0.6) }], w - 0.1, h, inkOn(paint(p)), 0, h / 2, d / 2 + 0.004);
    this.size(w, h, d);
  }
}

class Zone extends Actor {
  constructor(spec: ActorSpec) {
    super(spec);
    const { w = 5, d = 3.4, paint: p = 'sky' } = spec.opts;
    const fill = this.mesh(rbox(w, 0.05, d, 0.02), this.mat('matte', p, { follow: true, opacity: 0.5 }), 0, 0.025, 0);
    fill.castShadow = false;
    const t = 0.07;
    const edge = this.mesh(cached(`zn${w},${d}`, () => merge([
      place(box(w, 0.06, t), 0, 0.035, d / 2 - t / 2), place(box(w, 0.06, t), 0, 0.035, -d / 2 + t / 2),
      place(box(t, 0.06, d), w / 2 - t / 2, 0.035, 0), place(box(t, 0.06, d), -w / 2 + t / 2, 0.035, 0),
    ])), this.mat('paint', p, { follow: true, lift: 0.7 }));
    edge.castShadow = false;
    const size = (spec.opts.size as number) ?? 0.32;
    if (spec.init.text) this.print([{ text: spec.init.text, size }], w - 0.3, size + 0.08, PAINTS.ink, 0, 0.068, d / 2 - 0.12 - (size + 0.08) / 2, { rx: -Math.PI / 2, align: 'left' });
    this.size(w, 0.1, d);
  }
}

class Wall extends Actor {
  constructor(spec: ActorSpec) {
    super(spec);
    const { w = 3, h = 2, d = 0.1, paint: p = 'sky' } = spec.opts;
    this.mesh(rbox(w, h, d, 0.03), this.mat('glass', p, { follow: true, opacity: 0.32 }), 0, h / 2, 0);
    this.mesh(cached(`wl${w},${h}`, () => merge([place(box(w, 0.07, d + 0.06), 0, h, 0), place(box(w, 0.07, d + 0.06), 0, 0.035, 0), place(box(0.07, h, d + 0.06), -w / 2, h / 2, 0), place(box(0.07, h, d + 0.06), w / 2, h / 2, 0)])), this.mat('paint', p, { follow: true, lift: 0.75 }));
    if (spec.init.text) this.print([{ text: spec.init.text, size: 0.28 }], w - 0.2, 0.42, PAINTS.ink, 0, h - 0.32, d / 2 + 0.02);
    this.size(w, h, d + 0.06);
  }
}

class Wire extends Actor {
  private tube: THREE.Mesh;
  private head?: THREE.Mesh;
  private r: number;
  curve?: THREE.Curve<THREE.Vector3>;
  private key = '';
  constructor(spec: ActorSpec) {
    super(spec);
    this.r = (spec.opts.r as number) ?? 0.05;
    const m = this.mat('paint', (spec.opts.paint as string) ?? 'slate', { follow: true });
    this.tube = this.mesh(new THREE.BufferGeometry(), m);
    if (spec.opts.arrow) this.head = this.mesh(cached(`hd${this.r}`, () => { const g = new THREE.ConeGeometry(this.r * 2.8, this.r * 6.4, 18); g.rotateX(Math.PI / 2); return g; }), m);
    this.half.set(0, 0, 0); this.centre.set(0, 0, 0); this.top = 0;
  }
  route(a: THREE.Vector3, b: THREE.Vector3, p: Props) {
    const v = Math.max(0.001, p.v);
    const key = [a.x, a.y, a.z, b.x, b.y, b.z, v].map((n) => n.toFixed(3)).join();
    if (key === this.key) return;
    this.key = key;
    this.curve = makeCurve(a, b, (this.spec.opts.arc as number) ?? 0.5, !!this.spec.opts.flat);
    const n = 40;
    const pts = Array.from({ length: n + 1 }, (_, i) => this.curve!.getPointAt((i / n) * v));
    this.tube.geometry.dispose();
    this.tube.geometry = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), n, this.r, 10);
    if (this.head) { const end = pts[n]; const before = pts[n - 2]; this.head.position.copy(end); this.head.lookAt(end.clone().multiplyScalar(2).sub(before)); }
  }
  override apply(p: Props, fog: THREE.Color) {
    super.apply({ ...p, x: 0, y: 0, z: 0, s: p.s > 0.5 ? 1 : 0, ry: 0, rx: 0 }, fog);
    this.root.scale.setScalar(1);
  }
  override dispose() { super.dispose(); this.tube.geometry.dispose(); }
}

/** An arc between two points, or a route along the floor with square turns. */
export function makeCurve(a: THREE.Vector3, b: THREE.Vector3, arc: number, flat = false): THREE.Curve<THREE.Vector3> {
  if (flat) {
    const y = 0.09;
    const midZ = (a.z + b.z) / 2;
    const pts = Math.abs(a.x - b.x) < 0.05 || Math.abs(a.z - b.z) < 0.05
      ? [new THREE.Vector3(a.x, y, a.z), new THREE.Vector3(b.x, y, b.z)]
      : [new THREE.Vector3(a.x, y, a.z), new THREE.Vector3(a.x, y, midZ), new THREE.Vector3(b.x, y, midZ), new THREE.Vector3(b.x, y, b.z)];
    const path = new THREE.CurvePath<THREE.Vector3>();
    const r = 0.25;
    let from = pts[0];
    for (let i = 1; i < pts.length - 1; i++) {
      const cut = (q: THREE.Vector3) => pts[i].clone().add(q.clone().sub(pts[i]).setLength(Math.min(r, q.distanceTo(pts[i]) / 2)));
      const p1 = cut(pts[i - 1]); const p2 = cut(pts[i + 1]);
      path.add(new THREE.LineCurve3(from, p1)); path.add(new THREE.QuadraticBezierCurve3(p1, pts[i], p2)); from = p2;
    }
    path.add(new THREE.LineCurve3(from, pts[pts.length - 1]));
    return path;
  }
  if (arc === 0) return new THREE.LineCurve3(a, b);
  const lift = arc * Math.min(1.6, 0.35 + a.distanceTo(b) * 0.22);
  const m1 = a.clone().lerp(b, 0.25); const m2 = a.clone().lerp(b, 0.75);
  m1.y = Math.max(a.y, b.y) + lift; m2.y = m1.y;
  return new THREE.CubicBezierCurve3(a, m1, m2, b);
}

// ---------------------------------------------------------------- measures and signs

class Gauge extends Actor {
  private fill: THREE.Mesh;
  private H: number;
  constructor(spec: ActorSpec) {
    super(spec);
    const H = spec.opts.h ?? 1.9; this.H = H; const R = 0.27; const p = (spec.opts.paint as string) ?? 'green';
    this.mesh(rbox(0.95, 0.42, 0.75, 0.06), this.mat('paint', 'ink'), 0, 0.21, 0);
    this.print([{ text: spec.init.text, size: 0.22 }], 0.92, 0.42, '#ffffff', 0, 0.21, 0.38);
    this.fill = this.mesh(cached(`gf`, () => { const g = new THREE.CylinderGeometry(R - 0.05, R - 0.05, 1, 28); g.translate(0, 0.5, 0); return g; }), this.mat('paint', p, { follow: true }), 0, 0.42, 0);
    this.mesh(cached(`gg${H}`, () => new THREE.CylinderGeometry(R, R, H, 32, 1, true)), this.mat('glass', '#cfe6f2', { opacity: 0.25 }), 0, 0.42 + H / 2, 0);
    this.mesh(cached(`gr${H}`, () => merge([place(new THREE.TorusGeometry(R, 0.03, 8, 32), 0, 0.43, 0, Math.PI / 2), place(new THREE.TorusGeometry(R, 0.03, 8, 32), 0, 0.42 + H, 0, Math.PI / 2)])), this.mat('steel', 'steel'));
    if (spec.opts.limit !== undefined) this.mesh(cached('glim', () => { const g = new THREE.TorusGeometry(R + 0.05, 0.045, 10, 32); g.rotateX(Math.PI / 2); return g; }), this.mat('paint', 'bad'), 0, 0.42 + H * (spec.opts.limit as number), 0);
    this.size(0.95, H + 0.45, 0.75);
  }
  protected override change(p: Props) { this.fill.scale.y = Math.max(0.001, p.v * this.H); this.fill.visible = p.v > 0.004; }
}

/** A bar that grows to the right as work progresses. */
class Bar extends Actor {
  private fill: THREE.Mesh; private W: number; private label: THREE.Mesh;
  constructor(spec: ActorSpec) {
    super(spec);
    const { w = 3, h = 0.5, d = 0.6, paint: p = 'blue' } = spec.opts; this.W = w;
    this.mesh(rbox(w, 0.08, d + 0.12, 0.03), this.mat('matte', 'steel'), 0, 0.04, 0);
    this.fill = this.mesh(cached(`bf${h},${d}`, () => { const g = new RoundedBoxGeometry(1, h, d, 3, 0.05); g.translate(0.5, 0, 0); return g; }), this.mat('paint', p, { follow: true }), -w / 2, 0.08 + h / 2, 0);
    this.label = this.print([{ text: spec.init.text, size: h * 0.55 }], w - 0.1, h, inkOn(paint(p)), 0, 0.08 + h / 2, d / 2 + 0.012, { align: 'left' });
    this.size(w, h + 0.1, d);
  }
  protected override change(p: Props) {
    this.fill.scale.x = Math.max(0.001, p.v * this.W); this.fill.visible = p.v > 0.004; this.label.visible = p.v > 0.35;
    if (this.last.text !== undefined && this.last.text !== p.text) this.reprint(this.label, [{ text: p.text, size: (this.spec.opts.h ?? 0.5) * 0.55 }], this.W - 0.1, this.spec.opts.h ?? 0.5, inkOn(p.color), 'left');
  }
}

const SHAPES: Record<string, () => THREE.BufferGeometry> = {
  key: () => extruded('key', () => {
    const s = new THREE.Shape(); s.absarc(0, 0.95, 0.34, -Math.PI / 2 + 0.24, Math.PI * 1.5 - 0.24, false);
    s.lineTo(-0.08, 0); s.lineTo(0.08, 0); s.lineTo(0.08, 0.1); s.lineTo(0.28, 0.1); s.lineTo(0.28, 0.22); s.lineTo(0.08, 0.22); s.lineTo(0.08, 0.32); s.lineTo(0.22, 0.32); s.lineTo(0.22, 0.44); s.lineTo(0.08, 0.44); s.closePath();
    const h = new THREE.Path(); h.absarc(0, 0.98, 0.15, 0, Math.PI * 2, true); s.holes.push(h); return s;
  }),
  shield: () => extruded('shield', () => {
    const s = new THREE.Shape(); s.moveTo(0, 0); s.bezierCurveTo(0.45, 0.22, 0.55, 0.55, 0.55, 1.05); s.quadraticCurveTo(0.25, 1.08, 0, 1.25); s.quadraticCurveTo(-0.25, 1.08, -0.55, 1.05); s.bezierCurveTo(-0.55, 0.55, -0.45, 0.22, 0, 0); return s;
  }),
  check: () => extruded('check', () => { const s = new THREE.Shape(); s.moveTo(-0.5, 0.45); s.lineTo(-0.32, 0.62); s.lineTo(-0.12, 0.4); s.lineTo(0.38, 0.98); s.lineTo(0.56, 0.82); s.lineTo(-0.1, 0.05); s.closePath(); return s; }),
  cross: () => extruded('cross', () => { const s = new THREE.Shape(); const a = 0.12, b = 0.45; ([[0, a], [b - a, b], [b, b - a], [a, 0], [b, -b + a], [b - a, -b], [0, -a], [-b + a, -b], [-b, -b + a], [-a, 0], [-b, b - a], [-b + a, b]] as [number, number][]).forEach(([x, y], i) => (i ? s.lineTo(x, y + 0.5) : s.moveTo(x, y + 0.5))); s.closePath(); return s; }),
  gear: () => extruded('gear', () => {
    const s = new THREE.Shape(); const n = 9;
    for (let i = 0; i < n * 4; i++) { const r = i % 4 < 2 ? 0.55 : 0.42; const a = ((i + (i % 4 === 1 ? -0.15 : i % 4 === 2 ? 0.15 : 0)) / (n * 4)) * Math.PI * 2; const x = Math.cos(a) * r; const y = 0.55 + Math.sin(a) * r; if (i) s.lineTo(x, y); else s.moveTo(x, y); }
    s.closePath(); const h = new THREE.Path(); h.absarc(0, 0.55, 0.18, 0, Math.PI * 2, true); s.holes.push(h); return s;
  }),
  clock: () => merge([place(new THREE.CylinderGeometry(0.55, 0.55, 0.14, 40), 0, 0.55, 0, Math.PI / 2)]),
  bug: () => merge([place(new THREE.SphereGeometry(0.3, 20, 16), 0, 0.42, 0), ...[...Array(10)].map((_, i) => { const a = i * 2.4; const y = 1 - (i / 9) * 2; const r = Math.sqrt(1 - y * y); const v = new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r); const g = new THREE.ConeGeometry(0.08, 0.26, 10); g.translate(0, 0.38, 0); g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), v)); g.translate(0, 0.42, 0); return g; })]),
  star: () => extruded('star', () => { const s = new THREE.Shape(); for (let i = 0; i < 10; i++) { const r = i % 2 ? 0.24 : 0.55; const a = Math.PI / 2 + (i * Math.PI) / 5; const x = Math.cos(a) * r, y = 0.52 + Math.sin(a) * r; if (i) s.lineTo(x, y); else s.moveTo(x, y); } s.closePath(); return s; }),
};

class Icon extends Actor {
  constructor(spec: ActorSpec) {
    super(spec);
    const shape = spec.opts.shape as string; const p = (spec.opts.paint as string) ?? 'yellow';
    if (shape === 'lock' && this.model('lock', { paint: this.mat('paint', p, { follow: true }), steel: this.mat('steel', 'steel'), dark: this.mat('matte', 'ink') })) this.size(0.9, 1.2, 0.36);
    else if (shape === 'lock') {
      this.mesh(rbox(0.9, 0.72, 0.36, 0.09), this.mat('paint', p, { follow: true }), 0, 0.36, 0);
      this.mesh(cached('shackle', () => { const g = new THREE.TorusGeometry(0.27, 0.075, 12, 28, Math.PI); g.translate(0, 0, 0); return merge([place(g, 0, 0.86, 0), place(new THREE.CylinderGeometry(0.075, 0.075, 0.2, 14), -0.27, 0.77, 0), place(new THREE.CylinderGeometry(0.075, 0.075, 0.2, 14), 0.27, 0.77, 0)]); }), this.mat('steel', 'slate'));
      this.mesh(cached('hole', () => merge([place(new THREE.CylinderGeometry(0.09, 0.09, 0.03, 20), 0, 0.42, 0.185, Math.PI / 2), place(box(0.07, 0.2, 0.03), 0, 0.28, 0.185)])), this.mat('matte', 'ink'));
      this.size(0.9, 1.2, 0.36);
    } else {
      const g = cached(`ic${shape}`, SHAPES[shape]);
      this.mesh(g, this.mat('paint', p, { follow: true }));
      if (shape === 'clock') {
        this.mesh(cached('cface', () => { const c = new THREE.CylinderGeometry(0.47, 0.47, 0.02, 40); c.rotateX(Math.PI / 2); return c; }), this.mat('matte', 'white'), 0, 0.55, 0.075);
        this.mesh(cached('chands', () => merge([place(box(0.05, 0.34, 0.02), 0, 0.7, 0.095), place(box(0.24, 0.05, 0.02), 0.1, 0.55, 0.095)])), this.mat('matte', 'ink'));
      }
      g.computeBoundingBox();
      const b = g.boundingBox!;
      this.size(b.max.x - b.min.x, b.max.y, b.max.z - b.min.z);
    }
    if (spec.init.text) {
      this.mesh(rbox(1.5, 0.34, 0.14, 0.05), this.mat('paint', 'ink'), 0, -0.24, 0);
      this.print([{ text: spec.init.text, size: 0.21 }], 1.46, 0.34, '#ffffff', 0, -0.24, 0.076);
      this.half.set(0.75, this.half.y + 0.2, 0.2); this.centre.y -= 0.2;
    }
  }
}

class Chip extends Actor {
  constructor(spec: ActorSpec) {
    super(spec);
    const { w = 2, d = 1.1, paint: p = 'green' } = spec.opts;
    this.mesh(rbox(w, 0.12, d, 0.04), this.mat('paint', p, { follow: true }), 0, 0.06, 0);
    this.mesh(rbox(w * 0.94, 0.42, d * 0.86, 0.06), this.mat('paint', 'ink'), 0, 0.33, 0);
    for (const x of [-w * 0.24, w * 0.24]) {
      const fan = new THREE.Group(); fan.position.set(x, 0.56, 0); this.body.add(fan);
      this.mesh(cached('fan', () => merge([place(new THREE.CylinderGeometry(0.1, 0.1, 0.05, 16), 0, 0, 0), ...[0, 1, 2, 3, 4, 5, 6].map((i) => place(rbox(0.09, 0.02, 0.24, 0.01), Math.sin((i * Math.PI * 2) / 7) * 0.2, 0, Math.cos((i * Math.PI * 2) / 7) * 0.2, 0, (i * Math.PI * 2) / 7, 0.3))])), this.mat('steel', 'steel'), 0, 0, 0, fan);
      this.mesh(cached('fanr', () => { const g = new THREE.TorusGeometry(0.36, 0.035, 8, 36); g.rotateX(Math.PI / 2); return g; }), this.mat('steel', 'slate'), x, 0.56, 0);
      this.spins.push(fan);
    }
    this.print([{ text: spec.init.text, size: 0.24 }], w * 0.9, 0.36, '#ffffff', 0, 0.33, d * 0.43 + 0.006);
    this.size(w, 0.6, d);
  }
}

class Agent extends Actor {
  constructor(spec: ActorSpec) {
    super(spec);
    const p = (spec.opts.paint as string) ?? 'orange';
    if (!this.model('robot', { paint: this.mat('paint', p, { follow: true }), white: this.mat('paint', 'white'), dark: this.mat('paint', 'ink'), light: this.mat('light', '#8fe3ff'), steel: this.mat('steel', 'slate') })) {
    this.mesh(rbox(1.1, 0.62, 0.7, 0.14), this.mat('paint', p, { follow: true }), 0, 0.31, 0);
    this.mesh(rbox(0.9, 0.6, 0.66, 0.18), this.mat('paint', 'white'), 0, 0.98, 0);
    this.mesh(rbox(0.72, 0.32, 0.06, 0.1), this.mat('matte', 'ink'), 0, 0.98, 0.32);
    this.mesh(cached('eyes', () => merge([-0.16, 0.16].map((x) => place(new THREE.SphereGeometry(0.06, 14, 12), x, 0.98, 0.345)))), this.mat('light', '#8fe3ff'));
    this.mesh(cached('ant', () => merge([place(new THREE.CylinderGeometry(0.02, 0.02, 0.2, 8), 0, 1.36, 0), place(new THREE.SphereGeometry(0.06, 12, 10), 0, 1.48, 0)])), this.mat('steel', 'slate'));
    }
    this.print([{ text: spec.init.text, size: 0.23 }], 1.05, 0.5, inkOn(paint(p)), 0, 0.31, 0.356);
    this.size(1.1, 1.5, 0.7);
  }
}

// ---------------------------------------------------------------- the harbour

/** A node: a barge with a raised side. Pods stand inside it, on a deck just above the water. */
class Ship extends Actor {
  private label: THREE.Mesh;
  private W: number;
  constructor(spec: ActorSpec) {
    super(spec);
    const { w = 5.4, d = 3.4, paint: p = 'steel' } = spec.opts;
    const h = 0.32;
    this.W = w;
    const hull = this.mat('paint', 'ink'); const deck = this.mat('paint', p, { follow: true }); const trim = this.mat('paint', 'red');
    if (!this.model('barge', { paint: deck, dark: hull, trim, steel: this.mat('steel', 'slate') }, [w, h, d], [5.4, h, 3.4], { edge: 0.9 })) {
      this.mesh(rbox(w - 0.2, 0.045, d - 0.2, 0.01), deck, 0, 0.022, 0);
      for (const s of [-1, 1]) {
        this.mesh(rbox(w, h, 0.13, 0.04), hull, 0, h / 2, s * (d / 2 - 0.065));
        this.mesh(rbox(0.13, h, d - 0.2, 0.04), hull, s * (w / 2 - 0.065), h / 2, 0);
      }
    }
    // The name is on the near side of the hull.
    this.label = this.print(this.lines(spec.init), w - 1.9, 0.25, '#ffffff', -0.2, h * 0.46, d / 2 + 0.014);
    this.size(w, h, d);
    this.centre.y = h / 2;
    this.top = 0.35;
  }
  private lines(p: Props): LineStyle[] { return [{ text: p.text, size: 0.21, weight: 760 }]; }
  protected override change(p: Props) {
    if (this.last.text !== undefined && this.last.text !== p.text) this.reprint(this.label, this.lines(p), this.W - 1.9, 0.25, '#ffffff');
  }
}

/** A Pod: a deck capsule with its containers under a glass cover. */
class PodActor extends Actor {
  private lamp: THREE.MeshStandardMaterial;
  private label: THREE.Mesh;
  private W: number;
  constructor(spec: ActorSpec) {
    super(spec);
    const { w = 1.35, h = 1.05, d = 1.05, paint: p = 'blue' } = spec.opts;
    const boxes = Math.max(1, Math.min(3, (spec.opts.boxes as number) ?? 1));
    this.W = w;
    const coat = this.mat('paint', p, { follow: true });
    const base = this.mat('paint', 'ink');
    const made = this.model('pod', { paint: coat, dark: base, glass: this.mat('glass', '#bfe6ff', { opacity: 0.2 }) }, [w, h, d], [1.35, 1.05, 1.05], { edge: 0.3 });
    if (!made) {
      this.mesh(rbox(w, h * 0.36, d, 0.07), base, 0, h * 0.18, 0);
      this.mesh(rbox(w * 0.94, h * 0.58, d * 0.9, 0.22), this.mat('glass', '#bfe6ff', { opacity: 0.22 }), 0, h * 0.64, 0);
      this.mesh(rbox(w * 0.98, h * 0.06, d * 0.96, 0.03), coat, 0, h * 0.38, 0);
    }
    const size = Math.min(0.42, (w - 0.2) / boxes - 0.08);
    for (let i = 0; i < boxes; i++) {
      const x = (i - (boxes - 1) / 2) * (size + 0.08);
      const crate = new THREE.Group(); crate.position.set(x, h * 0.42, 0); this.body.add(crate);
      if (!this.model('cargo', { paint: coat, dark: base }, [size, size * 0.9, size], [0.42, 0.38, 0.42], { edge: 0.06, parent: crate })) {
        this.mesh(rbox(size, size * 0.9, size, 0.05), coat, 0, size * 0.45, 0, crate);
        this.mesh(rbox(size * 0.7, 0.04, size * 0.7, 0.01), base, 0, size * 0.92, 0, crate);
      }
    }
    this.lamp = this.mat('light', 'steel') as THREE.MeshStandardMaterial;
    this.mesh(cached('lamp', () => new THREE.SphereGeometry(0.09, 16, 12)), this.lamp, w / 2 - 0.14, h + 0.02, d / 2 - 0.14);
    this.label = this.print(this.lines(spec.init), w - 0.12, h * 0.3, '#ffffff', 0, h * 0.18, d / 2 + 0.006);
    this.size(w, h, d);
    this.top = h + 0.14;
  }
  private lines(p: Props): LineStyle[] { return p.sub ? [{ text: p.text, size: 0.17, weight: 720 }, { text: p.sub, size: 0.11, weight: 520, alpha: 0.85 }] : [{ text: p.text, size: 0.2, weight: 720 }]; }
  protected override change(p: Props) {
    if (this.last.lamp !== p.lamp || this.last.dim !== p.dim) {
      const c = new THREE.Color(p.lamp || PAINTS.green);
      this.lamp.color.copy(c); this.lamp.emissive.copy(c);
      this.lamp.emissiveIntensity = p.lamp === PAINTS.steel ? 0.1 : 1.3;
    }
    if (this.last.text !== undefined && (this.last.text !== p.text || this.last.sub !== p.sub)) this.reprint(this.label, this.lines(p), this.W - 0.12, (this.spec.opts.h ?? 1.05) * 0.3, '#ffffff');
  }
}

/** A Service: a beacon, one fixed light that callers steer by. */
class Beacon extends Actor {
  private label: THREE.Mesh;
  private light: THREE.MeshStandardMaterial;
  constructor(spec: ActorSpec) {
    super(spec);
    const { h = 2.1, paint: p = 'yellow' } = spec.opts;
    const coat = this.mat('paint', p, { follow: true }); const white = this.mat('paint', 'white'); const dark = this.mat('paint', 'ink');
    this.light = this.mat('light', 'yellow') as THREE.MeshStandardMaterial;
    if (!this.model('beacon', { paint: coat, white, dark, light: this.light }, [1.1, h, 1.1], [1.1, 2.1, 1.1], { edge: 0.3 })) {
      this.mesh(cached('bfoot', () => new THREE.CylinderGeometry(0.55, 0.6, 0.22, 32)), dark, 0, 0.11, 0);
      const seg = (h - 0.85) / 4;
      for (let i = 0; i < 4; i++) this.mesh(cached(`bseg${i},${h}`, () => new THREE.CylinderGeometry(0.36 - (i + 1) * 0.035, 0.36 - i * 0.035, seg, 32)), i % 2 ? white : coat, 0, 0.22 + seg * (i + 0.5), 0);
      this.mesh(cached('bdeck', () => new THREE.CylinderGeometry(0.33, 0.33, 0.07, 32)), dark, 0, h - 0.6, 0);
      this.mesh(cached('blamp', () => new THREE.CylinderGeometry(0.17, 0.17, 0.32, 24)), this.light, 0, h - 0.4, 0);
      this.mesh(cached('bcap', () => new THREE.ConeGeometry(0.27, 0.26, 32)), dark, 0, h - 0.11, 0);
    }
    this.mesh(rbox(1.7, 0.52, 0.12, 0.05), dark, 0, 0.3, 0.62);
    this.label = this.print(this.lines(spec.init), 1.64, 0.5, '#ffffff', 0, 0.3, 0.686);
    this.size(1.4, h, 1.2);
    this.top = h + 0.1;
  }
  private lines(p: Props): LineStyle[] { return p.sub ? [{ text: p.text, size: 0.22, weight: 740 }, { text: p.sub, size: 0.16, weight: 540, alpha: 0.9 }] : [{ text: p.text, size: 0.25, weight: 740 }]; }
  protected override change(p: Props) {
    const c = new THREE.Color(p.lamp || PAINTS.yellow);
    this.light.color.copy(c); this.light.emissive.copy(c);
    this.light.emissiveIntensity = (p.lamp === PAINTS.steel ? 0.08 : 0.9) + p.glow * 0.6;
    if (this.last.text !== undefined && (this.last.text !== p.text || this.last.sub !== p.sub)) this.reprint(this.label, this.lines(p), 1.64, 0.5, '#ffffff');
  }
}

/** The control plane: the harbour master's tower, with a ship's wheel. */
class Tower extends Actor {
  private label: THREE.Mesh;
  constructor(spec: ActorSpec) {
    super(spec);
    const p = (spec.opts.paint as string) ?? 'blue';
    const coat = this.mat('paint', p, { follow: true }); const white = this.mat('paint', 'white'); const dark = this.mat('paint', 'ink'); const glass = this.mat('glass', '#bfe6ff', { opacity: 0.35 });
    const made = this.model('tower', { paint: coat, white, dark, glass });
    if (!made) {
      this.mesh(rbox(1.9, 0.5, 1.5, 0.08), dark, 0, 0.25, 0);
      this.mesh(cached('tshaft', () => new THREE.CylinderGeometry(0.46, 0.6, 1.9, 8)), white, 0, 1.45, 0);
      this.mesh(rbox(1.5, 0.12, 1.3, 0.04), dark, 0, 2.46, 0);
      this.mesh(rbox(1.3, 0.62, 1.1, 0.08), glass, 0, 2.83, 0);
      this.mesh(rbox(1.55, 0.18, 1.35, 0.06), coat, 0, 3.23, 0);
    }
    const helm = new THREE.Group(); helm.position.set(0, 1.55, 0.66); this.body.add(helm);
    const brass = this.mat('paint', 'yellow');
    if (!this.model('helm', { light: brass }, undefined, undefined, { parent: helm })) this.mesh(cached('helm', () => merge([
      new THREE.TorusGeometry(0.36, 0.045, 10, 36),
      new THREE.CylinderGeometry(0.09, 0.09, 0.1, 20).rotateX(Math.PI / 2),
      ...[...Array(8)].map((_, i) => { const a = (i * Math.PI * 2) / 8; return place(box(0.045, 0.52, 0.045), -Math.sin(a) * 0.24, Math.cos(a) * 0.24, 0, 0, 0, a); }),
    ])), brass, 0, 0, 0, helm);
    this.wheel = helm;
    this.mesh(rbox(1.75, 0.34, 0.1, 0.04), coat, 0, 0.27, 0.78);
    this.label = this.print([{ text: spec.init.text, size: 0.21, weight: 740 }], 1.7, 0.32, inkOn(paint(p)), 0, 0.27, 0.836);
    this.size(1.9, 3.35, 1.6);
  }
  private wheel: THREE.Group;
  override tick(dt: number) { this.wheel.rotation.z -= dt * 1.6 * (this.last.spin ?? 0); }
  protected override change(p: Props) {
    if (p.spin > 0.01 && !this.spins.length) this.spins.push(new THREE.Group());
    if (this.last.text !== undefined && this.last.text !== p.text) this.reprint(this.label, [{ text: p.text, size: 0.21, weight: 740 }], 1.7, 0.32, inkOn(paint((this.spec.opts.paint as string) ?? 'blue')));
  }
}

const KINDS: Record<string, new (s: ActorSpec) => Actor> = {
  ship: Ship, pod: PodActor, beacon: Beacon, tower: Tower,
  container: Container, layer: Layer, process: Process, host: Host, block: Block, daemon: Daemon, terminal: Terminal, browser: Browser,
  registry: Registry, server: Server, drum: Drum, folder: Folder, file: FileSheet, doc: Doc, cube: Cube, port: Port, bridge: Bridge,
  zone: Zone, wall: Wall, wire: Wire, gauge: Gauge, bar: Bar, icon: Icon, chip: Chip, agent: Agent,
};

export function buildActor(spec: ActorSpec): Actor {
  const K = KINDS[spec.kind];
  if (!K) throw new Error(`unknown kind ${spec.kind}`);
  return new K(spec);
}
export { Wire };
