// Files that live in the page. A path maps to its text; a folder is a path that
// ends in "/". Used for the learner's own folder and for the insides of containers.

export const join = (...parts: string[]): string => {
  const out: string[] = [];
  for (const p of parts.join('/').split('/')) { if (!p || p === '.') continue; if (p === '..') out.pop(); else out.push(p); }
  return `/${out.join('/')}`;
};
export const base = (p: string) => p.replace(/\/+$/, '').split('/').pop() ?? '';
export const parent = (p: string) => join(p, '..');

export class Files {
  private map = new Map<string, string>();
  private owners = new Map<string, string>();
  constructor(from: Record<string, string> = {}) { for (const [p, t] of Object.entries(from)) if (p.endsWith('/')) this.mkdir(p); else this.write(p, t); }

  read(p: string): string | undefined { return this.map.get(join(p)); }
  has(p: string) { return this.isFile(p) || this.isDir(p); }
  isFile(p: string) { return this.map.has(join(p)); }
  isDir(p: string) { const d = join(p); if (d === '/') return true; if (this.map.has(`${d}/`)) return true; for (const k of this.map.keys()) if (k.startsWith(`${d}/`)) return true; return false; }
  write(p: string, text: string) { this.map.set(join(p), text); }
  mkdir(p: string) { const d = join(p); if (d !== '/') this.map.set(`${d}/`, ''); }
  /** Removes a file, or a folder with everything in it. */
  remove(p: string) { const d = join(p); this.map.delete(d); for (const k of [...this.map.keys()]) if (k.startsWith(`${d}/`)) this.map.delete(k); }
  /** Names directly inside a folder. Folders end in "/". */
  list(p: string): string[] {
    const d = join(p) === '/' ? '/' : `${join(p)}/`;
    const names = new Set<string>();
    for (const k of this.map.keys()) { if (!k.startsWith(d) || k === d) continue; const rest = k.slice(d.length); const i = rest.indexOf('/'); names.add(i < 0 ? rest : rest.slice(0, i + 1)); }
    return [...names].sort();
  }
  /** Every file under a path, as full paths. */
  walk(p = '/'): string[] { const d = join(p); if (this.isFile(d)) return [d]; const pre = d === '/' ? '/' : `${d}/`; return [...this.map.keys()].filter((k) => k.startsWith(pre) && !k.endsWith('/')).sort(); }
  /** Folders that exist on their own, so that empty ones are not forgotten. */
  folders(): string[] { return [...this.map.keys()].filter((k) => k.endsWith('/')); }
  clone() { const f = new Files(); for (const [k, v] of this.map) f.map.set(k, v); for (const [k, v] of this.owners) f.owners.set(k, v); return f; }
  /** Who a path belongs to: its own owner, or that of the nearest folder above that has one. */
  owner(p: string): string { for (let d = join(p); ; d = parent(d)) { const o = this.owners.get(d); if (o) return o; if (d === '/') return 'root'; } }
  chown(p: string, who: string) { const d = join(p); for (const k of [...this.owners.keys()]) if (k.startsWith(`${d}/`)) this.owners.delete(k); this.owners.set(d, who); }
  owned() { return this.owners; }
  all(): Record<string, string> { return Object.fromEntries(this.map); }
}

/** Files on top of others: reads fall through, writes stay on top. This is what a container's thin layer does. */
export class Layered extends Files {
  private gone = new Set<string>();
  /** folders served from somewhere else, such as a volume */
  mounts: { at: string; to: Files; from: string; ro: boolean }[] = [];
  constructor(private below: Files) { super(); }

  private route(p: string): [Files, string, boolean] | null {
    const q = join(p);
    const m = this.mounts.filter((x) => q === x.at || q.startsWith(`${x.at === '/' ? '' : x.at}/`)).sort((a, b) => b.at.length - a.at.length)[0];
    return m ? [m.to, join(m.from, q.slice(m.at.length)), m.ro] : null;
  }
  private hidden(p: string) { const q = join(p); for (const g of this.gone) if (q === g || q.startsWith(`${g}/`)) return true; return false; }
  override read(p: string) { const r = this.route(p); if (r) return r[0].read(r[1]); return super.read(p) ?? (this.hidden(p) ? undefined : this.below.read(p)); }
  override isFile(p: string) { return this.read(p) !== undefined; }
  override isDir(p: string) { const r = this.route(p); if (r) return r[0].isFile(r[1]) ? false : r[1] === '/' || r[0].isDir(r[1]) || this.mounts.some((m) => m.at === join(p)); return super.isDir(p) || this.mounts.some((m) => m.at.startsWith(`${join(p) === '/' ? '' : join(p)}/`)) || (!this.hidden(p) && this.below.isDir(p)); }
  readOnly(p: string) { return this.route(p)?.[2] ?? false; }
  override write(p: string, t: string) { const r = this.route(p); if (r) { r[0].write(r[1], t); return; } super.write(p, t); }
  override mkdir(p: string) { const r = this.route(p); if (r) { r[0].mkdir(r[1]); return; } super.mkdir(p); }
  override remove(p: string) { const r = this.route(p); if (r) { r[0].remove(r[1]); return; } super.remove(p); if (this.below.has(p)) this.gone.add(join(p)); }
  override list(p: string) {
    const r = this.route(p); if (r) return r[0].list(r[1]);
    const names = new Set(super.list(p));
    for (const n of this.below.list(p)) if (!this.hidden(join(p, n))) names.add(n);
    const d = join(p) === '/' ? '/' : `${join(p)}/`;
    for (const m of this.mounts) if (m.at.startsWith(d) && m.at !== d) { const rest = m.at.slice(d.length).split('/'); names.add(rest.length > 1 || m.to.isDir(m.from) || m.from === '/' ? `${rest[0]}/` : rest[0]); }
    return [...names].sort();
  }
  /** Files of the layers alone, without what is mounted over them. */
  private own(p = '/') { const out = new Set(super.walk(p)); for (const f of this.below.walk(p)) if (!this.hidden(f)) out.add(f); return [...out].sort(); }
  override walk(p = '/') {
    const q = join(p); const inside = (at: string, d: string) => at === d || at.startsWith(d === '/' ? '/' : `${d}/`);
    const from = (m: { at: string; to: Files; from: string }, sub: string) => m.to.walk(join(m.from, sub)).map((x) => join(m.at, x.slice(m.from === '/' ? 0 : join(m.from).length)));
    const over = this.mounts.filter((m) => inside(q, m.at)).sort((a, b) => b.at.length - a.at.length)[0]; if (over) return from(over, q.slice(over.at === '/' ? 0 : over.at.length));
    const under = this.mounts.filter((m) => inside(m.at, q)); return [...this.own(q).filter((f) => !under.some((m) => inside(f, m.at))), ...under.flatMap((m) => from(m, '/'))].sort();
  }
  override owner(p: string): string { const r = this.route(p); if (r) return r[0].owner(r[1]); for (let d = join(p); ; d = parent(d)) { const o = super.owned().get(d) ?? this.below.owned().get(d); if (o) return o; if (d === '/') return 'root'; } }
  override chown(p: string, who: string) { const r = this.route(p); if (r) { r[0].chown(r[1], who); return; } super.chown(p, who); }
  /** What this layer changed, the way `docker diff` lists it. */
  changes(): [('A' | 'C' | 'D'), string][] {
    const out: [('A' | 'C' | 'D'), string][] = [];
    const dirs = new Set<string>();
    for (const f of super.walk('/')) { for (let d = parent(f); d !== '/'; d = parent(d)) if (this.below.isDir(d)) dirs.add(d); out.push([this.below.isFile(f) ? 'C' : 'A', f]); }
    for (const g of this.gone) if (!super.isFile(g)) { for (let d = parent(g); d !== '/'; d = parent(d)) dirs.add(d); out.push(['D', g]); }
    for (const d of dirs) out.push(['C', d]);
    return out.sort((a, b) => a[1].localeCompare(b[1]));
  }
  /** Everything as one flat set, for making an image from it. Mounts are left out. */
  override folders() { return [...new Set([...super.folders(), ...this.below.folders().filter((d) => !this.hidden(d))])]; }
  flat() { const f = new Files(); for (const d of this.folders()) f.mkdir(d); for (const p of this.own('/')) f.write(p, super.read(p) ?? this.below.read(p) ?? ''); for (const [k, v] of this.below.owned()) f.chown(k, v); for (const [k, v] of super.owned()) f.chown(k, v); return f; }
}
