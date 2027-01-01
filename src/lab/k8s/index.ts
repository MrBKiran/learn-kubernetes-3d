// Kubernetes as the subject of a lab: a pretend cluster, the terminal in front
// of it, and the few other commands the learner's computer has.

import type { Clock } from '../core/clock';
import type { Files } from '../core/files';
import type { LabDef, SceneEvent, Sim, Thing } from '../core/lab';
import type { Subject } from '../core/run';
import { Shell, type Command } from '../core/shell';
import { freshConf, type Conf } from './base';
import { Cluster, type NodeSpec } from './cluster';
import { kubectl } from './kubectl';
import { httpCommands } from './net';
import { view } from './view';
import { table } from './util';

export const HOME = '/home/learner';

export class KubeSim implements Sim {
  c: Cluster; conf: Conf = freshConf(); commands: Record<string, Command>;
  lastLine?: string; page = { url: '', title: '' };
  onChange: () => void = () => {};
  private travel: (e: SceneEvent) => void = () => {};

  constructor(private clock: Clock, private fs: Files, workers = 2) {
    const nodes: NodeSpec[] = [{ name: 'kind-control-plane', controlPlane: true }, ...Array.from({ length: workers }, (_, i) => ({ name: i ? `kind-worker${i + 1}` : 'kind-worker' }))];
    this.c = new Cluster(clock, nodes);
    this.c.api.listeners.add(() => this.onChange());
    this.c.onTraffic = (from, to, svc) => {
      const start = from ? `pod:${from.metadata.uid}` : 'laptop';
      if (svc) { this.travel({ send: [start, `svc:${svc.metadata.uid}`], color: 'yellow' }); this.travel({ send: [`svc:${svc.metadata.uid}`, `pod:${to.metadata.uid}`], color: 'yellow' }); }
      else this.travel({ send: [start, `pod:${to.metadata.uid}`], color: 'yellow' });
    };
    const http = httpCommands(this.c, {});
    this.commands = {
      kubectl: kubectl(this.c, this.conf),
      curl: http.curl, wget: http.wget, nslookup: http.nslookup,
      docker: this.docker.bind(this),
      // a lab's terminal is your own computer, so it stays open
      exit: (_a, cx) => cx.out('This is your own computer, so the terminal stays open. exit leaves a shell that is inside a container.\n'),
      help: (_a, cx) => cx.out('This is the terminal of your computer. It has:\n  kubectl ...            talk to the cluster (try: kubectl help)\n  curl URL               call an address from your computer\n  docker ps|stop|start   the cluster\'s nodes are containers here, so you can switch one off\n  ls, cat, edit, echo    work with files\n'),
    };
  }

  /** kind runs each node as a container, so `docker stop` switches a node off. */
  private docker: Command = (a, cx) => {
    const [sub, ...names] = a;
    const nodes = this.c.nodeNames();
    if (sub === 'ps') {
      const rows = nodes.filter((n) => a.includes('-a') || !this.c.stopped.has(n)).map((n) => [this.id(n), 'kindest/node:v1.38.0', this.c.stopped.has(n) ? 'Exited (137)' : 'Up 5 minutes', n]);
      cx.out(table([['CONTAINER ID', 'IMAGE', 'STATUS', 'NAMES'], ...rows]));
      return 0;
    }
    if (sub === 'stop' || sub === 'start') {
      if (!names.length) { cx.err(`docker: '${sub}' needs the name of a node, for example: docker ${sub} kind-worker\n`); return 1; }
      for (const n of names.filter((x) => !x.startsWith('-'))) {
        if (!nodes.includes(n)) { cx.err(`Error response from daemon: No such container: ${n}\n`); return 1; }
        if (n === 'kind-control-plane') { cx.err('This lab keeps the control plane node running, so that kubectl keeps working. Try a worker node.\n'); return 1; }
        if (sub === 'stop') this.c.stopped.set(n, this.clock.now()); else this.c.stopped.delete(n);
        cx.out(`${n}\n`);
      }
      this.c.wake(); this.onChange();
      return 0;
    }
    cx.err('In this lab docker only lists, stops and starts the cluster\'s nodes: docker ps, docker stop NODE, docker start NODE.\n');
    return 1;
  };
  private id(name: string) { let h = 7; for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h.toString(16).padStart(8, '0') + 'a1f3'; }

  on(f: (e: SceneEvent) => void) { this.travel = f; }
  view(): Thing[] { return view(this); }

  shell(): Shell {
    return new Shell({
      fs: this.fs, clock: this.clock, cwd: HOME, env: { HOME, USER: 'learner' }, commands: this.commands,
      prompt: (sh) => `learner@lab:${sh.cwd === HOME ? '~' : sh.cwd.startsWith(`${HOME}/`) ? `~${sh.cwd.slice(HOME.length)}` : sh.cwd}$ `,
    });
  }

  /** A browser on your computer: forwarded ports, node ports, load balancers and ingresses. */
  async open(url: string) {
    const r = this.c.net.request({}, url);
    if ('error' in r) return r.error === 'resolve' ? `This browser cannot find ${r.host}. Names inside the cluster only work inside the cluster.` : `Nothing answers at ${url}.`;
    return { status: r.status, body: r.body, type: r.type };
  }

  close() { this.c.close(); }
}

export const kube: Subject<KubeSim> = { home: HOME, make: (clock, fs, lab: LabDef<KubeSim>) => new KubeSim(clock, fs, lab.hosts ?? 2) };
