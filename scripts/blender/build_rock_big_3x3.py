"""Build large (3 x 3 m footprint) stylized rock formations procedurally in Blender.

Run through the queue wrapper, from Git Bash in D:\\JetBrains:
    bash wip/run_blender.sh --python scripts/blender/build_rock_big_3x3.py -- [<name> ...] [key=value ...]

    <name>      rock_big_3x3_01 (tor, 2.8 m) and/or rock_big_3x3_02 (three boulders, 2.0 m); default both.
                Other names need layout=... (e.g. rock_big_3x3_03 layout=tor seed=7).
    key=value   seed=<int>        override the preset seed (each seed is a different, reproducible rock)
                layout=tor|boulders
                height=<m>        total height incl. the sunk base
                width=<m>         widest plan extent the formation is fitted to (default 3.0 = the
                                  collision circle; the game scales the widest side to it). The layouts are
                                  built near that size, so the fit factor k stays ~1 and bevels keep their size
                out=<dir>         output folder (default assets/models/terrain/rock_big)
                previews=0|1      render previews from the re-imported glb (default 1)
                diag=0|1          also render a top-down plan with the 3 m collision circle into wip/rock_big_3x3

Writes into <out>: <name>.glb (one mesh, one material, embedded 36x4 grey palette), <name>.blend,
rock_big_3x3_palette.png (identical colour values to terrain/rock/rock_palette.png) and previews in
<out>/previews: <name>_three_quarter.png, <name>_game.png (55 deg down), <name>_scale.png (next to
rock_01.glb and a 1.7 m capsule).

Look: same finish as the approved rocks (bevelled blocky chunks, flat shading, light tops, dark undersides),
but built at real size: the chunks are irregular 5-7 sided prisms metres across, while the bevels stay a
few cm to ~10 cm, so the formation reads big instead of a scaled-up rock_01.
Conventions: 1 unit = 1 m, Z up, origin at the bottom centre (= centre of the collision circle), base sunk
2.5 cm below z = 0.
"""
import math
import os
import random
import sys

import bmesh
import bpy
from mathutils import Euler, Matrix, Vector

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
try:
    REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
except NameError:
    REPO = os.getcwd()
SINK = 0.025
PRESETS = {
    "rock_big_3x3_01": dict(layout="tor", seed=1, height=2.8, width=3.0),
    "rock_big_3x3_02": dict(layout="boulders", seed=2, height=2.0, width=3.0),
}
names = [a for a in argv if "=" not in a] or list(PRESETS)
kv = dict(a.split("=", 1) for a in argv if "=" in a)
OUT_DIR = os.path.abspath(kv.get("out", os.path.join(REPO, "assets", "models", "terrain", "rock_big")))
PREVIEW_DIR = os.path.join(OUT_DIR, "previews")
DIAG_DIR = os.path.join(REPO, "wip", "rock_big_3x3")
ROCK01 = os.path.join(REPO, "assets", "models", "terrain", "rock", "rock_01.glb")
PALETTE = "rock_big_3x3_palette"


def deg(a):
    return math.radians(a)


# ---------------------------------------------------------------------------------------------
# Palette: the approved 9-step grey ramp (same values as rock_palette.png)
# ---------------------------------------------------------------------------------------------
def hexc(h):
    return [int(h[i:i + 2], 16) / 255.0 for i in (1, 3, 5)]


RAMP = [hexc(h) for h in ("#5f6268", "#6c6f75", "#7a7d83", "#878a90", "#94979d",
                          "#a0a3a9", "#adb0b5", "#babdc2", "#c8cace")]
SW = 4
PW, PH = SW * len(RAMP), SW


def make_palette():
    img = bpy.data.images.new(PALETTE, PW, PH, alpha=False)
    px = []
    for _y in range(PH):
        for x in range(PW):
            c = RAMP[x // SW]
            px += [c[0], c[1], c[2], 1.0]
    img.pixels.foreach_set(px)
    img.filepath_raw = os.path.join(OUT_DIR, f"{PALETTE}.png")
    img.file_format = "PNG"
    img.save()
    img.pack()
    return img


def shade_uv(i):
    i = max(0, min(len(RAMP) - 1, i))
    return ((i * SW + SW / 2) / PW, 0.5)


# ---------------------------------------------------------------------------------------------
# Chunk: an irregular n-sided prism (optionally with a bulging middle ring), tapered, leaning,
# slanted top, one knocked-down top corner, chamfered with an ABSOLUTE bevel width.
# ---------------------------------------------------------------------------------------------
class Builder:
    def __init__(self, seed):
        self.rng = random.Random(seed)
        self.feet = []   # (x, y, R): plan circles of the ground blocks, used to put stones in the seams

    def r(self, a, b):
        return self.rng.uniform(a, b)

    def chunk(self, rx, ry, h, xy, zb=None, yaw=0.0, tilt=(0.0, 0.0), sides=6, taper=0.9, lean=0.05,
              slant=0.05, jitter=0.07, bevel=0.08, segments=2, drop=0.0, mid=None, min_angle=0.40,
              record=True):
        """rx, ry: plan radii (m); h: visible height above the support; xy: plan centre.
        zb: top of the chunk it rests on (None = stands on the ground). Returns a world-space bmesh."""
        r = self.r
        if zb is None:
            # bury the bottom (and anything a tilt lifts) below the ground; the merge cuts it off at -SINK
            extra = 0.12 + max(rx, ry) * math.sin(max(abs(tilt[0]), abs(tilt[1])))
        else:
            extra = 0.10   # sunk into the block below
        z0 = (0.0 if zb is None else zb) - extra
        H = h + extra
        bm = bmesh.new()
        step = 2 * math.pi / sides
        a0 = r(0, step)
        angs = [a0 + i * step + r(-0.2, 0.2) * step for i in range(sides)]
        rads = [r(1 - jitter, 1 + jitter) for _ in range(sides)]
        lx, ly = r(-lean, lean), r(-lean, lean)
        sx, sy = r(-slant, slant), r(-slant, slant)

        def ring(z, k, ox=0.0, oy=0.0, slanted=False):
            vs = []
            for a, rr in zip(angs, rads):
                x = math.cos(a) * rx * rr * k + ox
                y = math.sin(a) * ry * rr * k + oy
                vs.append(bm.verts.new((x, y, z + ((sx * x + sy * y) if slanted else 0.0))))
            return vs

        rings = [ring(0.0, 1.0)]
        if mid:
            f, mk = mid
            rings.append(ring(H * f, mk, lx * f, ly * f))
        rings.append(ring(H, taper, lx, ly, slanted=True))
        top = rings[-1]
        bm.faces.new(list(reversed(rings[0])))
        for lo, hi in zip(rings, rings[1:]):
            for i in range(sides):
                j = (i + 1) % sides
                bm.faces.new((lo[i], lo[j], hi[j], hi[i]))
        bm.faces.new(top)
        if drop > 0:
            # a knocked-down top corner: slanted facet like a broken-off block
            v = top[self.rng.randrange(sides)]
            v.co.z -= drop * h
            v.co.x = lx + (v.co.x - lx) * 0.88
            v.co.y = ly + (v.co.y - ly) * 0.88
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.normal_update()
        # bevel only real corners: the gentle crease at a bulge ring needs no chamfer (saves triangles)
        edges = [e for e in bm.edges if e.is_manifold and e.calc_face_angle(0.0) > min_angle]
        bmesh.ops.bevel(bm, geom=edges, offset=bevel, offset_type="OFFSET", segments=segments, profile=0.5,
                        affect="EDGES", clamp_overlap=True)
        bm.normal_update()
        bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.normal.z < -0.95], context="FACES")
        rot = Euler((tilt[0], tilt[1], yaw), "XYZ").to_matrix().to_4x4()
        bmesh.ops.transform(bm, matrix=Matrix.Translation(Vector((xy[0], xy[1], z0))) @ rot, verts=bm.verts)
        if zb is None and record:
            low = [v.co for v in bm.verts if v.co.z < 0.5]
            self.feet.append((xy[0], xy[1], max(math.hypot(p.x - xy[0], p.y - xy[1]) for p in low)))
        return bm

    def foot_centre(self):
        xs = [x - rr for x, y, rr in self.feet] + [x + rr for x, y, rr in self.feet]
        ys = [y - rr for x, y, rr in self.feet] + [y + rr for x, y, rr in self.feet]
        return (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2

    def foot_profile(self, ang):
        """Distance from the centre at which a ray at `ang` (rad) leaves the last ground block."""
        dx, dy = math.cos(ang), math.sin(ang)
        ox, oy = self.foot_centre()
        t = 0.0
        for cx, cy, rr in self.feet:
            cx, cy = cx - ox, cy - oy
            pr = cx * dx + cy * dy
            disc = rr * rr - (cx * cx + cy * cy - pr * pr)
            if disc > 0:
                t = max(t, pr + math.sqrt(disc))
        return t

    def fill_seams(self, stones, rim=1.44):
        """Put loose stones into the deepest notches of the plan outline (works from every side and
        rounds off the footprint). stones: list of (radius, height); the biggest go in the deepest notch,
        each gets one pebble beside it."""
        prof = [(self.foot_profile(math.radians(a)), a) for a in range(0, 360, 5)]
        n = len(prof)
        notches = sorted((prof[i] for i in range(n)
                          if prof[i][0] <= prof[i - 1][0] and prof[i][0] <= prof[(i + 1) % n][0]))
        used, out = [], []
        for (d, a) in notches:
            if len(out) >= 2 * len(stones) or d > rim - 0.04:
                continue
            if any(abs((a - u + 180) % 360 - 180) < 34 for u in used):
                continue
            used.append(a)
            rad, h = stones[len(out) // 2]
            a += self.r(-4, 4)
            dist = min(d + rad * 0.35, rim - rad)
            out.append(self.stone(rad, h, a, dist))
            # a pebble beside it, outside the stone
            pr = self.r(0.09, 0.13)
            pa = a + self.rng.choice((-1, 1)) * math.degrees((rad + pr * 1.4) / max(dist, 0.5))
            pd = min(self.foot_profile(math.radians(pa)) + pr * 0.6, rim - pr)
            out.append(self.stone(pr, pr * self.r(0.8, 1.0), pa, pd, sides=4, bevel=0.035))
        return out

    def stone(self, rad, h, ang, dist, yaw=None, tilt=8.0, sides=5, bevel=0.045):
        """Small loose stone at the foot, placed by polar angle (deg) and distance from the foot centre."""
        r = self.r
        a = deg(ang)
        ox, oy = self.foot_centre()
        return self.chunk(rad * r(1.0, 1.15), rad * r(0.8, 0.95), h,
                          (ox + math.cos(a) * dist, oy + math.sin(a) * dist),
                          yaw=deg(r(0, 360)) if yaw is None else yaw,
                          tilt=(deg(r(-tilt, tilt)), deg(r(-tilt, tilt))), sides=sides, taper=0.8, lean=0.03,
                          slant=0.08, jitter=0.1, bevel=bevel, segments=1, record=False)


# ---------------------------------------------------------------------------------------------
# Layouts (local frame: -y is the front the previews look at, `s` mirrors left/right).
# Visible heights are real metres; the result is fitted to the target width / height afterwards (k ~ 1).
# ---------------------------------------------------------------------------------------------
def layout_tor(b, s):
    """Stepped tor: a tall main column (4 shrinking, alternately shifted and turned blocks + knob) fused
    with a lower secondary column, a low front tier and back fillers that round off the plan; loose stones
    go into the notches of the outline."""
    r, c = b.r, b.chunk
    ch = []
    # ---- main column: each block clearly smaller than the one below and shifted -> wide terraces ----
    ax, ay = -s * 0.30, 0.20
    h = r(0.70, 0.74)
    ch.append(c(r(1.00, 1.04), r(0.86, 0.90), h, (ax, ay), yaw=deg(r(-10, 10)), sides=6, taper=0.95,
                bevel=0.10, mid=(0.5, 1.03), drop=0.05))
    z, x, y = h, ax + s * r(0.14, 0.18), ay - r(0.04, 0.08)
    h = r(0.60, 0.64)
    ch.append(c(r(0.78, 0.82), r(0.66, 0.70), h, (x, y), zb=z, yaw=deg(r(16, 24) * s),
                tilt=(deg(r(-2, 2)), deg(r(-2, 2))), sides=5, taper=0.92, bevel=0.09, drop=0.1))
    z, x, y = z + h, x - s * r(0.16, 0.20), y + r(0.06, 0.10)
    h = r(0.56, 0.60)
    ch.append(c(r(0.62, 0.66), r(0.52, 0.56), h, (x, y), zb=z, yaw=deg(r(-20, -10) * s),
                tilt=(deg(r(-3, 3)), deg(s * r(1, 3))), sides=4, taper=0.92, bevel=0.09, drop=0.12))
    z, x, y = z + h, x + s * r(0.08, 0.12), y - r(0.02, 0.06)
    h = r(0.50, 0.54)
    ch.append(c(r(0.50, 0.53), r(0.43, 0.46), h, (x, y), zb=z, yaw=deg(r(25, 35) * s),
                tilt=(deg(r(-3, 3)), deg(-s * r(2, 4))), sides=5, taper=0.9, bevel=0.08, slant=0.07))
    z += h
    # knob near the rim of the blunt top
    ch.append(c(r(0.24, 0.26), r(0.20, 0.22), r(0.24, 0.28), (x - s * r(0.10, 0.14), y + r(0.02, 0.06)), zb=z,
                yaw=deg(r(0, 60)), tilt=(deg(r(-5, 5)), deg(-s * r(4, 7))), sides=5, taper=0.82, bevel=0.06,
                segments=1))

    # ---- secondary column, front-side, fused with the main one ----
    bx, by = s * r(0.70, 0.74), -r(0.30, 0.34)
    h = r(0.60, 0.64)
    ch.append(c(r(0.70, 0.74), r(0.60, 0.64), h, (bx, by), yaw=deg(r(20, 30) * s),
                tilt=(deg(r(1, 3)), deg(s * r(2, 4))), sides=5, taper=0.92, bevel=0.09, drop=0.1))
    z, x, y = h, bx + s * r(0.02, 0.06), by - r(0.06, 0.10)
    h = r(0.48, 0.52)
    ch.append(c(r(0.52, 0.56), r(0.44, 0.48), h, (x, y), zb=z, yaw=deg(r(-15, -5) * s),
                tilt=(deg(r(-3, 3)), deg(-s * r(2, 4))), sides=4, taper=0.9, bevel=0.08, drop=0.12))
    z, x, y = z + h, x - s * r(0.08, 0.12), y + r(0.04, 0.08)
    ch.append(c(r(0.32, 0.35), r(0.28, 0.31), r(0.34, 0.38), (x, y), zb=z, yaw=deg(r(0, 60)),
                tilt=(deg(r(-4, 4)), deg(s * r(3, 6))), sides=5, taper=0.85, bevel=0.07, segments=1, drop=0.1))

    # ---- low front tier on the other side, with a slab on it ----
    cx, cy = -s * r(0.66, 0.70), -r(0.70, 0.74)
    h = r(0.40, 0.44)
    ch.append(c(r(0.60, 0.64), r(0.50, 0.54), h, (cx, cy), yaw=deg(r(-30, -15) * s),
                tilt=(deg(r(2, 4)), deg(-s * r(2, 4))), sides=5, taper=0.9, bevel=0.08, segments=1, drop=0.12))
    ch.append(c(r(0.36, 0.39), r(0.30, 0.33), r(0.20, 0.24), (cx + s * r(0.10, 0.14), cy + r(0.08, 0.12)), zb=h,
                yaw=deg(r(0, 60)), tilt=(deg(r(-4, 4)), deg(s * r(3, 6))), sides=5, taper=0.85, bevel=0.05,
                segments=1))

    # ---- back fillers: round off the plan, step the back silhouette ----
    dx, dy = s * r(0.72, 0.76), r(0.70, 0.74)
    h = r(0.66, 0.72)
    ch.append(c(r(0.58, 0.62), r(0.52, 0.56), h, (dx, dy), yaw=deg(r(20, 40)),
                tilt=(deg(r(-4, -2)), deg(s * r(2, 4))), sides=5, taper=0.88, bevel=0.08, segments=1, drop=0.1))
    ch.append(c(r(0.34, 0.37), r(0.28, 0.31), r(0.28, 0.32), (dx - s * r(0.08, 0.12), dy - r(0.04, 0.08)), zb=h,
                yaw=deg(r(0, 60)), tilt=(deg(r(-5, 5)), deg(-s * r(3, 6))), sides=4, taper=0.85, bevel=0.05,
                segments=1))
    ch.append(c(r(0.50, 0.54), r(0.42, 0.46), r(0.34, 0.38), (-s * r(0.82, 0.86), r(0.76, 0.80)),
                yaw=deg(r(0, 60)), tilt=(deg(r(-6, -3)), deg(-s * r(3, 6))), sides=5, taper=0.85, bevel=0.07,
                segments=1, drop=0.15))

    # ---- loose stones in the notches of the outline (scale cues) ----
    ch += b.fill_seams([(r(0.22, 0.25), r(0.26, 0.30)), (r(0.19, 0.21), r(0.20, 0.24)),
                        (r(0.15, 0.17), r(0.15, 0.18)), (r(0.13, 0.15), r(0.12, 0.15))])
    return ch


def layout_boulders(b, s):
    """Three big boulder-blocks leaning together around the centre (~120 deg apart, so the plan is round
    from every side): the tallest with a slab on top, the low front one with a step; stones in the notches."""
    r, c = b.r, b.chunk
    ch = []

    def at(ang, dist):
        a = deg(ang)
        return math.cos(a) * dist, math.sin(a) * dist

    kx, ky = at(90 + s * r(56, 64), r(0.56, 0.60))
    hk = r(1.40, 1.46)
    ch.append(c(r(0.94, 0.98), r(0.86, 0.90), hk, (kx, ky), yaw=deg(r(-10, 10)),
                tilt=(deg(r(-3, -1)), deg(-s * r(2, 4))), sides=7, taper=0.8, bevel=0.10,
                mid=(0.36, 1.04), drop=0.06))
    ch.append(c(r(0.58, 0.62), r(0.50, 0.54), r(0.44, 0.50), (kx * 0.8, ky * 0.8),
                zb=hk - 0.04, yaw=deg(r(15, 30) * s), tilt=(deg(r(-4, 4)), deg(s * r(3, 5))), sides=6,
                taper=0.85, bevel=0.08, drop=0.15))
    mx, my = at(90 - s * r(56, 64), r(0.62, 0.66))
    ch.append(c(r(0.82, 0.86), r(0.72, 0.76), r(0.98, 1.04), (mx, my),
                yaw=deg(r(20, 40)), tilt=(deg(r(-3, 3)), deg(-s * r(5, 8))), sides=6, taper=0.8, bevel=0.09,
                mid=(0.38, 1.04), drop=0.1))
    fx, fy = at(-90 + s * r(-6, 6), r(0.64, 0.68))
    hf = r(0.60, 0.66)
    ch.append(c(r(0.90, 0.94), r(0.70, 0.74), hf, (fx, fy),
                yaw=deg(r(-12, 12)), tilt=(deg(r(4, 7)), deg(s * r(-3, 3))), sides=6, taper=0.84, bevel=0.09,
                mid=(0.4, 1.03), drop=0.12))
    # a block wedged in the middle where the three meet: fills the pit and makes a terrace step
    # between the low front boulder and the tall one
    ch.append(c(r(0.50, 0.54), r(0.42, 0.46), r(1.02, 1.08), (fx * 0.3 + s * r(0.02, 0.08), fy * 0.3 + 0.1),
                yaw=deg(r(-20, 20)), tilt=(deg(r(-4, -1)), deg(r(-3, 3))), sides=5, taper=0.88,
                bevel=0.08, segments=1, record=False))
    ch += b.fill_seams([(r(0.30, 0.33), r(0.34, 0.38)), (r(0.22, 0.25), r(0.24, 0.28)),
                        (r(0.18, 0.20), r(0.18, 0.21))])
    return ch


LAYOUTS = dict(tor=layout_tor, boulders=layout_boulders)


# ---------------------------------------------------------------------------------------------
# Build one variant: merge, cut at ground, fit to the circle, colour, export
# ---------------------------------------------------------------------------------------------
def build(name, o):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    palette = make_palette()
    b = Builder(int(o["seed"]))
    base_yaw = b.r(-180, 180)
    s = b.rng.choice((-1, 1))
    chunks = LAYOUTS[o["layout"]](b, s)

    final = bmesh.new()
    for bm in chunks:
        tmp = bpy.data.meshes.new("tmp")
        bm.to_mesh(tmp)
        final.from_mesh(tmp)
        bpy.data.meshes.remove(tmp)
        bm.free()
    bmesh.ops.rotate(final, cent=Vector(), matrix=Matrix.Rotation(deg(base_yaw), 3, "Z"), verts=final.verts)
    bmesh.ops.bisect_plane(final, geom=list(final.verts) + list(final.edges) + list(final.faces),
                           plane_co=Vector((0, 0, 0.0)), plane_no=Vector((0, 0, 1)), clear_inner=True)
    xs = [v.co.x for v in final.verts]
    ys = [v.co.y for v in final.verts]
    cx, cy = (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2
    k = float(o["width"]) / max(max(xs) - min(xs), max(ys) - min(ys))
    hz = max(v.co.z for v in final.verts)
    kz = (float(o["height"]) - SINK) / hz
    for v in final.verts:
        v.co = Vector(((v.co.x - cx) * k, (v.co.y - cy) * k, v.co.z * kz - SINK))
    bmesh.ops.recalc_face_normals(final, faces=final.faces)
    final.normal_update()

    top_z = max(v.co.z for v in final.verts)
    uv = final.loops.layers.uv.new("UVMap")
    for f in final.faces:
        n = f.normal
        hrel = (f.calc_center_median().z + SINK) / top_z
        sh = 3.8 + 4.2 * n.z + 1.4 * (hrel - 0.5)     # same shading rule as the approved rocks
        for loop in f.loops:
            loop[uv].uv = shade_uv(int(round(sh)))

    mesh = bpy.data.meshes.new(name)
    final.to_mesh(mesh)
    final.free()
    mesh.shade_flat()
    mat = bpy.data.materials.new(f"{name}_mat")
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = palette
    tex.interpolation = "Closest"
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 0.9
    for key in ("Specular IOR Level", "Specular"):
        if key in bsdf.inputs:
            bsdf.inputs[key].default_value = 0.2
            break
    mesh.materials.append(mat)
    ob = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(ob)

    tris = sum(len(p.vertices) - 2 for p in mesh.polygons)
    mn = Vector([min(v.co[i] for v in mesh.vertices) for i in range(3)])
    mx = Vector([max(v.co[i] for v in mesh.vertices) for i in range(3)])
    rr = max(math.hypot(v.co.x, v.co.y) for v in mesh.vertices)
    print(f"[rock_big] {name} layout={o['layout']} seed={o['seed']} side={s} chunks={len(chunks)} tris={tris} "
          f"k={k:.3f} kz={kz:.3f} bbox=({mx.x - mn.x:.2f}, {mx.y - mn.y:.2f}, {mx.z - mn.z:.2f}) "
          f"zmin={mn.z:.3f} plan_radius={rr:.3f}")

    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT_DIR, f"{name}.blend"))
    bpy.ops.export_scene.gltf(filepath=os.path.join(OUT_DIR, f"{name}.glb"), export_format="GLB",
                              export_apply=True)


# ---------------------------------------------------------------------------------------------
# Previews (rendered from the re-imported glb files)
# ---------------------------------------------------------------------------------------------
def setup_preview_scene(ground_size=30.0, res=(800, 700)):
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 32
    scene.cycles.use_denoising = False
    scene.cycles.max_bounces = 3
    scene.render.resolution_x, scene.render.resolution_y = res
    scene.view_settings.view_transform = "Standard"
    world = bpy.data.worlds.new("W")
    world.use_nodes = True
    wn = world.node_tree
    bg = wn.nodes["Background"]
    bg.inputs[0].default_value = (0.22, 0.23, 0.24, 1)
    bg.inputs[1].default_value = 1.0
    bg_cam = wn.nodes.new("ShaderNodeBackground")
    v = (0x11 / 255) ** 2.2
    bg_cam.inputs[0].default_value = (v, v, v, 1)
    lp = wn.nodes.new("ShaderNodeLightPath")
    mix = wn.nodes.new("ShaderNodeMixShader")
    wn.links.new(lp.outputs["Is Camera Ray"], mix.inputs[0])
    wn.links.new(bg.outputs[0], mix.inputs[1])
    wn.links.new(bg_cam.outputs[0], mix.inputs[2])
    wn.links.new(mix.outputs[0], wn.nodes["World Output"].inputs[0])
    scene.world = world
    key = bpy.data.objects.new("Key", bpy.data.lights.new("Key", "SUN"))
    key.data.energy = 2.8
    key.data.angle = deg(12)
    key.rotation_euler = Euler((deg(32), deg(-8), deg(-40)))
    scene.collection.objects.link(key)
    fill = bpy.data.objects.new("Fill", bpy.data.lights.new("Fill", "SUN"))
    fill.data.energy = 0.8
    fill.data.use_shadow = False
    fill.rotation_euler = Euler((deg(60), 0, deg(140)))
    scene.collection.objects.link(fill)
    gmesh = bpy.data.meshes.new("Ground")
    gbm = bmesh.new()
    bmesh.ops.create_grid(gbm, x_segments=1, y_segments=1, size=ground_size)
    gbm.to_mesh(gmesh)
    gbm.free()
    ground = bpy.data.objects.new("Ground", gmesh)
    gmat = bpy.data.materials.new("GroundMat")
    gmat.use_nodes = True
    gb = gmat.node_tree.nodes.get("Principled BSDF")
    gb.inputs["Base Color"].default_value = (0.003, 0.003, 0.003, 1)
    gb.inputs["Roughness"].default_value = 1.0
    for key_ in ("Specular IOR Level", "Specular"):
        if key_ in gb.inputs:
            gb.inputs[key_].default_value = 0.0
            break
    gmesh.materials.append(gmat)
    scene.collection.objects.link(ground)
    cam = bpy.data.objects.new("Cam", bpy.data.cameras.new("Cam"))
    cam.data.lens = 50
    scene.collection.objects.link(cam)
    scene.camera = cam
    return scene, cam


def render_to(scene, cam, path, loc, target):
    target = Vector(target)
    cam.location = loc
    cam.rotation_euler = (target - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)


def add_capsule(location):
    bpy.ops.mesh.primitive_uv_sphere_add(radius=0.25, segments=16, ring_count=8)
    cap = bpy.context.active_object
    for vtx in cap.data.vertices:
        vtx.co.z += (1.7 - 0.5) if vtx.co.z > 0 else 0.0
        vtx.co.z += 0.25
    cap.location = location
    cmat = bpy.data.materials.new("CapMat")
    cmat.use_nodes = True
    cmat.node_tree.nodes.get("Principled BSDF").inputs["Base Color"].default_value = (0.25, 0.25, 0.27, 1)
    cap.data.materials.append(cmat)
    return cap


def import_glb(path):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    return [o for o in bpy.data.objects if o not in before and o.type == "MESH"][0]


def previews(built, diag):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    os.makedirs(PREVIEW_DIR, exist_ok=True)
    obs = {n: import_glb(os.path.join(OUT_DIR, f"{n}.glb")) for n in built}
    for n, ob in obs.items():
        me = ob.data
        print(f"[rock_big] re-import {n}: tris={sum(len(p.vertices) - 2 for p in me.polygons)} "
              f"dims=({ob.dimensions.x:.2f}, {ob.dimensions.y:.2f}, {ob.dimensions.z:.2f}) "
              f"materials={len(me.materials)} images={[i.name for i in bpy.data.images]}")
    scene, cam = setup_preview_scene()

    def solo(name):
        for n, ob in obs.items():
            ob.hide_render = n != name

    for n, ob in obs.items():
        solo(n)
        hz = ob.dimensions.z
        t = Vector((0, 0, hz * 0.4))
        render_to(scene, cam, os.path.join(PREVIEW_DIR, f"{n}_three_quarter.png"),
                  t + Vector((2.0, -2.5, 1.25)).normalized() * 9.0, t)
        e = deg(55)
        t = Vector((0, 0, hz * 0.3))
        render_to(scene, cam, os.path.join(PREVIEW_DIR, f"{n}_game.png"),
                  t + Vector((0, -math.cos(e), math.sin(e))) * 9.0, t)
    if diag:
        os.makedirs(DIAG_DIR, exist_ok=True)
        bpy.ops.mesh.primitive_torus_add(major_radius=1.5, minor_radius=0.015, major_segments=96,
                                         minor_segments=4, location=(0, 0, 0.01))
        ring = bpy.context.active_object
        rmat = bpy.data.materials.new("Ring")
        rmat.use_nodes = True
        rb = rmat.node_tree.nodes.get("Principled BSDF")
        rb.inputs["Base Color"].default_value = (1, 0.05, 0.05, 1)
        rb.inputs["Emission Color"].default_value = (1, 0.05, 0.05, 1)
        rb.inputs["Emission Strength"].default_value = 3.0
        ring.data.materials.append(rmat)
        cam.data.type = "ORTHO"
        cam.data.ortho_scale = 3.4
        scene.render.resolution_x = scene.render.resolution_y = 500
        for n in obs:
            solo(n)
            render_to(scene, cam, os.path.join(DIAG_DIR, f"{n}_plan.png"), (0, -0.001, 12.0), (0, 0, 0))
        bpy.data.objects.remove(ring)
        cam.data.type = "PERSP"
        # the game gives the rock a random yaw: check the 55 deg view from four sides
        scene.render.resolution_x, scene.render.resolution_y = 420, 380
        for n, ob in obs.items():
            solo(n)
            t = Vector((0, 0, ob.dimensions.z * 0.3))
            for az in (0, 90, 180, 270):
                a, e = deg(az), deg(55)
                d = Vector((math.sin(a) * math.cos(e), -math.cos(a) * math.cos(e), math.sin(e)))
                render_to(scene, cam, os.path.join(DIAG_DIR, f"{n}_game_az{az:03d}.png"), t + d * 9.0, t)
        scene.render.resolution_x, scene.render.resolution_y = 800, 700

    # scale: capsule | formation | rock_01
    r01 = import_glb(ROCK01)
    r01.location = (2.45, 0.2, 0)
    add_capsule((-2.05, 0.0, 0))
    for n in obs:
        solo(n)
        render_to(scene, cam, os.path.join(PREVIEW_DIR, f"{n}_scale.png"), (0.25, -10.5, 3.4), (0.25, 0, 1.0))


opts_all = {}
for n in names:
    o = dict(layout="tor", seed=1, height=2.8, width=3.0)
    o.update(PRESETS.get(n, {}))
    o.update({k_: v_ for k_, v_ in kv.items() if k_ in ("seed", "layout", "height", "width")})
    opts_all[n] = o
os.makedirs(OUT_DIR, exist_ok=True)
for n, o in opts_all.items():
    build(n, o)
if kv.get("previews", "1") != "0":
    previews(list(opts_all), kv.get("diag", "0") != "0")
print("[rock_big] done ->", OUT_DIR)
