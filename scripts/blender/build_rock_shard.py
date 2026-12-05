"""Build stylized low-poly SHARD / SPIRE rocks procedurally in Blender.

Run (from the repo root, through the wrapper, see wip/TERRAIN_BRIEF.md):
    bash wip/run_blender.sh --python scripts/blender/build_rock_shard.py -- <out_dir> <preview_dir|-> <name>[:seed] ...

    <out_dir>      e.g. assets/models/terrain/rock
    <preview_dir>  e.g. assets/models/terrain/rock/previews, or "-" to skip previews
    <name>[:seed]  one or more models. rock_shard_01 .. rock_shard_03 pick their layout and target size from
                   PRESETS; the seed (default 1) varies the jitter reproducibly. Any other name needs a layout:
                   <name>:<seed>:<layout> with layout = trio | pair | fan.

Example (all three approved variants with previews):
    ... -- assets/models/terrain/rock assets/models/terrain/rock/previews rock_shard_01 rock_shard_02 rock_shard_03

Writes into <out_dir>:  <name>.glb (one mesh, one material, embedded palette PNG) and <name>.blend
Writes into <preview_dir>:  <name>_three_quarter.png, <name>_game.png, <name>_scale.png

Look: tall, narrow, faceted prisms (4-6 sides, slight taper), tops cut by one or two slanted planes,
small chamfers on every edge, flat shaded with the approved 9-step grey ramp of build_rock.py
(identical colour values to rock_palette.png): light cut tops, darker sides, darker near the ground.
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
REPO = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
SCRATCH = os.path.join(REPO, "wip", "rock_shard")
APPROVED_ROCK = os.path.join(REPO, "assets", "models", "terrain", "rock", "rock_01.glb")

# target: max height above ground (m), largest horizontal extent (m)
PRESETS = {
    "rock_shard_01": dict(layout="trio", height=1.9, footprint=1.2),
    "rock_shard_02": dict(layout="pair", height=1.4, footprint=1.0),
    "rock_shard_03": dict(layout="fan", height=1.0, footprint=1.4),
}


def deg(a):
    return math.radians(a)


# ---------------------------------------------------------------------------------------------
# Palette: the approved grey ramp of build_rock.py / rock_palette.png (same values, same layout)
# ---------------------------------------------------------------------------------------------
def hexc(h: str):
    return [int(h[i:i + 2], 16) / 255.0 for i in (1, 3, 5)]


RAMP = [hexc(h) for h in ("#5f6268", "#6c6f75", "#7a7d83", "#878a90", "#94979d",
                          "#a0a3a9", "#adb0b5", "#babdc2", "#c8cace")]
SW = 4
PW, PH = SW * len(RAMP), SW


def make_palette():
    img = bpy.data.images.new("rock_shard_palette", PW, PH, alpha=False)
    px = []
    for _y in range(PH):
        for x in range(PW):
            c = RAMP[x // SW]
            px += [c[0], c[1], c[2], 1.0]
    img.pixels.foreach_set(px)
    os.makedirs(SCRATCH, exist_ok=True)
    img.filepath_raw = os.path.join(SCRATCH, "rock_shard_palette.png")
    img.file_format = "PNG"
    img.save()
    img.pack()
    return img


def shade_uv(i: int):
    i = max(0, min(len(RAMP) - 1, i))
    return ((i * SW + SW / 2) / PW, 0.5)


# ---------------------------------------------------------------------------------------------
# Geometry
# ---------------------------------------------------------------------------------------------
def to_bm_list_merge(parts):
    final = bmesh.new()
    for bm in parts:
        tmp = bpy.data.meshes.new("tmp")
        bm.to_mesh(tmp)
        final.from_mesh(tmp)
        bpy.data.meshes.remove(tmp)
        bm.free()
    return final


def cut(bm, co, no):
    """Slice the convex solid with a plane, drop the part on the +normal side, cap the hole."""
    geom = list(bm.verts) + list(bm.edges) + list(bm.faces)
    bmesh.ops.bisect_plane(bm, geom=geom, dist=1e-5, plane_co=co, plane_no=no, clear_outer=True)
    open_edges = [e for e in bm.edges if e.is_boundary]
    if open_edges:
        bmesh.ops.holes_fill(bm, edges=open_edges, sides=0)
    bmesh.ops.remove_doubles(bm, verts=list(bm.verts), dist=0.012)
    bmesh.ops.dissolve_degenerate(bm, dist=0.006, edges=list(bm.edges))


def shard(rng, height, radius, loc, n=5, taper=0.7, squash=None, style="slant", tilt=(48, 60),
          lean=4.0, lean_dir=0.0, bevel=0.10):
    """One crystal shard. height = top above its base, radius = base half-width (m),
    loc = base centre. style: slant (one cut), ridge (two opposite cuts), point (three cuts)."""
    r = rng.uniform
    if squash is None:
        squash = r(0.80, 0.95)
    bm = bmesh.new()
    tall = height * 1.6
    step = 2 * math.pi / n
    a0 = r(0, 2 * math.pi)
    top_k = 1.0 - (1.0 - taper) * tall / height
    bot, top = [], []
    for i in range(n):
        a = a0 + i * step + r(-0.22, 0.22) * step
        rad = radius * r(0.86, 1.14)
        x, y = math.cos(a) * rad, math.sin(a) * rad * squash
        # the base goes well below ground, so a leaning shard never lifts off it (cut away later)
        bot.append(bm.verts.new((x, y, -0.15)))
        top.append(bm.verts.new((x * top_k, y * top_k, tall)))
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((bot[i], bot[j], top[j], top[i]))
    bm.faces.new(top)
    bm.faces.new(list(reversed(bot)))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    # slanted cuts through a point on the axis: the shard's top becomes one tilted facet (slant),
    # a gable ridge (ridge) or a short three-sided point (point)
    phi = r(0, 2 * math.pi)
    cuts = {"slant": 1, "ridge": 2, "point": 3}[style]
    for c in range(cuts):
        t = deg(r(*tilt))
        if c == 1:
            phi += math.pi + r(-0.5, 0.5) if cuts == 2 else 2 * math.pi / 3 + r(-0.3, 0.3)
        elif c == 2:
            phi += 2 * math.pi / 3 + r(-0.3, 0.3)
        no = Vector((math.sin(t) * math.cos(phi), math.sin(t) * math.sin(phi), math.cos(t)))
        cut(bm, Vector((0, 0, height)), no)

    # normalise: the highest point sits exactly at `height`
    zmax = max(v.co.z for v in bm.verts)
    for v in bm.verts:
        v.co.z *= height / zmax

    # small chamfers on every edge except the ones on the (buried) base
    edges = [e for e in bm.edges if not all(v.co.z < -0.1 for v in e.verts)]
    bmesh.ops.bevel(bm, geom=edges, offset=bevel * radius, offset_type="OFFSET", segments=1,
                    profile=0.5, affect="EDGES", clamp_overlap=True)
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.normal.z < -0.95], context="FACES")

    axis = Vector((-math.sin(lean_dir), math.cos(lean_dir), 0.0))  # tip moves towards lean_dir
    rot = Matrix.Rotation(deg(lean), 4, axis)
    bmesh.ops.transform(bm, matrix=Matrix.Translation(Vector(loc)) @ rot, verts=bm.verts)
    return bm


def pebble(rng, size, loc, chamfer=0.24):
    """Small blocky stone at the foot (same construction as build_rock.py chunks, 1-seg chamfer)."""
    r = rng.uniform
    sx, sy, sz = size
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    m = min(sx, sy, sz)
    for v in bm.verts:
        x, y, z = v.co
        k = 0.86 if z > 0 else 1.0
        v.co = Vector((x * sx * k + r(-0.04, 0.04) * m, y * sy * k + r(-0.04, 0.04) * m, (z + 0.5) * sz))
    bmesh.ops.bevel(bm, geom=list(bm.verts) + list(bm.edges), offset=chamfer * m, offset_type="OFFSET",
                    segments=1, profile=0.5, affect="EDGES", clamp_overlap=True)
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.normal.z < -0.95], context="FACES")
    rot = Euler((deg(r(6, 12)), deg(r(-10, 10)), r(0, 2 * math.pi)), "XYZ").to_matrix().to_4x4()
    loc = Vector(loc) - Vector((0, 0, 0.03))   # tilted: sink a bit more so no edge lifts off the ground
    bmesh.ops.transform(bm, matrix=Matrix.Translation(loc) @ rot, verts=bm.verts)
    return bm


# ---------------------------------------------------------------------------------------------
# Layouts (metres, base at z = -SINK; fitted to the preset's height / footprint afterwards)
# ---------------------------------------------------------------------------------------------
def jit(rng, p, a=0.03):
    return (p[0] + rng.uniform(-a, a), p[1] + rng.uniform(-a, a), -SINK - 0.01)


def outward(p, centre):
    return math.atan2(p[1] - centre[1], p[0] - centre[0])


def styles(rng, k):
    pool = ["slant", "ridge", "slant", "point", "ridge"]
    rng.shuffle(pool)
    return pool[:k]


def layout_trio(rng):
    """Three standing shards (tall, medium, short), a tiny shard and a pebble at the foot."""
    r = rng.uniform
    c = (0.0, 0.0)
    st = styles(rng, 3)
    spec = [  # pos, height, radius, sides
        ((0.0, 0.10), 1.9 * r(0.97, 1.0), 0.24, 5),
        ((0.27, -0.10), 1.30 * r(0.94, 1.06), 0.20, rng.choice((4, 5))),
        ((-0.27, -0.08), 0.92 * r(0.94, 1.06), 0.185, rng.choice((5, 6))),
    ]
    parts = []
    for (p, h, rad, n), s in zip(spec, st):
        parts.append(shard(rng, h, rad, jit(rng, p), n=n, style=s, lean=r(4, 9),
                           lean_dir=outward(p, c) + r(-0.4, 0.4)))
    parts.append(shard(rng, 0.32, 0.095, jit(rng, (0.52, -0.32)), n=5, style="slant", lean=r(10, 16),
                       lean_dir=deg(-20)))
    parts.append(pebble(rng, (0.25, 0.21, 0.15), jit(rng, (-0.48, -0.36))))
    parts.append(pebble(rng, (0.17, 0.15, 0.11), jit(rng, (0.12, -0.44))))
    return parts


def layout_pair(rng):
    """Two shards and a short broad stub, a tiny shard and a pebble at the foot."""
    r = rng.uniform
    c = (0.0, 0.1)
    st = styles(rng, 2)
    parts = [
        shard(rng, 1.4 * r(0.97, 1.0), 0.21, jit(rng, (-0.12, 0.06)), n=5, style=st[0], lean=r(3, 6),
              lean_dir=deg(150) + r(-0.3, 0.3)),
        shard(rng, 1.0 * r(0.94, 1.06), 0.18, jit(rng, (0.21, 0.0)), n=rng.choice((4, 5)), style=st[1],
              lean=r(5, 8), lean_dir=deg(-20) + r(-0.3, 0.3)),
        # stub: short, broad, hexagonal, one shallow cut: a shard that broke off
        shard(rng, 0.42 * r(0.94, 1.06), 0.19, jit(rng, (0.0, -0.27)), n=6, taper=0.8, style="slant",
              tilt=(24, 32), lean=r(4, 8), lean_dir=deg(-100), bevel=0.12),
        shard(rng, 0.27, 0.09, jit(rng, (-0.42, -0.22)), n=5, style="slant", lean=r(12, 18),
              lean_dir=deg(200)),
        pebble(rng, (0.22, 0.19, 0.14), jit(rng, (0.40, -0.30))),
    ]
    return parts


def layout_fan(rng):
    """Five shorter shards on an arc, leaning outwards like a fan, two pebbles in front."""
    r = rng.uniform
    c = (0.0, -0.10)
    st = styles(rng, 5)
    spec = [  # pos, height, radius, lean
        ((0.00, 0.10), 1.0, 0.18, 4),
        ((-0.30, 0.06), 0.80, 0.165, 9),
        ((0.31, 0.04), 0.70, 0.16, 10),
        ((-0.56, -0.10), 0.52, 0.155, 15),
        ((0.58, -0.12), 0.42, 0.15, 16),
    ]
    parts = []
    for (p, h, rad, ln), s in zip(spec, st):
        parts.append(shard(rng, h * r(0.95, 1.03), rad, jit(rng, p, 0.02), n=rng.choice((4, 5, 5, 6)), style=s,
                           lean=ln * r(0.85, 1.15), lean_dir=outward(p, c) + r(-0.25, 0.25)))
    parts.append(pebble(rng, (0.23, 0.20, 0.14), jit(rng, (-0.18, -0.36))))
    parts.append(pebble(rng, (0.17, 0.15, 0.11), jit(rng, (0.24, -0.38))))
    return parts


LAYOUTS = dict(trio=layout_trio, pair=layout_pair, fan=layout_fan)


# ---------------------------------------------------------------------------------------------
# Preview scene (as build_rock.py: dark #111 background, soft key + fill, Cycles CPU)
# ---------------------------------------------------------------------------------------------
def setup_preview_scene(ground_size=8.0, res=(760, 760)):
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


def render_to(scene, cam, path, loc, target, res=None):
    if res:
        scene.render.resolution_x, scene.render.resolution_y = res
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
    return next(o for o in bpy.data.objects if o not in before and o.type == "MESH")


# ---------------------------------------------------------------------------------------------
# Build one model
# ---------------------------------------------------------------------------------------------
def build(name, seed, layout, target_h, target_fp, out_dir, preview_dir):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    rng = random.Random(f"{name}:{seed}")
    palette = make_palette()

    final = to_bm_list_merge(LAYOUTS[layout](rng))
    # layouts face -y; turn them roughly towards the preview cameras (front-right), a bit random per seed
    bmesh.ops.rotate(final, cent=Vector(), matrix=Matrix.Rotation(deg(rng.uniform(20, 50)), 3, "Z"),
                     verts=final.verts)
    # anything leaning below the sunk base line is cut off (never visible)
    bmesh.ops.bisect_plane(final, geom=list(final.verts) + list(final.edges) + list(final.faces),
                           plane_co=Vector((0, 0, -SINK)), plane_no=Vector((0, 0, 1)), clear_inner=True)

    xs = [v.co.x for v in final.verts]
    ys = [v.co.y for v in final.verts]
    zs = [v.co.z for v in final.verts]
    cx, cy = (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2
    fp = max(max(xs) - min(xs), max(ys) - min(ys))
    k = target_fp / fp if target_fp else 1.0
    kz = target_h / max(zs) if target_h else 1.0
    for v in final.verts:
        v.co = Vector(((v.co.x - cx) * k, (v.co.y - cy) * k, (v.co.z + SINK) * kz - SINK))
    bmesh.ops.recalc_face_normals(final, faces=final.faces)

    # colour: up = light, sides mid, down = dark, a touch darker near the ground (as build_rock.py)
    top_z = max(v.co.z for v in final.verts)
    uv = final.loops.layers.uv.new("UVMap")
    for f in final.faces:
        n = f.normal
        h = (f.calc_center_median().z + SINK) / (top_z + SINK)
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
    for key in ("Specular IOR Level", "Specular"):
        if key in bsdf.inputs:
            bsdf.inputs[key].default_value = 0.2
            break
    mesh.materials.append(mat)
    rock = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(rock)

    tris = sum(len(p.vertices) - 2 for p in mesh.polygons)
    mn = Vector([min(v.co[i] for v in mesh.vertices) for i in range(3)])
    mx = Vector([max(v.co[i] for v in mesh.vertices) for i in range(3)])
    size = mx - mn
    print(f"[shard] {name} layout={layout} seed={seed} tris={tris} k={k:.3f} kz={kz:.3f} "
          f"size=({size.x:.3f}, {size.y:.3f}, {size.z:.3f}) zmin={mn.z:.3f} zmax={mx.z:.3f}")

    bpy.context.preferences.filepaths.save_version = 0
    blend = os.path.join(out_dir, f"{name}.blend")
    bpy.ops.wm.save_as_mainfile(filepath=blend)
    if os.path.exists(blend + "1"):
        os.remove(blend + "1")
    for ob in bpy.context.scene.objects:
        ob.select_set(ob == rock)
    glb = os.path.join(out_dir, f"{name}.glb")
    bpy.ops.export_scene.gltf(filepath=glb, export_format="GLB", use_selection=True, export_apply=True)
    print("[shard] exported ->", glb)

    # re-import check, previews rendered from the exported glb
    bpy.data.objects.remove(rock)
    ob = import_glb(glb)
    me = ob.data
    rtris = sum(len(p.vertices) - 2 for p in me.polygons)
    print(f"[shard] re-imported {name}: tris={rtris} mats={len(me.materials)} "
          f"images={[i.name for i in bpy.data.images]} dims={tuple(round(d, 3) for d in ob.dimensions)}")
    if not preview_dir:
        return
    os.makedirs(preview_dir, exist_ok=True)
    scene, cam = setup_preview_scene()
    rad = max(size.length / 2, 0.6)
    t = Vector((0, 0, top_z * 0.42))
    p = lambda n: os.path.join(preview_dir, f"{name}_{n}.png")
    render_to(scene, cam, p("three_quarter"), t + Vector((2.0, -2.5, 1.25)).normalized() * 3.4 * rad, t)
    e = deg(55)
    gdir = Vector((math.sin(deg(-25)) * math.cos(e), -math.cos(deg(-25)) * math.cos(e), math.sin(e)))
    tg = Vector((0, 0, top_z * 0.3))
    render_to(scene, cam, p("game"), tg + gdir * 3.8 * rad, tg)
    # scale: approved rock_01 on the left, capsule on the right
    ref = import_glb(APPROVED_ROCK)
    ref.location = (-(size.x / 2 + 0.95), 0.15, 0)
    add_capsule((size.x / 2 + 0.55, 0.1, 0))
    render_to(scene, cam, p("scale"), (0.9, -6.4, 1.9), (0.0, 0, 0.8), res=(900, 620))


# ---------------------------------------------------------------------------------------------
pos = argv
if len(pos) < 3:
    print(__doc__)
    sys.exit(1)
OUT_DIR = os.path.abspath(pos[0])
PREVIEW_DIR = os.path.abspath(pos[1]) if pos[1] != "-" else None
os.makedirs(OUT_DIR, exist_ok=True)
for spec in pos[2:]:
    bits = spec.split(":")
    nm = bits[0]
    sd = int(bits[1]) if len(bits) > 1 else 1
    pr = dict(PRESETS.get(nm, dict(layout="trio", height=None, footprint=None)))
    if len(bits) > 2:
        pr["layout"] = bits[2]
    build(nm, sd, pr["layout"], pr["height"], pr["footprint"], OUT_DIR, PREVIEW_DIR)
print("[shard] done")
