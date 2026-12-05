"""Build large stylized low-poly rock formations (4 x 3 m footprint, ~2.4 m tall) in Blender.

Run (from the repo root, through the wrapper; Blender 5.x):
    bash wip/run_blender.sh --python scripts/blender/build_rock_big_4x3.py -- [<name> ...] [key=value ...]

    <name>      rock_big_4x3_01 (stepped strata, off-centre high point) and/or
                rock_big_4x3_02 (two peaks with a saddle). Default: both.
                Any other name rock_big_4x3_NN uses layout/seed from key=value.
    key=value   out=<dir>       default assets/models/terrain/rock_big
                prev=<dir>|-    default <out>/previews ("-" skips previews)
                check=<dir>|-   plan-view footprint check renders (default wip/rock_big_4x3, "-" skips)
                seed=<int>      override the variant's seed (each seed = a different reproducible rock)
                layout=strata|saddle   override the variant's layout
                size=<x>,<y>,<z>       target footprint X, Y and height in metres (default 4,3,2.4)
                samples=<int>   Cycles samples for previews (default 32)

Writes into <out>:
    <name>.glb      one mesh, one material, tiny embedded palette PNG (the approved 9-step grey ramp)
    <name>.blend    editable source (palette packed)
    rock_big_4x3_palette.png   the 36x4 ramp, identical colour values to rock/rock_palette.png
and into <prev>: <name>_three_quarter.png, <name>_game.png (55 deg down), <name>_scale.png
(next to the approved rock_01.glb and a 1.7 m capsule).

Look: same chunks as the approved rocks (scripts/blender/build_rock.py): jittered, tapered, chamfered
boxes, flat shaded, light tops / dark undersides. The chamfer is capped in absolute metres (a few cm to
~10 cm, like on the 1.5 m rocks), so the big blocks read as big instead of a scaled-up rock_01.
Conventions: 1 unit = 1 m, Z up, origin at the bottom centre, base sunk 2.5 cm below z = 0.
"""
import math
import os
import random
import sys

import bmesh
import bpy
from mathutils import Euler, Matrix, Vector

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
SINK = 0.025
CHAMFER_MAX = 0.10      # absolute cap on chunk bevels (metres)

VARIANTS = {
    "rock_big_4x3_01": dict(layout="strata", seed=11),
    "rock_big_4x3_02": dict(layout="saddle", seed=7),
}

names = [a for a in argv if "=" not in a] or list(VARIANTS)
kv = dict(a.split("=", 1) for a in argv if "=" in a)
OUT_DIR = os.path.abspath(kv.get("out", os.path.join(REPO, "assets", "models", "terrain", "rock_big")))
PREV_DIR = kv.get("prev", os.path.join(OUT_DIR, "previews"))
PREV_DIR = None if PREV_DIR == "-" else os.path.abspath(PREV_DIR)
CHECK_DIR = kv.get("check", os.path.join(REPO, "wip", "rock_big_4x3"))
CHECK_DIR = None if CHECK_DIR == "-" else os.path.abspath(CHECK_DIR)
TX, TY, TZ = (float(v) for v in kv.get("size", "4,3,2.4").split(","))
SAMPLES = int(kv.get("samples", 32))
ROCK_01 = os.path.join(REPO, "assets", "models", "terrain", "rock", "rock_01.glb")
PALETTE = "rock_big_4x3_palette"
os.makedirs(OUT_DIR, exist_ok=True)


def deg(a):
    return math.radians(a)


rng = random.Random(1)


def r(a: float, b: float) -> float:
    return rng.uniform(a, b)


# ---------------------------------------------------------------------------------------------
# Palette: the approved grey ramp (same values as build_rock.py / rock_palette.png)
# ---------------------------------------------------------------------------------------------
def hexc(h: str):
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


def shade_uv(i: int):
    i = max(0, min(len(RAMP) - 1, i))
    return ((i * SW + SW / 2) / PW, 0.5)


# ---------------------------------------------------------------------------------------------
# Chunk: jittered, tapered box with a chamfer (as in build_rock.py, chamfer capped in metres)
# ---------------------------------------------------------------------------------------------
def chunk(size, loc, yaw=0.0, tilt=(0.0, 0.0), taper=0.94, chamfer=0.2, jitter=0.03, drop=0.0,
          skew=0.06, segments=1, profile=0.5, ground=False, hidden_bottom=False, cmax=CHAMFER_MAX):
    """size = (sx, sy, sz) in metres, loc = bottom centre (world). yaw/tilt in degrees."""
    sx, sy, sz = size
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    m = min(sx, sy, sz)
    jm = min(m, 0.6)            # keep corner jitter / slant in the same absolute range as small rocks
    top_verts = []
    lean = Vector((r(-skew, skew) * min(sz, 0.8), r(-skew, skew) * min(sz, 0.8), 0.0))
    slant_x, slant_y = r(-0.1, 0.1), r(-0.1, 0.1)
    for v in bm.verts:
        x, y, z = v.co
        top = z > 0
        k = taper if top else 1.0
        v.co = Vector((x * sx * k, y * sy * k, (z + 0.5) * sz))
        v.co.x += r(-jitter, jitter) * jm * 2
        v.co.y += r(-jitter, jitter) * jm * 2
        if top:
            v.co += lean
            v.co.z += (slant_x * x + slant_y * y) * jm
            top_verts.append(v)
    if drop > 0:
        # knock one top corner down: a slanted broken-off facet
        v = rng.choice(top_verts)
        v.co.z -= drop * sz
        v.co.x *= 0.9
        v.co.y *= 0.9
    bmesh.ops.bevel(bm, geom=list(bm.verts) + list(bm.edges), offset=min(chamfer * m, cmax),
                    offset_type="OFFSET", segments=segments, profile=profile, affect="EDGES",
                    clamp_overlap=True)
    if ground or hidden_bottom:
        bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.normal.z < -0.95], context="FACES")
    rot = Euler((deg(tilt[0]), deg(tilt[1]), deg(yaw)), "XYZ").to_matrix().to_4x4()
    bmesh.ops.transform(bm, matrix=Matrix.Translation(Vector(loc)) @ rot, verts=bm.verts)
    return bm


G = -0.03   # bottom of ground chunks (sliced flat afterwards)


def big(size, loc, **kw):
    """Main strata block: 2-segment rounded chamfer, like rock_01's big chunks."""
    kw.setdefault("segments", 2)
    kw.setdefault("taper", 0.95)
    return chunk(size, loc, **kw)


def pebble(size, loc, s, **kw):
    kw.setdefault("taper", 0.86)
    kw.setdefault("chamfer", 0.24)
    kw.setdefault("ground", True)
    kw.setdefault("tilt", (r(6, 12), s * r(-10, 10)))
    kw.setdefault("yaw", r(0, 90))
    return chunk(size, loc, **kw)


# ---------------------------------------------------------------------------------------------
# Layouts, in metres. +x is towards `s` (mirrored per seed), -y is the front (camera side).
# ---------------------------------------------------------------------------------------------
def layout_strata(s):
    """Stepped strata: two long layered ground blocks; the layers dip so the formation steps up from
    the low `s` end over a medium step to an off-centre high point at the back of the other end.
    A low ledge in front, blocks leaning on both ends, small stones and pebbles at the foot."""
    c = []
    # -- body, left (-s) part: two strata layers, the upper one dipping towards +s
    a1 = r(0.52, 0.56)
    c.append(big((2.25, 1.66, a1), (-0.40 * s, 0.14, G), yaw=r(2, 5) * s, segments=1, chamfer=0.2,
                 ground=True))
    za2 = a1 - 0.03 - 0.09
    a2 = r(0.50, 0.54)
    c.append(big((2.08, 1.56, a2), (-0.36 * s, 0.20, za2), yaw=-r(2, 4) * s,
                 tilt=(r(-2, 2), s * r(3, 5)), drop=0.06, hidden_bottom=True))
    # -- body, right (+s) part: lower, also two layers
    b1 = r(0.44, 0.48)
    c.append(big((1.90, 1.58, b1), (0.98 * s, -0.16, G), yaw=-r(9, 12) * s, segments=1, chamfer=0.2,
                 ground=True))
    zb2 = b1 - 0.03 - 0.09
    b2 = r(0.40, 0.44)
    c.append(big((1.68, 1.38, b2), (0.92 * s, -0.10, zb2), yaw=-r(3, 6) * s,
                 tilt=(r(-2, 2), s * r(2, 4)), drop=0.1, hidden_bottom=True))
    # back-right block, fills the oblong behind the right part
    c.append(chunk((1.06, 0.88, r(0.78, 0.84)), (0.62 * s, 0.70, G), yaw=r(8, 14) * s,
                   tilt=(r(2, 4), s * r(2, 4)), drop=0.14, chamfer=0.2, ground=True))
    # low ledge along the front-left (a top surface the 55 deg camera sees)
    c.append(chunk((1.36, 0.82, r(0.40, 0.44)), (-0.62 * s, -0.84, G), yaw=-r(6, 10) * s,
                   tilt=(r(-4, -2), s * r(-2, 2)), drop=0.15, ground=True))
    # front-right foot block
    c.append(chunk((0.80, 0.68, r(0.46, 0.52)), (0.72 * s, -1.00, G), yaw=r(24, 34) * s,
                   tilt=(r(-6, -3), -s * r(3, 6)), drop=0.18, ground=True))
    # blocks leaning on both ends
    c.append(chunk((0.70, 0.88, r(1.30, 1.38)), (-1.64 * s, -0.08, G), yaw=r(-8, -2) * s,
                   tilt=(r(-3, 3), s * r(10, 14)), drop=0.14, taper=0.86, ground=True))
    c.append(chunk((0.64, 1.00, r(0.98, 1.04)), (1.80 * s, 0.08, G), yaw=r(6, 12) * s,
                   tilt=(r(-3, 3), -s * r(11, 15)), drop=0.14, taper=0.9, ground=True))
    # -- upper layers: medium step on the right, big block and summit on the left-back
    zf = zb2 + b2 - 0.08
    c.append(chunk((1.08, 0.92, r(0.52, 0.58)), (0.80 * s, 0.10, zf), yaw=-r(18, 26) * s,
                   tilt=(r(-3, 3), s * r(3, 6)), drop=0.16, chamfer=0.2, hidden_bottom=True))
    zc = za2 + a2 - 0.09
    cc = r(0.72, 0.76)
    c.append(big((1.75, 1.36, cc), (-0.55 * s, 0.36, zc), yaw=r(6, 10) * s,
                 tilt=(r(-2, 2), s * r(4, 7)), drop=0.1, hidden_bottom=True))
    zd = zc + cc - 0.10
    dh = r(0.60, 0.66)
    c.append(chunk((1.10, 0.92, dh), (-0.92 * s, 0.46, zd), yaw=-r(12, 18) * s,
                   tilt=(r(2, 5), s * r(8, 11)), drop=0.2, chamfer=0.2, segments=2, taper=0.92,
                   hidden_bottom=True))
    c.append(chunk((0.56, 0.50, r(0.30, 0.34)), (-1.04 * s, 0.50, zd + dh - 0.10), yaw=r(30, 45),
                   tilt=(r(-6, 6), s * r(10, 14)), chamfer=0.22, taper=0.86, hidden_bottom=True))
    # small block on the front ledge, against the body
    c.append(chunk((0.55, 0.46, r(0.32, 0.36)), (-1.05 * s, -0.68, 0.34), yaw=r(25, 40) * s,
                   tilt=(r(-6, -2), s * r(4, 8)), chamfer=0.22, taper=0.9, drop=0.1, hidden_bottom=True))
    # -- scree: small stones and pebbles at the foot (mostly on the camera side)
    c.append(pebble((0.44, 0.38, 0.30), (-0.02 * s, -1.26, G), s))
    c.append(pebble((0.24, 0.21, 0.17), (0.34 * s, -1.42, G), s))
    c.append(pebble((0.30, 0.26, 0.22), (1.42 * s, -0.84, G), s))
    c.append(pebble((0.21, 0.19, 0.15), (-1.52 * s, -0.92, G), s))
    c.append(pebble((0.34, 0.30, 0.25), (-1.30 * s, 0.92, G), s))
    c.append(pebble((0.24, 0.22, 0.17), (1.55 * s, 0.92, G), s))
    return c


def layout_saddle(s):
    """Two peaks with a saddle: a tall layered mass at the -s end, a lower one at the +s end, joined
    by a low saddle; tilted summit blocks (no knobs), a long front ledge, a slab leaning on the
    front of the tall mass, a block leaning on the low end, scree at the foot."""
    c = []
    # -- tall mass (-s end): three strata layers and a wide, sloping summit slab (no knob)
    l1 = r(0.68, 0.72)
    c.append(big((1.45, 1.62, l1), (-0.98 * s, 0.14, G), yaw=r(4, 8) * s, segments=1, chamfer=0.2,
                 ground=True))
    z = l1 - 0.03 - 0.09
    l2 = r(0.64, 0.68)
    c.append(big((1.36, 1.50, l2), (-0.98 * s, 0.20, z), yaw=-r(4, 7) * s,
                 tilt=(r(-2, 2), -s * r(2, 4)), drop=0.06, hidden_bottom=True))
    z += l2 - 0.09
    l3 = r(0.66, 0.70)
    c.append(chunk((1.16, 1.25, l3), (-1.02 * s, 0.28, z), yaw=-r(12, 16) * s,
                   tilt=(r(-3, 3), -s * r(3, 5)), drop=0.12, chamfer=0.2, segments=2, hidden_bottom=True))
    z += l3 - 0.10
    c.append(chunk((1.22, 1.04, r(0.42, 0.46)), (-1.08 * s, 0.34, z), yaw=r(16, 24) * s,
                   tilt=(r(2, 4), -s * r(8, 10)), drop=0.25, chamfer=0.2, taper=0.86, hidden_bottom=True))
    # block leaning in against the tall end
    c.append(chunk((0.62, 0.95, r(1.12, 1.18)), (-1.80 * s, 0.05, G), yaw=r(-8, -2) * s,
                   tilt=(r(-3, 3), s * r(10, 13)), drop=0.14, taper=0.88, ground=True))
    # -- low mass (+s end): two layers and a sloping peak slab
    r1 = r(0.50, 0.54)
    c.append(big((1.38, 1.55, r1), (1.00 * s, 0.04, G), yaw=-r(8, 12) * s, segments=1, chamfer=0.2,
                 ground=True))
    z = r1 - 0.03 - 0.09
    r2 = r(0.48, 0.52)
    c.append(big((1.20, 1.36, r2), (0.98 * s, 0.14, z), yaw=r(4, 8) * s,
                 tilt=(r(-2, 2), s * r(2, 4)), drop=0.1, hidden_bottom=True))
    z += r2 - 0.09
    r3 = r(0.38, 0.42)
    c.append(chunk((1.16, 1.04, r3), (1.02 * s, 0.24, z), yaw=r(16, 24) * s,
                   tilt=(r(-4, -2), s * r(7, 9)), drop=0.22, chamfer=0.2, taper=0.86, hidden_bottom=True))
    # -- saddle between them, low and flat-topped
    sh = r(0.58, 0.64)
    c.append(big((1.30, 1.68, sh), (0.02, 0.30, G), yaw=r(12, 18) * s, segments=1, chamfer=0.2, drop=0.1,
                 ground=True))
    c.append(chunk((0.98, 1.14, r(0.28, 0.32)), (0.05 * s, 0.40, sh - 0.03 - 0.07), yaw=-r(16, 24) * s,
                   tilt=(r(-3, 3), s * r(-3, 3)), chamfer=0.22, taper=0.9, drop=0.12, hidden_bottom=True))
    # long low front ledge across the saddle, a small block on it
    c.append(chunk((1.80, 0.82, r(0.40, 0.44)), (0.25 * s, -0.92, G), yaw=-r(3, 7) * s,
                   tilt=(r(-4, -2), s * r(-2, 2)), drop=0.15, ground=True))
    c.append(chunk((0.50, 0.42, r(0.28, 0.32)), (0.70 * s, -0.80, 0.33), yaw=r(25, 40) * s,
                   tilt=(r(-6, -2), -s * r(4, 8)), chamfer=0.22, taper=0.9, drop=0.1, hidden_bottom=True))
    # back filler behind the saddle (no bay at the back)
    c.append(chunk((1.20, 0.78, r(0.62, 0.68)), (0.08 * s, 1.10, G), yaw=r(6, 12) * s,
                   tilt=(r(3, 6), s * r(-3, 3)), drop=0.15, ground=True))
    # slab leaning back against the front of the tall mass
    c.append(chunk((0.95, 0.50, r(1.12, 1.18)), (-0.95 * s, -0.86, G), yaw=-r(4, 9) * s,
                   tilt=(-r(10, 14), s * r(-3, 3)), drop=0.16, taper=0.9, ground=True))
    # block leaning on the low end
    c.append(chunk((0.60, 0.98, r(0.86, 0.92)), (1.80 * s, -0.02, G), yaw=r(4, 10) * s,
                   tilt=(r(-3, 3), -s * r(11, 15)), drop=0.14, taper=0.9, ground=True))
    # -- scree
    c.append(pebble((0.40, 0.34, 0.28), (-0.38 * s, -1.30, G), s))
    c.append(pebble((0.22, 0.20, 0.16), (-0.05 * s, -1.44, G), s))
    c.append(pebble((0.32, 0.28, 0.24), (1.30 * s, -0.96, G), s))
    c.append(pebble((0.24, 0.21, 0.17), (-1.62 * s, -0.62, G), s))
    c.append(pebble((0.30, 0.27, 0.22), (-1.45 * s, 1.00, G), s))
    c.append(pebble((0.22, 0.19, 0.15), (1.62 * s, 0.98, G), s))
    return c


LAYOUTS = dict(strata=layout_strata, saddle=layout_saddle)


# ---------------------------------------------------------------------------------------------
# Preview helpers (Cycles CPU, dark #111 background, soft key + fill; as build_rock.py)
# ---------------------------------------------------------------------------------------------
def setup_preview_scene(ground_size=30.0, res=(800, 600)):
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = SAMPLES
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
    out = wn.nodes["World Output"]
    wn.links.new(lp.outputs["Is Camera Ray"], mix.inputs[0])
    wn.links.new(bg.outputs[0], mix.inputs[1])
    wn.links.new(bg_cam.outputs[0], mix.inputs[2])
    wn.links.new(mix.outputs[0], out.inputs[0])
    scene.world = world
    key = bpy.data.objects.new("Key", bpy.data.lights.new("Key", "SUN"))
    key.data.energy = 2.8
    key.data.angle = math.radians(12)
    key.rotation_euler = Euler((math.radians(32), math.radians(-8), math.radians(-40)))
    scene.collection.objects.link(key)
    fill = bpy.data.objects.new("Fill", bpy.data.lights.new("Fill", "SUN"))
    fill.data.energy = 0.8
    fill.data.use_shadow = False
    fill.rotation_euler = Euler((math.radians(60), math.radians(0), math.radians(140)))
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
    """1.7 m grey capsule (preview only)."""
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


def add_outline(lx, ly, z=0.003, w=0.03):
    """Thin red stadium (capsule plan) outline lx x ly: the collision shape, check renders only."""
    rad = ly / 2
    half = lx / 2 - rad
    pts = []
    for i in range(17):
        a = -math.pi / 2 + math.pi * i / 16
        pts.append((half + rad * math.cos(a), rad * math.sin(a)))
    for i in range(17):
        a = math.pi / 2 + math.pi * i / 16
        pts.append((-half + rad * math.cos(a), rad * math.sin(a)))
    bm = bmesh.new()
    n = len(pts)
    outer, inner = [], []
    for (x, y) in pts:
        # offset along the radial direction of the nearest end-cap centre
        cxp = half if x > 0 else -half
        dv = Vector((x - cxp, y))
        dv.normalize()
        outer.append(bm.verts.new((x + dv.x * w, y + dv.y * w, z)))
        inner.append(bm.verts.new((x - dv.x * w, y - dv.y * w, z)))
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((outer[i], outer[j], inner[j], inner[i]))
    me = bpy.data.meshes.new("Outline")
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new("Outline", me)
    mat = bpy.data.materials.new("OutlineMat")
    mat.use_nodes = True
    nt = mat.node_tree
    em = nt.nodes.new("ShaderNodeEmission")
    em.inputs[0].default_value = (1.0, 0.1, 0.05, 1)
    em.inputs[1].default_value = 3.0
    nt.links.new(em.outputs[0], nt.nodes["Material Output"].inputs[0])
    me.materials.append(mat)
    bpy.context.scene.collection.objects.link(ob)
    return ob


def import_glb(path):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    return [o for o in bpy.data.objects if o not in before]


# ---------------------------------------------------------------------------------------------
# Build one variant
# ---------------------------------------------------------------------------------------------
def build(name):
    global rng
    cfg = dict(VARIANTS.get(name, dict(layout="strata", seed=1)))
    if "seed" in kv:
        cfg["seed"] = int(kv["seed"])
    if "layout" in kv:
        cfg["layout"] = kv["layout"]
    rng = random.Random(cfg["seed"])
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.preferences.filepaths.save_version = 0   # no .blend1 backups
    palette = make_palette()

    side = rng.choice((-1, 1))
    chunks = LAYOUTS[cfg["layout"]](side)
    final = bmesh.new()
    for bm in chunks:
        tmp = bpy.data.meshes.new("tmp")
        bm.to_mesh(tmp)
        final.from_mesh(tmp)
        bpy.data.meshes.remove(tmp)
        bm.free()
    # slice the rounded bottoms off the ground chunks: bedded in the soil
    bmesh.ops.bisect_plane(final, geom=list(final.verts) + list(final.edges) + list(final.faces),
                           plane_co=Vector((0, 0, 0.04)), plane_no=Vector((0, 0, 1)), clear_inner=True)
    bmesh.ops.remove_doubles(final, verts=final.verts, dist=0.0005)
    xs = [v.co.x for v in final.verts]
    ys = [v.co.y for v in final.verts]
    zs = [v.co.z for v in final.verts]
    cx, cy = (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2
    kx = TX / (max(xs) - min(xs))
    ky = TY / (max(ys) - min(ys))
    kz = (TZ + SINK) / (max(zs) - min(zs))
    for v in final.verts:
        v.co = Vector(((v.co.x - cx) * kx, (v.co.y - cy) * ky, (v.co.z - min(zs)) * kz - SINK))
    bmesh.ops.recalc_face_normals(final, faces=final.faces)

    top_z = max(v.co.z for v in final.verts)
    uv = final.loops.layers.uv.new("UVMap")
    for f in final.faces:
        n = f.normal
        h = (f.calc_center_median().z + SINK) / top_z
        s_ = 3.8 + 4.2 * n.z
        s_ += 1.4 * (h - 0.5)
        i = int(round(s_))
        for loop in f.loops:
            loop[uv].uv = shade_uv(i)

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
    rock = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(rock)

    tris = sum(len(p.vertices) - 2 for p in mesh.polygons)
    print(f"[rock_big] {name} layout={cfg['layout']} seed={cfg['seed']} side={side} chunks={len(chunks)} "
          f"tris={tris} raw->target k=({kx:.3f}, {ky:.3f}, {kz:.3f})")

    blend = os.path.join(OUT_DIR, f"{name}.blend")
    glb = os.path.join(OUT_DIR, f"{name}.glb")
    bpy.ops.wm.save_as_mainfile(filepath=blend)
    bpy.ops.object.select_all(action="DESELECT")
    rock.select_set(True)
    bpy.context.view_layer.objects.active = rock
    bpy.ops.export_scene.gltf(filepath=glb, export_format="GLB", export_apply=True, use_selection=True)
    b1 = blend + "1"
    if os.path.exists(b1):
        os.remove(b1)

    # re-import check: one mesh, one material, embedded palette, size and tris
    bpy.data.objects.remove(rock)
    objs = import_glb(glb)
    meshes = [o for o in objs if o.type == "MESH"]
    ob = meshes[0]
    me = ob.data
    vs = [ob.matrix_world @ v.co for v in me.vertices]
    mn = Vector((min(v[i] for v in vs) for i in range(3)))
    mx = Vector((max(v[i] for v in vs) for i in range(3)))
    rt = sum(len(p.vertices) - 2 for p in me.polygons)
    imgs = {n.image.name for m in me.materials for n in m.node_tree.nodes if n.type == "TEX_IMAGE" and n.image}
    print(f"[rock_big] reimport {name}: objects={len(objs)} meshes={len(meshes)} mats={len(me.materials)} "
          f"images={sorted(imgs)} tris={rt} min=({mn.x:.3f},{mn.y:.3f},{mn.z:.3f}) "
          f"max=({mx.x:.3f},{mx.y:.3f},{mx.z:.3f}) size=({mx.x - mn.x:.3f},{mx.y - mn.y:.3f},{mx.z - mn.z:.3f})")

    if not (PREV_DIR or CHECK_DIR):
        return
    scene, cam = setup_preview_scene()
    t = Vector((0, 0, 0.85))
    if PREV_DIR:
        os.makedirs(PREV_DIR, exist_ok=True)
        render_to(scene, cam, os.path.join(PREV_DIR, f"{name}_three_quarter.png"),
                  t + Vector((2.0, -2.6, 1.5)).normalized() * 10.5, t)
        e = deg(55)
        render_to(scene, cam, os.path.join(PREV_DIR, f"{name}_game.png"),
                  t + Vector((0, -math.cos(e), math.sin(e))) * 11.0, t)
    if CHECK_DIR:
        os.makedirs(CHECK_DIR, exist_ok=True)
        outline = add_outline(TX, TY)
        cam.data.type = "ORTHO"
        cam.data.ortho_scale = 5.0
        render_to(scene, cam, os.path.join(CHECK_DIR, f"{name}_top.png"), (0, -0.001, 12), (0, 0, 0))
        cam.data.type = "PERSP"
        bpy.data.objects.remove(outline)
        # the rock can be turned 180 degrees: check the back at the game angle too
        e = deg(55)
        render_to(scene, cam, os.path.join(CHECK_DIR, f"{name}_game_back.png"),
                  t + Vector((0, math.cos(e), math.sin(e))) * 11.0, t)
    if PREV_DIR:
        ref = [o for o in import_glb(ROCK_01) if o.type == "MESH"]
        for o in ref:
            o.location = (3.25, 0.35, 0)
        add_capsule((-2.65, -0.45, 0))
        t2 = Vector((0.25, 0, 0.9))
        render_to(scene, cam, os.path.join(PREV_DIR, f"{name}_scale.png"),
                  t2 + Vector((0.9, -3.0, 1.05)).normalized() * 13.0, t2)


for nm in names:
    build(nm)
print("[rock_big] done")
