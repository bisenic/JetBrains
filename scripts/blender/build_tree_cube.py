"""Build stylized low-poly CUBE-CANOPY trees (terrain props) procedurally in Blender.

A thin, slightly bent orange-brown trunk carries a canopy of chunky, generously bevelled green cubes,
each rotated differently and clustered together (the blocky trees on the reference sheet).

Run (Blender 4.2+ / 5.x), through the repo wrapper, from D:\\JetBrains in Git Bash:
    bash wip/run_blender.sh --python scripts/blender/build_tree_cube.py -- \\
        <out_dir> <preview_dir|-> <name> [<name> ...] [key=value ...]

<name> picks a preset from PRESETS (tree_cube_01, tree_cube_02). Any other name uses the tree_cube_01
preset with a seed derived from the name. key=value overrides apply to every name on the line:
    seed=<int>  height=<m>  width=<m>  cubes=<int>  bevel=<fraction of cube edge>  bend=<m>
Same seed + same params -> same tree. "-" as <preview_dir> skips previews.

Writes into <out_dir>:   <name>.glb (one mesh, one material, embedded 64x64 palette)  and  <name>.blend
Previews (rendered from the re-imported .glb, Cycles CPU) into <preview_dir>:
    <name>_three_quarter.png   <name>_game.png (55 deg down, like the game camera)
    <name>_scale.png           next to a 1.7 m capsule and the approved tree_01.glb (if present in <out_dir>)

Look: palette identical to build_tree.py (foliage gradient #1b6428 .. #a8e866, bark #c8623a / #a44c2c).
Cube shading: smooth normals, area-weighted, with a sharp-edge angle threshold, written as custom split
normals: the big cube faces stay flat-ish and the wide 2-segment bevels roll off softly. Colour comes per
corner from the shading normal + height in the canopy: light tops, mid-green sides, dark undersides.
Faces completely hidden inside another cube are culled (saves triangles).
Conventions: 1 unit = 1 m, Z up (exported Y up), origin at the bottom centre of the trunk, base sunk 2.5 cm.
"""
import math
import os
import random
import sys
import zlib

import bmesh
import bpy
import numpy as np
from mathutils import Euler, Matrix, Vector

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
TAU = 2 * math.pi
SINK = 0.025

PRESETS = {
    "tree_cube_01": dict(seed=7, height=3.6, width=2.4, cubes=7, bevel=0.2, bend=0.22),
    "tree_cube_02": dict(seed=5, height=2.4, width=1.4, cubes=3, bevel=0.2, bend=0.14),
}

OUT_DIR = os.path.abspath(argv[0] if argv else ".")
PREVIEW_DIR = os.path.abspath(argv[1]) if len(argv) > 1 and argv[1] not in ("", "-") else None
NAMES = [a for a in argv[2:] if "=" not in a] or ["tree_cube_01"]
OVERRIDES = dict(a.split("=", 1) for a in argv[2:] if "=" in a)
SCRATCH = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "wip", "tree_cube"))
os.makedirs(OUT_DIR, exist_ok=True)
os.makedirs(SCRATCH, exist_ok=True)

SHARP_CUBE = math.radians(60)   # bevel segments are 22.5 / 45 deg apart -> smooth; nothing else is sharper
SHARP_BARK = math.radians(70)   # 6-sided trunk is 60 deg per side, so it shades round

# ---------------------------------------------------------------------------------------------
# Palette: same values as build_tree.py (64 x 64; left half vertical foliage gradient, right half bark).
# ---------------------------------------------------------------------------------------------
PW = 64


def hexc(h: str):
    return np.array([int(h[i:i + 2], 16) / 255.0 for i in (1, 3, 5)], np.float32)


GRAD = [(0.00, "#1b6428"), (0.20, "#2a8c34"), (0.45, "#3cb83e"), (0.70, "#5acd48"), (0.86, "#80dc54"),
        (1.00, "#a8e866")]
BARK = {"bark_dark": ("#a44c2c", 0), "bark": ("#c8623a", 1), "bark_light": ("#d97a4c", 2)}
SW_UV = {k: (48 / PW, (cy * 16 + 8) / PW) for k, (_, cy) in BARK.items()}


def palette_pixels():
    pal = np.zeros((PW, PW, 4), np.float32)
    pal[..., 3] = 1.0
    for row in range(PW):
        t = row / (PW - 1)
        for (t0, c0), (t1, c1) in zip(GRAD, GRAD[1:]):
            if t0 <= t <= t1:
                f = (t - t0) / (t1 - t0)
                pal[row, 0:32, :3] = hexc(c0) * (1 - f) + hexc(c1) * f
                break
    for hx, cy in BARK.values():
        pal[cy * 16:(cy + 1) * 16, 32:64, :3] = hexc(hx)
    pal[48:64, 32:64, :3] = hexc("#c8623a")
    return pal


def green_uv(t: float):
    t = min(max(t, 0.0), 1.0)
    return (16 / PW, (1.5 + t * (PW - 3)) / PW)


# ---------------------------------------------------------------------------------------------
# Preview stage: dark #111 background, neutral ambient, key + fill + rim suns, Cycles on CPU
# ---------------------------------------------------------------------------------------------
def setup_stage():
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 32
    scene.cycles.use_denoising = False
    scene.cycles.max_bounces = 3
    scene.view_settings.view_transform = "Standard"
    world = bpy.data.worlds.new("W")
    world.use_nodes = True
    wn, wl = world.node_tree.nodes, world.node_tree.links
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

    sun("Key", 3.0, (55, 0, 30), (1.0, 0.96, 0.9), 0.25)
    sun("Fill", 0.9, (65, 0, -110), (0.85, 0.9, 1.0), 0.5)
    sun("Rim", 1.0, (-60, 0, 150), (1, 1, 1), 0.3)
    cam = bpy.data.objects.new("Cam", bpy.data.cameras.new("Cam"))
    cam.data.lens = 50
    scene.collection.objects.link(cam)
    scene.camera = cam
    return scene, cam


def shot(scene, cam, path, loc, target, res):
    scene.render.resolution_x, scene.render.resolution_y = res
    cam.location = loc
    cam.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)


def add_capsule(x, y=0.0):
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


def add_ground(x, y, radius):
    bpy.ops.mesh.primitive_circle_add(vertices=64, radius=radius, fill_type="NGON", location=(x, y, 0))
    ground = bpy.context.active_object
    gmat = bpy.data.materials.new("Ground")
    gmat.use_nodes = True
    gmat.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.008, 0.008, 0.009, 1)
    ground.data.materials.append(gmat)


def import_glb(path):
    before = set(bpy.context.scene.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    return [o for o in bpy.context.scene.objects if o not in before and o.type == "MESH"][0]


# ---------------------------------------------------------------------------------------------
# Geometry helpers
# ---------------------------------------------------------------------------------------------
def loop_normals(bm, sharp):
    """Per-loop normal: area-weighted average of the faces around the vertex that meet the loop's face at
    no more than `sharp`. Big flat faces dominate, so they stay flat-ish; narrow bevel strips blend."""
    bm.normal_update()
    out = {}
    for f in bm.faces:
        for lp in f.loops:
            n = Vector()
            for g in lp.vert.link_faces:
                if g is f or f.normal.angle(g.normal, 0.0) <= sharp:
                    n += g.normal * g.calc_area()
            out[lp] = n.normalized() if n.length > 1e-9 else f.normal.copy()
    return out


def rbox_sdf(p_local: Vector, half: Vector, r: float) -> float:
    q = Vector((abs(p_local.x) - (half.x - r), abs(p_local.y) - (half.y - r), abs(p_local.z) - (half.z - r)))
    outside = Vector((max(q.x, 0), max(q.y, 0), max(q.z, 0))).length
    return outside + min(max(q.x, q.y, q.z), 0.0) - r


class Part:
    """A finished piece: plain lists, so per-loop normals/UVs survive merging and culling."""

    def __init__(self, bm, normals, uv_of):
        self.co = [v.co.copy() for v in bm.verts]
        idx = {v: i for i, v in enumerate(bm.verts)}
        self.faces = []   # (vert indices, loop normals, loop uvs)
        for f in bm.faces:
            self.faces.append(([idx[l.vert] for l in f.loops], [normals[l] for l in f.loops],
                               [uv_of(f, l, normals[l]) for l in f.loops]))


def make_cube(center: Vector, dims: Vector, rot: Matrix, bevel: float):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    for v in bm.verts:
        v.co = Vector((v.co.x * dims.x, v.co.y * dims.y, v.co.z * dims.z))
    bmesh.ops.bevel(bm, geom=list(bm.edges), offset=bevel, offset_type="OFFSET",
                    segments=2, profile=0.5, affect="EDGES", clamp_overlap=True)
    M = Matrix.Translation(center) @ rot
    bm.transform(M)
    bm.normal_update()
    return bm, M


def tube(bm, pts, radii, sides, twist=0.0, cap_end=True, cap_start=False, flat_start=False):
    rings = []
    for i, (p, r) in enumerate(zip(pts, radii)):
        d = (pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]).normalized()
        if flat_start and i < 2:   # ground rings stay level, so the base sits exactly at its z
            d = Vector((0, 0, 1))
        ref = Vector((1, 0, 0)) if abs(d.x) < 0.9 else Vector((0, 1, 0))
        side = d.cross(ref).normalized()
        other = side.cross(d).normalized()
        ring = []
        for k in range(sides):
            a = twist + k * TAU / sides
            rr = r[k] if isinstance(r, (list, tuple)) else r
            ring.append(bm.verts.new(p + (side * math.cos(a) + other * math.sin(a)) * rr))
        rings.append(ring)
    for a_ring, b_ring in zip(rings, rings[1:]):
        for k in range(sides):
            bm.faces.new((a_ring[k], a_ring[(k + 1) % sides], b_ring[(k + 1) % sides], b_ring[k]))
    if cap_start:
        bm.faces.new(list(reversed(rings[0])))
    if cap_end:
        bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)


def bezier(p0, p1, p2, p3, t):
    u = 1 - t
    return p0 * u ** 3 + p1 * 3 * u * u * t + p2 * 3 * u * t * t + p3 * t ** 3


# ---------------------------------------------------------------------------------------------
# One tree
# ---------------------------------------------------------------------------------------------
def build(name: str):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    P = dict(PRESETS.get(name, dict(PRESETS["tree_cube_01"], seed=zlib.crc32(name.encode()) % 10000)))
    for k, v in OVERRIDES.items():
        P[k] = int(float(v)) if k in ("seed", "cubes") else float(v)
    rng = random.Random(int(P["seed"]))
    H, W, n = P["height"], P["width"], int(P["cubes"])

    # --- canopy layout in unit space: a dome. One crown cube on top; big trees get an upper ring and a
    # lower ring of similar-sized cubes, small trees one crown cube plus 1-2 smaller cubes lower down ---
    lay = []   # (centre, edge size)
    a0 = rng.uniform(0, TAU)

    def ring(count, radius, z, smin, smax, phase):
        for k in range(count):
            a = a0 + (k + phase + rng.uniform(-0.12, 0.12)) * TAU / count
            r = radius * rng.uniform(0.9, 1.1)
            lay.append((Vector((r * math.cos(a), r * math.sin(a), z + rng.uniform(-0.07, 0.07))),
                        rng.uniform(smin, smax)))

    if n >= 5:
        lay.append((Vector((rng.uniform(-0.06, 0.06), rng.uniform(-0.06, 0.06), 0.52)), rng.uniform(0.8, 0.86)))
        upper = 2 if n >= 6 else 1
        lower = n - 1 - upper
        ring(upper, 0.36, 0.14, 0.7, 0.78, 0.25)
        ring(lower, 0.58, -0.24, 0.62, 0.74, 0.0)
    else:
        lay.append((Vector((rng.uniform(-0.05, 0.05), rng.uniform(-0.05, 0.05), 0.40)), 1.0))
        sizes = [0.62, 0.5, 0.46]
        for k in range(n - 1):
            a = a0 + k * TAU * rng.uniform(0.36, 0.5)
            r = 0.5 * rng.uniform(0.95, 1.05)
            lay.append((Vector((r * math.cos(a), r * math.sin(a), -0.02 - 0.12 * k)),
                        sizes[min(k, 2)] * rng.uniform(0.95, 1.05)))
    rots = []
    for _ in lay:
        tilt_axis = Vector((rng.uniform(-1, 1), rng.uniform(-1, 1), 0)).normalized()
        rots.append(Matrix.Rotation(rng.uniform(0, TAU), 4, "Z")
                    @ Matrix.Rotation(math.radians(rng.uniform(12, 32)), 4, tilt_axis))
    aspect = [Vector((rng.uniform(0.92, 1.08), rng.uniform(0.92, 1.08), rng.uniform(0.88, 1.0))) for _ in lay]

    def canopy(k_scale: float, lift: float):
        out = []
        for (c, s), R, asp in zip(lay, rots, aspect):
            dims = asp * s * k_scale
            centre = c * k_scale + Vector((0, 0, lift))
            bm, M = make_cube(centre, dims, R, P["bevel"] * s * k_scale)
            out.append((bm, M, dims / 2, P["bevel"] * s * k_scale))
        return out

    # measure at unit scale, then rebuild at the scale that gives the requested width / height
    probe = canopy(1.0, 0.0)
    xs = [v.co.x for bm, *_ in probe for v in bm.verts]
    ys = [v.co.y for bm, *_ in probe for v in bm.verts]
    zs = [v.co.z for bm, *_ in probe for v in bm.verts]
    k_scale = W / (0.5 * ((max(xs) - min(xs)) + (max(ys) - min(ys))))
    lift = H - max(zs) * k_scale
    canopy_bottom = lift + min(zs) * k_scale
    for bm, *_ in probe:
        bm.free()
    cubes = canopy(k_scale, lift)
    top_c = lay[0][0] * k_scale + Vector((0, 0, lift))

    # --- trunk: thin, gently S-bent tube from the ground into the top cube ---
    tr = max(1.0, 0.5 * H / 3.6 + 0.5 * W / 2.4)   # thickness scale; never thinner than ~15 cm mid-trunk
    base = Vector((0, 0, -SINK))
    top = Vector((top_c.x * 0.8, top_c.y * 0.8, top_c.z - 0.1 * k_scale))
    bend_dir = Vector((rng.uniform(-1, 1), rng.uniform(-1, 1), 0)).normalized()
    bend = P["bend"] * rng.uniform(0.85, 1.15)
    c1 = Vector((0, 0, top.z * 0.36)) + bend_dir * bend * 1.6
    c2 = top - Vector((0, 0, top.z * 0.36)) - bend_dir * bend * 0.9
    ts = [0.0, 0.04, 0.12, 0.3, 0.5, 0.7, 0.86, 1.0]
    pts = [bezier(base, c1, c2, top, t) for t in ts]
    pts[0] = base
    pts[1] = Vector((pts[1].x, pts[1].y, 0.07))
    radii = [0.16, 0.12, 0.105, 0.096, 0.088, 0.08, 0.072, 0.064]
    bm_trunk = bmesh.new()
    S = 6
    twist = rng.uniform(0, TAU)
    rr = []
    for i, r in enumerate(radii):
        if i == 0:
            rr.append([r * tr * (1.22 if k % 2 == 0 else 0.9) * rng.uniform(0.95, 1.05) for k in range(S)])
        else:
            rr.append([r * tr * rng.uniform(0.96, 1.04) for _ in range(S)])
    tube(bm_trunk, pts, rr, S, twist, cap_end=True, cap_start=True, flat_start=True)

    # --- branches from the trunk into side cubes that sit well off the trunk line ---
    branch_bms = []
    side = sorted(range(1, len(lay)), key=lambda i: -((cubes[i][1].translation.xy).length))
    nb = 2 if len(lay) >= 5 else (1 if len(lay) >= 2 else 0)
    for bi in side[:nb]:
        tgt = cubes[bi][1].translation
        z0 = min(canopy_bottom - 0.05, tgt.z - 0.35 * k_scale) if bi == side[0] else tgt.z - 0.25 * k_scale
        z0 = max(z0, canopy_bottom * 0.6)
        # point on the trunk polyline at height z0
        start = pts[0]
        for a, b in zip(pts, pts[1:]):
            if a.z <= z0 <= b.z:
                start = a.lerp(b, (z0 - a.z) / max(b.z - a.z, 1e-6))
                break
        mid = start.lerp(tgt, 0.55) + Vector((0, 0, -0.08 * k_scale))
        bpts = [start, start.lerp(mid, 0.5) + Vector((0, 0, 0.02)), mid, tgt]
        bm_b = bmesh.new()
        br = [0.05 * tr, 0.044 * tr, 0.038 * tr, 0.03 * tr]
        tube(bm_b, bpts, br, 5, rng.uniform(0, TAU), cap_end=True)
        branch_bms.append(bm_b)

    # --- shading normals, colours, culling ---
    def cube_uv_for(bm):
        z0 = min(v.co.z for v in bm.verts)
        z1 = max(v.co.z for v in bm.verts)

        def cube_uv(f, lp, nrm):
            z = lp.vert.co.z
            h = min(max((z - canopy_bottom) / max(H - canopy_bottom, 1e-6), 0.0), 1.0)   # in the canopy
            c = (z - z0) / max(z1 - z0, 1e-6)                                          # within this cube
            t = 0.40 + 0.58 * nrm.z + 0.20 * (h - 0.5) + 0.22 * (c - 0.5)
            if nrm.z < -0.5:
                t = min(t, 0.04)
            return green_uv(t)
        return cube_uv

    parts = []
    for bm, *_ in cubes:
        parts.append(Part(bm, loop_normals(bm, SHARP_CUBE), cube_uv_for(bm)))
    parts.append(Part(bm_trunk, loop_normals(bm_trunk, SHARP_BARK),
                      lambda f, lp, n_: SW_UV["bark_dark" if lp.vert.co.z < 0.05 else "bark"]))
    for bm_b in branch_bms:
        parts.append(Part(bm_b, loop_normals(bm_b, SHARP_BARK), lambda f, lp, n_: SW_UV["bark"]))
    occluders = [(M.inverted(), half, r) for _, M, half, r in cubes]

    V, F, LN, LUV = [], [], [], []
    culled = 0
    for pi, part in enumerate(parts):
        own = pi if pi < len(cubes) else -1
        remap = {}
        for vids, nrms, uvs in part.faces:
            hidden = False
            for oi, (Minv, half, r) in enumerate(occluders):
                if oi == own:
                    continue
                if all(rbox_sdf(Minv @ part.co[i], half, r) < -0.03 for i in vids):
                    hidden = True
                    break
            if hidden:
                culled += 1
                continue
            face = []
            for i in vids:
                if i not in remap:
                    remap[i] = len(V)
                    V.append(part.co[i])
                face.append(remap[i])
            F.append(face)
            LN.extend(nrms)
            LUV.extend(uvs)
    for bm, *_ in cubes:
        bm.free()
    bm_trunk.free()
    for b in branch_bms:
        b.free()

    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata([tuple(v) for v in V], [], F)
    mesh.update()
    uvl = mesh.uv_layers.new(name="UVMap")
    uvl.data.foreach_set("uv", [c for uv in LUV for c in uv])
    mesh.shade_smooth()
    mesh.normals_split_custom_set([tuple(n) for n in LN])

    pal = palette_pixels()
    img = bpy.data.images.new("tree_cube_palette", PW, PW, alpha=False)
    img.pixels.foreach_set(pal.ravel())
    img.filepath_raw = os.path.join(SCRATCH, "tree_cube_palette.png")
    img.file_format = "PNG"
    img.save()
    img.pack()

    mat = bpy.data.materials.new("TreeCubeMat")
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = img
    tex.interpolation = "Linear"
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 0.85
    mesh.materials.append(mat)
    tree = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(tree)

    tris = sum(len(p.vertices) - 2 for p in mesh.polygons)
    xs = [v.co.x for v in mesh.vertices]
    ys = [v.co.y for v in mesh.vertices]
    zs = [v.co.z for v in mesh.vertices]
    print(f"[tree_cube] {name} params={P} verts={len(mesh.vertices)} tris={tris} culled_faces={culled} "
          f"bbox x[{min(xs):.2f},{max(xs):.2f}] y[{min(ys):.2f},{max(ys):.2f}] z[{min(zs):.2f},{max(zs):.2f}] "
          f"size=({max(xs)-min(xs):.2f}, {max(ys)-min(ys):.2f}, {max(zs)-min(zs):.2f}) "
          f"canopy_bottom={canopy_bottom:.2f}")

    blend = os.path.join(OUT_DIR, f"{name}.blend")
    bpy.ops.wm.save_as_mainfile(filepath=blend)
    if os.path.exists(blend + "1"):
        os.remove(blend + "1")
    for ob in bpy.context.scene.objects:
        ob.select_set(ob == tree)
    bpy.context.view_layer.objects.active = tree
    glb = os.path.join(OUT_DIR, f"{name}.glb")
    bpy.ops.export_scene.gltf(filepath=glb, export_format="GLB", use_selection=True)
    print("[tree_cube] exported ->", glb)

    if not PREVIEW_DIR:
        return
    os.makedirs(PREVIEW_DIR, exist_ok=True)
    bpy.data.objects.remove(tree)
    ob = import_glb(glb)
    me = ob.data
    print(f"[tree_cube] re-imported: verts={len(me.vertices)} polys={len(me.polygons)} "
          f"smooth={sum(p.use_smooth for p in me.polygons)} custom_normals={me.has_custom_normals} "
          f"materials={len(me.materials)} images={[i.name for i in bpy.data.images]}")
    add_ground(0, 0, 4.0)
    scene, cam = setup_stage()
    path = lambda s: os.path.join(PREVIEW_DIR, f"{name}_{s}.png")
    tgt = Vector((0, 0, H * 0.52))
    ext = max(H * 1.18, W * 1.25 * 780 / 600)
    d = ext / (2 * math.tan(math.atan(18 / 50)))
    az = math.radians(-35)
    el = math.radians(14)
    shot(scene, cam, path("three_quarter"),
         tgt + Vector((math.sin(-az) * math.cos(el), -math.cos(az) * math.cos(el), math.sin(el))) * d, tgt,
         (600, 780))
    el = math.radians(55)
    ext = max(H, W) * 1.45
    d = ext / (2 * math.tan(math.atan(18 / 50)))
    tgt = Vector((0, 0, H * 0.45))
    shot(scene, cam, path("game"),
         tgt + Vector((math.sin(-az) * math.cos(el), -math.cos(az) * math.cos(el), math.sin(el))) * d, tgt,
         (700, 700))
    add_capsule(-W / 2 - 0.65)
    ref = os.path.join(OUT_DIR, "tree_01.glb")
    if os.path.exists(ref):
        r_ob = import_glb(ref)
        r_ob.location.x = W / 2 + 1.5
    x_mid = (-W / 2 - 0.9 + W / 2 + 2.8) / 2
    tgt = Vector((x_mid, 0, 1.8))
    d = (W + 3.9) * 1.15 / (2 * math.tan(math.atan(18 / 50)))
    shot(scene, cam, path("scale"), tgt + Vector((0.25, -1, 0.18)).normalized() * d, tgt, (900, 620))


for nm in NAMES:
    build(nm)
print("[tree_cube] done")
