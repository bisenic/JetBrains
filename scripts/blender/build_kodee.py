"""Build Kodee (the Kotlin mascot fighter) procedurally in Blender.

Run (Blender 4.2+ / 5.x):
    blender -b --factory-startup --python scripts/blender/build_kodee.py -- <out_dir> [<preview_dir>]

Writes into <out_dir>:
    kodee.glb          mesh + skin + embedded texture (what the Godot screen imports)
    kodee.blend        editable source (texture packed)
    kodee_atlas.png    the 512x512 colour atlas (face, jacket, ribbing, swatches)
If <preview_dir> is given, also renders front / 3-4 / side / posed previews there.

Conventions: 1 unit = 1 m, feet at the origin, ~1.7 m tall, faces -Y in Blender (= +Z in glTF / Godot).
One mesh, one material, one texture. Skeleton bone names follow Godot's SkeletonProfileHumanoid
(Hips, Spine, Chest, Neck, Head, LeftShoulder, LeftUpperArm, ...), so every fighter can share one rig
and animations can be retargeted without a bone map.
"""
import math
import os
import sys

import bmesh
import bpy
import numpy as np
from mathutils import Euler, Matrix, Vector
from mathutils.geometry import intersect_point_line

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
OUT_DIR = os.path.abspath(argv[0] if argv else ".")
PREVIEW_DIR = os.path.abspath(argv[1]) if len(argv) > 1 else None
os.makedirs(OUT_DIR, exist_ok=True)

bpy.ops.wm.read_factory_settings(use_empty=True)

# ---------------------------------------------------------------------------------------------
# Texture atlas (512 x 512). Row 0 of the array is the bottom of the image (v = 0).
# ---------------------------------------------------------------------------------------------
AW = AH = 512
atlas = np.zeros((AH, AW, 4), np.float32)
atlas[..., 3] = 1.0


def hexc(h: str) -> np.ndarray:
    return np.array([int(h[i:i + 2], 16) / 255.0 for i in (1, 3, 5)], np.float32)


PURPLE = hexc("#8b3cf2")
PURPLE_LIGHT = hexc("#b06cff")
PURPLE_DARK = hexc("#8436ec")
BLACK = hexc("#1a1a1d")
PANTS = hexc("#1d1d21")
SCREEN = hexc("#0a0a0c")
WHITE = hexc("#f3f3f5")
SOLE = hexc("#ebebee")
RIB_HI = hexc("#2e2e33")
EDGE = hexc("#3a3a40")

SWATCHES = {"purple": PURPLE, "black": BLACK, "white": WHITE, "sole": SOLE, "pants": PANTS, "screen": SCREEN}
for i, col in enumerate(SWATCHES.values()):
    atlas[0:64, i * 64:(i + 1) * 64, :3] = col


def swatch(name: str):
    i = list(SWATCHES).index(name)
    return ((i * 64 + 32) / AW, 32 / AH)


# Purple vertical gradient: x 384..448, y 128..256
for r in range(128):
    t = r / 127.0
    atlas[128 + r, 384:448, :3] = PURPLE_DARK * (1 - t) + PURPLE_LIGHT * t


def grad_uv(t: float):
    t = min(max(t, 0.0), 1.0)
    return (416 / AW, (128 + 2 + t * 123) / AH)


# Ribbing: x 128..256, y 128..256, 16 vertical ribs
xs = np.arange(128)
rib = 0.5 + 0.5 * np.cos(2 * math.pi * xs / 8.0)
atlas[128:256, 128:256, :3] = (BLACK[None, :] * (1 - rib[:, None]) + RIB_HI[None, :] * rib[:, None])[None, :, :]


def rib_uv(s: float):
    return ((128 + 1 + s * 126) / AW, 192 / AH)


def sdf_paint(region, extent, draw):
    """Paint a region whose pixels map to world-space rectangle `extent` (x0, x1, z0, z1).
    `draw(X, Z)` returns a list of (signed_distance_array, rgb) painted in order."""
    rx, ry, rw, rh = region
    x0, x1, z0, z1 = extent
    px = (x1 - x0) / rw
    X = x0 + (np.arange(rw) + 0.5) / rw * (x1 - x0)
    Z = z0 + (np.arange(rh) + 0.5) / rh * (z1 - z0)
    X, Z = np.meshgrid(X, Z)
    out = atlas[ry:ry + rh, rx:rx + rw, :3]
    for d, col in draw(X, Z):
        a = np.clip(0.5 - d / px, 0.0, 1.0)[..., None]
        out[:] = out * (1 - a) + col[None, None, :] * a


# Face screen: x 0..512, y 256..512, world extent set from the panel size below.
PANEL_W, PANEL_H = 0.63, 0.355
FACE_REGION = (0, 256, 512, 256)
atlas[256:512, 0:512, :3] = SCREEN


def face_draw(X, Z):
    shapes = []
    r_out, r_in = 0.080, 0.052
    for ex in (-0.138, 0.138):
        dist = np.hypot(X - ex, Z - 0.025)
        shapes.append((np.abs(dist - (r_out + r_in) / 2) - (r_out - r_in) / 2, WHITE))
    # Smile: shallow arc, round caps.
    cx, cz, r, th = 0.0, -0.072, 0.0475, 0.0135
    half = math.radians(52)
    ang = np.arctan2(Z - cz, X - cx)
    dist = np.hypot(X - cx, Z - cz)
    d_arc = np.abs(dist - r) - th / 2
    in_range = np.abs(ang + math.pi / 2) <= half
    ends = []
    for s in (-1, 1):
        a = -math.pi / 2 + s * half
        ends.append(np.hypot(X - (cx + r * math.cos(a)), Z - (cz + r * math.sin(a))) - th / 2)
    shapes.append((np.where(in_range, d_arc, np.minimum(ends[0], ends[1])), WHITE))
    return shapes


sdf_paint(FACE_REGION, (-PANEL_W / 2, PANEL_W / 2, -PANEL_H / 2, PANEL_H / 2), face_draw)

# Jacket front: x 0..128, y 128..256. World extent = torso front.
TORSO_W, TORSO_D, TORSO_Z0, TORSO_Z1 = 0.43, 0.30, 0.48, 1.00
JACKET_REGION = (0, 128, 128, 128)
SHIRT_HALF = 0.072
HEM_H = 0.05
atlas[128:256, 0:128, :3] = BLACK


def jacket_draw(X, Z):
    hem = (Z < TORSO_Z0 + HEM_H) & (np.abs(X) > SHIRT_HALF)
    ribs = 0.5 + 0.5 * np.cos(2 * math.pi * X / 0.018)
    shapes = [(np.where(hem & (ribs > 0.6), -1.0, 1.0), RIB_HI)]
    shapes.append((np.abs(X) - SHIRT_HALF, WHITE))
    return shapes


sdf_paint(JACKET_REGION, (-TORSO_W / 2, TORSO_W / 2, TORSO_Z0, TORSO_Z1), jacket_draw)

img = bpy.data.images.new("kodee_atlas", AW, AH, alpha=False)
img.pixels.foreach_set(atlas.ravel())
img.filepath_raw = os.path.join(OUT_DIR, "kodee_atlas.png")
img.file_format = "PNG"
img.save()
img.pack()

# ---------------------------------------------------------------------------------------------
# Geometry helpers. Every part is a bmesh in world space with UVs already set.
# ---------------------------------------------------------------------------------------------
PARTS = []  # (name, bmesh, bone candidates)


def uvl(bm):
    return bm.loops.layers.uv.verify()


def uv_all(bm, fn):
    lay = uvl(bm)
    for f in bm.faces:
        for lp in f.loops:
            lp[lay].uv = fn(lp.vert.co, f)


def uv_const(bm, uv):
    uv_all(bm, lambda co, f: uv)


def add(name, bm, bones):
    PARTS.append((name, bm, bones))


def rounded_box(size, center, bevel, segs=3, rot=(0, 0, 0)):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=Vector(size), verts=bm.verts)
    bmesh.ops.bevel(bm, geom=list(bm.edges), offset=bevel, offset_type="OFFSET", segments=segs,
                    profile=0.5, affect="EDGES", clamp_overlap=True)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    m = Matrix.Translation(center) @ Euler(rot).to_matrix().to_4x4()
    bmesh.ops.transform(bm, matrix=m, verts=bm.verts)
    return bm


def lathe(profile, segs=16, origin=(0, 0, 0), direction=(0, 0, 1), squash=(1.0, 1.0), uv=None):
    """Surface of revolution along local +Z. profile = [(z, r), ...]; r == 0 makes a pole.
    uv(s, t) -> (u, v) with s in [0, 1] around and t in [0, 1] along the profile."""
    bm = bmesh.new()
    lay = uvl(bm)
    rings = []
    for z, r in profile:
        if r < 1e-6:
            rings.append([bm.verts.new((0, 0, z))])
        else:
            rings.append([bm.verts.new((r * math.cos(2 * math.pi * i / segs) * squash[0],
                                        r * math.sin(2 * math.pi * i / segs) * squash[1], z))
                          for i in range(segs)])
    n = len(rings)
    for k in range(n - 1):
        a, b = rings[k], rings[k + 1]
        ta, tb = k / (n - 1), (k + 1) / (n - 1)
        if len(a) == 1 and len(b) == 1:
            continue
        for i in range(segs):
            j = (i + 1) % segs
            s0, s1 = i / segs, (i + 1) / segs
            if len(a) == 1:
                vs, st = (a[0], b[i], b[j]), ((s0 + 0.5 / segs, ta), (s0, tb), (s1, tb))
            elif len(b) == 1:
                vs, st = (a[i], a[j], b[0]), ((s0, ta), (s1, ta), (s0 + 0.5 / segs, tb))
            else:
                vs, st = (a[i], a[j], b[j], b[i]), ((s0, ta), (s1, ta), (s1, tb), (s0, tb))
            f = bm.faces.new(vs)
            if uv:
                for lp, (s, t) in zip(f.loops, st):
                    lp[lay].uv = uv(s, t)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    rot = Vector((0, 0, 1)).rotation_difference(Vector(direction).normalized()).to_matrix().to_4x4()
    bmesh.ops.transform(bm, matrix=Matrix.Translation(origin) @ rot, verts=bm.verts)
    return bm


def capsule_profile(length, r0, r1, bulge=0.0, n_cap=4, n_mid=6):
    pts = []
    for i in range(n_cap + 1):
        a = math.pi / 2 * i / n_cap
        pts.append((r0 - r0 * math.cos(a), r0 * math.sin(a)))
    z0, z1 = r0, length - r1
    for i in range(1, n_mid):
        t = i / n_mid
        pts.append((z0 + (z1 - z0) * t, r0 + (r1 - r0) * t + bulge * math.sin(math.pi * t)))
    for i in range(n_cap + 1):
        a = math.pi / 2 * i / n_cap
        pts.append((z1 + r1 * math.sin(a), r1 * math.cos(a)))
    return pts


_mb_count = [0]


def metaball(elements, resolution=0.03, threshold=0.6):
    """elements: [(type, co, radius, (size_x, size_y, size_z) or None)] -> bmesh."""
    _mb_count[0] += 1
    mb = bpy.data.metaballs.new(f"MB{_mb_count[0]}")
    mb.resolution = resolution
    mb.render_resolution = resolution
    mb.threshold = threshold
    for typ, co, radius, size in elements:
        e = mb.elements.new(type=typ)
        e.co = co
        e.radius = radius
        if size:
            e.size_x, e.size_y, e.size_z = size
    ob = bpy.data.objects.new(f"MBfamily{_mb_count[0]}x", mb)
    bpy.context.scene.collection.objects.link(ob)
    bpy.context.view_layer.update()
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(ob.evaluated_get(dg))
    bm = bmesh.new()
    bm.from_mesh(me)
    bpy.data.objects.remove(ob)
    bpy.data.metaballs.remove(mb)
    bpy.data.meshes.remove(me)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm


def fit_bbox(bm, lo, hi):
    """Scale + move a bmesh so its bounding box is exactly lo..hi."""
    cos = np.array([v.co[:] for v in bm.verts])
    blo, bhi = cos.min(0), cos.max(0)
    s = (np.array(hi) - np.array(lo)) / (bhi - blo)
    for v in bm.verts:
        v.co = Vector((np.array(v.co[:]) - blo) * s + np.array(lo))


# ---------------------------------------------------------------------------------------------
# Body parts
# ---------------------------------------------------------------------------------------------
HEAD_Z0, HEAD_Z1 = 0.955, 1.70
HEAD_W, HEAD_D = 0.745, 0.58
HEAD_ROUND = 0.06  # rounding of the front/back edges
HEAD_FRONT = -HEAD_D / 2


def head_silhouette():
    """Front outline (x, z) of the head, inset by HEAD_ROUND: rounded box with two ear lobes and a V notch."""
    hw, h = HEAD_W / 2 - HEAD_ROUND, (HEAD_Z1 - HEAD_Z0) - 2 * HEAD_ROUND
    # The bevel grows the outline by HEAD_ROUND, so the concave notch fillet must be larger than it.
    rc = 0.07                       # bottom corner radius
    rn = HEAD_ROUND + 0.012         # notch fillet radius (outer V bottom radius ~0.012)
    ax, az = hw * 0.43, 0.2         # ear lobe half sizes (tall ellipses)
    cx, cz = hw - ax, h - az        # right lobe centre
    lobe = [(cx + ax * math.cos(math.pi * i / 60), cz + az * math.sin(math.pi * i / 60)) for i in range(61)]

    def gap(zf):  # distance from the fillet centre (0, zf) to the lobe, minus rn
        return min(math.hypot(x, z - zf) for x, z in lobe) - rn

    lo, hi = cz, h + rn             # bisection: fillet circle touching the lobe from above
    for _ in range(40):
        mid = (lo + hi) / 2
        if gap(mid) > 0:
            hi = mid
        else:
            lo = mid
    zf = (lo + hi) / 2
    k_touch = min(range(61), key=lambda i: math.hypot(lobe[i][0], lobe[i][1] - zf))
    a_touch = math.atan2(lobe[k_touch][1] - zf, lobe[k_touch][0])
    pts = []
    for i in range(7):              # bottom-right corner
        a = -math.pi / 2 + math.pi / 2 * i / 6
        pts.append((hw - rc + rc * math.cos(a), rc + rc * math.sin(a)))
    pts += lobe[:k_touch + 1]
    for i in range(1, 7):           # fillet arc from the touch point down to the V bottom at x = 0
        a = a_touch + (-math.pi / 2 - a_touch) * i / 6
        pts.append((rn * math.cos(a), zf + rn * math.sin(a)))
    pts[-1] = (0.0, pts[-1][1])
    left = [(-x, z) for x, z in reversed(pts)]
    return pts + left[1:]


def head_mesh():
    cu = bpy.data.curves.new("HeadOutline", "CURVE")
    cu.dimensions = "2D"
    cu.fill_mode = "BOTH"
    sp = cu.splines.new("POLY")
    pts = head_silhouette()
    sp.points.add(len(pts) - 1)
    for p, (x, z) in zip(sp.points, pts):
        p.co = (x, z, 0, 1)
    sp.use_cyclic_u = True
    cu.extrude = HEAD_D / 2 - HEAD_ROUND
    cu.bevel_depth = HEAD_ROUND
    cu.bevel_resolution = 3
    ob = bpy.data.objects.new("HeadOutline", cu)
    ob.rotation_euler = (math.pi / 2, 0, 0)
    bpy.context.scene.collection.objects.link(ob)
    bpy.context.view_layer.update()
    me = bpy.data.meshes.new_from_object(ob.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    bm = bmesh.new()
    bm.from_mesh(me)
    bm.transform(ob.matrix_world)
    bpy.data.objects.remove(ob)
    bpy.data.curves.remove(cu)
    bpy.data.meshes.remove(me)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 4])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm


head = head_mesh()
fit_bbox(head, (-HEAD_W / 2, -HEAD_D / 2, HEAD_Z0), (HEAD_W / 2, HEAD_D / 2, HEAD_Z1))
uv_all(head, lambda co, f: grad_uv((co.z - HEAD_Z0) / (HEAD_Z1 - HEAD_Z0)))
add("head", head, ["Head"])

FACE_Z = 1.228
panel = rounded_box((PANEL_W, 0.06, PANEL_H), (0, HEAD_FRONT + 0.024, FACE_Z), 0.05, segs=4)
uv_all(panel, lambda co, f: ((co.x / PANEL_W + 0.5) * 512 / AW,
                             (256 + (min(max((co.z - FACE_Z) / PANEL_H + 0.5, 0.0), 1.0)) * 255.5) / AH))
add("face", panel, ["Head"])

# Torso: white shirt strip + black jacket front, solid black elsewhere.
torso = rounded_box((TORSO_W, TORSO_D, TORSO_Z1 - TORSO_Z0), (0, 0, (TORSO_Z0 + TORSO_Z1) / 2), 0.07, segs=3)
FRONT_UV_Y = -TORSO_D / 2 + 0.03


def torso_uv(co, f):
    if f.normal.y < -0.5 and co.y < FRONT_UV_Y:
        u = (min(max(co.x / TORSO_W + 0.5, 0.0), 1.0) * 126 + 1) / AW
        v = (128 + 1 + min(max((co.z - TORSO_Z0) / (TORSO_Z1 - TORSO_Z0), 0.0), 1.0) * 126) / AH
        return (u, v)
    return swatch("black")


uv_all(torso, torso_uv)
torso_bones = ["Hips", "Spine", "Chest", "LeftShoulder", "RightShoulder"]
add("torso", torso, torso_bones)

# Open jacket fronts: two thin panels give the opening some depth.
for side in (-1, 1):
    lap = rounded_box((0.145, 0.03, TORSO_Z1 - TORSO_Z0 - 0.02),
                      (side * (SHIRT_HALF + 0.0725), -TORSO_D / 2 + 0.01, (TORSO_Z0 + TORSO_Z1) / 2 - 0.01), 0.012, 2)
    uv_const(lap, swatch("black"))
    add(f"lapel{side}", lap, torso_bones)

# Pants
hips = rounded_box((0.44, 0.28, 0.17), (0, 0, 0.475), 0.07, segs=3)
uv_const(hips, swatch("pants"))
add("hips", hips, ["Hips", "LeftUpperLeg", "RightUpperLeg"])

LEG_X = 0.11
leg_profile = [(0.225, 0.0), (0.225, 0.085), (0.23, 0.105), (0.25, 0.114), (0.28, 0.114), (0.293, 0.103),
               (0.307, 0.114), (0.34, 0.113), (0.354, 0.1), (0.368, 0.106), (0.43, 0.11), (0.48, 0.112), (0.51, 0.0)]
for side, name in ((1, "Left"), (-1, "Right")):
    leg = lathe(leg_profile, segs=14, origin=(side * LEG_X, 0, 0))
    uv_const(leg, swatch("pants"))
    add(f"leg{name}", leg, [f"{name}UpperLeg", f"{name}LowerLeg"])

# Chunky sneakers: white sole + toe cap, black upper, white laces.
for side, name in ((1, "Left"), (-1, "Right")):
    x = side * LEG_X
    sole = rounded_box((0.19, 0.33, 0.055), (x, -0.045, 0.0275), 0.024, segs=3)
    uv_const(sole, swatch("sole"))
    add(f"sole{name}", sole, [f"{name}Foot", f"{name}Toes"])
    upper = rounded_box((0.175, 0.3, 0.23), (x, -0.035, 0.145), 0.075, segs=4)
    for v in upper.verts:  # slope the toe box down towards the front
        if v.co.y < 0.0:
            k = min(-v.co.y / 0.17, 1.0)
            v.co.z -= k * max(v.co.z - 0.05, 0.0) * 0.5
    uv_const(upper, swatch("black"))
    add(f"upper{name}", upper, [f"{name}Foot", f"{name}Toes"])
    toe = lathe(capsule_profile(0.15, 0.05, 0.05, n_cap=4, n_mid=2), segs=14,
                origin=(x - 0.075, -0.168, 0.058), direction=(1, 0, 0), squash=(1.0, 0.8))
    uv_const(toe, swatch("sole"))
    add(f"toe{name}", toe, [f"{name}Toes"])
    for k, (yy, zz) in enumerate(((-0.06, 0.168), (-0.11, 0.135))):
        lace = rounded_box((0.11, 0.026, 0.018), (x, yy, zz), 0.008, segs=2, rot=(math.radians(-32), 0, 0))
        uv_const(lace, swatch("white"))
        add(f"lace{name}{k}", lace, [f"{name}Foot"])

# Arms in an A-pose like the reference.
SHOULDER = Vector((0.17, 0, 0.865))
ARM_DIR = Vector((0.41, 0, -0.46)).normalized()
ARM_ELBOW, ARM_WRIST, ARM_END = 0.21, 0.40, 0.62
for side, name in ((1, "Left"), (-1, "Right")):
    s = Vector((side * SHOULDER.x, SHOULDER.y, SHOULDER.z))
    d = Vector((side * ARM_DIR.x, ARM_DIR.y, ARM_DIR.z))
    sleeve = lathe(capsule_profile(0.42, 0.1, 0.09, bulge=0.012, n_cap=4, n_mid=7), segs=16,
                   origin=s - d * 0.02, direction=d)
    uv_const(sleeve, swatch("purple"))
    add(f"sleeve{name}", sleeve, [f"{name}UpperArm", f"{name}LowerArm"])
    cuff_profile = [(0, 0), (0, 0.078), (0.007, 0.089), (0.058, 0.089), (0.065, 0.078), (0.065, 0)]
    cuff = lathe(cuff_profile, segs=20, origin=s + d * 0.37, direction=d, uv=lambda u, t: rib_uv(u))
    add(f"cuff{name}", cuff, [f"{name}LowerArm", f"{name}Hand"])
    mitt = lathe(capsule_profile(0.215, 0.074, 0.078, bulge=0.004, n_cap=4, n_mid=4), segs=16,
                 origin=s + d * 0.41, direction=d, squash=(1.0, 0.86))
    uv_const(mitt, swatch("purple"))
    add(f"mitt{name}", mitt, [f"{name}Hand"])

# ---------------------------------------------------------------------------------------------
# Skeleton (Godot SkeletonProfileHumanoid names)
# ---------------------------------------------------------------------------------------------
BONES = {  # name: (head, tail, parent)
    "Hips": ((0, 0, 0.47), (0, 0, 0.60), None),
    "Spine": ((0, 0, 0.60), (0, 0, 0.72), "Hips"),
    "Chest": ((0, 0, 0.72), (0, 0, 0.86), "Spine"),
    "Neck": ((0, 0, 0.86), (0, 0, 0.96), "Chest"),
    "Head": ((0, 0, 0.96), (0, 0, 1.45), "Neck"),
}
for side, name in ((1, "Left"), (-1, "Right")):
    s = Vector((side * SHOULDER.x, SHOULDER.y, SHOULDER.z))
    d = Vector((side * ARM_DIR.x, ARM_DIR.y, ARM_DIR.z))
    elbow = s + d * ARM_ELBOW + Vector((0, 0.01, 0))  # tiny bend so IK knows which way to fold
    wrist = s + d * ARM_WRIST
    BONES[f"{name}Shoulder"] = ((side * 0.03, 0, 0.84), tuple(s), "Chest")
    BONES[f"{name}UpperArm"] = (tuple(s), tuple(elbow), f"{name}Shoulder")
    BONES[f"{name}LowerArm"] = (tuple(elbow), tuple(wrist), f"{name}UpperArm")
    BONES[f"{name}Hand"] = (tuple(wrist), tuple(s + d * ARM_END), f"{name}LowerArm")
    x = side * LEG_X
    BONES[f"{name}UpperLeg"] = ((x, 0, 0.47), (x, -0.008, 0.28), "Hips")
    BONES[f"{name}LowerLeg"] = ((x, -0.008, 0.28), (x, 0, 0.09), f"{name}UpperLeg")
    BONES[f"{name}Foot"] = ((x, 0, 0.09), (x, -0.11, 0.035), f"{name}LowerLeg")
    BONES[f"{name}Toes"] = ((x, -0.11, 0.035), (x, -0.18, 0.035), f"{name}Foot")

arm_data = bpy.data.armatures.new("KodeeSkeleton")
arm_obj = bpy.data.objects.new("Skeleton", arm_data)
bpy.context.scene.collection.objects.link(arm_obj)
bpy.context.view_layer.objects.active = arm_obj
arm_obj.select_set(True)
bpy.ops.object.mode_set(mode="EDIT")
for bname, (h, t, _) in BONES.items():
    eb = arm_data.edit_bones.new(bname)
    eb.head, eb.tail = h, t
    eb.roll = 0.0
for bname, (_, _, parent) in BONES.items():
    if parent:
        eb = arm_data.edit_bones[bname]
        eb.parent = arm_data.edit_bones[parent]
        eb.use_connect = (Vector(eb.head) - Vector(eb.parent.tail)).length < 1e-4
bpy.ops.object.mode_set(mode="OBJECT")

# ---------------------------------------------------------------------------------------------
# Merge parts into one mesh and skin it
# ---------------------------------------------------------------------------------------------
final = bmesh.new()
ranges = []
for name, bm, bones in PARTS:
    tmp = bpy.data.meshes.new("tmp")
    bm.to_mesh(tmp)
    start = len(final.verts)
    final.from_mesh(tmp)
    final.verts.ensure_lookup_table()
    ranges.append((name, start, len(final.verts), bones))
    bpy.data.meshes.remove(tmp)
    bm.free()

mesh = bpy.data.meshes.new("Kodee")
final.to_mesh(mesh)
final.free()
mesh.shade_smooth()
mesh.set_sharp_from_angle(angle=math.radians(55))

mat = bpy.data.materials.new("KodeeMat")
mat.use_nodes = True
nt = mat.node_tree
bsdf = nt.nodes.get("Principled BSDF")
tex = nt.nodes.new("ShaderNodeTexImage")
tex.image = img
tex.interpolation = "Linear"
nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
bsdf.inputs["Roughness"].default_value = 0.5
mesh.materials.append(mat)

body = bpy.data.objects.new("Kodee", mesh)
bpy.context.scene.collection.objects.link(body)
body.parent = arm_obj
mod = body.modifiers.new("Armature", "ARMATURE")
mod.object = arm_obj

groups = {b: body.vertex_groups.new(name=b) for b in BONES}
for name, a, b, bones in ranges:
    segs = [(Vector(BONES[bn][0]), Vector(BONES[bn][1])) for bn in bones]
    for vi in range(a, b):
        co = mesh.vertices[vi].co
        ws = []
        for h, t in segs:
            p, f = intersect_point_line(co, h, t)
            p = h if f < 0 else (t if f > 1 else p)
            ws.append(1.0 / max((co - p).length, 1e-3) ** 6)
        total = sum(ws)
        ws = [w / total for w in ws]
        ws = [w if w > 0.04 else 0.0 for w in ws]
        total = sum(ws)
        for bn, w in zip(bones, ws):
            if w > 0:
                groups[bn].add([vi], w / total, "REPLACE")

tris = sum(len(p.vertices) - 2 for p in mesh.polygons)
print(f"[kodee] parts={len(PARTS)} verts={len(mesh.vertices)} tris={tris}")

# ---------------------------------------------------------------------------------------------
# Optional previews
# ---------------------------------------------------------------------------------------------
if PREVIEW_DIR:
    os.makedirs(PREVIEW_DIR, exist_ok=True)
    scene = bpy.context.scene
    try:
        scene.render.engine = "BLENDER_EEVEE"
    except TypeError:
        scene.render.engine = "BLENDER_EEVEE_NEXT"
    scene.render.resolution_x = 700
    scene.render.resolution_y = 800
    scene.view_settings.view_transform = "Standard"
    world = bpy.data.worlds.new("W")
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs[0].default_value = (0.62, 0.62, 0.65, 1)
    world.node_tree.nodes["Background"].inputs[1].default_value = 1.2
    scene.world = world
    sun = bpy.data.objects.new("Sun", bpy.data.lights.new("Sun", "SUN"))
    sun.data.energy = 3.0
    sun.rotation_euler = Euler((math.radians(50), math.radians(-20), math.radians(-25)))
    scene.collection.objects.link(sun)
    cam = bpy.data.objects.new("Cam", bpy.data.cameras.new("Cam"))
    cam.data.lens = 60
    scene.collection.objects.link(cam)
    scene.camera = cam
    target = Vector((0, 0, 0.86))

    def shot(fname, loc):
        cam.location = loc
        cam.rotation_euler = (target - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
        scene.render.filepath = os.path.join(PREVIEW_DIR, fname)
        bpy.ops.render.render(write_still=True)

    shot("front.png", (0, -4.6, 0.95))
    shot("three_quarter.png", (2.9, -3.6, 1.5))
    shot("side.png", (4.6, 0, 0.95))
    shot("back.png", (-1.5, 4.4, 1.3))
    pb = arm_obj.pose.bones
    for bn in pb:
        bn.rotation_mode = "XYZ"
    pb["LeftUpperArm"].rotation_euler = (0, 0, math.radians(-70))
    pb["RightUpperArm"].rotation_euler = (math.radians(60), 0, 0)
    pb["RightLowerArm"].rotation_euler = (math.radians(70), 0, 0)
    pb["LeftUpperLeg"].rotation_euler = (math.radians(-45), 0, 0)
    pb["LeftLowerLeg"].rotation_euler = (math.radians(60), 0, 0)
    pb["Head"].rotation_euler = (0, 0, math.radians(25))
    pb["Spine"].rotation_euler = (math.radians(10), 0, 0)
    shot("posed.png", (2.9, -3.6, 1.5))
    for bn in pb:
        bn.rotation_euler = (0, 0, 0)

# ---------------------------------------------------------------------------------------------
# Save + export
# ---------------------------------------------------------------------------------------------
for ob in list(bpy.context.scene.objects):
    if ob.type in {"CAMERA", "LIGHT"}:
        bpy.data.objects.remove(ob)
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT_DIR, "kodee.blend"))
bpy.ops.export_scene.gltf(filepath=os.path.join(OUT_DIR, "kodee.glb"), export_format="GLB")
print("[kodee] done ->", OUT_DIR)
