import type { Lab } from '.';
import { all, deployYaml, exists, get, need, said, serviceYaml } from './help';

export const labs: Lab[] = [
  {
    id: 'horizontal-autoscaling',
    intro: 'A web app that does some work for every call. Let Kubernetes decide how many copies it needs.',
    files: { 'app.yaml': deployYaml('php-apache', 'registry.k8s.io/hpa-example', 1, '        resources:\n          limits: {cpu: 500m}\n          requests: {cpu: 200m}\n') + '---\n' + serviceYaml('php-apache', 80) },
    setup: ['kubectl apply -f app.yaml'],
    tasks: [
      { do: 'Install metrics-server, which measures CPU use.', hint: 'kubectl apply -f https://github.com/kubernetes-sigs/metrics-server/releases/latest/download/components.yaml', answer: 'kubectl apply -f https://github.com/kubernetes-sigs/metrics-server/releases/latest/download/components.yaml', check: (t) => exists(t, 'Deployment', 'metrics-server', 'kube-system') },
      { do: 'Autoscale php-apache: 50% CPU, between 1 and 10 replicas.', hint: 'kubectl autoscale deployment php-apache --cpu-percent=50 --min=1 --max=10', answer: 'kubectl autoscale deployment php-apache --cpu-percent=50 --min=1 --max=10', check: (t) => exists(t, 'HorizontalPodAutoscaler', 'php-apache') },
      { do: 'Make some load: run a Pod that calls the app in a loop.', hint: 'kubectl run load --image=busybox:1.28 --restart=Never -- /bin/sh -c "while sleep 0.01; do wget -q -O- http://php-apache; done"', answer: 'kubectl run load --image=busybox:1.28 --restart=Never -- /bin/sh -c "while sleep 0.01; do wget -q -O- http://php-apache; done"', check: (t) => exists(t, 'Pod', 'load') },
      { do: 'Wait a little and look at the autoscaler. The number of replicas should grow.', hint: 'kubectl get hpa', answer: 'sleep 90\nkubectl get hpa', check: (t) => all(need((get(t, 'Deployment', 'php-apache')?.spec.replicas ?? 1) > 1, 'It has not scaled up yet. Wait a little.'), said(t, /^kubectl get (hpa|horizontalpodautoscalers?)\b/, /php-apache/, 'Use kubectl get hpa.')) },
      { do: 'Stop the load.', hint: 'kubectl delete pod load', answer: 'kubectl delete pod load', check: (t) => need(!get(t, 'Pod', 'load'), 'The load Pod is still there.') },
    ],
  },
];
