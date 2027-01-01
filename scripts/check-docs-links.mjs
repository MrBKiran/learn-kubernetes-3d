// Checks every docs link in the lessons and labs against a local clone of
// github.com/kubernetes/website.
// Usage: node scripts/check-docs-links.mjs <path to the clone>
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = process.argv[2];
if (!root) { console.error('Give the path of a clone of github.com/kubernetes/website'); process.exit(2); }
const here = dirname(fileURLToPath(import.meta.url));
const src = join(here, '../src');
const course = JSON.parse(readFileSync(join(src, 'curriculum.json'), 'utf8'));
const titles = JSON.parse(readFileSync(join(src, 'doc-titles.json'), 'utf8'));

const known = (path) => {
  const p = path.split('#')[0].replace(/^\/|\/$/g, '');
  return [`content/en/${p}.md`, `content/en/${p}/_index.md`, `content/en/${p}/index.md`, `content/en/${p}.html`, `content/en/${p}/_index.html`].some((f) => existsSync(join(root, f)));
};

const used = [];
for (const m of course.modules) for (const l of m.lessons) for (const d of l.docs) used.push([`lesson ${l.id}`, d]);
for (const f of readdirSync(join(src, 'labs'))) {
  for (const list of readFileSync(join(src, 'labs', f), 'utf8').matchAll(/docs: \[([^\]]*)\]/g))
    for (const d of list[1].matchAll(/'([^']+)'/g)) used.push([`lab file ${f}`, d[1]]);
}
let bad = 0;
for (const [where, d] of used) {
  if (!known(d)) { bad++; console.log(`not found: ${where} ${d}`); }
  else if (!titles[d]) { bad++; console.log(`no title: ${where} ${d}`); }
}
console.log(`${used.length} links, ${bad} wrong`);
process.exit(bad ? 1 : 0);
