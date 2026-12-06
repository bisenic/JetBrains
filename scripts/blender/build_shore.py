"""Build the sea shore for the arena's bottom edge in Blender: shore strips, open sea tile, rocks in the sea.

Run (from the repo root, Git Bash, through the shared wrapper; Blender 5.x):
    bash wip/run_blender.sh --python scripts/blender/build_shore.py -- build [<name> ...] [prev=-] [samples=N]
    bash wip/run_blender.sh --python scripts/blender/build_shore.py -- tiled

    build   shore_01..03, sea_01, sea_rock_01..02 (default: all) -> assets/models/terrain/shore/<name>.glb|.blend
            + previews/<name>_game.png, previews/<name>_three_quarter.png
    tiled   previews/shore_tiled.png: three shore strips end to end + sea tiles + rocks, at the game camera angle

Pieces (1 unit = 1 m, Z up, -y = towards the camera / out to sea):
    shore_01..03  10 m (x) x 7 m (y). The back edge (y = +3.5) lies on the arena's bottom edge. From back to
                  front: a soft grass lip, dry sand, wet sand, a lacy foam line, then water in bands from shallow
                  turquoise to deep blue, out to a straight front edge (y = -3.5). The shoreline wanders, but every
                  strip meets its neighbours at the same place, so any mix of shore_01..03 tiles seamlessly in x.
                  01 = plain beach with pebbles, 02 = rocky point in the surf, 03 = wider sandy cove.
    sea_01        20 m x 20 m deep-water tile with a few glints, joins the front edge of the shore strips.
    sea_rock_01/02  rock clusters standing in the sea (1.3 / 1.9 m), with a foam ring and a shallow halo.

Everything lies ON TOP of z = 0 (sand ~4-6 cm, water 2.5-3 cm, grass lip up to 13 cm), so it can be laid over
the existing ground plane without cutting it. Same flat-shaded palette style as the cliffs (stone ramp +
grass greens + sand / foam / water swatches), one mesh, one material, one tiny embedded palette PNG.
"""
import math
import os
import random
import sys

import bmesh
import bpy
import numpy as np
from mathutils import Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_cliffs as bc  # noqa: E402  (helpers only: its build modes run only as __main__)

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
MODE = argv[0] if argv and "=" not in argv[0] else "build"
ARGS = [a for a in argv[1:] if "=" not in a] if argv and "=" not in argv[0] else []
KV = dict(a.split("=", 1) for a in argv if "=" in a)
OUT = os.path.join(bc.TERRAIN, "shore")
PREV = os.path.join(OUT, "previews")
NO_PREV = KV.get("prev") == "-"

# ---------------------------------------------------------------------------------------------
# Palette: stone ramp + grass greens (as the cliffs) + shore swatches
# ---------------------------------------------------------------------------------------------
SHORE = {"sand_dry": "#f3dea4", "sand": "#e8cc88", "sand_wet": "#cfb173", "foam": "#f2fbff",
         "shallow": "#62d6e2", "mid": "#38b4de", "deep": "#2a8fd2", "glint": "#b6ecfa", "halo": "#4cc6e2"}
SWATCHES = bc.RAMP + list(bc.GREENS.values()) + [bc.hexc(h) for h in SHORE.values()]
SI = {k: len(bc.RAMP) + len(bc.GREENS) + i for i, k in enumerate(SHORE)}
SW = 4
PW, PH = SW * len(SWATCHES), SW


def make_palette():
    img = bpy.data.images.new("shore_palette", PW, PH, alpha=False)
    px = []
    for _y in range(PH):
        for x in range(PW):
            c = SWATCHES[x // SW]
            px += [c[0], c[1], c[2], 1.0]
    img.pixels.foreach_set(px)
    img.filepath_raw = os.path.join(OUT, "shore_palette.png")
    img.file_format = "PNG"
    img.save()
    img.pack()
    return img


def uv_of(i):
    return ((i * SW + SW / 2) / PW, 0.5)


def K(name):           # face kind for a fixed swatch
    return 100 + SI[name]


# ---------------------------------------------------------------------------------------------
# Curves along x
# ---------------------------------------------------------------------------------------------
L, D = 10.0, 7.0
NX = 81
X = np.linspace(-L / 2, L / 2, NX)


def env(x):
    """1 in the middle, 0 at the strip ends: every strip meets its neighbours at the base curve."""
    t = np.clip((L / 2 - np.abs(x)) / 1.6, 0.0, 1.0)
    return t * t * (3 - 2 * t)


def wave(rng, amp, lam=(2.5, 6.0), n=3):
    out = np.zeros_like(X)
    tot = 0.0
    for _ in range(n):
        w = rng.uniform(0.5, 1.0)
        out += w * np.sin(X * math.tau / rng.uniform(*lam) + rng.uniform(0, math.tau))
        tot += w
    return out / tot * 1.6 * amp * env(X)


class Mesh(bc.Builder):
    def strip(self, ya, za, yb, zb, kind, smooth=False, x=None):
        """Quads between curve a (back) and curve b (front); arrays over x. Faces point up."""
        x = X if x is None else x
        za = np.broadcast_to(za, x.shape)
        zb = np.broadcast_to(zb, x.shape)
        A = [self.bm.verts.new((float(x[i]), float(ya[i]), float(za[i]))) for i in range(len(x))]
        Bv = [self.bm.verts.new((float(x[i]), float(yb[i]), float(zb[i]))) for i in range(len(x))]
        for i in range(len(x) - 1):
            self.face([A[i], Bv[i], Bv[i + 1], A[i + 1]], kind, smooth)

    def ring(self, cx, cy, r_in, r_out, z, kind, n=28):
        """Annulus; r_in / r_out are functions of the angle."""
        a = [math.tau * i / n for i in range(n)]
        inn = [self.bm.verts.new((cx + math.cos(t) * r_in(t), cy + math.sin(t) * r_in(t), z)) for t in a]
        out = [self.bm.verts.new((cx + math.cos(t) * r_out(t), cy + math.sin(t) * r_out(t), z)) for t in a]
        for i in range(n):
            j = (i + 1) % n
            self.face([inn[i], out[i], out[j], inn[j]], kind, False)

    def disk(self, cx, cy, rad, z, kind, n=28):
        c = self.bm.verts.new((cx, cy, z))
        p = [self.bm.verts.new((cx + math.cos(math.tau * i / n) * rad(math.tau * i / n),
                                cy + math.sin(math.tau * i / n) * rad(math.tau * i / n), z)) for i in range(n)]
        for i in range(n):
            self.face([c, p[i], p[(i + 1) % n]], kind, False)

    def lens(self, x0, x1, yc, width, z, kind, n=8):
        """Pointed streak from x0 to x1 along y = yc(x) (foam dash, glint)."""
        xs = np.linspace(x0, x1, n)
        t = np.linspace(0, 1, n)
        w = width * np.sin(np.pi * t) + 0.004
        ys = yc(xs)
        self.strip(ys + w / 2, z, ys - w / 2, z, kind, x=xs)


def wobbly(rng, base, amp, lobes=5):
    ph = [rng.uniform(0, math.tau) for _ in range(3)]
    k = [2, 3, lobes]
    return lambda t: base * (1 + amp * sum(math.sin(k[i] * t + ph[i]) for i in range(3)) / 3)


def rock_cluster(M, rng, cx, cy, size, base_z):
    """Blocky stone cluster (build_rock style chunks). Returns its approximate footprint radius."""
    s = size
    M.chunk((1.2 * s, 1.0 * s, 1.0 * s), (cx, cy, base_z), yaw=rng.uniform(0, 90),
            tilt=(rng.uniform(-6, 6), rng.uniform(-6, 6)), taper=0.88, chamfer=0.2, drop=0.15, cmax=0.09)
    M.chunk((0.8 * s, 0.7 * s, 0.75 * s), (cx + 0.45 * s, cy - 0.3 * s, base_z), yaw=rng.uniform(0, 90),
            tilt=(rng.uniform(-10, 10), rng.uniform(-10, 10)), taper=0.86, chamfer=0.22, drop=0.12, cmax=0.08)
    M.chunk((0.6 * s, 0.5 * s, 0.45 * s), (cx - 0.55 * s, cy - 0.15 * s, base_z), yaw=rng.uniform(0, 90),
            tilt=(rng.uniform(-10, 10), rng.uniform(-10, 10)), taper=0.86, chamfer=0.24, cmax=0.07)
    M.chunk((0.55 * s, 0.5 * s, 0.5 * s), (cx + rng.uniform(-0.15, 0.15) * s, cy + 0.05 * s, base_z + 0.92 * s),
            yaw=rng.uniform(0, 90), tilt=(rng.uniform(-8, 8), rng.uniform(-8, 8)), taper=0.85, chamfer=0.22, cmax=0.07)
    return 0.8 * s


# ---------------------------------------------------------------------------------------------
# Pieces
# ---------------------------------------------------------------------------------------------
SHORES = {
    "shore_01": dict(seed=71, sand=1.35, pebbles=7, boulders=1, point=None, cove=0.0),
    "shore_02": dict(seed=73, sand=1.2, pebbles=4, boulders=0, point=(1.2, 1.0), cove=0.0),
    "shore_03": dict(seed=75, sand=1.35, pebbles=5, boulders=1, point=None, cove=1.1),
}
Z_WATER = 0.026


def build_shore(name, cfg, M, rng):
    yb = np.full_like(X, D / 2)
    lipw = 0.6 + wave(rng, 0.12, (1.5, 3.5))
    y_lip = D / 2 - lipw
    cove = cfg["cove"] * env(X) ** 1.5 * np.cos(X / (L / 2) * math.pi / 2) ** 2
    sandw = cfg["sand"] + wave(rng, 0.35, (3.0, 7.0)) + cove
    y_wet = y_lip - sandw
    y_wat = y_wet - (0.32 + wave(rng, 0.06, (1.2, 2.5)))
    y_sh = y_wat - (1.5 + wave(rng, 0.35, (2.5, 6.0)))
    y_md = np.maximum(y_sh - (1.5 + wave(rng, 0.35, (2.5, 6.0))), -D / 2 + 0.35)
    yf = np.full_like(X, -D / 2)

    # grass lip: rises from the ground at the back, soft rounded rim, tucked under onto the sand
    rings = [(yb, 0.004), (yb - 0.16, 0.085), (y_lip + 0.15, 0.125), (y_lip + 0.03, 0.098),
             (y_lip - 0.01, 0.06), (y_lip + 0.06, 0.03)]
    for (ya, za), (yb_, zb) in zip(rings, rings[1:]):
        M.strip(ya, za, yb_, zb, 0, smooth=True)
    # sand: dry, then a little lower, then wet
    y_mid = (y_lip + y_wet) / 2 + wave(rng, 0.15, (1.0, 2.5))
    M.strip(y_lip + 0.08, 0.045, y_mid, 0.055, K("sand_dry"))
    M.strip(y_mid, 0.055, y_wet, 0.04, K("sand"))
    M.strip(y_wet, 0.04, y_wat - 0.05, 0.03, K("sand_wet"))
    # water bands
    M.strip(y_wat, Z_WATER + 0.002, y_sh, Z_WATER, K("shallow"))
    M.strip(y_sh, Z_WATER, y_md, Z_WATER, K("mid"))
    M.strip(y_md, Z_WATER, yf, Z_WATER, K("deep"))
    # lacy foam line on the water's edge (scalloped front edge)
    scallop = 0.06 * np.abs(np.sin(X * math.tau / rng.uniform(0.7, 1.0) + rng.uniform(0, 6)))
    fw = 0.2 + wave(rng, 0.06, (1.0, 2.0)) + scallop
    M.strip(y_wat + 0.1, 0.042, y_wat - fw, 0.042, K("foam"))
    # a second, broken foam line further out
    y2 = y_wat - 0.75 - wave(rng, 0.15, (2.0, 4.0))
    x = -L / 2 + rng.uniform(0.0, 0.8)
    while x < L / 2 - 0.5:
        ln = rng.uniform(0.6, 1.5)
        x1 = min(x + ln, L / 2 - 0.05)
        M.lens(x, x1, lambda xs: np.interp(xs, X, y2), rng.uniform(0.07, 0.12), Z_WATER + 0.006, K("foam"))
        x = x1 + rng.uniform(0.5, 1.4)
    # glints on deeper water
    for _ in range(4):
        gx = rng.uniform(-L / 2 + 0.6, L / 2 - 1.2)
        gy = rng.uniform(-D / 2 + 0.4, float(np.interp(gx, X, y_sh)) - 0.4)
        M.lens(gx, gx + rng.uniform(0.35, 0.7), lambda xs, gy=gy: np.full_like(xs, gy), 0.06,
               Z_WATER + 0.004, K("glint"), n=6)
    # pebbles on the sand
    for _ in range(cfg["pebbles"]):
        px = rng.uniform(-L / 2 + 0.4, L / 2 - 0.4)
        a, b = float(np.interp(px, X, y_lip)) - 0.25, float(np.interp(px, X, y_wat)) + 0.15
        py = rng.uniform(b, a)
        s = rng.uniform(0.1, 0.24)
        M.chunk((s * 1.25, s, s * 0.6), (px, py, 0.02), yaw=rng.uniform(0, 90),
                tilt=(rng.uniform(-8, 8), rng.uniform(-8, 8)), taper=0.86, chamfer=0.24, cmax=0.05)
    for _ in range(cfg["boulders"]):
        px = rng.uniform(-L / 2 + 1.5, L / 2 - 1.5)
        py = float(np.interp(px, X, y_lip)) - 0.2
        s = rng.uniform(0.45, 0.6)
        M.chunk((s * 1.3, s, s * 0.75), (px, py, 0.02), yaw=rng.uniform(0, 90),
                tilt=(rng.uniform(-6, 6), rng.uniform(-6, 6)), taper=0.88, chamfer=0.2, drop=0.15, cmax=0.07)
        M.chunk((s * 0.55, s * 0.45, s * 0.4), (px + s * 0.8, py - s * 0.3, 0.02), yaw=rng.uniform(0, 90),
                tilt=(rng.uniform(-8, 8), rng.uniform(-8, 8)), taper=0.86, chamfer=0.24, cmax=0.05)
    # rocky point in the surf, with foam around its foot
    if cfg["point"]:
        px, s = cfg["point"]
        py = float(np.interp(px, X, y_wat)) - 0.15
        rad = rock_cluster(M, rng, px, py, s, 0.0)
        M.ring(px, py, wobbly(rng, rad * 0.95, 0.12), wobbly(rng, rad * 1.3, 0.18), 0.04, K("foam"))
        M.chunk((0.45, 0.4, 0.35), (px - 1.0 * s, py + 0.25, 0.0), yaw=rng.uniform(0, 90), tilt=(5, -4),
                taper=0.86, chamfer=0.24, cmax=0.06)
        M.ring(px - 1.0 * s, py + 0.25, wobbly(rng, 0.27, 0.1), wobbly(rng, 0.4, 0.15), 0.038, K("foam"))


def build_sea(name, cfg, M, rng):
    S = 20.0
    xs = np.linspace(-S / 2, S / 2, 2)
    M.strip(np.full(2, S / 2), Z_WATER, np.full(2, -S / 2), Z_WATER, K("deep"), x=xs)
    for _ in range(14):
        gx = rng.uniform(-S / 2 + 0.5, S / 2 - 1.5)
        gy = rng.uniform(-S / 2 + 0.5, S / 2 - 0.5)
        M.lens(gx, gx + rng.uniform(0.4, 0.9), lambda q, gy=gy: np.full_like(q, gy), rng.uniform(0.05, 0.08),
               Z_WATER + 0.004, K("glint"), n=6)


def build_sea_rock(name, cfg, M, rng):
    s = cfg["size"]
    rad = rock_cluster(M, rng, 0.0, 0.0, s, -0.05)
    M.disk(0, 0, wobbly(rng, rad * 2.1, 0.15), Z_WATER + 0.002, K("halo"))
    M.ring(0, 0, wobbly(rng, rad * 0.92, 0.1), wobbly(rng, rad * 1.35, 0.2), Z_WATER + 0.012, K("foam"))
    # broken foam arcs further out
    for _ in range(3):
        a0 = rng.uniform(0, math.tau)
        r0 = rad * rng.uniform(1.6, 1.9)
        n = 7
        pts_in, pts_out = [], []
        for i in range(n):
            t = a0 + 0.9 * i / (n - 1)
            w = 0.09 * math.sin(math.pi * i / (n - 1)) + 0.005
            pts_in.append(M.bm.verts.new((math.cos(t) * (r0 - w), math.sin(t) * (r0 - w), Z_WATER + 0.008)))
            pts_out.append(M.bm.verts.new((math.cos(t) * (r0 + w), math.sin(t) * (r0 + w), Z_WATER + 0.008)))
        for i in range(n - 1):
            M.face([pts_in[i], pts_out[i], pts_out[i + 1], pts_in[i + 1]], K("foam"), False)


PIECES = dict(**{k: dict(v, kind="shore") for k, v in SHORES.items()},
              sea_01=dict(kind="sea", seed=81),
              sea_rock_01=dict(kind="rock", seed=83, size=1.15),
              sea_rock_02=dict(kind="rock", seed=85, size=1.6))
BUILDERS = dict(shore=build_shore, sea=build_sea, rock=build_sea_rock)


def finish(name, M, palette):
    bm = M.bm
    KIND = M.kind
    bm.normal_update()
    stone_z = [v.co.z for f in bm.faces if 40 <= f[KIND] < 100 for v in f.verts]
    ztop = (max(stone_z) + 0.03) if stone_z else 1.0
    uv = bm.loops.layers.uv.new("UVMap")
    for f in bm.faces:
        k = f[KIND]
        n = f.normal
        if k == 0:
            key = "top" if n.z > 0.6 else "rim" if n.z > -0.25 else "under" if n.z > -0.8 else "deep"
            i = bc.GREEN_INDEX[key]
        elif k >= 100:
            i = k - 100
        else:
            h = (f.calc_center_median().z + 0.03) / ztop
            s = 3.8 + 4.2 * n.z + 1.4 * (h - 0.5) + (k - 50) / 10.0
            i = max(0, min(len(bc.RAMP) - 1, int(round(s))))
        for lp in f.loops:
            lp[uv].uv = uv_of(i)
    for e in bm.edges:
        fs = e.link_faces
        if len(fs) == 2 and all(f[KIND] == 0 and f.smooth for f in fs):
            e.smooth = e.calc_face_angle(math.pi) < math.radians(80)
        else:
            e.smooth = False
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    if "kind" in mesh.attributes:
        mesh.attributes.remove(mesh.attributes["kind"])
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
    return ob


def do_build(names):
    os.makedirs(PREV, exist_ok=True)
    for name in names:
        cfg = PIECES[name]
        bpy.ops.wm.read_factory_settings(use_empty=True)
        bpy.context.preferences.filepaths.save_version = 0
        palette = make_palette()
        rng = random.Random(int(KV.get("seed", cfg["seed"])))
        M = Mesh(rng, dict(bc.SETS["maze"]))
        BUILDERS[cfg["kind"]](name, cfg, M, rng)
        ob = finish(name, M, palette)
        tris = sum(len(p.vertices) - 2 for p in ob.data.polygons)
        blend = os.path.join(OUT, f"{name}.blend")
        glb = os.path.join(OUT, f"{name}.glb")
        bpy.ops.wm.save_as_mainfile(filepath=blend)
        if os.path.exists(blend + "1"):
            os.remove(blend + "1")
        for o in bpy.context.scene.objects:
            o.select_set(o == ob)
        bpy.context.view_layer.objects.active = ob
        bpy.ops.export_scene.gltf(filepath=glb, export_format="GLB", use_selection=True)
        bpy.data.objects.remove(ob)
        objs = bc.import_glb(glb)
        meshes = [o for o in objs if o.type == "MESH"]
        vs = [meshes[0].matrix_world @ v.co for v in meshes[0].data.vertices]
        mn = Vector([min(v[i] for v in vs) for i in range(3)])
        mx = Vector([max(v[i] for v in vs) for i in range(3)])
        print(f"[shore] {name} tris={tris} meshes={len(meshes)} bbox=({mn.x:.2f},{mn.y:.2f},{mn.z:.3f})"
              f"..({mx.x:.2f},{mx.y:.2f},{mx.z:.2f})")
        if NO_PREV:
            continue
        scene, cam = bc.setup_scene(dark=False)
        bc.plane(80, 80, (0, 0, -0.01), bc.lin("#7ec45a"), "Ground")
        if cfg["kind"] == "shore":
            bc.capsule((-2.0, D / 2 + 0.8, 0), bc.lin("#e04040"))
            bc.game_cam(cam, (0, 0.5, 0), 15.0)
            bc.render(scene, os.path.join(PREV, f"{name}_game.png"))
            bc.look(cam, Vector((7.5, -9.0, 5.5)), (0.5, 0.5, 0), lens=40)
        elif cfg["kind"] == "sea":
            bc.game_cam(cam, (0, 0, 0), 30.0)
            bc.render(scene, os.path.join(PREV, f"{name}_game.png"))
            continue
        else:
            bc.plane(30, 30, (0, 0, Z_WATER - 0.002), bc.lin(SHORE["deep"]), "Sea")
            bc.game_cam(cam, (0, 0, 0.5), 9.0)
            bc.render(scene, os.path.join(PREV, f"{name}_game.png"))
            bc.look(cam, Vector((4.0, -5.0, 3.0)), (0, 0, 0.6), lens=40)
        bc.render(scene, os.path.join(PREV, f"{name}_three_quarter.png"))


def do_tiled():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene, cam = bc.setup_scene(res=(1600, 900), dark=False)
    bc.plane(120, 60, (0, 30, -0.01), bc.lin("#7ec45a"), "Ground")
    for x, n in ((-10, "shore_02"), (0, "shore_01"), (10, "shore_03")):
        bc.import_glb(os.path.join(OUT, f"{n}.glb"), (x, 0, 0))
    for x in (-10, 10):
        bc.import_glb(os.path.join(OUT, "sea_01.glb"), (x, -13.5, 0))
    bc.import_glb(os.path.join(OUT, "sea_rock_01.glb"), (-5.0, -6.0, 0), 20)
    bc.import_glb(os.path.join(OUT, "sea_rock_02.glb"), (7.0, -8.5, 0), -35)
    for x in (-6, 1, 8):
        bc.capsule((x, 4.6, 0), bc.lin("#e04040"))
    bc.game_cam(cam, (0, -2.5, 0), 30.0)
    bc.render(scene, os.path.join(PREV, "shore_tiled.png"))


if __name__ == "__main__":
    if MODE == "build":
        do_build(ARGS or list(PIECES))
    elif MODE == "tiled":
        do_tiled()
    else:
        raise SystemExit(f"unknown mode {MODE}")
    print("[shore] done")
