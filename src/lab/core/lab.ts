// What a lab is, and how a subject plugs in.

import type { Opts, Props, V3 } from '../../engine/script';
import type { Files } from './files';
import type { Command, Ran, Shell } from './shell';

/** One object in the 3D scene of a lab. `kind` is any actor of the engine. */
export interface Thing { id: string; kind: string; at: V3; opts?: Opts & { text?: string }; state?: Partial<Props>; from?: string; to?: string; }
/** Something that travels through the scene. Ends are ids of things. */
export interface SceneEvent { send: [string, string]; label?: string; color?: string; shape?: 'ball' | 'box' | 'sheet'; blocked?: boolean; }

/** The program behind a subject: it keeps the state, answers commands and says what to draw. */
export interface Sim {
  commands: Record<string, Command>;
  view(): Thing[];
  on(f: (e: SceneEvent) => void): void;
  /** called by the program when something changed that `view` shows */
  onChange: () => void;
  /** the terminal in front of the learner */
  shell(): Shell;
  /** the last command, and the page in the browser, for scenes that draw them */
  lastLine?: string; page?: { url: string; title: string };
  /** what a browser would show for an address, when the subject has web pages */
  open?(url: string): Promise<{ status: number; body: string; type: string } | string>;
}

export interface Tools<S extends Sim = Sim> { sim: S; fs: Files; home: string; /** commands since the last task was finished */ ran: Ran[]; /** the last command line that matches, or undefined */ did(re: RegExp): Ran | undefined; read(name: string): string; /** addresses opened in the browser beside the terminal */ opened: string[]; }
export interface Task<S extends Sim = Sim> {
  /** what to do, in one or two sentences */
  do: string;
  hint: string;
  /** command lines that solve it; also used to test the lab */
  answer: string;
  /** what to do beside the terminal while the answer holds it, such as editing a file that is being watched */
  meanwhile?: (t: Tools<S>) => void;
  /** after how many seconds “Run it for me” presses Ctrl+C, when the answer holds the terminal */
  stop?: number;
  /** true when done, or what is still missing */
  check: (t: Tools<S>) => true | string | Promise<true | string>;
  /** shown once the task is done: what just happened */
  after?: string;
}
export interface LabDef<S extends Sim = Sim> {
  id: string; title: string; intro: string;
  /** pages of the official documentation this lab is written from, as paths */
  docs: string[];
  /** how many computers the lab has */
  hosts?: number;
  /** files in the learner's folder at the start */
  files?: Record<string, string>;
  /** commands that run before the lab opens */
  setup?: string[];
  tasks: Task<S>[];
}
