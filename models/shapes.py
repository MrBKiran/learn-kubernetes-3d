"""Small modelling kit for Blender's Python package (pip install bpy).

Coordinates are the site's own: x to the right, y up, z towards the viewer. They are
turned into Blender's z-up space when a mesh is made. A model is a set of parts, and a
part is named after the material the site gives it, for example "container.paint".
Nothing here knows about the subject of a site, so other sites can copy this file as it is.
"""
import math
import bpy
import bmesh
from mathutils import Matrix, Vector

parts = {}  # "model.part" -> list of bmesh pieces


def fresh():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    parts.clear()


def V(x, y, z):
    return Vector((x, -z, y))


class Part:
    """Collects pieces that end up in one mesh."""

    def __init__(self, name):
        self.name = name
        self.bm = bmesh.new()
        parts[name] = self

    def _take(self, bm, at=(0, 0, 0), rot=(0, 0, 0)):
        """Rotation is in degrees around the site's x, y and z axes."""
        rx, ry, rz = (math.radians(a) for a in rot)
        m = Matrix.Translation(V(*at)) @ Matrix.Rotation(ry, 4, 'Z') @ Matrix.Rotation(-rz, 4, 'Y') @ Matrix.Rotation(rx, 4, 'X')
        bm.transform(m)
        me = bpy.data.meshes.new('tmp')
        bm.to_mesh(me)
        bm.free()
        self.bm.from_mesh(me)
        bpy.data.meshes.remove(me)
        return self

    def box(self, w, h, d, at=(0, 0, 0), bevel=0.02, seg=2, rot=(0, 0, 0), cuts=0):
        """A box around `at` with rounded edges. `cuts` splits big faces, so shading baked into the corners has somewhere to go."""
        bm = bmesh.new()
        bmesh.ops.create_cube(bm, size=1)
        bmesh.ops.scale(bm, vec=(w, d, h), verts=bm.verts)
        if bevel:
            bmesh.ops.bevel(bm, geom=bm.edges[:], offset=min(bevel, w / 2.05, h / 2.05, d / 2.05), segments=seg, profile=0.5, affect='EDGES')
        if cuts:
            for axis, size in ((0, w), (1, d), (2, h)):
                for i in range(1, cuts + 1):
                    p = -size / 2 + size * i / (cuts + 1)
                    co = [0, 0, 0]; no = [0, 0, 0]; co[axis] = p; no[axis] = 1
                    bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=co, plane_no=no)
        return self._take(bm, at, rot)

    def rod(self, r, length, at=(0, 0, 0), rot=(0, 0, 0), seg=16, bevel=0.0, r2=None):
        """A cylinder along y."""
        bm = bmesh.new()
        bmesh.ops.create_cone(bm, cap_ends=True, segments=seg, radius1=r, radius2=r if r2 is None else r2, depth=length)
        if bevel:
            rims = [e for e in bm.edges if abs(e.verts[0].co.z - e.verts[1].co.z) < 1e-6]
            bmesh.ops.bevel(bm, geom=rims, offset=bevel, segments=2, profile=0.5, affect='EDGES')
        return self._take(bm, at, rot)

    def beam(self, a, b, t=0.06, bevel=0.0):
        """A square bar from point a to point b."""
        a, b = V(*a), V(*b)
        bm = bmesh.new()
        bmesh.ops.create_cube(bm, size=1)
        bmesh.ops.scale(bm, vec=(t, t, (b - a).length), verts=bm.verts)
        if bevel:
            bmesh.ops.bevel(bm, geom=bm.edges[:], offset=bevel, segments=1, profile=0.5, affect='EDGES')
        bm.transform(Matrix.Translation((a + b) / 2) @ (b - a).to_track_quat('Z', 'Y').to_matrix().to_4x4())
        return self._take(bm)

    def ball(self, r, at=(0, 0, 0), seg=16, squash=1.0):
        bm = bmesh.new()
        bmesh.ops.create_uvsphere(bm, u_segments=seg, v_segments=max(6, seg // 2), radius=r)
        bmesh.ops.scale(bm, vec=(1, 1, squash), verts=bm.verts)
        return self._take(bm, at)

    def lathe(self, profile, at=(0, 0, 0), seg=48, rot=(0, 0, 0)):
        """Turns a list of (radius, height) points around the y axis."""
        bm = bmesh.new()
        rings = []
        for r, y in profile:
            if r < 1e-6:
                rings.append([bm.verts.new((0, 0, y))])
            else:
                rings.append([bm.verts.new((r * math.cos(2 * math.pi * i / seg), r * math.sin(2 * math.pi * i / seg), y)) for i in range(seg)])
        for p, q in zip(rings, rings[1:]):
            for i in range(seg):
                j = (i + 1) % seg
                if len(p) == 1 and len(q) == 1:
                    continue
                if len(p) == 1:
                    bm.faces.new((p[0], q[i], q[j]))
                elif len(q) == 1:
                    bm.faces.new((p[i], p[j], q[0]))
                else:
                    bm.faces.new((p[i], p[j], q[j], q[i]))
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        return self._take(bm, at, rot)

    def prism(self, outline, depth, at=(0, 0, 0), rot=(0, 0, 0), bevel=0.0, holes=(), grid=0.0):
        """Extrudes an outline in the xy plane along z. Holes are cut as further outlines.
        `grid` cuts big faces every so far, so that baked shading stays where it belongs."""
        cu = bpy.data.curves.new('o', 'CURVE')
        cu.dimensions = '2D'
        cu.fill_mode = 'BOTH'
        cu.extrude = max(depth / 2 - bevel, 0.0005)
        cu.bevel_depth = bevel
        cu.bevel_resolution = 1
        cu.offset = -bevel
        for ring in (outline, *holes):
            s = cu.splines.new('POLY')
            s.points.add(len(ring) - 1)
            for p, (x, y) in zip(s.points, ring):
                p.co = (x, y, 0, 1)
            s.use_cyclic_u = True
        ob = bpy.data.objects.new('o', cu)
        bpy.context.scene.collection.objects.link(ob)
        me = ob.to_mesh()
        bm = bmesh.new()
        bm.from_mesh(me)
        ob.to_mesh_clear()
        bpy.data.objects.remove(ob)
        bpy.data.curves.remove(cu)
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
        bm.transform(Matrix.Rotation(math.radians(90), 4, 'X'))
        if grid:
            for axis in (0, 2):
                lo = min(v.co[axis] for v in bm.verts); hi = max(v.co[axis] for v in bm.verts)
                p = lo + grid
                while p < hi - 1e-3:
                    co = [0, 0, 0]; no = [0, 0, 0]; co[axis] = p; no[axis] = 1
                    bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=co, plane_no=no)
                    p += grid
        return self._take(bm, at, rot)

    def sheet(self, w, h, at=(0, 0, 0), rot=(0, 0, 0), pitch=0.2, deep=0.055, thick=0.02, rows=3):
        """A corrugated steel sheet in the xy plane that faces z, standing on `at`."""
        n = max(2, round(w / pitch))
        p = w / n
        prof = []
        for i in range(n):
            x = -w / 2 + i * p
            prof += [(x + p * 0.05, 0), (x + p * 0.36, 0), (x + p * 0.55, -deep), (x + p * 0.86, -deep)]
        prof = [(-w / 2, 0)] + prof + [(w / 2, 0)]
        bm = bmesh.new()
        grid = []
        for side in (0, -thick):
            grid.append([[bm.verts.new(V(x, h * r / rows, z + side)) for x, z in prof] for r in range(rows + 1)])
        f, b = grid
        m = len(prof)
        for r in range(rows):
            for i in range(m - 1):
                bm.faces.new((f[r][i], f[r][i + 1], f[r + 1][i + 1], f[r + 1][i]))
                bm.faces.new((b[r][i + 1], b[r][i], b[r + 1][i], b[r + 1][i + 1]))
        for i in range(m - 1):
            bm.faces.new((f[rows][i], f[rows][i + 1], b[rows][i + 1], b[rows][i]))
        return self._take(bm, at, rot)


def ring(r, n=24, start=0.0, turn=2 * math.pi, cx=0.0, cy=0.0):
    return [(cx + r * math.cos(start + turn * i / n), cy + r * math.sin(start + turn * i / n)) for i in range(n)]


def cog(r, teeth, depth=0.2, wide=0.5):
    """Outline of a gear wheel."""
    pts = []
    for i in range(teeth):
        a = 2 * math.pi * i / teeth
        s = 2 * math.pi / teeth
        for f, q in ((-0.5 * wide - 0.1, 1 - depth), (-0.5 * wide + 0.06, 1), (0.5 * wide - 0.06, 1), (0.5 * wide + 0.1, 1 - depth)):
            pts.append((r * q * math.cos(a + f * s), r * q * math.sin(a + f * s)))
    return pts


def finish(smooth=32):
    """Turns the collected pieces into objects, one for each part."""
    out = {}
    for name, p in parts.items():
        me = bpy.data.meshes.new(name)
        bmesh.ops.remove_doubles(p.bm, verts=p.bm.verts, dist=1e-5)
        bmesh.ops.triangulate(p.bm, faces=p.bm.faces)
        p.bm.to_mesh(me)
        p.bm.free()
        me.polygons.foreach_set('use_smooth', [True] * len(me.polygons))
        me.set_sharp_from_angle(angle=math.radians(smooth))
        ob = bpy.data.objects.new(name, me)
        bpy.context.scene.collection.objects.link(ob)
        out[name] = ob
    return out


def bake_shade(objects, distance=0.9, samples=96, floor=0.42, ground=True):
    """Bakes contact shadows (ambient occlusion) of each model into the vertex colours of its parts."""
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    sc.cycles.device = 'CPU'
    sc.cycles.samples = samples
    if not sc.world:
        sc.world = bpy.data.worlds.new('w')
    sc.world.light_settings.distance = distance
    sc.render.bake.target = 'VERTEX_COLORS'
    mat = bpy.data.materials.new('bake')
    models = {}
    for name, ob in objects.items():
        ob.data.materials.append(mat)
        ob.data.color_attributes.new('shade', 'FLOAT_COLOR', 'POINT')
        models.setdefault(name.split('.')[0], []).append(ob)
    for model, obs in models.items():
        for o in objects.values():
            o.hide_render = o not in obs
        for o in obs:
            bpy.ops.object.select_all(action='DESELECT')
            o.select_set(True)
            bpy.context.view_layer.objects.active = o
            bpy.ops.object.bake(type='AO')
            data = o.data.color_attributes['shade'].data
            for c in data:
                v = floor + (1 - floor) * min(1, c.color[0] * 1.08)
                c.color = (v, v, v, 1)


def export(path, objects):
    for o in objects.values():
        o.hide_render = False
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', use_selection=True, export_yup=True, export_apply=True,
                              export_materials='NONE', export_vertex_color='ACTIVE', export_all_vertex_colors=False,
                              export_texcoords=False, export_animations=False)
