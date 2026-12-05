"""Build the big 5 x 4 m landmark rock formation (rock_big_5x4_NN) procedurally in Blender.

Run (from the repo root, through the RAM-safe wrapper):
    bash wip/run_blender.sh --python scripts/blender/build_rock_big_5x4.py -- <out_dir> [<preview_dir>] [<seed>] [<name>] ...
    e.g.
    bash wip/run_blender.sh --python scripts/blender/build_rock_big_5x4.py -- \
        assets/models/terrain/rock_big assets/models/terrain/rock_big/previews 1 rock_big_5x4_01

    <preview_dir>  "-" to skip previews
    <seed>         integer, default 1 (small reproducible jitter of every chunk)
    <name>         file stem, default rock_big_5x4_01. The suffix picks the arrangement:
                   *_01 = massif (summit back-left, shoulder right), *_02 = ridge (summit right, long spine)
    Several "<seed> <name>" pairs may follow each other to build several variants in one Blender run.

Writes into <out_dir>:
    <name>.glb            one mesh, one material, tiny embedded palette PNG (what the Godot screen imports)
    <name>.blend          editable source (palette packed)
    rock_big_5x4_palette.png   the 36x4 grey ramp; identical colour values to rock/rock_palette.png
Previews (rendered from the re-imported .glb): <name>_three_quarter.png, _game.png (55 deg down),
_top.png (plan with the 5 x 4 m capsule collision outline), _scale.png (with rock_01.glb + 1.7 m capsule).

Look: the approved rock style (bevelled, blocky, FLAT shaded chunks, 9-step grey ramp, light tops,
dark sides), but built as a small massif: long layered strata slabs stacked with offsets and slight
tilts into terraces, an off-centre summit and a lower shoulder, big fallen blocks leaning at the foot,
small stones and pebbles around the base. Everything is authored in real metres, so the chunk bevels
keep the same absolute size (5-12 cm) as on the small rocks and the scale reads as big.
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
SINK = 0.025
FOOT_X, FOOT_Y, TARGET_H = 5.0, 4.0, 3.0
PALETTE = "rock_big_5x4_palette"
REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
ROCK_01 = os.path.join(REPO, "assets", "models", "terrain", "rock", "rock_01.glb")

OUT_DIR = os.path.abspath(argv[0] if argv else ".")
PREVIEW_DIR = os.path.abspath(argv[1]) if len(argv) > 1 and argv[1] != "-" else None
rest = argv[2:] or ["1", "rock_big_5x4_01"]
JOBS = [(int(rest[i]), rest[i + 1] if i + 1 < len(rest) else "rock_big_5x4_01") for i in range(0, len(rest), 2)]
os.makedirs(OUT_DIR, exist_ok=True)

rng = random.Random(1)


def r(a, b):
    return rng.uniform(a, b)


def deg(a):
    return math.radians(a)


# ---------------------------------------------------------------------------------------------
# Palette: the approved 9-step grey ramp (same values as rock/rock_palette.png)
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
# Chunk: a jittered, tapered box with chamfered edges, all sizes in real metres.
# kink > 0 adds one cut across the long axis and pushes the cut out/in, so a long strata slab gets a
# broken, hand-cut outline instead of a perfectly straight edge.
# ---------------------------------------------------------------------------------------------
def chunk(size, loc, yaw=0.0, tilt=(0.0, 0.0), taper=0.93, bevel=0.10, segs=2, jitter=0.05, drop=0.0,
          skew=0.04, slant=0.03, kink=0.0, round_=0.0, ground=False, hidden_bottom=False):
    """size = (sx, sy, sz) metres, loc = bottom centre. round_ pulls the four ends of the long sides in
    (fraction of the short half-width) and kink/round_ put a cut across the long axis whose verts stay
    out, so the plan becomes a broken hexagon instead of a rectangle."""
    sx, sy, sz = (s * r(0.97, 1.03) for s in size)
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    lean = Vector((r(-skew, skew) * sz, r(-skew, skew) * sz, 0.0))
    slx, sly = r(-slant, slant), r(-slant, slant)
    long_x = sx >= sy
    pull = 1.0 - round_
    top_verts = []
    for v in bm.verts:
        x, y, z = v.co
        top = z > 0
        k = taper if top else 1.0
        px_, py_ = (1.0, pull) if long_x else (pull, 1.0)
        v.co = Vector((x * sx * k * px_ + r(-jitter, jitter), y * sy * k * py_ + r(-jitter, jitter),
                       (z + 0.5) * sz))
        if top:
            v.co += lean
            v.co.z += slx * 2 * x + sly * 2 * y
            top_verts.append(v)
    if drop > 0:
        v = rng.choice(top_verts)
        v.co.z -= drop
        v.co.x *= 0.9
        v.co.y *= 0.9
    if kink > 0 or round_ > 0:
        axis = Vector((1, 0, 0)) if long_x else Vector((0, 1, 0))
        span = sx if long_x else sy
        cut = r(-0.18, 0.18) * span
        res = bmesh.ops.bisect_plane(bm, geom=list(bm.verts) + list(bm.edges) + list(bm.faces),
                                     plane_co=axis * cut, plane_no=axis)
        new = [e for e in res["geom_cut"] if isinstance(e, bmesh.types.BMVert)]
        push = {1: r(-0.3, 1.0) * kink, -1: r(-0.3, 1.0) * kink}
        lift = r(-0.03, 0.06)
        for v in new:
            side = 1 if (v.co.y if long_x else v.co.x) > 0 else -1
            if long_x:
                v.co.y = v.co.y / pull + side * push[side]
            else:
                v.co.x = v.co.x / pull + side * push[side]
            if v.co.z > sz * 0.5:
                v.co.z += lift
    edges = [e for e in bm.edges if len(e.link_faces) == 2 and e.calc_face_angle(0) > deg(25)]
    bmesh.ops.bevel(bm, geom=edges, offset=bevel, offset_type="OFFSET", segments=segs, profile=0.5,
                    affect="EDGES", clamp_overlap=True)
    if ground or hidden_bottom:
        bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.normal.z < -0.95], context="FACES")
    rot = Euler((tilt[0], tilt[1], yaw), "XYZ").to_matrix().to_4x4()
    bmesh.ops.transform(bm, matrix=Matrix.Translation(Vector(loc)) @ rot, verts=bm.verts)
    return bm


def jit(p, d=0.03):
    return tuple(c + r(-d, d) for c in p)


G = -0.14   # bottom of ground chunks (cut off at -SINK afterwards: bedded in the soil)


# ---------------------------------------------------------------------------------------------
# Layout 01: massif. Front = -Y (the game camera side). Summit back-left, shoulder on the right,
# terraces stepping down towards the front and right, steeper back face.
# ---------------------------------------------------------------------------------------------
def layout_massif():
    """Strata stack: every tier shares (roughly) the back and left faces, so the back-left reads as a
    banded cliff up to the summit, while the front and right step down in terraces to a lower shoulder."""
    c = []
    # --- tier 0: ground band filling the rounded oblong footprint (0.7-0.9 m)
    c.append(chunk((2.9, 2.75, 1.02), jit((-0.25, 0.20, G)), yaw=deg(r(2, 5)), round_=0.12, kink=0.08,
                   ground=True))
    c.append(chunk((1.9, 2.3, 0.92), jit((1.30, 0.00, G)), yaw=deg(r(-12, -8)), round_=0.22, kink=0.06,
                   drop=0.08, ground=True))
    c.append(chunk((1.25, 2.0, 0.82), jit((-1.85, 0.05, G)), yaw=deg(r(8, 12)), round_=0.30, drop=0.10,
                   ground=True))                                      # left end, narrows into the cap
    c.append(chunk((2.2, 1.05, 0.66), jit((0.15, -1.20, G)), yaw=deg(r(-6, -3)), tilt=(deg(r(2, 4)), 0),
                   round_=0.20, kink=0.08, drop=0.10, ground=True))  # low front ledge (first terrace)
    c.append(chunk((2.1, 0.95, 0.95), jit((-0.20, 1.38, G)), yaw=deg(r(3, 6)), round_=0.30, kink=0.06,
                   ground=True))                                      # back band, flush under the cliff
    c.append(chunk((0.85, 1.45, 0.62), jit((2.05, 0.05, G)), yaw=deg(r(-18, -12)), bevel=0.08, round_=0.3,
                   segs=1, ground=True))                              # rounds off the right end
    # --- tier 1 (0.75 -> 1.5 m): back/left flush with tier 0, front pulled back -> terrace
    t1 = 0.74
    c.append(chunk((2.65, 2.0, 0.80), jit((-0.50, 0.50, t1)), yaw=deg(r(4, 7)), tilt=(deg(r(2, 3)), 0),
                   round_=0.22, kink=0.10, drop=0.06, hidden_bottom=True))
    c.append(chunk((1.6, 1.75, 0.70), jit((1.30, 0.25, t1 - 0.08)), yaw=deg(r(-14, -9)),
                   tilt=(deg(r(1, 3)), deg(r(-3, -1))), round_=0.18, kink=0.06, drop=0.08,
                   hidden_bottom=True))                               # shoulder base
    # --- tier 2 (1.45 -> 2.2 m) and the shoulder top (~2.0 m)
    t2 = 1.46
    c.append(chunk((1.95, 1.5, 0.76), jit((-0.80, 0.62, t2)), yaw=deg(r(-5, -2)), tilt=(deg(r(2, 3)), 0),
                   round_=0.22, kink=0.08, drop=0.08, hidden_bottom=True))
    c.append(chunk((1.15, 1.15, 0.58), jit((1.40, 0.45, t2 - 0.14)), yaw=deg(r(14, 20)),
                   tilt=(deg(r(1, 3)), deg(r(1, 3))), bevel=0.09, round_=0.15, drop=0.12, hidden_bottom=True))
    c.append(chunk((0.9, 0.85, 0.55), jit((0.25, 0.95, t2 - 0.08)), yaw=deg(r(26, 34)),
                   tilt=(deg(r(-2, 2)), deg(r(-4, -2))), bevel=0.08, segs=1, drop=0.10,
                   hidden_bottom=True))                               # saddle block between summit + shoulder
    # --- summit (2.15 -> 3.0 m): one tall, broken-topped block, off-centre back-left (no knob stack)
    t3 = 2.12
    c.append(chunk((1.4, 1.15, 0.98), jit((-0.95, 0.72, t3)), yaw=deg(r(9, 14)), tilt=(deg(r(2, 4)), deg(r(2, 4))),
                   round_=0.15, taper=0.86, drop=0.18, skew=0.06, hidden_bottom=True))
    c.append(chunk((0.75, 0.62, 0.50), jit((0.02, 0.22, t3 - 0.10)), yaw=deg(r(-30, -20)),
                   tilt=(deg(r(2, 4)), deg(r(-5, -3))), bevel=0.08, segs=1, drop=0.10, taper=0.88,
                   hidden_bottom=True))                               # loose block on the tier-2 terrace
    # --- big fallen blocks leaning against the foot (chunky, not plates)
    c.append(chunk((1.0, 0.85, 1.05), jit((-1.30, -1.25, G)), yaw=deg(r(12, 18)),
                   tilt=(deg(r(-14, -10)), deg(r(4, 7))), bevel=0.10, taper=0.88, drop=0.16, ground=True))
    c.append(chunk((0.85, 0.8, 0.85), jit((1.70, -1.10, G)), yaw=deg(r(-35, -28)),
                   tilt=(deg(r(-12, -9)), deg(r(-12, -8))), bevel=0.09, taper=0.88, drop=0.12, ground=True))
    c.append(chunk((0.85, 0.7, 0.72), jit((-1.80, 1.00, G)), yaw=deg(r(40, 50)),
                   tilt=(deg(r(6, 10)), deg(r(10, 14))), bevel=0.08, segs=1, drop=0.08, ground=True))
    c.append(chunk((0.8, 0.62, 0.72), jit((1.00, 1.45, G)), yaw=deg(r(-20, -12)),
                   tilt=(deg(r(10, 14)), deg(r(-6, -3))), bevel=0.08, segs=1, taper=0.88, drop=0.10,
                   ground=True))                                      # back side gets one too (seen when turned)
    # --- small stones and pebbles around the base (scale cues)
    stones = [((0.45, 0.38, 0.34), (0.45, -1.80)), ((0.32, 0.28, 0.24), (-0.45, -1.78)),
              ((0.40, 0.34, 0.30), (2.20, 0.80)), ((0.36, 0.30, 0.26), (0.10, 1.85)),
              ((0.34, 0.30, 0.26), (-2.30, -0.45)),
              ((0.50, 0.44, 0.40), (-1.48, 1.52)), ((0.52, 0.44, 0.42), (1.66, 1.15))]   # fill back bays
    for s, (x, y) in stones:
        c.append(chunk(s, jit((x, y, G + 0.04)), yaw=deg(r(0, 90)), tilt=(deg(r(-10, 10)), deg(r(-10, 10))),
                       bevel=0.06, segs=1, taper=0.88, jitter=0.03, drop=0.05, ground=True))
    pebbles = [(1.05, -1.88), (-0.95, -1.80), (2.40, -0.20), (-1.05, 1.82), (-2.42, 0.15)]
    for x, y in pebbles:
        s = r(0.16, 0.22)
        c.append(chunk((s, s * r(0.8, 0.95), s * r(0.7, 0.85)), jit((x, y, G + 0.08)), yaw=deg(r(0, 90)),
                       tilt=(deg(r(-12, 12)), deg(r(-12, 12))), bevel=0.04, segs=1, taper=0.86, jitter=0.015,
                       ground=True))
    return c


LAYOUTS = {"01": layout_massif}


# ---------------------------------------------------------------------------------------------
# Preview helpers (dark #111 background, soft key + fill; Cycles CPU, low samples, no denoise)
# ---------------------------------------------------------------------------------------------
def setup_preview_scene(res=(800, 640)):
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 24
    scene.cycles.use_denoising = False
    scene.cycles.max_bounces = 3
    scene.render.resolution_x, scene.render.resolution_y = res
    scene.view_settings.view_transform = "Standard"
    world = bpy.data.worlds.new("W")
    world.use_nodes = True
    wn = world.node_tree
    bg = wn.nodes["Background"]
    bg.inputs[0].default_value = (0.22, 0.23, 0.24, 1)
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
    bmesh.ops.create_grid(gbm, x_segments=1, y_segments=1, size=30.0)
    gbm.to_mesh(gmesh)
    gbm.free()
    ground = bpy.data.objects.new("Ground", gmesh)
    gmat = bpy.data.materials.new("GroundMat")
    gmat.use_nodes = True
    gb = gmat.node_tree.nodes.get("Principled BSDF")
    gb.inputs["Base Color"].default_value = (0.003, 0.003, 0.003, 1)
    gb.inputs["Roughness"].default_value = 1.0
    gb.inputs["Specular IOR Level"].default_value = 0.0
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


def add_outline(z):
    """The 5 x 4 m capsule collision as a thin emissive ring (top preview only)."""
    rad = FOOT_Y / 2
    half = (FOOT_X - FOOT_Y) / 2
    pts = []
    for i in range(48):
        a = 2 * math.pi * i / 48
        cxo = half if math.cos(a) >= 0 else -half
        pts.append((cxo + rad * math.cos(a), rad * math.sin(a)))
    bm = bmesh.new()
    w = 0.03
    ring = []
    for x, y in pts:
        n = Vector((x - (half if x >= 0 else -half), y, 0)).normalized()
        ring.append((bm.verts.new((x - n.x * w, y - n.y * w, z)), bm.verts.new((x + n.x * w, y + n.y * w, z))))
    for i in range(len(ring)):
        a, b = ring[i], ring[(i + 1) % len(ring)]
        bm.faces.new((a[0], b[0], b[1], a[1]))
    me = bpy.data.meshes.new("Outline")
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new("Outline", me)
    mat = bpy.data.materials.new("OutlineMat")
    mat.use_nodes = True
    nt = mat.node_tree
    em = nt.nodes.new("ShaderNodeEmission")
    em.inputs[0].default_value = (1.0, 0.25, 0.1, 1)
    em.inputs[1].default_value = 3.0
    nt.links.new(em.outputs[0], nt.nodes["Material Output"].inputs[0])
    me.materials.append(mat)
    bpy.context.scene.collection.objects.link(ob)
    return ob


def import_glb(path):
    before = set(bpy.context.scene.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    return [o for o in bpy.context.scene.objects if o not in before and o.type == "MESH"][0]


# ---------------------------------------------------------------------------------------------
# Build one variant
# ---------------------------------------------------------------------------------------------
def build(seed, name):
    global rng
    rng = random.Random(seed)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    palette = make_palette()
    chunks = LAYOUTS[name.rsplit("_", 1)[-1]]()
    final = bmesh.new()
    for bm in chunks:
        tmp = bpy.data.meshes.new("tmp")
        bm.to_mesh(tmp)
        final.from_mesh(tmp)
        bpy.data.meshes.remove(tmp)
        bm.free()
    # bed the formation in the soil: slice everything below -SINK off
    bmesh.ops.bisect_plane(final, geom=list(final.verts) + list(final.edges) + list(final.faces),
                           plane_co=Vector((0, 0, -SINK)), plane_no=Vector((0, 0, 1)), clear_inner=True)
    xs = [v.co.x for v in final.verts]
    ys = [v.co.y for v in final.verts]
    zs = [v.co.z for v in final.verts]
    cx, cy = (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2
    # mild fit to the exact footprint / height (layout is authored near 1:1, so bevels stay ~absolute)
    kx = FOOT_X / (max(xs) - min(xs))
    ky = FOOT_Y / (max(ys) - min(ys))
    kz = TARGET_H / (max(zs) + SINK)
    print(f"[rock_big] {name} raw size=({max(xs)-min(xs):.2f}, {max(ys)-min(ys):.2f}, {max(zs)+SINK:.2f}) "
          f"fit k=({kx:.3f}, {ky:.3f}, {kz:.3f})")
    for v in final.verts:
        v.co = Vector(((v.co.x - cx) * kx, (v.co.y - cy) * ky, (v.co.z + SINK) * kz - SINK))
    bmesh.ops.recalc_face_normals(final, faces=final.faces)

    top_z = max(v.co.z for v in final.verts)
    uv = final.loops.layers.uv.new("UVMap")
    for f in final.faces:
        n = f.normal
        h = (f.calc_center_median().z + SINK) / top_z
        s = 3.8 + 4.2 * n.z + 1.4 * (h - 0.5)
        for loop in f.loops:
            loop[uv].uv = shade_uv(int(round(s)))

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
    bsdf.inputs["Specular IOR Level"].default_value = 0.2
    mesh.materials.append(mat)
    rock = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(rock)

    tris = sum(len(p.vertices) - 2 for p in mesh.polygons)
    mn = Vector([min(v.co[i] for v in mesh.vertices) for i in range(3)])
    mx = Vector([max(v.co[i] for v in mesh.vertices) for i in range(3)])
    size = mx - mn
    print(f"[rock_big] {name} seed={seed} chunks={len(chunks)} tris={tris} "
          f"size=({size.x:.3f}, {size.y:.3f}, {size.z:.3f}) zmin={mn.z:.3f}")
    # how far the mesh pokes out of the 5 x 4 capsule collision (plan view)
    half = (FOOT_X - FOOT_Y) / 2
    out = [math.hypot(max(abs(v.co.x) - half, 0.0), v.co.y) - FOOT_Y / 2 for v in mesh.vertices if v.co.z > 0.05]
    print(f"[rock_big] {name} capsule overhang: max={max(out):.3f} m, verts outside={sum(o > 0.02 for o in out)}")

    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT_DIR, f"{name}.blend"))
    b1 = os.path.join(OUT_DIR, f"{name}.blend1")
    if os.path.exists(b1):
        os.remove(b1)
    for ob in bpy.context.scene.objects:
        ob.select_set(ob == rock)
    glb = os.path.join(OUT_DIR, f"{name}.glb")
    bpy.ops.export_scene.gltf(filepath=glb, export_format="GLB", use_selection=True, export_apply=True)
    print("[rock_big] exported ->", glb)

    if not PREVIEW_DIR:
        return
    os.makedirs(PREVIEW_DIR, exist_ok=True)
    bpy.data.objects.remove(rock)
    ob = import_glb(glb)
    me = ob.data
    print(f"[rock_big] re-imported: verts={len(me.vertices)} tris={sum(len(p.vertices) - 2 for p in me.polygons)} "
          f"materials={len(me.materials)} images={[i.name for i in bpy.data.images]}")
    scene, cam = setup_preview_scene()
    path = lambda n: os.path.join(PREVIEW_DIR, f"{name}_{n}.png")
    t = Vector((0, 0, 1.0))
    render_to(scene, cam, path("three_quarter"), t + Vector((2.0, -2.5, 1.25)).normalized() * 13.0, t)
    e = deg(55)
    t = Vector((0, 0, 0.9))
    render_to(scene, cam, path("game"), t + Vector((0, -math.cos(e), math.sin(e))) * 13.0, t)
    render_to(scene, cam, path("game_back"), t + Vector((0, math.cos(e), math.sin(e))) * 13.0, t)
    outline = add_outline(top_z + 0.05)
    cam.data.type = "ORTHO"
    cam.data.ortho_scale = 6.4
    render_to(scene, cam, path("top"), (0, -0.001, 12.0), (0, 0, 0))
    bpy.data.objects.remove(outline)
    cam.data.type = "PERSP"
    r01 = import_glb(ROCK_01)
    r01.location = (3.55, -1.0, 0)
    add_capsule((3.0, -2.35, 0))
    t = Vector((0.6, -0.5, 1.0))
    render_to(scene, cam, path("scale"), t + Vector((1.6, -2.8, 1.2)).normalized() * 14.5, t)
    print("[rock_big] previews ->", PREVIEW_DIR)


for seed_, name_ in JOBS:
    build(seed_, name_)
