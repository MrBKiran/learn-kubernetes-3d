import { useCallback, useEffect, useRef, useState } from 'react';
import type { Stage } from '../engine/stage';
import type { LabDef, SceneEvent, Thing } from '../lab/core/lab';
import type { LabRun } from '../lab/core/run';
import type { KubeSim } from '../lab/k8s';
import docTitles from '../doc-titles.json';
import { Editor, MiniBrowser, type Page } from './Desk';
import { Screen, Terminal } from './Terminal';
import { byId, LESSONS, saveLab, useProgress } from './store';

const titles = docTitles as Record<string, string>;
const VIEW = { az: 12, el: 33 };
type Run = LabRun<KubeSim>;

const load = async (id: string) => {
  const [{ loadLab }, { LabRun }, { kube }] = await Promise.all([import('../labs'), import('../lab/core/run'), import('../lab/k8s')]);
  const lab = await loadLab(id); return { lab, start: () => new LabRun(lab, kube) };
};

const useWide = () => { const q = '(min-width: 1241px)'; const [on, set] = useState(() => matchMedia(q).matches); useEffect(() => { const m = matchMedia(q); const f = () => set(m.matches); m.addEventListener('change', f); return () => m.removeEventListener('change', f); }, []); return on; };

export function Lab({ id, stage, onMenu }: { id: string; stage: Stage | null; onMenu: () => void }) {
  const info = byId.get(id);
  const p = useProgress(); const wide = useWide();
  const [run, setRun] = useState<Run | null>(null); const [lab, setLab] = useState<LabDef<KubeSim> | null>(null); const [trouble, setTrouble] = useState('');
  const [round, setRound] = useState(0); const [at, setAt] = useState(0); const [open, setOpen] = useState(0);
  const [tab, setTab] = useState<'task' | 'term' | 'files' | 'web'>('task'); const [side, setSide] = useState<'' | 'files' | 'web'>('files');
  const [busy, setBusy] = useState(false); const [prompt, setPrompt] = useState('$ '); const [help, setHelp] = useState<'' | 'hint' | 'answer'>(''); const [still, setStill] = useState('');
  const [file, setFile] = useState(''); const [tick, setTick] = useState(0); const [url, setUrl] = useState('localhost:8080'); const [page, setPage] = useState<Page>(null); const [loading, setLoading] = useState(false); const [focus, setFocus] = useState(0);
  const [screen] = useState(() => new Screen()); const atRef = useRef(0); const queue = useRef<string[]>([]); const working = useRef(false); const checking = useRef(false); const scroll = useRef<HTMLDivElement>(null);

  // Open the lab. Tasks that were finished on an earlier visit are redone silently.
  useEffect(() => {
    let alive = true; let mine: Run | null = null;
    setRun(null); setTrouble(''); setStill(''); setHelp(''); setPage(null); setFile(''); setUrl('localhost:8080'); screen.clear(); queue.current = []; working.current = false; setBusy(false);
    load(id).then(async ({ lab, start }) => {
      const r = start(); mine = r; const done = Math.min(p.labs[id] ?? 0, lab.tasks.length); const from = done;
      await r.prepare(from); if (!alive) { r.close(); return; }
      r.clock.live(); r.shell.onOut = (s, k) => screen.print(s, k); r.shell.onClear = () => screen.clear();
      r.shell.onEdit = (path) => { setFile(path); setSide('files'); setTab('files'); };
      screen.print(from ? 'Welcome back. Everything you did before is still set up.\n' : 'A practice terminal. Type help to see what it can do.\n', 'out');
      atRef.current = from; setAt(from); setOpen(from); setLab(lab); setUrl(lab.tasks.map((t) => `${t.do} ${t.answer}`).join(' ').match(/localhost:\d+/)?.[0] ?? 'localhost:8080'); setSide(lab.files || lab.tasks.some((t) => /Files tab/.test(t.do + t.hint)) ? 'files' : ''); setPrompt(r.shell.top.prompt); setRun(r); document.title = `Lab: ${lab.title} | Kube Harbour`;
    }).catch((e) => { console.error(e); if (alive) setTrouble('This lab did not load. Check the connection and reload the page.'); });
    return () => { alive = false; mine?.close(); };
    // Progress is read once, when the lab opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, round, screen]);

  // The scene follows the lab. Changes that come close together are shown as one.
  useEffect(() => {
    if (!run || !stage) return;
    let shown: Thing[] = []; let events: SceneEvent[] = []; let timer = 0; let free = 0; let gone = false; let make: typeof import('../lab/core/scene').between | null = null;
    const flush = () => {
      timer = 0; if (gone || !make) return;
      const now = run.sim.view(); const same = JSON.stringify(now) === JSON.stringify(shown); if (same && !events.length) return;
      const secs = stage.change(make(shown, now, events.slice(-4), VIEW)); shown = now; events = []; free = performance.now() + Math.min(secs, 2.2) * 1000;
    };
    const soon = () => { if (!timer) timer = window.setTimeout(flush, Math.max(140, free - performance.now())); };
    stage.setInset(0);
    void import('../lab/core/scene').then((m) => { if (gone) return; make = m.between; shown = run.sim.view(); stage.load(m.between(shown, shown, [], VIEW)); stage.go(0, false); run.sim.on((e) => { events.push(e); soon(); }); run.sim.onChange = () => { soon(); setTick((n) => n + 1); }; soon(); });
    return () => { gone = true; clearTimeout(timer); run.sim.on(() => {}); run.sim.onChange = () => {}; };
  }, [run, stage]);

  const look = useCallback(async (ran: boolean) => {
    if (!run || !lab || checking.current) return; checking.current = true;
    for (;;) {
      const i = atRef.current; if (i >= lab.tasks.length) break;
      const r = await run.check(i); if (r !== true) { if (ran) setStill(r); break; }
      atRef.current = i + 1; setAt(i + 1); setOpen(i + 1); setStill(''); setHelp(''); saveLab(id, i + 1); ran = false;
    }
    checking.current = false;
  }, [run, lab, id]);
  // Some tasks finish by themselves a little later, such as a health check that turns healthy.
  useEffect(() => { const t = setTimeout(() => void look(false), 250); return () => clearTimeout(t); }, [tick, look]);
  useEffect(() => { const c = scroll.current?.querySelector('[aria-current]'); c?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }, [at]);

  const work = useCallback(async () => {
    if (!run || working.current) return; working.current = true; setBusy(true);
    while (queue.current.length) {
      const one = queue.current.shift()!; const quiet = one.startsWith('\u0000'); const text = quiet ? one.slice(1) : one;
      if (!quiet) text.split('\n').forEach((l, i) => screen.typed(i ? '> ' : run.shell.top.prompt, l));
      run.sim.lastLine = text.split('\n')[0]; run.sim.onChange();
      try { await run.shell.run(text); } catch (e) { console.error(e); screen.print('This page could not run that command. Try another way, or start the lab again.\n', 'err'); }
      screen.keep(); setPrompt(run.shell.top.prompt); setTick((n) => n + 1); await look(true);
    }
    working.current = false; setBusy(false);
  }, [run, screen, look]);
  const go = useCallback((commands: string[]) => { queue.current.push(...commands); void work(); }, [work]);
  const stop = () => { queue.current = []; screen.print('^C\n', 'out'); run?.shell.interrupt(); };
  const visit = async () => { if (!run) return; setLoading(true); try { setPage(await run.open(url.trim())); } finally { setLoading(false); void look(true); } };
  const tasks = lab?.tasks ?? []; const finished = !!lab && at >= tasks.length; const nextLesson = info && LESSONS[info.n];
  const show = (t: typeof tab) => { setTab(t); if (t === 'files' || t === 'web') setSide(wide && side === t ? '' : t); if (t === 'term') setFocus((n) => n + 1); };
  const answer = (text: string) => { const t = tasks[at]; if (t?.stop) setTimeout(() => { if (working.current && atRef.current === at) stop(); }, t.stop * 1000); if (t?.meanwhile && run) setTimeout(() => { t.meanwhile!(run.tools); setTick((n) => n + 1); }, 6000); setTab('term'); void import('../lab/core/shell').then(({ Shell }) => go(Shell.split(text))); };

  return (
    <>
      <nav className="lab-tabs" data-side={side} aria-label="Parts of the lab">
        <button type="button" className="only-narrow" aria-pressed={tab === 'task'} onClick={() => show('task')}>Tasks</button>
        <button type="button" className="t-term" aria-pressed={tab === 'term'} onClick={() => show('term')}>Terminal</button>
        <button type="button" className="t-side" aria-pressed={wide ? side === 'files' : tab === 'files'} onClick={() => show('files')}>Files</button>
        <button type="button" className="t-side" aria-pressed={wide ? side === 'web' : tab === 'web'} onClick={() => show('web')}>Browser</button>
        {wide && side && <button type="button" className="t-close" onClick={() => setSide('')}>Close</button>}
      </nav>
      <section className="lab-work" data-tab={tab} data-side={side} aria-label="Terminal, files and browser">
        <div className="w-term"><Terminal screen={screen} shell={run?.shell ?? null} busy={busy} prompt={prompt} onRun={go} onStop={stop} focusKey={focus} /></div>
        <div className="w-side">
          {run && side === 'files' && <Editor fs={run.fs} home={run.tools.home} open={file} onOpen={setFile} tick={tick} onSave={() => { run.sim.onChange(); setTick((n) => n + 1); }} />}
          {run && side === 'web' && <MiniBrowser url={url} page={page} loading={loading} onUrl={setUrl} onGo={visit} />}
        </div>
      </section>
      <main className="panel" data-tab={tab}>
        <div className="panel-scroll" ref={scroll}>
          <div className="crumb"><button type="button" className="quiet menu" onClick={onMenu}>Lessons</button><span>{info ? `Lab for lesson ${info.n}` : 'Lab'}</span></div>
          <h1>{lab?.title ?? info?.title ?? 'Practice terminal'}</h1>
          {trouble && <p className="lead">{trouble}</p>}
          {!lab && !trouble && <p className="lead" role="status">Getting the lab ready…</p>}
          {lab && (
            <>
              <p className="lead">{lab.intro}</p>
              {tasks.length > 0 && (
                <ol className="steps tasks">
                  {tasks.map((t, i) => (
                    <li key={i} aria-current={i === at ? 'step' : undefined} className={i < at ? 'seen' : ''}>
                      <button type="button" aria-expanded={open === i || i === at} disabled={i > at} onClick={() => setOpen(open === i ? -1 : i)}><span className="num">{i < at ? '✓' : i + 1}</span><span>{t.do}</span></button>
                      {i < at && t.after && (open === i || i === at - 1) && <div className="step-body"><p className="after">{t.after}</p></div>}
                      {i === at && (
                        <div className="step-body">
                          {still && <p className="still" role="status">{still}</p>}
                          <div className="aid">
                            <button type="button" className="quiet" aria-expanded={help === 'hint'} onClick={() => setHelp(help === 'hint' ? '' : 'hint')}>Hint</button>
                            <button type="button" className="quiet" aria-expanded={help === 'answer'} onClick={() => setHelp(help === 'answer' ? '' : 'answer')}>Show the answer</button>
                          </div>
                          {help === 'hint' && <p className="hint">{t.hint}</p>}
                          {help === 'answer' && <div className="answer"><pre tabIndex={0}>{t.answer}</pre><button type="button" disabled={busy} onClick={() => answer(t.answer)}>Run it for me</button></div>}
                        </div>
                      )}
                    </li>
                  ))}
                </ol>
              )}
              {finished && tasks.length > 0 && <p className="won" role="status">That’s the whole lab. The terminal stays open, so try things: nothing here can break.</p>}
              <div className="real">
                <p><b>What is real here?</b> This terminal talks to a pretend cluster that runs inside this page. For what the lessons use, kubectl behaves and answers like the real one, and it says so when it is asked for something it does not know. Names, ids, addresses and times are made up, and nothing is downloaded or sent.</p>
              </div>
              {lab.docs.length > 0 && <p className="docs">From the Kubernetes documentation: {lab.docs.map((d, i) => <span key={d}>{i ? ', ' : ''}<a href={`https://kubernetes.io${d}`} target="_blank" rel="noreferrer">{titles[d] ?? d}</a></span>)}</p>}
            </>
          )}
        </div>
        <div className="controls">
          <button type="button" onClick={() => { saveLab(id, 0); setRound((n) => n + 1); }} disabled={!lab}>Start again</button>
          {info ? <a className={finished ? '' : 'main'} href={`#/lesson/${id}`}>Back to the lesson</a> : <a className="main" href="#/">All lessons</a>}
          {finished && nextLesson && <a className="main" href={`#/lesson/${nextLesson.id}`}>Next: {nextLesson.title}</a>}
        </div>
      </main>
    </>
  );
}
