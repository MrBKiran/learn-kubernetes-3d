// Reading a kubectl command line: flags with a value, switches, and the rest.

const VALUE = new Set('n namespace o output l selector f filename c container k kustomize replicas image port target-port type name from-literal from-file from-env-file env labels restart schedule verb resource resource-name role clusterrole user group serviceaccount hard min max cpu cpu-percent to-revision revision timeout for grace-period field-selector sort-by tail since class rule dry-run as as-group overrides min-available max-unavailable value description preemption-policy tcp node-port docker-server docker-username docker-password docker-email cert key current-replicas pod-selector cluster context types field-manager subresource patch p target image-pull-policy limits requests chunk-size pod-running-timeout server token duration annotations copy-to profile selector-labels cluster-ip clusterip override-type'.split(' '));
const SHORT_VALUE = new Set(['n', 'o', 'l', 'f', 'c', 'k', 'p']);

export interface Args { pos: string[]; flags: Map<string, string[]>; rest: string[] | null }

export function parse(argv: string[], switches: string[] = []): Args {
  const out: Args = { pos: [], flags: new Map(), rest: null };
  const takes = (name: string) => VALUE.has(name) && !switches.includes(name);
  const add = (k: string, v: string) => { const l = out.flags.get(k) ?? []; l.push(v); out.flags.set(k, l); };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--') { out.rest = argv.slice(i + 1); break; }
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      const name = eq < 0 ? a.slice(2) : a.slice(2, eq);
      if (eq >= 0) add(name, a.slice(eq + 1));
      else if (takes(name) && name !== 'dry-run' && i + 1 < argv.length) add(name, argv[++i]);
      else add(name, 'true');
    } else if (a.length > 1 && a.startsWith('-')) {
      const letter = a[1];
      if (SHORT_VALUE.has(letter) && takes(letter)) { const v = a.length > 2 ? a.slice(2).replace(/^=/, '') : argv[++i] ?? ''; add(letter, v); }
      else for (const ch of a.slice(1)) add(ch, 'true');
    } else out.pos.push(a);
  }
  return out;
}
export const get = (a: Args, ...names: string[]) => { for (const n of names) { const v = a.flags.get(n); if (v) return v[v.length - 1]; } return undefined; };
export const all = (a: Args, ...names: string[]) => names.flatMap((n) => a.flags.get(n) ?? []);
export const has = (a: Args, ...names: string[]) => names.some((n) => a.flags.has(n) && a.flags.get(n)!.at(-1) !== 'false');
