"""Build stylized low-poly terrain hills (grass-topped rock plateaus) procedurally in Blender.

Run (Blender 5.2) from Git Bash in the repo root, through the shared wrapper (temp on D:, queued):
    bash wip/run_blender.sh --python scripts/blender/build_hill.py -- <out_dir> [<preview_dir>] [<seed>] [<name>] [key=value ...]
    bash wip/run_blender.sh --python scripts/blender/build_hill.py -- lineup <hill_dir> <rock_glb> <out_png>

    <preview_dir>  "-" to skip previews
    <seed>         integer, default 1 (each seed is a different, reproducible hill)
    <name>         file stem, default hill_01. hill_01 .. hill_03 pick their layout from PRESETS;
                   key=value arguments override single preset numbers (height, square, wobble, ...).

Examples (from the repo root, out = assets/models/terrain/hill, prev = assets/models/terrain/hill/previews):
    ... -- out prev 1 hill_01        single plateau, 4.0 m across, 2.0 m tall
    ... -- out prev 2 hill_02        main plateau + raised grass step, 2.6 m tall
    ... -- out prev 3 hill_03        low, wide, irregular plateau, 1.4 m tall
    ... -- lineup out assets/models/terrain/rock/rock_01.glb prev/lineup.png

Writes into <out_dir>:
    <name>.glb        one mesh, one material, tiny embedded palette PNG (what the Godot screen imports)
    <name>.blend      editable source (palette packed)
    hill_palette.png  the 52x4 palette: the rocks' 9-step grey ramp + 4 grass greens (also embedded in the glb)
and, with a preview dir, <name>_three_quarter.png and <name>_game.png (55 degrees down, as in the game),
rendered from the re-imported glb.

Look: a ring of blocky, chamfered, flat-shaded rock blocks in 2-3 staggered strata (the same grey ramp and
shading rule as build_rock.py, so hills and rocks match), capped by a thick, smooth-shaded, bright green grass
slab with a soft rounded rim that overhangs the rock like icing.
Conventions: 1 unit = 1 m, Z up, origin at the bottom centre, base sunk 2.5 cm below z = 0. The footprint is a
rounded, slightly irregular blob whose bounding box is 4.0 m on its long side (Godot scales the model so that
side equals the 2 m-radius collision circle's diameter).
"""
import math
import os
import random
import sys

import bmesh
import bpy
from mathutils import Euler, Matrix, Vector

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
SINK = 0.025          # how far the base goes below z = 0
TAU = 2 * math.pi
WIDTH = 4.0           # bounding box long side, metres

# strata: (height share, radius scale, block count). The rock band is split by share; strata get narrower
# towards the top by the radius scale. step: the raised grass-topped terrace of hill_02.
PRESETS = {
    "hill_01": dict(height=2.0, slab=0.32, square=3.4, wobble=0.05, grass_n=22, boulders=2,
                    strata=[(0.38, 1.00, 8), (0.34, 0.965, 7), (0.28, 0.94, 6)], step=None),
    "hill_02": dict(height=1.7, slab=0.30, square=3.2, wobble=0.05, grass_n=20, boulders=0,
                    strata=[(0.36, 1.00, 7), (0.34, 0.965, 6), (0.30, 0.94, 5)],
                    step=dict(radius=1.05, ledge=0.12, top=2.6, slab=0.28, grass_n=18,
                              strata=[(1.0, 1.00, 6)])),
    "hill_03": dict(height=1.4, slab=0.29, square=2.5, wobble=0.16, grass_n=20, boulders=1,
                    strata=[(0.37, 1.00, 9), (0.34, 0.965, 8), (0.29, 0.94, 6)], step=None),
}


def deg(a):
    return math.radians(a)


def hexc(h: str):
    return [int(h[i:i + 2], 16) / 255.0 for i in (1, 3, 5)]


# ---------------------------------------------------------------------------------------------
# Preview scene (same as build_rock.py): #111 background, soft key + fill, shadow-catching ground
# ---------------------------------------------------------------------------------------------
def setup_preview_scene(ground_size=14.0, res=(800, 700)):
    scene = bpy.context.scene
    # Cycles on the CPU: Eevee needs a free GPU context, which fails when other Blender jobs share the GPU.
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
    """1.7 m grey capsule, the scale reference (preview only, never exported)."""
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
    cap.data.shade_smooth()
    return cap


def import_glb(path):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    return next(o for o in bpy.data.objects if o not in before and o.type == "MESH")


# ---------------------------------------------------------------------------------------------
# Lineup mode: hill_*.glb in a row with rock_01 and the 1.7 m capsule, orthographic, from a little above
# ---------------------------------------------------------------------------------------------
if argv and argv[0] == "lineup":
    hill_dir, rock_glb, out_png = (os.path.abspath(a) for a in argv[1:4])
    bpy.ops.wm.read_factory_settings(use_empty=True)
    names = sorted(f for f in os.listdir(hill_dir) if f.startswith("hill_") and f.endswith(".glb"))
    gap = 0.5
    x = 0.0
    tallest = 1.7
    for f in names + [rock_glb]:
        ob = import_glb(os.path.join(hill_dir, f))
        xs = [v.co.x for v in ob.data.vertices]
        ob.location.x = x - min(xs)
        x += (max(xs) - min(xs)) + gap
        tallest = max(tallest, ob.dimensions.z)
    add_capsule((x + 0.25, 0, 0))
    total = x + 0.5
    scene, cam = setup_preview_scene(ground_size=60.0, res=(1600, 580))
    cam.data.type = "ORTHO"
    cam.data.ortho_scale = total * 1.06
    cx = total / 2
    tz = tallest * 0.45
    elev = deg(24)
    dist = 30.0
    render_to(scene, cam, out_png, (cx, -dist * math.cos(elev), tz + dist * math.sin(elev)), (cx, 0, tz))
    print("[hill] lineup", names, "->", out_png)
    sys.exit(0)

# ---------------------------------------------------------------------------------------------
# Arguments
# ---------------------------------------------------------------------------------------------
pos = [a for a in argv if "=" not in a]
OUT_DIR = os.path.abspath(pos[0] if pos else ".")
PREVIEW_DIR = os.path.abspath(pos[1]) if len(pos) > 1 and pos[1] != "-" else None
SEED = int(pos[2]) if len(pos) > 2 else 1
NAME = pos[3] if len(pos) > 3 else "hill_01"
P = dict(PRESETS.get(NAME, PRESETS["hill_01"]))
for a in argv:
    if "=" in a:
        k_, v_ = a.split("=", 1)
        P[k_] = float(v_) if k_ in ("height", "slab", "square", "wobble") else int(v_)
os.makedirs(OUT_DIR, exist_ok=True)

CSEG = int(P.get("cseg", 1))   # facets on a block's top chamfer
rng = random.Random(SEED)
bpy.ops.wm.read_factory_settings(use_empty=True)


def r(a: float, b: float) -> float:
    return rng.uniform(a, b)


# ---------------------------------------------------------------------------------------------
# Palette: the rocks' grey ramp (identical values to build_rock.py) + grass greens. 4 px per swatch.
# ---------------------------------------------------------------------------------------------
RAMP = [hexc(h) for h in ("#5f6268", "#6c6f75", "#7a7d83", "#878a90", "#94979d",
                          "#a0a3a9", "#adb0b5", "#babdc2", "#c8cace")]
GREENS = {"top": hexc("#5cc840"), "rim": hexc("#4fb83a"), "under": hexc("#3f9e34"), "deep": hexc("#2f822e")}
SWATCHES = RAMP + list(GREENS.values())
GREEN_INDEX = {k: len(RAMP) + i for i, k in enumerate(GREENS)}
SW = 4
PW, PH = SW * len(SWATCHES), SW
palette = bpy.data.images.new("hill_palette", PW, PH, alpha=False)
px = []
for _y in range(PH):
    for x in range(PW):
        c = SWATCHES[x // SW]
        px += [c[0], c[1], c[2], 1.0]
palette.pixels.foreach_set(px)
palette.filepath_raw = os.path.join(OUT_DIR, "hill_palette.png")
palette.file_format = "PNG"
palette.save()
palette.pack()


def swatch_uv(i: int):
    return ((i * SW + SW / 2) / PW, 0.5)


# ---------------------------------------------------------------------------------------------
# Geometry helpers. Everything goes into one bmesh; a face int layer "kind" says how to colour it:
# 0 = grass, >= 1 = stone (kind - 50) / 10 is a per-block shade offset.
# ---------------------------------------------------------------------------------------------
BM = bmesh.new()
KIND = BM.faces.layers.int.new("kind")


def make_shape(square, wobble, phi):
    """Normalised plan outline r(theta) (max 1): a superellipse (2 = circle, higher = squarer) with its
    corners near phi, times a few low harmonics so it is a slightly irregular blob."""
    harm = [(k, r(-1, 1) * wobble / math.sqrt(k - 1), r(0, TAU)) for k in (2, 3, 4, 5)]

    def f(t):
        c, s = abs(math.cos(t - phi)), abs(math.sin(t - phi))
        sq = (c ** square + s ** square) ** (-1.0 / square)
        return sq * (1.0 + sum(a * math.cos(k * t + p) for k, a, p in harm))

    m = max(f(TAU * i / 720) for i in range(720))
    return lambda t: f(t) / m


def inset_poly(pts, c):
    """Offset a CCW 2D polygon inward by c (mitred, clamped)."""
    n = len(pts)
    out = []
    for i in range(n):
        p0, p1, p2 = pts[i - 1], pts[i], pts[(i + 1) % n]
        e1 = (p1 - p0).normalized()
        e2 = (p2 - p1).normalized()
        n1 = Vector((-e1.y, e1.x))
        n2 = Vector((-e2.y, e2.x))
        den = 1.0 + n1.dot(n2)
        off = (n1 + n2) * (c / den) if den > 0.2 else (n1 + n2).normalized() * c
        if off.length > 2.2 * c:
            off = off.normalized() * 2.2 * c
        out.append(p1 + off)
    return out


def add_face(verts, kind, smooth=False):
    f = BM.faces.new(verts)
    f[KIND] = kind
    f.smooth = smooth
    return f


def add_block(center, rfun, a0, a1, d, z0, z1, *, depth=0.6, nseg=2, cc=0.07, c_top=0.09, c_bot=0.0,
              top=True, lean=0.0, slant=(0.0, 0.0), shade=0.0, bulge=0.0):
    """One rock block of a stratum: a wedge between angles a0..a1 whose outer face follows rfun + d.
    Outer corners are chamfered (vertical cracks between neighbours), the top edge too (top=True, then it
    also gets a cap), the bottom edge if c_bot > 0. The face towards the hill centre is left out."""
    def pt(a, rad):
        return Vector((center.x + math.cos(a) * rad, center.y + math.sin(a) * rad))

    r0, r1 = rfun(a0) + d, rfun(a1) + d
    pts = [pt(a0, r0 - depth), pt(a0, r0 - cc)]
    aa0, aa1 = a0 + cc / r0, a1 - cc / r1
    for j in range(nseg + 1):
        a = aa0 + (aa1 - aa0) * j / nseg
        mid = 0 < j < nseg
        pts.append(pt(a, rfun(a) + d + (bulge + r(-0.02, 0.02) if mid else r(-0.01, 0.01))))
    pts += [pt(a1, r1 - cc), pt(a1, r1 - depth)]
    n = len(pts)
    am = (a0 + a1) / 2
    out_dir = Vector((math.cos(am), math.sin(am)))
    cen = sum(pts, Vector((0, 0))) / n

    rings = []   # (poly, z, is_top)
    if c_bot > 0:
        rings += [(inset_poly(pts, c_bot), z0, False), (pts, z0 + c_bot, False)]
    else:
        rings.append((pts, z0, False))
    if top and CSEG == 2:   # rounded-off top edge: two chamfer facets, like the big chunks of build_rock.py
        rings += [(pts, z1 - c_top, True), (inset_poly(pts, c_top * 0.29), z1 - c_top * 0.29, True),
                  (inset_poly(pts, c_top), z1, True)]
    elif top:
        rings += [(pts, z1 - c_top, True), (inset_poly(pts, c_top), z1, True)]
    else:
        rings.append((pts, z1, True))

    vrings = []
    for poly, z, is_top in rings:
        fr = (z - z0) / max(z1 - z0, 1e-6)
        ring = []
        for p in poly:
            q = p + out_dir * (lean * fr)
            zz = z + ((slant[0] * (p.x - cen.x) + slant[1] * (p.y - cen.y)) if is_top else 0.0)
            ring.append(BM.verts.new((q.x, q.y, zz)))
        vrings.append(ring)
    kind = 50 + int(round(shade * 10))
    for ra, rb in zip(vrings, vrings[1:]):
        for i in range(n - 1):        # edge n-1 (inner chord, pts[-1] -> pts[0]) faces the core: skipped
            add_face([ra[i], ra[i + 1], rb[i + 1], rb[i]], kind)
    if top:
        add_face(vrings[-1], kind)
    return [(a, rfun(a) + d + lean) for a in (aa0 + (aa1 - aa0) * j / 8 for j in range(9))]


def in_ranges(a, ranges):
    return any(abs((a - (a0 + a1) / 2 + math.pi) % TAU - math.pi) < (a1 - a0) / 2 for a0, a1 in ranges)


def stratum(center, rfun, z0, z1, count, *, ground, top_layer, depth, protrude=1.0, recess=(), tall_to=None,
            tall_p=0.0, h_jit=0.09, nseg=1):
    """A ring of `count` blocks between heights z0..z1. Blocks whose middle falls in a `recess` range sit
    back (a tall block of the stratum below stands in front of them). With probability tall_p a block runs
    up to tall_to (spans the next stratum too), so the strata do not read as a layer cake.
    Returns the outer radius samples of all blocks, the lowest block top, the tall ranges and their samples."""
    spans = [r(0.7, 1.3) for _ in range(count)]
    tot = sum(spans)
    a = r(0, TAU)
    samples, tall, tall_samples = [], [], []
    low_top = z1
    n_tall = 0
    # the stratum's edge wanders in and out smoothly; single blocks add their own step on top
    wk, wp = rng.choice((2, 3)), r(0, TAU)
    for i in range(count):
        span = spans[i] / tot * TAU
        a0, a1 = a, a + span
        a = a1
        am = (a0 + a1) / 2
        rmid = rfun(am)
        ov = 0.012 / rmid                      # neighbours overlap 1-2 cm, the corner chamfers make the crack
        d = (0.05 * math.cos(wk * am + wp) + r(-0.035, 0.035)) * protrude
        if rng.random() < 0.2:
            d = r(0.09, 0.14) * protrude       # a block that sticks out
        if in_ranges(am, recess):
            d = r(-0.14, -0.09)
        zt = z1 + (0.0 if top_layer else r(-h_jit, h_jit))
        is_tall = tall_to is not None and n_tall < 1 and span * rmid < 1.25 and rng.random() < tall_p
        if is_tall:
            n_tall += 1
            zt = tall_to + r(-0.04, 0.0)
            d = max(d, r(0.06, 0.10))
            tall.append((a0, a1))
        else:
            low_top = min(low_top, zt)
        cc = r(0.07, 0.10)
        # the top chamfer must stay under ~1.6 x the corner chamfer, or the inset corner edges turn inside out
        s = add_block(center, rfun, a0 - ov, a1 + ov, d, z0, zt, depth=depth,
                      nseg=nseg + 1 if (is_tall or span * rmid > 2.0) else nseg, cc=cc, c_top=min(r(0.10, 0.14), 1.45 * cc),
                      c_bot=0.0 if ground else min(r(0.06, 0.09), 1.3 * cc), top=not top_layer,
                      # every block leans back a little (faces tilt up, catch the light like the rocks'
                      # tapered chunks), so each stratum steps in over the one below it
                      lean=r(-0.11, -0.06) if ground else r(-0.08, -0.03),
                      slant=(r(-0.03, 0.03), r(-0.03, 0.03)) if not top_layer else (0, 0),
                      shade=r(-0.45, 0.45), bulge=r(0.02, 0.06))
        samples += s
        if is_tall:
            tall_samples += s
    return samples, low_top, tall, tall_samples


def add_slab(center, samples, zb, zt, n, overhang=0.11):
    """Thick grass slab over a plateau: outline = smoothed outer radius of the top stratum + overhang,
    rounded rim (smooth shaded), flat top (n-gon, its edge kept sharp)."""
    def raw(t):
        near = [rad for a, rad in samples if abs((a - t + math.pi) % TAU - math.pi) < deg(5)]
        if near:
            return max(near)
        return min(samples, key=lambda s_: abs((s_[0] - t + math.pi) % TAU - math.pi))[1]

    radii = []
    for j in range(n):
        t = TAU * j / n
        sm = sum(raw(t + deg(o)) for o in (-16, -8, 0, 8, 16)) / 5
        radii.append(max(sm + overhang, raw(t) + overhang * 0.6))
    T = zt - zb
    # (radial offset, z): underside tuck, bottom edge, bulge, shoulder, top edge
    prof = [(-0.34, zb + 0.03), (-0.04, zb), (0.0, zb + 0.38 * T), (-0.05, zt - 0.15 * T), (-0.15, zt)]
    rings = []
    for k, (dr, z) in enumerate(prof):
        ring = []
        for j in range(n):
            t = TAU * j / n
            rad = radii[j] + dr
            zz = z + (r(-0.015, 0.015) if k in (1, 2) else 0.0)   # rim not machined-straight
            ring.append(BM.verts.new((center.x + math.cos(t) * rad, center.y + math.sin(t) * rad, zz)))
        rings.append(ring)
    faces = []
    for ra, rb in zip(rings, rings[1:]):
        for j in range(n):
            faces.append(add_face([ra[j], ra[(j + 1) % n], rb[(j + 1) % n], rb[j]], 0, smooth=True))
    top = add_face(rings[-1], 0, smooth=False)
    return faces + [top], rings[-1]


def chunk(size, loc, yaw=0.0, tilt=(0.0, 0.0), taper=0.9, chamfer=0.22, jitter=0.03, drop=0.12, skew=0.08):
    """A free boulder, as in build_rock.py (jittered, tapered, chamfered box), bedded at z = -SINK."""
    sx, sy, sz = size
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    m = min(sx, sy, sz)
    lean = Vector((r(-skew, skew) * sz, r(-skew, skew) * sz, 0.0))
    slx, sly = r(-0.1, 0.1), r(-0.1, 0.1)
    tops = []
    for v in bm.verts:
        x, y, z = v.co
        k = taper if z > 0 else 1.0
        v.co = Vector((x * sx * k, y * sy * k, (z + 0.5) * sz))
        v.co.x += r(-jitter, jitter) * m
        v.co.y += r(-jitter, jitter) * m
        if z > 0:
            v.co += lean
            v.co.z += (slx * x + sly * y) * m
            tops.append(v)
    v = rng.choice(tops)
    v.co.z -= drop * sz
    v.co.x *= 0.85
    v.co.y *= 0.85
    bmesh.ops.bevel(bm, geom=list(bm.verts) + list(bm.edges), offset=chamfer * m, offset_type="OFFSET",
                    segments=1, profile=0.5, affect="EDGES", clamp_overlap=True)
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.normal.z < -0.95], context="FACES")
    rot = Euler((tilt[0], tilt[1], yaw), "XYZ").to_matrix().to_4x4()
    bmesh.ops.transform(bm, matrix=Matrix.Translation(Vector(loc)) @ rot, verts=bm.verts)
    bmesh.ops.bisect_plane(bm, geom=list(bm.verts) + list(bm.edges) + list(bm.faces),
                           plane_co=Vector((0, 0, -SINK)), plane_no=Vector((0, 0, 1)), clear_inner=True)
    vmap = {v: BM.verts.new(v.co) for v in bm.verts}
    for f in bm.faces:
        add_face([vmap[v] for v in f.verts], 50 + int(round(r(-0.3, 0.3) * 10)))
    bm.free()


# ---------------------------------------------------------------------------------------------
# Build
# ---------------------------------------------------------------------------------------------
H = float(P["height"])
R = WIDTH / 2
shape = make_shape(float(P["square"]), float(P["wobble"]), deg(45 + r(-12, 12)))
main_rf = lambda t: R * shape(t)
O = Vector((0.0, 0.0))


def plateau(center, base_rf, strata, top, slab, grass_n, *, base_z=-SINK, depth=0.75, tall_p=0.25):
    """Strata of rock blocks from base_z up to just inside a grass slab whose top is at `top`."""
    zb = top - slab
    rock_top = zb + 0.10                   # the top stratum reaches up into the slab
    shares = [s_ for s_, _, _ in strata]
    band = rock_top - base_z
    tops, acc = [], base_z
    for s_ in shares:
        acc += band * s_ / sum(shares)
        tops.append(acc)
    tops[-1] = rock_top
    z = base_z
    samples, tall, tall_samples = [], [], []
    ns = len(strata)
    for i, (_, rs, count) in enumerate(strata):
        top_layer = i == ns - 1
        # a tall block may run up through the next stratum (to just under the grass if that one is the top)
        tall_to = None if top_layer else (zb - 0.03 if i == ns - 2 else tops[i + 1])
        rf = (lambda rs_: (lambda t: base_rf(t) * rs_))(rs)
        samples, low_top, tall, ts = stratum(center, rf, z, tops[i], count, ground=(i == 0),
                                             top_layer=top_layer, depth=depth, recess=tall, tall_to=tall_to,
                                             tall_p=tall_p)
        if i == ns - 2:
            tall_samples = ts
        z = min(tops[i], low_top) - 0.03    # next stratum sits a little into this one
    add_slab(center, samples + tall_samples, zb, top, grass_n)
    return zb


zb = plateau(O, main_rf, P["strata"], H, float(P["slab"]), int(P["grass_n"]))
step = P.get("step")
if step:
    # the raised step: a smaller plateau standing on the main grass, pushed out to one side so only a
    # narrow grass ledge is left there (its top stratum outline is inset from the main top stratum)
    ang = r(0, TAU)
    sshape = make_shape(2.8, 0.05, r(0, TAU))
    srf = lambda t: float(step["radius"]) * sshape(t)
    main_top_rs = P["strata"][-1][1]
    dist = main_rf(ang) * main_top_rs - float(step["ledge"]) - srf(ang)
    sc = Vector((math.cos(ang), math.sin(ang))) * dist
    plateau(sc, srf, step["strata"], float(step["top"]), float(step["slab"]), int(step["grass_n"]),
            base_z=H - 0.06, depth=0.5, tall_p=0.0)

# boulders leaning at the foot
for b in range(int(P["boulders"])):
    t = r(0, TAU)
    rad = R * shape(t) * 0.92
    s = r(0.55, 0.75)
    chunk((s * r(1.0, 1.2), s * r(0.8, 0.95), s * r(0.6, 0.8)),
          (math.cos(t) * rad, math.sin(t) * rad, -SINK - 0.03),
          yaw=t + deg(90 + r(-25, 25)),
          tilt=(deg(r(-8, 8)), deg(r(-8, 8))), chamfer=0.24)

# ---------------------------------------------------------------------------------------------
# Normalise: bbox long side = WIDTH, centred, base at -SINK
# ---------------------------------------------------------------------------------------------
# Godot scales by the bounding box, not by the radius: turn the hill so its farthest point from the bbox
# centre lies on a box side (bbox half-width ~ max radius), then the collision circle hugs the outline.
best = None
for a_deg in range(0, 90, 2):
    ca, sa = math.cos(deg(a_deg)), math.sin(deg(a_deg))
    xy = [(v.co.x * ca - v.co.y * sa, v.co.x * sa + v.co.y * ca) for v in BM.verts]
    xs = [p[0] for p in xy]
    ys = [p[1] for p in xy]
    mx, my = (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2
    half = max(max(xs) - min(xs), max(ys) - min(ys)) / 2
    ratio = max(math.hypot(x - mx, y - my) for x, y in xy) / half
    if best is None or ratio < best[0]:
        best = (ratio, a_deg)
bmesh.ops.rotate(BM, cent=Vector(), matrix=Matrix.Rotation(deg(best[1]), 3, "Z"), verts=BM.verts)
xs = [v.co.x for v in BM.verts]
ys = [v.co.y for v in BM.verts]
zs = [v.co.z for v in BM.verts]
cx, cy = (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2
k = WIDTH / max(max(xs) - min(xs), max(ys) - min(ys))
for v in BM.verts:
    v.co = Vector(((v.co.x - cx) * k, (v.co.y - cy) * k, v.co.z - min(zs) - SINK))
BM.normal_update()

# ---------------------------------------------------------------------------------------------
# Colour (UVs onto palette swatches) + smoothing
# ---------------------------------------------------------------------------------------------
uv = BM.loops.layers.uv.new("UVMap")
for f in BM.faces:
    n = f.normal
    if f[KIND] == 0:
        key = "top" if n.z > 0.6 else "rim" if n.z > -0.25 else "under" if n.z > -0.8 else "deep"
        i = GREEN_INDEX[key]
    else:
        h = (f.calc_center_median().z + SINK) / (zb + SINK)       # 0 at ground, 1 at the main grass
        s = 3.8 + 4.2 * n.z + 1.4 * (min(h, 1.15) - 0.5)            # same rule as build_rock.py
        s += (f[KIND] - 50) / 10.0
        i = max(0, min(len(RAMP) - 1, int(round(s))))
    for lp in f.loops:
        lp[uv].uv = swatch_uv(i)
for e in BM.edges:
    fs = e.link_faces
    if len(fs) == 2 and all(f[KIND] == 0 and f.smooth for f in fs):
        e.smooth = e.calc_face_angle(math.pi) < deg(80)
    else:
        e.smooth = False

mesh = bpy.data.meshes.new(NAME)
BM.to_mesh(mesh)
BM.free()
if "kind" in mesh.attributes:
    mesh.attributes.remove(mesh.attributes["kind"])

mat = bpy.data.materials.new(f"{NAME}_mat")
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

hill = bpy.data.objects.new(NAME, mesh)
bpy.context.scene.collection.objects.link(hill)

tris = sum(len(p.vertices) - 2 for p in mesh.polygons)
mn = Vector((min(v.co[i] for v in mesh.vertices) for i in range(3)))
mx_ = Vector((max(v.co[i] for v in mesh.vertices) for i in range(3)))
size = mx_ - mn
rmax = max(math.hypot(v.co.x, v.co.y) for v in mesh.vertices)
print(f"[hill] {NAME} seed={SEED} tris={tris} k={k:.3f} size=({size.x:.3f}, {size.y:.3f}, {size.z:.3f}) "
      f"zmin={mn.z:.3f} rmax={rmax:.3f}")

# ---------------------------------------------------------------------------------------------
# Save + export (hill only)
# ---------------------------------------------------------------------------------------------
bpy.context.preferences.filepaths.save_version = 0
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT_DIR, f"{NAME}.blend"))
b1 = os.path.join(OUT_DIR, f"{NAME}.blend1")
if os.path.exists(b1):
    os.remove(b1)
for ob in bpy.context.scene.objects:
    ob.select_set(ob == hill)
GLB = os.path.join(OUT_DIR, f"{NAME}.glb")
bpy.ops.export_scene.gltf(filepath=GLB, export_format="GLB", use_selection=True)
print("[hill] exported ->", GLB)

# ---------------------------------------------------------------------------------------------
# Previews, rendered from the re-imported glb (what Godot gets)
# ---------------------------------------------------------------------------------------------
if PREVIEW_DIR:
    os.makedirs(PREVIEW_DIR, exist_ok=True)
    bpy.data.objects.remove(hill)
    ob = import_glb(GLB)
    me = ob.data
    print(f"[hill] re-imported: polys={len(me.polygons)} smooth={sum(p.use_smooth for p in me.polygons)}")
    scene, cam = setup_preview_scene()
    top = size.z - SINK
    t = Vector((0, 0, top * 0.42))
    render_to(scene, cam, os.path.join(PREVIEW_DIR, f"{NAME}_three_quarter.png"),
              t + Vector((2.0, -2.5, 1.1)).normalized() * 8.2, t)
    add_capsule((2.35, -1.6, 0))
    el, az = deg(55), deg(-62)
    t = Vector((0.3, -0.5, top * 0.35))
    render_to(scene, cam, os.path.join(PREVIEW_DIR, f"{NAME}_game.png"),
              t + Vector((math.cos(el) * math.cos(az), math.cos(el) * math.sin(az), math.sin(el))) * 11.0, t)
    print("[hill] previews ->", PREVIEW_DIR)
