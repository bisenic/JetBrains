"""Build the Bug Swarm enemies (tick, mosquito, titan) for the Godot screen from the Meshy source models.

    blender -b --factory-startup --disable-autoexec --python scripts/blender/build_bugs.py -- \
        <kind> <source.blend> <out.glb> [preview_prefix]

kind = tick | mosquito | titan. Sources live in assets/models/bugs/ (tick = the "Emberfang Spider", mosquito = the
"Amethyst Wasp", titan = the "Spiked Titan Beetle").

What it does:
  * turns the model so it looks down +X (the screen's forward axis) and stands on z = 0, centred on its body;
  * titan only: the source lacks one front leg, so the side that has it is mirrored over (symmetrize);
    it also has no texture, so it gets vertex colours here;
  * builds a skeleton. Every leg, wing, jaw and antenna of these models is its own mesh island, so each island is
    bound to its own bones: a leg gets two (`leg_L1_a` hip -> knee, `leg_L1_b` knee -> foot, plus the leaf
    `leg_L1_c` at the foot tip), single parts get one (`wing_L`, `jaw_R`, `ant_L`, `snout`, `arm_L`) plus a
    `_tip` leaf. The body is `body`, with `abdomen` (mosquito) or `head` (titan) blended in;
  * keeps only a small colour texture (no normal / roughness / metallic maps: the game is matte low-poly);
  * exports a .glb with the skin and NO animation: the screen animates the bones in code
    (apps/screen/scripts/bug_rig.gd).

With a preview prefix it also renders the rest pose and a bent test pose, to check the weights by eye.
"""
import math
import sys

import bmesh
import bpy
from mathutils import Matrix, Vector, kdtree

argv = sys.argv[sys.argv.index("--") + 1:]
KIND, SRC, OUT = argv[0], argv[1], argv[2]
PREVIEW = argv[3] if len(argv) > 3 else None

# Degrees around Z that turn the source so it faces +X.
YAW = {"tick": 90.0, "mosquito": 90.0, "titan": 180.0}
TEXTURE_PX = 512


def smoothstep(a: float, b: float, x: float) -> float:
    if a == b:
        return 0.0 if x < a else 1.0
    t = min(1.0, max(0.0, (x - a) / (b - a)))
    return t * t * (3.0 - 2.0 * t)


def centroid(points) -> Vector:
    points = list(points)
    return sum(points, Vector()) / max(1, len(points))


def islands(bm) -> list:
    seen, out = set(), []
    for v in bm.verts:
        if v.index in seen:
            continue
        stack, comp = [v], []
        seen.add(v.index)
        while stack:
            a = stack.pop()
            comp.append(a)
            for e in a.link_edges:
                b = e.other_vert(a)
                if b.index not in seen:
                    seen.add(b.index)
                    stack.append(b)
        out.append(comp)
    out.sort(key=lambda c: -len(c))
    return out


def split_at_root(verts, body_dist) -> list:
    """Two legs that share a root are one island: cut the root off and take what falls apart."""
    order = sorted(verts, key=lambda v: body_dist[v.index])
    for share in (0.1, 0.15, 0.2, 0.25, 0.3, 0.35, 0.4, 0.45, 0.5):
        rest = order[int(len(order) * share):]
        ids = {v.index for v in rest}
        seen, comps = set(), []
        for v in rest:
            if v.index in seen:
                continue
            stack, comp = [v], []
            seen.add(v.index)
            while stack:
                a = stack.pop()
                comp.append(a)
                for e in a.link_edges:
                    b = e.other_vert(a)
                    if b.index in ids and b.index not in seen:
                        seen.add(b.index)
                        stack.append(b)
            comps.append(comp)
        big = [c for c in comps if len(c) >= 10]
        if len(big) == 2:
            return big
    raise RuntimeError("could not split a double leg")


def closest_on_segment(a: Vector, b: Vector, p: Vector):
    ab = b - a
    t = 0.0 if ab.length_squared == 0 else min(1.0, max(0.0, (p - a).dot(ab) / ab.length_squared))
    return a + ab * t, t


def leg_landmarks(verts, hip: Vector):
    """Foot = the far end, knee = the cross-section that strays farthest from the hip-foot line."""
    far = sorted(verts, key=lambda v: -(v.co - hip).length)
    foot = centroid(v.co for v in far[:max(2, len(far) // 16)])
    axis = foot - hip
    length = axis.length
    axis.normalize()

    def along(p):
        return (p - hip).dot(axis) / length

    def stray(p):
        q = p - hip
        return (q - axis * q.dot(axis)).length

    top = max(verts, key=lambda v: stray(v.co))
    ring = [v.co for v in verts if abs(along(v.co) - along(top.co)) < 0.1 and stray(v.co) >= 0.4 * stray(top.co)]
    knee = centroid(ring)
    return knee, foot


# --- load and orient -----------------------------------------------------------

bpy.ops.wm.open_mainfile(filepath=SRC, use_scripts=False)
obj = bpy.data.objects["model"]
for other in list(bpy.data.objects):
    if other != obj:
        bpy.data.objects.remove(other)
mesh = obj.data
mesh.transform(obj.matrix_world)
obj.matrix_world = Matrix.Identity(4)
bpy.context.view_layer.objects.active = obj
obj.select_set(True)

if KIND == "titan":
    # The -Y side has all three legs (the +Y side lacks the front one): copy -Y over +Y.
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.mesh.symmetrize(direction="NEGATIVE_Y")
    bpy.ops.mesh.normals_make_consistent(inside=False)
    bpy.ops.object.mode_set(mode="OBJECT")

mesh.transform(Matrix.Rotation(math.radians(YAW[KIND]), 4, "Z"))

bm = bmesh.new()
bm.from_mesh(mesh)
bm.verts.ensure_lookup_table()
comps = islands(bm)
body = comps[0]
# Centre on the body, feet on the ground.
bx = [v.co.x for v in body]
by = [v.co.y for v in body]
shift = Vector((-(min(bx) + max(bx)) / 2, -(min(by) + max(by)) / 2, -min(v.co.z for v in bm.verts)))
if KIND == "titan":
    shift.y = 0.0  # already exactly symmetric
for v in bm.verts:
    v.co += shift

kd = kdtree.KDTree(len(body))
for i, v in enumerate(body):
    kd.insert(v.co, i)
kd.balance()
body_dist = {}
body_near = {}
for comp in comps[1:]:
    for v in comp:
        _, index, dist = kd.find(v.co)
        body_dist[v.index] = dist
        body_near[v.index] = body[index].index

# --- which island is what ----------------------------------------------------------

legs = []      # (verts, hip)
singles = {}   # bone name -> verts
decor = []     # islands that just ride on the body (spikes, pixels)
wing_verts = set()


def side(verts) -> str:
    return "L" if centroid(v.co for v in verts).y > 0 else "R"


def attach(verts) -> Vector:
    order = sorted(verts, key=lambda v: body_dist[v.index])
    return centroid(v.co for v in order[:max(3, len(order) // 8)])


if KIND == "tick":
    parts = [c for c in comps[1:] if len(c) >= 30]
    decor = [c for c in comps[1:] if len(c) < 30]
    parts.sort(key=lambda c: -centroid(v.co for v in c).x)
    for jaw in parts[:2]:  # the two pincers are the parts farthest forward
        singles["jaw_" + side(jaw)] = jaw
    legs = [(c, attach(c)) for c in parts[2:]]
elif KIND == "titan":
    legs = [(c, attach(c)) for c in comps[1:] if len(c) >= 60]
    decor = [c for c in comps[1:] if len(c) < 60]
else:
    for c in comps[1:]:
        n = len(c)
        if n >= 80:  # two long legs that share a root
            hip = attach(c)
            halves = split_at_root(c, body_dist)
            taken = {v.index for half in halves for v in half}
            root = [v for v in c if v.index not in taken]
            for v in root:  # a root vertex goes with the leg it is nearer to
                nearest = min(halves, key=lambda half: min((v.co - w.co).length for w in half))
                nearest.append(v)
            legs += [(half, hip) for half in halves]
        elif n >= 60:
            singles["wing_" + side(c)] = c
            wing_verts.update(v.index for v in c)
        elif n >= 44:
            singles["ant_" + side(c)] = c
        elif n >= 35:
            singles["arm_" + side(c)] = c
        elif n >= 20:
            singles["snout"] = c
        else:
            decor.append(c)

# Legs are numbered front to back on each side.
for s in ("L", "R"):
    mine = [leg for leg in legs if side(leg[0]) == s]
    mine.sort(key=lambda leg: -centroid(v.co for v in leg[0]).x)
    for i, (verts, hip) in enumerate(mine):
        knee, foot = leg_landmarks(verts, hip)
        singles_name = f"leg_{s}{i + 1}"
        singles[singles_name] = (verts, hip, knee, foot)

# --- weights ---------------------------------------------------------------------

weights = {}  # vertex index -> {bone: weight}
zs = [v.co.z for v in body]
xs = [v.co.x for v in body]


def body_weights(co: Vector) -> dict:
    if KIND == "mosquito":
        # The lower third is the striped abdomen: it pumps when the mosquito spits.
        w = smoothstep(0.45, 0.38, co.z)
        return {"abdomen": w, "body": 1.0 - w}
    if KIND == "titan":
        # Everything in front of the seam between the wing cases and the pronotum: the horned front half.
        w = smoothstep(HEAD_SEAM_X - 0.03, HEAD_SEAM_X + 0.03, co.x)
        return {"head": w, "body": 1.0 - w}
    return {"body": 1.0}


# Titan: the seam between the wing cases and the horned front half (pronotum, head, both horns), measured on
# the source model after it is turned and centred.
HEAD_SEAM_X = -0.09

for v in body:
    weights[v.index] = body_weights(v.co)
for comp in decor:
    anchor = weights[body_near[min(comp, key=lambda v: body_dist[v.index]).index]]
    for v in comp:
        weights[v.index] = dict(anchor)

bones = {}  # name -> (head, tail, parent)


def parent_of(point: Vector) -> str:
    _, index, _ = kd.find(point)
    w = weights[body[index].index]
    return max(w, key=lambda name: w[name])


for name, part in singles.items():
    if name.startswith("leg_"):
        verts, hip, knee, foot = part
        upper, lower = (knee - hip).length, (foot - knee).length
        blend = 0.08 * (upper + lower)
        for v in verts:
            p1, t1 = closest_on_segment(hip, knee, v.co)
            p2, t2 = closest_on_segment(knee, foot, v.co)
            d = -(1.0 - t1) * upper if (v.co - p1).length <= (v.co - p2).length else t2 * lower
            w = smoothstep(-blend, blend, d)
            weights[v.index] = {name + "_a": 1.0 - w, name + "_b": w}
        bones[name + "_a"] = (hip, knee, parent_of(hip))
        bones[name + "_b"] = (knee, foot, name + "_a")
        bones[name + "_c"] = (foot, foot + (foot - knee).normalized() * 0.05, name + "_b")
    else:
        verts = part
        root = attach(verts)
        far = sorted(verts, key=lambda v: -(v.co - root).length)
        tip = centroid(v.co for v in far[:max(1, len(far) // 12)])
        for v in verts:
            weights[v.index] = {name: 1.0}
        bones[name] = (root, tip, parent_of(root))
        bones[name + "_tip"] = (tip, tip + (tip - root).normalized() * 0.05, name)

centre = Vector((0.0, 0.0, (min(zs) + max(zs)) / 2))
bones["body"] = (centre, centre + Vector((0, 0, 0.2)), None)
if KIND == "mosquito":
    waist = Vector((centroid(v.co for v in body if 0.38 < v.co.z < 0.45).x, 0.0, 0.42))
    bones["abdomen"] = (waist, Vector((waist.x, 0.0, min(zs))), "body")
if KIND == "titan":
    neck = Vector((HEAD_SEAM_X, 0.0, centre.z))
    bones["head"] = (neck, neck + Vector((0.3, 0, 0)), "body")

# --- colours ------------------------------------------------------------------------

face_wing = [all(v.index in wing_verts for v in f.verts) for f in bm.faces]
titan_colors = None
if KIND == "titan":
    leg_ids = {v.index for name, part in singles.items() if name.startswith("leg_") for v in part[0]}
    spike_ids = {v.index for comp in decor for v in comp}
    horn_from = HEAD_SEAM_X + 0.55 * (max(xs) - HEAD_SEAM_X)

    def hexrgb(h: str) -> Vector:
        return Vector(tuple(int(h[i:i + 2], 16) / 255 for i in (1, 3, 5)))

    SHELL, SHELL_LIGHT, FRONT = hexrgb("#2b3a5e"), hexrgb("#44598c"), hexrgb("#232d49")
    BELLY, LEG, BONE = hexrgb("#151a29"), hexrgb("#1a1f31"), hexrgb("#e6d8b4")
    titan_colors = []
    for f in bm.faces:
        c = f.calc_center_median()
        ids = [v.index for v in f.verts]
        if all(i in spike_ids for i in ids):
            root = min(body_dist[i] for i in ids)
            col = BONE.lerp(hexrgb("#fff6dc"), smoothstep(0.02, 0.1, root))
        elif all(i in leg_ids for i in ids):
            col = LEG.lerp(hexrgb("#4a5578"), smoothstep(0.25, 0.0, c.z))  # paler feet
        elif f.normal.z < -0.35:
            col = BELLY
        elif c.x > HEAD_SEAM_X:
            col = FRONT.lerp(BONE, smoothstep(horn_from, max(xs), c.x))  # the horn ends in bone
        else:
            col = SHELL.lerp(SHELL_LIGHT, smoothstep(0.5, 1.0, f.normal.z))
        # Each facet a touch lighter or darker, so the low-poly shape reads without a texture.
        jitter = 0.94 + 0.12 * ((math.sin(c.x * 91.7 + c.y * 37.3 + c.z * 53.1) * 43758.5453) % 1.0)
        titan_colors.append(tuple(min(1.0, ch * jitter) for ch in col))

landmarks = {name: tuple(round(x, 3) for x in head) for name, (head, _, _) in bones.items()}
bm.to_mesh(mesh)
bm.free()
mesh.update()

if titan_colors is not None:
    layer = mesh.color_attributes.new(name="Col", type="BYTE_COLOR", domain="CORNER")
    for poly in mesh.polygons:
        for loop in poly.loop_indices:
            layer.data[loop].color_srgb = (*titan_colors[poly.index], 1.0)
    mat = bpy.data.materials.new("titan")
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes["Principled BSDF"]
    attr = mat.node_tree.nodes.new("ShaderNodeVertexColor")
    attr.layer_name = "Col"
    mat.node_tree.links.new(attr.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 0.8
    bsdf.inputs["Metallic"].default_value = 0.0
    mesh.materials.clear()
    mesh.materials.append(mat)
else:
    mat = mesh.materials[0]
    mat.name = KIND
    tree = mat.node_tree
    bsdf = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")
    for socket in ("Normal", "Roughness", "Metallic"):
        for link in list(bsdf.inputs[socket].links):
            tree.links.remove(link)
    bsdf.inputs["Roughness"].default_value = 0.85
    bsdf.inputs["Metallic"].default_value = 0.0
    for node in list(tree.nodes):
        if node.type in ("NORMAL_MAP",) or (node.type == "TEX_IMAGE" and node.image and node.image.name != "texture_0.png"):
            tree.nodes.remove(node)
    for image in list(bpy.data.images):
        if image.name == "texture_0.png":
            image.scale(TEXTURE_PX, TEXTURE_PX)
            image.pack()
        elif image.name.startswith("texture_0"):
            bpy.data.images.remove(image)
    if any(face_wing):
        # The wings are their own surface, so the screen can make them see-through.
        wing = mat.copy()
        wing.name = "wing"
        mesh.materials.append(wing)
        for poly in mesh.polygons:
            if face_wing[poly.index]:
                poly.material_index = 1

# --- skeleton ----------------------------------------------------------------------

arm = bpy.data.armatures.new("rig")
rig = bpy.data.objects.new("rig", arm)
bpy.context.scene.collection.objects.link(rig)
bpy.context.view_layer.objects.active = rig
bpy.ops.object.mode_set(mode="EDIT")
made = {}


def make(name: str):
    if name in made:
        return made[name]
    head, tail, parent = bones[name]
    eb = arm.edit_bones.new(name)
    eb.head, eb.tail = head, tail
    if (eb.tail - eb.head).length < 0.01:
        eb.tail = eb.head + Vector((0, 0, 0.02))
    if parent:
        eb.parent = make(parent)
        eb.use_connect = False
    made[name] = eb
    return eb


for bone_name in bones:
    make(bone_name)
bpy.ops.object.mode_set(mode="OBJECT")

groups = {name: obj.vertex_groups.new(name=name) for name in bones if not name.endswith(("_c", "_tip"))}
for index, w in weights.items():
    for name, value in w.items():
        if value > 0.001:
            groups[name].add([index], value, "REPLACE")
missing = [v.index for v in mesh.vertices if not v.groups]
if missing:
    raise RuntimeError(f"{len(missing)} vertices have no bone")
obj.name = KIND
obj.parent = rig
obj.modifiers.new("rig", "ARMATURE").object = rig

print("BUG", KIND, "verts", len(mesh.vertices), "faces", len(mesh.polygons), "bones", len(bones))
for name in sorted(landmarks):
    print("  bone", name, landmarks[name], "parent", bones[name][2])

# --- export ------------------------------------------------------------------------

bpy.ops.object.select_all(action="DESELECT")
obj.select_set(True)
rig.select_set(True)
bpy.ops.export_scene.gltf(
    filepath=OUT, export_format="GLB", use_selection=True, export_animations=False, export_skins=True,
    export_yup=True, export_tangents=False, export_apply=False,
)

# --- preview: the rest pose and a bent pose, to check the weights -------------------------

if PREVIEW:
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_WORKBENCH"
    shading = scene.display.shading
    shading.light = "STUDIO"
    shading.color_type = "VERTEX" if KIND == "titan" else "TEXTURE"
    shading.show_cavity = True
    scene.render.resolution_x = scene.render.resolution_y = 800
    world = scene.world or bpy.data.worlds.new("w")
    scene.world = world
    world.color = (0.3, 0.42, 0.25)
    cam_data = bpy.data.cameras.new("cam")
    cam_data.type = "ORTHO"
    cam_data.ortho_scale = 2.9
    cam = bpy.data.objects.new("cam", cam_data)
    scene.collection.objects.link(cam)
    scene.camera = cam

    def shoot(tag: str) -> None:
        for view, direction in (("game", Vector((-0.25, -0.35, 1.0))), ("side", Vector((0.2, -1.0, 0.25))),
                                ("front", Vector((1.0, -0.3, 0.3)))):
            direction.normalize()
            cam.location = Vector((0, 0, 0.5)) + direction * 6
            cam.rotation_euler = (-direction).to_track_quat("-Z", "Z" if view != "game" else "X").to_euler()
            scene.render.filepath = f"{PREVIEW}_{tag}_{view}.png"
            bpy.ops.render.render(write_still=True)

    shoot("rest")
    for pb in rig.pose.bones:
        pb.rotation_mode = "XYZ"
        n = pb.name
        if n.endswith("_a"):
            pb.rotation_euler = (math.radians(25), 0, math.radians(20 if "L" in n else -20))
        elif n.endswith("_b"):
            pb.rotation_euler = (math.radians(-35), 0, 0)
        elif n.startswith(("wing", "jaw", "ant", "arm", "snout")):
            pb.rotation_euler = (math.radians(30), 0, math.radians(25))
        elif n in ("head", "abdomen"):
            pb.rotation_euler = (math.radians(25), 0, 0)
    shoot("bent")
