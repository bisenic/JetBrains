"""Build stylized low-poly UMBRELLA / acacia trees (terrain props) procedurally in Blender.

A curved orange-brown trunk carries a big flattened lens-shaped canopy pad on top; side branches split off
at different heights, curve upward and each ends in a smaller pad. Same palette, shading and export
approach as build_tree.py (approved pines).

Run through the wrapper, from Git Bash in D:\\JetBrains:
    bash wip/run_blender.sh --python scripts/blender/build_tree_umbrella.py -- [names...] [key=value ...]

names: tree_umbrella_01, tree_umbrella_02 (presets) or any other tree_umbrella_* name (random layout from seed).
No names = both presets. key=value overrides (apply to every name in the run):
    seed=<int> height=<m> pad=<main pad width m> sides=<int> lean=<m> scurve=<m> prev=0|1
Same seed + same params -> same tree.

Writes into assets/models/terrain/tree/:
    <name>.glb   one mesh, one material, embedded 64x64 palette texture (what Godot imports)
    <name>.blend editable source (palette packed)
    tree_umbrella_palette.png  palette (identical colour values to tree_palette.png)
Previews (rendered from the re-imported .glb, Cycles CPU) into previews/:
    <name>_three_quarter.png, <name>_game.png (55 deg down), <name>_scale.png (1.7 m capsule + tree_01.glb)

Conventions: 1 unit = 1 m, Z up (exported Y up), origin at the bottom centre of the trunk, base sunk 2.5 cm.
"""
import math
import os
import random
import sys

import bmesh
import bpy
import numpy as np
from mathutils import Euler, Matrix, Vector

TAU = 2 * math.pi
ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
OUT_DIR = os.path.join(ROOT, "assets", "models", "terrain", "tree")
PREVIEW_DIR = os.path.join(OUT_DIR, "previews")
REF_TREE = os.path.join(OUT_DIR, "tree_01.glb")

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
NAMES = [a for a in argv if "=" not in a]
OVERRIDES = dict(a.split("=", 1) for a in argv if "=" in a)

# ---------------------------------------------------------------------------------------------
# Presets. height = top of the main pad, pad = main pad width, lean = horizontal offset of the main pad
# from the trunk base, scurve = how far the lower trunk bows the other way first.
# sides: (azimuth relative to the lean direction in degrees, rim height as a fraction of height,
#         radius as a fraction of the main pad radius, overhang past the main pad's rim in m)
# drop = how far below its pad a side branch leaves the trunk (m, scaled by height).
# ---------------------------------------------------------------------------------------------
PRESETS = {
    "tree_umbrella_01": dict(seed=101, height=3.8, pad=2.6, lean=0.30, scurve=0.16, drop=0.75, lean_deg=150.0,
                             sides=[(-140, 0.48, 0.46, 0.22), (50, 0.58, 0.40, 0.18), (-50, 0.67, 0.36, 0.16)]),
    "tree_umbrella_02": dict(seed=202, height=2.8, pad=1.9, lean=0.60, scurve=0.30, drop=0.55, lean_deg=170.0,
                             sides=[(185, 0.52, 0.50, 0.34)]),
}

SINK = 0.025
BR_TIPS = []                      # branch tip radii of the tree being built (for the stats line)
HU, HL = 0.38, 0.23              # pad dome height / belly depth as a fraction of the pad radius
SHARP_PAD = math.radians(80)     # pads round off fully; only the silhouette stays polygonal
SHARP_BARK = math.radians(80)    # 5/6-sided trunk and branches shade round

# ---------------------------------------------------------------------------------------------
# Palette (64 x 64), identical colour values to build_tree.py's tree_palette.png.
# Left half: vertical foliage gradient sampled by v. Right half: 16 px bark swatches.
# ---------------------------------------------------------------------------------------------
PW = 64


def hexc(h: str):
    return np.array([int(h[i:i + 2], 16) / 255.0 for i in (1, 3, 5)], np.float32)


GRAD = [(0.00, "#1b6428"), (0.20, "#2a8c34"), (0.45, "#3cb83e"), (0.70, "#5acd48"), (0.86, "#80dc54"),
        (1.00, "#a8e866")]
BARK = {"bark_dark": ("#a44c2c", 0), "bark": ("#c8623a", 1), "bark_light": ("#d97a4c", 2)}
SW_UV = {k: (48 / PW, (cy * 16 + 8) / PW) for k, (_, cy) in BARK.items()}


def make_palette():
    pal = np.zeros((PW, PW, 4), np.float32)
    pal[..., 3] = 1.0
    for row in range(PW):
        t = row / (PW - 1)
        for (t0, c0), (t1, c1) in zip(GRAD, GRAD[1:]):
            if t0 <= t <= t1:
                f = (t - t0) / (t1 - t0)
                pal[row, 0:32, :3] = hexc(c0) * (1 - f) + hexc(c1) * f
                break
    for key, (hx, cy) in BARK.items():
        pal[cy * 16:(cy + 1) * 16, 32:64, :3] = hexc(hx)
    pal[48:64, 32:64, :3] = hexc("#c8623a")
    img = bpy.data.images.new("tree_umbrella_palette", PW, PW, alpha=False)
    img.pixels.foreach_set(pal.ravel())
    img.filepath_raw = os.path.join(OUT_DIR, "tree_umbrella_palette.png")
    img.file_format = "PNG"
    img.save()
    img.pack()
    return img


def green_uv(t: float):
    t = min(max(t, 0.0), 1.0)
    return (16 / PW, (1.5 + t * (PW - 3)) / PW)


# ---------------------------------------------------------------------------------------------
# bmesh helpers (same approach as build_tree.py)
# ---------------------------------------------------------------------------------------------
def new_bm():
    bm = bmesh.new()
    bm.loops.layers.uv.new("UVMap")
    return bm


def finish(bm, sharp_angle):
    """Smooth faces; edges whose faces meet at more than sharp_angle (or open edges) stay hard."""
    bm.normal_update()
    for f in bm.faces:
        f.smooth = True
    for e in bm.edges:
        e.smooth = e.is_manifold and e.calc_face_angle(math.pi) <= sharp_angle


def zipper(bm, ring_a, ring_b):
    """Triangulate the band between two closed rings of (vert, angle) with different vertex counts."""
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


def bezier(pts, u):
    """Point on a quadratic or cubic Bezier."""
    if len(pts) == 3:
        a, b, c = pts
        return a * (1 - u) ** 2 + b * 2 * u * (1 - u) + c * u * u
    a, b, c, d = pts
    return a * (1 - u) ** 3 + b * 3 * u * (1 - u) ** 2 + c * 3 * u * u * (1 - u) + d * u ** 3


def tube(bm, pts, radii, S, rng, twist=0.0, bump=None, cap_start=True, flat_start=False,
         swatch=lambda z: "bark"):
    """Few-sided tube along a polyline (parallel-transport frames, no twisting). End is capped (hidden)."""
    n_p = len(pts)
    tans = [(pts[min(i + 1, n_p - 1)] - pts[max(i - 1, 0)]).normalized() for i in range(n_p)]
    t0 = tans[0]
    ref = Vector((1, 0, 0)) if abs(t0.x) < 0.9 else Vector((0, 1, 0))
    nrm = (ref - t0 * ref.dot(t0)).normalized()
    rings = []
    for i, (p, r) in enumerate(zip(pts, radii)):
        t = tans[i]
        if i > 0:
            nrm = tans[i - 1].rotation_difference(t) @ nrm
            nrm = (nrm - t * nrm.dot(t)).normalized()
        bin_ = t.cross(nrm)
        ring = []
        for k in range(S):
            a = twist + k * TAU / S + i * 0.15
            rr = r * (bump(i, k) if bump else 1.0) * rng.uniform(0.96, 1.04)
            ring.append(bm.verts.new(p + (nrm * math.cos(a) + bin_ * math.sin(a)) * rr))
        rings.append(ring)
    if flat_start:   # trunk base sits level, exactly SINK below the ground
        for v in rings[0]:
            v.co.z = pts[0].z
    for ra, rb in zip(rings, rings[1:]):
        for k in range(S):
            bm.faces.new((ra[k], ra[(k + 1) % S], rb[(k + 1) % S], rb[k]))
    if cap_start:
        bm.faces.new(list(reversed(rings[0])))
    bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    uv = bm.loops.layers.uv.active
    bm.normal_update()
    for f in bm.faces:
        key = swatch(f.calc_center_median().z)
        for lp in f.loops:
            lp[uv].uv = SW_UV[key]
    finish(bm, SHARP_BARK)
    return bm


# ---------------------------------------------------------------------------------------------
# Canopy pad: a flattened lens (low dome on top, shallow belly underneath, rounded rim),
# slightly irregular outline, light on top and dark underneath.
# ---------------------------------------------------------------------------------------------
def make_pad(rng, centre: Vector, R: float, N: int, tone: float, tilt_dir: Vector):
    bm = new_bm()
    hu, hl = HU * R, HL * R                         # dome above the rim, belly below it
    rot = rng.uniform(0, TAU)
    tilt = math.radians(rng.uniform(3, 6))
    axis = Vector((-tilt_dir.y, tilt_dir.x, 0)).normalized() if tilt_dir.length > 1e-4 else Vector((1, 0, 0))
    M = Matrix.Translation(centre) @ Matrix.Rotation(-tilt, 4, axis) @ Matrix.Rotation(rot, 4, "Z")
    ph = [rng.uniform(0, TAU) for _ in range(3)]
    amp = (rng.uniform(0.05, 0.08), rng.uniform(0.03, 0.06))

    def outline(a):   # low-frequency lobes, shared by every ring so the bumps read as soft lobes
        return 1 + amp[0] * math.sin(2 * a + ph[0]) + amp[1] * math.sin(3 * a + ph[1])

    angles = [(k + rng.uniform(-0.12, 0.12)) * TAU / N for k in range(N)]
    jit = [rng.uniform(0.96, 1.04) for _ in range(N)]

    def ring(rf, zf, count=None, phase=0.0, zj=0.0):
        out = []
        if count is None:
            for a, j in zip(angles, jit):
                r = R * rf * outline(a) * (j if rf > 0.7 else 1.0)
                z = zf + zj * rng.uniform(-1, 1)
                out.append((bm.verts.new(M @ Vector((r * math.cos(a), r * math.sin(a), z))), a))
        else:
            for k in range(count):
                a = (k + phase) * TAU / count
                r = R * rf * outline(a)
                out.append((bm.verts.new(M @ Vector((r * math.cos(a), r * math.sin(a), zf))), a))
        return out

    top = ring(0.45, 0.90 * hu, count=max(5, N // 2), phase=0.25)
    upper = ring(0.79, 0.64 * hu, zj=0.03 * hu)
    rim_u = ring(0.98, 0.18 * hu, zj=0.04 * hu)
    rim_l = ring(0.95, -0.32 * hl, zj=0.05 * hl)
    belly = ring(0.64, -0.86 * hl)
    apex = bm.verts.new(M @ Vector((0, 0, hu)))
    bottom = bm.verts.new(M @ Vector((0, 0, -hl)))
    for k in range(len(top)):
        bm.faces.new((top[k][0], top[(k + 1) % len(top)][0], apex))
    zipper(bm, upper, top)
    for ra, rb in ((rim_u, upper), (rim_l, rim_u), (belly, rim_l)):
        for k in range(N):
            bm.faces.new((ra[k][0], ra[(k + 1) % N][0], rb[(k + 1) % N][0], rb[k][0]))
    for k in range(N):
        bm.faces.new((belly[(k + 1) % N][0], belly[k][0], bottom))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    finish(bm, SHARP_PAD)

    # Colour: a smooth gradient on the local height (dark belly -> mid rim -> yellow-green crown).
    # Anchors (local z, gradient position): the rim sits mid-green, the dome brightens quickly.
    anchors = [(-hl, 0.04), (-0.88 * hl, 0.10), (-0.35 * hl, 0.26), (0.18 * hu, 0.50 * tone),
               (0.64 * hu, 0.80 * tone), (0.90 * hu, 0.93 * tone), (hu, tone)]
    Minv = M.inverted()
    uv = bm.loops.layers.uv.active
    for f in bm.faces:
        for lp in f.loops:
            z = (Minv @ lp.vert.co).z
            t = anchors[-1][1] if z >= hu else anchors[0][1]
            for (z0, t0), (z1, t1) in zip(anchors, anchors[1:]):
                if z0 <= z <= z1:
                    t = t0 + (t1 - t0) * (z - z0) / (z1 - z0)
                    break
            lp[uv].uv = green_uv(t)
    return bm, hu, hl


# ---------------------------------------------------------------------------------------------
# Build one tree
# ---------------------------------------------------------------------------------------------
def params_for(name):
    if name in PRESETS:
        P = dict(PRESETS[name])
    else:   # new variant: layout derived from the seed
        seed = int(OVERRIDES.get("seed", abs(hash(name)) % 10000))
        r = random.Random(seed)
        n = r.randint(1, 3)
        sides = []
        base_az = r.uniform(150, 210)
        for i in range(n):
            az = base_az + i * r.choice((-1, 1)) * r.uniform(95, 130) if i else base_az
            sides.append((az, r.uniform(0.52, 0.74), r.uniform(0.38, 0.52), r.uniform(0.15, 0.32)))
        P = dict(seed=seed, height=r.uniform(2.6, 4.0), pad=r.uniform(1.8, 2.7), lean=r.uniform(0.25, 0.6),
                 scurve=r.uniform(0.12, 0.26), sides=sides)
    for k, v in OVERRIDES.items():
        if k == "sides":
            P["sides"] = P["sides"][:int(v)]
        elif k in P:
            P[k] = type(P[k])(float(v)) if not isinstance(P[k], list) else P[k]
    return P


def build(name, P):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    img = make_palette()
    rng = random.Random(int(P["seed"]))
    H = P["height"]
    R_main = P["pad"] / 2 / 1.04            # outline lobes push the widest point out a few %
    hu_main = HU * R_main
    rim_main = H - hu_main
    k_r = 1.2 * (0.6 + 0.4 * H / 3.8)

    lean_dir = rng.uniform(0, TAU)
    if "lean_deg" in P:   # fixed facing: keeps side pads and the trunk curve readable from the game camera
        lean_dir = math.radians(P["lean_deg"])
    L = Vector((math.cos(lean_dir), math.sin(lean_dir), 0))
    Pp = Vector((-L.y, L.x, 0))
    top = L * P["lean"] + Vector((0, 0, rim_main))
    wob = rng.uniform(-0.08, 0.08)
    trunk_ctrl = [Vector((0, 0, -SINK)),
                  -L * P["scurve"] + Pp * wob + Vector((0, 0, 0.38 * rim_main)),
                  L * P["lean"] * 1.25 + Pp * (-wob * 0.5) + Vector((0, 0, 0.62 * rim_main)),
                  top]

    def spine_at_z(z):
        best = min(range(201), key=lambda i: abs(bezier(trunk_ctrl, i / 200).z - z))
        return best / 200

    PARTS = []
    # Trunk: thick flared base with root bumps, tapering into the main pad.
    us = [0.0, 0.03, 0.10, 0.22, 0.38, 0.54, 0.70, 0.84, 0.94, 1.0]
    radii = [r * k_r for r in (0.20, 0.155, 0.13, 0.115, 0.105, 0.095, 0.085, 0.075, 0.068, 0.062)]
    pts = [bezier(trunk_ctrl, u) for u in us]
    pts[0] = Vector((0, 0, -SINK))
    pts[1] = Vector((pts[1].x * 0.3, pts[1].y * 0.3, pts[1].z))   # keep the flare upright

    def root_bump(i, k):
        return (1.28 if k % 2 == 0 else 0.92) if i == 0 else (1.1 if k % 2 == 0 else 0.96) if i == 1 else 1.0
    PARTS.append(tube(new_bm(), pts, radii, 6, rng, twist=rng.uniform(0, TAU), bump=root_bump,
                      flat_start=True, swatch=lambda z: "bark_dark" if z < 0.07 else "bark"))

    # Main pad
    pads = [(top, R_main, 14, 0.97, L)]
    # Side branches + pads
    for az, hf, rf, over in P["sides"]:
        # Side pads tuck in under the main pad and poke out past its rim by `over` metres only, so the
        # footprint stays compact; their dome must stay clear of the main pad's belly.
        a = lean_dir + math.radians(az)
        D = Vector((math.cos(a), math.sin(a), 0))
        R = R_main * rf
        c = Vector((top.x, top.y, 0)) + D * (R_main + over - R)
        c.z = min(H * hf, rim_main - HL * R_main - HU * R - 0.12)
        zs = max(0.75, c.z - P.get("drop", 0.85) * rng.uniform(0.9, 1.1) * min(1.0, H / 3.8))
        u0 = spine_at_z(zs)
        s = bezier(trunk_ctrl, u0)
        horiz = Vector((c.x - s.x, c.y - s.y, 0))
        dz = c.z - s.z
        ctrl = [s, s + horiz * 0.55 + Vector((0, 0, dz * 0.42)), c]
        bu = [0.0, 0.3, 0.55, 0.78, 1.0]
        bpts = [bezier(ctrl, u) for u in bu]
        r_trunk = 0.105 * k_r
        brad = [max(0.04, r_trunk * f) for f in (0.66, 0.58, 0.50, 0.44, 0.40)]   # >= 8 cm thick
        BR_TIPS.append(brad[-1])
        PARTS.append(tube(new_bm(), bpts, brad, 5, rng, twist=rng.uniform(0, TAU)))
        pads.append((c, R, 11 if R > 0.5 else 10, 0.86 + 0.08 * (c.z / H), D))

    for c, R, N, tone, tdir in pads:
        bm, _, _ = make_pad(rng, c, R, N, tone, tdir)
        PARTS.append(bm)

    final = bmesh.new()
    for bm in PARTS:
        tmp = bpy.data.meshes.new("tmp")
        bm.to_mesh(tmp)
        final.from_mesh(tmp)
        bpy.data.meshes.remove(tmp)
        bm.free()
    mesh = bpy.data.meshes.new(name)
    final.to_mesh(mesh)
    final.free()

    mat = bpy.data.materials.new("TreeUmbrellaMat")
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
    # Caliper width: widest horizontal extent over all view directions (what the eye reads as "how wide").
    cal = 0.0
    for i in range(72):
        a = i * math.pi / 72
        pr = [x * math.cos(a) + y * math.sin(a) for x, y in zip(xs, ys)]
        cal = max(cal, max(pr) - min(pr))
    mid_r = radii[4] * 0.5 + radii[5] * 0.5
    stats = dict(tris=tris, size=(max(xs) - min(xs), max(ys) - min(ys), max(zs) - min(zs)),
                 zmin=min(zs), zmax=max(zs), x=(min(xs), max(xs)), y=(min(ys), max(ys)), cal=cal,
                 trunk_mid_d=2 * mid_r, trunk_base_d=2 * radii[1], branch_tip_d=2 * min(BR_TIPS) if BR_TIPS else 0)
    BR_TIPS.clear()
    print(f"[umbrella] {name} seed={P['seed']} verts={len(mesh.vertices)} tris={tris} "
          f"bbox x[{min(xs):.2f},{max(xs):.2f}] y[{min(ys):.2f},{max(ys):.2f}] z[{min(zs):.3f},{max(zs):.2f}]")

    blend = os.path.join(OUT_DIR, f"{name}.blend")
    bpy.ops.wm.save_as_mainfile(filepath=blend)
    if os.path.exists(blend + "1"):
        os.remove(blend + "1")
    for ob in bpy.context.scene.objects:
        ob.select_set(ob == tree)
    bpy.context.view_layer.objects.active = tree
    glb = os.path.join(OUT_DIR, f"{name}.glb")
    bpy.ops.export_scene.gltf(filepath=glb, export_format="GLB", use_selection=True)
    print("[umbrella] exported ->", glb)
    return glb, stats


# ---------------------------------------------------------------------------------------------
# Previews (Cycles CPU, low samples, no denoise)
# ---------------------------------------------------------------------------------------------
def setup_stage():
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 32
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
    return ground


def import_glb(path):
    before = set(bpy.context.scene.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    return [o for o in bpy.context.scene.objects if o not in before and o.type == "MESH"][0]


def previews(name, glb):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    os.makedirs(PREVIEW_DIR, exist_ok=True)
    ob = import_glb(glb)
    me = ob.data
    print(f"[umbrella] re-imported {name}: verts={len(me.vertices)} polys={len(me.polygons)} "
          f"mats={len(me.materials)} smooth={sum(p.use_smooth for p in me.polygons)} "
          f"images={[i.name for i in bpy.data.images]}")
    xs = [v.co.x for v in me.vertices]
    ys = [v.co.y for v in me.vertices]
    zs = [v.co.z for v in me.vertices]
    H = max(zs)
    cx, cy = (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2
    span = max(max(xs) - min(xs), max(ys) - min(ys), H)
    ground = add_ground(cx, cy, span * 1.2)
    scene, cam = setup_stage()
    tgt = (cx, cy, H * 0.5)
    d = span * 2.55
    p = lambda n: os.path.join(PREVIEW_DIR, f"{name}_{n}.png")
    az = math.radians(-58)
    shot(scene, cam, p("three_quarter"),
         (cx + d * math.cos(az) * 0.94, cy + d * math.sin(az) * 0.94, H * 0.5 + d * 0.30), tgt)
    el = math.radians(55)
    shot(scene, cam, p("game"),
         (cx + d * math.cos(el) * math.cos(az), cy + d * math.cos(el) * math.sin(az), H * 0.45 + d * math.sin(el)),
         (cx, cy, H * 0.45), res=(760, 640))

    # Scale: capsule left, this tree, approved tree_01 right
    bpy.data.objects.remove(ground)
    off_l = min(xs) - 0.9
    add_capsule(off_l)
    ref = import_glb(REF_TREE)
    rx = [v.co.x for v in ref.data.vertices]
    ref.location.x = max(xs) + 0.6 - min(rx)
    right = ref.location.x + max(rx)
    mid = (off_l - 0.25 + right) / 2
    width = right - off_l + 0.25
    add_ground(mid, 0, width * 0.8)
    top = max(H, 4.0)
    dist = max(width, top * 1.6) * 1.75
    shot(scene, cam, p("scale"), (mid, -dist, top * 0.55 + dist * 0.12), (mid, 0, top * 0.45), res=(800, 560))


def far_view(glbs):
    """Scratch check (not a deliverable): the trees side by side as the game camera sees them, ~30 m away,
    55 deg down, next to tree_01 and a 1.7 m capsule. Written to wip/tree_umbrella/."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    x = 0.0
    add_capsule(x)
    x += 2.0
    for path in [REF_TREE] + glbs:
        ob = import_glb(path)
        ob.location.x = x
        x += 4.0
    mid = (x - 4.0) / 2
    add_ground(mid, 0, x)
    scene, cam = setup_stage()
    cam.data.lens = 70
    dist, el, az = 30.0, math.radians(55), math.radians(-70)
    tgt = Vector((mid, 0, 1.5))
    loc = tgt + Vector((math.cos(el) * math.cos(az), math.cos(el) * math.sin(az), math.sin(el))) * dist
    out = os.path.join(ROOT, "wip", "tree_umbrella")
    os.makedirs(out, exist_ok=True)
    shot(scene, cam, os.path.join(out, "far_game.png"), tuple(loc), tuple(tgt), res=(800, 450))


# ---------------------------------------------------------------------------------------------
os.makedirs(OUT_DIR, exist_ok=True)
names = NAMES or list(PRESETS)
do_prev = OVERRIDES.pop("prev", "1") != "0"
built = []
for nm in names:
    P = params_for(nm)
    built.append((nm, *build(nm, P)))
if do_prev:
    for nm, glb, _ in built:
        previews(nm, glb)
    far_view([glb for _, glb, _ in built])
for nm, _, st in built:
    sx, sy, sz = st["size"]
    print(f"[umbrella] SUMMARY {nm}: tris={st['tris']} size=({sx:.2f} x {sy:.2f} x {sz:.2f}) zmin={st['zmin']:.3f} "
          f"max_width={st['cal']:.2f} trunk_d base={st['trunk_base_d']:.3f} mid={st['trunk_mid_d']:.3f} "
          f"min_branch_tip_d={st['branch_tip_d']:.3f}")
print("[umbrella] done")
