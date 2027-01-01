// kubectl: finds the command on the line and hands it to the part that does it.

import type { Command } from '../core/shell';
import { ApiError } from './api';
import { has, parse } from './args';
import { makeRun, Stop, type Conf, type Run } from './base';
import type { Cluster } from './cluster';
import { kustomize, ManifestError } from './manifests';
import { autoscale, cordon, drain, expose, label, rollout, scale, set, taint } from './ops';
import { toYaml, wire } from './output';
import { apiResources, apiVersions, auth, clusterInfo, config, describeCommand, events, explain, getCommand, help, logs, top, version } from './read';
import { attach, debug, exec, portForward, wait } from './session';
import { apply, create, del, diff, edit, patch, replace, run } from './write';

const COMMANDS: Record<string, (r: Run) => number | void | Promise<number | void>> = {
  get: getCommand, describe: describeCommand, create, apply, delete: del, run, logs, exec, attach, expose, scale, autoscale, rollout, set,
  label: (r) => label(r, 'labels'), annotate: (r) => label(r, 'annotations'), taint, cordon: (r) => cordon(r, true), uncordon: (r) => cordon(r, false), drain,
  patch, replace, diff, edit, 'port-forward': portForward, debug, wait, top, explain, 'api-resources': apiResources, 'api-versions': apiVersions, config, auth,
  events: (r) => events(r, true), version, 'cluster-info': clusterInfo,
  kustomize: (r) => { const dir = r.a.pos[1] ?? '.'; r.cx.out(kustomize(r.cx.fs, r.cx.sh.path(dir), dir).map((o) => toYaml(wire(o))).join('---\n')); },
};
const NOT_HERE: Record<string, string> = {
  cp: 'kubectl cp copies files between your computer and a container. This lab does not simulate it; kubectl exec can show you a file: kubectl exec POD -- cat /path',
  proxy: 'kubectl proxy opens a local door to the API server. This lab does not simulate it; kubectl get --raw shows what the API answers.',
  certificate: 'This lab does not simulate certificate signing requests.',
  plugin: 'This lab has no kubectl plugins.',
  completion: 'Completion works in the lab with the Tab key.',
};

const GLOBAL = new Set(['-n', '--namespace', '--context', '--as', '--as-group', '--kubeconfig', '-v', '--v']);
/** The first word that is not a flag or a global flag's value. */
function commandWord(argv: string[]): string {
  for (let i = 0; i < argv.length; i++) {
    if (GLOBAL.has(argv[i])) { i++; continue; }
    if (!argv[i].startsWith('-')) return argv[i];
  }
  return '';
}

export function kubectl(c: Cluster, conf: Conf): Command {
  return async (argv, cx) => {
    const word = commandWord(argv);
    const a = parse(argv, word === 'logs' ? ['f', 'p'] : []);
    const flush = () => { for (const w of c.api.warnings.splice(0)) cx.err(`${w.replace(/\n$/, '')}\n`); };
    try {
      if (!word) { cx.out(help([])); return 0; }
      if (word === 'help') { cx.out(help(a.pos.slice(1))); return 0; }
      if (word === 'options') { cx.out('The flags that work with every command here are: -n/--namespace, --context and --as.\n'); return 0; }
      if (has(a, 'help', 'h')) { cx.out(help(a.pos.slice(0, 2))); return 0; }
      if (NOT_HERE[word]) { cx.err(`${NOT_HERE[word]}\n`); return 1; }
      const f = COMMANDS[word];
      if (!f) { cx.err(`error: unknown command "${word}" for "kubectl"\n`); return 1; }
      // let what was asked for a moment ago happen first
      c.pass();
      const code = (await f(makeRun(c, conf, cx, a, argv))) ?? 0;
      flush();
      return code;
    } catch (e) {
      flush();
      if (e instanceof Stop) { cx.err(e.message); return e.code; }
      if (e instanceof ApiError) { cx.err(e.line()); return 1; }
      if (e instanceof ManifestError) { cx.err(`${e.message}\n`); return 1; }
      console.error(e);
      cx.err(`error: the simulated cluster of this lab could not carry out that command (${(e as Error).message})\n`);
      return 1;
    }
  };
}
