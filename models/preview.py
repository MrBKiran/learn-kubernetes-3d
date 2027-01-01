"""Renders every model in a .glb on one picture, to look at without the site.

    v/bin/python models/preview.py out.glb preview.png [model ...]
"""
import math
import sys
import bpy
from mathutils import Vector

src, dst, *only = sys.argv[1:]
COLOURS = {'paint': (.79, .10, .05), 'deep': (.45, .06, .03), 'dark': (.02, .05, .07), 'steel': (.45, .52, .56), 'white': (.9, .92, .93), 'light': (1, .7, .15), 'wood': (.35, .25, .14), 'pad': (.3, .36, .4), 'trim': (.79, .10, .05), 'glass': (.35, .6, .8)}
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)
sc = bpy.context.scene
models = {}
for o in [o for o in sc.objects if o.type == 'MESH']:
    models.setdefault(o.name.split('.')[0], []).append(o)
if only:
    for m in [m for m in models if m not in only]:
        for o in models.pop(m):
            bpy.data.objects.remove(o)
for m, obs in models.items():
    for o in obs:
        part = o.name.split('.')[1]
        mt = bpy.data.materials.new(o.name)
        mt.use_nodes = True
        n = mt.node_tree
        b = n.nodes['Principled BSDF']
        b.inputs['Roughness'].default_value = .45
        b.inputs['Metallic'].default_value = .5 if part in ('steel', 'pad') else 0
        mix = n.nodes.new('ShaderNodeMix'); mix.data_type = 'RGBA'; mix.blend_type = 'MULTIPLY'; mix.inputs[0].default_value = 1
        vc = n.nodes.new('ShaderNodeVertexColor')
        vc.layer_name = o.data.color_attributes[0].name if o.data.color_attributes else ''
        mix.inputs[6].default_value = (*COLOURS.get(part, (.5, .5, .5)), 1)
        n.links.new(vc.outputs[0], mix.inputs[7]); n.links.new(mix.outputs[2], b.inputs['Base Color'])
        o.data.materials.clear(); o.data.materials.append(mt)
x = y = row = 0
big = 6.5
for m, obs in sorted(models.items(), key=lambda kv: max((o.dimensions.x for o in kv[1]), default=0)):
    pts = [o.matrix_world @ Vector(c) for o in obs for c in o.bound_box]
    lo = Vector([min(p[i] for p in pts) for i in range(3)]); hi = Vector([max(p[i] for p in pts) for i in range(3)])
    size = hi - lo
    k = min(1, 3.0 / max(size)) if max(size) > 3.4 else 1 if max(size) > .9 else 1.4 / max(size)
    c = (lo + hi) / 2
    for o in obs:
        o.parent = None
        o.scale = (k,) * 3
        o.location = (Vector((x, -y, 0)) - Vector((c.x, c.y, lo.z)) * k)
    x += 3.9
    if x > 3.9 * (min(6, max(1, math.ceil(len(models) ** .5) + 1)) - 1) + .1:
        x = 0; y += 4.2
cols = min(6, max(1, math.ceil(len(models) ** .5) + 1)) if len(models) > 1 else 1
rows = math.ceil(len(models) / cols)
bpy.ops.mesh.primitive_plane_add(size=200, location=(0, 0, 0))
g = bpy.data.materials.new('g'); g.use_nodes = True; g.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (.55, .65, .7, 1); bpy.context.object.data.materials.append(g)
w = bpy.data.worlds.new('w'); sc.world = w; w.use_nodes = True; w.node_tree.nodes['Background'].inputs[0].default_value = (.75, .85, .95, 1); w.node_tree.nodes['Background'].inputs[1].default_value = .7
sun = bpy.data.objects.new('s', bpy.data.lights.new('s', 'SUN')); sun.data.energy = 3; sun.data.angle = .1; sun.rotation_euler = (.75, .1, -.5); sc.collection.objects.link(sun)
cam = bpy.data.objects.new('c', bpy.data.cameras.new('c')); sc.collection.objects.link(cam); sc.camera = cam
mid = Vector(((cols - 1) * 3.9 / 2, -(rows - 1) * 4.2 / 2, .5))
d = Vector((.38, -1, .75)).normalized()
cam.location = mid + d * 60; cam.rotation_euler = (-d).to_track_quat('-Z', 'Y').to_euler()
cam.data.type = 'ORTHO'; cam.data.ortho_scale = max(cols * 4.1, rows * 3.9 * 1.3)
sc.render.engine = 'CYCLES'; sc.cycles.samples = 40; sc.cycles.use_denoising = True
sc.render.resolution_x = 1500; sc.render.resolution_y = int(1500 * min(1, (rows * 3.6) / (cols * 4.1)) + 100) if len(models) > 1 else 1000
sc.render.filepath = dst
bpy.ops.render.render(write_still=True)
