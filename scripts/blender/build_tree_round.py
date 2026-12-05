"""Build stylized low-poly ROUND-CANOPY trees (terrain props) procedurally in Blender.

Run through the shared wrapper (Git Bash, cwd D:\\JetBrains):
    bash wip/run_blender.sh --python scripts/blender/build_tree_round.py -- <out_dir> <preview_dir|-> <name> [<name> ...] [key=value ...]

<name> picks a preset from PRESETS (tree_round_01, tree_round_02); key=value pairs override the preset of
every named tree (seed=<int> height=<m> width=<m> lean=<m> ...). Same seed + params -> same tree.
"-" as <preview_dir> skips previews. Unknown names start from tree_round_01's params, so
`tree_round_03 seed=7` makes a new variant.

Writes into <out_dir>:
    <name>.glb     one mesh, one material, embedded 64x64 palette texture (what Godot imports)
    <name>.blend   editable source (palette packed)
Previews (rendered from the re-imported .glb, Cycles CPU) into <preview_dir>:
    <name>_three_quarter.png, <name>_game.png (55 deg down), <name>_scale.png (1.7 m capsule + tree_01.glb)

Look: a curved, flared orange-brown trunk that runs up into the main canopy, short branches forking off it,
each carrying a soft, squashed, slightly lumpy low-poly blob (lighter yellow-green on top, darker underneath).
The palette is identical to build_tree.py's (foliage gradient strip + bark swatches). Smooth shading with a
sharp-edge angle threshold, exported as split normals.

Conventions: 1 unit = 1 m, Z up (exported Y up), origin at the trunk's bottom centre, trunk base sunk 2.5 cm.
"""
import math
import os
import random
import sys

import bmesh
import bpy
import numpy as np
from mathutils import Euler, Vector

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
TAU = 2 * math.pi
SINK = 0.025
SHARP_CANOPY = math.radians(62)   # blob facets (~30-40 deg apart) blend; only creased lumps stay crisp
SHARP_BARK = math.radians(70)

# ---------------------------------------------------------------------------------------------
# Presets. height = target top of the canopy, width = main canopy width (x/y), lean = horizontal offset of
# the main canopy from the trunk base, fork = where (0..1 along the trunk) the side branch leaves.
# blobs: extra lobes/side blobs, each (kind, angle offset deg, horizontal dist, dz, radius)
#   kind "lobe"  -> fused to the main canopy, no branch
#   kind "side"  -> on its own branch off the trunk (dist/dz measured from the trunk fork point)
# ---------------------------------------------------------------------------------------------
PRESETS = {
    "tree_round_01": dict(seed=3, height=3.5, width=2.4, lean=0.30, trunk_r=0.19, fork=0.42,
                          rz_top=1.00, rz_bot=0.66,
                          blobs=[("lobe", 110, 0.88, -0.30, 0.56),
                                 ("lobe", -125, 0.82, -0.22, 0.50),
                                 ("side", 15, 1.00, 0.20, 0.38)]),
    "tree_round_02": dict(seed=21, height=2.6, width=1.8, lean=0.55, trunk_r=0.15, fork=0.58,
                          rz_top=0.95, rz_bot=0.62,
                          lump=0.17, blobs=[("branch", -75, 0.50, 0.0, 0.0)]),
}


def params_for(name, overrides):
    P = dict(PRESETS.get(name, PRESETS["tree_round_01"]))
    for k, v in overrides.items():
        P[k] = int(float(v)) if k == "seed" else float(v)
    return P


# ---------------------------------------------------------------------------------------------
# Palette: identical colour values to build_tree.py (64 x 64; left half vertical foliage gradient,
# right half 16 px bark swatches). Row 0 of the array = bottom of the image (v = 0).
# ---------------------------------------------------------------------------------------------
PW = 64


def hexc(h: str):
    return np.array([int(h[i:i + 2], 16) / 255.0 for i in (1, 3, 5)], np.float32)


GRAD = [(0.00, "#1b6428"), (0.20, "#2a8c34"), (0.45, "#3cb83e"), (0.70, "#5acd48"), (0.86, "#80dc54"),
        (1.00, "#a8e866")]
BARK = {"bark_dark": ("#a44c2c", 0), "bark": ("#c8623a", 1), "bark_light": ("#d97a4c", 2)}
SW_UV = {k: (48 / PW, (cy * 16 + 8) / PW) for k, (_, cy) in BARK.items()}


def make_palette(scratch_dir):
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
    img = bpy.data.images.new("tree_palette", PW, PW, alpha=False)
    img.pixels.foreach_set(pal.ravel())
    os.makedirs(scratch_dir, exist_ok=True)
    img.filepath_raw = os.path.join(scratch_dir, "tree_round_palette.png")
    img.file_format = "PNG"
    img.save()
    img.pack()
    return img


def green_uv(t: float):
    t = min(max(t, 0.0), 1.0)
    return (16 / PW, (1.5 + t * (PW - 3)) / PW)


def smoothstep(x):
    x = min(max(x, 0.0), 1.0)
    return x * x * (3 - 2 * x)


# ---------------------------------------------------------------------------------------------
# Mesh helpers
# ---------------------------------------------------------------------------------------------
def new_bm():
    bm = bmesh.new()
    bm.loops.layers.uv.new("UVMap")
    return bm


def finish(bm, sharp_angle):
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
    """Triangulate the band between two closed rings of (vert, angle) with any vertex counts."""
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


def bez(p, t):
    """Cubic Bezier through control points p[0..3]."""
    u = 1 - t
    return p[0] * u ** 3 + p[1] * 3 * u * u * t + p[2] * 3 * u * t * t + p[3] * t ** 3


def tube(bm, pts, radii, sides, rng, flat_first=False, root=False, twist=0.0, cap_end=True):
    """Few-sided tube along pts with parallel-transported frames. Returns the rings."""
    rings = []
    n_prev = None
    for i, (p, r) in enumerate(zip(pts, radii)):
        d = (pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]).normalized()
        if flat_first and i <= 1:
            d = Vector((0, 0, 1))
        if n_prev is None:
            n = Vector((1, 0, 0)) - d * d.x
            if n.length < 1e-4:
                n = Vector((0, 1, 0)) - d * d.y
        else:
            n = n_prev - d * n_prev.dot(d)
        n.normalize()
        n_prev = n
        b = d.cross(n).normalized()
        ring = []
        for k in range(sides):
            a = twist + k * TAU / sides + i * 0.21
            rr = r * rng.uniform(0.94, 1.06)
            if root and i == 0:
                rr *= 1.22 if k % 2 == 0 else 0.9
            elif root and i == 1:
                rr *= 1.08 if k % 2 == 0 else 0.96
            ring.append(bm.verts.new(p + (n * math.cos(a) + b * math.sin(a)) * rr))
        rings.append(ring)
    for ra, rb in zip(rings, rings[1:]):
        for k in range(sides):
            bm.faces.new((ra[k], ra[(k + 1) % sides], rb[(k + 1) % sides], rb[k]))
    if flat_first:
        bm.faces.new(list(reversed(rings[0])))
    if cap_end:
        bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return rings


# ---------------------------------------------------------------------------------------------
# Canopy blob: a squashed, slightly lumpy low-poly ball (staggered latitude rings -> triangle facets)
# ---------------------------------------------------------------------------------------------
def make_blob(rng, c, rx, rz_top, rz_bot, segs, n_rings, lumps=3, lump_amp=0.07, jitter=0.03, tint=0.0):
    bm = new_bm()
    rot = rng.uniform(0, TAU)
    sy = rng.uniform(0.92, 1.0)
    bumps = []
    for _ in range(lumps):
        u = Vector((rng.uniform(-1, 1), rng.uniform(-1, 1), rng.uniform(-0.2, 1.0))).normalized()
        bumps.append((u, rng.uniform(0.6, 1.0) * lump_amp))

    def place(phi, th):
        d = Vector((math.sin(phi) * math.cos(th), math.sin(phi) * math.sin(th), math.cos(phi)))
        L = 1 + sum(a * math.exp((d.dot(u) - 1) / 0.22) for u, a in bumps) + rng.uniform(-jitter, jitter)
        z = d.z * (rz_top if d.z > 0 else rz_bot)
        # rotate the squash in xy so the long axis is random
        x, y = d.x * rx, d.y * rx * sy
        cr, sr = math.cos(rot), math.sin(rot)
        return c + Vector((x * cr - y * sr, x * sr + y * cr, z)) * L

    # Latitudes: denser around the equator / bottom rim so the soft rim reads, coarser on the dome.
    phis = [math.pi * (i + 1) / (n_rings + 1) for i in range(n_rings)]
    phis = [p + 0.10 * math.sin(p) * (p - math.pi / 2) for p in phis]
    rings = []
    for i, phi in enumerate(phis):
        ring = []
        for k in range(segs):
            th = (k + 0.5 * (i % 2) + rng.uniform(-0.12, 0.12)) * TAU / segs
            ring.append((bm.verts.new(place(phi, th)), th))
        rings.append(ring)
    top = bm.verts.new(place(0.0, 0.0))
    bot = bm.verts.new(place(math.pi, 0.0))
    for k in range(segs):
        bm.faces.new((rings[0][k][0], rings[0][(k + 1) % segs][0], top))
        bm.faces.new((rings[-1][(k + 1) % segs][0], rings[-1][k][0], bot))
    for ra, rb in zip(rings, rings[1:]):
        zipper(bm, ra, rb)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    finish(bm, SHARP_CANOPY)

    uv = bm.loops.layers.uv.active
    for f in bm.faces:
        for lp in f.loops:
            dz = lp.vert.co.z - c.z
            hz = dz / rz_top if dz > 0 else dz / rz_bot
            s = smoothstep((hz + 0.6) / 1.5)
            lp[uv].uv = green_uv(0.03 + 0.85 * s + tint)
    return bm


# ---------------------------------------------------------------------------------------------
# Tree assembly
# ---------------------------------------------------------------------------------------------
def build_tree(name, P):
    rng = random.Random(int(P["seed"]))
    H = P["height"]
    W = P["width"]
    lean_dir = rng.uniform(0, TAU)
    side = Vector((math.cos(lean_dir), math.sin(lean_dir), 0))
    perp = Vector((-side.y, side.x, 0))

    # Main canopy: squashed dome whose top lands at H.
    R = W / 2 / 1.06                       # lumps push the silhouette out a little
    rz_top = P["rz_top"] * R
    rz_bot = P["rz_bot"] * R
    cz = H - rz_top * 1.02
    cc = side * P["lean"] + Vector((0, 0, cz))
    parts = []

    # Trunk: S-curve from the base up into the canopy's belly.
    tr = P["trunk_r"]
    top = cc + Vector((0, 0, -0.15 * rz_bot))
    ctrl = [Vector((0, 0, -SINK)),
            Vector((0, 0, 0.32 * cz)) - side * 0.10 * P["lean"] + perp * 0.05,
            side * 1.15 * P["lean"] + Vector((0, 0, 0.60 * cz)) - perp * 0.04,
            top]
    ts = [0.0, 0.05, 0.13, 0.25, 0.38, 0.52, 0.66, 0.80, 0.91, 1.0]
    pts = [bez(ctrl, t) for t in ts]
    pts[0] = Vector((0, 0, -SINK))
    pts[1] = Vector((pts[1].x, pts[1].y, 0.13))
    flare = [1.75, 1.32, 1.12]   # soft root flare over the first three rings
    radii = [tr * (flare[i] if i < 3 else 1.0) * (1 - 0.45 * t) for i, t in enumerate(ts)]
    bm = new_bm()
    tube(bm, pts, radii, 7, rng, flat_first=True, root=True, twist=rng.uniform(0, TAU))
    paint_swatch(bm, lambda f: "bark_dark" if f.calc_center_median().z < 0.05 else "bark")
    finish(bm, SHARP_BARK)
    parts.append(bm)

    def trunk_at(t):
        return bez(ctrl, t), tr * (1 - 0.45 * t)

    def branch(t0, end, r_end, bend_up=0.25):
        start, r0 = trunk_at(t0)
        mid = start.lerp(end, 0.5) + Vector((0, 0, bend_up * (end - start).length * 0.4))
        out = (end - start)
        bpts = [start - out.normalized() * 0.3 * r0, start.lerp(mid, 0.6), mid.lerp(end, 0.55), end]
        brad = [r0 * 0.80, r0 * 0.70, r0 * 0.5 + r_end * 0.35, r_end]
        bmb = new_bm()
        tube(bmb, bpts, brad, 6, rng, twist=rng.uniform(0, TAU))
        paint_swatch(bmb, lambda f: "bark")
        finish(bmb, SHARP_BARK)
        parts.append(bmb)

    segs_main = 11 if W > 2.0 else 10
    parts.append(make_blob(rng, cc, R, rz_top, rz_bot, segs_main, 6, lumps=4, lump_amp=P.get("lump", 0.12), tint=0.05))

    for kind, ang_deg, dist, dz, r in P["blobs"]:
        a = lean_dir + math.radians(ang_deg)
        d = Vector((math.cos(a), math.sin(a), 0))
        if kind == "lobe":
            c = cc + d * dist + Vector((0, 0, dz))
            parts.append(make_blob(rng, c, r, 0.86 * r, 0.74 * r, 9, 4, lumps=2, lump_amp=0.07, tint=-0.03))
        elif kind == "side":
            fp, _ = trunk_at(P["fork"])
            c = Vector((fp.x, fp.y, 0)) + d * dist + Vector((0, 0, fp.z + dz))
            branch(P["fork"], c + Vector((0, 0, -0.25 * r)), 0.06)
            parts.append(make_blob(rng, c, r, 0.82 * r, 0.68 * r, 8, 4, lumps=2, lump_amp=0.06, tint=-0.02))
        elif kind == "branch":   # short second branch forking up into the main canopy
            end = cc + d * dist + Vector((0, 0, -0.35 * rz_bot))
            branch(P["fork"], end, 0.075, bend_up=0.4)

    final = bmesh.new()
    for b in parts:
        tmp = bpy.data.meshes.new("tmp")
        b.to_mesh(tmp)
        final.from_mesh(tmp)
        bpy.data.meshes.remove(tmp)
        b.free()
    mesh = bpy.data.meshes.new(name)
    final.to_mesh(mesh)
    final.free()
    return mesh


def make_material(img):
    mat = bpy.data.materials.new("TreeMat")
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = img
    tex.interpolation = "Linear"
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 0.85
    return mat


# ---------------------------------------------------------------------------------------------
# Preview stage (dark #111 background, neutral ambient, key + fill + rim suns), Cycles CPU
# ---------------------------------------------------------------------------------------------
def setup_stage():
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 24
    scene.cycles.use_denoising = False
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

    def sun(nm, energy, rot, color, angle):
        ob = bpy.data.objects.new(nm, bpy.data.lights.new(nm, "SUN"))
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


def shot(scene, cam, path, loc, target, res=(640, 760)):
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


def bbox(me, loc=Vector()):
    xs = [v.co.x + loc.x for v in me.vertices]
    ys = [v.co.y + loc.y for v in me.vertices]
    zs = [v.co.z + loc.z for v in me.vertices]
    return (min(xs), max(xs)), (min(ys), max(ys)), (min(zs), max(zs))


# ---------------------------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------------------------
OUT_DIR = os.path.abspath(argv[0] if argv else ".")
PREVIEW_DIR = os.path.abspath(argv[1]) if len(argv) > 1 and argv[1] not in ("", "-") else None
NAMES = [a for a in argv[2:] if "=" not in a] or ["tree_round_01"]
OVR = dict(a.split("=", 1) for a in argv[2:] if "=" in a)
SCRATCH = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "wip", "tree_round"))
APPROVED = os.path.join(OUT_DIR, "tree_01.glb")
os.makedirs(OUT_DIR, exist_ok=True)

for NAME in NAMES:
    P = params_for(NAME, OVR)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    img = make_palette(SCRATCH)
    mesh = build_tree(NAME, P)
    mesh.materials.append(make_material(img))
    tree = bpy.data.objects.new(NAME, mesh)
    bpy.context.scene.collection.objects.link(tree)
    tris = sum(len(p.vertices) - 2 for p in mesh.polygons)
    (x0, x1), (y0, y1), (z0, z1) = bbox(mesh)
    print(f"[tree_round] {NAME} seed={P['seed']} verts={len(mesh.vertices)} tris={tris} "
          f"bbox x[{x0:.2f},{x1:.2f}] y[{y0:.2f},{y1:.2f}] z[{z0:.3f},{z1:.2f}] "
          f"size=({x1 - x0:.2f}, {y1 - y0:.2f}, {z1 - z0:.2f})")

    blend = os.path.join(OUT_DIR, f"{NAME}.blend")
    bpy.ops.wm.save_as_mainfile(filepath=blend)
    if os.path.exists(blend + "1"):
        os.remove(blend + "1")
    for ob in bpy.context.scene.objects:
        ob.select_set(ob == tree)
    bpy.context.view_layer.objects.active = tree
    GLB = os.path.join(OUT_DIR, f"{NAME}.glb")
    bpy.ops.export_scene.gltf(filepath=GLB, export_format="GLB", use_selection=True)
    print("[tree_round] exported ->", GLB)

    if not PREVIEW_DIR:
        continue
    os.makedirs(PREVIEW_DIR, exist_ok=True)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    ob = import_glb(GLB)
    me = ob.data
    print(f"[tree_round] re-imported {NAME}: verts={len(me.vertices)} polys={len(me.polygons)} "
          f"smooth={sum(p.use_smooth for p in me.polygons)} custom_normals={me.has_custom_normals} "
          f"materials={len(me.materials)} images={len(bpy.data.images)}")
    scene, cam = setup_stage()
    (x0, x1), (y0, y1), (z0, z1) = bbox(me)
    H = z1
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
    k = max(H, (x1 - x0) * 1.3) / 4.0
    tgt = (cx, cy, H * 0.5)
    path = lambda n: os.path.join(PREVIEW_DIR, f"{NAME}_{n}.png")
    shot(scene, cam, path("three_quarter"), (cx + 4.6 * k, cy - 5.8 * k, H * 0.5 + 1.35 * k), tgt)
    el = math.radians(55)
    dist = 8.6 * k
    shot(scene, cam, path("game"),
         (cx + dist * math.cos(el) * 0.5, cy - dist * math.cos(el) * 0.866, H * 0.4 + dist * math.sin(el)),
         (cx, cy, H * 0.4), (720, 640))
    # Scale: capsule left, this tree centre, approved pine right.
    add_capsule(cx - (x1 - x0) / 2 - 0.9, cy)
    if os.path.exists(APPROVED):
        pine = import_glb(APPROVED)
        pine.location = (cx + (x1 - x0) / 2 + 1.6, cy, 0)
    add_ground(cx + 0.3, cy, 5.0)
    shot(scene, cam, path("scale"), (cx + 0.6, cy - 12.5, 3.2), (cx + 0.3, cy, 1.7), (900, 640))
print("[tree_round] done ->", OUT_DIR)
