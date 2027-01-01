// The file editor and the small browser beside the terminal of a lab.

import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import type { Files } from '../lab/core/files';

export function Editor({ fs, home, open, onOpen, tick, onSave }: { fs: Files; home: string; open: string; onOpen: (path: string) => void; tick: number; onSave: () => void }) {
  const [text, setText] = useState(''); const [name, setName] = useState(''); const [adding, setAdding] = useState(false); const wait = useRef(0); const dirty = useRef(false);
  const all = fs.walk(home).filter((p) => (fs.read(p) ?? '').length < 60000);
  const at = all.includes(open) ? open : all[0] ?? '';
  const short = (p: string) => p.slice(home.length + 1);

  // Commands can change a file too, so what is shown follows the disk unless the learner is typing.
  useEffect(() => { if (!dirty.current) setText(at ? fs.read(at) ?? '' : ''); }, [at, fs, tick]);
  useEffect(() => () => clearTimeout(wait.current), []);

  const type = (t: string) => { setText(t); dirty.current = true; clearTimeout(wait.current); const p = at; wait.current = window.setTimeout(() => { fs.write(p, t); dirty.current = false; onSave(); }, 250); };
  const pick = (p: string) => { if (dirty.current) { clearTimeout(wait.current); fs.write(at, text); dirty.current = false; onSave(); } onOpen(p); };
  const key = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== 'Enter' || e.ctrlKey || e.metaKey) return;
    const a = e.currentTarget; const lead = a.value.slice(a.value.lastIndexOf('\n', a.selectionStart - 1) + 1, a.selectionStart).match(/^ */)![0]; if (!lead) return;
    e.preventDefault(); a.setRangeText(`\n${lead}`, a.selectionStart, a.selectionEnd, 'end'); type(a.value);
  };
  const add = (e: FormEvent) => { e.preventDefault(); const n = name.trim().replace(/^\/+/, ''); if (!n || n.endsWith('/')) return; const p = `${home}/${n}`; if (!fs.isFile(p)) fs.write(p, ''); setName(''); setAdding(false); onSave(); pick(p); };

  return (
    <div className="desk">
      <div className="desk-bar">
        {all.length > 0 && <select aria-label="File" value={at} onChange={(e) => pick(e.target.value)}>{all.map((p) => <option key={p} value={p}>{short(p)}</option>)}</select>}
        {adding ? (
          <form onSubmit={add}><input autoFocus aria-label="Name of the new file" placeholder="web.yaml" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') setAdding(false); }} spellCheck={false} autoCapitalize="off" /><button type="submit">Create</button></form>
        ) : <button type="button" onClick={() => setAdding(true)}>New file</button>}
      </div>
      {at ? <textarea aria-label={`Contents of ${short(at)}. Changes are saved as you type.`} value={text} onChange={(e) => type(e.target.value)} onKeyDown={key} spellCheck={false} autoCapitalize="off" autoCorrect="off" wrap="off" /> : <p className="desk-empty">Your folder is empty. Create a file here, or write one from the terminal.</p>}
    </div>
  );
}

export type Page = { status: number; body: string; type: string } | string | null;

export function MiniBrowser({ url, page, loading, onUrl, onGo }: { url: string; page: Page; loading: boolean; onUrl: (u: string) => void; onGo: () => void }) {
  return (
    <div className="desk">
      <form className="desk-bar" onSubmit={(e) => { e.preventDefault(); onGo(); }}>
        <input className="url" aria-label="Address" value={url} onChange={(e) => onUrl(e.target.value)} spellCheck={false} autoCapitalize="off" autoCorrect="off" inputMode="url" />
        <button type="submit" disabled={loading}>{page === null ? 'Open' : 'Reload'}</button>
      </form>
      <div className="web" aria-live="polite">
        {page === null ? <p className="desk-empty">This browser is on your own computer. Forward a port with kubectl port-forward, then open localhost and that port here.</p>
          : typeof page === 'string' ? <p className="desk-empty">{page}</p>
            : /html/.test(page.type) ? <iframe title={`Page at ${url}`} sandbox="" srcDoc={page.body} /> : <pre>{page.body}</pre>}
      </div>
    </div>
  );
}
