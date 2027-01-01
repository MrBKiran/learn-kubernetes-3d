// Time in a lab. On the page it is the real clock. In a test it is a pretend one
// that jumps ahead, so a lab that waits ten seconds is checked in an instant.
// The page also jumps when the learner asks for a long wait, such as `sleep 360`.

interface Timer { at: number; fn: () => void; n: number; handle?: ReturnType<typeof setTimeout>; }

export class Clock {
  private pretend = 0; private queue: Timer[] = []; private n = 0; private ahead = 0;
  private armed = new Set<Timer>(); private over = false;
  constructor(public fast = false, private start = Date.now()) {}

  now() { return this.fast ? this.start + this.pretend : Date.now() + this.ahead; }

  /** From pretend time to real time. What was waiting goes on waiting for the rest of its time. */
  live() {
    if (!this.fast) return;
    this.ahead = this.start + this.pretend - Date.now(); this.fast = false;
    const rest = this.queue.sort((a, b) => a.at - b.at || a.n - b.n); this.queue = [];
    for (const t of rest) this.arm(t, t.at - this.pretend);
  }
  /** Skips ahead on the page: everything due in the next `ms` happens at once, and the clock shows it. */
  async skip(ms: number) {
    if (this.fast) { await this.pass(ms); return; }
    this.pretend = this.now() - this.start; this.fast = true;
    for (const t of this.armed) { clearTimeout(t.handle); this.queue.push(t); }
    this.armed.clear();
    await this.pass(ms);
    this.live();
  }
  private arm(t: Timer, ms: number) { this.armed.add(t); t.handle = setTimeout(() => { this.armed.delete(t); t.fn(); }, Math.max(0, ms)); }
  /** Ends everything that is still waiting, when a lab is closed. */
  stop() { this.over = true; for (const t of this.armed) clearTimeout(t.handle); this.armed.clear(); this.queue = []; }

  /** Something in the background that happens later. Returns a way to call it off. */
  timer(ms: number, fn: () => void): () => void {
    if (this.over) return () => {};
    const t: Timer = { at: this.now() - this.start + Math.max(0, ms), fn, n: this.n++ };
    if (this.fast) this.queue.push(t); else this.arm(t, ms);
    return () => { t.fn = () => {}; clearTimeout(t.handle); this.armed.delete(t); this.queue = this.queue.filter((x) => x !== t); };
  }
  /** A wait in the background: time has to pass some other way for it to end. */
  later(ms: number) { return new Promise<void>((done) => { this.timer(ms, done); }); }

  /** A wait in front of the learner. In a test, time jumps. */
  async pass(ms: number) {
    if (!this.fast) { await this.later(ms); return; }
    const end = this.pretend + ms;
    await this.jump(() => { const t = this.next(); if (!t || t.at > end) return false; this.fire(t); return true; });
    this.pretend = Math.max(this.pretend, end);
    await settle();
  }

  /** Waits for a result. In a test, time jumps from one timer to the next until it is there, but no further than `most`. */
  async until<T>(p: Promise<T>, most = Infinity): Promise<T | undefined> {
    if (!this.fast) return p;
    let done = false; let value: T | undefined; const end = this.pretend + most; let left = 20000;
    p.then((v) => { done = true; value = v; }, () => { done = true; });
    await this.jump(() => { if (done) return false; const t = this.next(); if (!t || t.at > end || !left--) return false; this.fire(t); return true; }, () => done);
    return value;
  }

  /** Waits can be inside each other. Only the innermost one may move the clock. */
  private stack: object[] = [];
  private async jump(step: () => boolean, over: () => boolean = () => false) {
    const me = {}; this.stack.push(me);
    try { for (;;) { await settle(); if (over()) return; if (this.stack.at(-1) !== me) continue; await settle(); if (over()) return; if (this.stack.at(-1) !== me) continue; if (!step()) return; } } finally { this.stack = this.stack.filter((x) => x !== me); }
  }

  private next() { return this.queue.reduce<Timer | null>((a, b) => (!a || b.at < a.at || (b.at === a.at && b.n < a.n) ? b : a), null); }
  private fire(t: Timer) { this.queue = this.queue.filter((x) => x !== t); this.pretend = Math.max(this.pretend, t.at); t.fn(); }
}

/** Lets everything that is ready run first. */
const lane = new MessageChannel(); const waiting: (() => void)[] = []; lane.port1.onmessage = () => waiting.shift()?.();
const settle = () => new Promise<void>((done) => { waiting.push(done); lane.port2.postMessage(0); });
