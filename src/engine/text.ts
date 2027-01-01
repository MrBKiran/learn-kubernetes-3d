// Lettering painted onto objects. Each piece of text is drawn once into a
// canvas and reused as a texture.

import * as THREE from 'three';

type AnyCanvas = HTMLCanvasElement;
let makeCanvas = (w: number, h: number): AnyCanvas => {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
};
export const setCanvasFactory = (f: (w: number, h: number) => AnyCanvas) => { makeCanvas = f; };
export const createCanvas2D = (w: number, h: number) => makeCanvas(Math.ceil(w), Math.ceil(h));

export const SANS = '"Archivo Variable", Archivo, Arial, sans-serif';
export const MONO = '"Red Hat Mono Variable", "Red Hat Mono", Consolas, monospace';

/** pixels per scene unit in lettering textures */
const DENSITY = 150;

export function toTexture(canvas: AnyCanvas): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}

export interface LineStyle { text: string; size: number; weight?: number; mono?: boolean; condensed?: boolean; color?: string; alpha?: number; }

const font = (l: LineStyle, px: number) => `${l.weight ?? 650} ${l.condensed === false || l.mono ? '' : 'condensed '}${px}px ${l.mono ? MONO : SANS}`;

const cache = new Map<string, THREE.CanvasTexture>();

/** Lines of lettering fitted into a w by h plate. Text shrinks to fit the width. */
export function lettering(lines: LineStyle[], w: number, h: number, align: 'left' | 'center' = 'center', color = '#ffffff', pad = 0.08): THREE.CanvasTexture {
  const key = JSON.stringify([lines, w, h, align, color, pad]);
  const hit = cache.get(key);
  if (hit) return hit;
  const c = createCanvas2D(w * DENSITY, h * DENSITY);
  const g = c.getContext('2d')!;
  const total = lines.reduce((n, l) => n + l.size, 0) + (lines.length - 1) * 0.06;
  let y = (h - total) / 2;
  g.textBaseline = 'middle';
  g.textAlign = align;
  for (const l of lines) {
    let px = l.size * DENSITY;
    g.font = font(l, px);
    const room = (w - pad * 2) * DENSITY;
    const wide = g.measureText(l.text).width;
    if (wide > room) { px *= room / wide; g.font = font(l, px); }
    g.fillStyle = l.color ?? color;
    g.globalAlpha = l.alpha ?? 1;
    g.fillText(l.text, align === 'left' ? pad * DENSITY : (w * DENSITY) / 2, (y + l.size / 2) * DENSITY + px * 0.04);
    y += l.size + 0.06;
  }
  const t = toTexture(c);
  cache.set(key, t);
  return t;
}

/** A page of text, such as a manifest or a terminal. */
export function page(text: string, w: number, h: number, o: { bg: string; fg: string; size?: number; title?: string; bar?: string; prompt?: string; sans?: boolean }): THREE.CanvasTexture {
  const key = JSON.stringify(['page', text, w, h, o]);
  const hit = cache.get(key);
  if (hit) return hit;
  const D = DENSITY * 1.15;
  const c = createCanvas2D(w * D, h * D);
  const g = c.getContext('2d')!;
  g.fillStyle = o.bg;
  g.fillRect(0, 0, w * D, h * D);
  let top = 0.1;
  if (o.title !== undefined) {
    g.fillStyle = o.bar ?? '#1b66b3';
    g.fillRect(0, 0, w * D, 0.3 * D);
    g.fillStyle = '#fff';
    g.textBaseline = 'middle';
    let px = 0.19 * D;
    g.font = `650 condensed ${px}px ${SANS}`;
    const room = (w - 0.2) * D;
    const wide = g.measureText(o.title).width;
    if (wide > room) { px *= room / wide; g.font = `650 condensed ${px}px ${SANS}`; }
    g.fillText(o.title, 0.1 * D, 0.16 * D);
    top = 0.38;
  }
  const lines = text.split('\n');
  const { px, lh } = pageMetrics(lines, w, h, top, o.size);
  g.font = o.sans ? `650 condensed ${px * D * 1.25}px ${SANS}` : `620 ${px * D}px ${MONO}`;
  g.textBaseline = 'middle';
  lines.forEach((l, i) => {
    const y = (top + lh * (i + 0.5)) * D;
    if (o.prompt && l.startsWith('$ ')) {
      g.fillStyle = o.prompt;
      g.fillText('$', 0.12 * D, y);
      g.fillStyle = o.fg;
      g.fillText(l.slice(2), 0.12 * D + g.measureText('$ ').width, y);
    } else {
      g.fillStyle = o.fg;
      g.fillText(l, 0.12 * D, y);
    }
  });
  const t = toTexture(c);
  cache.set(key, t);
  return t;
}

/** Letter and line size that make `lines` fit; shared with the moving highlight. */
export function pageMetrics(lines: string[], w: number, h: number, top: number, size = 0.2) {
  const cols = Math.max(8, ...lines.map((l) => l.length));
  const px = Math.min(size, (w - 0.24) / (cols * 0.602), (h - top - 0.08) / (lines.length * 1.42));
  return { px, lh: px * 1.42 };
}

export const clearLettering = () => { cache.forEach((t) => t.dispose()); cache.clear(); };
