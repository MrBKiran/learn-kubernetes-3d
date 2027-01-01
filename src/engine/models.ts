// The models made in Blender (models/build.py). One small file holds them all. A
// scene asks for a part by name and size; without the file it draws simple shapes.

import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

type Size = [number, number, number];
const store = new Map<string, THREE.BufferGeometry>();
const made = new Map<string, THREE.BufferGeometry>();

/** Reads the packed file. Parts are named "<model>.<material>". */
export async function readModels(data: ArrayBuffer) {
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const { scene } = await loader.parseAsync(data, '');
  scene.updateMatrixWorld(true);
  scene.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    let n: THREE.Object3D | null = o;
    while (n && !/\./.test((n.userData.name as string) ?? '')) n = n.parent;
    if (n) store.set(n.userData.name as string, plain(o));
  });
}

export async function loadModels(url: string) {
  // A page saved as one file carries the models inside itself.
  if (url.startsWith('data:')) {
    const text = atob(url.slice(url.indexOf(',') + 1));
    const bytes = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
    return readModels(bytes.buffer);
  }
  const r = await fetch(url);
  if (!r.ok) throw new Error(`models: ${r.status}`);
  return readModels(await r.arrayBuffer());
}

export const hasModel = (part: string) => store.has(part);

/** Unpacks the compressed numbers into scene units. */
function plain(mesh: THREE.Mesh): THREE.BufferGeometry {
  const from = mesh.geometry as THREE.BufferGeometry;
  const g = new THREE.BufferGeometry();
  const copy = (name: string, size: number, f: (v: THREE.Vector3) => void) => {
    const a = from.getAttribute(name);
    const out = new Float32Array(a.count * size);
    const v = new THREE.Vector3();
    for (let i = 0; i < a.count; i++) { v.set(a.getX(i), a.getY(i), a.getZ(i)); f(v); v.toArray(out, i * size); }
    g.setAttribute(name, new THREE.BufferAttribute(out, size));
  };
  copy('position', 3, (v) => v.applyMatrix4(mesh.matrixWorld));
  copy('normal', 3, (v) => v.normalize());
  if (from.getAttribute('color')) copy('color', 3, () => {});
  g.setIndex(from.index);
  return g;
}

/**
 * A part, stretched from its own size to the size a scene wants. Everything within
 * `edge` of a side keeps its shape, so corners and rims are not smeared.
 */
export function modelPart(name: string, to?: Size, from?: Size, edge = 0.25): THREE.BufferGeometry | null {
  const src = store.get(name);
  if (!src) return null;
  if (!to || !from || to.every((n, i) => Math.abs(n - from[i]) < 1e-4)) return src;
  const key = `${name}|${to.join()}|${edge}`;
  const hit = made.get(key);
  if (hit) return hit;
  const side = (x: number, a: number, b: number) => {
    const e = Math.min(edge, a * 0.7, b * 0.7);
    const s = Math.sign(x); const m = Math.abs(x);
    return m > a - e ? s * (m - a + b) : (x * (b - e)) / (a - e);
  };
  const g = src.clone();
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    p.setXYZ(i, side(p.getX(i), from[0] / 2, to[0] / 2), side(p.getY(i) - from[1] / 2, from[1] / 2, to[1] / 2) + to[1] / 2, side(p.getZ(i), from[2] / 2, to[2] / 2));
  }
  made.set(key, g);
  return g;
}
