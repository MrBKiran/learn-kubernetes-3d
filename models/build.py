"""Builds the 3D models of the Kubernetes site and writes them to one .glb file.

    python3 -m venv v && v/bin/pip install bpy
    v/bin/python models/build.py out.glb
    npx gltfpack -i out.glb -o src/assets/models.glb -cc -kn -kv

Sizes match the defaults in src/engine/actors.ts. The site stretches a model to the
size a scene asks for and keeps its edges as they are.
"""
import math
import os
import sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from shapes import Part, bake_shade, cog, export, finish, fresh, ring  # noqa: E402


def crate(w=1.72, h=0.76, d=0.8):
    """A closed container for the yard. It is drawn once per lesson, so it stays light."""
    p = Part('crate.paint')
    t = 0.07
    for sx in (-1, 1):
        for sz in (-1, 1):
            p.box(t, h, t, (sx * (w - t) / 2, h / 2, sz * (d - t) / 2), 0.012, 1)
            for y in (0.045, h - 0.045):
                p.box(0.11, 0.09, 0.11, (sx * (w / 2 - 0.05), y, sz * (d / 2 - 0.05)), 0.014, 1)
        for y in (t / 2, h - t / 2):
            p.box(t, t, d - t, (sx * (w - t) / 2, y, 0), 0.0)
    for sz in (-1, 1):
        for y in (t / 2, h - t / 2):
            p.box(w - t, t, t, (0, y, sz * (d - t) / 2), 0.0)
        p.sheet(w - 2 * t, h - 2 * t, (0, t, sz * (d / 2 - 0.02)), (0, 0 if sz > 0 else 180, 0), pitch=0.135, deep=0.035, thick=0.004, rows=1)
    p.box(w - t, 0.02, d - t, (0, h - 0.03, 0), 0.0, cuts=3)
    p.sheet(d - 2 * t, h - 2 * t, (-w / 2 + 0.02, t, 0), (0, -90, 0), pitch=0.135, deep=0.035, thick=0.004, rows=1)
    p.box(0.02, h - 2 * t, d - 2 * t, (w / 2 - 0.045, h / 2, 0), 0.0, cuts=1)
    for z in (-0.24, -0.1, 0.1, 0.24):
        p.rod(0.014, h - 0.1, (w / 2 - 0.012, h / 2, z), seg=6)
        p.box(0.03, 0.03, 0.09, (w / 2 - 0.006, h * 0.4, z + 0.03), 0.0)


def terminal(w=2.7, h=1.7):
    steel, dark, pad, lid = Part('terminal.steel'), Part('terminal.dark'), Part('terminal.pad'), Part('lid.steel')
    steel.box(w, 0.1, 1.5, (0, 0.05, 0.35), 0.035, 3, cuts=4)
    cols, rows = 13, 5
    kw, kd = w * 0.86 / cols, 0.76 / rows
    for r in range(rows):
        if r == rows - 1:
            for x, k in ((-4.6, 1.6), (0, 6.4), (4.6, 1.6)):
                dark.box(kw * k - 0.03, 0.035, kd - 0.03, (x * kw, 0.112, 0.26 - 0.38 + kd * (r + 0.5)), 0.01, 1)
            continue
        for c in range(cols):
            dark.box(kw - 0.03, 0.035, kd - 0.03, ((c - (cols - 1) / 2) * kw, 0.112, 0.26 - 0.38 + kd * (r + 0.5)), 0.01, 1)
    pad.box(w * 0.3, 0.012, 0.36, (0, 0.104, 0.87), 0.005, 1)
    dark.rod(0.045, w * 0.8, (0, 0.11, -0.37), (0, 0, 90), 14)
    lid.box(w, h, 0.07, (0, h / 2, 0), 0.03, 3, cuts=2)


def server(w=1.1, h=1.7, d=1.2):
    paint, dark, light, steel = (Part('server.' + n) for n in ('paint', 'dark', 'light', 'steel'))
    paint.box(w, h, d, (0, h / 2, 0), 0.05, 3, cuts=3)
    dark.box(w * 0.84, h * 0.56, 0.03, (0, h * 0.66, d / 2), 0.012, 1, cuts=2)
    for i in range(5):
        y = h * 0.44 + i * h * 0.105
        steel.box(w * 0.76, h * 0.082, 0.04, (0, y, d / 2 + 0.014), 0.01, 1)
        for k in range(6):
            dark.box(w * 0.055, h * 0.045, 0.012, (-w * 0.3 + k * w * 0.075, y, d / 2 + 0.036), 0.0)
        light.ball(0.022, (w * 0.29, y, d / 2 + 0.036), 8)
        light.ball(0.022, (w * 0.22, y, d / 2 + 0.036), 8)
    for sx in (-1, 1):
        for i in range(6):
            dark.box(0.02, 0.03, d * 0.6, (sx * (w / 2 + 0.002), h * 0.5 + i * 0.1, 0), 0.006, 1)
        for sz in (-1, 1):
            dark.rod(0.07, 0.05, (sx * (w / 2 - 0.13), 0.0, sz * (d / 2 - 0.13)), seg=14)


def drum(R=0.85, H=1.25):
    paint, steel, dark = Part('drum.paint'), Part('drum.steel'), Part('drum.dark')
    b = 0.04
    prof = [(0, 0), (R - 0.05, 0), (R + 0.02, 0.015), (R + 0.03, 0.045), (R + 0.02, 0.075), (R, 0.09)]
    for y in (H * 0.27, H * 0.73):
        prof += [(R, y - 0.07), (R + b * 0.6, y - 0.035), (R + b, y), (R + b * 0.6, y + 0.035), (R, y + 0.07)]
    prof += [(R, H - 0.1), (R + 0.02, H - 0.08), (R + 0.03, H - 0.045), (R + 0.02, H - 0.005), (R - 0.02, H), (R - 0.06, H - 0.02), (R - 0.07, H - 0.05)]
    paint.lathe(prof, seg=56)
    steel.lathe([(R - 0.07, H - 0.055), (R * 0.72, H - 0.05), (R * 0.7, H - 0.035), (R * 0.36, H - 0.035), (R * 0.34, H - 0.05), (0, H - 0.05)], seg=56)
    dark.rod(0.12, 0.05, (R * 0.5, H - 0.03, 0.12), seg=24, bevel=0.012)
    dark.box(0.16, 0.025, 0.04, (R * 0.5, H + 0.0, 0.12), 0.006, 1)
    dark.rod(0.06, 0.04, (-R * 0.52, H - 0.03, -0.1), seg=18, bevel=0.01)


def port(w=0.95, h=1.0):
    paint, dark, steel = Part('port.paint'), Part('port.dark'), Part('port.steel')
    for sx in (-1, 1):
        paint.box(0.15, h, 0.3, (sx * (w / 2 - 0.075), h / 2, 0), 0.025, 2, cuts=1)
        steel.box(0.05, h - 0.12, 0.1, (sx * (w / 2 - 0.16), h / 2 - 0.02, 0), 0.01, 1)
    paint.box(w, 0.16, 0.34, (0, h - 0.07, 0), 0.03, 2, cuts=1)
    paint.box(1.15, 0.38, 0.16, (0, h + 0.2, 0), 0.04, 3, cuts=2)
    dark.box(w + 0.08, 0.07, 0.4, (0, 0.035, 0), 0.02, 2, cuts=1)
    for i in range(3):
        steel.box(w - 0.34, 0.05, 0.05, (0, h - 0.18 - i * 0.055, 0), 0.012, 1)


def bollard():
    Part('bollard.dark').lathe([(0, 0), (0.13, 0), (0.13, 0.03), (0.075, 0.045), (0.065, 0.15), (0.1, 0.18), (0.11, 0.21), (0.08, 0.235), (0, 0.24)], seg=20)


def crane(H=5.4, zf=5.0, zb=-5.5):
    paint, dark, white, light = (Part('crane.' + n) for n in ('paint', 'dark', 'white', 'light'))
    for z in (zf, zb):
        for sx in (-1, 1):
            paint.box(0.2, H, 0.24, (sx * 1.25, H / 2 + 0.1, z), 0.03, 2, cuts=3)
            dark.box(0.34, 0.24, 0.9, (sx * 1.25, 0.24, z), 0.05, 2)
            for dz in (-0.28, 0.28):
                dark.rod(0.13, 0.16, (sx * 1.25, 0.13, z + dz), (0, 0, 90), 18, 0.02)
        paint.box(2.7, 0.22, 0.22, (0, H, z), 0.03, 2, cuts=3)
        paint.box(2.3, 0.13, 0.13, (0, 1.25, z), 0.02, 1, cuts=2)
        for a, b in (((-1.2, 1.3, z), (0, H * 0.62, z)), ((1.2, 1.3, z), (0, H * 0.62, z)), ((0, H * 0.62, z), (-1.2, H - 0.1, z)), ((0, H * 0.62, z), (1.2, H - 0.1, z))):
            paint.beam(a, b, 0.08)
    L0, L1 = zf + 0.7, zb - 0.7
    for x in (-0.62, 0.62):
        paint.box(0.16, 0.12, L0 - L1, (x, H + 0.17, (L0 + L1) / 2), 0.02, 1, cuts=6)
        paint.box(0.12, 0.1, L0 - L1, (x, H + 0.68, (L0 + L1) / 2), 0.02, 1, cuts=6)
        n = 14
        for i in range(n):
            a = L1 + (L0 - L1) * i / n
            b = L1 + (L0 - L1) * (i + 1) / n
            paint.beam((x, H + 0.2, a), (x, H + 0.66, (a + b) / 2), 0.05)
            paint.beam((x, H + 0.66, (a + b) / 2), (x, H + 0.2, b), 0.05)
    n = 8
    for i in range(n + 1):
        z = L1 + (L0 - L1) * i / n
        paint.box(1.24, 0.07, 0.07, (0, H + 0.68, z), 0.01, 1)
    white.box(0.62, 0.62, 0.72, (1.65, H - 0.2, zf - 0.9), 0.05, 2, cuts=1)
    light.box(0.64, 0.28, 0.6, (1.65, H - 0.12, zf - 0.86), 0.02, 1)
    dark.box(0.72, 0.06, 0.82, (1.65, H + 0.14, zf - 0.9), 0.02, 1)


def trolley():
    dark, paint = Part('trolley.dark'), Part('trolley.paint')
    dark.box(1.5, 0.2, 0.95, (0, 0.38, 0), 0.03, 2, cuts=1)
    paint.box(0.7, 0.24, 0.6, (0, 0.56, 0), 0.03, 2)
    for sx in (-1, 1):
        for dz in (-0.3, 0.3):
            dark.rod(0.09, 0.1, (sx * 0.62, 0.33, dz), (0, 0, 90), 14)
    s = Part('spreader.paint')
    s.box(1.62, 0.09, 0.16, (0, 0.06, 0.24), 0.015, 1)
    s.box(1.62, 0.09, 0.16, (0, 0.06, -0.24), 0.015, 1)
    for x in (-0.76, 0, 0.76):
        s.box(0.12, 0.09, 0.72, (x, 0.06, 0), 0.015, 1)


def ship(L=15.0, B=3.6):
    """A container ship at the quay, bow to the right."""
    hull, low, white, light, dark = (Part('ship.' + n) for n in ('paint', 'deep', 'white', 'light', 'dark'))
    import bmesh as bmm
    from shapes import V

    def section(x):
        """Half width at the deck and at the water line."""
        f = (x + L / 2) / L
        deck = B / 2 * (1 - max(0, (f - 0.72) / 0.28) ** 2.2) * (1 - 0.18 * max(0, (0.1 - f) / 0.1))
        water = B / 2 * 0.94 * (1 - max(0, (f - 0.6) / 0.4) ** 1.7) * (1 - 0.5 * max(0, (0.14 - f) / 0.14))
        return max(deck, 0.03), max(water, 0.02)

    def skin(part, y0, y1, k0, k1, rise):
        bm = bmm.new()
        n = 40
        cols = []
        for i in range(n + 1):
            x = -L / 2 + L * i / n
            d, w = section(x)
            f = i / n
            up = rise * max(0, (f - 0.7) / 0.3) ** 1.6
            row = []
            for k in range(5):
                q = k / 4
                m = k0 + (k1 - k0) * q
                half = w + (d - w) * m
                row.append((half, y0 + (y1 + up - y0) * q))
            lean = 0.9 * max(0, (f - 0.9) / 0.1)
            cols.append([[bm.verts.new(V(x + lean * (y / 1.6) * 0.6, y, s * h)) for h, y in row] for s in (1, -1)])
        for a, b in zip(cols, cols[1:]):
            for k in range(4):
                bm.faces.new((a[0][k], b[0][k], b[0][k + 1], a[0][k + 1]))
                bm.faces.new((b[1][k], a[1][k], a[1][k + 1], b[1][k + 1]))
            bm.faces.new((a[0][4], b[0][4], b[1][4], a[1][4]))
        for e, flip in ((cols[0], False), (cols[-1], True)):
            for k in range(4):
                q = (e[0][k], e[0][k + 1], e[1][k + 1], e[1][k])
                bm.faces.new(q[::-1] if flip else q)
        bmm.ops.recalc_face_normals(bm, faces=bm.faces)
        part._take(bm)

    skin(low, -0.7, 0.12, 0.0, 0.25, 0)
    skin(hull, 0.12, 1.5, 0.25, 1.0, 0.75)
    x0 = -L / 2 + 1.5
    white.box(1.5, 0.7, 3.0, (x0, 1.8, 0), 0.05, 2, cuts=2)
    for i in range(3):
        white.box(1.3, 0.42, 2.5, (x0, 2.36 + i * 0.46, 0), 0.04, 2, cuts=2)
        light.box(1.32, 0.16, 2.2, (x0 + 0.01, 2.4 + i * 0.46, 0), 0.01, 1)
    white.box(1.1, 0.4, 3.5, (x0 + 0.1, 3.76, 0), 0.05, 2, cuts=2)
    light.box(1.13, 0.2, 3.3, (x0 + 0.12, 3.8, 0), 0.01, 1)
    dark.box(1.2, 0.07, 3.6, (x0 + 0.1, 4.0, 0), 0.02, 1)
    dark.rod(0.3, 1.0, (x0 - 0.65, 3.6, 0), seg=24, bevel=0.03)
    white.rod(0.04, 1.0, (x0 + 0.3, 4.5, 0), seg=8)
    white.box(0.06, 0.05, 0.9, (x0 + 0.3, 4.7, 0), 0.01, 1)
    white.rod(0.05, 1.2, (L / 2 - 1.0, 2.6, 0), seg=8)
    for i in range(8):
        dark.box(0.07, 0.24, B * 0.86, (x0 + 1.15 + i * 1.62, 1.6, 0), 0.01, 1)


def lock():
    p, s, d = Part('lock.paint'), Part('lock.steel'), Part('lock.dark')
    p.box(0.9, 0.72, 0.36, (0, 0.36, 0), 0.08, 4, cuts=1)
    pts = [(-0.27, 0.68)] + [(-0.27 * math.cos(a), 0.84 + 0.27 * math.sin(a)) for a in [math.pi * i / 14 for i in range(15)]] + [(0.27, 0.68)]
    for (x1, y1), (x2, y2) in zip(pts, pts[1:]):
        s.beam((x1, y1, 0), (x2, y2, 0), 0.11, 0.03)
    d.rod(0.085, 0.03, (0, 0.42, 0.185), (90, 0, 0), 20)
    d.prism([(-0.035, 0), (0.035, 0), (0.05, -0.22), (-0.05, -0.22)], 0.03, (0, 0.4, 0.185))


def folder(w=1.7, h=1.15):
    back, front, white = Part('folder.deep'), Part('folder.paint'), Part('folder.white')
    back.box(w, h, 0.07, (0, h / 2 + 0.08, -0.12), 0.03, 3, cuts=2)
    back.box(w * 0.4, 0.24, 0.07, (-w * 0.28, h + 0.1, -0.12), 0.03, 3)
    for i in range(3):
        white.box(w * 0.86, h * 0.86, 0.014, (0.01 * i, h / 2 + 0.1 + 0.02 * i, -0.07 + 0.045 * i), 0.004, 1, cuts=1)
    front.box(w, h * 0.84, 0.07, (0, h * 0.42, 0.12), 0.03, 3, (8, 0, 0), cuts=2)


def robot():
    paint, white, dark, light, steel = (Part('robot.' + n) for n in ('paint', 'white', 'dark', 'light', 'steel'))
    paint.box(1.0, 0.6, 0.66, (0, 0.33, 0), 0.12, 4, cuts=1)
    white.box(0.92, 0.6, 0.66, (0, 0.99, 0), 0.17, 5, cuts=1)
    dark.box(0.74, 0.34, 0.06, (0, 0.99, 0.315), 0.03, 3)
    for sx in (-1, 1):
        light.ball(0.062, (sx * 0.17, 1.0, 0.345), 16)
        dark.rod(0.1, 0.08, (sx * 0.49, 0.99, 0), (0, 0, 90), 20, 0.02)
        paint.box(0.15, 0.44, 0.24, (sx * 0.58, 0.36, 0.02), 0.06, 3)
        dark.box(0.26, 0.08, 0.5, (sx * 0.26, 0.03, 0.03), 0.03, 2)
    dark.rod(0.12, 0.09, (0, 0.66, 0), seg=20)
    steel.rod(0.02, 0.2, (0, 1.36, 0), seg=8)
    light.ball(0.06, (0, 1.48, 0), 12)


# ---------------------------------------------------------------- the harbour of this site

def barge(W=5.4, H=0.32, D=3.4):
    """A node: a flat boat with a raised side, and Pods standing inside it. Bow to the right."""
    paint, dark, trim, steel = (Part('barge.' + n) for n in ('paint', 'dark', 'trim', 'steel'))

    def plan(inset):
        """The outline seen from above: rounded stern, blunt pointed bow."""
        x0, x1, z = -W / 2 + inset, W / 2 - inset, D / 2 - inset
        r = 0.3
        pts = [(x0 + r - r * math.cos(a), -z + r - r * math.sin(a)) for a in [math.pi / 2 * (1 - i / 6) for i in range(7)]]
        pts += [(x1 - 0.85, -z), (x1 - 0.28, -z + 0.22), (x1 - 0.02, -0.55), (x1, 0), (x1 - 0.02, 0.55), (x1 - 0.28, z - 0.22), (x1 - 0.85, z)]
        pts += [(x0 + r - r * math.cos(a), z - r + r * math.sin(a)) for a in [math.pi / 2 * (i / 6) for i in range(6, -1, -1)]]
        return pts

    flat = (90, 0, 0)
    dark.prism(plan(0.0), H * 0.86, (0, H * 0.43, 0), flat, bevel=0.025, holes=(plan(0.13),))
    trim.prism(plan(0.0), H * 0.14, (0, H * 0.93, 0), flat, bevel=0.012, holes=(plan(0.13),))
    paint.prism(plan(0.12), 0.045, (0, 0.0225, 0), flat, grid=0.3)
    z = -(D / 2 - 0.07)
    for i in range(8):
        steel.rod(0.016, 0.18, (-W / 2 + 0.35 + i * (W - 1.4) / 7, H + 0.09, z), seg=8)
    steel.box(W - 1.36, 0.026, 0.026, (-0.33, H + 0.18, z), 0.006, 1, cuts=6)
    for x in (-W / 2 + 0.3, W / 2 - 0.86):
        for sz in (-1, 1):
            dark.rod(0.05, 0.09, (x, H + 0.045, sz * (D / 2 - 0.07)), seg=12, bevel=0.01)


def pod(w=1.35, h=1.05, d=1.05):
    """A Pod: a base with a name plate and a glass cover, with a post for its lamp."""
    paint, dark, glass = Part('pod.paint'), Part('pod.dark'), Part('pod.glass')
    dark.box(w, h * 0.36, d, (0, h * 0.18, 0), 0.075, 3, cuts=2)
    paint.box(w * 0.99, h * 0.065, d * 0.98, (0, h * 0.39, 0), 0.022, 2, cuts=3)
    glass.box(w * 0.93, h * 0.54, d * 0.89, (0, h * 0.68, 0), 0.24, 5)
    for sx in (-1, 1):
        for sz in (-1, 1):
            paint.rod(0.028, h * 0.4, (sx * (w / 2 - 0.09), h * 0.6, sz * (d / 2 - 0.1)), seg=10)
            dark.box(0.14, 0.07, 0.14, (sx * (w / 2 - 0.09), h * 0.42, sz * (d / 2 - 0.1)), 0.02, 1)
    dark.rod(0.035, h * 0.24, (w / 2 - 0.14, h * 0.86, d / 2 - 0.14), seg=10)
    dark.rod(0.075, 0.035, (w / 2 - 0.14, h * 0.96, d / 2 - 0.14), seg=16, bevel=0.01)


def cargo(w=0.42, h=0.38, d=0.42):
    """One container of a Pod, as a small crate. There can be many, so it stays light."""
    paint, dark = Part('cargo.paint'), Part('cargo.dark')
    paint.box(w * 0.94, h * 0.9, d * 0.94, (0, h * 0.47, 0), 0.025, 1)
    for i in range(3):
        x = (i - 1) * w * 0.25
        for sz in (-1, 1):
            paint.box(w * 0.1, h * 0.74, 0.016, (x, h * 0.47, sz * d * 0.475), 0.0)
            paint.box(0.016, h * 0.74, d * 0.1, (sz * w * 0.475, h * 0.47, x), 0.0)
    for sx in (-1, 1):
        for sz in (-1, 1):
            dark.box(w * 0.13, h * 0.96, d * 0.13, (sx * (w / 2 - w * 0.065), h * 0.48, sz * (d / 2 - d * 0.065)), 0.01, 1)
    dark.box(w * 0.7, 0.035, d * 0.7, (0, h * 0.945, 0), 0.01, 1)


def beacon(h=2.1):
    """A Service: a small lighthouse, one fixed light that callers steer by."""
    paint, white, dark, light = (Part('beacon.' + n) for n in ('paint', 'white', 'dark', 'light'))
    dark.lathe([(0, 0), (0.55, 0), (0.55, 0.08), (0.47, 0.12), (0.47, 0.2), (0.4, 0.22), (0, 0.22)], seg=32)
    top = h - 0.63
    seg = (top - 0.22) / 4
    for i in range(4):
        r0, r1 = 0.37 - i * 0.038, 0.37 - (i + 1) * 0.038
        y = 0.22 + seg * i
        (white if i % 2 else paint).lathe([(0, y), (r0, y), (r1, y + seg), (0, y + seg)], seg=32)
    dark.box(0.13, 0.24, 0.04, (0, 0.62, 0.345), 0.02, 2)
    dark.rod(0.34, 0.07, (0, h - 0.6, 0), seg=32, bevel=0.015)
    for i in range(10):
        a = 2 * math.pi * i / 10
        dark.rod(0.012, 0.13, (0.3 * math.cos(a), h - 0.5, 0.3 * math.sin(a)), seg=6)
    dark.lathe([(0.288, h - 0.44), (0.312, h - 0.44), (0.312, h - 0.42), (0.288, h - 0.42), (0.288, h - 0.44)], seg=32)
    light.rod(0.15, 0.3, (0, h - 0.41, 0), seg=24, bevel=0.03)
    for i in range(6):
        a = 2 * math.pi * i / 6 + 0.2
        dark.rod(0.014, 0.32, (0.17 * math.cos(a), h - 0.4, 0.17 * math.sin(a)), seg=6)
    dark.lathe([(0, h - 0.25), (0.28, h - 0.25), (0.26, h - 0.22), (0.05, h - 0.04), (0, h - 0.04)], seg=32)
    paint.ball(0.045, (0, h - 0.015, 0), 12)


def tower():
    """The control plane: the harbour master's tower."""
    paint, white, dark, glass = (Part('tower.' + n) for n in ('paint', 'white', 'dark', 'glass'))
    dark.box(1.9, 0.5, 1.5, (0, 0.25, 0), 0.09, 3, cuts=3)
    white.lathe([(0, 0.5), (0.61, 0.5), (0.46, 2.4), (0, 2.4)], seg=8, rot=(0, 22.5, 0))
    paint.lathe([(0.63, 0.5), (0.61, 0.68), (0.57, 0.68), (0.59, 0.5)], seg=8, rot=(0, 22.5, 0))
    for y in (1.0, 2.08):
        dark.box(0.14, 0.2, 0.05, (0, y, 0.6 - (y - 0.5) * 0.073 - 0.035), 0.02, 2)
    dark.rod(0.08, 0.22, (0, 1.55, 0.54), (90, 0, 0), 14)
    dark.box(1.55, 0.12, 1.35, (0, 2.46, 0), 0.035, 2, cuts=3)
    for sx in (-1, 1):
        for sz in (-1, 0, 1):
            dark.rod(0.016, 0.2, (sx * 0.73, 2.62, sz * 0.62), seg=6)
        dark.box(0.028, 0.028, 1.28, (sx * 0.73, 2.72, 0), 0.006, 1)
    dark.box(1.5, 0.028, 0.028, (0, 2.72, -0.62), 0.006, 1)
    glass.box(1.24, 0.58, 1.04, (0, 2.82, 0), 0.06, 2)
    for sx in (-1, 0, 1):
        for sz in (-1, 1):
            white.box(0.07, 0.62, 0.07, (sx * 0.62, 2.82, sz * 0.52), 0.015, 1)
    white.box(0.5, 0.18, 0.36, (-0.22, 2.62, -0.05), 0.04, 2)
    paint.box(1.56, 0.17, 1.36, (0, 3.18, 0), 0.07, 3, cuts=3)
    dark.rod(0.015, 0.2, (0.45, 3.34, -0.3), seg=6)
    paint.ball(0.045, (0.45, 3.46, -0.3), 10)


def helm(R=0.36):
    """An eight-spoked ship's wheel. The word Kubernetes is Greek for the one who steers."""
    p = Part('helm.light')
    circle = [(R + 0.045 * math.cos(2 * math.pi * i / 10), 0.045 * math.sin(2 * math.pi * i / 10)) for i in range(10)]
    p.lathe(circle + [circle[0]], seg=36, rot=(90, 0, 0))
    for i in range(8):
        a = 2 * math.pi * i / 8
        p.beam((0, 0, 0), (math.cos(a) * (R + 0.13), math.sin(a) * (R + 0.13), 0), 0.046, 0.008)
        p.ball(0.046, (math.cos(a) * (R + 0.14), math.sin(a) * (R + 0.14), 0), 10)
    p.rod(0.095, 0.13, (0, 0, 0), (90, 0, 0), 20, 0.02)


if __name__ == '__main__':
    out = sys.argv[sys.argv.index('--') + 1] if '--' in sys.argv else sys.argv[1]
    fresh()
    for make in (crate, terminal, server, drum, port, bollard, crane, trolley, ship, lock, folder, robot, barge, pod, cargo, beacon, tower, helm):
        make()
    obs = finish()
    bake_shade(obs, samples=int(os.environ.get('SAMPLES', 128)))
    export(out, obs)
    tris = {n: len(o.data.polygons) for n, o in obs.items()}
    print('models', len({n.split('.')[0] for n in tris}), 'triangles', sum(tris.values()))
    for n in sorted(tris, key=tris.get, reverse=True)[:14]:
        print(f'  {n:18} {tris[n]}')
