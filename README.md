# Learn Kubernetes in 3D

Kube Harbour teaches Kubernetes from the first word to running a cluster that people depend on. Lessons are short, each with a 3D scene. Labs run inside the page, so there is nothing to install.

**The site:** https://mrbkiran.github.io/learn-kubernetes-3d/

- 120 lessons in 14 parts, from "what is a container?" to custom resources and operators
- 105 labs in which you type `kubectl` and the page checks your work
- every word that is new is underlined and explained where it first appears
- every lesson and lab links the pages of the official documentation it was written from

## What the labs are

The labs do not run a real cluster. They run a copy of one, written for this site, inside your browser. It has an API, controllers, a scheduler, a pretend kubelet and network, and a `kubectl` whose output follows the real one (version 1.38). Names, ids, addresses, sizes and times are made up. When it is asked for something it does not know, it says so.

So use the labs to learn what the parts do and how to ask for things, and then try the same on a real cluster, for example one made with [kind](https://kind.sigs.k8s.io/) or minikube.

## What is not covered

Windows nodes, the details of cloud providers, how network plugins work inside, Helm and other tools that are not part of Kubernetes, and most of Dynamic Resource Allocation.

## Working on it

    npm ci
    npm run dev          # the site on your computer
    npm run build        # type check and build into dist/
    npm run check:labs   # plays every lab with its own answers
    node scripts/check-docs-links.mjs <clone of github.com/kubernetes/website>

The 3D models are made with Blender's Python package: see the top of `models/build.py`.

A push to `main` publishes the site with GitHub Pages.

## Credits

The lessons were written from the [Kubernetes documentation](https://kubernetes.io/docs/), which is shared under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The help and `explain` texts in `src/lab/k8s/real/` were copied from the output of `kubectl` 1.38, which is part of Kubernetes (Apache License 2.0). This is an independent course and is not made by the Kubernetes project.
