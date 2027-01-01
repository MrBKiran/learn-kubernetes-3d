// A small terminal: quoting, variables, $(…), pipes, redirects, `&&`, `||`, `;`,
// for, while, if, line continuation and here-documents, plus everyday file
// commands. It knows nothing about the subject of a site; that comes in as
// extra commands.

import type { Clock } from './clock';
import { base, Files, join, parent } from './files';

export interface Ctx {
  sh: Shell; fs: Files; stdin: string; env: Record<string, string>;
  out(s: string): void; err(s: string): void;
  /** waits; ends early on Ctrl+C */
  sleep(ms: number): Promise<void>;
  /** holds the terminal until Ctrl+C, like a program in the foreground */
  hold(): Promise<void>;
  /** like hold, for a program that keeps printing what arrives; tick is called now and then */
  follow(tick: () => void): Promise<void>;
  /** waits for something, or for Ctrl+C, whichever is first; tells which */
  wait(p: Promise<unknown>): Promise<'done' | 'stopped'>;
  /** Shows text that the next call replaces, like a progress display. The last one stays. */
  live(s: string): void;
  /** true when the output goes to a pipe or a file */
  piped: boolean;
}
export type Command = (args: string[], c: Ctx) => number | void | Promise<number | void>;
/** One finished command, kept so a task can look at what was run and what it printed. */
export interface Ran { line: string; argv: string[]; out: string; code: number; }

interface Part { k: 'lit' | 'var' | 'sub' | 'sum'; v: string; d?: string; q: boolean; }
type Tok = { t: 'word'; p: Part[]; raw: string } | { t: 'op'; v: string };
interface Cmd { k: 'cmd'; words: Part[][]; to?: Part[]; add?: boolean; from?: Part[]; here?: string; both?: boolean; mute?: boolean; }
type Node = Cmd | { k: 'pipe'; of: Node[] } | { k: 'for'; name: string; in: Part[][]; body: Step[] } | { k: 'while'; cond: Step[]; until: boolean; body: Step[] } | { k: 'if'; arms: { cond: Step[]; body: Step[] }[]; other?: Step[] } | { k: 'group'; body: Step[] };
interface Step { op: string; node: Node; bg?: boolean; }

export class SyntaxTrouble extends Error {}

export interface ShellOptions {
  fs: Files; clock: Clock; commands?: Record<string, Command>; cwd?: string; env?: Record<string, string>; prompt?: (sh: Shell) => string;
  /** how the shell calls itself in its error messages */
  name?: string;
  /** true for a shell in the background: its waits do not move a test's clock */
  behind?: boolean;
  /** why a path may not be written, or '' */
  may?: (path: string) => string;
  /** finds a command that is not in the list */
  find?: (name: string) => Command | undefined;
  /** takes whole lines instead of the shell, for prompts such as redis-cli */
  repl?: (line: string, sh: Shell) => void | Promise<void>;
  onExit?: (code: number) => void;
}

const KEY = new Set(['for', 'do', 'done', 'while', 'until', 'if', 'then', 'elif', 'else', 'fi', '(', ')', '{', '}']);

export class Shell {
  /** how many characters fit on a line of the terminal, for displays that fill it */
  static cols = 82;
  cwd: string; env: Record<string, string>; fs: Files; clock: Clock; commands: Record<string, Command>;
  history: string[] = []; ran: Ran[] = []; code = 0;
  /** a shell opened inside this one, such as `docker exec -it web sh` */
  inner: Shell | null = null;
  /** 'live' text replaces the live text before it until something else is printed */
  onOut: (s: string, kind: 'out' | 'err' | 'live') => void = () => {};
  onClear: () => void = () => {};
  onEdit: ((path: string) => void) | null = null;
  closed = false; stopped = false; waited = 0;
  private stops = new Set<() => void>();

  constructor(public o: ShellOptions) {
    this.fs = o.fs; this.clock = o.clock; this.cwd = o.cwd ?? '/'; this.env = { ...o.env };
    this.commands = { ...FILE_COMMANDS, wait: async (_a, c) => { await c.wait(Promise.all(this.jobs)); return 0; }, ...o.commands };
  }

  get prompt() { return this.o.prompt ? this.o.prompt(this) : '$ '; }
  get top(): Shell { return this.inner ? this.inner.top : this; }

  /** Opens a shell inside this one. The next lines go to it until it exits. */
  open(sh: Shell) { sh.ran = this.ran; sh.onOut = this.onOut; sh.onClear = this.onClear; sh.onEdit = null; this.inner = sh; return sh; }

  /** Whether what was typed so far needs another line. */
  static open(text: string): boolean {
    if (/(^|[^\\])\\$/.test(text)) return true;
    const h = text.match(/<<-?\s*(['"]?)([A-Za-z_]+)\1/);
    if (h) return !text.split('\n').slice(1).some((l) => l.trim() === h[2]);
    let q = ''; let depth = 0; let word = '';
    const close = () => { if (['for', 'while', 'until', 'if'].includes(word)) depth++; if (['done', 'fi'].includes(word)) depth--; word = ''; };
    let start = true;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (c === '\\' && q !== "'") { i++; continue; }
      if (q) { if (c === q) q = ''; continue; }
      if (c === '"' || c === "'") { q = c; start = false; continue; }
      if (c === '#' && (!i || /\s/.test(text[i - 1]))) { while (i < text.length && text[i] !== '\n') i++; continue; }
      if (/[\s;|&]/.test(c)) { if (word) { const lead = ['do', 'then', 'else'].includes(word); close(); start = lead; } if (/[;|&\n]/.test(c)) start = true; continue; }
      if (start || word) { word += c; start = false; }
    }
    close();
    return q !== '' || depth > 0;
  }

  /** Cuts pasted or prepared text into whole commands, so that each goes to the shell that is open by then. */
  static split(text: string): string[] {
    const out: string[] = []; let kept = '';
    for (const l of text.split('\n')) { kept = kept ? `${kept}\n${l}` : l; if (!Shell.open(kept)) { if (kept.trim()) out.push(kept); kept = ''; } }
    if (kept.trim()) out.push(kept);
    return out;
  }

  interrupt() { if (this.inner) { this.inner.interrupt(); return; } this.stopped = true; for (const f of [...this.stops]) f(); }

  /** Runs what was typed, in the innermost open shell. */
  async run(text: string): Promise<number> {
    const sh = this.top;
    const code = await sh.exec(text);
    let up: Shell = this;
    while (up.inner && !up.inner.closed) up = up.inner;
    if (up.inner?.closed) { const gone = up.inner; up.inner = null; gone.o.onExit?.(gone.code); }
    return code;
  }

  async exec(text: string): Promise<number> {
    this.stopped = false;
    const line = text.trim();
    if (!line) return this.code;
    this.history.push(line);
    if (this.o.repl) { await this.o.repl(line, this); return this.code; }
    return this.script(line, this.onOut);
  }

  /** Runs shell text and sends what it prints to `print`. */
  async script(text: string, print: Shell['onOut'], stdin = ''): Promise<number> {
    let steps: Step[];
    try { steps = new Parser(text).all(); } catch (e) {
      if (!(e instanceof SyntaxTrouble)) throw e;
      print(`${this.o.name ?? 'bash'}: ${e.message}\n`, 'err');
      return (this.code = 2);
    }
    return this.steps(steps, print, stdin);
  }

  private jobs = new Set<Promise<number>>();
  private async steps(list: Step[], print: Shell['onOut'], stdin = ''): Promise<number> {
    let first = true;
    for (const s of list) {
      if (this.stopped) return (this.code = 130);
      if (this.closed) return this.code;
      if (!first && ((s.op === '&&' && this.code !== 0) || (s.op === '||' && this.code === 0))) continue;
      first = false;
      if (s.bg) { const j = this.node(s.node, print, stdin).finally(() => this.jobs.delete(j)); this.jobs.add(j); this.code = 0; } else this.code = await this.node(s.node, print, stdin);
    }
    return this.code;
  }

  private async node(n: Node, print: Shell['onOut'], stdin: string): Promise<number> {
    if (n.k === 'cmd') return this.command(n, print, stdin, false);
    if (n.k === 'group') return this.steps(n.body, print, stdin);
    if (n.k === 'if') { for (const a of n.arms) if (await this.steps(a.cond, print) === 0) return this.steps(a.body, print); return n.other ? this.steps(n.other, print) : 0; }
    if (n.k === 'for') { const words = (await Promise.all(n.in.map((w) => this.expand(w)))).flat(); let code = 0; for (const w of words) { if (this.stopped || this.closed) break; this.env[n.name] = w; code = await this.steps(n.body, print); } return code; }
    if (n.k === 'while') {
      let code = 0; let spins = 0;
      while (!this.stopped && !this.closed && (await this.steps(n.cond, print) === 0) !== n.until) {
        const before = this.waited;
        code = await this.steps(n.body, print);
        // A loop that never waits would freeze the page, so it gets a short breath.
        if (this.waited === before && ++spins > 20) await this.wait(120);
      }
      return code;
    }
    let feed = stdin; let code = 0;
    for (const [i, x] of n.of.entries()) {
      const last = i === n.of.length - 1; let kept = '';
      const to: Shell['onOut'] = last ? print : (s, kind) => { if (kind === 'out') kept += s; else print(s, kind === 'live' ? 'err' : kind); };
      code = x.k === 'cmd' ? await this.command(x, to, feed, !last) : await this.node(x, to, feed);
      feed = kept;
      if (this.stopped) return 130;
    }
    return code;
  }

  private async command(p: Cmd, print: Shell['onOut'], fed: string, piped: boolean): Promise<number> {
    let argv: string[] = [];
    for (const w of p.words) argv.push(...await this.expand(w));
    const extra: Record<string, string> = {};
    while (argv.length && /^[A-Za-z_]\w*=/.test(argv[0]) && !p.words[0]?.[0]?.q) { const k = argv[0].indexOf('='); extra[argv[0].slice(0, k)] = argv[0].slice(k + 1); argv = argv.slice(1); }
    const to = p.to ? (await this.expand(p.to))[0] ?? '' : undefined;
    let kept = ''; let seen = '';
    let live = '';
    const settle = () => { if (live) { seen += live; live = ''; } };
    const write = (s: string, kind: 'out' | 'err') => { settle(); if (!s) return; seen += s; if (kind === 'err' && p.mute && !p.both) return; if (to !== undefined && (kind === 'out' || p.both)) { kept += s; return; } print(s, kind === 'err' && p.both ? 'out' : kind); };
    const me = this.o.name ?? 'bash';
    let stdin = p.here ?? fed;
    if (p.here !== undefined && !p.here.startsWith('\u0000')) stdin = await this.fill(p.here); else if (p.here) stdin = p.here.slice(1);
    if (p.from) { const f = (await this.expand(p.from))[0] ?? ''; const t = this.fs.read(this.path(f)); if (t === undefined) { print(`${me}: ${f}: ${NO}\n`, 'err'); return 1; } stdin = t; }
    if (to !== undefined && to !== '/dev/null') {
      const f = this.path(to); const why = this.fs.isDir(f) ? 'Is a directory' : !this.fs.isDir(parent(f)) ? NO : this.o.may?.(f) ?? '';
      if (why) { print(me === 'bash' ? `bash: ${to}: ${why}\n` : `sh: can't create ${to}: ${why === NO ? 'nonexistent directory' : why}\n`, 'err'); return 1; }
    }
    let code = 0;
    if (!argv.length) Object.assign(this.env, extra);
    else {
      const cmd = this.commands[argv[0]] ?? this.o.find?.(argv[0]);
      if (!cmd) { write(me === 'bash' ? `bash: ${argv[0]}: command not found\n` : `sh: ${argv[0]}: not found\n`, 'err'); code = 127; } else {
        const c: Ctx = {
          sh: this, fs: this.fs, stdin, env: { ...this.env, ...extra }, piped: piped || to !== undefined, out: (s) => write(s, 'out'), err: (s) => write(s, 'err'),
          live: (s) => { live = s; if (to === undefined && !piped) print(s, 'live'); },
          sleep: (ms) => this.wait(ms), hold: () => (this.clock.fast && !this.o.behind ? (this.beside() ? this.clock.pass(11_000) : Promise.resolve()) : this.halt()), wait: (x) => this.either(x),
          follow: async (tick) => {
            // a container's program runs beside everything else, so it can keep looking
            if (!this.o.behind) { await c.hold(); tick(); return; }
            const stop = this.halt();
            while (!this.stopped) { await Promise.race([this.clock.later(1000), stop]); if (!this.stopped) tick(); }
          },
        };
        code = (await cmd(argv.slice(1), c)) ?? 0;
        if (live) { const last = live; settle(); if (to !== undefined || piped) print(last, 'err'); }
      }
    }
    if (to !== undefined && to !== '/dev/null') { const f = this.path(to); this.fs.write(f, (p.add ? this.fs.read(f) ?? '' : '') + kept); }
    if (argv.length) { this.ran.push({ line: argv.join(' '), argv, out: seen, code }); if (this.ran.length > 400) this.ran.shift(); }
    return code;
  }

  /** For tests: what somebody does beside the terminal while a command holds it. */
  meanwhile: (() => void | Promise<void>) | null = null;
  private beside() { const f = this.meanwhile; if (!f) return null; this.meanwhile = null; const off = this.clock.timer(3000, () => { over = true; void f(); }); let over = false; return () => { if (over) return; off(); this.meanwhile = f; }; }

  /** Ends when Ctrl+C is pressed. */
  halt() { return new Promise<void>((done) => { if (this.stopped) { done(); return; } const f = () => { this.stops.delete(f); done(); }; this.stops.add(f); }); }
  async wait(ms: number) { this.waited++; if (this.stopped) return; if (this.o.behind) { await Promise.race([this.clock.later(ms), this.halt()]); return; } if (this.clock.fast) { await this.clock.pass(ms); return; } await Promise.race([this.clock.pass(ms), this.halt()]); }
  private async either(p: Promise<unknown>): Promise<'done' | 'stopped'> { if (this.clock.fast && !this.o.behind) { const back = this.beside(); let done = false; await this.clock.until(p.then(() => { done = true; }, () => { done = true; }), 180_000); back?.(); return done ? 'done' : 'stopped'; } return Promise.race([p.then(() => 'done' as const, () => 'done' as const), this.halt().then(() => 'stopped' as const)]); }

  /** A word after quotes, variables, $(…) and * have been worked out. */
  private async expand(parts: Part[]): Promise<string[]> {
    const words: { s: string; star: boolean }[] = []; let cur: { s: string; star: boolean } | null = null;
    const add = (s: string, star = false) => { cur ??= { s: '', star: false }; cur.s += s; cur.star ||= star; };
    for (const [i, p] of parts.entries()) {
      if (p.k === 'lit') { let v = p.v; if (!p.q && !i && (v === '~' || v.startsWith('~/'))) v = (this.env.HOME ?? '/root') + v.slice(1); add(v, !p.q && /[*?]/.test(v)); continue; }
      const v = await this.work(p);
      if (p.q) { add(v); continue; }
      const bits = v.split(/\s+/);
      bits.forEach((b, k) => { if (k) { if (cur) words.push(cur); cur = null; } if (b) add(b); });
    }
    if (cur) words.push(cur);
    return words.flatMap((w) => (w.star ? this.glob(w.s) : [w.s]));
  }
  private async work(p: Part) { return p.k === 'lit' ? p.v : p.k === 'var' ? this.value(p) : p.k === 'sum' ? this.sum(p.v) : (await this.capture(p.v)).replace(/\n+$/, ''); }
  /** Whole-number arithmetic, `$((1 + n))`. */
  private sum(src: string): string {
    const t = src.replace(/\$?([A-Za-z_]\w*)/g, (_m, n) => this.env[n] || '0').match(/\d+|[-+*/%()]/g) ?? []; let i = 0;
    const atom = (): number => { const x = t[i++]; if (x === '(') { const v = add(); i++; return v; } if (x === '-') return -atom(); return parseInt(x ?? '0', 10); };
    const mul = (): number => { let v = atom(); while (['*', '/', '%'].includes(t[i])) { const o = t[i++]; const w = atom(); v = o === '*' ? v * w : o === '/' ? Math.trunc(v / w) : v % w; } return v; };
    const add = (): number => { let v = mul(); while (['+', '-'].includes(t[i])) v = t[i++] === '+' ? v + mul() : v - mul(); return v; };
    return String(add());
  }
  private value(p: Part) { if (p.v === '?') return String(this.code); if (p.v === '$') return '1'; const v = this.env[p.v] ?? ''; return v || p.d || ''; }
  private async capture(src: string) { let s = ''; const keep = this.code; await this.script(src, (x, kind) => { if (kind === 'out') s += x; else this.onOut(x, 'err'); }); this.code = this.code || keep; return s; }
  private async fill(text: string) { let out = ''; for (const p of new Parser(text).inside(text)) out += await this.work(p); return out; }
  private glob(v: string): string[] {
    const dir = v.includes('/') ? v.slice(0, v.lastIndexOf('/') + 1) : ''; const pat = v.slice(dir.length);
    const re = new RegExp(`^${pat.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`);
    const hits = this.fs.list(this.path(dir || '.')).map((n) => n.replace(/\/$/, '')).filter((n) => re.test(n) && (pat.startsWith('.') || !n.startsWith('.')));
    return hits.length ? hits.map((n) => dir + n) : [v];
  }

  path(p: string) { return p.startsWith('/') ? join(p) : join(this.cwd, p); }
  /** Why a path can't be written, or ''. */
  deny(p: string) { return this.o.may?.(p) ?? ''; }

  /** Words that could finish what is being typed. */
  complete(line: string): string[] {
    const word = line.match(/(\S*)$/)![1];
    if (!/\s/.test(line.trimStart())) return Object.keys(this.commands).filter((c) => c.startsWith(word) && /^\w/.test(c)).sort();
    const dir = word.includes('/') ? word.slice(0, word.lastIndexOf('/') + 1) : '';
    return this.fs.list(this.path(dir || '.')).map((n) => dir + n).filter((n) => n.startsWith(word));
  }
}

class Parser {
  private toks: Tok[] = []; private i = 0; private heres: string[] = [];
  constructor(private src: string) {}

  all(): Step[] {
    let src = this.src.replace(/\\\n/g, ' ');
    // Lift here-documents out before the line is cut into words.
    for (;;) {
      const h = src.match(/<<-?\s*(['"]?)([A-Za-z_]+)\1/);
      if (!h) break;
      const at = h.index!; const eol = src.indexOf('\n', at);
      const lines = eol < 0 ? [] : src.slice(eol + 1).split('\n'); const end = lines.findIndex((l) => l.trim() === h[2]);
      const body = lines.slice(0, end < 0 ? undefined : end).join('\n');
      this.heres.push((h[1] ? '\u0000' : '') + (body ? `${body}\n` : ''));
      src = `${src.slice(0, at)} \u0001${this.heres.length - 1}\u0001 ${eol < 0 ? '' : src.slice(at + h[0].length, eol)}${end < 0 ? '' : `\n${lines.slice(end + 1).join('\n')}`}`;
    }
    this.toks = this.lex(src);
    const out = this.list([]);
    if (this.i < this.toks.length) throw new SyntaxTrouble(`syntax error near unexpected token \`${this.show(this.toks[this.i])}'`);
    return out;
  }
  private show(t?: Tok) { return !t ? 'newline' : t.t === 'op' ? (t.v === '\n' ? 'newline' : t.v) : t.raw; }
  private word(): string { const t = this.toks[this.i]; return t?.t === 'word' ? t.raw : ''; }
  private eat(w: string) { const t = this.toks[this.i]; if (this.show(t) !== w) throw new SyntaxTrouble(`syntax error near unexpected token \`${this.show(t)}'`); this.i++; }
  private breaks() { let n = 0; while (this.toks[this.i]?.t === 'op' && [';', '\n'].includes((this.toks[this.i] as { v: string }).v)) { this.i++; n++; } return n; }

  private list(end: string[]): Step[] {
    const out: Step[] = []; let op = ''; this.breaks();
    while (this.i < this.toks.length && !end.includes(this.word()) && !(this.toks[this.i].t === 'op' && end.includes((this.toks[this.i] as { v: string }).v))) {
      const step: Step = { op, node: this.pipe() }; out.push(step);
      const t = this.toks[this.i];
      if (!t) break;
      if (t.t !== 'op') throw new SyntaxTrouble(`syntax error near unexpected token \`${this.show(t)}'`);
      if (end.includes(t.v)) break;
      if (t.v === '&') { step.bg = true; this.i++; op = ';'; this.breaks(); continue; }
      if (!['&&', '||', ';', '\n'].includes(t.v)) throw new SyntaxTrouble(`syntax error near unexpected token \`${this.show(t)}'`);
      op = t.v === '\n' ? ';' : t.v; this.i++; this.breaks();
    }
    return out;
  }
  private pipe(): Node { const of = [this.one()]; while (this.toks[this.i]?.t === 'op' && (this.toks[this.i] as { v: string }).v === '|') { this.i++; while (this.show(this.toks[this.i]) === 'newline' && this.toks[this.i]) this.i++; of.push(this.one()); } return of.length === 1 ? of[0] : { k: 'pipe', of }; }
  private one(): Node {
    const w = this.word();
    if (w === 'for') { this.i++; const name = this.word(); this.i++; this.eat('in'); const words: Part[][] = []; while (this.toks[this.i]?.t === 'word') words.push((this.toks[this.i++] as { p: Part[] }).p); this.breaks(); this.eat('do'); const body = this.list(['done']); this.eat('done'); return { k: 'for', name, in: words, body }; }
    if (w === 'while' || w === 'until') { this.i++; const cond = this.list(['do']); this.eat('do'); const body = this.list(['done']); this.eat('done'); return { k: 'while', until: w === 'until', cond, body }; }
    if (w === 'if') { this.i++; const arms = []; let other: Step[] | undefined; for (;;) { const cond = this.list(['then']); this.eat('then'); arms.push({ cond, body: this.list(['elif', 'else', 'fi']) }); if (this.word() === 'elif') { this.i++; continue; } if (this.word() === 'else') { this.i++; other = this.list(['fi']); } this.eat('fi'); break; } return { k: 'if', arms, other }; }
    if (this.toks[this.i]?.t === 'op' && (this.toks[this.i] as { v: string }).v === '(') { this.i++; const body = this.list([')']); this.eat(')'); return { k: 'group', body }; }
    if (w === '{') { this.i++; const body = this.list(['}']); this.eat('}'); return { k: 'group', body }; }
    if (KEY.has(w)) throw new SyntaxTrouble(`syntax error near unexpected token \`${w}'`);
    const c: Cmd = { k: 'cmd', words: [] };
    for (; this.i < this.toks.length; this.i++) {
      const t = this.toks[this.i];
      if (t.t === 'word') { const h = t.raw.match(/^\u0001(\d+)\u0001$/); if (h) c.here = this.heres[+h[1]]; else c.words.push(t.p); continue; }
      if (t.v === '2>&1') { c.both = true; continue; }
      if (['>', '>>', '<', '2>', '&>'].includes(t.v)) {
        const f = this.toks[++this.i]; if (!f || f.t !== 'word') throw new SyntaxTrouble(`syntax error near unexpected token \`${this.show(f)}'`);
        if (t.v === '<') c.from = f.p; else if (t.v === '2>') c.mute = true; else { c.to = f.p; c.add = t.v === '>>'; if (t.v === '&>') c.both = true; }
        continue;
      }
      break;
    }
    if (!c.words.length && !c.to && c.here === undefined) throw new SyntaxTrouble(`syntax error near unexpected token \`${this.show(this.toks[this.i])}'`);
    return c;
  }

  private lex(s: string): Tok[] {
    const out: Tok[] = []; let p: Part[] = []; let raw = '';
    const lit = (v: string, q: boolean) => { const l = p[p.length - 1]; if (l && l.k === 'lit' && l.q === q) l.v += v; else p.push({ k: 'lit', v, q }); };
    const push = () => { if (p.length) out.push({ t: 'word', p, raw }); p = []; raw = ''; };
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (c === "'") { const j = s.indexOf("'", i + 1); if (j < 0) throw new SyntaxTrouble("unexpected EOF while looking for matching `''"); lit(s.slice(i + 1, j), true); raw += s.slice(i, j + 1); i = j; continue; }
      if (c === '"') {
        let j = i + 1; while (j < s.length && s[j] !== '"') { if (s[j] === '\\') j++; else if (s.startsWith('$(', j)) j = this.close(s, j + 1); j++; }
        if (j >= s.length) throw new SyntaxTrouble('unexpected EOF while looking for matching `"\'');
        const inner = this.inside(s.slice(i + 1, j)); if (!inner.length) lit('', true); else p.push(...inner);
        raw += s.slice(i, j + 1); i = j; continue;
      }
      if (c === '\\') { lit(s[i + 1] ?? '', true); raw += s.slice(i, i + 2); i++; continue; }
      if (c === '#' && !p.length) { while (i < s.length && s[i] !== '\n') i++; i--; continue; }
      if (c === '\n') { push(); out.push({ t: 'op', v: '\n' }); continue; }
      if (/\s/.test(c)) { push(); continue; }
      if (c === '$' || c === '`') { const [part, n] = this.dollar(s, i, false); if (part) { p.push(part); raw += s.slice(i, i + n); i += n - 1; continue; } }
      if (!p.length && s.startsWith('2>&1', i)) { out.push({ t: 'op', v: '2>&1' }); i += 3; continue; }
      const two = s.slice(i, i + 2);
      if (!p.length && (two === '2>' || two === '&>')) { out.push({ t: 'op', v: two }); i++; continue; }
      if (['&&', '||', '>>'].includes(two)) { push(); out.push({ t: 'op', v: two }); i++; continue; }
      if ('|;<>&()'.includes(c)) { push(); out.push({ t: 'op', v: c }); continue; }
      lit(c, false); raw += c;
    }
    push();
    return out;
  }
  private close(s: string, open: number) { let d = 0; for (let j = open; j < s.length; j++) { if (s[j] === "'" ) { const k = s.indexOf("'", j + 1); if (k > 0) { j = k; continue; } } if (s[j] === '(') d++; if (s[j] === ')' && --d === 0) return j; } throw new SyntaxTrouble("unexpected EOF while looking for matching `)'"); }
  private dollar(s: string, i: number, q: boolean): [Part | null, number] {
    if (s[i] === '`') { const j = s.indexOf('`', i + 1); return j < 0 ? [null, 0] : [{ k: 'sub', v: s.slice(i + 1, j), q }, j - i + 1]; }
    if (s.startsWith('$((', i)) { const j = this.close(s, i + 1); return [{ k: 'sum', v: s.slice(i + 3, j - 1), q }, j - i + 1]; }
    if (s[i + 1] === '(') { const j = this.close(s, i + 1); return [{ k: 'sub', v: s.slice(i + 2, j), q }, j - i + 1]; }
    const m = s.slice(i).match(/^\$(?:\{([A-Za-z_]\w*)(?::?-([^}]*))?\}|([A-Za-z_]\w*)|([?$]))/);
    return m ? [{ k: 'var', v: m[1] ?? m[3] ?? m[4], d: m[2], q }, m[0].length] : [null, 0];
  }
  /** The parts of double-quoted text. */
  inside(s: string): Part[] {
    const p: Part[] = []; const lit = (v: string) => { const l = p[p.length - 1]; if (l?.k === 'lit') l.v += v; else p.push({ k: 'lit', v, q: true }); };
    for (let i = 0; i < s.length; i++) {
      if (s[i] === '\\' && '"\\$`'.includes(s[i + 1])) { lit(s[++i]); continue; }
      if (s[i] === '$' || s[i] === '`') { const [x, n] = this.dollar(s, i, true); if (x) { p.push(x); i += n - 1; continue; } }
      lit(s[i]);
    }
    return p;
  }
}

/** Splits `-la x --long` into letters and the rest. */
export const flags = (args: string[]) => { const f = new Set<string>(); const rest: string[] = []; for (const a of args) if (/^-[A-Za-z]+$/.test(a)) for (const c of a.slice(1)) f.add(c); else rest.push(a); return { f, rest }; };
const nl = (s: string) => (s === '' || s.endsWith('\n') ? s : `${s}\n`);
const NO = 'No such file or directory';

/** The input of a filter: named files, or what came through the pipe. */
const input = (names: string[], c: Ctx, cmd: string): string | null => {
  if (!names.length || names[0] === '-') return c.stdin;
  let out = '';
  for (const n of names) { const p = c.sh.path(n); const t = c.fs.read(p); if (t === undefined) { c.err(cmd === 'cat' && c.sh.o.name === 'sh' ? `cat: can't open '${n}': ${NO}\n` : `${cmd}: ${n}: ${c.fs.isDir(p) ? 'Is a directory' : NO}\n`); return null; } out += nl(t); }
  return out;
};
/** Copies a file or a folder's contents, keeping who owns them. */
export const copyInto = (from: Files, p: string, to: Files, dst: string) => { if (from.isFile(p)) { to.write(dst, from.read(p)!); return; } to.mkdir(dst); for (const x of from.walk(p)) to.write(join(dst, x.slice(p === '/' ? 0 : p.length)), from.read(x)!); };

/** A pattern as sed and grep read it: + ? ( ) { } | mean themselves unless a backslash stands in front, and ^ and $ only count at the ends. */
const basic = (p: string) => p.replace(/\\([\s\S])|[+?(){}|^$]/g, (x, c, at: number) => (c !== undefined ? ('+?(){}|'.includes(c) ? c : x) : x === '^' ? (at === 0 ? x : '\\^') : x === '$' ? (at === p.length - 1 ? x : '\\$') : `\\${x}`));

export const FILE_COMMANDS: Record<string, Command> = {
  pwd: (_, c) => c.out(`${c.sh.cwd}\n`),
  cd: (a, c) => { const p = c.sh.path(a[0] ?? c.env.HOME ?? '/'); if (!c.fs.isDir(p)) { c.err(c.sh.o.name === 'sh' ? `sh: cd: can't cd to ${a[0]}: ${NO}\n` : `bash: cd: ${a[0]}: ${c.fs.isFile(p) ? 'Not a directory' : NO}\n`); return 1; } c.sh.cwd = p; return 0; },
  ls: (args, c) => {
    const { f, rest } = flags(args); let code = 0;
    const row = (n: string, p: string, d: boolean) => `${d ? 'drwxr-xr-x' : '-rw-r--r--'}    1 ${c.fs.owner(p).padEnd(8)} ${String(d ? 4096 : (c.fs.read(p) ?? '').length).padStart(8)} ${n}\n`;
    const show = (dir: string) => {
      const list = c.fs.list(dir).filter((n) => f.has('a') || f.has('A') || !n.startsWith('.'));
      if (f.has('l')) for (const n of list) c.out(row(n.replace(/\/$/, ''), join(dir, n), n.endsWith('/')));
      else if (list.length) { const names = list.map((n) => n.replace(/\/$/, '')); c.out(`${names.join(c.piped || f.has('1') ? '\n' : '  ')}\n`); }
    };
    const all = rest.length ? rest : ['.'];
    for (const n of all) { const p = c.sh.path(n); if (c.fs.isFile(p)) c.out(f.has('l') ? row(n, p, false) : `${n}\n`); else if (c.fs.isDir(p)) { if (f.has('d')) { c.out(f.has('l') ? row(n, p, true) : `${n}\n`); continue; } if (all.length > 1) c.out(`${n}:\n`); show(p); } else { c.err(c.sh.o.name === 'sh' ? `ls: ${n}: ${NO}\n` : `ls: cannot access '${n}': ${NO}\n`); code = 1; } }
    return code;
  },
  cat: (args, c) => { const { f, rest } = flags(args); const t = input(rest, c, 'cat'); if (t === null) return 1; c.out(f.has('n') ? t.replace(/\n$/, '').split('\n').map((l, i) => `${String(i + 1).padStart(6)}  ${l}\n`).join('') : t); return 0; },
  echo: (a, c) => { const n = a[0] === '-n'; const e = a[0] === '-e'; const s = (n || e ? a.slice(1) : a).join(' '); c.out((e ? s.replace(/\\n/g, '\n').replace(/\\t/g, '\t') : s) + (n ? '' : '\n')); },
  printf: (a, c) => { let i = 1; c.out((a[0] ?? '').replace(/\\n/g, '\n').replace(/\\t/g, '\t').replace(/%[sd]/g, () => a[i++] ?? '')); },
  mkdir: (args, c) => { const { f, rest } = flags(args); for (const n of rest) { const p = c.sh.path(n); if (c.fs.has(p)) { if (f.has('p')) continue; c.err(`mkdir: can't create directory '${n}': File exists\n`); return 1; } const why = !f.has('p') && !c.fs.isDir(parent(p)) ? NO : c.sh.deny(p); if (why) { c.err(`mkdir: can't create directory '${n}': ${why}\n`); return 1; } c.fs.mkdir(p); } return 0; },
  touch: (a, c) => { for (const n of a) { const p = c.sh.path(n); const why = !c.fs.isDir(parent(p)) ? NO : c.sh.deny(p); if (why) { c.err(`touch: ${n}: ${why}\n`); return 1; } if (!c.fs.isFile(p)) c.fs.write(p, ''); } return 0; },
  rm: (args, c) => { const { f, rest } = flags(args); let code = 0; for (const n of rest) { const p = c.sh.path(n); if (!c.fs.has(p)) { if (!f.has('f')) { c.err(`rm: can't remove '${n}': ${NO}\n`); code = 1; } continue; } if (!c.fs.isFile(p) && !f.has('r') && !f.has('R')) { c.err(`rm: '${n}' is a directory\n`); code = 1; continue; } const why = c.sh.deny(p); if (why) { c.err(`rm: can't remove '${n}': ${why}\n`); code = 1; continue; } c.fs.remove(p); } return code; },
  cp: (args, c) => { const { f, rest } = flags(args); const to = rest.pop(); if (!to || !rest.length) { c.err('cp: missing file operand\n'); return 1; } for (const n of rest) { const p = c.sh.path(n); const dst = c.sh.path(to); const into = c.fs.isDir(dst) ? join(dst, base(p)) : dst; const why = !c.fs.has(p) ? '' : c.sh.deny(into); if (why) { c.err(`cp: can't create '${to}': ${why}\n`); return 1; } if (!c.fs.has(p)) { c.err(`cp: can't stat '${n}': ${NO}\n`); return 1; } if (!c.fs.isFile(p) && !['r', 'R', 'a'].some((x) => f.has(x))) { c.err(`cp: omitting directory '${n}'\n`); return 1; } copyInto(c.fs, p, c.fs, into); } return 0; },
  mv: (args, c) => { const { rest } = flags(args); const to = rest.pop(); if (!to || !rest.length) { c.err('mv: missing file operand\n'); return 1; } for (const n of rest) { const p = c.sh.path(n); const dst = c.sh.path(to); const into = c.fs.isDir(dst) ? join(dst, base(p)) : dst; if (!c.fs.has(p)) { c.err(`mv: can't rename '${n}': ${NO}\n`); return 1; } const why = c.sh.deny(into) || c.sh.deny(p); if (why) { c.err(`mv: can't rename '${n}': ${why}\n`); return 1; } copyInto(c.fs, p, c.fs, into); c.fs.remove(p); } return 0; },
  grep: (args, c) => { const { f, rest } = flags(args); const pat = rest.shift(); if (pat === undefined) { c.err('Usage: grep [-ivnc] PATTERN [FILE]...\n'); return 2; } const t = input(rest, c, 'grep'); if (t === null) return 2; let re: RegExp; try { re = new RegExp(f.has('F') ? pat.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : pat, f.has('i') ? 'i' : ''); } catch { re = new RegExp(pat.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')); } const hits = (t ? t.replace(/\n$/, '').split('\n') : []).map((l, i) => [l, i + 1] as const).filter(([l]) => re.test(l) !== f.has('v')); if (f.has('c')) c.out(`${hits.length}\n`); else if (!f.has('q')) c.out(hits.map(([l, i]) => `${f.has('n') ? `${i}:` : ''}${l}\n`).join('')); return hits.length ? 0 : 1; },
  head: (args, c) => { const { n, files } = count(args); const t = input(files, c, 'head'); if (t === null) return 1; if (t) c.out(t.replace(/\n$/, '').split('\n').slice(0, n).map((l) => `${l}\n`).join('')); return 0; },
  tail: async (args, c) => {
    // -F is -f that also waits for the file to appear
    const follow = args.includes('-f') || args.includes('-F');
    const { n, files } = count(args.filter((x) => x !== '-f' && x !== '-F'));
    if (args.includes('-F') && files.length === 1) {
      const path = c.sh.path(files[0]);
      let seen = '';
      const show = () => { const now = c.fs.read(path) ?? ''; if (now.length > seen.length) c.out(seen ? now.slice(seen.length) : now.replace(/\n$/, '').split('\n').slice(-n).map((l) => `${l}\n`).join('')); seen = now; };
      show();
      await c.follow(show);
      return 0;
    }
    const t = input(files, c, 'tail'); if (t === null) return 1;
    if (t) c.out(t.replace(/\n$/, '').split('\n').slice(-n).map((l) => `${l}\n`).join(''));
    if (follow) await c.hold();
    return 0;
  },
  base64: (args, c) => {
    const { f, rest } = flags(args.map((x) => (x === '--decode' ? '-d' : x)));
    const t = input(rest, c, 'base64'); if (t === null) return 1;
    if (f.has('d')) {
      try { c.out(new TextDecoder().decode(Uint8Array.from(atob(t.replace(/\s/g, '')), (x) => x.charCodeAt(0)))); }
      catch { c.err('base64: invalid input\n'); return 1; }
    } else c.out(`${btoa(String.fromCharCode(...new TextEncoder().encode(t))).replace(/(.{76})/g, '$1\n').replace(/\n$/, '')}\n`);
    return 0;
  },
  wc: (args, c) => { const { f, rest } = flags(args); const t = input(rest, c, 'wc'); if (t === null) return 1; const l = (t.match(/\n/g) ?? []).length; const w = t.split(/\s+/).filter(Boolean).length; const which = [f.has('l') && l, f.has('w') && w, f.has('c') && t.length].filter((x) => x !== false); const n = (which.length ? which : [l, w, t.length]).join(' '); c.out(`${n}${rest[0] ? ` ${rest[0]}` : ''}\n`); return 0; },
  sort: (args, c) => { const { f, rest } = flags(args); const t = input(rest, c, 'sort'); if (t === null) return 1; let l = t.replace(/\n$/, '').split('\n').sort(); if (f.has('n')) l.sort((a, b) => parseFloat(a) - parseFloat(b)); if (f.has('r')) l.reverse(); if (f.has('u')) l = [...new Set(l)]; c.out(l.map((x) => `${x}\n`).join('')); return 0; },
  uniq: (args, c) => { const { f, rest } = flags(args); const t = input(rest, c, 'uniq'); if (t === null) return 1; const out: [string, number][] = []; for (const l of t.replace(/\n$/, '').split('\n')) { const p = out[out.length - 1]; if (p && p[0] === l) p[1]++; else out.push([l, 1]); } c.out(out.map(([l, n]) => `${f.has('c') ? `${String(n).padStart(7)} ` : ''}${l}\n`).join('')); return 0; },
  tee: (args, c) => { const { f, rest } = flags(args); for (const n of rest) { const p = c.sh.path(n); const why = c.sh.deny(p); if (why) { c.err(`tee: ${n}: ${why}\n`); continue; } c.fs.write(p, (f.has('a') ? c.fs.read(p) ?? '' : '') + c.stdin); } c.out(c.stdin); },
  sed: (args, c) => { const { f, rest } = flags(args); const s = rest.shift() ?? ''; const m = s.match(/^s(.)((?:\\.|(?!\1).)*)\1((?:\\.|(?!\1).)*)\1(g?)$/); if (!m) { c.err('sed: this lab only knows the form s/old/new/\n'); return 1; } const re = new RegExp(f.has('E') || f.has('r') ? m[2] : basic(m[2]), m[4]); const names = rest.length ? rest : []; const t = input(names, c, 'sed'); if (t === null) return 1; const out = t.split('\n').map((l) => l.replace(re, (...a) => m[3].replace(/\\([\s\S])|&/g, (x, c1) => (x === '&' ? a[0] : /\d/.test(c1) ? a[+c1] ?? '' : c1 === 'n' ? '\n' : c1 === 't' ? '\t' : c1)))).join('\n'); if (f.has('i') && names[0]) c.fs.write(c.sh.path(names[0]), out); else c.out(out); return 0; },
  find: (args, c) => { const at = args[0] && !args[0].startsWith('-') ? args[0] : '.'; const i = args.indexOf('-name'); const re = i >= 0 ? new RegExp(`^${args[i + 1].replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`) : null; const p = c.sh.path(at); for (const x of c.fs.walk(p)) if (!re || re.test(base(x))) c.out(`${at === '/' ? '' : at}${x.slice(p === '/' ? 0 : p.length)}\n`); },
  test: (a, c) => check(a, c), '[': (a, c) => check(a.slice(0, -1), c),
  env: (_, c) => c.out(Object.entries(c.env).map(([k, v]) => `${k}=${v}\n`).join('')),
  printenv: (a, c) => { if (!a.length) { c.out(Object.entries(c.env).map(([k, v]) => `${k}=${v}\n`).join('')); return 0; } if (c.env[a[0]] === undefined) return 1; c.out(`${c.env[a[0]]}\n`); return 0; },
  export: (a, c) => { for (const x of a) { const i = x.indexOf('='); if (i > 0) c.sh.env[x.slice(0, i)] = x.slice(i + 1); } },
  unset: (a, c) => { for (const x of a) delete c.sh.env[x]; },
  sleep: async (a, c) => { if (a[0] === 'infinity') { await c.sh.halt(); return 0; } const n = parseFloat(a[0]) * ({ m: 60, h: 3600, d: 86400 }[a[0]?.slice(-1)] ?? 1); const ms = (n || 0) * 1000;
    // a long wait at your own terminal is skipped: the lab's clock jumps, and everything due happens
    if (!c.sh.o.behind && !c.sh.clock.fast && ms >= 20_000) { c.err(`(the lab's clock jumps ahead ${Math.round(ms / 1000)} seconds, so you do not have to wait)\n`); await c.sh.clock.skip(ms); return 0; }
    await c.sleep(ms); return 0; },
  date: (_, c) => c.out(`${new Date(c.sh.clock.now()).toUTCString().replace(/^(\w+), (\d+) (\w+) (\d+) ([\d:]+) GMT$/, (_m, w, d, mo, y, t) => `${w} ${mo} ${String(+d).padStart(2)} ${t} UTC ${y}`)}\n`),
  true: () => 0, ':': () => 0, false: () => 1,
  clear: (_, c) => c.sh.onClear(),
  history: (_, c) => c.out(c.sh.history.map((l, i) => `${String(i + 1).padStart(4)}  ${l}\n`).join('')),
  edit: (a, c) => { if (!a[0]) { c.err('usage: edit <file>\n'); return 1; } if (!c.sh.onEdit) { c.err('There is no editor in here. Edit the file outside, or write it with: echo "text" > file\n'); return 1; } const p = c.sh.path(a[0]); if (c.fs.isDir(p)) { c.err(`edit: ${a[0]} is a folder\n`); return 1; } if (!c.fs.isFile(p)) c.fs.write(p, ''); c.sh.onEdit(p); return 0; },
  set: () => 0, cls: (_, c) => c.sh.onClear(),
  exec: async (a, c) => { const f = c.sh.commands[a[0]] ?? c.sh.o.find?.(a[0]); if (!f) { c.err(`${c.sh.o.name ?? 'bash'}: exec: ${a[0]}: not found\n`); c.sh.closed = true; return 127; } const code = (await f(a.slice(1), c)) ?? 0; c.sh.closed = true; return code; },
  exit: (a, c) => { c.sh.closed = true; return a[0] ? parseInt(a[0], 10) || 0 : c.sh.code; },
};
for (const other of ['nano', 'vi', 'vim', 'code']) FILE_COMMANDS[other] = FILE_COMMANDS.edit;

function check(a: string[], c: Ctx): number {
  if (a[0] === '!') return check(a.slice(1), c) ? 0 : 1;
  const yes = (b: boolean) => (b ? 0 : 1);
  if (a.length === 2) { const p = c.sh.path(a[1]); return yes(({ '-f': c.fs.isFile(p), '-d': c.fs.isDir(p), '-e': c.fs.has(p), '-s': !!c.fs.read(p), '-z': a[1] === '', '-n': a[1] !== '' } as Record<string, boolean>)[a[0]] ?? false); }
  if (a.length === 3) { const [x, o, y] = a; return yes(({ '=': x === y, '==': x === y, '!=': x !== y, '-eq': +x === +y, '-ne': +x !== +y, '-gt': +x > +y, '-lt': +x < +y, '-ge': +x >= +y, '-le': +x <= +y } as Record<string, boolean>)[o] ?? false); }
  return yes(a.length === 1 && a[0] !== '');
}
function count(args: string[]) { let n = 10; const files: string[] = []; for (let i = 0; i < args.length; i++) { const m = args[i].match(/^-n?(\d+)$/); if (m) n = +m[1]; else if (args[i] === '-n') n = +args[++i]; else files.push(args[i]); } return { n, files }; }
