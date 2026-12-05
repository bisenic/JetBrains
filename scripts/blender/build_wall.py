"""Build modular low dry-stone wall segments procedurally in Blender (same chunk style as the rocks).

Run (Blender 4.2+ / 5.x), from the repo root:
    blender -b --factory-startup --python scripts/blender/build_wall.py -- <out_dir> [<preview_dir>|-] <name>
    blender -b --factory-startup --python scripts/blender/build_wall.py -- assemble <wall_dir> <preview_dir> <rock_glb>

    <name>   wall_01 | wall_02 | wall_03 | wall_end   (see PRESETS)

Writes into <out_dir>: <name>.glb (one mesh, one material, embedded rock_palette), <name>.blend,
rock_palette.png. With a preview dir also <name>_three_quarter.png.
"assemble" lays out a 4 m wall the way the Godot screen does (end piece, middle pieces 0.9 m apart
centre to centre, random 180 degree turns, mirrored end piece) next to rock_01 and a 1.7 m capsule
and renders assembled.png (three-quarter) and assembled_top.png (55 degrees down, game camera).

Segment contract (what the game relies on):
    long axis = Blender X, about 1.05 m long (neighbours at 0.9 m overlap and hide the joint),
    thickness in Y never more than 0.9 m (the wall's collision capsule is 0.45 m in radius),
    top line between ~0.9 and ~1.25 m, origin at the bottom centre, base 2.5 cm below z = 0,
    both X ends full height so any piece fits next to any other in either orientation.
    wall_end is rounded off in plan at +X and full at -X.

The chunk / bevel / palette helpers are copied from build_rock.py (kept separate on purpose so the
approved rocks can never change because of wall work). Colours are the same 9-step grey ramp.
"""
import math
import os
import random
import sys

import bmesh
import bpy
from mathutils import Euler, Matrix, Vector

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
SINK = 0.025         # base below z = 0
HALF_T = 0.45        # half the collision thickness: no vertex may go past |y| = 0.45
REF_H = 1.2          # fixed height for the ground-occlusion shading term, same on every piece

PRESETS = {
    # seed, top-line range (m), bottom-course block count, extras
    "wall_01": dict(seed=11, top=(1.02, 1.14), bottom=2, inset=1, foot_pebble=True),
    "wall_02": dict(seed=12, top=(0.90, 1.00), bottom=2, cap_stone=True),
    "wall_03": dict(seed=13, top=(1.12, 1.25), bottom=3, bottom_h=(0.56, 0.68)),
    "wall_end": dict(seed=14, top=(1.00, 1.10), bottom=2, end=True),
}


def deg(a):
    return math.radians(a)


# ---------------------------------------------------------------------------------------------
# Preview scene (same look as the rock previews)
# ---------------------------------------------------------------------------------------------
def setup_preview_scene(ground_size=6.0, res=(800, 700)):
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 96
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
# Assemble mode: a 4 m wall placed exactly like the Godot screen does it
# ---------------------------------------------------------------------------------------------
if argv and argv[0] == "assemble":
    wall_dir, prev_dir, rock_glb = (os.path.abspath(a) for a in argv[1:4])
    os.makedirs(prev_dir, exist_ok=True)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    proto = {n: import_glb(os.path.join(wall_dir, n + ".glb")) for n in ("wall_01", "wall_02", "wall_03", "wall_end")}
    for ob in proto.values():
        ob.location.z = -100  # parked out of view; copies are placed below
    pick = random.Random(7)
    # a random draw like the game makes, but shown with all three middle variants in it
    middle = ["wall_01", "wall_02", "wall_03"]
    pick.shuffle(middle)
    spacing = 0.9
    count = 5                                   # 4 m wall: 5 pieces, centres -1.8 .. +1.8
    xs = [(i - (count - 1) / 2) * spacing for i in range(count)]
    for i, x in enumerate(xs):
        if i == 0:
            name, turn = "wall_end", True       # rounded end must point outwards (-X)
        elif i == count - 1:
            name, turn = "wall_end", False
        else:
            name, turn = middle[i - 1], pick.random() < 0.5
        ob = proto[name].copy()
        bpy.context.scene.collection.objects.link(ob)
        ob.location = (x, 0, 0)
        ob.rotation_mode = "XYZ"
        ob.rotation_euler = (0, 0, math.pi if turn else 0)
        print(f"[wall] piece {i}: {name} turned={turn}")
    rock = import_glb(rock_glb)
    rock.location = (3.3, 0.5, 0)
    add_capsule((-3.1, -0.2, 0))
    scene, cam = setup_preview_scene(ground_size=40.0, res=(1400, 800))
    t = Vector((0.2, -0.3, 0.55))
    render_to(scene, cam, os.path.join(prev_dir, "assembled.png"),
              t + Vector((2.6, -6.2, 2.4)).normalized() * 10.5, t)
    elev = deg(55)
    d = Vector((0.35, -math.cos(elev), math.sin(elev)))
    d.normalize()
    render_to(scene, cam, os.path.join(prev_dir, "assembled_top.png"), t + d * 11.0, t)
    print("[wall] assembled ->", prev_dir)
    sys.exit(0)

# ---------------------------------------------------------------------------------------------
# Arguments
# ---------------------------------------------------------------------------------------------
OUT_DIR = os.path.abspath(argv[0] if argv else ".")
PREVIEW_DIR = os.path.abspath(argv[1]) if len(argv) > 1 and argv[1] != "-" else None
NAME = argv[2] if len(argv) > 2 else "wall_01"
P = PRESETS[NAME]
os.makedirs(OUT_DIR, exist_ok=True)
rng = random.Random(P["seed"])
bpy.ops.wm.read_factory_settings(use_empty=True)


def r(a: float, b: float) -> float:
    return rng.uniform(a, b)


# ---------------------------------------------------------------------------------------------
# Palette: identical to the rocks' rock_palette
# ---------------------------------------------------------------------------------------------
def hexc(h: str):
    return [int(h[i:i + 2], 16) / 255.0 for i in (1, 3, 5)]


RAMP = [hexc(h) for h in ("#5f6268", "#6c6f75", "#7a7d83", "#878a90", "#94979d",
                          "#a0a3a9", "#adb0b5", "#babdc2", "#c8cace")]
SW = 4
PW, PH = SW * len(RAMP), SW
palette = bpy.data.images.new("rock_palette", PW, PH, alpha=False)
px = []
for _y in range(PH):
    for x in range(PW):
        c = RAMP[x // SW]
        px += [c[0], c[1], c[2], 1.0]
palette.pixels.foreach_set(px)
palette.filepath_raw = os.path.join(OUT_DIR, "rock_palette.png")
palette.file_format = "PNG"
palette.save()
palette.pack()


def shade_uv(i: int):
    i = max(0, min(len(RAMP) - 1, i))
    return ((i * SW + SW / 2) / PW, 0.5)


# ---------------------------------------------------------------------------------------------
# Chunks (copied from build_rock.py) + a prism variant for the rounded end
# ---------------------------------------------------------------------------------------------
def chunk(size, loc, yaw=0.0, tilt=(0.0, 0.0), taper=0.92, chamfer=0.2, jitter=0.03, drop=0.0,
          skew=0.08, segments=2, profile=0.5, ground=False, hidden_bottom=False):
    """size = (sx, sy, sz) in metres, loc = bottom centre. Returns a bmesh in world space."""
    sx, sy, sz = size
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    m = min(sx, sy, sz)
    top_verts = []
    lean = Vector((r(-skew, skew) * sz, r(-skew, skew) * sz, 0.0))
    slant_x, slant_y = r(-0.1, 0.1), r(-0.1, 0.1)
    for v in bm.verts:
        x, y, z = v.co
        top = z > 0
        k = taper if top else 1.0
        v.co = Vector((x * sx * k, y * sy * k, (z + 0.5) * sz))
        v.co.x += r(-jitter, jitter) * m
        v.co.y += r(-jitter, jitter) * m
        if top:
            v.co += lean
            v.co.z += (slant_x * x + slant_y * y) * m
            top_verts.append(v)
    if drop > 0:
        v = rng.choice(top_verts)
        v.co.z -= drop * sz
        v.co.x *= 0.85
        v.co.y *= 0.85
    bmesh.ops.bevel(bm, geom=list(bm.verts) + list(bm.edges), offset=chamfer * m, offset_type="OFFSET",
                    segments=segments, profile=profile, affect="EDGES", clamp_overlap=True)
    if ground or hidden_bottom:
        bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.normal.z < -0.95], context="FACES")
    rot = Euler((tilt[0], tilt[1], yaw), "XYZ").to_matrix().to_4x4()
    bmesh.ops.transform(bm, matrix=Matrix.Translation(Vector(loc)) @ rot, verts=bm.verts)
    return bm


def rounded_end_chunk(length, depth, height, loc, taper=0.92, chamfer=0.2, segments=1, ground=False,
                      hidden_bottom=False, yaw=0.0):
    """Block whose +X end is a half-octagon in plan (rounded-off wall end). loc = bottom centre."""
    rad = depth / 2
    cx = length / 2 - rad                       # centre of the rounded end
    pts = [(-length / 2, -rad)]
    for a in (-90, -45, 0, 45, 90):
        pts.append((cx + rad * math.cos(deg(a)), rad * math.sin(deg(a))))
    pts.append((-length / 2, rad))
    bm = bmesh.new()
    bot = [bm.verts.new((x, y, 0.0)) for x, y in pts]
    top = [bm.verts.new((x * taper + r(-0.02, 0.02), y * taper + r(-0.02, 0.02), height)) for x, y in pts]
    bm.faces.new(list(reversed(bot)))
    bm.faces.new(top)
    n = len(pts)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((bot[i], bot[j], top[j], top[i]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    m = min(length, depth, height)
    bmesh.ops.bevel(bm, geom=list(bm.verts) + list(bm.edges), offset=chamfer * m, offset_type="OFFSET",
                    segments=segments, profile=0.5, affect="EDGES", clamp_overlap=True)
    if ground or hidden_bottom:
        bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.normal.z < -0.95], context="FACES")
    bmesh.ops.transform(bm, matrix=Matrix.Translation(Vector(loc)) @ Matrix.Rotation(yaw, 4, "Z"), verts=bm.verts)
    return bm


# ---------------------------------------------------------------------------------------------
# Segment layout: two courses of blocks along X, joints staggered, uneven top line
# ---------------------------------------------------------------------------------------------
Z0 = -0.10          # blocks start below ground; the mesh is cut flat at -SINK afterwards
LEN = r(0.98, 1.00)   # +0.03 per block on top of this: pieces 0.9 m apart overlap ~0.1 m
HALF = LEN / 2
chunks = []


def spans(n, lo, hi, min_len):
    """Split [lo, hi] into n spans with random joints, each at least min_len long."""
    while True:
        cuts = sorted(r(lo + min_len, hi - min_len) for _ in range(n - 1))
        edges = [lo] + cuts + [hi]
        if all(b - a >= min_len for a, b in zip(edges, edges[1:])):
            return list(zip(edges, edges[1:]))


nb = P["bottom"]
end = P.get("end", False)
bottom = spans(nb, -HALF, HALF, 0.30 if nb == 3 else 0.34)
bottom_tops = []
for i, (a, b) in enumerate(bottom):
    h = r(*P.get("bottom_h", (0.42, 0.62)))
    is_end_block = end and i == nb - 1
    inset = P.get("inset") == i                # block set back from the face, a pebble sits at its foot
    depth = 0.76 if inset else 0.90
    yo = r(0.03, 0.05) if inset else 0.0
    if is_end_block:
        chunks.append(rounded_end_chunk(b - a + 0.02, 0.90, h - Z0, ((a + b) / 2, 0.0, Z0), taper=0.92,
                                        chamfer=0.2, segments=1, ground=True))
    else:
        chunks.append(chunk((b - a + 0.03, depth, h - Z0), ((a + b) / 2, yo, Z0), yaw=deg(r(-3, 3)),
                            tilt=(deg(r(-2, 2)), deg(r(-2, 2))), taper=0.95, chamfer=0.2, jitter=0.03, skew=0.04,
                            segments=1, ground=True))
    bottom_tops.append((a, b, h))

# top course: joints offset from the bottom ones, each block's top picks a height in the range
top_lo, top_hi = P["top"]
bottom_joints = [b for _, b, _ in bottom_tops[:-1]]
for _ in range(50):
    j = r(-0.26, 0.26)
    if all(abs(j - bj) > 0.18 for bj in bottom_joints):
        break
# The top course stops at +-0.47 (bottom course: +-LEN/2): with pieces 0.9 m apart the top stones then
# just touch their neighbours instead of overlapping, which otherwise leaves thin standing slivers.
TOP_HALF = 0.47
top_spans = [(-TOP_HALF, j), (j, TOP_HALF)]
top_heights = []
for i, (a, b) in enumerate(top_spans):
    under = [h for (ba, bb, h) in bottom_tops if bb > a and ba < b]
    z0 = min(under) - 0.07
    top = r(top_lo, top_hi)
    top_heights.append(top)
    depth = r(0.74, 0.80)
    yo = r(-0.05, 0.05)
    is_end_block = end and i == 1
    if is_end_block:
        # rounded end, stepping down a little and stopping short of the bottom course's end
        chunks.append(rounded_end_chunk(b - a - 0.10, depth, top - 0.08 - z0, ((a + b) / 2 - 0.05, yo, z0),
                                        taper=0.9, chamfer=0.22, segments=1, hidden_bottom=True))
    else:
        chunks.append(chunk((b - a + 0.03, depth, top - z0), ((a + b) / 2, yo, z0), yaw=deg(r(-3, 3)),
                            tilt=(deg(r(-2, 2)), deg(r(-2, 2))), taper=0.92, chamfer=0.2, jitter=0.02,
                            skew=0.04, drop=r(0.06, 0.10) if (b - a) > 0.45 and rng.random() < 0.6 else 0.0, segments=2,
                            hidden_bottom=True))

if P.get("cap_stone"):
    # small stone on the lower of the two top blocks
    k_ = 0 if top_heights[0] < top_heights[1] else 1
    a, b = top_spans[k_]
    chunks.append(chunk((r(0.26, 0.30), r(0.24, 0.28), r(0.16, 0.19)), ((a + b) / 2 + r(-0.05, 0.05), r(-0.06, 0.06), top_heights[k_] - 0.08),
                        yaw=deg(r(20, 50)), tilt=(deg(r(-6, 6)), deg(r(-6, 6))), taper=0.88, chamfer=0.24,
                        segments=1, hidden_bottom=True))
if P.get("foot_pebble"):
    a, b = bottom[P["inset"]]
    chunks.append(chunk((r(0.22, 0.25), r(0.16, 0.18), r(0.16, 0.19)), ((a + b) / 2 + r(-0.05, 0.05), -0.34, Z0 + 0.04),
                        yaw=deg(r(-10, 10)), tilt=(deg(r(6, 10)), deg(r(-6, 6))), taper=0.88, chamfer=0.24,
                        segments=1, ground=True))

# ---------------------------------------------------------------------------------------------
# Merge, cut flat at the base, clamp thickness, colour
# ---------------------------------------------------------------------------------------------
final = bmesh.new()
for bm in chunks:
    tmp = bpy.data.meshes.new("tmp")
    bm.to_mesh(tmp)
    final.from_mesh(tmp)
    bpy.data.meshes.remove(tmp)
    bm.free()
bmesh.ops.bisect_plane(final, geom=list(final.verts) + list(final.edges) + list(final.faces),
                       plane_co=Vector((0, 0, -SINK)), plane_no=Vector((0, 0, 1)), clear_inner=True)
ymax = max(abs(v.co.y) for v in final.verts)
ky = min(1.0, HALF_T / ymax)
for v in final.verts:
    v.co.y *= ky
bmesh.ops.recalc_face_normals(final, faces=final.faces)

uv = final.loops.layers.uv.new("UVMap")
for f in final.faces:
    n = f.normal
    h = (f.calc_center_median().z + SINK) / REF_H
    s = 3.8 + 4.2 * n.z + 1.4 * (h - 0.5)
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

wall = bpy.data.objects.new(NAME, mesh)
bpy.context.scene.collection.objects.link(wall)

tris = sum(len(p.vertices) - 2 for p in mesh.polygons)
mn = Vector((min(v.co[i] for v in mesh.vertices) for i in range(3)))
mx_ = Vector((max(v.co[i] for v in mesh.vertices) for i in range(3)))
size = mx_ - mn
print(f"[wall] {NAME} chunks={len(chunks)} tris={tris} ky={ky:.3f} "
      f"x=({mn.x:.3f}, {mx_.x:.3f}) y=({mn.y:.3f}, {mx_.y:.3f}) z=({mn.z:.3f}, {mx_.z:.3f})")

bpy.context.preferences.filepaths.save_version = 0
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT_DIR, f"{NAME}.blend"))
bpy.ops.export_scene.gltf(filepath=os.path.join(OUT_DIR, f"{NAME}.glb"), export_format="GLB",
                          export_apply=True)
print("[wall] exported ->", OUT_DIR)

if PREVIEW_DIR:
    os.makedirs(PREVIEW_DIR, exist_ok=True)
    scene, cam = setup_preview_scene()
    t = Vector((0, 0, 0.5))
    render_to(scene, cam, os.path.join(PREVIEW_DIR, f"{NAME}_three_quarter.png"),
              t + Vector((1.6, -2.6, 1.4)).normalized() * 3.4, t)
    print("[wall] previews ->", PREVIEW_DIR)
