import type { Lab } from '.';
import { deployYaml, serviceYaml } from './help';

export const labs: Lab[] = [
  {
    id: 'free', title: 'Practice cluster', docs: ['/docs/reference/kubectl/'],
    intro: 'A cluster with one control plane node and two workers, for anything you want to try. web.yaml in your folder holds a Deployment and a Service to start from. docker stop kind-worker switches a node off. Type help to see what this terminal has.',
    files: { 'web.yaml': deployYaml('web', 'nginx', 3) + '---\n' + serviceYaml('web', 80) },
    tasks: [],
  },
  {
    id: 'free-big', title: 'Practice cluster, five workers', hosts: 5, docs: ['/docs/reference/kubectl/'],
    intro: 'A larger cluster with five worker nodes, for trying out scheduling: labels, taints, affinity and spreading.',
    files: { 'web.yaml': deployYaml('web', 'nginx', 10) },
    tasks: [],
  },
];
