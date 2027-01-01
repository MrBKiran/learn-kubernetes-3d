// The opening scene: a harbour yard where every container is a lesson. Rows are
// the three levels, bays are modules, and the crane holds the next lesson.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import course from '../curriculum.json';
import { inkOn, paint, PAINTS } from './theme';
import { lettering } from './text';
import { hasModel, modelPart } from './models';

const BOX = { w: 1.72, h: 0.76, d: 0.8 };
const GAP = 0.07;
const BAY = 0.75;
export const MODULE_PAINT: Record<string, string> = {
  zero: 'yellow', start: 'orange', architecture: 'blue', objects: 'teal', pods: 'green',
  workloads: 'red', networking: 'sky', config: 'plum', storage: 'slate',
  scheduling: 'orange', scaling: 'green', security: 'red', operations: 'blue', extending: 'yellow',
};

function boxGeometry(): THREE.BufferGeometry {
  const made = modelPart('crate.paint');
  if (made) return made;
  const { w, h, d } = BOX;
  const parts: THREE.BufferGeometry[] = [];
  const add = (bw: number, bh: number, bd: number, x: number, y: number, z: number) => { const g = new THREE.BoxGeometry(bw, bh, bd); g.translate(x, y, z); parts.push(g); };
  add(w - 0.06, h - 0.06, d - 0.06, 0, h / 2, 0);
  const n = 11;
  for (let i = 0; i < n; i++) { const x = -w / 2 + 0.12 + (i * (w - 0.24)) / (n - 1); add(0.075, h - 0.14, d - 0.015, x, h / 2, 0); }
  for (const y of [0.035, h - 0.035]) { add(w, 0.07, 0.07, 0, y, d / 2 - 0.035); add(w, 0.07, 0.07, 0, y, -d / 2 + 0.035); add(0.07, 0.07, d, w / 2 - 0.035, y, 0); add(0.07, 0.07, d, -w / 2 + 0.035, y, 0); }
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) add(0.09, h, 0.09, sx * (w / 2 - 0.045), h / 2, sz * (d / 2 - 0.045));
  for (const z of [-0.22, -0.08, 0.08, 0.22]) add(0.03, h - 0.12, 0.025, w / 2 + 0.005, h / 2, z);
  return mergeGeometries(parts)!;
}

export interface Berth { id: string; title: string; module: string; at: THREE.Vector3; color: string; }

export class Yard {
  group = new THREE.Group();
  berths: Berth[] = [];
  boxes: THREE.InstancedMesh;
  private lamps: THREE.InstancedMesh;
  private crane = new THREE.Group();
  private trolley = new THREE.Group();
  private held: THREE.Mesh;
  private cables: THREE.Mesh;
  private t = 0;
  private lift = -1;
  private next = 0;
  bounds = new THREE.Box3();
  private hover = -1;

  constructor() {
    const rows = course.levels.map((l) => course.modules.filter((m) => m.level === l.id));
    const high = [4, 3, 4];
    const z = [3.5, -0.4, -4.3];
    rows.forEach((mods, r) => {
      const widths = mods.map((m) => Math.ceil(m.lessons.length / high[r]) * (BOX.w + GAP) - GAP);
      const total = widths.reduce((a, b) => a + b, 0) + BAY * (mods.length - 1);
      let x = -total / 2;
      mods.forEach((m, k) => {
        const color = paint(MODULE_PAINT[m.id]);
        m.lessons.forEach((l, i) => {
          const col = Math.floor(i / high[r]); const row = i % high[r];
          this.berths.push({ id: l.id, title: l.title, module: m.title, color, at: new THREE.Vector3(x + BOX.w / 2 + col * (BOX.w + GAP), row * (BOX.h + 0.015), z[r]) });
        });
        const plate = new THREE.Mesh(new THREE.PlaneGeometry(Math.max(widths[k], 1.8), 0.46), new THREE.MeshStandardMaterial({ map: lettering([{ text: m.title, size: 0.31, weight: 700 }], Math.max(widths[k], 1.8), 0.46, 'left', PAINTS.ink, 0.02), transparent: true, roughness: 0.9 }));
        plate.rotation.x = -Math.PI / 2;
        plate.position.set(x + Math.max(widths[k], 1.8) / 2, 0.012, z[r] + BOX.d / 2 + 0.36);
        plate.receiveShadow = true;
        this.group.add(plate);
        x += widths[k] + BAY;
      });
    });
    const geo = boxGeometry();
    const shaded = !!geo.getAttribute('color');
    this.boxes = new THREE.InstancedMesh(geo, new THREE.MeshPhysicalMaterial({ vertexColors: shaded, roughness: 0.5, clearcoat: 0.3, clearcoatRoughness: 0.4 }), this.berths.length);
    this.lamps = new THREE.InstancedMesh(new THREE.SphereGeometry(0.075, 12, 10), new THREE.MeshStandardMaterial({ color: '#49d08d', emissive: '#2fd184', emissiveIntensity: 1.3 }), this.berths.length);
    this.boxes.castShadow = this.boxes.receiveShadow = true;
    const c = new THREE.Color(); const hsl = { h: 0, s: 0, l: 0 };
    this.berths.forEach((b, i) => {
      c.set(b.color).getHSL(hsl);
      c.setHSL(hsl.h, hsl.s * (0.86 + ((i * 7) % 5) * 0.05), hsl.l * (0.88 + ((i * 13) % 7) * 0.045));
      this.boxes.setColorAt(i, c);
      this.bounds.expandByPoint(b.at.clone().add(new THREE.Vector3(BOX.w / 2, BOX.h, BOX.d / 2)));
      this.bounds.expandByPoint(b.at.clone().sub(new THREE.Vector3(BOX.w / 2, 0, BOX.d / 2)));
    });
    this.group.add(this.boxes, this.lamps);

    // gantry crane
    const steel = new THREE.MeshPhysicalMaterial({ color: PAINTS.yellow, roughness: 0.45, clearcoat: 0.3 });
    const dark = new THREE.MeshStandardMaterial({ color: PAINTS.ink, roughness: 0.5, metalness: 0.4 });
    const bar = (w: number, h: number, d: number, x: number, y: number, zz: number, m: THREE.Material = steel, p: THREE.Object3D = this.crane) => { const q = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); q.position.set(x, y, zz); q.castShadow = true; q.receiveShadow = true; p.add(q); return q; };
    const H = 5.4; const zf = 5; const zb = -5.5;
    const made = hasModel('crane.paint');
    const coat = (color: string, metal = 0) => new THREE.MeshPhysicalMaterial({ color, vertexColors: true, roughness: 0.45, metalness: metal, clearcoat: 0.3 });
    const put = (name: string, m: THREE.Material, parent: THREE.Object3D, y = 0) => { const g = modelPart(name); if (!g) return; const q = new THREE.Mesh(g, m); q.position.y = y; q.castShadow = q.receiveShadow = true; parent.add(q); };
    if (made) {
      const glass = new THREE.MeshStandardMaterial({ color: '#7fc4ea', emissive: '#7fc4ea', emissiveIntensity: 0.5, vertexColors: true });
      const [yellow, ink, white] = [coat(PAINTS.yellow), coat(PAINTS.ink, 0.4), coat(PAINTS.white)];
      put('crane.paint', yellow, this.crane); put('crane.dark', ink, this.crane); put('crane.white', white, this.crane); put('crane.light', glass, this.crane);
      put('trolley.dark', ink, this.trolley); put('trolley.paint', yellow, this.trolley);
      this.harbour(geo, coat, glass, ink, white);
    } else {
    for (const zz of [zf, zb]) { for (const x of [-1.25, 1.25]) { bar(0.17, H, 0.17, x, H / 2, zz); bar(0.42, 0.22, 0.42, x, 0.11, zz, dark); } bar(2.67, 0.17, 0.17, 0, H, zz); bar(2.67, 0.13, 0.13, 0, 1.1, zz); }
    for (const x of [-0.62, 0.62]) bar(0.2, 0.3, zf - zb + 1.4, x, H + 0.2, (zf + zb) / 2);
    bar(1.5, 0.26, 0.9, 0, 0.42, 0, dark, this.trolley);
    bar(0.62, 0.5, 0.6, 1.02, -0.02, 0, new THREE.MeshPhysicalMaterial({ color: PAINTS.white, roughness: 0.4 }), this.trolley);
    }
    this.trolley.position.y = H;
    this.crane.add(this.trolley);
    this.cables = new THREE.Mesh(mergeGeometries([-0.6, 0.6].flatMap((x) => [-0.25, 0.25].map((q) => { const g = new THREE.CylinderGeometry(0.014, 0.014, 1, 6); g.translate(x, -0.5, q); return g; })))!, dark);
    this.trolley.add(this.cables);
    this.held = new THREE.Mesh(geo, new THREE.MeshPhysicalMaterial({ vertexColors: shaded, roughness: 0.5, clearcoat: 0.3 }));
    this.held.castShadow = true;
    if (made) put('spreader.paint', coat(PAINTS.yellow), this.held, BOX.h);
    else bar(1.6, 0.1, 0.7, 0, BOX.h + 0.05, 0, dark, this.held);
    this.trolley.add(this.held);
    this.group.add(this.crane);
  }

  /** Behind the last row: the quay edge, the water and a ship being loaded. */
  private harbour(geo: THREE.BufferGeometry, coat: (c: string, m?: number) => THREE.Material, glass: THREE.Material, ink: THREE.Material, white: THREE.Material) {
    const edge = -7.7;
    const water = new THREE.Mesh(new THREE.PlaneGeometry(240, 120), new THREE.MeshPhysicalMaterial({ color: '#2f7f9c', roughness: 0.22, metalness: 0.1, clearcoat: 0.6 }));
    water.rotation.x = -Math.PI / 2; water.position.set(0, 0.012, edge - 60); water.receiveShadow = true;
    const quay = new THREE.Mesh(new THREE.BoxGeometry(240, 0.2, 0.55), new THREE.MeshStandardMaterial({ color: '#e7ecee', roughness: 0.9 }));
    quay.position.set(0, 0.1, edge); quay.castShadow = quay.receiveShadow = true;
    this.group.add(water, quay);
    const stub = modelPart('bollard.dark');
    if (stub) for (let i = -6; i <= 6; i++) { const b = new THREE.Mesh(stub, ink); b.position.set(i * 3, 0.2, edge); b.scale.setScalar(1.5); b.castShadow = true; this.group.add(b); }
    const ship = new THREE.Group();
    ship.position.set(0.5, 0, edge - 3); 
    for (const [part, m] of [['paint', coat(PAINTS.ink)], ['deep', coat('#a9301f')], ['white', white], ['light', glass], ['dark', ink]] as const) {
      const g = modelPart(`ship.${part}`);
      if (g) { const q = new THREE.Mesh(g, m); q.castShadow = q.receiveShadow = true; ship.add(q); }
    }
    const load = [3, 3, 2, 3, 2, 1]; const paints = [PAINTS.steel, PAINTS.teal, PAINTS.white, PAINTS.slate, PAINTS.sky, PAINTS.sand];
    const n = load.reduce((a, b) => a + b, 0) * 3;
    const cargo = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6 }), n);
    const m = new THREE.Matrix4(); const c = new THREE.Color(); let k = 0;
    load.forEach((high, i) => { for (const z of [-0.95, 0, 0.95]) for (let y = 0; y < high; y++) { m.makeScale(0.9, 1, 1.05).setPosition(-4.05 + i * 1.62, 1.5 + y * 0.77, z); cargo.setMatrixAt(k, m); cargo.setColorAt(k++, c.set(paints[(i * 5 + y * 2 + Math.round(z + 1) * 3) % paints.length])); } });
    cargo.castShadow = cargo.receiveShadow = true;
    ship.add(cargo);
    this.group.add(ship);
  }

  /** Mark finished lessons and hang the next one on the crane. */
  progress(done: Record<string, unknown>, nextId: string) {
    this.next = Math.max(0, this.berths.findIndex((b) => b.id === nextId));
    const m = new THREE.Matrix4();
    this.berths.forEach((b, i) => {
      this.boxes.setMatrixAt(i, i === this.next ? m.makeScale(0, 0, 0) : m.makeTranslation(b.at.x, b.at.y, b.at.z));
      this.lamps.setMatrixAt(i, done[b.id] ? m.makeTranslation(b.at.x - BOX.w / 2 + 0.16, b.at.y + BOX.h / 2 + 0.18, b.at.z + BOX.d / 2 + 0.01) : m.makeScale(0, 0, 0));
    });
    this.boxes.instanceMatrix.needsUpdate = true; this.lamps.instanceMatrix.needsUpdate = true;
    this.boxes.computeBoundingSphere();
    const b = this.berths[this.next];
    (this.held.material as THREE.MeshPhysicalMaterial).color.set(b.color);
    for (const c of [...this.held.children]) if (c.name === 'title') this.held.remove(c);
    const plate = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 0.5), new THREE.MeshStandardMaterial({ map: lettering([{ text: b.title, size: 0.25, weight: 720 }], 1.6, 0.5, 'center', inkOn(b.color), 0.06), transparent: true, roughness: 0.6 }));
    plate.name = 'title';
    plate.position.set(0, BOX.h / 2, BOX.d / 2 + 0.012);
    this.held.add(plate);
    this.t = 0; this.lift = -1;
    this.pose(0);
  }

  private pose(k: number) {
    const b = this.berths[this.next];
    const e = k < 0.5 ? 4 * k ** 3 : 1 - (-2 * k + 2) ** 3 / 2;
    this.crane.position.x = b.at.x;
    this.trolley.position.z = b.at.z + (4.1 - b.at.z) * e;
    const rest = b.at.y; const up = 3.1;
    const y = rest + (up - rest) * Math.min(1, e * 1.35);
    const local = y - this.trolley.position.y;
    this.held.position.y = local;
    this.cables.scale.y = Math.max(0.05, -(local + BOX.h) + 0.35);
    this.cables.position.y = 0.35;
  }

  /** One lift after the page opens; then the yard is still. Returns whether it moved. */
  frame(dt: number, still: boolean): boolean {
    if (this.lift === 1) return false;
    this.t += dt;
    const k = still ? 1 : Math.min(1, Math.max(0, (this.t - 0.5) / 2.6));
    this.pose(k);
    if (k >= 1) this.lift = 1;
    return true;
  }

  heldPosition() { return this.held.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0, BOX.h / 2, BOX.d / 2)); }

  pick(ray: THREE.Raycaster): number {
    const hit = ray.intersectObjects([this.boxes, this.held], false)[0];
    return hit ? (hit.object === this.held ? this.next : hit.instanceId ?? -1) : -1;
  }

  /** Lift the hovered container a little. */
  highlight(i: number) {
    if (i === this.hover) return;
    const m = new THREE.Matrix4();
    const set = (k: number, up: number) => { if (k < 0 || k === this.next) return; const b = this.berths[k]; this.boxes.setMatrixAt(k, m.makeTranslation(b.at.x, b.at.y, b.at.z + up)); };
    set(this.hover, 0); set(i, 0.32);
    this.hover = i;
    this.boxes.instanceMatrix.needsUpdate = true;
  }

  berthPoint(i: number) { return i === this.next ? this.heldPosition() : this.berths[i].at.clone().add(new THREE.Vector3(0, BOX.h, BOX.d / 2)); }

  dispose() { this.group.traverse((o) => { if (o instanceof THREE.Mesh) { if (!o.geometry.getAttribute('color')) o.geometry.dispose(); (o.material as THREE.Material).dispose(); } }); this.group.removeFromParent(); }
}
