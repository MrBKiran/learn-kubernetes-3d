import { useEffect, useState } from 'react';
import type { Mark } from '../glossary';
import { byId } from './store';

/** A step's text. Kubernetes's words are underlined, and a click shows what they mean. */
export function Words({ text, marks }: { text: string; marks: Mark[] }) {
  const [open, setOpen] = useState(-1);
  useEffect(() => setOpen(-1), [text]);
  const parts: React.ReactNode[] = []; let at = 0;
  marks.forEach((m, i) => {
    parts.push(text.slice(at, m.from));
    parts.push(<button key={i} type="button" className="gloss" aria-expanded={open === i} onClick={(e) => { e.stopPropagation(); setOpen(open === i ? -1 : i); }}>{text.slice(m.from, m.to)}</button>);
    at = m.to;
  });
  parts.push(text.slice(at));
  const t = marks[open]?.term;
  return (
    <>
      <p>{parts}</p>
      <div role="status">{t && <p className="meaning"><b>{t.word}</b> {t.means} <a href={`#/lesson/${t.lesson}`}>See it in “{byId.get(t.lesson)?.title}”</a></p>}</div>
    </>
  );
}
