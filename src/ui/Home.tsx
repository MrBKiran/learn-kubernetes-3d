import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import course from '../curriculum.json';
import type { Stage } from '../engine/stage';
import { MODULE_PAINT, Yard } from '../engine/yard';
import { paint } from '../engine/theme';
import { TERMS } from '../glossary';
import { hasLab } from '../labs/list';
import { byId, forget, LESSONS, nextUp, useProgress } from './store';

const LAB_COUNT = LESSONS.filter((l) => hasLab(l.id)).length;
const WORDS = [...TERMS].sort((a, b) => a.word.toLowerCase().replace('.', '').localeCompare(b.word.toLowerCase().replace('.', '')));

/** The first part, for people who opened a later lesson before this part was there. */
const FIRST = LESSONS.filter((l) => l.module === LESSONS[0].module);
const HERO = { az: 24, el: 33 };

export function Home({ stage }: { stage: Stage | null }) {
  const p = useProgress();
  const next = nextUp(p);
  const text = useRef<HTMLDivElement>(null);
  const [tip, setTip] = useState<{ x: number; y: number; title: string; module: string } | null>(null);
  const started = Object.keys(p.done).length > 0 || !!p.last;

  useEffect(() => { document.title = 'Kube Harbour: learn Kubernetes in 3D'; }, []);

  useEffect(() => {
    if (!stage) return;
    stage.clear();
    stage.setInset(0);
    const yard = new Yard();
    stage.world.extra.add(yard.group);
    yard.progress(p.done, next.id);
    const box = yard.bounds.clone().expandByPoint(new THREE.Vector3(0, 5.8, 0));
    stage.world.lightBox(box);
    const canvas = stage.renderer.domElement;
    const frame = () => {
      const { min, max } = yard.bounds;
      const wide = canvas.clientWidth / Math.max(canvas.clientHeight, 1);
      const pts: THREE.Vector3[] = [];
      for (const x of [min.x, max.x]) for (const y of [0, 4.6]) for (const z of [min.z, max.z + 0.8]) pts.push(new THREE.Vector3(x, y, z));
      const shot = stage.world.frame(pts, HERO.az, HERO.el, wide > 1.1 ? 1.12 : 1.5, wide);
      // Leave the lower left of the picture to the words.
      const up = new THREE.Vector3(0, wide > 1.1 ? -1.5 : -4.2, 0);
      shot.pos.add(up); shot.target.add(up);
      stage.look(shot);
      (stage.world.scene.fog as THREE.Fog).near = 46; (stage.world.scene.fog as THREE.Fog).far = 120;
    };
    frame();
    const ro = new ResizeObserver(frame);
    ro.observe(canvas);
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    stage.onFrame = (dt) => yard.frame(dt, still);
    stage.wake();

    const ray = new THREE.Raycaster(); const m = new THREE.Vector2();
    let down = { x: 0, y: 0 };
    const at = (e: PointerEvent) => { const r = canvas.getBoundingClientRect(); m.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1); ray.setFromCamera(m, stage.world.camera); return yard.pick(ray); };
    const move = (e: PointerEvent) => {
      if (e.buttons || e.pointerType === 'touch') return;
      const i = at(e);
      yard.highlight(i);
      canvas.style.cursor = i >= 0 ? 'pointer' : '';
      if (i >= 0) { const b = yard.berths[i]; const r = canvas.getBoundingClientRect(); setTip({ x: e.clientX - r.left, y: e.clientY - r.top, title: b.title, module: b.module }); } else setTip(null);
      stage.wake();
    };
    const press = (e: PointerEvent) => { down = { x: e.clientX, y: e.clientY }; };
    const click = (e: PointerEvent) => { if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6) return; const i = at(e); if (i >= 0) location.hash = `#/lesson/${yard.berths[i].id}`; };
    const out = () => { yard.highlight(-1); setTip(null); stage.wake(); };
    canvas.addEventListener('pointermove', move); canvas.addEventListener('pointerdown', press); canvas.addEventListener('pointerup', click); canvas.addEventListener('pointerleave', out);
    stage.controls.enableZoom = false;
    return () => {
      ro.disconnect();
      canvas.removeEventListener('pointermove', move); canvas.removeEventListener('pointerdown', press); canvas.removeEventListener('pointerup', click); canvas.removeEventListener('pointerleave', out);
      canvas.style.cursor = '';
      stage.controls.enableZoom = true;
      stage.onFrame = null;
      yard.dispose();
    };
    // The yard is rebuilt only when progress changes while the page is open.
  }, [stage, p.done, next.id]);

  return (
    <main className="home">
      <section className="hero">
        <div className="hero-text" ref={text}>
          <h1>Learn Kubernetes by watching it work</h1>
          <p>{LESSONS.length} short lessons in 3D, from “what is a container?” to running a cluster that people depend on. {LAB_COUNT} of them have a lab where you type kubectl yourself, right on this page.</p>
          <a className="start" href={`#/lesson/${next.id}${p.at[next.id] ? `/${p.at[next.id] + 1}` : ''}`}>{started ? `Continue with ${next.title}` : 'Start the first lesson'}</a>
          <p className="ways">{started && !FIRST.some((l) => p.done[l.id]) && next.module !== FIRST[0].module && <a href={`#/lesson/${FIRST[0].id}`}>Start from zero</a>}<a href="#/lab/free">Open the practice terminal</a></p>
        </div>
        {tip && <div className="tip" style={{ transform: `translate(${tip.x + 14}px, ${tip.y - 14}px)` }}><b>{tip.title}</b><span>{tip.module}</span></div>}
      </section>
      <section className="contents" aria-label="All lessons">
        {course.levels.map((lv) => (
          <div key={lv.id} className="level">
            <h2>{lv.title}</h2>
            {course.modules.filter((m) => m.level === lv.id).map((m) => (
              <div key={m.id} className="bay">
                <h3><i style={{ background: paint(MODULE_PAINT[m.id]) }} />{m.title}</h3>
                <ol>{m.lessons.map((l) => <li key={l.id}><a href={`#/lesson/${l.id}`} className={p.done[l.id] ? 'done' : undefined}>{l.title}{p.done[l.id] ? <span className="sr"> (finished)</span> : null}</a>{hasLab(l.id) && <a className="lab-mark" href={`#/lab/${l.id}`}>Lab<span className="sr"> for {l.title}</span></a>}</li>)}</ol>
              </div>
            ))}
          </div>
        ))}
        <div className="level free">
          <h2>Try things out</h2>
          <p><a href="#/lab/free">Practice cluster</a> A pretend cluster of three computers in your browser. Make things, break them, watch them come back.</p>
          <p><a href="#/lab/free-big">Bigger cluster</a> Five workers, for trying out where Pods land, emptying a node and losing one.</p>
        </div>
        <details className="words">
          <summary>Kubernetes words in plain English</summary>
          <dl>{WORDS.map((t) => <div key={t.word}><dt>{t.word}</dt><dd>{t.means} <a href={`#/lesson/${t.lesson}`}>{byId.get(t.lesson)?.title}</a></dd></div>)}</dl>
        </details>
      </section>
      <footer className="foot">
        <p>The lessons follow the <a href="https://kubernetes.io/docs/" target="_blank" rel="noreferrer">Kubernetes documentation</a> for version 1.38, as it stood in December 2026. The documentation is shared under <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a>. This is an independent course and is not made by the Kubernetes project.</p>
        {started && <button type="button" className="quiet" onClick={() => { if (confirm('Clear your progress in this browser? The finished marks and your place in each lesson will be gone.')) forget(); }}>Clear my progress</button>}
      </footer>
    </main>
  );
}
