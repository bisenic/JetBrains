"""Build stylized low-poly pine trees (terrain props) procedurally in Blender.

Run (Blender 4.2+ / 5.x), one tree per run:
    blender -b --factory-startup --python scripts/blender/build_tree.py -- <out_dir> <preview_dir|-> <name> [key=value ...]

<name> picks a preset from PRESETS (tree_01 .. tree_05); any key below can be overridden on the command line:
    seed=<int>  height=<m>  width=<m>  tiers=<int>  bare=<m>  lean=<m>  lean_pow=<exp>  full=0|1
(lean_pow 2 = lean grows toward the top, 1 = the whole trunk leans at a steady angle)
Same seed + same params -> same tree. "-" as <preview_dir> skips previews.

Lineup of every tree_0*.glb in <out_dir> next to a 1.7 m capsule:
    blender -b --factory-startup --python scripts/blender/build_tree.py -- lineup <out_dir> <preview_dir>

Writes into <out_dir>:
    <name>.glb            one mesh, one material, embedded 64x64 palette texture (what Godot imports)
    <name>.blend          editable source (palette packed)
    tree_palette.png      the shared palette (foliage gradient strip + bark swatches)
Previews are rendered from the re-imported .glb, so they show exactly what Godot gets:
    full=1  -> three_quarter / front / side / top / scale .png (the hero set, used for tree_01)
    full=0  -> <name>_three_quarter.png and <name>_side.png

Conventions: 1 unit = 1 m, Z up in Blender (exported Y up), origin at the bottom centre of the trunk,
trunk base sunk 3 cm below z = 0. Smooth normals with sharp edges by angle (exported as split normals),
so tier bodies read soft while rims and tier steps stay crisp. Foliage colour comes from UVs that run
along a vertical green gradient strip in the palette (dark undersides, yellow-green crown); bark uses
flat swatches.
"""
import glob
import math
import os
import random
import sys

import bmesh
import bpy
import numpy as np
from mathutils import Euler, Matrix, Vector

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
LINEUP = bool(argv) and argv[0] == "lineup"
TAU = 2 * math.pi

bpy.ops.wm.read_factory_settings(use_empty=True)

# ---------------------------------------------------------------------------------------------
# Presets. width = tip-to-tip foliage width, bare = height of the lowest foliage tier's rim,
# lean = how far the top drifts sideways.
# ---------------------------------------------------------------------------------------------
PRESETS = {
    "tree_01": dict(seed=1, height=4.0, width=2.2, tiers=4, bare=1.0, lean=0.13, full=1),
    "tree_02": dict(seed=12, height=2.5, width=1.4, tiers=3, bare=0.72, lean=0.08, full=0),
    "tree_03": dict(seed=23, height=3.3, width=1.45, tiers=3, bare=0.95, lean=0.10, full=0),
    "tree_04": dict(seed=34, height=5.0, width=2.4, tiers=5, bare=1.1, lean=0.15, full=0),
    "tree_05": dict(seed=45, height=4.5, width=2.75, tiers=4, bare=1.0, lean=0.6, lean_pow=1.0, full=0),
}

# ---------------------------------------------------------------------------------------------
# Shared preview stage (dark #111 background, neutral ambient, key + fill + rim suns)
# ---------------------------------------------------------------------------------------------
def setup_stage():
    scene = bpy.context.scene
    if os.environ.get("TREE_CYCLES"):   # fallback when Eevee runs out of GPU memory: Cycles on CPU
        scene.render.engine = "CYCLES"
        scene.cycles.device = "CPU"
        scene.cycles.samples = 24
        scene.cycles.use_denoising = True
    else:
        try:
            scene.render.engine = "BLENDER_EEVEE"
        except TypeError:
            scene.render.engine = "BLENDER_EEVEE_NEXT"
    scene.view_settings.view_transform = "Standard"
    world = bpy.data.worlds.new("W")
    world.use_nodes = True
    wn = world.node_tree.nodes
    wl = world.node_tree.links
    bg = wn["Background"]
    bg.inputs[0].default_value = (0.45, 0.48, 0.52, 1)
    bg.inputs[1].default_value = 0.7
    bg_cam = wn.new("ShaderNodeBackground")
    bg_cam.inputs[0].default_value = (0.0056, 0.0056, 0.0056, 1)
    lp = wn.new("ShaderNodeLightPath")
    mix = wn.new("ShaderNodeMixShader")
    wl.new(lp.outputs["Is Camera Ray"], mix.inputs[0])
    wl.new(bg.outputs[0], mix.inputs[1])
    wl.new(bg_cam.outputs[0], mix.inputs[2])
    wl.new(mix.outputs[0], wn["World Output"].inputs["Surface"])
    scene.world = world

    def sun(name, energy, rot, color, angle):
        ob = bpy.data.objects.new(name, bpy.data.lights.new(name, "SUN"))
        ob.data.energy = energy
        ob.data.color = color
        ob.data.angle = angle
        ob.rotation_euler = Euler(tuple(math.radians(a) for a in rot))
        scene.collection.objects.link(ob)

    sun("Key", 3.0, (55, 0, 30), (1.0, 0.96, 0.9), 0.25)      # soft key from front-right, ~35 deg up
    sun("Fill", 0.9, (65, 0, -110), (0.85, 0.9, 1.0), 0.5)    # cool fill from the left
    sun("Rim", 1.0, (-60, 0, 150), (1, 1, 1), 0.3)            # back rim
    cam = bpy.data.objects.new("Cam", bpy.data.cameras.new("Cam"))
    cam.data.lens = 50
    scene.collection.objects.link(cam)
    scene.camera = cam
    return scene, cam


def shot(scene, cam, path, loc, target, res=(700, 900), warm=False):
    scene.render.resolution_x, scene.render.resolution_y = res
    cam.location = loc
    cam.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
    if warm:   # Eevee compiles shaders during the first background renders; render tiny throwaways first
        scene.render.resolution_x, scene.render.resolution_y = 120, 120
        scene.render.filepath = path + "_warm.png"
        for _ in range(2):
            bpy.ops.render.render(write_still=True)
        os.remove(path + "_warm.png")
        scene.render.resolution_x, scene.render.resolution_y = res
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)


def add_capsule(x, y=0.0):
    """1.7 m grey capsule = player height. Preview only."""
    obs = []
    bpy.ops.mesh.primitive_cylinder_add(vertices=16, radius=0.25, depth=1.2, location=(x, y, 0.85))
    obs.append(bpy.context.active_object)
    for zc in (1.45, 0.25):
        bpy.ops.mesh.primitive_uv_sphere_add(segments=16, ring_count=8, radius=0.25, location=(x, y, zc))
        obs.append(bpy.context.active_object)
    grey = bpy.data.materials.new("ScaleGrey")
    grey.use_nodes = True
    grey.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.22, 0.22, 0.24, 1)
    for ob in obs:
        ob.data.materials.append(grey)
        ob.data.shade_smooth()
    return obs


def add_ground(x, y, radius):
    bpy.ops.mesh.primitive_circle_add(vertices=64, radius=radius, fill_type="NGON", location=(x, y, 0))
    ground = bpy.context.active_object
    gmat = bpy.data.materials.new("Ground")
    gmat.use_nodes = True
    gmat.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.008, 0.008, 0.009, 1)
    ground.data.materials.append(gmat)
    return ground


def import_glb(path):
    before = set(bpy.context.scene.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    return [o for o in bpy.context.scene.objects if o not in before and o.type == "MESH"][0]


# ---------------------------------------------------------------------------------------------
# Lineup mode
# ---------------------------------------------------------------------------------------------
if LINEUP:
    out_dir, prev_dir = os.path.abspath(argv[1]), os.path.abspath(argv[2])
    os.makedirs(prev_dir, exist_ok=True)
    trees = []
    for p in sorted(glob.glob(os.path.join(out_dir, "tree_0*.glb"))):
        ob = import_glb(p)
        xs = [v.co.x for v in ob.data.vertices]
        zs = [v.co.z for v in ob.data.vertices]
        trees.append((max(zs), ob, min(xs), max(xs)))
    trees.sort(key=lambda t: t[0])
    x = 0.0
    cap_x = x
    x += 0.25 + 0.7
    for h, ob, x0, x1 in trees:
        ob.location.x = x - x0
        x += (x1 - x0) + 0.7
    width = x - 0.7 + 0.25
    add_capsule(cap_x)
    add_ground(width / 2 - 0.25, 0, width * 0.75)
    scene, cam = setup_stage()
    cam.data.type = "ORTHO"
    tallest = max(t[0] for t in trees)
    cam.data.ortho_scale = max(width + 1.2, (tallest + 0.8) * 1600 / 700)
    cx = width / 2 - 0.25
    shot(scene, cam, os.path.join(prev_dir, "lineup.png"), (cx, -30, 0.4 * tallest + 30 * math.tan(math.radians(8))),
         (cx, 0, 0.4 * tallest), res=(1600, 700), warm=True)
    print("[tree] lineup:", [(t[1].name, round(t[0], 2)) for t in trees])
    sys.exit(0)

# ---------------------------------------------------------------------------------------------
# Build mode: parameters
# ---------------------------------------------------------------------------------------------
OUT_DIR = os.path.abspath(argv[0] if argv else ".")
PREVIEW_DIR = os.path.abspath(argv[1]) if len(argv) > 1 and argv[1] not in ("", "-") else None
NAME = argv[2] if len(argv) > 2 else "tree_01"
P = dict(lean_pow=2.0)
P.update(PRESETS.get(NAME, PRESETS["tree_01"]))
for kv in argv[3:]:
    k, v = kv.split("=", 1)
    P[k] = type(PRESETS["tree_01"][k])(float(v)) if k in ("seed", "tiers", "full") else float(v)
os.makedirs(OUT_DIR, exist_ok=True)

rng = random.Random(int(P["seed"]))
TOTAL_H = P["height"]
SINK = 0.03
SHARP_FOLIAGE = math.radians(32)   # edges sharper than this stay crisp (rims, petal valleys, ridges)
SHARP_CROWN = math.radians(75)     # the crown cap rounds off fully; its rim is still far sharper
SHARP_BARK = math.radians(70)      # 6-sided trunk is 60 deg per side, so it shades round

# ---------------------------------------------------------------------------------------------
# Palette (64 x 64). Left half: vertical foliage gradient, sampled by v (linear filtering).
# Right half: 16 px bark swatches (pure down to the 4x4 mip level, so no bleeding in Godot).
# Row 0 of the array is the bottom of the image (v = 0).
# ---------------------------------------------------------------------------------------------
PW = 64


def hexc(h: str):
    return np.array([int(h[i:i + 2], 16) / 255.0 for i in (1, 3, 5)], np.float32)


GRAD = [(0.00, "#1b6428"), (0.20, "#2a8c34"), (0.45, "#3cb83e"), (0.70, "#5acd48"), (0.86, "#80dc54"),
        (1.00, "#a8e866")]
palette = np.zeros((PW, PW, 4), np.float32)
palette[..., 3] = 1.0
for row in range(PW):
    t = row / (PW - 1)
    for (t0, c0), (t1, c1) in zip(GRAD, GRAD[1:]):
        if t0 <= t <= t1:
            f = (t - t0) / (t1 - t0)
            palette[row, 0:32, :3] = hexc(c0) * (1 - f) + hexc(c1) * f
            break
BARK = {"bark_dark": ("#a44c2c", 0), "bark": ("#c8623a", 1), "bark_light": ("#d97a4c", 2)}
SW_UV = {}
for key, (hx, cy) in BARK.items():
    palette[cy * 16:(cy + 1) * 16, 32:64, :3] = hexc(hx)
    SW_UV[key] = (48 / PW, (cy * 16 + 8) / PW)
palette[48:64, 32:64, :3] = hexc("#c8623a")

img = bpy.data.images.new("tree_palette", PW, PW, alpha=False)
img.pixels.foreach_set(palette.ravel())
img.filepath_raw = os.path.join(OUT_DIR, "tree_palette.png")
img.file_format = "PNG"
img.save()
img.pack()


def green_uv(t: float):
    t = min(max(t, 0.0), 1.0)
    return (16 / PW, (1.5 + t * (PW - 3)) / PW)


# ---------------------------------------------------------------------------------------------
# Tier layout from the parameters
# ---------------------------------------------------------------------------------------------
LEAN_DIR = rng.uniform(0, TAU)
LEAN = P["lean"] * rng.uniform(0.85, 1.15)
WIGGLE = rng.uniform(0.04, 0.07) * min(1.0, TOTAL_H / 4.0)
n_t = int(P["tiers"])
R_MAX = P["width"] / 2 / 1.02
CROWN_H = 0.255 * TOTAL_H
z_first = P["bare"]
z_crown = TOTAL_H - CROWN_H * 0.94
TIERS = []   # (rim z, radius, height, lobes, teeth per lobe, droop)
for i in range(n_t):
    x = i / (n_t - 1)
    z = z_first + (z_crown - z_first) * x * (1.12 - 0.12 * x)
    R = R_MAX * (1 - 0.47 * x - 0.05 * x * x)
    TIERS.append([z, R, 0.0, 6 if i < n_t - 1 else 5, 3 if R > 0.95 else 2, 0.07 * R + 0.012])
# Lower tier height: keep the cone slope (~1.4 x radius) but make it tall enough to tuck well up inside
# the next tier; its hidden apex must stay narrower than the tier above, or it pokes through.
for i in range(n_t - 1):
    TIERS[i][2] = max(1.4 * TIERS[i][1], 1.3 * (TIERS[i + 1][0] - TIERS[i][0]))
TIERS[-1][2] = CROWN_H
TIERS[-1][1] = max(TIERS[-1][1], 0.70 * TIERS[-2][1])   # crown must be broad enough to cap the tier below
TRUNK_TOP = TIERS[min(n_t - 1, n_t // 2)][0] + 0.15


def spine(z: float) -> Vector:
    """Trunk centre line at height z: a gentle lean plus a small S wiggle."""
    t = max(z, 0.0) / TOTAL_H
    side = Vector((math.cos(LEAN_DIR), math.sin(LEAN_DIR), 0))
    perp = Vector((-side.y, side.x, 0))
    return side * (LEAN * t ** P["lean_pow"]) + perp * (WIGGLE * math.sin(t * math.pi * 1.3)) + Vector((0, 0, z))


def new_bm():
    bm = bmesh.new()
    bm.loops.layers.uv.new("UVMap")
    return bm


def finish(bm, sharp_angle):
    """Smooth faces; edges whose faces meet at more than sharp_angle (or open edges) stay hard."""
    bm.normal_update()
    for f in bm.faces:
        f.smooth = True
    for e in bm.edges:
        e.smooth = e.is_manifold and e.calc_face_angle(math.pi) <= sharp_angle


def paint_swatch(bm, pick):
    uv = bm.loops.layers.uv.active
    bm.normal_update()
    for f in bm.faces:
        key = pick(f)
        for lp in f.loops:
            lp[uv].uv = SW_UV[key]


def zipper(bm, ring_a, ring_b):
    """Triangulate the band between two closed rings of (vert, angle) with different vertex counts."""
    s = ring_a[0][1]
    A = sorted(((v, (a - s) % TAU) for v, a in ring_a), key=lambda p: p[1])
    B = sorted(((v, (a - s) % TAU) for v, a in ring_b), key=lambda p: p[1])
    ang_a = [a for _, a in A] + [A[0][1] + TAU]
    ang_b = [a for _, a in B] + [B[0][1] + TAU]
    va = [v for v, _ in A] + [A[0][0]]
    vb = [v for v, _ in B] + [B[0][0]]
    i = j = 0
    while i < len(A) or j < len(B):
        if j >= len(B) or (i < len(A) and ang_a[i + 1] <= ang_b[j + 1]):
            bm.faces.new((va[i], va[i + 1], vb[j]))
            i += 1
        else:
            bm.faces.new((va[i], vb[j + 1], vb[j]))
            j += 1


# ---------------------------------------------------------------------------------------------
# Foliage tier: a chunky, bulging few-sided cone with a short scalloped rim
# ---------------------------------------------------------------------------------------------
def make_tier(base: Vector, R: float, h: float, N: int, T: int, droop: float, crown: bool):
    bm = new_bm()
    rot = rng.uniform(0, TAU)
    tilt_axis = Vector((rng.uniform(-1, 1), rng.uniform(-1, 1), 0)).normalized()
    tilt = math.radians(rng.uniform(3, 7))
    sx, sy = rng.uniform(0.95, 1.05), rng.uniform(0.95, 1.05)
    M = Matrix.Translation(base) @ Matrix.Rotation(tilt, 4, tilt_axis) @ Matrix.Rotation(rot, 4, "Z") \
        @ Matrix.Diagonal((sx, sy, 1, 1))
    Minv = M.inverted()

    def ring(count, r, z, phase=0.0, rj=0.04, zj=0.03, aj=0.15):
        out = []
        for k in range(count):
            a = (k + phase + rng.uniform(-aj, aj)) * TAU / count
            rr = r * rng.uniform(1 - rj, 1 + rj)
            zz = z + h * rng.uniform(-zj, zj)
            out.append((bm.verts.new(M @ Vector((rr * math.cos(a), rr * math.sin(a), zz))), a))
        return out

    # Rim: per lobe a big corner tooth and (T-1) smaller ones, notches between. Above every tooth sits a
    # shoulder vertex, so each tooth is a short drooping scallop with a shallow valley to the next one.
    rim, shoulder = [], []
    n_rim = N * T * 2
    for k in range(n_rim):
        a = (k + rng.uniform(-0.15, 0.15)) * TAU / n_rim
        tooth = k // 2
        if k % 2 == 0:
            big = tooth % T == 0
            r = R * (rng.uniform(0.99, 1.03) if big else rng.uniform(0.95, 0.98))
            z = -droop * (rng.uniform(0.8, 1.1) if big else rng.uniform(0.5, 0.7))
            rs = R * (0.92 if big else 0.90) * rng.uniform(0.98, 1.02)
            zs = h * rng.uniform(0.10, 0.12)
            shoulder.append((bm.verts.new(M @ Vector((rs * math.cos(a), rs * math.sin(a), zs))), a))
            # Blunt tip: two close vertices instead of one point, so the tooth reads as a soft scallop.
            w = 0.28 * TAU / n_rim
            for da, dz in ((-w, rng.uniform(0.0, 0.15)), (w, rng.uniform(0.0, 0.15))):
                rim.append((bm.verts.new(M @ Vector((r * math.cos(a + da), r * math.sin(a + da),
                                                     z * (1 - dz)))), a + da))
            continue
        r = R * rng.uniform(0.90, 0.92)
        z = h * rng.uniform(0.0, 0.02)
        rim.append((bm.verts.new(M @ Vector((r * math.cos(a), r * math.sin(a), z))), a))

    if crown:   # fuller, blunter profile so the top reads as a rounded bullet, not a spike
        mid = ring(2 * N, R * 0.70, h * 0.40, phase=0.5, rj=0.03, zj=0.015)
    else:
        mid = ring(2 * N, R * 0.69, h * 0.42, phase=0.5, rj=0.06, zj=0.02)
    # Lower tiers: everything above the mid ring is hidden inside the next tier, so close with a fan.
    top = ring(N, R * 0.38, h * 0.78, phase=0.0, rj=0.05, zj=0.02) if crown else []
    apex = bm.verts.new(M @ Vector((0, 0, h * (0.94 if crown else 1.0))))
    hub = bm.verts.new(M @ Vector((0, 0, h * 0.18)))

    zipper(bm, rim, shoulder)
    zipper(bm, shoulder, mid)
    cap = top if crown else mid
    if crown:
        zipper(bm, mid, top)
    for k in range(len(cap)):
        bm.faces.new((cap[k][0], cap[(k + 1) % len(cap)][0], apex))
    for k in range(len(rim)):
        bm.faces.new((rim[(k + 1) % len(rim)][0], rim[k][0], hub))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    # Chamfer the horizontal ring edges of the body: extra roll-off that the smooth normals then blend.
    ring_of = {}
    for ri, rr in enumerate((shoulder, mid)):   # not the crown top ring: chamfering it pinches the tip
        for v, _ in rr:
            ring_of[v] = ri
    edges = [e for e in bm.edges
             if e.verts[0] in ring_of and ring_of.get(e.verts[0]) == ring_of.get(e.verts[1])]
    bmesh.ops.bevel(bm, geom=edges, offset=0.05 * R, offset_type="OFFSET", segments=1, profile=0.5,
                    affect="EDGES", clamp_overlap=True)
    finish(bm, SHARP_CROWN if crown else SHARP_FOLIAGE)

    # Colour: smooth gradient per corner. Undersides dark; on top it brightens from the rim up the tier
    # and from the lowest tier up to the yellow-green crown.
    uv = bm.loops.layers.uv.active
    for f in bm.faces:
        under = f.normal.z < -0.3
        for lp in f.loops:
            if under:
                lp[uv].uv = green_uv(0.05)
                continue
            co = lp.vert.co
            tl = (Minv @ co).z / h
            s = min(max((tl + 0.12) / 0.75, 0.0), 1.0)
            s = s * s * (3 - 2 * s)
            hf = min(max((co.z - P["bare"]) / (TOTAL_H - P["bare"]), 0.0), 1.0)
            lp[uv].uv = green_uv(0.24 + 0.30 * s + 0.44 * hf)
    return bm


# ---------------------------------------------------------------------------------------------
# Trunk: few-sided tube along the curved spine, flared and sunk at the base
# ---------------------------------------------------------------------------------------------
def make_trunk():
    bm = new_bm()
    S = 6
    k_r = 0.5 * TOTAL_H / 4.0 + 0.5 * P["width"] / 2.2
    b = P["bare"]
    rings_z = [-SINK, 0.06, 0.24, 0.55 * b, 0.95 * b,
               b + 0.5 * (TRUNK_TOP - b), b + 0.8 * (TRUNK_TOP - b), TRUNK_TOP]
    rings_r = [r * k_r for r in (0.22, 0.16, 0.13, 0.12, 0.11, 0.09, 0.07, 0.05)]
    twist = rng.uniform(0, TAU)
    rings = []
    for ri, (z, r) in enumerate(zip(rings_z, rings_r)):
        c = spine(z)
        ring = []
        for k in range(S):
            a = twist + k * TAU / S + ri * 0.12
            rr = r
            if ri == 0:
                rr *= 1.25 if k % 2 == 0 else 0.92   # root bumps
            elif ri == 1:
                rr *= 1.1 if k % 2 == 0 else 0.95
            rr *= rng.uniform(0.95, 1.05)
            ring.append(bm.verts.new(c + Vector((rr * math.cos(a), rr * math.sin(a), 0))))
        rings.append(ring)
    for a_ring, b_ring in zip(rings, rings[1:]):
        for k in range(S):
            bm.faces.new((a_ring[k], a_ring[(k + 1) % S], b_ring[(k + 1) % S], b_ring[k]))
    bm.faces.new(list(reversed(rings[0])))
    bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    paint_swatch(bm, lambda f: "bark_dark" if f.calc_center_median().z < 0.07 else "bark")
    finish(bm, SHARP_BARK)
    return bm


def make_branch(z0: float, ang: float, length: float, rise: float):
    """A short stubby branch off the bare trunk that bends upward (like the reference's twigs)."""
    bm = new_bm()
    S = 5
    out = Vector((math.cos(ang), math.sin(ang), 0))
    c0 = spine(z0)
    pts = [c0 - out * 0.02 + Vector((0, 0, -0.03)),
           c0 + out * length * 0.6 + Vector((0, 0, rise * 0.35)),
           c0 + out * length + Vector((0, 0, rise))]
    radii = [0.045, 0.036, 0.026]
    rings = []
    for i, (p, r) in enumerate(zip(pts, radii)):
        d = (pts[min(i + 1, 2)] - pts[max(i - 1, 0)]).normalized()
        side = d.cross(Vector((0, 0, 1))).normalized()
        other = side.cross(d).normalized()
        rings.append([bm.verts.new(p + (side * math.cos(k * TAU / S) + other * math.sin(k * TAU / S)) * r)
                      for k in range(S)])
    for a_ring, b_ring in zip(rings, rings[1:]):
        for k in range(S):
            bm.faces.new((a_ring[k], a_ring[(k + 1) % S], b_ring[(k + 1) % S], b_ring[k]))
    bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    paint_swatch(bm, lambda f: "bark")
    finish(bm, SHARP_BARK)
    return bm


# ---------------------------------------------------------------------------------------------
# Assemble
# ---------------------------------------------------------------------------------------------
PARTS = [make_trunk()]
b_ang = rng.uniform(0, TAU)
bare_tip = P["bare"] - TIERS[0][5]
k_b = min(1.0, 0.5 * TOTAL_H / 4.0 + 0.5 * P["width"] / 2.2)
PARTS.append(make_branch(bare_tip * 0.62, b_ang, 0.30 * k_b, 0.20 * k_b))
PARTS.append(make_branch(bare_tip * 0.86, b_ang + math.pi + rng.uniform(-0.5, 0.5), 0.24 * k_b, 0.16 * k_b))
for ti, (z, R, h, N, T, droop) in enumerate(TIERS):
    PARTS.append(make_tier(spine(z), R, h, N, T, droop, crown=ti == len(TIERS) - 1))

final = bmesh.new()
for bm in PARTS:
    tmp = bpy.data.meshes.new("tmp")
    bm.to_mesh(tmp)
    final.from_mesh(tmp)
    bpy.data.meshes.remove(tmp)
    bm.free()

mesh = bpy.data.meshes.new(NAME)
final.to_mesh(mesh)
final.free()

mat = bpy.data.materials.new("TreeMat")
mat.use_nodes = True
nt = mat.node_tree
bsdf = nt.nodes.get("Principled BSDF")
tex = nt.nodes.new("ShaderNodeTexImage")
tex.image = img
tex.interpolation = "Linear"
nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
bsdf.inputs["Roughness"].default_value = 0.85
mesh.materials.append(mat)

tree = bpy.data.objects.new(NAME, mesh)
bpy.context.scene.collection.objects.link(tree)

tris = sum(len(p.vertices) - 2 for p in mesh.polygons)
xs = [v.co.x for v in mesh.vertices]
ys = [v.co.y for v in mesh.vertices]
zs = [v.co.z for v in mesh.vertices]
print(f"[tree] {NAME} params={P} verts={len(mesh.vertices)} tris={tris} "
      f"bbox x[{min(xs):.2f},{max(xs):.2f}] y[{min(ys):.2f},{max(ys):.2f}] z[{min(zs):.2f},{max(zs):.2f}] "
      f"size=({max(xs)-min(xs):.2f}, {max(ys)-min(ys):.2f}, {max(zs)-min(zs):.2f})")

# ---------------------------------------------------------------------------------------------
# Save + export (tree only)
# ---------------------------------------------------------------------------------------------
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT_DIR, f"{NAME}.blend"))
if os.path.exists(os.path.join(OUT_DIR, f"{NAME}.blend1")):
    os.remove(os.path.join(OUT_DIR, f"{NAME}.blend1"))
for ob in bpy.context.scene.objects:
    ob.select_set(ob == tree)
bpy.context.view_layer.objects.active = tree
GLB = os.path.join(OUT_DIR, f"{NAME}.glb")
bpy.ops.export_scene.gltf(filepath=GLB, export_format="GLB", use_selection=True)
print("[tree] exported ->", GLB)

# ---------------------------------------------------------------------------------------------
# Previews, rendered from the re-imported .glb (checks that split normals + palette survive export)
# ---------------------------------------------------------------------------------------------
if PREVIEW_DIR:
    os.makedirs(PREVIEW_DIR, exist_ok=True)
    bpy.data.objects.remove(tree)
    ob = import_glb(GLB)
    me = ob.data
    print(f"[tree] re-imported: verts={len(me.vertices)} polys={len(me.polygons)} "
          f"smooth={sum(p.use_smooth for p in me.polygons)} custom_normals={me.has_custom_normals}")
    scene, cam = setup_stage()
    H = TOTAL_H
    k = max(H, P["width"] * 1.75) / 4.0
    tgt = (0, 0, H * 0.49)
    pre = "" if P["full"] else f"{NAME}_"
    path = lambda n: os.path.join(PREVIEW_DIR, pre + n)
    shot(scene, cam, path("three_quarter.png"), (4.6 * k, -5.8 * k, H * 0.49 + 1.35 * k), tgt, warm=True)
    if P["full"]:
        shot(scene, cam, path("front.png"), (0, -7.6 * k, H * 0.5), tgt)
    shot(scene, cam, path("side.png"), (7.6 * k, 0, H * 0.5), tgt)
    if P["full"]:
        shot(scene, cam, path("top.png"), (0, -0.001, H + 3.5 * k), (0, 0, 0), (800, 800))
        add_capsule(-1.7)
        add_ground(-0.6, 0, 3.2)
        shot(scene, cam, path("scale.png"), (2.6, -8.0, 2.4), (-0.6, 0, 1.8), (900, 900), warm=True)
print("[tree] done ->", OUT_DIR)
