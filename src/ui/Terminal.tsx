import { memo, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ClipboardEvent, type KeyboardEvent } from 'react';
import { Shell } from '../lab/core/shell';

type Kind = 'in' | 'out' | 'err';
interface Row { id: number; k: Kind; t: string; at?: string; }

const WRONG = /error|cannot|can't|could not|couldn't|failed|denied|invalid|no such|not found|unknown|refused|conflict|must |requires|not (a|supported|allowed|running|simulated)|usage:|unable to (?!find image)|bad |too many|timed out|killed|missing|nothing found|no port|no service|no editor|cowardly|omitting|isn.t|doesn.t|can only|exit status|line \d+:/i;

/** What the terminal shows. It lives outside React, because output can arrive many times a second. */
export class Screen {
  rows: Row[] = []; live = ''; private n = 0; private subs = new Set<() => void>(); private due = false; version = 0;
  subscribe = (f: () => void) => { this.subs.add(f); return () => { this.subs.delete(f); }; };
  snapshot = () => this.version;
  private tell() { if (this.due) return; this.due = true; queueMicrotask(() => { this.due = false; this.version++; this.subs.forEach((f) => f()); }); }

  print(s: string, kind: 'out' | 'err' | 'live') {
    if (kind === 'live') { this.live = s; this.tell(); return; }
    // Programs also send progress and notes to the error stream. Only what went wrong gets the colour for it.
    this.keep(); this.push(kind === 'err' && !WRONG.test(s) ? 'out' : kind, s); this.tell();
  }
  /** The last progress display stays on the screen. */
  keep() { if (this.live) { this.push('out', this.live.endsWith('\n') ? this.live : `${this.live}\n`); this.live = ''; } }
  typed(prompt: string, line: string) { this.keep(); const last = this.rows.at(-1); if (last && last.k !== 'in' && !last.t.endsWith('\n')) last.t += '\n'; this.rows.push({ id: this.n++, k: 'in', t: line, at: prompt }); this.trim(); this.tell(); }
  private push(k: Kind, s: string) {
    // eslint-disable-next-line no-control-regex
    const t = s.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, ''); const last = this.rows.at(-1);
    if (last && last.k === k && last.t.length < 3000) this.rows[this.rows.length - 1] = { ...last, t: last.t + t }; else this.rows.push({ id: this.n++, k, t });
    this.trim();
  }
  private trim() { if (this.rows.length > 600) this.rows.splice(0, this.rows.length - 500); }
  clear() { this.rows = []; this.live = ''; this.tell(); }
}

const HEAD = /^[A-Z][A-Z0-9%()/ ]*? {2,}[A-Z]/;
/** Output as it was printed. Tables stay on one line per row and scroll sideways, everything else wraps. */
const Out = memo(function Out({ k, t, at }: { k: Kind; t: string; at?: string }) {
  if (k !== 'out' || !/^[A-Z].* {2}/m.test(t)) return <pre className={k}>{at !== undefined && <b>{at}</b>}{t}</pre>;
  const parts: { table: boolean; lines: string[] }[] = []; let table = false;
  for (const l of t.replace(/\n$/, '').split('\n')) {
    const head = HEAD.test(l); table = head || (table && / {2}/.test(l)); const last = parts.at(-1);
    if (last && last.table === table && !head) last.lines.push(l); else parts.push({ table, lines: [l] });
  }
  return <>{parts.map((p, i) => <pre key={i} className={p.table ? 'out table' : 'out'}>{p.lines.join('\n')}</pre>)}</>;
});

export function Terminal({ screen, shell, busy, prompt, onRun, onStop, focusKey }: { screen: Screen; shell: Shell | null; busy: boolean; prompt: string; onRun: (commands: string[]) => void; onStop: () => void; focusKey: number }) {
  useSyncExternalStore(screen.subscribe, screen.snapshot, screen.snapshot);
  const [line, setLine] = useState(''); const [held, setHeld] = useState(''); const back = useRef(-1); const draft = useRef('');
  const box = useRef<HTMLDivElement>(null); const input = useRef<HTMLInputElement>(null); const stick = useRef(true); const ruler = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => { const b = box.current; if (b && stick.current) b.scrollTop = b.scrollHeight; });
  useEffect(() => { if (focusKey) input.current?.focus({ preventScroll: true }); }, [focusKey]);

  // Progress displays fill the line, so they have to know how long it is.
  useEffect(() => {
    const b = box.current; const probe = ruler.current; if (!b || !probe) return;
    const fit = () => { const one = probe.getBoundingClientRect().width / 20; if (one) Shell.cols = Math.floor((b.clientWidth - 30) / one); };
    fit(); const ro = new ResizeObserver(fit); ro.observe(b); ro.observe(probe); return () => ro.disconnect();
  }, []);

  const enter = (text: string) => {
    const whole = held ? `${held}\n${text}` : text; stick.current = true; back.current = -1; setLine('');
    if (Shell.open(whole)) { screen.typed(held ? '> ' : prompt, text); setHeld(whole); return; }
    if (held) screen.typed('> ', text);
    setHeld('');
    if (!whole.trim()) { if (!held) screen.typed(prompt, ''); return; }
    onRun([held ? `\u0000${whole}` : whole]);
  };
  const recall = (by: number) => {
    const h = shell?.top.history ?? []; if (!h.length) return;
    if (back.current < 0) draft.current = line;
    const i = Math.min(h.length - 1, Math.max(-1, back.current + by)); back.current = i;
    setLine(i < 0 ? draft.current : h[h.length - 1 - i].split('\n')[0]);
  };
  const key = (e: KeyboardEvent<HTMLInputElement>) => {
    const picked = input.current && input.current.selectionStart !== input.current.selectionEnd;
    if (e.ctrlKey && e.key === 'c' && !picked && !getSelection()?.toString()) { e.preventDefault(); if (busy) onStop(); else { screen.typed(held ? '> ' : prompt, `${line}^C`); setHeld(''); setLine(''); } return; }
    if (busy) return;
    if (e.key === 'Enter') { e.preventDefault(); enter(line); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); recall(1); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); recall(-1); }
    else if (e.ctrlKey && e.key === 'l') { e.preventDefault(); screen.clear(); }
    else if (e.ctrlKey && e.key === 'd' && !line && shell?.inner) { e.preventDefault(); onRun(['exit']); }
    // With nothing typed, Tab goes on to the next control as everywhere else.
    else if (e.key === 'Tab' && !e.shiftKey && line.trim() && shell) {
      e.preventDefault(); const all = shell.top.complete(line); if (!all.length) return;
      const word = line.match(/(\S*)$/)![1]; let same = all[0]; for (const a of all) while (!a.startsWith(same)) same = same.slice(0, -1);
      if (same.length > word.length) setLine(line.slice(0, line.length - word.length) + same + (all.length === 1 && !same.endsWith('/') ? ' ' : ''));
      else if (all.length > 1) { screen.typed(prompt, line); screen.print(`${all.slice(0, 60).join('  ')}\n`, 'out'); }
    }
  };
  const paste = (e: ClipboardEvent<HTMLInputElement>) => {
    const t = e.clipboardData.getData('text').replace(/\r/g, ''); if (!t.includes('\n') || busy) return;
    e.preventDefault(); const text = (line + t).replace(/^\$ /gm, ''); setLine('');
    const parts = Shell.split(held ? `${held}\n${text}` : text); setHeld(''); stick.current = true; onRun(parts);
  };

  return (
    <div className="term" onMouseUp={(e) => { if (!getSelection()?.toString() && !(e.target as HTMLElement).closest('button')) input.current?.focus({ preventScroll: true }); }}>
      <div className="term-scroll" ref={box} onScroll={(e) => { const b = e.currentTarget; stick.current = b.scrollHeight - b.scrollTop - b.clientHeight < 40; }}>
        <div role="log" aria-label="Terminal output">
          {screen.rows.map((r) => <Out key={r.id} k={r.k} t={r.t} at={r.at} />)}
          {screen.live && <div aria-hidden="true"><Out k="out" t={screen.live} /></div>}
        </div>
        <span className="ruler" ref={ruler} aria-hidden="true">{'0'.repeat(20)}</span>
        <div className="term-line">
          <label htmlFor="term-in"><span className="sr">Type a command. Enter runs it, the up arrow brings back the last one.</span><b aria-hidden="true">{busy ? '' : held ? '> ' : prompt}</b></label>
          <input id="term-in" ref={input} value={line} readOnly={busy} onChange={(e) => { setLine(e.target.value); back.current = -1; }} onKeyDown={key} onPaste={paste} autoCapitalize="off" autoCorrect="off" autoComplete="off" spellCheck={false} enterKeyHint="go" />
        </div>
      </div>
      {busy && <button type="button" className="term-stop" onClick={onStop}>Stop (Ctrl+C)</button>}
    </div>
  );
}
