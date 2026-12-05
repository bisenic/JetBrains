"""Build stylized low-poly SPARSE TALL PINES (terrain props) procedurally in Blender.

A tall, thin, slightly crooked trunk that stays visible along most of its height, a small stacked pyramid cap
on top and a few small separate foliage clumps on short side branches, alternating sides. The opposite of the
dense stacked pine in build_tree.py (tree_01..05), whose palette, gradient and finish it copies exactly.

Run through the wrapper from Git Bash in D:\\JetBrains (several variants per run):
    bash wip/run_blender.sh --python scripts/blender/build_tree_sparse.py -- \\
        <out_dir> <preview_dir|-> <name> [<name> ...] [key=value ...]
<name> picks a preset from PRESETS (tree_sparse_01, tree_sparse_02); an unknown name starts from tree_sparse_01.
key=value overrides apply to every named variant:
    seed=<int> height=<m> lean=<m> lean_pow=<exp> clumps=<int> clump_r=<m> cap_r=<m> trunk_r=<m>
    crook=<m> low=<0..1, height fraction of the lowest clump>
Same name + same params -> same tree. "-" as <preview_dir> skips previews.

Writes into <out_dir>: <name>.glb (one mesh, one material, embedded 64x64 palette), <name>.blend,
tree_sparse_palette.png (identical colour values to tree_palette.png).
Previews (rendered from the re-imported .glb, Cycles CPU): <name>_three_quarter.png, <name>_game.png
(camera 55 deg down), <name>_scale.png (next to a 1.7 m capsule and the approved tree_01.glb).
"""
import math
import os
import random
import sys

import bmesh
import bpy
import numpy as np
from mathutils import Euler, Matrix, Vector

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
TAU = 2 * math.pi
OUT_DIR = os.path.abspath(argv[0] if argv else ".")
PREVIEW_DIR = os.path.abspath(argv[1]) if len(argv) > 1 and argv[1] not in ("", "-") else None
NAMES = [a for a in argv[2:] if "=" not in a] or ["tree_sparse_01"]
OVERRIDES = dict(a.split("=", 1) for a in argv[2:] if "=" in a)
os.makedirs(OUT_DIR, exist_ok=True)

# ---------------------------------------------------------------------------------------------
# Presets. height = apex height, lean = how far the top drifts sideways, clumps = side clumps,
# clump_r / cap_r = rim radius of the biggest side clump / the lower cap tier, trunk_r = trunk radius
# just above the root flare, crook = amplitude of the trunk's kinks, low = height fraction of the lowest clump.
# ---------------------------------------------------------------------------------------------
PRESETS = {
    "tree_sparse_01": dict(seed=7, height=4.5, lean=0.09, lean_pow=1.6, clumps=5, clump_r=0.46, cap_r=0.54,
                           trunk_r=0.095, crook=0.07, low=0.25),
    "tree_sparse_02": dict(seed=21, height=3.2, lean=0.16, lean_pow=1.3, clumps=3, clump_r=0.37, cap_r=0.42,
                           trunk_r=0.08, crook=0.06, low=0.27),
}
INT_KEYS = ("seed", "clumps")

SINK = 0.025
SHARP_CLUMP = math.radians(78)    # soft clump bodies; the rim (top vs underside) stays crisp
SHARP_CROWN = math.radians(75)
SHARP_BARK = math.radians(70)     # 6-sided trunk is 60 deg per side, so it shades round

# ---------------------------------------------------------------------------------------------
# Palette (64 x 64), same values as build_tree.py. Left half: vertical foliage gradient, sampled by v.
# Right half: 16 px bark swatches. Row 0 of the array is the bottom of the image (v = 0).
# ---------------------------------------------------------------------------------------------
PW = 64


def hexc(h: str):
    return np.array([int(h[i:i + 2], 16) / 255.0 for i in (1, 3, 5)], np.float32)


GRAD = [(0.00, "#1b6428"), (0.20, "#2a8c34"), (0.45, "#3cb83e"), (0.70, "#5acd48"), (0.86, "#80dc54"),
        (1.00, "#a8e866")]
BARK = {"bark_dark": ("#a44c2c", 0), "bark": ("#c8623a", 1), "bark_light": ("#d97a4c", 2)}
SW_UV = {}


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
        SW_UV[key] = (48 / PW, (cy * 16 + 8) / PW)
    pal[48:64, 32:64, :3] = hexc("#c8623a")
    img = bpy.data.images.new("tree_sparse_palette", PW, PW, alpha=False)
    img.pixels.foreach_set(pal.ravel())
    img.filepath_raw = os.path.join(OUT_DIR, "tree_sparse_palette.png")
    img.file_format = "PNG"
    img.save()
    img.pack()
    return img


def green_uv(t: float):
    t = min(max(t, 0.0), 1.0)
    return (16 / PW, (1.5 + t * (PW - 3)) / PW)


# ---------------------------------------------------------------------------------------------
# Mesh helpers (same approach as build_tree.py)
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


def paint_swatch(bm, pick):
    uv = bm.loops.layers.uv.active
    bm.normal_update()
    for f in bm.faces:
        key = pick(f)
        for lp in f.loops:
            lp[uv].uv = SW_UV[key]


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


def tube(bm, pts, radii, sides, twist=0.0, cap_top=True, cap_bottom=False):
    """Few-sided tube through pts; each ring is perpendicular to the local direction."""
    rings = []
    for i, (p, r) in enumerate(zip(pts, radii)):
        d = (pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]).normalized()
        ref = Vector((1, 0, 0)) if abs(d.x) < 0.9 else Vector((0, 1, 0))
        side = d.cross(ref).normalized()
        other = d.cross(side).normalized()
        rr = r if isinstance(r, (list, tuple)) else [r] * sides
        rings.append([bm.verts.new(p + (side * math.cos(twist * i + k * TAU / sides)
                                         + other * math.sin(twist * i + k * TAU / sides)) * rr[k])
                      for k in range(sides)])
    for a_ring, b_ring in zip(rings, rings[1:]):
        for k in range(sides):
            bm.faces.new((a_ring[k], a_ring[(k + 1) % sides], b_ring[(k + 1) % sides], b_ring[k]))
    if cap_top:
        bm.faces.new(rings[-1])
    if cap_bottom:
        bm.faces.new(list(reversed(rings[0])))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return rings


# ---------------------------------------------------------------------------------------------
# One tree
# ---------------------------------------------------------------------------------------------
def build(name, P):
    rng = random.Random(int(P["seed"]))
    H = P["height"]
    lean_dir = rng.uniform(0, TAU)
    side = Vector((math.cos(lean_dir), math.sin(lean_dir), 0))
    perp = Vector((-side.y, side.x, 0))
    # Crooked spine: lateral kinks at a few heights, Catmull-Rom between them, plus the lean.
    n_k = 6
    kinks = [Vector((0, 0, 0))]
    for i in range(1, n_k + 1):
        a = rng.uniform(0, TAU)
        amp = P["crook"] * rng.uniform(0.6, 1.0) * (1 if i % 2 else -1)
        kinks.append(perp * amp + side * P["crook"] * 0.5 * math.sin(a))
    kinks.append(kinks[-1])

    def spine(z: float) -> Vector:
        t = min(max(z, 0.0) / H, 1.0)
        u = t * n_k
        i = min(int(u), n_k - 1)
        f = u - i
        p0, p1, p2, p3 = kinks[max(i - 1, 0)], kinks[i], kinks[i + 1], kinks[min(i + 2, n_k + 1)]
        cr = 0.5 * ((2 * p1) + (-p0 + p2) * f + (2 * p0 - 5 * p1 + 4 * p2 - p3) * f * f
                    + (-p0 + 3 * p1 - 3 * p2 + p3) * f ** 3)
        damp = min(1.0, t * 4)   # keep the base planted on the origin
        # The kinks cancel out at the top (- kinks[n_k] * t), so the apex sits exactly `lean` off the
        # vertical through the base: crooked along the way, but never falling over.
        return side * (P["lean"] * t ** P["lean_pow"]) + cr * damp - kinks[n_k] * t + Vector((0, 0, z))

    # ---- layout: cap (two stacked tiers) and side clumps -------------------------------------
    cap_r = P["cap_r"]
    crown_r = 0.80 * cap_r
    crown_h = 2.3 * crown_r
    crown_z = H - crown_h
    low_h = 1.55 * cap_r
    low_z = crown_z - 0.62 * low_h
    trunk_top = crown_z + 0.25 * crown_h

    n_c = int(P["clumps"])
    z_lo = P["low"] * H
    z_hi = low_z - 0.12 * H / max(n_c, 1) - 0.75 * cap_r
    clumps = []   # (branch base z, angle, branch length, rise, clump R, clump h)
    a0 = rng.uniform(0, TAU)
    for i in range(n_c):
        x = i / max(n_c - 1, 1)
        z = z_lo + (z_hi - z_lo) * (x ** 0.95) + rng.uniform(-0.04, 0.04) * H / 4.5
        ang = a0 + i * (math.pi + 0.55) + rng.uniform(-0.3, 0.3)
        R = P["clump_r"] * (1.0 - 0.28 * x) * rng.uniform(0.92, 1.06)
        L = R * rng.uniform(0.95, 1.15)
        clumps.append((z, ang, L, 0.55 * L, R, R * rng.uniform(1.25, 1.4)))

    parts = []

    # ---- trunk --------------------------------------------------------------------------------
    bm = new_bm()
    r0 = P["trunk_r"]
    zs = [-SINK, 0.05, 0.16] + [0.16 + (trunk_top - 0.16) * f for f in (0.18, 0.36, 0.54, 0.72, 0.88, 1.0)]
    pts, radii = [], []
    for ri, z in enumerate(zs):
        t = max(z, 0) / trunk_top
        r = r0 * (1.0 - 0.55 * t)
        if ri == 0:
            r = [r0 * (1.75 if k % 2 == 0 else 1.3) * rng.uniform(0.95, 1.05) for k in range(6)]
        elif ri == 1:
            r = [r0 * (1.35 if k % 2 == 0 else 1.15) for k in range(6)]
        pts.append(spine(z))
        radii.append(r)
    # Rings stay horizontal (like build_tree.py): build them by hand so a leaning trunk keeps flat rings.
    twist = rng.uniform(0, TAU)
    rings = []
    for ri, (c, r) in enumerate(zip(pts, radii)):
        rr = r if isinstance(r, list) else [r * rng.uniform(0.95, 1.05) for _ in range(6)]
        rings.append([bm.verts.new(c + Vector((rr[k] * math.cos(twist + k * TAU / 6 + ri * 0.15),
                                               rr[k] * math.sin(twist + k * TAU / 6 + ri * 0.15), 0)))
                      for k in range(6)])
    for a_ring, b_ring in zip(rings, rings[1:]):
        for k in range(6):
            bm.faces.new((a_ring[k], a_ring[(k + 1) % 6], b_ring[(k + 1) % 6], b_ring[k]))
    bm.faces.new(list(reversed(rings[0])))
    bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    paint_swatch(bm, lambda f: "bark_dark" if f.calc_center_median().z < 0.06 else "bark")
    finish(bm, SHARP_BARK)
    parts.append(bm)

    def trunk_r_at(z):
        return r0 * (1.0 - 0.55 * max(z, 0) / trunk_top)

    # ---- foliage clump: chunky pyramid on top, short inverted cone below (a diamond) ----------
    z_fol_lo = clumps[0][0] if clumps else low_z
    def make_clump(base: Vector, R: float, h: float, lobes: int, under: float, crown: bool, tilt_dir=None,
                   tilt_deg=0.0):
        bm = new_bm()
        rot = rng.uniform(0, TAU)
        if tilt_dir is None:
            tilt_dir = Vector((rng.uniform(-1, 1), rng.uniform(-1, 1), 0)).normalized()
            tilt_deg = rng.uniform(3, 6)
        axis = Vector((0, 0, 1)).cross(tilt_dir).normalized()
        sx, sy = rng.uniform(0.93, 1.07), rng.uniform(0.93, 1.07)
        M = Matrix.Translation(base) @ Matrix.Rotation(math.radians(tilt_deg), 4, axis) \
            @ Matrix.Rotation(rot, 4, "Z") @ Matrix.Diagonal((sx, sy, 1, 1))
        Minv = M.inverted()
        droop = 0.10 * R

        def v(r, a, z):
            return bm.verts.new(M @ Vector((r * math.cos(a), r * math.sin(a), z)))

        # Rim: per lobe a blunt tooth (two close verts) and a notch; a shoulder vertex sits above each tooth.
        rim, shoulder, mid, top = [], [], [], []
        for k in range(lobes):
            a = (k + rng.uniform(-0.12, 0.12)) * TAU / lobes
            r = R * rng.uniform(0.98, 1.05)
            z = -droop * rng.uniform(0.8, 1.15)
            w = 0.16 * TAU / lobes
            rim.append((v(r, a - w, z * rng.uniform(0.85, 1.0)), a - w))
            rim.append((v(r, a + w, z * rng.uniform(0.85, 1.0)), a + w))
            an = a + 0.5 * TAU / lobes
            rim.append((v(R * rng.uniform(0.80, 0.85), an, h * rng.uniform(0.0, 0.03)), an))
            shoulder.append((v(R * 0.80 * rng.uniform(0.97, 1.03), a, h * rng.uniform(0.13, 0.16)), a))
            mid.append((v(R * 0.60 * rng.uniform(0.95, 1.05), an, h * rng.uniform(0.40, 0.44)), an))
            if crown:
                top.append((v(R * 0.32 * rng.uniform(0.95, 1.05), a, h * 0.76), a))
        apex = bm.verts.new(M @ Vector((0, 0, h * (0.95 if crown else 1.0))))
        hub = bm.verts.new(M @ Vector((0, 0, -under)))
        zipper(bm, rim, shoulder)
        zipper(bm, shoulder, mid)
        cap = mid
        if crown:
            zipper(bm, mid, top)
            cap = top
        for k in range(len(cap)):
            bm.faces.new((cap[k][0], cap[(k + 1) % len(cap)][0], apex))
        for k in range(len(rim)):
            bm.faces.new((rim[(k + 1) % len(rim)][0], rim[k][0], hub))
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        finish(bm, SHARP_CROWN if crown else SHARP_CLUMP)
        uv = bm.loops.layers.uv.active
        for f in bm.faces:
            dark = f.normal.z < -0.3
            for lp in f.loops:
                co = lp.vert.co
                if dark:   # underside: deep green at the hub, a little lighter toward the rim and higher up
                    tu = min(max(1 + (Minv @ co).z / under, 0.0), 1.0)
                    hf = min(max((co.z - z_fol_lo) / (H - z_fol_lo), 0.0), 1.0)
                    lp[uv].uv = green_uv(0.07 + 0.10 * tu + 0.10 * hf)
                    continue
                tl = (Minv @ co).z / h
                s = min(max((tl + 0.10) / 0.80, 0.0), 1.0)
                s = s * s * (3 - 2 * s)
                hf = min(max((co.z - z_fol_lo) / (H - z_fol_lo), 0.0), 1.0)
                lp[uv].uv = green_uv(0.22 + 0.32 * s + 0.44 * hf)
        return bm

    # ---- branches + side clumps ---------------------------------------------------------------
    for z, ang, L, rise, R, h in clumps:
        out = Vector((math.cos(ang), math.sin(ang), 0))
        c0 = spine(z)
        rb = max(0.022, 0.55 * trunk_r_at(z))
        bpts = [c0 - out * 0.01 + Vector((0, 0, -0.02)),
                c0 + out * L * 0.55 + Vector((0, 0, rise * 0.30)),
                c0 + out * L + Vector((0, 0, rise))]
        bm = new_bm()
        tube(bm, bpts, [rb, rb * 0.85, rb * 0.7], 5, cap_top=True)
        paint_swatch(bm, lambda f: "bark")
        finish(bm, SHARP_BARK)
        parts.append(bm)
        tip = bpts[-1]
        lobes = 6 if R > 0.3 else 5
        parts.append(make_clump(tip + Vector((0, 0, 0.04)), R, h, lobes, under=0.55 * h, crown=False,
                                tilt_dir=out, tilt_deg=rng.uniform(5, 10)))

    # ---- cap: a wider lower tier and the crown ------------------------------------------------
    def along_trunk(z):   # cap tiers follow the trunk's lean, so the stack stays coaxial
        d = spine(z + 0.1) - spine(z - 0.1)
        hd = Vector((d.x, d.y, 0))
        if hd.length < 1e-5:
            return dict(tilt_dir=Vector((1, 0, 0)), tilt_deg=0.0)
        return dict(tilt_dir=hd.normalized(), tilt_deg=math.degrees(math.atan2(hd.length, d.z)))

    parts.append(make_clump(spine(low_z), cap_r, low_h, 7, under=0.20 * low_h, crown=False, **along_trunk(low_z)))
    parts.append(make_clump(spine(crown_z), crown_r, crown_h, 5, under=0.12 * crown_h, crown=True,
                            **along_trunk(crown_z)))

    # ---- merge into one mesh ------------------------------------------------------------------
    final = bmesh.new()
    for bm in parts:
        tmp = bpy.data.meshes.new("tmp")
        bm.to_mesh(tmp)
        final.from_mesh(tmp)
        bpy.data.meshes.remove(tmp)
        bm.free()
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


def stats(name, mesh):
    tris = sum(len(p.vertices) - 2 for p in mesh.polygons)
    xs = [v.co.x for v in mesh.vertices]
    ys = [v.co.y for v in mesh.vertices]
    zs = [v.co.z for v in mesh.vertices]
    print(f"[tree_sparse] {name} verts={len(mesh.vertices)} tris={tris} "
          f"bbox x[{min(xs):.2f},{max(xs):.2f}] y[{min(ys):.2f},{max(ys):.2f}] z[{min(zs):.2f},{max(zs):.2f}] "
          f"size=({max(xs)-min(xs):.2f}, {max(ys)-min(ys):.2f}, {max(zs)-min(zs):.2f})")
    top = max(mesh.vertices, key=lambda v: v.co.z).co
    print(f"[tree_sparse] {name} apex offset from base vertical = {math.hypot(top.x, top.y):.3f} m")


# ---------------------------------------------------------------------------------------------
# Preview stage (dark #111 background, Cycles on CPU, low samples, no denoising)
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
# Main: build + export every named variant, then previews from the re-imported glbs
# ---------------------------------------------------------------------------------------------
built = []
for NAME in NAMES:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    P = dict(PRESETS.get(NAME, PRESETS["tree_sparse_01"]))
    for k, val in OVERRIDES.items():
        P[k] = int(float(val)) if k in INT_KEYS else float(val)
    img = make_palette()
    mesh = build(NAME, P)
    mesh.materials.append(make_material(img))
    tree = bpy.data.objects.new(NAME, mesh)
    bpy.context.scene.collection.objects.link(tree)
    stats(NAME, mesh)
    print(f"[tree_sparse] {NAME} params={P}")
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT_DIR, f"{NAME}.blend"))
    b1 = os.path.join(OUT_DIR, f"{NAME}.blend1")
    if os.path.exists(b1):
        os.remove(b1)
    for ob in bpy.context.scene.objects:
        ob.select_set(ob == tree)
    bpy.context.view_layer.objects.active = tree
    glb = os.path.join(OUT_DIR, f"{NAME}.glb")
    bpy.ops.export_scene.gltf(filepath=glb, export_format="GLB", use_selection=True)
    print("[tree_sparse] exported ->", glb)
    built.append((NAME, glb, P["height"]))

if PREVIEW_DIR:
    os.makedirs(PREVIEW_DIR, exist_ok=True)
    ref_tree = os.path.join(OUT_DIR, "tree_01.glb")
    for NAME, glb, H in built:
        bpy.ops.wm.read_factory_settings(use_empty=True)
        ob = import_glb(glb)
        me = ob.data
        print(f"[tree_sparse] re-imported {NAME}: verts={len(me.vertices)} polys={len(me.polygons)} "
              f"smooth={sum(p.use_smooth for p in me.polygons)} custom_normals={me.has_custom_normals} "
              f"materials={len(me.materials)} images={[i.name for i in bpy.data.images]}")
        scene, cam = setup_stage()
        k = H / 4.0
        tgt = (0, 0, H * 0.5)
        path = lambda n: os.path.join(PREVIEW_DIR, f"{NAME}_{n}.png")
        shot(scene, cam, path("three_quarter"), (4.6 * k, -5.8 * k, H * 0.5 + 1.35 * k), tgt, (600, 800))
        d = 6.2 * k
        el = math.radians(55)
        shot(scene, cam, path("game"), (0.35 * d * math.cos(el), -d * math.cos(el), H * 0.45 + d * math.sin(el)),
             (0, 0, H * 0.45), (700, 700))
        add_capsule(-1.4)
        if os.path.exists(ref_tree):
            r = import_glb(ref_tree)
            r.location.x = 2.0
        add_ground(0.3, 0, 3.6)
        shot(scene, cam, path("scale"), (1.6, -9.5, 2.6), (0.3, 0, 2.0), (800, 700))
        if os.environ.get("TREE_SPARSE_FAR"):   # readability check from ~30 m at the game angle (scratch only)
            far = os.environ["TREE_SPARSE_FAR"]
            cam.data.lens = 120
            os.makedirs(far, exist_ok=True)
            shot(scene, cam, os.path.join(far, f"{NAME}_far.png"),
                 (0.3, -30 * math.cos(el), 1.5 + 30 * math.sin(el)), (0.3, 0, 1.5), (480, 360))
print("[tree_sparse] done ->", OUT_DIR)
