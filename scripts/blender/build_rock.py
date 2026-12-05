"""Build stylized low-poly terrain rocks procedurally in Blender.

Run (Blender 4.2+ / 5.x):
    blender -b --factory-startup --python scripts/blender/build_rock.py -- <out_dir> [<preview_dir>] [<seed>] [<name>] [key=value ...]
    blender -b --factory-startup --python scripts/blender/build_rock.py -- lineup <rock_dir> <out_png>

    <preview_dir>  "-" to skip previews
    <seed>         integer, default 1 (each seed is a different, reproducible rock)
    <name>         file stem, default rock_01. Names in PRESETS (rock_02 .. rock_06) pick their layout,
                   size, palette and preview style from there; key=value arguments override them.
    key=value      layout=stack|spread|mound|tower|pillar|boulder   chunk arrangement (default stack)
                   width=<m>    largest horizontal extent after scaling (default 1.5)
                   height=<m>   total height incl. the sunk base; omitted = keep the layout's own ratio
                   palette=<stem>   palette image / PNG name (default <name>_palette)
                   yaw=<deg>    fixed facing of the cluster instead of the seed's random one
                   previews=full|variant   full = three_quarter/front/side/top/scale.png (rock_01),
                                           variant = <name>_three_quarter.png + <name>_side.png

Examples (from the repo root, out = assets/models/terrain/rock, prev = assets/models/terrain/rock/previews):
    ... -- out prev 1 rock_01        the approved first rock (stack layout, own palette)
    ... -- out prev 2 rock_02        preset: spread, 1.6 x 0.6 m      (rock_03 .. rock_06 likewise)
    ... -- lineup out prev/lineup.png  all rock_0N.glb in out in a row next to a 1.7 m capsule

Writes into <out_dir>:
    <name>.glb     one mesh, one material, tiny embedded palette PNG (what the Godot screen imports)
    <name>.blend   editable source (palette packed)
    <palette>.png  the 36x4 grey ramp (also embedded in the glb)

Look: a cartoon boulder cluster made of stacked, slightly rotated blocky chunks with big chamfered
edges, flat-shaded facets, light neutral grey with lighter tops and darker sides/undersides.
Conventions: 1 unit = 1 m, Z up, origin at the bottom centre, base sunk a few cm below z = 0.
"""
import math
import os
import random
import sys

import bmesh
import bpy
from mathutils import Euler, Matrix, Vector

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
SINK = 0.025         # how far the base goes below z = 0

# Per-variant defaults. rock_01 is deliberately absent: it uses the plain defaults (stack layout,
# 1.5 m wide, natural height, its own rock_01_palette, full previews) and must not change.
PRESETS = {
    "rock_02": dict(layout="spread", width=1.6, height=0.6),
    "rock_03": dict(layout="mound", width=1.3, height=0.9),
    "rock_04": dict(layout="tower", width=1.3, height=1.5, yaw=-12),
    "rock_05": dict(layout="pillar", width=1.1, height=1.9),
    "rock_06": dict(layout="boulder", width=1.0, height=0.7),
}
for _p in PRESETS.values():
    _p.update(palette="rock_palette", previews="variant")


def deg(a):
    return math.radians(a)


# ---------------------------------------------------------------------------------------------
# Preview scene: dark #111 background, soft key + fill, near-black shadow-catching ground
# ---------------------------------------------------------------------------------------------
def setup_preview_scene(ground_size=6.0, res=(800, 700)):
    scene = bpy.context.scene
    # Cycles on the CPU: Eevee needs a free GPU context, which fails (shader OOM) when other
    # Blender jobs share the GPU. The scene is tiny, so CPU path tracing is still fast.
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 96
    scene.cycles.use_denoising = False  # OIDN needs lots of RAM; flat facets are clean anyway
    scene.cycles.max_bounces = 3
    scene.render.resolution_x, scene.render.resolution_y = res
    scene.view_settings.view_transform = "Standard"

    # Camera sees a near-black #111 background; lighting gets a brighter neutral ambient.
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

    # dark ground that only catches the shadow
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
    return cap


# ---------------------------------------------------------------------------------------------
# Lineup mode: every rock_*.glb in a row with the capsule, orthographic front view
# ---------------------------------------------------------------------------------------------
if argv and argv[0] == "lineup":
    rock_dir, out_png = os.path.abspath(argv[1]), os.path.abspath(argv[2])
    bpy.ops.wm.read_factory_settings(use_empty=True)
    names = sorted(f[:-4] for f in os.listdir(rock_dir) if f.startswith("rock_") and f.endswith(".glb"))
    gap = 0.35
    x = 0.0
    tallest = 1.7
    for n in names:
        before = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=os.path.join(rock_dir, n + ".glb"))
        ob = next(o for o in bpy.data.objects if o not in before and o.type == "MESH")
        xs = [v.co.x for v in ob.data.vertices]
        ob.location.x = x - min(xs)
        x += (max(xs) - min(xs)) + gap
        tallest = max(tallest, ob.dimensions.z)
    add_capsule((x + 0.25, 0, 0))
    total = x + 0.5
    scene, cam = setup_preview_scene(ground_size=40.0, res=(2000, 760))
    cam.data.type = "ORTHO"
    cam.data.ortho_scale = total * 1.08
    cx = total / 2
    tz = tallest * 0.5
    elev = deg(14)
    dist = 20.0
    render_to(scene, cam, out_png, (cx, -dist * math.cos(elev), tz + dist * math.sin(elev)), (cx, 0, tz))
    print("[rock] lineup", names, "->", out_png)
    sys.exit(0)

# ---------------------------------------------------------------------------------------------
# Arguments
# ---------------------------------------------------------------------------------------------
pos = [a for a in argv if "=" not in a]
OUT_DIR = os.path.abspath(pos[0] if pos else ".")
PREVIEW_DIR = os.path.abspath(pos[1]) if len(pos) > 1 and pos[1] != "-" else None
SEED = int(pos[2]) if len(pos) > 2 else 1
NAME = pos[3] if len(pos) > 3 else "rock_01"
opts = dict(layout="stack", width=1.5, height=None, palette=f"{NAME}_palette", previews="full")
opts.update(PRESETS.get(NAME, {}))
opts.update(a.split("=", 1) for a in argv if "=" in a)
LAYOUT = opts["layout"]
TARGET_WIDTH = float(opts["width"])   # largest horizontal extent, metres
TARGET_HEIGHT = float(opts["height"]) if opts["height"] not in (None, "", "none") else None
PALETTE = opts["palette"]
os.makedirs(OUT_DIR, exist_ok=True)

rng = random.Random(SEED)
bpy.ops.wm.read_factory_settings(use_empty=True)


def r(a: float, b: float) -> float:
    return rng.uniform(a, b)


# ---------------------------------------------------------------------------------------------
# Palette: a grey ramp, dark -> light. One swatch per shade, UVs point at swatch centres.
# ---------------------------------------------------------------------------------------------
def hexc(h: str):
    return [int(h[i:i + 2], 16) / 255.0 for i in (1, 3, 5)]


RAMP = [hexc(h) for h in ("#5f6268", "#6c6f75", "#7a7d83", "#878a90", "#94979d",
                          "#a0a3a9", "#adb0b5", "#babdc2", "#c8cace")]
SW = 4  # pixels per swatch
PW, PH = SW * len(RAMP), SW
palette = bpy.data.images.new(PALETTE, PW, PH, alpha=False)
px = []
for _y in range(PH):
    for x in range(PW):
        c = RAMP[x // SW]
        px += [c[0], c[1], c[2], 1.0]
palette.pixels.foreach_set(px)
palette.filepath_raw = os.path.join(OUT_DIR, f"{PALETTE}.png")
palette.file_format = "PNG"
palette.save()
palette.pack()


def shade_uv(i: int):
    i = max(0, min(len(RAMP) - 1, i))
    return ((i * SW + SW / 2) / PW, 0.5)


# ---------------------------------------------------------------------------------------------
# Chunks: jittered, tapered boxes with big chamfers
# ---------------------------------------------------------------------------------------------
def chunk(size, loc, yaw=0.0, tilt=(0.0, 0.0), taper=0.92, chamfer=0.2, jitter=0.03, drop=0.0,
          skew=0.08, segments=2, profile=0.5, ground=False, hidden_bottom=False):
    """size = (sx, sy, sz) in metres, loc = bottom centre. Returns a bmesh in world space."""
    sx, sy, sz = size
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    m = min(sx, sy, sz)
    top_verts = []
    # the top face leans a little off the bottom one, so the block looks weathered, not machined
    lean = Vector((r(-skew, skew) * sz, r(-skew, skew) * sz, 0.0))
    # the top face is a slightly slanted plane (keeps big faces planar: no random creases)
    slant_x, slant_y = r(-0.1, 0.1), r(-0.1, 0.1)
    for v in bm.verts:
        x, y, z = v.co
        top = z > 0
        k = taper if top else 1.0
        v.co = Vector((x * sx * k, y * sy * k, (z + 0.5) * sz))
        # irregular corners so the chunk is not a perfect box
        v.co.x += r(-jitter, jitter) * m
        v.co.y += r(-jitter, jitter) * m
        if top:
            v.co += lean
            v.co.z += (slant_x * x + slant_y * y) * m
            top_verts.append(v)
    if drop > 0:
        # knock one top corner down: gives a slanted facet like a broken-off block
        v = rng.choice(top_verts)
        v.co.z -= drop * sz
        v.co.x *= 0.85
        v.co.y *= 0.85
    bmesh.ops.bevel(bm, geom=list(bm.verts) + list(bm.edges), offset=chamfer * m, offset_type="OFFSET",
                    segments=segments, profile=profile, affect="EDGES", clamp_overlap=True)
    if ground or hidden_bottom:
        # the underside of a ground chunk, or of a chunk sunk into the one below, is never seen
        bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.normal.z < -0.95], context="FACES")
    rot = Euler((tilt[0], tilt[1], yaw), "XYZ").to_matrix().to_4x4()
    bmesh.ops.transform(bm, matrix=Matrix.Translation(Vector(loc)) @ rot, verts=bm.verts)
    return bm


# ---------------------------------------------------------------------------------------------
# Layouts. Local frame: +x towards `side`, -y is the front. Each chunk: size, bottom-centre, yaw,
# tilt. Big chunks get a 2-segment bevel (rounded-off box), small ones a single chamfer. Sizes are
# roughly real metres; the result is rescaled to the target width / height afterwards.
# NOTE: the stack layout's random-call order defines rock_01. Do not edit it.
# ---------------------------------------------------------------------------------------------
def layout_stack(side):
    chunks = []
    # 1. main block: the tallest, widest mass, slightly behind centre. Built as two layers with a
    #    small twist and offset between them, which gives the stratified ledge look of the reference.
    mw, md = r(0.68, 0.74), r(0.60, 0.66)
    mh1, mh2 = r(0.36, 0.40), r(0.32, 0.36)
    mxo = -side * 0.10
    chunks.append(chunk((mw, md, mh1), (mxo, 0.04, -0.03), yaw=deg(r(-6, 6)), taper=0.96, ground=True))
    chunks.append(chunk((mw * r(0.84, 0.88), md * r(0.84, 0.90), mh2),
                        (mxo + side * r(0.02, 0.05), 0.04 + r(0.0, 0.04), mh1 - 0.08),
                        yaw=deg(r(5, 9) * side), tilt=(deg(r(-3, 3)), deg(r(-3, 3))), drop=0.1,
                        hidden_bottom=True))
    mh = mh1 - 0.08 + mh2

    # 2. cap block stacked off-centre on the main block, turned against it
    ch = r(0.28, 0.32)
    cxo, cyo = mxo - side * r(0.0, 0.04), r(0.0, 0.05)
    chunks.append(chunk((r(0.40, 0.44), r(0.34, 0.38), ch), (cxo, cyo, mh - 0.07),
                        yaw=deg(r(16, 26) * -side), tilt=(deg(r(-4, 4)), deg(side * r(3, 6))),
                        chamfer=0.22, drop=0.12, hidden_bottom=True))

    # 3. little top knob on the cap
    chunks.append(chunk((r(0.22, 0.25), r(0.20, 0.23), r(0.17, 0.20)),
                        (cxo + side * r(0.06, 0.09), cyo + r(-0.02, 0.03), mh - 0.07 + ch - 0.06),
                        yaw=deg(r(30, 50)), tilt=(deg(r(-6, 6)), deg(-side * r(4, 8))), chamfer=0.22,
                        segments=1, taper=0.88, hidden_bottom=True))

    # 4. lower block in front on the `side` side, rotated against the main one
    lh = r(0.32, 0.38)
    chunks.append(chunk((r(0.50, 0.56), r(0.44, 0.50), lh), (side * r(0.34, 0.40), -r(0.14, 0.20), -0.03),
                        yaw=deg(r(22, 32) * side), tilt=(deg(r(-3, 3)), deg(-side * r(3, 5))), drop=0.1,
                        taper=0.94, ground=True))

    # 5. medium block behind, on the `side` side (gives depth to the silhouette)
    chunks.append(chunk((r(0.42, 0.48), r(0.38, 0.44), r(0.40, 0.46)),
                        (side * r(0.30, 0.36), r(0.26, 0.32), -0.03), yaw=deg(r(-25, -10) * side),
                        tilt=(deg(r(2, 5)), deg(side * r(3, 6))), drop=0.12, chamfer=0.22, segments=1,
                        ground=True))

    # 6. low block at the foot of the main block, opposite side
    chunks.append(chunk((r(0.34, 0.38), r(0.30, 0.34), r(0.22, 0.26)),
                        (-side * r(0.40, 0.45), r(-0.06, 0.04), -0.03), yaw=deg(r(-40, -20) * side),
                        tilt=(deg(r(-4, 4)), deg(-side * r(5, 9))), taper=0.92, chamfer=0.22, segments=1,
                        ground=True))

    # 7. pebble leaning on the front of the main block
    chunks.append(chunk((r(0.22, 0.26), r(0.20, 0.24), r(0.16, 0.19)),
                        (-side * r(0.10, 0.18), -r(0.34, 0.38), -0.03), yaw=deg(r(25, 50)),
                        tilt=(deg(r(8, 12)), deg(side * r(6, 10))), taper=0.88, chamfer=0.24, segments=1,
                        ground=True))
    return chunks


def layout_spread(side):
    """Low, wide slab cluster: three blocks side by side, one small chunk on top, one pebble."""
    chunks = []
    ah = r(0.46, 0.50)
    axo = -side * 0.14
    # main slab, longer than deep
    chunks.append(chunk((r(0.76, 0.80), r(0.62, 0.66), ah), (axo, 0.02, -0.03), yaw=deg(r(-8, 8)),
                        taper=0.93, drop=0.12, ground=True))
    # neighbour on the `side` side, lower, turned, overlapping the main slab's flank
    chunks.append(chunk((r(0.52, 0.56), r(0.48, 0.52), r(0.32, 0.36)), (side * r(0.36, 0.40), -r(0.06, 0.10), -0.03),
                        yaw=deg(r(16, 24) * side), tilt=(deg(r(-3, 3)), deg(-side * r(2, 4))), taper=0.92,
                        drop=0.15, ground=True))
    # flat block on the far side, lowest, tipped slightly up towards the main slab
    chunks.append(chunk((r(0.42, 0.46), r(0.44, 0.48), r(0.25, 0.28)), (-side * r(0.60, 0.64), r(0.06, 0.12), -0.03),
                        yaw=deg(r(15, 25) * -side), tilt=(deg(r(-4, 4)), deg(side * r(4, 7))), taper=0.92,
                        chamfer=0.22, segments=1, ground=True))
    # low slab tucked in behind the neighbour: gives the cluster some depth
    chunks.append(chunk((r(0.38, 0.42), r(0.30, 0.34), r(0.22, 0.25)), (side * r(0.18, 0.24), r(0.36, 0.40), -0.03),
                        yaw=deg(r(-30, -15) * side), tilt=(deg(r(-6, -3)), deg(r(-3, 3))), taper=0.92,
                        chamfer=0.22, segments=1, ground=True))
    # one small, flat chunk resting on the main slab, off-centre towards the back
    chunks.append(chunk((r(0.38, 0.42), r(0.32, 0.36), r(0.19, 0.22)), (axo - side * r(0.04, 0.08), r(0.04, 0.10), ah - 0.07),
                        yaw=deg(r(25, 40) * side), tilt=(deg(r(-4, 4)), deg(-side * r(3, 5))), taper=0.9,
                        chamfer=0.24, segments=1, hidden_bottom=True))
    # pebble in front of the seam between the two big blocks
    chunks.append(chunk((r(0.20, 0.23), r(0.18, 0.21), r(0.14, 0.17)), (side * r(0.08, 0.14), -r(0.40, 0.44), -0.03),
                        yaw=deg(r(20, 60)), tilt=(deg(r(8, 12)), deg(side * r(5, 9))), taper=0.88, chamfer=0.24,
                        segments=1, ground=True))
    return chunks


def layout_mound(side):
    """Medium mound that steps up from front to back: a wide low block in front, a taller block
    behind it with a cap, a narrow slab leaning on one flank, a pebble."""
    chunks = []
    # wide, low front block
    chunks.append(chunk((r(0.78, 0.84), r(0.46, 0.52), r(0.38, 0.42)), (side * r(0.02, 0.06), -r(0.14, 0.18), -0.03),
                        yaw=deg(r(-6, 6)), taper=0.92, drop=0.12, ground=True))
    # taller back block in two layers (the ledge look of rock_01), turned against the front one
    bh1, bh2 = r(0.44, 0.48), r(0.36, 0.40)
    bx = -side * r(0.08, 0.12)
    chunks.append(chunk((r(0.66, 0.70), r(0.52, 0.56), bh1), (bx, r(0.20, 0.24), -0.03),
                        yaw=deg(r(10, 16) * side), taper=0.95, ground=True))
    chunks.append(chunk((r(0.52, 0.56), r(0.42, 0.46), bh2), (bx - side * r(0.02, 0.05), r(0.24, 0.28), bh1 - 0.03 - 0.08),
                        yaw=deg(r(4, 8) * -side), tilt=(deg(r(-3, 3)), deg(r(-3, 3))), drop=0.15,
                        hidden_bottom=True))
    # small knob in the back corner of the top layer
    chunks.append(chunk((r(0.24, 0.27), r(0.22, 0.25), r(0.18, 0.21)),
                        (bx - side * r(0.0, 0.03), r(0.22, 0.26), bh1 - 0.03 - 0.08 + bh2 - 0.07),
                        yaw=deg(r(30, 50)), tilt=(deg(r(-6, 6)), deg(side * r(4, 8))), chamfer=0.22, segments=1,
                        taper=0.88, hidden_bottom=True))
    # narrow slab leaning in against the `side` flank
    chunks.append(chunk((r(0.28, 0.32), r(0.40, 0.44), r(0.44, 0.48)), (side * r(0.50, 0.54), r(0.10, 0.16), -0.03),
                        yaw=deg(r(-14, -6) * side), tilt=(deg(r(-3, 3)), deg(-side * r(7, 10))), taper=0.88,
                        drop=0.15, chamfer=0.22, segments=1, ground=True))
    # pebble at the far front corner
    chunks.append(chunk((r(0.21, 0.24), r(0.19, 0.22), r(0.15, 0.18)), (-side * r(0.40, 0.44), -r(0.26, 0.30), -0.03),
                        yaw=deg(r(20, 60)), tilt=(deg(r(6, 10)), deg(-side * r(6, 10))), taper=0.88, chamfer=0.24,
                        segments=1, ground=True))
    return chunks


def layout_tower(side):
    """Tall cluster: two columns side by side, a tall one (three layers + knob) and a shorter
    one (two layers), so the silhouette steps up instead of reading as a single cairn."""
    chunks = []
    ax = -side * 0.18
    h1, h2, h3 = r(0.50, 0.54), r(0.46, 0.50), r(0.40, 0.44)
    chunks.append(chunk((r(0.62, 0.66), r(0.58, 0.62), h1), (ax, 0.02, -0.03), yaw=deg(r(-6, 6)), taper=0.95,
                        ground=True))
    z = h1 - 0.03 - 0.08
    x2 = ax - side * r(0.02, 0.05)
    chunks.append(chunk((r(0.54, 0.58), r(0.48, 0.52), h2), (x2, r(0.0, 0.05), z), yaw=deg(r(8, 14) * -side),
                        tilt=(deg(r(-3, 3)), deg(r(-3, 3))), drop=0.1, hidden_bottom=True))
    z += h2 - 0.08
    x3 = x2 + side * r(0.03, 0.06)
    chunks.append(chunk((r(0.42, 0.46), r(0.40, 0.44), h3), (x3, r(-0.02, 0.04), z), yaw=deg(r(10, 20) * side),
                        tilt=(deg(r(-4, 4)), deg(side * r(2, 5))), chamfer=0.22, drop=0.15, hidden_bottom=True))
    z += h3 - 0.07
    chunks.append(chunk((r(0.27, 0.30), r(0.24, 0.27), r(0.24, 0.27)), (x3 - side * r(0.04, 0.07), r(0.0, 0.04), z),
                        yaw=deg(r(30, 50)), tilt=(deg(r(-6, 6)), deg(-side * r(4, 8))), chamfer=0.22, segments=1,
                        taper=0.88, hidden_bottom=True))
    # shorter column on the `side` side, a bit forward, leaning slightly into the tall one
    bx = side * r(0.30, 0.34)
    bh = r(0.46, 0.50)
    chunks.append(chunk((r(0.50, 0.54), r(0.46, 0.50), bh), (bx, -r(0.10, 0.14), -0.03),
                        yaw=deg(r(18, 28) * side), tilt=(deg(r(-3, 3)), deg(-side * r(2, 4))), drop=0.12,
                        chamfer=0.22, segments=1, ground=True))
    chunks.append(chunk((r(0.38, 0.42), r(0.34, 0.38), r(0.28, 0.32)), (bx - side * r(0.02, 0.05), -r(0.08, 0.12), bh - 0.03 - 0.07),
                        yaw=deg(r(30, 45) * side), tilt=(deg(r(-4, 4)), deg(-side * r(4, 7))), drop=0.15,
                        chamfer=0.22, segments=1, taper=0.9, hidden_bottom=True))
    chunks.append(chunk((r(0.22, 0.25), r(0.20, 0.23), r(0.15, 0.18)), (-side * r(0.44, 0.50), -r(0.30, 0.34), -0.03),
                        yaw=deg(r(20, 60)), tilt=(deg(r(8, 12)), deg(-side * r(6, 10))), taper=0.88, chamfer=0.24,
                        segments=1, ground=True))
    return chunks


def layout_pillar(side):
    """Chunky spire: four stacked slabs of shrinking size that zig-zag a little, a cap, two pebbles."""
    chunks = []
    sizes = [(0.74, 0.68, r(0.48, 0.52)), (0.60, 0.55, r(0.46, 0.50)), (0.52, 0.48, r(0.44, 0.48)),
             (0.44, 0.40, r(0.40, 0.44))]
    z, x, y = -0.03, 0.0, 0.0
    for i, (sx, sy, sz) in enumerate(sizes):
        flip = 1 if i % 2 else -1
        if i:
            x += side * flip * r(0.03, 0.05)
            y += r(-0.03, 0.03)
        chunks.append(chunk((sx * r(0.96, 1.04), sy * r(0.96, 1.04), sz), (x, y, z),
                            yaw=deg(flip * side * r(6, 14)), tilt=(deg(r(-3, 3)), deg(r(-3, 3))),
                            taper=0.94, drop=0.1 if i else 0.0, ground=(i == 0), hidden_bottom=(i > 0)))
        z += sz - 0.07
    chunks.append(chunk((r(0.30, 0.33), r(0.27, 0.30), r(0.28, 0.31)), (x - side * r(0.03, 0.06), y, z),
                        yaw=deg(r(30, 50)), tilt=(deg(r(-6, 6)), deg(side * r(4, 8))), chamfer=0.22, segments=1,
                        taper=0.88, hidden_bottom=True))
    # base block and pebble so the spire stands in a little scree, not on a bare cut
    chunks.append(chunk((r(0.36, 0.40), r(0.34, 0.38), r(0.34, 0.38)), (side * r(0.40, 0.44), -r(0.10, 0.16), -0.03),
                        yaw=deg(r(20, 35) * side), tilt=(deg(r(-3, 3)), deg(-side * r(5, 8))), drop=0.15,
                        chamfer=0.22, segments=1, ground=True))
    chunks.append(chunk((r(0.20, 0.23), r(0.18, 0.21), r(0.14, 0.17)), (-side * r(0.34, 0.38), -r(0.28, 0.32), -0.03),
                        yaw=deg(r(20, 60)), tilt=(deg(r(8, 12)), deg(-side * r(6, 10))), taper=0.88, chamfer=0.24,
                        segments=1, ground=True))
    return chunks


def layout_boulder(side):
    """Small single boulder with a knocked-off corner and one pebble."""
    chunks = []
    chunks.append(chunk((r(0.82, 0.86), r(0.66, 0.72), r(0.62, 0.66)), (0, 0.02, -0.03), yaw=deg(r(-8, 8)),
                        tilt=(deg(r(-3, 3)), deg(side * r(2, 4))), taper=0.88, chamfer=0.26, skew=0.12,
                        ground=True))
    chunks.append(chunk((r(0.24, 0.27), r(0.21, 0.24), r(0.17, 0.20)), (side * r(0.44, 0.48), -r(0.24, 0.30), -0.03),
                        yaw=deg(r(20, 60)), tilt=(deg(r(8, 12)), deg(-side * r(8, 12))), taper=0.88, chamfer=0.24,
                        segments=1, ground=True))
    return chunks


LAYOUTS = dict(stack=layout_stack, spread=layout_spread, mound=layout_mound, tower=layout_tower,
               pillar=layout_pillar, boulder=layout_boulder)

base_yaw = r(-180, 180)
if opts.get("yaw") is not None:   # fixed facing (still draws the random value above: keeps the sequence)
    base_yaw = float(opts["yaw"])
side = rng.choice((-1, 1))   # mirror the layout per variant
chunks = LAYOUTS[LAYOUT](side)

# ---------------------------------------------------------------------------------------------
# Merge, centre, scale, colour
# ---------------------------------------------------------------------------------------------
final = bmesh.new()
for bm in chunks:
    tmp = bpy.data.meshes.new("tmp")
    bm.to_mesh(tmp)
    final.from_mesh(tmp)
    bpy.data.meshes.remove(tmp)
    bm.free()

# random yaw of the whole cluster so variants don't all face the same way
bmesh.ops.rotate(final, cent=Vector(), matrix=Matrix.Rotation(deg(base_yaw), 3, "Z"), verts=final.verts)
# Slice off the rounded bottoms of the ground chunks: the cluster then reads as bedded in the soil
# instead of a pile of pebbles resting on their rounded undersides.
bmesh.ops.bisect_plane(final, geom=list(final.verts) + list(final.edges) + list(final.faces),
                       plane_co=Vector((0, 0, 0.04)), plane_no=Vector((0, 0, 1)), clear_inner=True)
xs = [v.co.x for v in final.verts]
ys = [v.co.y for v in final.verts]
zs = [v.co.z for v in final.verts]
cx, cy = (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2
width = max(max(xs) - min(xs), max(ys) - min(ys))
k = TARGET_WIDTH / width
# optional vertical stretch to hit the target height (layouts are tuned so this stays near 1)
kz = TARGET_HEIGHT / ((max(zs) - min(zs)) * k) if TARGET_HEIGHT else 1.0
for v in final.verts:
    v.co = Vector(((v.co.x - cx) * k, (v.co.y - cy) * k, (v.co.z - min(zs)) * k * kz - SINK))
bmesh.ops.recalc_face_normals(final, faces=final.faces)

top_z = max(v.co.z for v in final.verts)
uv = final.loops.layers.uv.new("UVMap")
for f in final.faces:
    n = f.normal
    h = (f.calc_center_median().z + SINK) / top_z           # 0 at ground, 1 at top
    s = 3.8 + 4.2 * n.z                                       # up = light, down = dark
    s += 1.4 * (h - 0.5)                                      # a touch of ground occlusion
    i = int(round(s))
    for loop in f.loops:
        loop[uv].uv = shade_uv(i)

mesh = bpy.data.meshes.new(NAME)
final.to_mesh(mesh)
final.free()
mesh.shade_flat()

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

rock = bpy.data.objects.new(NAME, mesh)
bpy.context.scene.collection.objects.link(rock)

tris = sum(len(p.vertices) - 2 for p in mesh.polygons)
mn = Vector((min(v.co[i] for v in mesh.vertices) for i in range(3)))
mx_ = Vector((max(v.co[i] for v in mesh.vertices) for i in range(3)))
size = mx_ - mn
print(f"[rock] {NAME} layout={LAYOUT} seed={SEED} chunks={len(chunks)} tris={tris} kz={kz:.3f} "
      f"size=({size.x:.3f}, {size.y:.3f}, {size.z:.3f}) zmin={mn.z:.3f}")

# ---------------------------------------------------------------------------------------------
# Save + export (rock only)
# ---------------------------------------------------------------------------------------------
bpy.context.preferences.filepaths.save_version = 0  # no .blend1 backups next to the asset
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT_DIR, f"{NAME}.blend"))
bpy.ops.export_scene.gltf(filepath=os.path.join(OUT_DIR, f"{NAME}.glb"), export_format="GLB",
                          export_apply=True)
print("[rock] exported ->", OUT_DIR)

# ---------------------------------------------------------------------------------------------
# Optional previews (after export, so lights / ground / scale capsule never end up in the glb)
# ---------------------------------------------------------------------------------------------
if PREVIEW_DIR:
    os.makedirs(PREVIEW_DIR, exist_ok=True)
    scene, cam = setup_preview_scene()

    def shot(fname, loc, target):
        render_to(scene, cam, os.path.join(PREVIEW_DIR, fname), loc, target)

    if opts["previews"] == "variant":
        # frame by the bounding sphere so short and tall rocks both fill the picture
        rad = size.length / 2
        t = Vector((0, 0, top_z * 0.38))
        shot(f"{NAME}_three_quarter.png", t + Vector((2.0, -2.5, 1.25)).normalized() * 3.5 * rad, t)
        shot(f"{NAME}_side.png", t + Vector((1.0, 0, 0.14)).normalized() * 3.1 * rad, t)
    else:
        t = (0, 0, top_z * 0.42)
        shot("three_quarter.png", (2.0, -2.5, 1.55), t)
        shot("front.png", (0, -3.3, 0.8), t)
        shot("side.png", (3.3, 0, 0.8), t)
        shot("top.png", (0, -0.01, 3.6), (0, 0, 0))
        add_capsule((1.05, 0.35, 0))
        shot("scale.png", (2.4, -4.2, 1.6), (0.3, 0, 0.7))
    print("[rock] previews ->", PREVIEW_DIR)
