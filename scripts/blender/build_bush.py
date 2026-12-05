"""Build stylized low-poly bushes (terrain props) procedurally in Blender.

Run through the wrapper from Git Bash in D:\\JetBrains (several models per run is fine):
    bash wip/run_blender.sh --python scripts/blender/build_bush.py -- <out_dir> <preview_dir|-> <name|all> [key=value ...]

<name> picks a preset from PRESETS (bush_01 .. bush_04), "all" builds every preset. Overrides:
    seed=<int>  kind=pointed|round|cube|small  width=<m>  height=<m>  scale=0|1 (scale/lineup previews)
A new variant is just a new name plus kind/seed/size, e.g.  bush_05 kind=round seed=7 width=1.0 height=0.55
Same seed + same params -> same bush. "-" as <preview_dir> skips previews.

Kinds (see the reference sheet):
    pointed  3-4 low chunky four-sided pyramids with rounded corners, leaning apart
    round    3-4 overlapping soft squashed domes, clover-like from above
    cube     a low wide soft rounded cube, a small one sitting on it, two smaller ones at its sides
    small    two clearly separate domes (two lobes with a waist between them)

Writes into <out_dir>:
    <name>.glb          one mesh, one material, embedded 64x64 palette (identical to tree_palette.png)
    <name>.blend        editable source (palette packed)
    bush_palette.png    copy of ../tree/tree_palette.png
Previews (rendered from the re-imported .glb, Cycles CPU):
    <name>_three_quarter.png, <name>_game.png (55 deg down, close), <name>_scale.png (1.7 m capsule + tree_01.glb),
    and with name=all also bush_lineup.png (every built bush + capsule + tree_01) and bush_game_far.png
    (the same row seen like the game camera: 55 deg down, 30 m away, 38 deg vertical FOV at 1080p pixel density).

Conventions: 1 unit = 1 m, Z up (exported Y up), origin at the bottom centre, bases sunk ~2.5 cm.
Geometry: every piece is a stack of rings, with one ring at the top of a "ground band" so the colour can
change quickly there. Shading: all faces smooth with custom split normals: analytic soft normals for domes
(ellipsoid) and cubes (rounded box: flat faces, rolled edges), area-weighted for pyramids (flat sides, soft
corners); bottom caps flat. Colour = UVs along the tree foliage gradient: each lobe is dark at its foot and light
on its crown, and everything within ~20 cm of the ground is pushed darker still (reads from the high game camera).
"""
import math
import os
import random
import shutil
import sys

import bpy
from mathutils import Euler, Matrix, Vector

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
TAU = 2 * math.pi
SINK = 0.025
ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
TREE_DIR = os.path.join(ROOT, "assets", "models", "terrain", "tree")

PRESETS = {
    "bush_01": dict(kind="pointed", seed=101, width=1.2, height=0.8),
    "bush_02": dict(kind="round", seed=202, width=1.3, height=0.7),
    "bush_03": dict(kind="cube", seed=303, width=1.0, height=0.7),
    "bush_04": dict(kind="small", seed=404, width=0.8, height=0.5),
}
DEFAULT = dict(kind="round", seed=1, width=1.0, height=0.6, scale=1)

OUT_DIR = os.path.abspath(argv[0] if argv else ".")
PREVIEW_DIR = os.path.abspath(argv[1]) if len(argv) > 1 and argv[1] not in ("", "-") else None
NAME_ARG = argv[2] if len(argv) > 2 else "all"
OVERRIDES = {}
for kv in argv[3:]:
    k, v = kv.split("=", 1)
    OVERRIDES[k] = v if k == "kind" else (int(float(v)) if k in ("seed", "scale") else float(v))
os.makedirs(OUT_DIR, exist_ok=True)
PALETTE_PATH = os.path.join(OUT_DIR, "bush_palette.png")
if not os.path.exists(PALETTE_PATH):
    shutil.copyfile(os.path.join(TREE_DIR, "tree_palette.png"), PALETTE_PATH)
PW = 64


def green_uv(t: float):
    """Same mapping as build_tree.py: the left half of the palette is a vertical green gradient."""
    t = min(max(t, 0.0), 1.0)
    return (16 / PW, (1.5 + t * (PW - 3)) / PW)


def smooth01(x: float) -> float:
    x = min(max(x, 0.0), 1.0)
    return x * x * (3 - 2 * x)


def interp(x, pts):
    if x <= pts[0][0]:
        return pts[0][1]
    for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
        if x <= x1:
            return y0 + (y1 - y0) * (x - x0) / (x1 - x0)
    return pts[-1][1]


# Lobe tone along its own height (0 = foot, 1 = crown): dark skirt, quick rise, light crown.
LOBE_TONE = [(0.0, 0.02), (0.26, 0.07), (0.40, 0.28), (0.58, 0.55), (0.80, 0.80), (1.0, 0.96)]
BAND_H = 0.28   # m above the ground where everything is pushed darker


def tone(f, nz, z, stacked):
    t = interp(f, LOBE_TONE) + 0.10 * max(nz, 0.0) - 0.15 * max(-nz, 0.0)
    if stacked:
        t = max(t, 0.18)              # a lobe sitting on another one: shadowed crease, not a ground band
    else:
        t *= 0.30 + 0.70 * smooth01((z + SINK) / (BAND_H + SINK))
    return min(max(t, 0.0), 0.97)


# ---------------------------------------------------------------------------------------------
# Pieces. Each returns dict(verts, faces, h, normals) in local space, base at z = 0.
# normals: per-vertex local normals (analytic) or None (area-weighted from faces, power AREA_POW).
# bottom: index of the flat bottom cap face (or None).
# ---------------------------------------------------------------------------------------------
AREA_POW = 2.0


def ring_faces(rings):
    faces = []
    for ra, rb in zip(rings, rings[1:]):
        n = len(ra)
        for i in range(n):
            faces.append((ra[i], ra[(i + 1) % n], rb[(i + 1) % n], rb[i]))
    return faces


def piece_pyramid(rng, R, h, N=4):
    """Chunky N-sided pyramid with chamfered (rounded) corners and slightly bulging sides."""
    rot = rng.uniform(0, TAU)
    corners = [rot + k * TAU / N + rng.uniform(-0.08, 0.08) for k in range(N)]
    cj = [rng.uniform(0.93, 1.07) for _ in range(N)]
    verts, rings = [], []
    # (z fraction, radius fraction, chamfer fraction of the side); the 0.22 ring carries the ground band
    for zf, rf, ch in ((0.0, 1.0, 0.17), (0.28, 0.86, 0.18), (0.55, 0.62, 0.22), (0.79, 0.36, 0.28)):
        ring = []
        pts = [Vector((math.cos(a) * cj[k], math.sin(a) * cj[k], 0)) * R * rf for k, a in enumerate(corners)]
        for k in range(N):
            c, p, n = pts[k], pts[k - 1], pts[(k + 1) % N]
            for q in (c.lerp(p, ch), c.lerp(n, ch)):
                ring.append(len(verts))
                verts.append(Vector((q.x, q.y, zf * h + (rng.uniform(-0.02, 0.02) * h if zf else 0.0))))
        rings.append(ring)
    top = []
    for k, a in enumerate(corners):
        top.append(len(verts))
        verts.append(Vector((math.cos(a) * R * 0.15, math.sin(a) * R * 0.15, 0.94 * h)))
    apex = len(verts)
    verts.append(Vector((rng.uniform(-0.03, 0.03) * R, rng.uniform(-0.03, 0.03) * R, h)))
    faces = ring_faces(rings)
    M2 = 2 * N
    r2 = rings[-1]
    for k in range(N):
        a_k, b_k = r2[2 * k], r2[2 * k + 1]
        a_n = r2[(2 * k + 2) % M2]
        faces.append((a_k, b_k, top[k]))
        faces.append((b_k, a_n, top[(k + 1) % N], top[k]))
        faces.append((top[k], top[(k + 1) % N], apex))
    faces.append(tuple(reversed(rings[0])))
    return dict(verts=verts, faces=faces, h=h, normals=None, bottom=len(faces) - 1)


def piece_dome(rng, r, h, S=9, squash=1.0):
    """Squashed low-poly half-ellipsoid on the ground, slightly tucked in at the foot.
    Rings at -20 / 10 / 36 / 62 degrees elevation + apex; the 10 degree ring carries the ground band."""
    e0 = math.radians(20)
    hs = (h + SINK) / (1 + math.sin(e0))
    z0 = h + SINK - hs            # ellipsoid centre (local, base ring at z = 0)
    rot = rng.uniform(0, TAU)
    ry = r * squash
    verts, rings, normals = [], [], []
    for ei, e in enumerate((-20, 10, 36, 62)):
        er = math.radians(e)
        ring = []
        for k in range(S):
            a = rot + k * TAU / S + rng.uniform(-0.05, 0.05)
            j = rng.uniform(0.96, 1.04)
            x, y = r * math.cos(er) * math.cos(a) * j, ry * math.cos(er) * math.sin(a) * j
            z = z0 + hs * math.sin(er) + (rng.uniform(-0.02, 0.02) * h if ei else 0.0)
            ring.append(len(verts))
            verts.append(Vector((x, y, z)))
            normals.append(Vector((x / r ** 2, y / ry ** 2, (z - z0) / hs ** 2)).normalized())
        rings.append(ring)
    apex = len(verts)
    verts.append(Vector((rng.uniform(-0.03, 0.03) * r, rng.uniform(-0.03, 0.03) * r, h + SINK)))
    normals.append(Vector((0, 0, 1)))
    faces = ring_faces(rings)
    top = rings[-1]
    for i in range(S):
        faces.append((top[i], top[(i + 1) % S], apex))
    faces.append(tuple(reversed(rings[0])))
    return dict(verts=verts, faces=faces, h=h + SINK, normals=normals, bottom=len(faces) - 1)


def piece_cube(rng, s, k=2, bevel=0.24, hf=1.0, band=True, cap=False):
    """Soft rounded cube made of rings of a rounded square (k segments per corner).
    Rings: foot, ground band (0.34, skipped with band=False), start of the top roll, middle of the roll,
    top cap. The bottom cap is left out by default (always sunk in the ground; saves triangles)."""
    hx, hy = (s / 2 * rng.uniform(0.95, 1.05) for _ in range(2))
    sz = s * hf * rng.uniform(0.95, 1.0)
    b = bevel * s
    c = b * (1.1 if k >= 2 else 0.8)     # xy corner radius: square-ish from above, soft in shading
    profile = ((0.0, 0.0),) + (((0.34 * sz, 0.0),) if band else ()) + ((sz - b, 0.0),
               (sz - b + b * math.sin(math.radians(50)), b * (1 - math.cos(math.radians(50)))),
               (sz, b * 0.92))
    verts, rings, normals = [], [], []
    for z, inset in profile:
        ex, ey = hx - inset, hy - inset
        cr = max(c - inset, 0.35 * c)
        ring = []
        for q, (sx, sy) in enumerate(((1, 1), (-1, 1), (-1, -1), (1, -1))):
            for i in range(k + 1):
                a = math.radians(90 * q + 90 * i / k)
                x = sx * (ex - cr) + cr * math.cos(a)
                y = sy * (ey - cr) + cr * math.sin(a)
                ring.append(len(verts))
                verts.append(Vector((x, y, z)))
                # rounded-box normal: from the nearest point of the inner core box
                cx = max(-(hx - c), min(hx - c, x))
                cy = max(-(hy - c), min(hy - c, y))
                cz = min(z, sz - b)
                n = Vector((x - cx, y - cy, z - cz))
                normals.append(n.normalized() if n.length > 1e-6 else Vector((0, 0, 1)))
        rings.append(ring)
    faces = ring_faces(rings)
    faces.append(tuple(rings[-1]))                  # top cap
    if cap:
        faces.append(tuple(reversed(rings[0])))     # bottom cap
    return dict(verts=verts, faces=faces, h=sz, normals=normals, bottom=len(faces) - 1 if cap else None)


# ---------------------------------------------------------------------------------------------
# Layouts per kind: list of pieces placed in the bush. Positions/sizes scale with width/height.
# ---------------------------------------------------------------------------------------------
def layout(P, rng):
    kind = P["kind"]
    kw, kh = P["width"] / PRESETS_REF[kind]["width"], P["height"] / PRESETS_REF[kind]["height"]
    J = lambda a: a * rng.uniform(0.95, 1.05)   # noqa: E731
    out = []   # dict(piece, M, lean vector, parent index or None)

    def place(piece, x, y, rotz=0.0, tilt=0.0, tilt_dir=0.0, lean=0.0, parent=None, local=None):
        if local is not None:
            M = out[parent]["M"] @ local
            lv = Vector()
        else:
            x, y = x * kw + rng.uniform(-0.015, 0.015), y * kw + rng.uniform(-0.015, 0.015)
            axis = Vector((math.cos(tilt_dir), math.sin(tilt_dir), 0))
            M = Matrix.Translation((x, y, 0)) @ Matrix.Rotation(math.radians(tilt), 4, axis) \
                @ Matrix.Rotation(math.radians(rotz), 4, "Z")
            d = Vector((x, y, 0))
            lv = d.normalized() * lean if d.length > 1e-4 else Vector()
        out.append(dict(piece=piece, M=M, lean=lv, parent=parent))
        return len(out) - 1

    if kind == "pointed":
        for x, y, R, h, lean in ((0.02, 0.10, 0.56, 0.84, 0.04), (-0.32, -0.06, 0.40, 0.50, 0.09),
                                 (0.32, -0.14, 0.35, 0.40, 0.09), (-0.02, -0.36, 0.25, 0.26, 0.06)):
            place(piece_pyramid(rng, J(R) * kw, J(h) * kh), x, y, lean=lean)
    elif kind == "round":
        for x, y, r, h, S in ((0.02, 0.10, 0.42, 0.67, 11), (-0.40, -0.06, 0.30, 0.46, 9),
                              (0.41, -0.09, 0.26, 0.38, 9), (0.06, -0.37, 0.18, 0.24, 7)):
            place(piece_dome(rng, J(r) * kw, J(h) * kh, S, squash=rng.uniform(0.92, 1.0)), x, y)
    elif kind == "small":
        for x, y, r, h, S in ((-0.165, 0.03, 0.245, 0.47, 10), (0.215, -0.05, 0.19, 0.35, 9)):
            place(piece_dome(rng, J(r) * kw, J(h) * kh, S, squash=0.94), x, y)
    elif kind == "cube":
        big = place(piece_cube(rng, 0.54 * kw, hf=0.86 * kh / kw), -0.06, 0.06, rotz=rng.uniform(15, 30), tilt=3,
                    tilt_dir=rng.uniform(0, TAU))
        place(piece_cube(rng, 0.34 * kw, k=1, hf=0.95 * kh / kw), 0.27, -0.16, rotz=rng.uniform(-35, -20), tilt=7,
              tilt_dir=rng.uniform(0, TAU))
        place(piece_cube(rng, 0.24 * kw, k=1, hf=0.95 * kh / kw), -0.37, -0.12, rotz=rng.uniform(-10, 10), tilt=8,
              tilt_dir=rng.uniform(0, TAU))
        # small cube sitting on a back corner of the big one, sunk a little into its top
        top_h = out[big]["piece"]["h"]
        local = Matrix.Translation((-0.06 * kw, 0.07 * kw, top_h - 0.04 * kh)) @ Matrix.Rotation(
            math.radians(rng.uniform(30, 45)), 4, "Z") @ Matrix.Rotation(math.radians(6), 4, "X")
        place(piece_cube(rng, 0.28 * kw, hf=0.92 * kh / kw, band=False), 0, 0, parent=big, local=local)
    else:
        raise ValueError(f"unknown kind {kind}")
    return out


PRESETS_REF = {p["kind"]: p for p in PRESETS.values()}


# ---------------------------------------------------------------------------------------------
# Build one bush
# ---------------------------------------------------------------------------------------------
def build(name, P):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    rng = random.Random(int(P["seed"]))
    placed = layout(P, rng)

    V, F, LZ, VN, STACKED, BOTTOM, DZ = [], [], [], [], [], [], []
    for pi, pl in enumerate(placed):
        pc, M = pl["piece"], pl["M"]
        verts, faces, h = pc["verts"], pc["faces"], pc["h"]
        wv = [M @ v for v in verts]
        # ground the piece: lift/lower so its base verts (local z ~ 0) average at -SINK;
        # a piece stacked on another one moves with its parent
        if pl["parent"] is None:
            base = [w.z for v, w in zip(verts, wv) if v.z < 0.02 * h]
            dz = -SINK - sum(base) / len(base)
        else:
            dz = DZ[pl["parent"]]
        DZ.append(dz)
        off = len(V)
        pv = [w + Vector((0, 0, dz)) + pl["lean"] * (max(v.z, 0.0) / h) for v, w in zip(verts, wv)]
        V.extend(pv)
        LZ.extend(max(v.z, 0.0) / h for v in verts)
        STACKED.extend([pl["parent"] is not None] * len(verts))
        R3 = M.to_3x3()
        if pc["normals"] is not None:
            VN.extend((R3 @ n).normalized() for n in pc["normals"])
        else:
            # area-weighted over the piece's side faces (after placement), bottom cap excluded
            acc = [Vector() for _ in verts]
            for fi, fc in enumerate(faces):
                if fi == pc["bottom"]:
                    continue
                pts = [pv[i] for i in fc]
                nrm = Vector()
                for i in range(len(pts)):
                    nrm += pts[i].cross(pts[(i + 1) % len(pts)])
                area = nrm.length / 2
                if area < 1e-12:
                    continue
                for i in fc:
                    acc[i] += nrm.normalized() * area ** AREA_POW
            VN.extend(a.normalized() if a.length > 1e-12 else Vector((0, 0, 1)) for a in acc)
        for fi, fc in enumerate(faces):
            F.append(tuple(i + off for i in fc))
            BOTTOM.append(fi == pc["bottom"])

    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata([tuple(v) for v in V], [], F)
    mesh.update()
    assert len(mesh.polygons) == len(F), "from_pydata dropped faces"
    for p in mesh.polygons:
        p.use_smooth = True

    loop_n = [None] * len(mesh.loops)
    uv = mesh.uv_layers.new(name="UVMap")
    for p in mesh.polygons:
        for li in p.loop_indices:
            vi = mesh.loops[li].vertex_index
            if BOTTOM[p.index]:
                loop_n[li] = p.normal.copy()
                uv.data[li].uv = green_uv(0.02)
                continue
            n = VN[vi]
            loop_n[li] = n
            uv.data[li].uv = green_uv(tone(LZ[vi], n.z, mesh.vertices[vi].co.z, STACKED[vi]))
    mesh.normals_split_custom_set([tuple(n) for n in loop_n])

    img = bpy.data.images.load(PALETTE_PATH)
    img.name = "bush_palette"
    img.pack()
    mat = bpy.data.materials.new("BushMat")
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = img
    tex.interpolation = "Linear"
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 0.85
    mesh.materials.append(mat)

    ob = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(ob)
    tris = sum(len(p.vertices) - 2 for p in mesh.polygons)
    xs = [v.co.x for v in mesh.vertices]
    ys = [v.co.y for v in mesh.vertices]
    zs = [v.co.z for v in mesh.vertices]
    size = (max(xs) - min(xs), max(ys) - min(ys), max(zs) - min(zs))
    H = max(zs)
    print(f"[bush] {name} params={P} pieces={len(placed)} verts={len(mesh.vertices)} tris={tris} "
          f"bbox x[{min(xs):.2f},{max(xs):.2f}] y[{min(ys):.2f},{max(ys):.2f}] z[{min(zs):.3f},{max(zs):.2f}] "
          f"size=({size[0]:.2f}, {size[1]:.2f}, {size[2]:.2f})")

    blend = os.path.join(OUT_DIR, f"{name}.blend")
    bpy.ops.wm.save_as_mainfile(filepath=blend)
    if os.path.exists(blend + "1"):
        os.remove(blend + "1")
    for o in bpy.context.scene.objects:
        o.select_set(o == ob)
    bpy.context.view_layer.objects.active = ob
    glb = os.path.join(OUT_DIR, f"{name}.glb")
    bpy.ops.export_scene.gltf(filepath=glb, export_format="GLB", use_selection=True)
    print("[bush] exported ->", glb)
    return glb, H, max(size[0], size[1]), tris, size


# ---------------------------------------------------------------------------------------------
# Preview stage (dark #111 background, neutral ambient, key + fill + rim suns), Cycles on CPU
# ---------------------------------------------------------------------------------------------
def setup_stage(samples=24):
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = samples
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

    def sun(nm, energy, rot, color, angle):
        o = bpy.data.objects.new(nm, bpy.data.lights.new(nm, "SUN"))
        o.data.energy = energy
        o.data.color = color
        o.data.angle = angle
        o.rotation_euler = Euler(tuple(math.radians(a) for a in rot))
        scene.collection.objects.link(o)

    sun("Key", 3.0, (55, 0, 30), (1.0, 0.96, 0.9), 0.25)
    sun("Fill", 0.9, (65, 0, -110), (0.85, 0.9, 1.0), 0.5)
    sun("Rim", 1.0, (-60, 0, 150), (1, 1, 1), 0.3)
    cam = bpy.data.objects.new("Cam", bpy.data.cameras.new("Cam"))
    cam.data.lens = 50
    scene.collection.objects.link(cam)
    scene.camera = cam
    return scene, cam


def shot(scene, cam, path, loc, target, res=(640, 640)):
    scene.render.resolution_x, scene.render.resolution_y = res
    cam.location = loc
    cam.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)


def orbit(target, dist, elev_deg, az_deg):
    e, a = math.radians(elev_deg), math.radians(az_deg)
    t = Vector(target)
    return tuple(t + Vector((math.sin(a) * math.cos(e), -math.cos(a) * math.cos(e), math.sin(e))) * dist)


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
    for o in obs:
        o.data.materials.append(grey)
        o.data.shade_smooth()


def add_ground(x, y, radius):
    bpy.ops.mesh.primitive_circle_add(vertices=64, radius=radius, fill_type="NGON", location=(x, y, 0))
    g = bpy.context.active_object
    gm = bpy.data.materials.new("Ground")
    gm.use_nodes = True
    gm.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.008, 0.008, 0.009, 1)
    g.data.materials.append(gm)


def import_glb(path):
    before = set(bpy.context.scene.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    return [o for o in bpy.context.scene.objects if o not in before and o.type == "MESH"][0]


def bounds(ob):
    xs = [v.co.x for v in ob.data.vertices]
    zs = [v.co.z for v in ob.data.vertices]
    return min(xs), max(xs), max(zs)


def previews(name, glb, H, W, do_scale):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    ob = import_glb(glb)
    me = ob.data
    print(f"[bush] re-imported {name}: verts={len(me.vertices)} polys={len(me.polygons)} "
          f"smooth={sum(p.use_smooth for p in me.polygons)} custom_normals={me.has_custom_normals} "
          f"images={[i.name for i in bpy.data.images]} materials={len(me.materials)}")
    add_ground(0, 0, 4.0)
    scene, cam = setup_stage(24)
    path = lambda n: os.path.join(PREVIEW_DIR, f"{name}_{n}.png")   # noqa: E731
    size = max(W, H * 1.3)
    tgt = (0, 0, H * 0.38)
    shot(scene, cam, path("three_quarter"), orbit(tgt, size * 2.5, 22, 35), tgt)
    shot(scene, cam, path("game"), orbit(tgt, size * 2.7, 55, 20), tgt)
    if do_scale:
        add_capsule(-0.55 - W / 2)
        tree = import_glb(os.path.join(TREE_DIR, "tree_01.glb"))
        tree.location.x = W / 2 + 1.5
        cx = (tree.location.x - 0.55 - W / 2) / 2
        shot(scene, cam, path("scale"), orbit((cx, 0, 1.5), 9.0, 12, 0), (cx, 0, 1.5), (640, 640))


def row(built, gap=0.45):
    """Capsule, every bush, tree_01 in a row along +x. Returns the end x and the tree height."""
    add_capsule(0.0)
    x = 0.25 + 0.55
    for name, glb, H, W in built:
        ob = import_glb(glb)
        x0, x1, _ = bounds(ob)
        ob.location.x = x - x0
        x += (x1 - x0) + gap
    tree = import_glb(os.path.join(TREE_DIR, "tree_01.glb"))
    tx0, tx1, _ = bounds(tree)
    tree.location.x = x + 0.2 - tx0
    return tree.location.x + tx1, max(v.co.z for v in tree.data.vertices)


def lineup(built):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    x_end, tree_h = row(built)
    add_ground(x_end / 2, 0, x_end * 0.8)
    scene, cam = setup_stage(24)
    cx = (x_end - 0.25) / 2
    half_w = (x_end + 0.25) / 2 + 0.35
    half_h = tree_h / 2 + 0.35
    dist = max(half_w / (18 / 50), half_h / (18 * 450 / 800 / 50))     # 50 mm lens, 36 mm sensor width
    tz = tree_h / 2 - 0.1
    shot(scene, cam, os.path.join(PREVIEW_DIR, "bush_lineup.png"), orbit((cx, 0, tz), dist, 8, 0),
         (cx, 0, tz), (800, 450))


def game_far(built):
    """The row as the game camera sees it: 55 deg down from 30 m, 38 deg vertical FOV at 1080 px tall
    (about 52 px per metre). Rendered as a 360 px tall slice of that frame, so pixels match the big screen."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    x_end, _ = row(built, gap=0.8)
    add_ground(x_end / 2, 0, 12.0)
    scene, cam = setup_stage(32)
    cam.data.sensor_fit = "VERTICAL"
    cam.data.angle = 2 * math.atan(math.tan(math.radians(19)) * 360 / 1080)
    cx = (x_end - 0.25) / 2
    shot(scene, cam, os.path.join(PREVIEW_DIR, "bush_game_far.png"), orbit((cx, 0, 0.5), 30.0, 55, 0),
         (cx, 0, 0.5), (720, 360))


# ---------------------------------------------------------------------------------------------
names = list(PRESETS) if NAME_ARG == "all" else [NAME_ARG]
built = []
for nm in names:
    P = dict(DEFAULT)
    P.update(PRESETS.get(nm, {}))
    P.update(OVERRIDES)
    glb, H, W, tris, size = build(nm, P)
    built.append((nm, glb, H, W, P))
if PREVIEW_DIR:
    os.makedirs(PREVIEW_DIR, exist_ok=True)
    for nm, glb, H, W, P in built:
        previews(nm, glb, H, W, bool(P.get("scale", 1)))
    if NAME_ARG == "all" and OVERRIDES.get("scale", 1):
        row_items = [(nm, glb, H, W) for nm, glb, H, W, _ in built]
        lineup(row_items)
        game_far(row_items)
print("[bush] done ->", OUT_DIR)
