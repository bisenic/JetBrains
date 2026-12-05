"""Build stylized low-poly ROUNDED BOULDER piles procedurally in Blender (companion of build_rock.py).

Run through the wrapper, from Git Bash in D:\\JetBrains:
    bash wip/run_blender.sh --python scripts/blender/build_rock_round.py -- <out_dir> <preview_dir|-> <name|all> [key=value ...]

    <out_dir>      e.g. assets/models/terrain/rock
    <preview_dir>  e.g. assets/models/terrain/rock/previews, or "-" to skip previews
    <name>         rock_round_01 | rock_round_02 | rock_round_03 (presets below), any other stem
                   (uses layout=pile unless given), or "all" for the three presets in one run
    key=value      layout=pile|lean|single   boulder arrangement
                   seed=<int>    reproducible variation (each preset has its own default)
                   width=<m>     scale the whole model so its largest horizontal extent is this
                                 ("none" = keep the layout's real metres)

Writes <name>.glb (one mesh, one material, embedded 36x4 grey palette with the exact colour values of
rock_palette.png), <name>.blend, and previews <name>_three_quarter.png, <name>_game.png, <name>_scale.png.
The previews are rendered from the RE-IMPORTED glb, so they show what Godot gets.

Look: each boulder is the convex hull of a jittered "quad sphere" (cube-lattice points pushed onto a
squashed ellipsoid: 26 points, or 56 for stones of ~1 m), slightly tapered and turned, i.e. a rounded
irregular polyhedron of which ~12-30 flat facets are visible from any side; pebbles are jittered
Fibonacci balls of 9-13 points. Boulders are settled onto
the ground and onto each other by a small collision search (drop / slide until contact, then sink a few
cm), so nothing floats and overlaps stay shallow. Same flat shading and shade-by-normal palette lookup
as build_rock.py: light tops, dark undersides.
Conventions: 1 unit = 1 m, Z up, origin at the bottom centre, base cut flat 2.5 cm below z = 0.
"""
import math
import os
import random
import sys

import bmesh
import bpy
from mathutils import Euler, Matrix, Vector

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
SINK = 0.025   # the flat cut base sits this far below z = 0
SCRATCH = "D:/JetBrains/wip/rock_round"

PRESETS = {
    "rock_round_01": dict(layout="pile", seed=11, width=1.8),
    "rock_round_02": dict(layout="lean", seed=7, width=1.4),
    "rock_round_03": dict(layout="single", seed=5, width="none"),
}

pos = [a for a in argv if "=" not in a]
OUT_DIR = os.path.abspath(pos[0] if pos else ".")
PREVIEW_DIR = os.path.abspath(pos[1]) if len(pos) > 1 and pos[1] != "-" else None
WHICH = pos[2] if len(pos) > 2 else "rock_round_01"
CLI = dict(a.split("=", 1) for a in argv if "=" in a)
NAMES = list(PRESETS) if WHICH == "all" else [WHICH]
os.makedirs(OUT_DIR, exist_ok=True)
os.makedirs(SCRATCH, exist_ok=True)


def deg(a):
    return math.radians(a)


def hexc(h: str):
    return [int(h[i:i + 2], 16) / 255.0 for i in (1, 3, 5)]


# identical to build_rock.py / rock_palette.png
RAMP = [hexc(h) for h in ("#5f6268", "#6c6f75", "#7a7d83", "#878a90", "#94979d",
                          "#a0a3a9", "#adb0b5", "#babdc2", "#c8cace")]
SW = 4
PW, PH = SW * len(RAMP), SW


def make_palette(name):
    img = bpy.data.images.new(name, PW, PH, alpha=False)
    px = []
    for _y in range(PH):
        for x in range(PW):
            c = RAMP[x // SW]
            px += [c[0], c[1], c[2], 1.0]
    img.pixels.foreach_set(px)
    img.filepath_raw = os.path.join(SCRATCH, f"{name}.png")
    img.file_format = "PNG"
    img.save()
    img.pack()
    return img


def shade_uv(i: int):
    i = max(0, min(len(RAMP) - 1, i))
    return ((i * SW + SW / 2) / PW, 0.5)


# ---------------------------------------------------------------------------------------------
# Preview scene (same look as build_rock.py: #111 background, soft key + fill, shadow ground)
# ---------------------------------------------------------------------------------------------
def setup_preview_scene(ground_size=12.0, res=(800, 640)):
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
    before = set(bpy.context.scene.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    return [o for o in bpy.context.scene.objects if o not in before and o.type == "MESH"][0]


# ---------------------------------------------------------------------------------------------
# Boulders
# ---------------------------------------------------------------------------------------------
GOLDEN = math.pi * (3 - math.sqrt(5))


class Boulder:
    """A convex faceted lump. Local geometry is centred on its bbox centre; placed by rot + loc."""

    def __init__(self, rng, size, n, cuts=1, flat_top=0.0, tilt=8.0, taper=0.12):
        self.rng = rng
        sx, sy, sz = size
        r = rng.uniform
        if n >= 14:
            # quad sphere: the 26 points of a 3x3x3 cube lattice pushed onto a sphere -> 24 even
            # quad-ish facets (a cube with every edge and corner rounded off), turned at random so
            # no facet belt lines up with the ground, then squashed by `size` into a pebble shape
            dirs = []
            # big boulders (n >= 20) use a 4x4x4 lattice (56 points) so a 1 m stone is not a box
            steps = (-1, -1 / 3, 1 / 3, 1) if n >= 20 else (-1, 0, 1)
            for i in steps:
                for j in steps:
                    for k in steps:
                        if max(abs(i), abs(j), abs(k)) == 1:
                            dirs.append(Vector((i, j, k)).normalized())
            spin = Euler((deg(r(-15, 15)), deg(r(-15, 15)), r(0, 6.3))).to_matrix()
            dirs = [(spin @ (d + Vector((r(-1, 1), r(-1, 1), r(-1, 1))) * 0.045)).normalized() * r(0.97, 1.03)
                    for d in dirs]
            # (round stones: no flattening; the big ones are bedded ~1/4 of their height in the ground)
        else:
            # small pebbles: a jittered Fibonacci ball of n points (fewer facets)
            spin = Euler((r(0, 6.3), r(0, 6.3), r(0, 6.3))).to_matrix()
            off = r(0, 6.3)
            dirs = []
            for i in range(n):
                z = 1 - 2 * (i + 0.5) / n
                rr = math.sqrt(max(0.0, 1 - z * z))
                a = i * GOLDEN + off
                d = spin @ Vector((math.cos(a) * rr, math.sin(a) * rr, z))
                d += Vector((r(-1, 1), r(-1, 1), r(-1, 1))) * 0.10
                dirs.append(d.normalized() * r(0.97, 1.03))
        # flattened sides: points beyond a plane are pushed onto it -> one bigger facet, the
        # "heavily bevelled polyhedron" look instead of a geodesic ball
        planes = []
        if flat_top > 0:
            planes.append((Vector((r(-0.2, 0.2), r(-0.2, 0.2), 1)).normalized(), 1 - flat_top))
        for _ in range(cuts):
            a = r(0, 6.3)
            planes.append((Vector((math.cos(a), math.sin(a), r(-0.3, 0.5))).normalized(), r(0.80, 0.88)))
        for i, p in enumerate(dirs):
            for nrm, dist in planes:
                h = p.dot(nrm)
                if h > dist:
                    p = p - nrm * (h - dist)
            dirs[i] = p
        bm = bmesh.new()
        zt = max(abs(p.z) for p in dirs)
        for p in dirs:
            # taper: wider low down, narrower on top -> a stone that sits, not a ball on a point
            k = 1.0 - taper * (p.z / zt)
            bm.verts.new((p.x * sx / 2 * k, p.y * sy / 2 * k, p.z * sz / 2))
        res = bmesh.ops.convex_hull(bm, input=bm.verts[:], use_existing_faces=False)
        junk = list({g for g in res["geom_interior"] + res["geom_unused"] if isinstance(g, bmesh.types.BMVert)})
        if junk:
            bmesh.ops.delete(bm, geom=junk, context="VERTS")
        bmesh.ops.dissolve_limit(bm, angle_limit=deg(6), verts=bm.verts[:], edges=bm.edges[:])
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        # re-centre
        c = Vector()
        for v in bm.verts:
            c += v.co
        c /= len(bm.verts)
        for v in bm.verts:
            v.co -= c
        self.bm = bm
        self.rot = Euler((deg(r(-tilt, tilt)), deg(r(-tilt, tilt)), r(0, 6.3))).to_matrix()
        self.loc = Vector()
        self.n = n

    def tilt_towards(self, d, angle):
        axis = Vector((-d.y, d.x, 0)).normalized()
        self.rot = Matrix.Rotation(angle, 3, axis) @ self.rot

    def world_pts(self, loc=None):
        loc = self.loc if loc is None else loc
        pts = [self.rot @ v.co + loc for v in self.bm.verts]
        pts += [self.rot @ f.calc_center_median() + loc for f in self.bm.faces]
        pts += [self.rot @ ((e.verts[0].co + e.verts[1].co) / 2) + loc for e in self.bm.edges]
        return pts

    def planes(self, loc=None):
        loc = self.loc if loc is None else loc
        out = []
        for f in self.bm.faces:
            n = self.rot @ f.normal
            out.append((n, n.dot(self.rot @ f.verts[0].co + loc)))
        return out

    def zmin_local(self):
        return min((self.rot @ v.co).z for v in self.bm.verts)

    def height(self):
        zs = [(self.rot @ v.co).z for v in self.bm.verts]
        return max(zs) - min(zs)


def inside(p, planes, eps=0.004):
    return all(n.dot(p) - d < -eps for n, d in planes)


def hits(b, loc, others):
    pts = b.world_pts(loc)
    pl = b.planes(loc)
    for o in others:
        opl = o.planes()
        if any(inside(p, opl) for p in pts):
            return True
        if any(inside(p, pl) for p in o.world_pts()):
            return True
    return False


def ground_z(b, bury):
    """loc.z that puts the boulder's lowest point `bury` metres below the ground."""
    return -bury - b.zmin_local()


def drop(b, x, y, bury, embed, others, step=0.008):
    """Lower the boulder from above at (x, y) until it touches another one or the ground."""
    floor = ground_z(b, bury)
    z = 3.0
    while z > floor:
        if hits(b, Vector((x, y, z - step)), others):
            z = max(floor, z - embed)
            break
        z -= step
    b.loc = Vector((x, y, max(z, floor)))
    return b


def slide(b, start, d, bury, embed, others, step=0.008, lift=0.0):
    """Stand the boulder on the ground at `start` (x, y) and push it along d until it touches."""
    d = Vector((d[0], d[1], 0)).normalized()
    loc = Vector((start[0], start[1], ground_z(b, bury) + lift))
    for _ in range(600):
        nxt = loc + d * step
        if hits(b, nxt, others):
            loc = loc + d * embed
            break
        loc = nxt
    b.loc = loc
    return b


# ---------------------------------------------------------------------------------------------
# Layouts (real metres). +x towards `side`, -y is the front.
# ---------------------------------------------------------------------------------------------
def layout_pile(rng, side):
    r = rng.uniform
    bs = []
    # two big ground stones side by side, a third resting in the V between them, small ones in front
    a = Boulder(rng, (r(0.94, 0.98), r(0.86, 0.90), r(0.96, 1.0)), 20, cuts=0, flat_top=0.10, tilt=4, taper=0.05)
    bs.append(drop(a, -side * 0.25, 0.06, bury=0.18, embed=0, others=[]))
    b = Boulder(rng, (r(0.82, 0.86), r(0.74, 0.78), r(0.78, 0.82)), 20, cuts=0, flat_top=0.10, tilt=5, taper=0.05)
    bs.append(slide(b, (side * 1.8, 0.02), (-side, 0.0), bury=0.15, embed=0.04, others=bs))
    d = Boulder(rng, (r(0.58, 0.62), r(0.52, 0.56), r(0.48, 0.52)), 16, cuts=0, flat_top=0.08, tilt=10, taper=0.06)
    bs.append(drop(d, (a.loc.x + b.loc.x) / 2, (a.loc.y + b.loc.y) / 2 - 0.06, bury=0.05, embed=0.04,
                   others=bs))
    c = Boulder(rng, (r(0.50, 0.54), r(0.46, 0.50), r(0.38, 0.42)), 16, cuts=0, flat_top=0.08)
    dc = Vector((side * 0.35, 1.0, 0))
    bs.append(slide(c, (a.loc.x - side * 0.45, -1.6), dc, bury=0.09, embed=0.03, others=bs))
    e = Boulder(rng, (r(0.32, 0.35), r(0.28, 0.31), r(0.25, 0.28)), 13, cuts=1, flat_top=0.1, tilt=12)
    bs.append(slide(e, (side * 0.18, -1.6), (0.0, 1.0), bury=0.04, embed=0.025, others=bs))
    f = Boulder(rng, (r(0.20, 0.22), r(0.18, 0.20), r(0.15, 0.17)), 11, cuts=1, tilt=15)
    bs.append(slide(f, (-side * 0.40, -1.6), (0.0, 1.0), bury=0.03, embed=0.015, others=bs))
    return bs


def layout_lean(rng, side):
    r = rng.uniform
    bs = []
    a = Boulder(rng, (r(1.12, 1.16), r(1.0, 1.04), r(1.24, 1.28)), 20, cuts=0, flat_top=0.10, tilt=4, taper=0.05)
    bs.append(drop(a, -side * 0.10, 0.05, bury=0.20, embed=0, others=[]))
    b = Boulder(rng, (r(0.54, 0.58), r(0.48, 0.52), r(0.46, 0.50)), 16, cuts=0, flat_top=0.08, tilt=3)
    b.tilt_towards(Vector((-side, 0.15, 0)), deg(20))
    bs.append(slide(b, (side * 1.6, -0.12), (-side, 0.15), bury=0.10, embed=0.04, others=bs))
    c = Boulder(rng, (r(0.44, 0.47), r(0.40, 0.43), r(0.34, 0.37)), 15, cuts=0, flat_top=0.08, tilt=3)
    dc = Vector((side * 0.55, 1.0, 0)).normalized()
    c.tilt_towards(dc, deg(18))
    bs.append(slide(c, (-side * 0.85 - 0.0, -1.6), dc, bury=0.04, embed=0.035, others=bs))
    return bs


def layout_single(rng, side):
    r = rng.uniform
    bs = []
    a = Boulder(rng, (1.24, r(1.0, 1.06), 1.26), 22, cuts=0, flat_top=0.12, tilt=3, taper=0.03)
    bs.append(drop(a, 0.0, 0.0, bury=0.27, embed=0, others=[]))
    p1 = Boulder(rng, (r(0.30, 0.33), r(0.27, 0.30), r(0.21, 0.23)), 12, cuts=1, tilt=12)
    bs.append(slide(p1, (side * 0.30, -1.6), (0.0, 1.0), bury=0.03, embed=0.02, others=bs))
    p2 = Boulder(rng, (r(0.22, 0.24), r(0.20, 0.22), r(0.16, 0.18)), 10, cuts=1, tilt=15)
    bs.append(slide(p2, (side * 1.6, -0.30), (-1.0, 0.35 * side), bury=0.025, embed=0.015, others=bs))
    p3 = Boulder(rng, (r(0.16, 0.18), r(0.15, 0.17), r(0.12, 0.13)), 9, cuts=0, tilt=15)
    bs.append(slide(p3, (side * 0.62, -1.6), (-0.15 * side, 1.0), bury=0.02, embed=0.01, others=bs))
    return bs


LAYOUTS = dict(pile=layout_pile, lean=layout_lean, single=layout_single)


# ---------------------------------------------------------------------------------------------
# Build one model
# ---------------------------------------------------------------------------------------------
def build(name):
    opts = dict(layout="pile", seed=1, width="none")
    opts.update(PRESETS.get(name, {}))
    opts.update(CLI)
    seed = int(opts["seed"])
    rng = random.Random(seed)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    side = rng.choice((-1, 1))
    bs = LAYOUTS[opts["layout"]](rng, side)

    # merge into one bmesh in world space; skip faces fully buried inside a neighbour
    final = bmesh.new()
    for i, b in enumerate(bs):
        others = [o.planes() for j, o in enumerate(bs) if j != i]
        vmap = {}
        for v in b.bm.verts:
            vmap[v] = final.verts.new(b.rot @ v.co + b.loc)
        for f in b.bm.faces:
            ws = [vmap[v].co for v in f.verts]
            if any(all(inside(p, pl, eps=0.002) for p in ws) for pl in others):
                continue
            final.faces.new([vmap[v] for v in f.verts])
    loose = [v for v in final.verts if not v.link_faces]
    if loose:
        bmesh.ops.delete(final, geom=loose, context="VERTS")
    final.normal_update()

    # base: everything under the ground goes (the boulders read as bedded in the soil)
    bmesh.ops.bisect_plane(final, geom=list(final.verts) + list(final.edges) + list(final.faces),
                           plane_co=Vector((0, 0, 0)), plane_no=Vector((0, 0, 1)), clear_inner=True)
    xs = [v.co.x for v in final.verts]
    ys = [v.co.y for v in final.verts]
    cx, cy = (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2
    width = max(max(xs) - min(xs), max(ys) - min(ys))
    k = 1.0 if str(opts["width"]) in ("none", "") else float(opts["width"]) / width
    for v in final.verts:
        v.co = Vector(((v.co.x - cx) * k, (v.co.y - cy) * k, v.co.z * k - SINK))
    final.normal_update()

    top_z = max(v.co.z for v in final.verts)
    uv = final.loops.layers.uv.new("UVMap")
    for f in final.faces:
        n = f.normal
        h = (f.calc_center_median().z + SINK) / top_z
        s = 3.8 + 4.2 * n.z
        s += 1.4 * (h - 0.5)
        i = int(round(s))
        for loop in f.loops:
            loop[uv].uv = shade_uv(i)

    mesh = bpy.data.meshes.new(name)
    final.to_mesh(mesh)
    final.free()
    mesh.shade_flat()

    palette = make_palette(f"{name}_palette")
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
    print(f"[round] {name} layout={opts['layout']} seed={seed} side={side} boulders={len(bs)} "
          f"scale={k:.3f} faces={len(mesh.polygons)} tris={tris}")

    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT_DIR, f"{name}.blend"))
    glb = os.path.join(OUT_DIR, f"{name}.glb")
    bpy.ops.export_scene.gltf(filepath=glb, export_format="GLB", export_apply=True)

    # ---- re-import check (fresh scene) ----
    bpy.ops.wm.read_factory_settings(use_empty=True)
    ob = import_glb(glb)
    me = ob.data
    imgs = [n.image for m in me.materials for n in m.node_tree.nodes if n.type == "TEX_IMAGE" and n.image]
    rtris = sum(len(p.vertices) - 2 for p in me.polygons)
    mn = Vector([min((ob.matrix_world @ v.co)[i] for v in me.vertices) for i in range(3)])
    mx = Vector([max((ob.matrix_world @ v.co)[i] for v in me.vertices) for i in range(3)])
    size = mx - mn
    # palette colour check against the approved rock_palette.png
    ref_path = os.path.join(OUT_DIR, "rock_palette.png")
    pal_diff = "n/a"
    if imgs and os.path.exists(ref_path):
        ref = bpy.data.images.load(ref_path, check_existing=False)
        a, b_ = list(imgs[0].pixels), list(ref.pixels)
        pal_diff = f"{max(abs(x - y) for x, y in zip(a, b_)):.4f}" if len(a) == len(b_) else "size mismatch"
        bpy.data.images.remove(ref)
    objs = [o.type for o in bpy.context.scene.objects]
    print(f"[round] reimport {name}: objects={objs} materials={len(me.materials)} images={len(imgs)} "
          f"tris={rtris} size=({size.x:.3f}, {size.y:.3f}, {size.z:.3f}) zmin={mn.z:.3f} "
          f"palette_maxdiff_vs_rock_palette={pal_diff}")

    if not PREVIEW_DIR:
        return
    os.makedirs(PREVIEW_DIR, exist_ok=True)
    scene, cam = setup_preview_scene()
    rad = size.length / 2
    t = Vector((0, 0, size.z * 0.40))

    def shot(fname, loc, target):
        render_to(scene, cam, os.path.join(PREVIEW_DIR, f"{name}_{fname}.png"), loc, target)

    shot("three_quarter", t + Vector((2.0, -2.5, 1.25)).normalized() * 3.4 * rad, t)
    el, az = deg(55), deg(20)
    shot("game", t + Vector((math.sin(az) * math.cos(el), -math.cos(az) * math.cos(el), math.sin(el))) * 3.6 * rad, t)
    # scale: approved rock_01 on the left, capsule on the right
    ref = import_glb(os.path.join(OUT_DIR, "rock_01.glb"))
    rxs = [(ref.matrix_world @ v.co).x for v in ref.data.vertices]
    ref.location.x += -size.x / 2 - 0.3 - max(rxs)
    left = -size.x / 2 - 0.3 - (max(rxs) - min(rxs))
    add_capsule((size.x / 2 + 0.55, 0, 0))
    right = size.x / 2 + 0.8
    cxm = (left + right) / 2
    span = right - left
    tz = 0.8
    shot("scale", (cxm + 0.5, -span * 1.55, tz + span * 0.42), (cxm, 0, tz * 0.75))


for nm in NAMES:
    build(nm)
print("[round] done")
