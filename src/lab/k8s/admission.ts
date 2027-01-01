// The checks and changes that happen between "who are you" and "stored":
// priority, service account, limit ranges, quotas, Pod Security and policies.

import { ApiError, templateOf, type Api } from './api';
import { groupPlural, type Res } from './resources';
import { bytes, cpu, fmtBytes, fmtCpu, selects, type Obj } from './util';

export function admit(api: Api, o: Obj, r: Res, op: 'CREATE' | 'UPDATE', old?: Obj) {
  if (r.kind === 'Pod' && op === 'CREATE') {
    serviceAccount(api, o);
    priority(api, o);
    limitRange(api, o);
    const bad = podSecurity(api, o.metadata.namespace!, o, 'enforce');
    if (bad) throw new ApiError('Forbidden', `pods "${o.metadata.name}" is forbidden: violates PodSecurity "${bad.level}": ${bad.why}`);
  }
  if (r.kind === 'Pod' || r.kind !== 'Event') {
    const t = r.kind === 'Pod' ? o : templateOf(o);
    if (t?.spec?.containers) {
      for (const mode of ['warn'] as const) { const bad = podSecurity(api, o.metadata.namespace!, t, mode) ?? (r.kind !== 'Pod' ? podSecurity(api, o.metadata.namespace!, t, 'enforce') : null); if (bad && r.kind !== 'Pod') api.warnings.push(`Warning: would violate PodSecurity "${bad.level}": ${bad.why}`); }
    }
  }
  if (op === 'CREATE') quota(api, o, r);
  if (op === 'CREATE' && (r.kind === 'PersistentVolumeClaim' || r.kind === 'PersistentVolume')) o.metadata.finalizers = [...new Set([...(o.metadata.finalizers ?? []), r.kind === 'PersistentVolume' ? 'kubernetes.io/pv-protection' : 'kubernetes.io/pvc-protection'])];
  policies(api, o, r, op, old);
  if (r.kind === 'PersistentVolumeClaim' && op === 'CREATE' && o.spec.storageClassName === undefined) {
    const def = api.list('StorageClass').find((s) => s.metadata.annotations?.['storageclass.kubernetes.io/is-default-class'] === 'true');
    if (def) o.spec.storageClassName = def.metadata.name;
  }
}

function serviceAccount(api: Api, o: Obj) {
  o.spec.serviceAccountName ??= o.spec.serviceAccount ?? 'default';
  if (!api.get('ServiceAccount', o.metadata.namespace, o.spec.serviceAccountName)) throw new ApiError('Forbidden', `pods "${o.metadata.name}" is forbidden: error looking up service account ${o.metadata.namespace}/${o.spec.serviceAccountName}: serviceaccount "${o.spec.serviceAccountName}" not found`);
}

function priority(api: Api, o: Obj) {
  const name = o.spec.priorityClassName;
  if (name) {
    const pc = api.get('PriorityClass', undefined, name);
    if (!pc) throw new ApiError('Forbidden', `pods "${o.metadata.name}" is forbidden: no PriorityClass with name ${name} was found`);
    o.spec.priority = pc.value; o.spec.preemptionPolicy = pc.preemptionPolicy;
  } else {
    const def = api.list('PriorityClass').find((p) => p.globalDefault);
    o.spec.priority = def?.value ?? 0; if (def) o.spec.priorityClassName = def.metadata.name;
    o.spec.preemptionPolicy = def?.preemptionPolicy ?? 'PreemptLowerPriority';
  }
}

function limitRange(api: Api, o: Obj) {
  const limits = api.list('LimitRange', o.metadata.namespace).flatMap((l) => l.spec?.limits ?? []).filter((l: any) => l.type === 'Container' || l.type === 'Pod');
  const forbid = (msg: string) => { throw new ApiError('Forbidden', `pods "${o.metadata.name}" is forbidden: ${msg}`); };
  for (const l of limits.filter((x: any) => x.type === 'Container')) {
    for (const c of [...(o.spec.initContainers ?? []), ...o.spec.containers]) {
      c.resources ??= {};
      for (const [k, v] of Object.entries(l.default ?? {})) { c.resources.limits ??= {}; c.resources.limits[k] ??= v; }
      for (const [k, v] of Object.entries(l.defaultRequest ?? {})) { c.resources.requests ??= {}; c.resources.requests[k] ??= v; }
      for (const [k, v] of Object.entries(c.resources.limits ?? {})) { c.resources.requests ??= {}; c.resources.requests[k] ??= v; }
      for (const [k, max] of Object.entries(l.max ?? {})) { const f = k === 'cpu' ? cpu : bytes; const lim = c.resources.limits?.[k]; if (lim === undefined) forbid(`maximum ${k} usage per Container is ${max}, but no limit is specified`); if (f(lim) > f(max)) forbid(`maximum ${k} usage per Container is ${max}, but limit is ${lim}`); }
      for (const [k, min] of Object.entries(l.min ?? {})) { const f = k === 'cpu' ? cpu : bytes; const req = c.resources.requests?.[k]; if (req === undefined) forbid(`minimum ${k} usage per Container is ${min}, but no request is specified`); if (f(req) < f(min)) forbid(`minimum ${k} usage per Container is ${min}, but request is ${req}`); }
    }
  }
}

/** Requests and limits that a Pod counts for. */
export function podAmounts(p: Obj): Record<string, number> {
  const sum = (kind: 'requests' | 'limits', k: string) => {
    const f = k === 'cpu' ? cpu : bytes;
    const main = (p.spec.containers ?? []).reduce((a: number, c: any) => a + (f(c.resources?.[kind]?.[k]) || 0), 0);
    const sidecars = (p.spec.initContainers ?? []).filter((c: any) => c.restartPolicy === 'Always').reduce((a: number, c: any) => a + (f(c.resources?.[kind]?.[k]) || 0), 0);
    const inits = Math.max(0, ...(p.spec.initContainers ?? []).filter((c: any) => c.restartPolicy !== 'Always').map((c: any) => f(c.resources?.[kind]?.[k]) || 0));
    return Math.max(main + sidecars, inits);
  };
  return { 'requests.cpu': sum('requests', 'cpu'), 'requests.memory': sum('requests', 'memory'), 'limits.cpu': sum('limits', 'cpu'), 'limits.memory': sum('limits', 'memory') };
}

const live = (p: Obj) => !['Succeeded', 'Failed'].includes(p.status?.phase);
export function quotaUsed(api: Api, ns: string, key: string): number {
  const pods = () => api.list('Pod', ns).filter(live);
  if (key === 'pods' || key === 'count/pods') return pods().length;
  const k = key === 'cpu' ? 'requests.cpu' : key === 'memory' ? 'requests.memory' : key;
  if (/^(requests|limits)\.(cpu|memory)$/.test(k)) return pods().reduce((a, p) => a + podAmounts(p)[k], 0);
  if (key === 'requests.storage') return api.list('PersistentVolumeClaim', ns).reduce((a, c) => a + (bytes(c.spec.resources?.requests?.storage) || 0), 0);
  const count = key.match(/^count\/([a-z]+)/)?.[1] ?? key;
  const res = api.res(count);
  return res ? api.list(res.kind, ns).length : 0;
}
export const showAmount = (key: string, n: number) => (key.endsWith('cpu') ? fmtCpu(n) : key.endsWith('memory') || key.endsWith('storage') ? fmtBytes(n) : String(n));
export const readAmount = (key: string, v: unknown) => (key.endsWith('cpu') ? cpu(v) : key.endsWith('memory') || key.endsWith('storage') ? bytes(v) : Number(v));

function quota(api: Api, o: Obj, r: Res) {
  if (!r.namespaced) return;
  for (const q of api.list('ResourceQuota', o.metadata.namespace)) {
    const requested: string[] = []; const used: string[] = []; const limited: string[] = [];
    for (const [key, hardText] of Object.entries(q.spec?.hard ?? {})) {
      let add = 0;
      const k = key === 'cpu' ? 'requests.cpu' : key === 'memory' ? 'requests.memory' : key;
      if (r.kind === 'Pod' && (key === 'pods' || key === 'count/pods')) add = 1;
      else if (r.kind === 'Pod' && /^(requests|limits)\.(cpu|memory)$/.test(k)) {
        const [kind, res] = k.split('.');
        const without = o.spec.containers.filter((c: any) => c.resources?.[kind]?.[res] === undefined);
        if (without.length) throw new ApiError('Forbidden', `pods "${o.metadata.name}" is forbidden: failed quota: ${q.metadata.name}: must specify ${key} for: ${without.map((c: any) => c.name).join(',')}`);
        add = podAmounts(o)[k];
      } else if (r.kind === 'PersistentVolumeClaim' && key === 'requests.storage') add = bytes(o.spec.resources?.requests?.storage);
      else if (key === r.plural && r.kind !== 'Pod') add = 1;
      else if (key === `count/${groupPlural(r)}`) add = 1;
      if (!add) continue;
      const have = quotaUsed(api, o.metadata.namespace!, key); const hard = readAmount(key, hardText);
      if (have + add > hard) { requested.push(`${key}=${showAmount(key, add)}`); used.push(`${key}=${showAmount(key, have)}`); limited.push(`${key}=${hardText}`); }
    }
    if (requested.length) throw new ApiError('Forbidden', `${groupPlural(r)} "${o.metadata.name}" is forbidden: exceeded quota: ${q.metadata.name}, requested: ${requested.join(',')}, used: ${used.join(',')}, limited: ${limited.join(',')}`);
  }
}

const BASE_CAPS = ['AUDIT_WRITE', 'CHOWN', 'DAC_OVERRIDE', 'FOWNER', 'FSETID', 'KILL', 'MKNOD', 'NET_BIND_SERVICE', 'SETFCAP', 'SETGID', 'SETPCAP', 'SETUID', 'SYS_CHROOT'];
export function podSecurity(api: Api, ns: string, pod: any, mode: 'enforce' | 'warn' | 'audit'): { level: string; why: string } | null {
  const labels = api.get('Namespace', undefined, ns)?.metadata.labels ?? {};
  const level = labels[`pod-security.kubernetes.io/${mode}`];
  if (level !== 'baseline' && level !== 'restricted') return null;
  const version = labels[`pod-security.kubernetes.io/${mode}-version`] ?? 'latest';
  const sp = pod.spec; const cs: any[] = [...(sp.initContainers ?? []), ...(sp.containers ?? [])];
  const why: string[] = [];
  const named = (list: any[]) => `container${list.length > 1 ? 's' : ''} ${list.map((c) => `"${c.name}"`).join(', ')}`;
  const priv = cs.filter((c) => c.securityContext?.privileged); if (priv.length) why.push(`privileged (${named(priv)} must not set securityContext.privileged=true)`);
  const host = ['hostNetwork', 'hostPID', 'hostIPC'].filter((k) => sp[k]); if (host.length) why.push(`host namespaces (${host.map((k) => `${k}=true`).join(', ')})`);
  const hp = (sp.volumes ?? []).filter((v: any) => v.hostPath); if (hp.length) why.push(`hostPath volumes (volume${hp.length > 1 ? 's' : ''} ${hp.map((v: any) => `"${v.name}"`).join(', ')})`);
  const caps = cs.filter((c) => (c.securityContext?.capabilities?.add ?? []).some((x: string) => !(level === 'restricted' ? ['NET_BIND_SERVICE'] : BASE_CAPS).includes(x))); if (caps.length) why.push(`non-default capabilities (${named(caps)} must not include ${[...new Set(caps.flatMap((c) => c.securityContext.capabilities.add))].map((x) => `"${x}"`).join(', ')} in securityContext.capabilities.add)`);
  if (level === 'restricted') {
    const esc = cs.filter((c) => c.securityContext?.allowPrivilegeEscalation !== false); if (esc.length) why.push(`allowPrivilegeEscalation != false (${named(esc)} must set securityContext.allowPrivilegeEscalation=false)`);
    const drop = cs.filter((c) => !(c.securityContext?.capabilities?.drop ?? []).includes('ALL')); if (drop.length) why.push(`unrestricted capabilities (${named(drop)} must set securityContext.capabilities.drop=["ALL"])`);
    const root = cs.filter((c) => (c.securityContext?.runAsNonRoot ?? sp.securityContext?.runAsNonRoot) !== true); if (root.length) why.push(`runAsNonRoot != true (pod or ${named(root)} must set securityContext.runAsNonRoot=true)`);
    const zero = cs.filter((c) => (c.securityContext?.runAsUser ?? sp.securityContext?.runAsUser) === 0); if (zero.length) why.push(`runAsUser=0 (pod or ${named(zero)} must not set runAsUser=0)`);
    const sec = cs.filter((c) => !['RuntimeDefault', 'Localhost'].includes((c.securityContext?.seccompProfile ?? sp.securityContext?.seccompProfile)?.type)); if (sec.length) why.push(`seccompProfile (pod or ${named(sec)} must set securityContext.seccompProfile.type to "RuntimeDefault" or "Localhost")`);
  }
  return why.length ? { level: `${level}:${version}`, why: why.join(', ') } : null;
}

function policies(api: Api, o: Obj, r: Res, op: string, old?: Obj) {
  for (const binding of api.list('ValidatingAdmissionPolicyBinding')) {
    const policy = api.get('ValidatingAdmissionPolicy', undefined, binding.spec.policyName);
    if (!policy) continue;
    const rules = policy.spec.matchConstraints?.resourceRules ?? [];
    const hit = rules.some((x: any) => (x.apiGroups ?? []).some((g: string) => g === '*' || g === r.group) && (x.resources ?? []).some((p: string) => p === '*' || p === r.plural) && (x.operations ?? []).some((v: string) => v === '*' || v === op));
    if (!hit) continue;
    const select = binding.spec.matchResources?.namespaceSelector;
    if (select && r.namespaced && !selects(select, api.get('Namespace', undefined, o.metadata.namespace!)?.metadata.labels)) continue;
    for (const v of policy.spec.validations ?? []) {
      let ok: unknown = false; let broke = '';
      try { ok = cel(v.expression, { object: o, oldObject: old ?? null, request: { operation: op, namespace: o.metadata.namespace } }); } catch (e) { broke = (e as Error).message; }
      if (ok === true) continue;
      const why = broke ? `expression '${v.expression}' resulted in error: ${broke}` : v.message ?? `failed expression: ${v.expression}`;
      const line = `${groupPlural(r)} "${o.metadata.name}" is forbidden: ValidatingAdmissionPolicy '${policy.metadata.name}' with binding '${binding.metadata.name}' denied request: ${why}`;
      const actions = binding.spec.validationActions ?? ['Deny'];
      if (actions.includes('Deny')) throw new ApiError('Forbidden', line);
      if (actions.includes('Warn')) api.warnings.push(`Warning: Validation failed for ValidatingAdmissionPolicy '${policy.metadata.name}' with binding '${binding.metadata.name}': ${why}`);
    }
  }
}

/** The part of the Common Expression Language that short policies use. */
export function cel(source: string, vars: Record<string, unknown>): unknown {
  const toks = source.match(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|\d+(\.\d+)?|[A-Za-z_]\w*|&&|\|\||==|!=|<=|>=|[-+*/%<>!?:.,()[\]]/g) ?? [];
  let i = 0;
  const peek = () => toks[i]; const eat = (t?: string) => { const x = toks[i++]; if (t && x !== t) throw new Error(`syntax error: expected '${t}'`); return x; };
  type Node = (v: Record<string, any>) => any;
  const ternary = (): Node => { const c = or(); if (peek() !== '?') return c; eat(); const a = ternary(); eat(':'); const b = ternary(); return (v) => (c(v) ? a(v) : b(v)); };
  const or = (): Node => { let l = and(); while (peek() === '||') { eat(); const a = l; const b = and(); l = (v) => a(v) || b(v); } return l; };
  const and = (): Node => { let l = rel(); while (peek() === '&&') { eat(); const a = l; const b = rel(); l = (v) => a(v) && b(v); } return l; };
  const OPS: Record<string, (a: any, b: any) => unknown> = { '==': (a, b) => a === b, '!=': (a, b) => a !== b, '<': (a, b) => a < b, '<=': (a, b) => a <= b, '>': (a, b) => a > b, '>=': (a, b) => a >= b, in: (a, b) => (Array.isArray(b) ? b.includes(a) : a in b) };
  const rel = (): Node => { let l = sum(); while (peek() in OPS) { const op = OPS[eat()]; const a = l; const b = sum(); l = (v) => op(a(v), b(v)); } return l; };
  const sum = (): Node => { let l = term(); while (peek() === '+' || peek() === '-') { const o = eat(); const a = l; const b = term(); l = o === '+' ? (v) => a(v) + b(v) : (v) => a(v) - b(v); } return l; };
  const term = (): Node => { let l = unary(); while (['*', '/', '%'].includes(peek())) { const o = eat(); const a = l; const b = unary(); l = (v) => (o === '*' ? a(v) * b(v) : o === '/' ? Math.trunc(a(v) / b(v)) : a(v) % b(v)); } return l; };
  const unary = (): Node => { if (peek() === '!') { eat(); const x = unary(); return (v) => !x(v); } if (peek() === '-') { eat(); const x = unary(); return (v) => -x(v); } return member(); };
  const get = (o: any, k: string | number) => { if (o === null || o === undefined || !Object.prototype.hasOwnProperty.call(o, k)) throw new Error(`no such key: ${k}`); return o[k]; };
  const member = (): Node => {
    let l = atom();
    for (;;) {
      if (peek() === '[') { eat(); const k = ternary(); eat(']'); const a = l; l = (v) => get(a(v), k(v)); continue; }
      if (peek() !== '.') return l;
      eat(); const name = eat(); const a = l;
      if (peek() !== '(') { l = (v) => get(a(v), name); continue; }
      eat();
      if (name === 'all' || name === 'exists') { const id = eat(); eat(','); const body = ternary(); eat(')'); l = (v) => { const list = a(v); const items = Array.isArray(list) ? list : Object.keys(list); const f = (x: unknown) => body({ ...v, [id]: x }) === true; return name === 'all' ? items.every(f) : items.some(f); }; continue; }
      const args: Node[] = []; while (peek() !== ')') { args.push(ternary()); if (peek() === ',') eat(); } eat(')');
      l = (v) => { const s = a(v); const p = args.map((x) => x(v)); if (name === 'startsWith') return String(s).startsWith(p[0]); if (name === 'endsWith') return String(s).endsWith(p[0]); if (name === 'contains') return String(s).includes(p[0]); if (name === 'matches') return new RegExp(p[0]).test(String(s)); if (name === 'size') return Array.isArray(s) || typeof s === 'string' ? s.length : Object.keys(s).length; throw new Error(`undeclared reference to '${name}'`); };
    }
  };
  const atom = (): Node => {
    const t = eat();
    if (t === undefined) throw new Error('syntax error: unexpected end');
    if (t === '(') { const x = ternary(); eat(')'); return x; }
    if (t === '[') { const items: Node[] = []; while (peek() !== ']') { items.push(ternary()); if (peek() === ',') eat(); } eat(']'); return (v) => items.map((x) => x(v)); }
    if (/^['"]/.test(t)) { const s = t.slice(1, -1).replace(/\\(.)/g, '$1'); return () => s; }
    if (/^\d/.test(t)) return () => Number(t);
    if (t === 'true' || t === 'false') return () => t === 'true';
    if (t === 'null') return () => null;
    if (t === 'has') { eat('('); const x = ternary(); eat(')'); return (v) => { try { x(v); return true; } catch { return false; } }; }
    if (t === 'size') { eat('('); const x = ternary(); eat(')'); return (v) => { const s = x(v); return Array.isArray(s) || typeof s === 'string' ? s.length : Object.keys(s).length; }; }
    return (v) => { if (!(t in v)) throw new Error(`undeclared reference to '${t}'`); return v[t]; };
  };
  const tree = ternary();
  if (i < toks.length) throw new Error(`syntax error near '${peek()}'`);
  return tree(vars);
}
