import { useEffect, useMemo, useRef, useState } from 'react';
import course from '../curriculum.json';
import { MODULE_PAINT } from '../engine/yard';
import { paint } from '../engine/theme';
import { byId, LESSONS, setTheme, useProgress } from './store';
import { loadAll } from '../lessons';
import { hasLab } from '../labs/list';
import { TERMS } from '../glossary';
import type { LessonDef } from '../engine/script';

const strip = (s: string) => s.toLowerCase();

interface Hit { id: string; title: string; where: string; }

function find(q: string, all: Record<string, LessonDef> | null): Hit[] {
  const words = strip(q).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const has = (s: string) => words.every((w) => strip(s).includes(w));
  const scored: [number, Hit][] = [];
  for (const l of LESSONS) {
    const d = all?.[l.id];
    if (has(`${l.title} ${l.id}`)) scored.push([0, { id: l.id, title: l.title, where: l.moduleTitle }]);
    else if (d) {
      const keep = d.keep?.find(([a, b]) => has(`${a} ${b}`));
      const step = d.steps.findIndex((s) => has(`${s.title} ${s.text} ${s.code?.lines.join(' ') ?? ''}`));
      if (keep) scored.push([1, { id: l.id, title: l.title, where: keep[0] }]);
      else if (step >= 0) scored.push([2, { id: l.id, title: l.title, where: `Step ${step + 1}: ${d.steps[step].title}` }]);
    }
  }
  // A word from the glossary leads to the lesson that explains it.
  for (const t of TERMS) if (has(t.word) && !scored.some(([n, h]) => !n && h.id === t.lesson)) scored.push([0.5, { id: t.lesson, title: t.word, where: t.means }]);
  return scored.sort((a, b) => a[0] - b[0]).slice(0, 14).map(([, h]) => h);
}

export function Sidebar({ current, open, onClose }: { current: string; open: boolean; onClose: () => void }) {
  const p = useProgress();
  const [q, setQ] = useState('');
  const [all, setAll] = useState<Record<string, LessonDef> | null>(null);
  const [shown, setShown] = useState<string>(byId.get(current)?.module ?? 'zero');
  const box = useRef<HTMLInputElement>(null);
  const hits = useMemo(() => find(q, all), [q, all]);

  useEffect(() => { const m = byId.get(current)?.module; if (m) setShown(m); }, [current]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === '/' && !(e.target instanceof HTMLInputElement)) { e.preventDefault(); box.current?.focus(); } };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, []);

  const total = Object.keys(p.done).length;
  return (
    <aside className={open ? 'side open' : 'side'} aria-label="Course contents">
      <div className="side-head">
        <a className="brand" href="#/">Kube Harbour</a>
        <button type="button" className="quiet side-close" onClick={onClose}>Close</button>
      </div>
      <label className="search">
        <span className="sr">Search the lessons</span>
        <input ref={box} type="search" placeholder="Search lessons and commands" value={q} onFocus={() => { if (!all) loadAll().then(setAll); }} onChange={(e) => setQ(e.target.value)} />
      </label>
      {q.trim() ? (
        <ul className="hits">
          {hits.map((h) => <li key={h.id + h.title}><a href={`#/lesson/${h.id}`} onClick={() => { setQ(''); onClose(); }}><b>{h.title}</b><span>{h.where}</span></a></li>)}
          {!hits.length && <li className="none">No lesson mentions that. Try a command, such as “kubectl logs”, or one word.</li>}
        </ul>
      ) : (
        <nav className="tree">
          {course.levels.map((lv) => (
            <section key={lv.id}>
              <h2>{lv.title}</h2>
              {course.modules.filter((m) => m.level === lv.id).map((m) => {
                const done = m.lessons.filter((l) => p.done[l.id]).length;
                const on = shown === m.id;
                return (
                  <div key={m.id} className="mod">
                    <button type="button" aria-expanded={on} onClick={() => setShown(on ? '' : m.id)}>
                      <i style={{ background: paint(MODULE_PAINT[m.id]) }} />
                      <span>{m.title}</span>
                      <small>{done}/{m.lessons.length}</small>
                    </button>
                    {on && (
                      <ol>
                        {m.lessons.map((l) => (
                          <li key={l.id}>
                            <a href={`#/lesson/${l.id}`} aria-current={l.id === current ? 'page' : undefined} className={p.done[l.id] ? 'done' : undefined} onClick={onClose}>
                              {l.title}{p.done[l.id] ? <span className="sr"> (finished)</span> : null}
                            </a>
                            {hasLab(l.id) && <a className="lab-mark" href={`#/lab/${l.id}`} onClick={onClose}>Lab<span className="sr"> for {l.title}</span></a>}
                          </li>
                        ))}
                      </ol>
                    )}
                  </div>
                );
              })}
            </section>
          ))}
        </nav>
      )}
      <div className="side-foot">
        <span>{total} of {LESSONS.length} finished</span>
        <button type="button" className="quiet" onClick={() => setTheme(p.theme === 'night' ? 'day' : 'night')}>{p.theme === 'night' ? 'Day colours' : 'Night colours'}</button>
      </div>
    </aside>
  );
}
