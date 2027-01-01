import { useState } from 'react';
import type { CodeBlock } from '../engine/script';

const commands = (c: CodeBlock) => {
  if (c.file !== 'sh') return c.lines.join('\n');
  const out: string[] = [];
  let more = false;
  for (const l of c.lines) {
    if (l.startsWith('$ ') || l.startsWith('# ')) { out.push(l.startsWith('$ ') ? l.slice(2) : l); more = /\\$/.test(l); }
    else if (more) { out.push(l); more = /\\$/.test(l); }
  }
  return out.join('\n');
};

/** The command or file that belongs to a step. */
export function Code({ block }: { block: CodeBlock }) {
  const [copied, setCopied] = useState(false);
  const text = commands(block);
  const shell = block.file === 'sh';
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { setCopied(false); }
  };
  let cont = false;
  return (
    <figure className="code">
      <figcaption>
        <span>{shell ? 'Terminal' : block.file}</span>
        {text && <button type="button" onClick={copy}>{copied ? 'Copied' : 'Copy'}</button>}
      </figcaption>
      <pre tabIndex={0} aria-label={shell ? 'Terminal' : block.file}>
        <code>
          {block.lines.map((l, i) => {
            const cmd = shell && (l.startsWith('$ ') || cont);
            const note = shell && l.startsWith('# ');
            cont = cmd && /\\$/.test(l);
            const cls = [block.hl.includes(i + 1) ? 'hl' : '', shell ? (cmd ? 'cmd' : note ? 'note' : 'out') : /^\s*#/.test(l) ? 'note' : ''].filter(Boolean).join(' ');
            return <span key={i} className={cls || undefined}>{l || ' '}{'\n'}</span>;
          })}
        </code>
      </pre>
    </figure>
  );
}
