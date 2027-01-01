// Autoscaling: more Pods, bigger Pods, or more nodes.

import type { LessonDef } from '../engine/script';
import { file, harbour, lesson, onDeck, sh } from './kit';

export const lessons: Record<string, LessonDef> = {
  'horizontal-autoscaling': lesson({
    summary: 'A HorizontalPodAutoscaler changes the number of replicas to keep a measure, such as CPU use, near a target.',
    view: { az: 10, el: 36 },
    scene: (k) => {
      harbour(k, { tower: false });
      onDeck(k, 'p0', 'web', 'n1', 0, { spin: 1 });
      [1, 2].forEach((i) => onDeck(k, `p${i}`, 'web', 'n1', i, { spin: 1, hidden: true }));
      [3, 4].forEach((i) => onDeck(k, `p${i}`, 'web', 'n2', i - 3, { spin: 1, hidden: true }));
      k.agent('hpa', 'autoscaler', { at: [-6.6, 0, 0.6], paint: 'plum' });
      k.gauge('g', 'CPU 20%', { at: [-6.6, 2.4, -1.4], w: 1.6, h: 1.8, v: 0.2, paint: 'green' });
    },
    steps: [
      ['Set a target', 'Say what you want to hold: here, average CPU use at half of what the Pods request, with between 1 and 10 copies.', sh('$ kubectl autoscale deployment web --cpu=50% --min=1 --max=10\nhorizontalpodautoscaler.autoscaling/web autoscaled'), (s) => s.tag('hpa', 'target 50%', 'info')],
      ['It needs numbers', 'Usage figures come from metrics-server, an add-on. Without it the target shows as unknown. Percentages are of the request, so the Pods must set one.', sh('$ kubectl get hpa\nNAME   REFERENCE        TARGETS        MINPODS   MAXPODS   REPLICAS\nweb    Deployment/web   cpu: 20%/50%   1         10        1'), (s) => s.tag('hpa', '').send(['p0', 'hpa'], { color: 'green' })],
      ['Load arrives', 'CPU use climbs far above the target.', sh('web   Deployment/web   cpu: 240%/50%   1   10   1'), (s) => s.set('g', { v: 1, text: 'CPU 240%', color: 'red' }).set('p0', { glow: 0.6 })],
      ['The sum it does', 'Wanted replicas = current replicas × current value ÷ target, rounded up. 1 × 240 ÷ 50 gives 5.', file('the formula', 'desired = ceil( current × value / target )\n        = ceil( 1 × 240 / 50 )\n        = 5', 2, 3), (s) => s.send(['hpa', 'n1']).send(['hpa', 'n2'], { at: 0.2 }).show(['p1', 'p2', 'p3', 'p4'], { from: 'drop', at: 0.9, stagger: 0.25 }).set('g', { v: 0.48, text: 'CPU 48%', color: 'green' }, { at: 2.1 }).set('p0', { glow: 0 }, { at: 2.1 })],
      ['Down, slowly', 'When load falls it scales down, but waits: by default it looks back over five minutes, so that a short dip does not remove Pods you need again.', sh('$ kubectl describe hpa web\nNormal  SuccessfulRescale  New size: 1; reason: All metrics below target'), (s) => s.set('g', { v: 0.08, text: 'CPU 8%' }).hide(['p1', 'p2', 'p3', 'p4'], { at: 1.2, stagger: 0.15 })],
    ],
    keep: [['HPA', 'Changes replicas from measurements.'], ['metrics-server', 'Supplies CPU and memory figures.'], ['min, max', 'The limits of the change.']],
    q: ['An HPA targets 50% CPU. 2 Pods are running at 100%. How many does it want?', ['2', '4', '10'], 1, '2 × 100 ÷ 50 = 4.'],
  }),

  'vertical-autoscaling': lesson({
    summary: 'The Vertical Pod Autoscaler adjusts the requests and limits of Pods to fit what they really use. It is an add-on.',
    view: { az: 10, el: 30 },
    scene: (k) => {
      k.node('n1', 'node 1', { at: [1, 0, 0], w: 9, d: 4 });
      k.pod('small', '100m', { at: [0, 0, 0], w: 1.6, h: 1.2, d: 1.4, spin: 1 });
      k.pod('big', '400m', { at: [0, 0, 0], w: 2.8, h: 2, d: 2.2, spin: 1, hidden: true });
      k.agent('vpa', 'VPA', { at: [-5.6, 0, 0.6], paint: 'teal' });
      k.bar('use', 'used', { at: [4, 0, -1], w: 0.8, h: 3.2, v: 0.8, paint: 'orange' });
    },
    steps: [
      ['The other direction', 'Some programs do not get faster with more copies. Then the Pod itself needs more, or it was given far more than it uses.', null, (s) => s.tag('small', 'asks 100m, uses 400m', 'warn')],
      ['An add-on with its own object', 'VPA is not part of the core. Installed, it adds a VerticalPodAutoscaler kind that points at a workload.', file('vpa.yaml', 'apiVersion: autoscaling.k8s.io/v1\nkind: VerticalPodAutoscaler\nmetadata:\n  name: web\nspec:\n  targetRef:\n    apiVersion: apps/v1\n    kind: Deployment\n    name: web\n  updatePolicy:\n    updateMode: "Off"', 8, 9, 11), (s) => s.tag('small', '').send(['small', 'vpa'], { color: 'orange' })],
      ['Recommendations', 'With updateMode Off it only advises: look at its suggestions and set the numbers yourself.', sh('$ kubectl describe vpa web\nRecommendation:\n  Target:\n    Cpu:     400m\n    Memory:  262144k', 3), (s) => s.tag('vpa', 'suggests 400m', 'info')],
      ['Acting on them', 'Recreate applies changes by evicting Pods so that new ones start with new values. InPlaceOrRecreate first tries to resize the running Pod.', file('vpa.yaml', 'updatePolicy:\n  updateMode: "InPlaceOrRecreate"', 2), (s) => s.tag('vpa', '').hide('small').show('big', { from: 'pop', at: 0.3 }).set('use', { v: 0.55, color: 'green' }, { at: 0.8 })],
      ['Do not fight yourself', 'Do not let VPA and HPA both react to the same CPU or memory figure for one workload.', null, (s) => s.tag('big', 'one autoscaler per measure', 'warn')],
    ],
    keep: [['VPA', 'Sizes requests and limits from history.'], ['updateMode Off', 'Advice only.'], ['HPA', 'Changes the number of Pods instead.']],
    q: ['What does a VPA in updateMode Off do?', ['Nothing at all', 'Calculates recommendations without changing Pods', 'Deletes the Pods'], 1, 'It is a safe way to learn what your app needs.'],
  }),

  'node-autoscaling': lesson({
    summary: 'A node autoscaler adds machines when Pods do not fit, and removes them when they are not needed.',
    view: { az: 10, el: 40 },
    scene: (k) => {
      k.node('n1', 'node 1', { at: [-4.6, 0, 0], w: 4.2, d: 4 });
      k.node('n2', 'node 2', { at: [0.2, 0, 0], w: 4.2, d: 4 });
      k.node('n3', 'node 3 (new)', { at: [5, 0, 0], w: 4.2, d: 4, hidden: true });
      [0, 1, 2, 3].forEach((i) => k.pod(`p${i}`, 'web', { at: [i < 2 ? -5.4 + i * 1.6 : -0.6 + (i - 2) * 1.6, 0, 0], w: 1.3, spin: 1 }));
      [4, 5].forEach((i) => k.pod(`p${i}`, 'web', { at: [-1.4 + (i - 4) * 1.6, 0, 4], w: 1.3, lamp: 'yellow', hidden: true }));
      k.agent('na', 'node autoscaler', { at: [-8.8, 0, 0.6], paint: 'plum' });
    },
    steps: [
      ['Pods that do not fit', 'Scaling Pods only helps while nodes have room. After that, new Pods stay Pending.', sh('$ kubectl get pods\nweb-7x2   0/1   Pending\nweb-9k4   0/1   Pending'), (s) => s.show(['p4', 'p5'], { from: 'drop', stagger: 0.2 }).tag('p4', 'Pending', 'warn')],
      ['A machine is added', 'A node autoscaler sees unschedulable Pods, asks the cloud for a new machine, and the scheduler places them there.', null, (s) => s.tag('p4', '').send(['p4', 'na']).show('n3', { from: 'rise', at: 0.9 }).move('p4', [4.2, 0, 0], { hop: 2, at: 1.8 }).move('p5', [5.8, 0, 0], { hop: 2, at: 2 }).set(['p4', 'p5'], { lamp: 'green', spin: 1 }, { at: 2.8 })],
      ['Requests are what count', 'It decides from the Pods’ requests and scheduling rules, not from how busy the machines are.', null, (s) => s.tag('na', 'reads requests', 'info')],
      ['Consolidation', 'When load drops, Pods are moved together and empty or nearly empty nodes are removed to save money. PodDisruptionBudgets are respected while doing so.', null, (s) => s.tag('na', '').hide(['p4', 'p5', 'p3']).hide('n3', { at: 1 }).tag('n2', 'enough again', 'good', { at: 1.4 })],
      ['The tools', 'Cluster Autoscaler and Karpenter are the two sponsored by Kubernetes. Both need a cloud or another provider of machines.', null, (s) => s.tag('n2', '').tag('na', 'Cluster Autoscaler · Karpenter', 'plain')],
    ],
    keep: [['Provisioning', 'Adding nodes for Pending Pods.'], ['Consolidation', 'Removing nodes that are not needed.']],
    q: ['What makes a node autoscaler add a node?', ['High network traffic', 'Pods that cannot be scheduled on the existing nodes', 'A new ConfigMap'], 1, 'Pending, unschedulable Pods are the signal.'],
  }),
};
