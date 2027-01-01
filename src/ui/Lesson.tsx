import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { LessonDef } from '../engine/script';
import type { Stage } from '../engine/stage';
import { loadLesson } from '../lessons';
import docTitles from '../doc-titles.json';
import { marks } from '../glossary';
import { hasLab } from '../labs/list';
import { Code } from './Code';
import { byId, finish, LESSONS, visit } from './store';
import { Words } from './Words';

const titles = docTitles as Record<string, string>;

function Check({ def, id }: { def: LessonDef; id: string }) {
  const [pick, setPick] = useState<number | null>(null);
  const { q, options, answer, why } = def.check;
  const right = pick === answer;
  return (
    <div className="check">
      <p className="q">{q}</p>
      <div className="options" role="group" aria-label="Answers">
        {options.map((o, i) => (
          <button key={i} type="button" className={pick === null ? '' : i === answer && right ? 'right' : i === pick ? 'wrong' : ''} aria-pressed={pick === i} onClick={() => { setPick(i); if (i === answer) finish(id); }}>{o}</button>
        ))}
      </div>
      <p className="why" role="status">{pick === null ? '' : right ? `Correct. ${why}` : 'Not that one. Have another look at the steps, then try again.'}</p>
    </div>
  );
}

export function Lesson({ id, step, stage, onMenu }: { id: string; step: number; stage: Stage | null; onMenu: () => void }) {
  const info = byId.get(id)!;
  const [def, setDef] = useState<LessonDef | null>(null);
  const [failed, setFailed] = useState(false);
  const dock = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const shown = useRef<{ id: string; step: number; def: LessonDef | null }>({ id: '', step: -1, def: null });
  const last = def ? def.steps.length : 0;
  const at = Math.min(step, last);
  const next = LESSONS[info.n];

  useEffect(() => {
    let live = true;
    setDef(null); setFailed(false);
    loadLesson(info.module, id).then((d) => { if (!live) return; if (d) setDef(d); else setFailed(true); }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [id, info.module]);

  useEffect(() => { document.title = `${info.title} | Kube Harbour`; }, [info.title]);

  const go = useCallback((n: number) => {
    if (n < 0) return;
    if (n > last) { if (next) location.hash = `#/lesson/${next.id}`; return; }
    location.hash = `#/lesson/${id}/${n + 1}`;
  }, [id, last, next]);

  // Keep the scene clear of the code panel.
  useLayoutEffect(() => {
    if (!stage || !dock.current) return;
    const el = dock.current;
    const fit = () => stage.setInset(getComputedStyle(el).position === 'absolute' ? el.offsetHeight + (el.childElementCount ? 14 : 0) : 0);
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [stage, def]);

  useEffect(() => {
    if (!stage || !def) return;
    const s = shown.current;
    const scene = Math.min(at, def.steps.length - 1);
    if (s.def !== def) stage.load(def);
    if (s.def !== def || s.step !== scene) stage.go(scene, s.def !== def || scene > s.step);
    shown.current = { id, step: scene, def };
  }, [stage, def, at, id]);

  // Keeping the place must not depend on the 3D part.
  useEffect(() => {
    if (!def) return;
    visit(id, at);
    const el = panel.current?.querySelector('[aria-current="step"]');
    el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [def, at, id]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key === 'ArrowRight') { e.preventDefault(); go(at + 1); }
      if (e.key === 'ArrowLeft') { e.preventDefault(); go(at - 1); }
      if (e.key === 'r' || e.key === 'R') stage?.replay();
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, [at, go, stage]);

  const terms = useMemo(() => (def ? marks(def, id) : []), [def, id]);
  const lab = hasLab(id);
  const code = def?.steps[Math.min(at, last - 1)]?.code;
  return (
    <>
      <div className="dock" ref={dock}>{code && <Code block={code} />}</div>
      <main className="panel">
        <div className="panel-scroll" ref={panel}>
          <div className="crumb"><button type="button" className="quiet menu" onClick={onMenu}>Lessons</button><span>{info.moduleTitle}, lesson {info.n} of {LESSONS.length}</span></div>
          <h1>{info.title}</h1>
          {failed && <p className="lead">This lesson did not load. Check the connection and reload the page.</p>}
          {def && (
            <>
              <p className="lead">{def.summary}</p>
              {lab && <p className="to-lab"><a href={`#/lab/${id}`}>Try this in the lab</a></p>}
              <ol className="steps">
                {def.steps.map((s, i) => (
                  <li key={i} aria-current={i === at ? 'step' : undefined} className={i < at ? 'seen' : ''}>
                    <button type="button" onClick={() => (i === at ? stage?.replay() : go(i))}><span className="num">{i + 1}</span>{s.title}</button>
                    {i === at && <div className="step-body"><Words text={s.text} marks={terms[i] ?? []} />{s.code && <div className="inline-code"><Code block={s.code} /></div>}</div>}
                  </li>
                ))}
                <li aria-current={at === last ? 'step' : undefined}>
                  <button type="button" onClick={() => go(last)}><span className="num">?</span>Check yourself</button>
                  {at === last && (
                    <div className="step-body">
                      <Check def={def} id={id} key={id} />
                      {def.keep && <dl className="keep">{def.keep.map(([a, b]) => <div key={a}><dt>{a}</dt><dd>{b}</dd></div>)}</dl>}
                      {lab && <div className="practise"><a className="start" href={`#/lab/${id}`}>Open the lab</a><p>A practice terminal on this page, with a pretend cluster and tasks that check your work. There is nothing to install.</p></div>}
                    </div>
                  )}
                </li>
              </ol>
              <p className="docs">From the Kubernetes documentation: {info.docs.map((d, i) => <span key={d}>{i ? ', ' : ''}<a href={`https://kubernetes.io${d}`} target="_blank" rel="noreferrer">{titles[d] ?? d}</a></span>)}</p>
            </>
          )}
        </div>
        <div className="controls">
          <button type="button" onClick={() => go(at - 1)} disabled={at === 0}>Back</button>
          <button type="button" onClick={() => stage?.replay()} disabled={!stage || at === last}>Replay</button>
          <button type="button" className="main" onClick={() => go(at + 1)} disabled={!def || (at === last && !next)}>{at < last ? 'Next' : next ? `Next: ${next.title}` : 'You finished the course'}</button>
        </div>
      </main>
    </>
  );
}
