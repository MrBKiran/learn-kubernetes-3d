// The programs that can be run inside a container, beside the shell's own.

import type { Command } from '../core/shell';
import type { Cluster } from './cluster';
import { httpCommands } from './net';
import type { Crt, PodRt } from './kubelet';
import type { Obj } from './util';

export function containerCommands(c: Cluster, p: Obj, rt: PodRt, x: Crt): Record<string, Command> {
  const tools = x.image?.tools ?? [];
  const uid = x.spec.securityContext?.runAsUser ?? p.spec.securityContext?.runAsUser ?? x.image?.user ?? 0;
  const gid = x.spec.securityContext?.runAsGroup ?? p.spec.securityContext?.runAsGroup ?? uid;
  const groups = [...new Set([gid, p.spec.securityContext?.fsGroup, ...(p.spec.securityContext?.supplementalGroups ?? [])].filter((g) => g !== undefined))];
  const name = (n: number) => (n === 0 ? 'root' : 'user');
  const http = httpCommands(c, { pod: p });
  const out: Record<string, Command> = {
    hostname: (a, cx) => cx.out(`${a[0] === '-i' ? rt.ip : p.spec.hostname ?? p.metadata.name}\n`),
    id: (_a, cx) => cx.out(`uid=${uid}${uid === 0 ? '(root)' : ''} gid=${gid}(${name(gid)}) groups=${groups.map(String).join(',')}\n`),
    whoami: (_a, cx) => { if (uid !== 0) { cx.err(`whoami: unknown uid ${uid}\n`); return 1; } cx.out('root\n'); return 0; },
    uname: (a, cx) => cx.out(a.includes('-r') ? '6.8.0\n' : a.includes('-a') ? `Linux ${p.metadata.name} 6.8.0 x86_64 GNU/Linux\n` : 'Linux\n'),
    ps: (_a, cx) => {
      const aimed = (x.spec as any).targetContainerName as string | undefined;
      const other = aimed ? rt.containers.find((k) => k.spec.name === aimed && k.state === 'running') : undefined;
      if (other) {
        const line = [...(other.spec.command ?? []), ...(other.spec.args ?? [])].join(' ') || (other.image?.proc === 'nginx' ? 'nginx: master process nginx -g daemon off;' : other.image?.proc ?? 'sh');
        cx.out(`  PID USER      TIME  COMMAND\n    1 ${String(name(other.image?.user ?? 0)).padEnd(9)} 0:00 ${line}\n   31 ${String(name(uid)).padEnd(9)} 0:00 sh\n   42 ${String(name(uid)).padEnd(9)} 0:00 ps\n`);
        return;
      }
      const main = [...(x.spec.command ?? []), ...(x.spec.args ?? [])].join(' ') || (x.image?.proc === 'nginx' ? 'nginx: master process nginx -g daemon off;' : x.image?.proc ?? 'sh');
      const shared = p.spec.shareProcessNamespace;
      const rows = shared ? ['    1 65535     0:00 /pause', ...rt.containers.filter((k) => k.state === 'running').map((k, i) => `  ${String(7 + i * 5).padStart(3)} ${name(0).padEnd(9)} 0:00 ${[...(k.spec.command ?? []), ...(k.spec.args ?? [])].join(' ') || k.image?.proc}`)] : [`    1 ${String(name(uid)).padEnd(9)} 0:00 ${main}`, ...(x.image?.proc === 'nginx' ? ['   29 nginx     0:00 nginx: worker process'] : [])];
      cx.out(`  PID USER      TIME  COMMAND\n${rows.join('\n')}\n   42 ${String(name(uid)).padEnd(9)} 0:00 ps\n`);
    },
    kill: (a, cx) => {
      const sig = a.find((v) => v.startsWith('-')) ?? '-15'; const pid = a.find((v) => !v.startsWith('-'));
      if (pid !== '1') { cx.err(`sh: kill: (${pid}) - No such process\n`); return 1; }
      // The first process of a container ignores signals that it has no handler for.
      if (x.proc?.ignoresTerm && sig !== '-HUP') return 0;
      c.clock.timer(200, () => { const clean = x.image?.kind === 'http' || x.image?.kind === 'database'; c.kubelet.kill(p, x, clean ? 0 : 137, clean ? 'Completed' : 'Error'); c.wake(); });
      return 0;
    },
    trap: () => 0,
    umask: () => 0,
  };
  if (tools.includes('curl')) out.curl = http.curl;
  if (tools.includes('wget')) out.wget = http.wget;
  if (tools.includes('nslookup')) out.nslookup = http.nslookup;
  if (tools.includes('nc')) out.nc = http.nc;
  if (x.image?.proc === 'nginx') out.nginx = (a, cx) => { if (a.includes('-v')) cx.err('nginx version: nginx/1.29.4\n'); else if (a.includes('-t')) cx.err('nginx: the configuration file /etc/nginx/nginx.conf syntax is ok\nnginx: configuration file /etc/nginx/nginx.conf test is successful\n'); };
  if (x.image?.proc === 'redis-server') {
    const db = (c.redis.get(p.metadata.uid!) ?? c.redis.set(p.metadata.uid!, new Map()).get(p.metadata.uid!))!;
    out['redis-cli'] = (a, cx) => {
      const [cmd, k, v] = a; const op = (cmd ?? '').toUpperCase();
      if (op === 'PING') cx.out('PONG\n');
      else if (op === 'SET') { db.set(k, v ?? ''); cx.out('OK\n'); }
      else if (op === 'GET') cx.out(db.has(k) ? `${db.get(k)}\n` : '\n');
      else if (op === 'CONFIG' && (k ?? '').toUpperCase() === 'GET') { const conf = x.fs?.read('/redis-master/redis.conf') ?? ''; const val = conf.match(new RegExp(`^${v}\\s+(\\S+)`, 'm'))?.[1] ?? ({ maxmemory: '0', 'maxmemory-policy': 'noeviction' } as Record<string, string>)[v] ?? ''; cx.out(`${v}\n${val.replace(/^(\d+)mb$/i, (_m, n) => String(+n * 1024 * 1024))}\n`); }
      else { cx.err(`redis-cli: this lab only knows PING, SET, GET and CONFIG GET\n`); return 1; }
      return 0;
    };
  }
  return out;
}
