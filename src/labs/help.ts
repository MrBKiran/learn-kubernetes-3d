// Short ways to ask what a task needs to know.

import type { Tools } from '../lab/core/lab';
import type { KubeSim } from '../lab/k8s';
import type { Obj } from '../lab/k8s/util';

export type T = Tools<KubeSim>;
type Answer = true | string;
type Labels = Record<string, string>;

export const need = (ok: unknown, say: string): Answer => (ok ? true : say);
/** All of several things, in order. The first that is missing is what the learner reads. */
export const all = (...a: Answer[]): Answer => a.find((x) => x !== true) ?? true;

export const list = (t: T, kind: string, ns = 'default'): Obj[] => t.sim.c.api.list(kind, ns);
export const get = (t: T, kind: string, name: string, ns = 'default') => list(t, kind, ns).find((o) => o.metadata.name === name);
export const pods = (t: T, sel: Labels = {}, ns = 'default') => list(t, 'Pod', ns).filter((p) => !p.metadata.deletionTimestamp && Object.entries(sel).every(([k, v]) => p.metadata.labels?.[k] === v));
export const ready = (p?: Obj) => !!p?.status?.conditions?.some((c: { type: string; status: string }) => c.type === 'Ready' && c.status === 'True');
export const restarts = (p?: Obj): number => (p?.status?.containerStatuses ?? []).reduce((n: number, c: { restartCount: number }) => n + c.restartCount, 0);

export const exists = (t: T, kind: string, name: string, ns = 'default') => need(get(t, kind, name, ns), `There is no ${kind} called ${name} yet.`);
export const gone = (t: T, kind: string, name: string, ns = 'default') => need(!get(t, kind, name, ns), `The ${kind} called ${name} is still there.`);
export const podReady = (t: T, name: string, ns = 'default'): Answer => { const p = get(t, 'Pod', name, ns); return !p ? `There is no Pod called ${name} yet.` : need(ready(p), `The Pod ${name} is not ready yet. Give it a moment, or look at it with kubectl describe pod ${name}.`); };
/** A Deployment with exactly n Pods, all of the newest version and all ready. */
export const rolled = (t: T, name: string, n: number, ns = 'default'): Answer => {
  const d = get(t, 'Deployment', name, ns);
  if (!d) return `There is no Deployment called ${name} yet.`;
  if (d.spec.replicas !== n) return `The Deployment ${name} should want ${n} Pods.`;
  return need((d.status?.readyReplicas ?? 0) === n && (d.status?.updatedReplicas ?? 0) === n && (d.status?.replicas ?? 0) === n, `The Pods of ${name} are not all ready yet. Wait a moment.`);
};
export const image = (t: T, name: string, want: string, ns = 'default') => need(get(t, 'Deployment', name, ns)?.spec.template.spec.containers[0].image === want, `The Deployment ${name} should use the image ${want}.`);

/** A command was run since the last task, and it worked. */
export const ran = (t: T, re: RegExp, say: string): Answer => { const r = t.did(re); return !r ? say : need(!r.code, 'That command ended with an error. Read its message and try again.'); };
/** A command was run, whatever came of it. For tasks where the refusal is the lesson. */
export const tried = (t: T, re: RegExp, say: string): Answer => need(t.did(re), say);
/** A command was run and answered something that matches. */
export const said = (t: T, re: RegExp, out: RegExp, say: string): Answer => need(t.ran.some((r) => re.test(r.line) && out.test(r.out)), say);
export const has = (t: T, file: string, re: RegExp, say: string): Answer => (t.fs.isFile(`${t.home}/${file}`) ? need(re.test(t.read(file)), say) : `There is no file called ${file} yet.`);

/** Writes a file from the terminal, for answers. */
export const write = (file: string, text: string) => `cat > ${file} <<'EOF'\n${text.replace(/\n+$/, '')}\nEOF`;

/** A one-container Pod as YAML. `extra` is indented under spec. */
export const podYaml = (name: string, image: string, extra = '', container = '') => `apiVersion: v1
kind: Pod
metadata:
  name: ${name}
  labels:
    app: ${name}
spec:
${extra}  containers:
  - name: ${name}
    image: ${image}
${container}`;

export const deployYaml = (name: string, image: string, replicas: number, container = '', extra = '') => `apiVersion: apps/v1
kind: Deployment
metadata:
  name: ${name}
spec:
  replicas: ${replicas}
  selector:
    matchLabels:
      app: ${name}
  template:
    metadata:
      labels:
        app: ${name}
    spec:
${extra}      containers:
      - name: ${name}
        image: ${image}
${container}`;

export const serviceYaml = (name: string, port: number, target = port, extra = '') => `apiVersion: v1
kind: Service
metadata:
  name: ${name}
spec:
${extra}  selector:
    app: ${name}
  ports:
  - port: ${port}
    targetPort: ${target}
`;
