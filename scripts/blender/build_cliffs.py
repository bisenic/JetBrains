"""Build terraced, grass-topped cliff pieces in Blender: edge mountains and maze blocks.

Run (from the repo root, Git Bash, through the shared wrapper; Blender 5.x):
    bash wip/run_blender.sh --python scripts/blender/build_cliffs.py -- build [<name> ...] [key=value ...]
    bash wip/run_blender.sh --python scripts/blender/build_cliffs.py -- lineup maze|mountain
    bash wip/run_blender.sh --python scripts/blender/build_cliffs.py -- mock

    build       builds the named pieces (default: all of PIECES), exports .glb + .blend, renders previews
    lineup      renders all built pieces of one set side by side at the game camera angle
    mock        renders a 30 x 25 m mock arena: mountains on the top, left and right edges, sea at the bottom,
                maze pieces inside and 1.7 m capsules (players), from the game camera (75 deg pitch = 15 deg off vertical, 38 deg fov)
    key=value   prev=-          skip the per-piece previews
                samples=<int>   Cycles samples (default 24)
                seed=<int>      override the piece's seed (another reproducible variation of the same map)

Outputs:
    assets/models/terrain/maze/<name>.glb|.blend, previews/<name>_game.png, previews/<name>_three_quarter.png
    assets/models/terrain/mountain/<name>.glb|.blend, previews/...
    previews/maze_lineup.png, previews/mountain_lineup.png, mountain/previews/arena_mock*.png

How a piece is described: an ASCII height map. Each character is one map cell (`cell` metres; 0.5 m for the
maze, 1 m for the mountains); '.' is empty, '1'..'4' are terrace levels. Row 0 is the back (+y, away from
the camera), the last row the front (-y, the side the game camera sees). The map is blurred and thresholded
(plus a little low-frequency noise), so corners come out rounded and edges wander: the piece sits on its grid
footprint but does not look boxy. Every level becomes a cliff of chamfered rock blocks in staggered
horizontal strata (lower strata step out a little), capped by a thick grass slab with a soft rounded rim,
like the approved hills (same grey ramp + greens, same shading rules). Where a higher level reaches the edge
of a lower one, the cliff runs straight up and the lower grass rim is tucked away.

Conventions: 1 unit = 1 m, Z up, origin at the bottom centre of the map's footprint, base sunk 2.5 cm below
z = 0. One mesh, one material, one tiny embedded palette PNG (hill_palette colours). Footprint = the map's
cell rectangle (e.g. maze_2x4 = 4 m in x by 2 m in y); the rock stays inside it to within a few cm.
"""
import math
import os
import random
import sys

import bmesh
import bpy
import numpy as np
from mathutils import Euler, Matrix, Vector
from mathutils.geometry import tessellate_polygon

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
MODE = argv[0] if argv and "=" not in argv[0] else "build"
ARGS = [a for a in argv[1:] if "=" not in a] if argv and "=" not in argv[0] else []
KV = dict(a.split("=", 1) for a in argv if "=" in a)
REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
TERRAIN = os.path.join(REPO, "assets", "models", "terrain")
SINK = 0.025
SAMPLES = int(KV.get("samples", 24))
NO_PREV = KV.get("prev") == "-"


def deg(a):
    return math.radians(a)


# ---------------------------------------------------------------------------------------------
# Set parameters. Lengths in metres.
# ---------------------------------------------------------------------------------------------
SETS = {
    "maze": dict(cell=0.5, sigma=0.3, grid=0.04, ins=0.16, dins=0.07, wob=0.09, wavelen=(1.0, 2.6),
                 band=0.62, blen=(0.45, 0.95), depth=(0.42, 0.66), cmax=0.06, lean=0.045, slab=0.26,
                 rim=0.085, ds_cap=0.14, scree=2.4, pebble=(0.14, 0.3), boulder=(0.3, 0.55)),
    "mountain": dict(cell=1.0, sigma=0.36, grid=0.07, ins=0.2, dins=0.05, wob=0.16, wavelen=(2.5, 6.0),
                     band=1.05, blen=(0.95, 1.9), depth=(0.8, 1.25), cmax=0.10, lean=0.08, slab=0.34,
                     rim=0.12, ds_cap=0.26, scree=1.7, pebble=(0.35, 0.85), boulder=(0.6, 1.1)),
}


def arc_map(w, h, cx, cy, r0, r1, r2=None, r3=None):
    """Map of a curved band: cells (0.5 m) whose centre is r0..r1 from (cx, cy) are level 1, r2..r3 level 2."""
    rows = []
    for rr in range(h):
        s = ""
        for cc in range(w):
            x, y = cc + 0.5, h - rr - 0.5
            d = math.hypot(x - cx, y - cy)
            if r2 is not None and r2 <= d <= r3:
                s += "2"
            elif r0 <= d <= r1:
                s += "1"
            else:
                s += "."
        rows.append(s)
    return rows


# levels = cap top height of each level (m). skip = outer sides that never face the camera (no blocks there).
# Upper levels are always broad (>= 1.5 m, or flush with an edge): no small knobs or spires on top.
PIECES = {
    # ---- maze: 2 x 3 cells (3 m x 2 m) -------------------------------------------------------------
    "maze_2x3_01": dict(set="maze", seed=3, levels=[2.0], map=[
        "111111",
        "111111",
        "111111",
        "11111."]),
    "maze_2x3_02": dict(set="maze", seed=8, levels=[3.2], map=[
        "111111",
        "111111",
        "111111",
        ".11111"]),
    "maze_2x4_01": dict(set="maze", seed=5, levels=[1.7, 3.0], map=[
        "11122222",
        "11122222",
        "11122222",
        "11112222"]),
    "maze_2x4_02": dict(set="maze", seed=12, levels=[1.4, 2.4], map=[
        "22221111",
        "22221111",
        "22222111",
        "22221111"]),
    # ---- 3 x 4 cells (4 m x 3 m) ---------------------------------------------------------------------
    "maze_3x4_01": dict(set="maze", seed=21, levels=[1.8, 3.2], map=[
        "11222222",
        "11222222",
        "12222222",
        "11222221",
        "11111111",
        "11111111"]),
    "maze_3x4_02": dict(set="maze", seed=17, levels=[2.2, 3.7], map=[
        "22222111",
        "22222111",
        "22222211",
        "22222111",
        "11111111",
        ".111111."]),
    "maze_L_01": dict(set="maze", seed=31, levels=[2.6], map=[
        "111...",
        "111...",
        "111...",
        "111111",
        "111111",
        "111111"]),
    "maze_T_01": dict(set="maze", seed=33, levels=[1.6, 2.8], map=[
        "22222222",
        "22222222",
        "22222222",
        "...11...",
        "...11...",
        "...11..."]),
    "maze_S_01": dict(set="maze", seed=35, levels=[3.0], map=[
        "11111...",
        "11111...",
        "11111111",
        "11111111",
        "...11111",
        "...11111"]),
    "maze_U_01": dict(set="maze", seed=37, levels=[2.4], map=[
        "11111111",
        "11111111",
        "111..111",
        "111..111",
        "111..111",
        "111..111"]),
    "maze_plus_01": dict(set="maze", seed=39, levels=[2.2], map=[
        "..11..",
        "..11..",
        "111111",
        "111111",
        "..11..",
        "..11.."]),
    "maze_arc_01": dict(set="maze", seed=41, levels=[2.1], map=arc_map(8, 8, 0.0, 0.0, 4.2, 7.4)),
    "maze_1x1_01": dict(set="maze", seed=43, levels=[2.2], map=[
        "11",
        "11"]),
    "maze_1x2_01": dict(set="maze", seed=45, levels=[1.8], map=[
        "1111",
        "1111"]),
    # ---- edge mountains (1 m cells). Front (last row) faces the arena. -------------------------------
    "mountain_wall_01": dict(set="mountain", seed=51, levels=[2.4, 4.8, 7.2], skip="N", map=[
        "33333333",
        "33333322",
        "22233222",
        "11222221",
        "11111111"]),
    "mountain_wall_02": dict(set="mountain", seed=53, levels=[2.0, 4.2, 6.4], skip="N", map=[
        "33333333",
        "22333333",
        "22223332",
        "11122222",
        "11111111"]),
    "mountain_wall_03": dict(set="mountain", seed=55, levels=[2.6, 5.0, 7.6], skip="N", map=[
        "33333333",
        "33333333",
        "33222233",
        "22211222",
        "11111111"]),
    "mountain_corner_01": dict(set="mountain", seed=57, levels=[2.4, 5.0, 7.8], skip="NW", map=[
        "33333333",
        "33333333",
        "33333222",
        "33322211",
        "33221111",
        "33221...",
        "33221...",
        "33221..."]),
    "mountain_end_left_01": dict(set="mountain", seed=59, levels=[1.6, 3.8], skip="N", map=[
        "..1222",
        ".11222",
        "111222",
        "111122",
        ".11111"]),
    "mountain_end_right_01": dict(set="mountain", seed=61, levels=[1.6, 3.8], skip="N", map=[
        "2221..",
        "22211.",
        "222111",
        "221111",
        "11111."]),
}


def set_dir(piece_set):
    return os.path.join(TERRAIN, piece_set)


# ---------------------------------------------------------------------------------------------
# Palette: the approved grey ramp + the hills' grass greens (identical values to hill_palette.png)
# ---------------------------------------------------------------------------------------------
def hexc(h: str):
    return [int(h[i:i + 2], 16) / 255.0 for i in (1, 3, 5)]


RAMP = [hexc(h) for h in ("#5f6268", "#6c6f75", "#7a7d83", "#878a90", "#94979d",
                          "#a0a3a9", "#adb0b5", "#babdc2", "#c8cace")]
GREENS = {"top": hexc("#5cc840"), "rim": hexc("#4fb83a"), "under": hexc("#3f9e34"), "deep": hexc("#2f822e")}
SWATCHES = RAMP + list(GREENS.values())
GREEN_INDEX = {k: len(RAMP) + i for i, k in enumerate(GREENS)}
SW = 4
PW, PH = SW * len(SWATCHES), SW


def make_palette(out_dir, name):
    img = bpy.data.images.new(name, PW, PH, alpha=False)
    px = []
    for _y in range(PH):
        for x in range(PW):
            c = SWATCHES[x // SW]
            px += [c[0], c[1], c[2], 1.0]
    img.pixels.foreach_set(px)
    img.filepath_raw = os.path.join(out_dir, f"{name}.png")
    img.file_format = "PNG"
    img.save()
    img.pack()
    return img


def swatch_uv(i):
    return ((i * SW + SW / 2) / PW, 0.5)


# ---------------------------------------------------------------------------------------------
# Height field: blurred level masks + noise; contours by marching squares
# ---------------------------------------------------------------------------------------------
def Phi(x):
    return 0.5 * (1.0 + math.erf(x / math.sqrt(2.0)))


def phi(x):
    return math.exp(-0.5 * x * x) / math.sqrt(2 * math.pi)


def blur(img, sp):
    rad = int(math.ceil(3 * sp))
    x = np.arange(-rad, rad + 1)
    k = np.exp(-0.5 * (x / sp) ** 2)
    k /= k.sum()
    out = np.apply_along_axis(lambda m: np.convolve(m, k, mode="same"), 1, img)
    return np.apply_along_axis(lambda m: np.convolve(m, k, mode="same"), 0, out)


class Field:
    def __init__(self, rows, S, rng):
        cs = S["cell"]
        self.rows = rows
        self.nr, self.nc = len(rows), len(rows[0])
        assert all(len(r_) == self.nc for r_ in rows), "map rows must have equal length"
        self.W, self.H = self.nc * cs, self.nr * cs
        self.cs = cs
        lv = np.array([[0 if ch == "." else int(ch) for ch in r_] for r_ in rows])
        self.K = int(lv.max())
        sig, h = S["sigma"], S["grid"]
        pad = 3 * sig + 0.6
        self.xs = np.arange(-self.W / 2 - pad, self.W / 2 + pad + h / 2, h)
        self.ys = np.arange(-self.H / 2 - pad, self.H / 2 + pad + h / 2, h)
        self.h = h
        X, Y = np.meshgrid(self.xs, self.ys)
        c = np.floor((X + self.W / 2) / cs).astype(int)
        r_ = np.floor((self.H / 2 - Y) / cs).astype(int)
        ok = (c >= 0) & (c < self.nc) & (r_ >= 0) & (r_ < self.nr)
        L = np.zeros(X.shape, dtype=int)
        L[ok] = lv[r_[ok], c[ok]]

        def noise(n, amp):
            out = np.zeros(X.shape)
            tot = 0.0
            for _ in range(n):
                lam = rng.uniform(*S["wavelen"])
                a = rng.uniform(0, math.tau)
                w = rng.uniform(0.6, 1.0)
                out += w * np.sin((math.cos(a) * X + math.sin(a) * Y) * math.tau / lam + rng.uniform(0, math.tau))
                tot += w
            return out / tot * 2.0 * amp      # typical |value| ~ amp

        common = noise(5, S["wob"])
        self.F, self.slope = [], []
        for k in range(1, self.K + 1):
            B = blur((L >= k).astype(float), sig / h)
            ins = S["ins"] + S["dins"] * (k - 1)
            sl = phi(ins / sig) / sig
            nk = common + noise(3, S["wob"] * 0.4)
            self.F.append(B - Phi(ins / sig) + sl * nk)
            self.slope.append(sl)

    def level_at(self, x, y):
        c = int(math.floor((x + self.W / 2) / self.cs))
        r_ = int(math.floor((self.H / 2 - y) / self.cs))
        c = max(0, min(self.nc - 1, c))
        r_ = max(0, min(self.nr - 1, r_))
        ch = self.rows[r_][c]
        return 0 if ch == "." else int(ch)

    def d(self, k, x, y):
        """Approximate signed distance (m) to level k's edge, positive inside. k > K -> far outside."""
        if k > self.K:
            return -9.0
        if k < 1:
            return 9.0
        F = self.F[k - 1]
        fx = (x - self.xs[0]) / self.h
        fy = (y - self.ys[0]) / self.h
        i = int(math.floor(fx))
        j = int(math.floor(fy))
        if i < 0 or j < 0 or i >= len(self.xs) - 1 or j >= len(self.ys) - 1:
            return -9.0
        tx, ty = fx - i, fy - j
        v = (F[j, i] * (1 - tx) * (1 - ty) + F[j, i + 1] * tx * (1 - ty) +
             F[j + 1, i] * (1 - tx) * ty + F[j + 1, i + 1] * tx * ty)
        return v / self.slope[k - 1]

    def loops(self, k):
        F = self.F[k - 1]
        xs, ys = self.xs, self.ys
        ins = F > 0
        idx = (ins[:-1, :-1] * 1 + ins[:-1, 1:] * 2 + ins[1:, 1:] * 4 + ins[1:, :-1] * 8)
        js, is_ = np.nonzero((idx > 0) & (idx < 15))
        adj = {}

        def link(a, b):
            adj.setdefault(a, []).append(b)
            adj.setdefault(b, []).append(a)

        pairs = [(0, 1), (1, 2), (3, 2), (0, 3)]
        for j, i in zip(js.tolist(), is_.tolist()):
            v = int(idx[j, i])
            e = [("h", i, j), ("v", i + 1, j), ("h", i, j + 1), ("v", i, j)]
            cn = [bool(v & 1), bool(v & 2), bool(v & 4), bool(v & 8)]
            crossed = [q for q, (a, b) in enumerate(pairs) if cn[a] != cn[b]]
            if len(crossed) == 2:
                link(e[crossed[0]], e[crossed[1]])
            else:
                centre = (F[j, i] + F[j, i + 1] + F[j + 1, i + 1] + F[j + 1, i]) > 0
                if (v == 5) == centre:
                    link(e[0], e[1])
                    link(e[2], e[3])
                else:
                    link(e[0], e[3])
                    link(e[1], e[2])

        def ept(key):
            kind, i, j = key
            if kind == "h":
                a, b = F[j, i], F[j, i + 1]
                t = a / (a - b)
                return (xs[i] + t * (xs[i + 1] - xs[i]), ys[j])
            a, b = F[j, i], F[j + 1, i]
            t = a / (a - b)
            return (xs[i], ys[j] + t * (ys[j + 1] - ys[j]))

        out, seen = [], set()
        for start in adj:
            if start in seen:
                continue
            loop, prev, cur = [start], None, start
            seen.add(start)
            while True:
                nb = adj[cur]
                nxt = nb[0] if nb[0] != prev else (nb[1] if len(nb) > 1 else nb[0])
                if nxt == start or nxt in seen:
                    break
                loop.append(nxt)
                seen.add(nxt)
                prev, cur = cur, nxt
            if len(loop) < 8:
                continue
            P = np.array([ept(q) for q in loop])
            P = ccw(P)
            if area(P) < 0.08:
                continue
            # a CCW loop whose left side is outside is a hole: not supported (maps avoid them)
            nrm = normals(P)
            px, py = P[0] - nrm[0] * 0.06
            if self.d(k, px, py) < 0:
                print(f"[cliffs] warning: hole in level {k} skipped")
                continue
            out.append(P)
        return out


def area(P):
    x, y = P[:, 0], P[:, 1]
    return 0.5 * float(np.sum(x * np.roll(y, -1) - np.roll(x, -1) * y))


def ccw(P):
    return P if area(P) > 0 else P[::-1].copy()


def resample(P, ds):
    Q = np.vstack([P, P[:1]])
    seg = np.linalg.norm(np.diff(Q, axis=0), axis=1)
    cum = np.concatenate([[0.0], np.cumsum(seg)])
    L = cum[-1]
    n = max(8, int(round(L / ds)))
    t = np.linspace(0, L, n, endpoint=False)
    return np.stack([np.interp(t, cum, Q[:, 0]), np.interp(t, cum, Q[:, 1])], 1)


def smooth(P, it=2):
    for _ in range(it):
        P = 0.5 * P + 0.25 * (np.roll(P, 1, 0) + np.roll(P, -1, 0))
    return P


def normals(P):
    t = np.roll(P, -1, 0) - np.roll(P, 1, 0)
    t /= np.linalg.norm(t, axis=1, keepdims=True) + 1e-12
    return np.stack([t[:, 1], -t[:, 0]], 1)        # outward for a CCW loop


def perimeter(P):
    return float(np.sum(np.linalg.norm(np.roll(P, -1, 0) - P, axis=1)))


# ---------------------------------------------------------------------------------------------
# Geometry into one bmesh. Face int layer "kind": 0 = grass, 50 + 10 * shade offset = stone.
# ---------------------------------------------------------------------------------------------
class Builder:
    def __init__(self, rng, S):
        self.rng = rng
        self.S = S
        self.bm = bmesh.new()
        self.kind = self.bm.faces.layers.int.new("kind")

    def r(self, a, b):
        return self.rng.uniform(a, b)

    def chunk(self, size, loc, yaw=0.0, tilt=(0.0, 0.0), taper=0.95, chamfer=0.2, jitter=0.03, drop=0.0,
              skew=0.05, ground=False, shade=None, cmax=None):
        """Jittered, tapered, chamfered box (as build_rock.py). loc = bottom centre, yaw/tilt in degrees."""
        rng = self.rng
        cmax = self.S["cmax"] if cmax is None else cmax
        sx, sy, sz = size
        bm = bmesh.new()
        bmesh.ops.create_cube(bm, size=1.0)
        m = min(sx, sy, sz)
        jm = min(m, 0.6)
        tops = []
        lean = Vector((rng.uniform(-skew, skew) * min(sz, 0.8), rng.uniform(-skew, skew) * min(sz, 0.8), 0))
        slx, sly = rng.uniform(-0.1, 0.1), rng.uniform(-0.1, 0.1)
        for v in bm.verts:
            x, y, z = v.co
            top = z > 0
            k = taper if top else 1.0
            v.co = Vector((x * sx * k, y * sy * k, (z + 0.5) * sz))
            v.co.x += rng.uniform(-jitter, jitter) * jm * 2
            v.co.y += rng.uniform(-jitter, jitter) * jm * 2
            if top:
                v.co += lean
                v.co.z += (slx * x + sly * y) * jm
                tops.append(v)
        if drop > 0:
            v = rng.choice(tops)
            v.co.z -= drop * sz
            v.co.x *= 0.9
            v.co.y *= 0.9
        bmesh.ops.bevel(bm, geom=list(bm.verts) + list(bm.edges), offset=min(chamfer * m, cmax),
                        offset_type="OFFSET", segments=1, profile=0.5, affect="EDGES", clamp_overlap=True)
        bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.normal.z < -0.95], context="FACES")
        rot = Euler((deg(tilt[0]), deg(tilt[1]), deg(yaw)), "XYZ").to_matrix().to_4x4()
        bmesh.ops.transform(bm, matrix=Matrix.Translation(Vector(loc)) @ rot, verts=bm.verts)
        if shade is None:
            shade = rng.randint(-5, 5)
        self.append(bm, 50 + shade)

    def append(self, src, kind):
        src.verts.index_update()
        vmap = [self.bm.verts.new(v.co) for v in src.verts]
        for f in src.faces:
            try:
                nf = self.bm.faces.new([vmap[v.index] for v in f.verts])
            except ValueError:
                continue
            nf[self.kind] = kind
            nf.smooth = False
        src.free()

    def face(self, verts, kind, smooth):
        f = self.bm.faces.new(verts)
        f[self.kind] = kind
        f.smooth = smooth
        return f


def offset_loop(P, N, off):
    return P + N * off[:, None]


def build_piece(name, cfg):
    S = SETS[cfg["set"]]
    seed = int(KV.get("seed", cfg["seed"]))
    rng = random.Random(seed)
    fld = Field(cfg["map"], S, rng)
    K = fld.K
    tops = list(cfg["levels"])
    assert len(tops) >= K, f"{name}: {K} levels in the map, {len(tops)} heights"
    B = Builder(rng, S)
    T = S["slab"]
    capb = [0.0] + [tops[k] - T for k in range(K)]           # capb[k] = bottom of level k's slab (k >= 1)

    # horizontal strata bands, shared by all levels so the joints line up around the piece
    bands = []
    for k in range(1, K + 1):
        z0, z1 = capb[k - 1], capb[k]
        n = max(1, int(math.ceil((z1 - z0) / S["band"])))
        cuts = [z0] + [z0 + (z1 - z0) * (i / n) + rng.uniform(-0.08, 0.08) * (z1 - z0) / n for i in range(1, n)] + [z1]
        bands += [(cuts[i], cuts[i + 1]) for i in range(n)]

    skip = cfg.get("skip", "")

    def skipped(x, y, nx, ny):
        if "N" in skip and ny > 0.55 and y > fld.H / 2 - 0.9:
            return True
        if "W" in skip and nx < -0.55 and x < -fld.W / 2 + 0.9:
            return True
        if "E" in skip and nx > 0.55 and x > fld.W / 2 - 0.9:
            return True
        return False

    loops_by_level = {k: fld.loops(k) for k in range(1, K + 1)}
    for k in range(2, K + 1):
        for P0 in loops_by_level[k]:
            if area(P0) < (0.8 if cfg["set"] == "maze" else 3.0):
                print(f"[cliffs] WARNING {name}: level {k} has a small top ({area(P0):.2f} m2): widen it in the map")
    nblocks = 0
    for k in range(1, K + 1):
        for P0 in loops_by_level[k]:
            P = smooth(resample(P0, 0.04), 3)
            N = normals(P)
            L = perimeter(P)
            n = len(P)
            dd = L / n

            def at(s):
                i = int(round(s / dd)) % n
                return P[i], N[i]

            z_top = capb[k] + 0.06
            for (zb0, zb1) in bands:
                if zb0 >= z_top - 0.08:
                    continue
                s0 = rng.uniform(0, L)
                s = 0.0
                while s < L - 0.02:
                    lb = rng.uniform(*S["blen"])
                    rem = L - s
                    if rem < 1.5 * lb:
                        lb = rem / 2 if rem > 2 * S["blen"][0] else rem
                    while lb > 0.3:
                        _, na = at(s0 + s)
                        _, nb = at(s0 + s + lb)
                        if float(np.dot(na, nb)) > math.cos(deg(36)):
                            break
                        lb *= 0.7
                    a, na = at(s0 + s)
                    b, nb = at(s0 + s + lb)
                    pm, nm = at(s0 + s + lb / 2)
                    s += lb
                    nn = na + nb + nm
                    nn = nn / (np.linalg.norm(nn) + 1e-9)
                    chord = b - a
                    clen = float(np.linalg.norm(chord))
                    if clen < 0.12:
                        continue
                    if skipped(pm[0], pm[1], nn[0], nn[1]):
                        continue
                    # a higher level standing on this edge: its cliff covers this one
                    if k < K and fld.d(k + 1, pm[0], pm[1]) > -0.16:
                        continue
                    # floor: the highest lower level just outside this edge (0 = ground)
                    po = pm + nn * 0.3
                    f = 0
                    for j in range(k - 1, 0, -1):
                        if fld.d(j, po[0], po[1]) > 0:
                            f = j
                            break
                    floor_z = 0.0 if f == 0 else tops[f - 1] - 0.05
                    if zb1 <= floor_z + 0.08:
                        continue
                    lo = max(zb0, floor_z)
                    lo = -SINK - 0.03 if lo <= 0.001 else lo - 0.04
                    hi = min(zb1, z_top) + (0.03 if zb1 < z_top - 0.1 else 0.0) + rng.uniform(-0.03, 0.05)
                    above = sum(1 for (c0, _c1) in bands if c0 >= zb1 - 1e-6 and c0 < z_top - 0.08)
                    prot = rng.uniform(-0.03, 0.06)
                    if rng.random() < 0.12:
                        prot = rng.uniform(0.08, 0.14) * (1.4 if S["cell"] > 0.6 else 1.0)   # one sticks out
                    dout = -0.05 + above * S["lean"] + prot
                    depth = rng.uniform(*S["depth"])
                    c2 = pm + nn * (dout - depth / 2)
                    yaw = math.degrees(math.atan2(chord[1], chord[0]))
                    B.chunk((clen + 0.08, depth, hi - lo), (float(c2[0]), float(c2[1]), lo), yaw=yaw,
                            tilt=(-rng.uniform(1, 5), rng.uniform(-3, 3)), taper=rng.uniform(0.93, 0.98),
                            chamfer=0.2, drop=(rng.uniform(0.05, 0.16) if rng.random() < 0.3 else 0.0))
                    nblocks += 1

            # grass slab
            Q = smooth(resample(P0, S["ds_cap"]), 2)
            Nq = normals(Q)
            m = len(Q)
            expo = np.ones(m)
            if k < K:
                for i in range(m):
                    dk1 = fld.d(k + 1, Q[i, 0], Q[i, 1])
                    expo[i] = min(1.0, max(0.0, (-dk1 - 0.14) / 0.22))
            sc = S["rim"] / 0.085
            prof = [(-0.10 * sc, -T - 0.10), (0.03 * sc, -T), (0.085 * sc, -0.52 * T), (0.065 * sc, -0.16 * T),
                    (0.0, 0.0)]
            tuck = -0.28 * sc
            zt = tops[k - 1]
            rings = []
            for qi, (off, dz) in enumerate(prof):
                offs = expo * off + (1 - expo) * (tuck if qi < len(prof) - 1 else -0.1)
                R_ = offset_loop(Q, Nq, offs)
                rings.append([B.bm.verts.new((float(x), float(y), zt + dz)) for x, y in R_])
            for a_ in range(len(rings) - 1):
                ra, rb = rings[a_], rings[a_ + 1]
                for i in range(m):
                    j = (i + 1) % m
                    B.face([ra[i], ra[j], rb[j], rb[i]], 0, True)
            # flat top: concave-safe triangulation (an n-gon split as if convex overlaps itself)
            ring = rings[-1]
            for tri in tessellate_polygon([[v.co.copy() for v in ring]]):
                a_, b_, c_ = (ring[i] for i in tri)
                if ((b_.co - a_.co).cross(c_.co - a_.co)).z < 0:
                    b_, c_ = c_, b_
                try:
                    B.face([a_, b_, c_], 0, False)
                except ValueError:
                    pass

    # scree at the foot of level 1
    for P0 in loops_by_level[1]:
        P = smooth(resample(P0, 0.05), 3)
        N = normals(P)
        L = perimeter(P)
        cnt = max(1, int(L / S["scree"]))
        for _ in range(cnt):
            i = rng.randrange(len(P))
            p, nn = P[i], N[i]
            if skipped(p[0], p[1], nn[0], nn[1]):
                continue
            s = rng.uniform(*S["pebble"])
            q = p + nn * rng.uniform(-0.1, 0.0)        # stays inside the footprint
            B.chunk((s * rng.uniform(1.0, 1.3), s * rng.uniform(0.8, 1.0), s * rng.uniform(0.6, 0.85)),
                    (float(q[0]), float(q[1]), -SINK - 0.03), yaw=rng.uniform(0, 90),
                    tilt=(rng.uniform(-8, 8), rng.uniform(-8, 8)), taper=0.86, chamfer=0.24)
            if rng.random() < 0.5:
                s2 = s * rng.uniform(0.4, 0.6)
                q2 = q + nn * s * 0.3 + np.array([-nn[1], nn[0]]) * rng.uniform(-0.6, 0.6) * s
                B.chunk((s2 * 1.2, s2, s2 * 0.7), (float(q2[0]), float(q2[1]), -SINK - 0.03),
                        yaw=rng.uniform(0, 90), tilt=(rng.uniform(-10, 10), rng.uniform(-10, 10)), taper=0.86,
                        chamfer=0.24)

    # loose boulders lying on exposed grass
    placed = 0
    tries = 0
    want = int(cfg.get("boulders", 0))
    while placed < want and tries < 400:
        tries += 1
        x = rng.uniform(-fld.W / 2, fld.W / 2)
        y = rng.uniform(-fld.H / 2, fld.H / 2)
        k = fld.level_at(x, y)
        if k < 1 or fld.d(k, x, y) < 0.35 or (k < K and fld.d(k + 1, x, y) > -0.45):
            continue
        s = rng.uniform(*S["boulder"])
        B.chunk((s * 1.15, s * 0.95, s * 0.7), (x, y, tops[k - 1] - 0.06), yaw=rng.uniform(0, 90),
                tilt=(rng.uniform(-6, 6), rng.uniform(-6, 6)), taper=0.88, chamfer=0.22, drop=0.12)
        placed += 1

    # rocky spires on the summits (mountains)
    for (px, py, ps) in cfg.get("peaks", []):
        k = fld.level_at(px, py)
        z = tops[k - 1] - 0.1 if k else 0.0
        s = ps
        h1 = rng.uniform(1.1, 1.4) * s
        B.chunk((1.9 * s, 1.6 * s, h1), (px, py, z), yaw=rng.uniform(0, 90), tilt=(rng.uniform(-4, 4), rng.uniform(-4, 4)),
                taper=0.86, chamfer=0.2, drop=0.1, cmax=0.12)
        h2 = rng.uniform(0.9, 1.1) * s
        B.chunk((1.25 * s, 1.1 * s, h2), (px + rng.uniform(-0.2, 0.2) * s, py + rng.uniform(0, 0.25) * s, z + h1 * 0.9),
                yaw=rng.uniform(0, 90), tilt=(rng.uniform(-8, 8), rng.uniform(-8, 8)), taper=0.84, chamfer=0.2,
                drop=0.15, cmax=0.10)
        if rng.random() < 0.7:
            h3 = rng.uniform(0.5, 0.7) * s
            B.chunk((0.7 * s, 0.6 * s, h3), (px + rng.uniform(-0.2, 0.2) * s, py, z + h1 * 0.9 + h2 * 0.88),
                    yaw=rng.uniform(0, 90), tilt=(rng.uniform(-10, 10), rng.uniform(-10, 10)), taper=0.84,
                    chamfer=0.22, cmax=0.08)
        # a fallen block at the foot of the spire
        B.chunk((0.9 * s, 0.7 * s, 0.55 * s), (px + 1.2 * s, py - 0.6 * s, z), yaw=rng.uniform(0, 90),
                tilt=(rng.uniform(-8, 8), rng.uniform(-8, 8)), taper=0.86, chamfer=0.24)

    return B, fld, tops, nblocks, seed


def finish_mesh(name, B, tops, out_dir, palette):
    bm = B.bm
    KIND = B.kind
    bmesh.ops.bisect_plane(bm, geom=list(bm.verts) + list(bm.edges) + list(bm.faces),
                           plane_co=Vector((0, 0, -SINK)), plane_no=Vector((0, 0, 1)), clear_inner=True)
    bm.normal_update()
    stone_z = [v.co.z for f in bm.faces if f[KIND] != 0 for v in f.verts]
    ztop = max(stone_z) + SINK if stone_z else 1.0
    uv = bm.loops.layers.uv.new("UVMap")
    for f in bm.faces:
        n = f.normal
        if f[KIND] == 0:
            key = "top" if n.z > 0.6 else "rim" if n.z > -0.25 else "under" if n.z > -0.8 else "deep"
            i = GREEN_INDEX[key]
        else:
            h = (f.calc_center_median().z + SINK) / ztop
            s = 3.8 + 4.2 * n.z + 1.4 * (h - 0.5) + (f[KIND] - 50) / 10.0
            i = max(0, min(len(RAMP) - 1, int(round(s))))
        for lp in f.loops:
            lp[uv].uv = swatch_uv(i)
    for e in bm.edges:
        fs = e.link_faces
        if len(fs) == 2 and all(f[KIND] == 0 and f.smooth for f in fs):
            e.smooth = e.calc_face_angle(math.pi) < deg(80)
        else:
            e.smooth = False
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    if "kind" in mesh.attributes:
        mesh.attributes.remove(mesh.attributes["kind"])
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
    ob = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(ob)
    return ob


# ---------------------------------------------------------------------------------------------
# Preview scene (Cycles CPU, as build_rock_big_*.py)
# ---------------------------------------------------------------------------------------------
def setup_scene(res=(800, 600), dark=True, ground_size=60.0):
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = SAMPLES
    scene.cycles.use_denoising = False
    scene.cycles.max_bounces = 3
    scene.render.resolution_x, scene.render.resolution_y = res
    scene.view_settings.view_transform = "Standard"
    world = bpy.data.worlds.new("W")
    world.use_nodes = True
    wn = world.node_tree
    bg = wn.nodes["Background"]
    bg.inputs[0].default_value = (0.22, 0.23, 0.24, 1) if dark else (0.45, 0.5, 0.55, 1)
    bg.inputs[1].default_value = 1.0
    bg_cam = wn.nodes.new("ShaderNodeBackground")
    v = (0x11 / 255) ** 2.2
    bg_cam.inputs[0].default_value = (v, v, v, 1) if dark else (0.35, 0.55, 0.8, 1)
    lp = wn.nodes.new("ShaderNodeLightPath")
    mix = wn.nodes.new("ShaderNodeMixShader")
    out = wn.nodes["World Output"]
    wn.links.new(lp.outputs["Is Camera Ray"], mix.inputs[0])
    wn.links.new(bg.outputs[0], mix.inputs[1])
    wn.links.new(bg_cam.outputs[0], mix.inputs[2])
    wn.links.new(mix.outputs[0], out.inputs[0])
    scene.world = world
    key = bpy.data.objects.new("Key", bpy.data.lights.new("Key", "SUN"))
    key.data.energy = 2.8 if dark else 3.2
    key.data.angle = math.radians(12)
    key.rotation_euler = Euler((math.radians(32), math.radians(-8), math.radians(-40)))
    scene.collection.objects.link(key)
    fill = bpy.data.objects.new("Fill", bpy.data.lights.new("Fill", "SUN"))
    fill.data.energy = 0.8
    fill.data.use_shadow = False
    fill.rotation_euler = Euler((math.radians(60), 0, math.radians(140)))
    scene.collection.objects.link(fill)
    if dark:
        plane(ground_size, ground_size, (0, 0, 0), (0.003, 0.003, 0.003))
    cam = bpy.data.objects.new("Cam", bpy.data.cameras.new("Cam"))
    scene.collection.objects.link(cam)
    scene.camera = cam
    return scene, cam


def plane(sx, sy, loc, color, name="Plane"):
    me = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=0.5)
    bmesh.ops.scale(bm, vec=Vector((sx, sy, 1)), verts=bm.verts)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    ob.location = loc
    mat = bpy.data.materials.new(name + "Mat")
    mat.use_nodes = True
    b = mat.node_tree.nodes.get("Principled BSDF")
    b.inputs["Base Color"].default_value = (*color, 1)
    b.inputs["Roughness"].default_value = 1.0
    for key_ in ("Specular IOR Level", "Specular"):
        if key_ in b.inputs:
            b.inputs[key_].default_value = 0.0
            break
    me.materials.append(mat)
    bpy.context.scene.collection.objects.link(ob)
    return ob


def lin(hexs):
    return tuple(c ** 2.2 for c in hexc(hexs))


def game_cam(cam, target, dist, fov=38.0, pitch=75.0):
    cam.data.type = "PERSP"
    cam.data.sensor_fit = "VERTICAL"
    cam.data.angle_y = math.radians(fov)
    e = math.radians(pitch)
    cam.location = Vector(target) + Vector((0, -math.cos(e), math.sin(e))) * dist
    cam.rotation_euler = (Vector(target) - cam.location).to_track_quat("-Z", "Y").to_euler()


def look(cam, loc, target, lens=50):
    cam.data.type = "PERSP"
    cam.data.sensor_fit = "AUTO"
    cam.data.lens = lens
    cam.location = loc
    cam.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()


def render(scene, path):
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
    print("[cliffs] wrote", path)


def capsule(location, color=(0.25, 0.25, 0.27)):
    bpy.ops.mesh.primitive_uv_sphere_add(radius=0.25, segments=16, ring_count=8)
    cap = bpy.context.active_object
    for vtx in cap.data.vertices:
        vtx.co.z += (1.7 - 0.5) if vtx.co.z > 0 else 0.0
        vtx.co.z += 0.25
    cap.location = location
    cmat = bpy.data.materials.new("CapMat")
    cmat.use_nodes = True
    cmat.node_tree.nodes.get("Principled BSDF").inputs["Base Color"].default_value = (*color, 1)
    cap.data.materials.append(cmat)
    cap.data.shade_smooth()
    return cap


def import_glb(path, loc=(0, 0, 0), yaw=0.0):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    objs = [o for o in bpy.data.objects if o not in before]
    for o in objs:
        if o.parent is None:
            o.location = loc
            o.rotation_mode = "XYZ"
            o.rotation_euler = (0, 0, math.radians(yaw))
    return objs


# ---------------------------------------------------------------------------------------------
# Modes
# ---------------------------------------------------------------------------------------------
def do_build(names):
    for name in names:
        cfg = PIECES[name]
        out_dir = set_dir(cfg["set"])
        prev_dir = os.path.join(out_dir, "previews")
        os.makedirs(prev_dir, exist_ok=True)
        bpy.ops.wm.read_factory_settings(use_empty=True)
        bpy.context.preferences.filepaths.save_version = 0
        palette = make_palette(out_dir, f"{cfg['set']}_palette")
        B, fld, tops, nblocks, seed = build_piece(name, cfg)
        ob = finish_mesh(name, B, tops, out_dir, palette)
        me = ob.data
        tris = sum(len(p.vertices) - 2 for p in me.polygons)
        blend = os.path.join(out_dir, f"{name}.blend")
        glb = os.path.join(out_dir, f"{name}.glb")
        bpy.ops.wm.save_as_mainfile(filepath=blend)
        if os.path.exists(blend + "1"):
            os.remove(blend + "1")
        for o in bpy.context.scene.objects:
            o.select_set(o == ob)
        bpy.context.view_layer.objects.active = ob
        bpy.ops.export_scene.gltf(filepath=glb, export_format="GLB", use_selection=True)
        bpy.data.objects.remove(ob)
        objs = import_glb(glb)
        meshes = [o for o in objs if o.type == "MESH"]
        o = meshes[0]
        vs = [o.matrix_world @ v.co for v in o.data.vertices]
        mn = Vector([min(v[i] for v in vs) for i in range(3)])
        mx = Vector([max(v[i] for v in vs) for i in range(3)])
        sz = mx - mn
        print(f"[cliffs] {name} seed={seed} footprint={fld.W:.1f}x{fld.H:.1f} levels={tops[:fld.K]} "
              f"blocks={nblocks} tris={tris} meshes={len(meshes)} bbox=({mn.x:.2f},{mn.y:.2f},{mn.z:.3f})"
              f"..({mx.x:.2f},{mx.y:.2f},{mx.z:.2f}) size=({sz.x:.2f},{sz.y:.2f},{sz.z:.2f})")
        if NO_PREV:
            continue
        scene, cam = setup_scene()
        big = cfg["set"] == "mountain"
        ext = max(fld.W, fld.H)
        tz = mx.z * 0.35
        if not big:
            # players: one in front, one just behind (is it still visible from the game camera?), one at the side
            capsule((-fld.W / 2 + 0.3, -fld.H / 2 - 0.7, 0), (0.75, 0.2, 0.15))
            capsule((0.25, fld.H / 2 + 0.75, 0), (0.15, 0.35, 0.8))
            capsule((fld.W / 2 + 0.75, 0.2, 0), (0.85, 0.7, 0.1))
        else:
            capsule((fld.W / 2 + 0.8, -fld.H / 2 - 0.8, 0))
        game_cam(cam, (0, 0.3, tz), ext * 1.55 + 3.5)
        render(scene, os.path.join(prev_dir, f"{name}_game.png"))
        t = Vector((0, 0, tz))
        look(cam, t + Vector((1.6, -2.1, 1.35)).normalized() * (ext * 2.1 + 4.0), t, lens=45)
        render(scene, os.path.join(prev_dir, f"{name}_three_quarter.png"))


def piece_size(name):
    cfg = PIECES[name]
    S = SETS[cfg["set"]]
    return len(cfg["map"][0]) * S["cell"], len(cfg["map"]) * S["cell"]


def do_lineup(which):
    names = [n for n in PIECES if PIECES[n]["set"] == which]
    out_dir = set_dir(which)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene, cam = setup_scene(res=(1600, 900), ground_size=200)
    gap = 1.2 if which == "maze" else 1.5
    per_row = 5 if which == "maze" else 3
    rows = [names[i:i + per_row] for i in range(0, len(names), per_row)]
    y = 0.0
    xmax_all = 0.0
    placed = []
    for row in rows:
        widths = [piece_size(n)[0] for n in row]
        depth = max(piece_size(n)[1] for n in row)
        total = sum(widths) + gap * (len(row) - 1)
        x = -total / 2
        for n, w in zip(row, widths):
            placed.append((n, x + w / 2, y - depth / 2))
            x += w + gap
        xmax_all = max(xmax_all, total)
        y -= depth + gap * 1.6
    yc = y / 2
    for n, x, yy in placed:
        import_glb(os.path.join(out_dir, f"{n}.glb"), (x, yy - yc, 0))
    capsule((xmax_all / 2 + 1.0, 0, 0))
    span = max(xmax_all / (16 / 9), -y)
    game_cam(cam, (0, 0, 0.8), span * 1.55 + 4)
    render(scene, os.path.join(out_dir, "previews", f"{which}_lineup.png"))


# mock arena placements: (name, x, y, yaw degrees). Arena: x in +-15, y in +-12.5 (y+ = back).
def mock_layout():
    L = []
    # top edge: corners + walls (front faces -y, the arena)
    L.append(("mountain_corner_01", -16.0, 13.5, 0))
    L.append(("mountain_corner_01", 16.0, 13.5, -90))
    for x, n in ((-7.7, "mountain_wall_01"), (0.0, "mountain_wall_03"), (7.7, "mountain_wall_02")):
        L.append((n, x, 14.75, 0))
    # left edge (front faces +x) and right edge (front faces -x)
    for y, n in ((5.6, "mountain_wall_02"), (-1.9, "mountain_wall_01")):
        L.append((n, -17.75, y, 90))
    L.append(("mountain_end_left_01", -17.75, -8.7, 90))
    for y, n in ((5.6, "mountain_wall_03"), (-1.9, "mountain_wall_02")):
        L.append((n, 17.75, y, -90))
    L.append(("mountain_end_right_01", 17.75, -8.7, -90))
    # maze pieces
    L += [
        ("maze_3x4_01", 0.0, 0.5, 0),
        ("maze_L_01", -9.5, 6.5, 0),
        ("maze_L_01", 9.5, -5.5, 180),
        ("maze_U_01", 0.0, 8.5, 180),
        ("maze_2x4_01", -6.0, -5.5, 90),
        ("maze_2x4_02", 6.0, 5.5, 90),
        ("maze_T_01", -3.5, -9.0, 180),
        ("maze_S_01", 5.5, -1.0, 0),
        ("maze_arc_01", -6.5, 1.5, 0),
        ("maze_plus_01", 11.5, 2.0, 0),
        ("maze_2x3_01", -12.0, -1.5, 90),
        ("maze_2x3_02", 4.0, -8.5, 0),
        ("maze_1x1_01", -2.5, 5.0, 0),
        ("maze_1x2_01", 2.5, -4.5, 0),
        ("maze_3x4_02", 10.0, 9.0, 0),
    ]
    return L


def do_mock():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene, cam = setup_scene(res=(1600, 900), dark=False)
    plane(140, 120, (0, 30, -0.02), lin("#6aaa4c"), "Outside")
    plane(30, 25, (0, 0, 0.0), lin("#7ec45a"), "Arena")
    shore_dir = set_dir("shore")
    if os.path.exists(os.path.join(shore_dir, "shore_01.glb")):
        # bottom edge: shore strips (back edge on the arena edge, y = -12.5), open sea beyond, rocks in the sea
        for x, n in ((-30, "shore_01"), (-20, "shore_02"), (-10, "shore_01"), (0, "shore_03"), (10, "shore_01"),
                     (20, "shore_02"), (30, "shore_03")):
            import_glb(os.path.join(shore_dir, f"{n}.glb"), (x, -16.0, 0), 0)
        for x in (-30, -10, 10, 30):
            import_glb(os.path.join(shore_dir, "sea_01.glb"), (x, -29.5, 0), 0)
        import_glb(os.path.join(shore_dir, "sea_rock_01.glb"), (-8.0, -18.3, 0), 20)
        import_glb(os.path.join(shore_dir, "sea_rock_02.glb"), (12.5, -19.0, 0), -35)
    else:
        plane(140, 60, (0, -43.0, 0.01), lin("#4fb6e8"), "Sea")
        plane(140, 0.9, (0, -12.95, 0.012), lin("#e8d9a0"), "Beach")
    for (n, x, y, yaw) in mock_layout():
        d = set_dir("maze" if n.startswith("maze") else "mountain")
        import_glb(os.path.join(d, f"{n}.glb"), (x, y, 0), yaw)
    caps = [((-0.5, 2.6), "#e04040"), ((0.8, -1.5), "#3070e0"), ((-9.0, 8.3), "#f0c020"),
            ((-6.2, -2.8), "#40c060"), ((6.2, 8.0), "#c050e0"), ((5.6, 0.7), "#e08030"),
            ((-2.5, 6.1), "#30c0d0"), ((12.0, 3.9), "#e04090")]
    for (x, y), c in caps:
        capsule((x, y, 0), lin(c))
    out = os.path.join(set_dir("mountain"), "previews")
    # framed like the game: the whole arena, camera 75 deg down (near top-down), 38 deg vertical fov
    game_cam(cam, (0, -3.0, 0), 58.0)
    render(scene, os.path.join(out, "arena_mock.png"))
    cam.data.type = "ORTHO"
    cam.data.ortho_scale = 46
    cam.location = (0, 2.0, 60)
    cam.rotation_euler = (0, 0, 0)
    render(scene, os.path.join(out, "arena_mock_top.png"))
    look(cam, (-30, -32, 22), (0, 4, 0), lens=32)
    render(scene, os.path.join(out, "arena_mock_side.png"))


if __name__ == "__main__":        # build_shore.py imports this file for its helpers
    if MODE == "build":
        do_build(ARGS or list(PIECES))
    elif MODE == "lineup":
        do_lineup(ARGS[0] if ARGS else "maze")
    elif MODE == "mock":
        do_mock()
    else:
        raise SystemExit(f"unknown mode {MODE}")
    print("[cliffs] done")
