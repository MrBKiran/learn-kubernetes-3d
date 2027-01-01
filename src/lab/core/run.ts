// One lab at work: its files, its program, its terminal and its tasks. The page
// uses it in real time. The tests use it in pretend time.

import { Clock } from './clock';
import { Files } from './files';
import type { LabDef, Sim, Tools } from './lab';
import { Shell } from './shell';

export interface Subject<S extends Sim> { home: string; make(clock: Clock, fs: Files, lab: LabDef<S>): S; }

export class LabRun<S extends Sim = Sim> {
  clock = new Clock(true); fs: Files; sim: S; shell: Shell; opened: string[] = [];

  constructor(public lab: LabDef<S>, private subject: Subject<S>) {
    const { home } = subject;
    this.fs = new Files({ [`${home}/`]: '', ...Object.fromEntries(Object.entries(lab.files ?? {}).map(([k, v]) => [`${home}/${k}`, v])) });
    this.sim = subject.make(this.clock, this.fs, lab);
    this.shell = this.sim.shell();
  }

  /** Gets the lab ready in no time: its own setup, then the answers of the tasks that were done before. */
  async prepare(done = 0) {
    // a lab opens on a program that has settled, after its setup and after every task that is replayed
    await this.clock.pass(20_000);
    for (const line of this.lab.setup ?? []) await this.type(line);
    await this.clock.pass(30_000);
    this.shell.ran.length = 0; this.opened.length = 0;
    for (const [i, t] of this.lab.tasks.slice(0, done).entries()) {
      await this.answer(t);
      let r = await this.check(i);
      for (let k = 0; k < 60 && r !== true; k++) { await this.clock.pass(1000); r = await this.check(i); }
      this.next();
    }
    this.shell.history = [];
  }

  /** Runs text as if it was typed, one whole command after another. */
  async type(text: string) { for (const one of Shell.split(text)) { this.sim.lastLine = one.split('\n')[0]; await this.shell.run(one); } }

  /** Solves a task the way its answer says. */
  async answer(t: LabDef<S>['tasks'][number], text = t.answer) { if (t.meanwhile) this.shell.meanwhile = () => t.meanwhile!(this.tools); await this.type(text); this.shell.meanwhile = null; }

  /** A finished task closes the book: the next one only looks at commands that come after it. */
  next() { this.shell.ran.length = 0; this.opened.length = 0; }

  get tools(): Tools<S> {
    const { sim, fs, shell, opened } = this; const { home } = this.subject;
    return { sim, fs, home, opened, ran: shell.ran, did: (re) => [...shell.ran].reverse().find((r) => re.test(r.line)), read: (n) => fs.read(`${home}/${n}`) ?? '' };
  }

  /** true when a task is done, or what is still missing. A task that is done opens the next one. */
  async check(i: number): Promise<true | string> {
    try { const r = await this.lab.tasks[i].check(this.tools); if (r === true) this.next(); return r; } catch (e) { console.error(e); return 'This task could not be checked. Start the lab again.'; }
  }

  async open(url: string) {
    if (!this.sim.open) return 'Nothing here can open a page.';
    const r = await this.sim.open(url); this.opened.push(url);
    const title = typeof r === 'string' ? 'No answer' : (r.body.match(/<(title|h1)[^>]*>([^<]*)</i)?.[2] ?? '').trim() || (r.status >= 400 ? `Error ${r.status}` : 'Your page');
    this.sim.page = { url: url.replace(/^https?:\/\//, '').replace(/\/$/, ''), title: title.slice(0, 26) }; this.sim.onChange();
    return r;
  }

  close() { this.shell.interrupt(); this.sim.onChange = () => {}; this.sim.on(() => {}); this.clock.stop(); }
}
