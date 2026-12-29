"""Edit and prepare the uploaded 3D DJ DHUN sculpt GLB for live Three.js rigging & stylized shading.

Preserves the exact sculpted anatomy, face, hair, clothing drape, and hands from the uploaded GLB
while fixing runtime gaps:
- Clips concealed lower legs below waist, removes tiny disconnected dust islands, smooths facet noise
- Adaptive watertight vertex-cluster decimation (~26k-30k triangles <= 32k budget)
- Segments into semantic PBR materials (`DJ_Skin_Head`, `DJ_Hair`, `DJ_Shirt`, `DJ_Skin_Arms`,
  `DJ_Accessories`) with mapped UV textures matching CHARACTER REFERENCE SHEET: DJ DHUN
- Attaches neck-worn DJ headphones + left chest cord
- Computes bind-aligned humanoid bone hierarchy + smooth skin weights (`Spine`, `Chest`, `Neck`,
  `Head`, `Shoulder_R/L`, `Forearm_R/L`, `Hand_R/L`) + 5 facial morph targets (`blink_L`, `blink_R`,
  `smile_wide`, `mouth_open`, `brow_lift`)
"""

from __future__ import annotations

import io
import json
import math
import struct
from pathlib import Path
from typing import Dict, List, Tuple

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

SRC_GLB = Path(
    r"C:\Users\ritul\.gemini\antigravity\brain\54150f37-588d-4187-8e67-1cb7efa91897\.user_uploaded\media_1798228646364_f5f11020.glb"
)
OUT_GLB = Path(__file__).resolve().parent.parent / "public" / "assets" / "dj_dhun_artist.glb"

SCALE = 1.78
Y_OFF = 0.87
Z_OFF = -0.16
X_CENTER = 0.0056


def jpeg_bytes(img: Image.Image, quality: int = 92) -> bytes:
    buf = io.BytesIO()
    img.convert("RGB").save(buf, format="JPEG", quality=quality, optimize=True)
    return buf.getvalue()


# ---------------------------------------------------------------------------
# 1. Calibrated DJ DHUN Face & Outfit Textures
# ---------------------------------------------------------------------------

def build_face_texture(size: int = 1024) -> bytes:
    """Paint warm brown skin, brows, expressive eyes, tilak, mustache & smile aligned to sculpt landmarks."""
    rng = np.random.default_rng(2026)
    arr = np.zeros((size, size, 3), dtype=np.uint8)
    arr[:, :] = (182, 114, 78)
    noise = rng.normal(0, 2.0, (size, size, 1))
    arr = np.clip(arr.astype(np.float32) + noise, 0, 255).astype(np.uint8)
    img = Image.fromarray(arr).convert("RGBA")

    # Cylindrical front UV mapping:
    # u = 0.5 + 0.5 * (0.76 * (theta/pi) + 0.24 * (theta/pi)^3)  [-pi..pi -> 0..1]
    # v = (0.495 - y_orig) / 0.265  [y_orig=0.495..0.230 -> v=0..1]
    def uv(x_orig: float, y_orig: float, z_orig: float = 0.075) -> Tuple[int, int]:
        theta = math.atan2(x_orig, max(1e-4, z_orig))
        xn = theta / math.pi
        u = 0.5 + 0.5 * (0.76 * xn + 0.24 * (xn ** 3))
        v = (0.495 - y_orig) / 0.265
        return int(u * size), int(v * size)

    # Subtle cheekbone warmth, nose bridge highlight, neck shadow
    shade = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    sd = ImageDraw.Draw(shade, "RGBA")
    for x, y, rx, ry, col in [
        (-0.028, 0.398, 22, 15, (206, 108, 76, 84)),   # Right cheek warmth
        (0.028,  0.398, 22, 15, (206, 108, 76, 84)),   # Left cheek warmth
        (0.0,    0.398, 9,  24, (226, 166, 126, 62)),  # Nose bridge highlight
        (0.0,    0.440, 32, 14, (220, 158, 118, 52)),  # Forehead light
        (0.0,    0.342, 140, 26, (124, 68, 44, 72)),   # Under-jaw & neck shadow
    ]:
        px, py = uv(x, y)
        sd.ellipse([px - rx, py - ry, px + rx, py + ry], fill=col)

    # Soft jawline & chin stubble + slight upper-lip mustache base
    jaw_poly = [
        uv(-0.045, 0.395, 0.045), uv(-0.030, 0.378, 0.065), uv(0.0, 0.374, 0.078),
        uv(0.030, 0.378, 0.065), uv(0.045, 0.395, 0.045),
        uv(0.045, 0.365, 0.045), uv(0.024, 0.349, 0.065), uv(0.0, 0.345, 0.073),
        uv(-0.024, 0.349, 0.065), uv(-0.045, 0.365, 0.045),
    ]
    sd.polygon(jaw_poly, fill=(36, 20, 15, 72))
    shade = shade.filter(ImageFilter.GaussianBlur(radius=10))
    img = Image.alpha_composite(img, shade)

    draw = ImageDraw.Draw(img, "RGBA")

    # Sideburns tapering cleanly in front of ears
    for side in (-1, 1):
        sb = [
            uv(side * 0.046, 0.445, 0.025),
            uv(side * 0.056, 0.445, 0.005),
            uv(side * 0.054, 0.395, 0.015),
            uv(side * 0.044, 0.400, 0.030),
        ]
        draw.polygon(sb, fill=(32, 20, 15, 165))

    # Expressive Eyebrows (warm natural dark brown arched brows)
    for side in (-1, 1):
        pts = [
            uv(side * 0.010, 0.424, 0.074),
            uv(side * 0.021, 0.429, 0.071),
            uv(side * 0.033, 0.424, 0.062),
            uv(side * 0.032, 0.420, 0.062),
            uv(side * 0.021, 0.424, 0.071),
            uv(side * 0.010, 0.420, 0.074),
        ]
        draw.polygon(pts, fill=(28, 17, 14, 228))

    # Expressive warm brown eyes (friendly energetic gaze)
    for side in (-1, 1):
        ex, ey = uv(side * 0.0205, 0.413, 0.070)
        rx, ry = 19, 10
        draw.ellipse([ex - rx - 3, ey - ry - 3, ex + rx + 3, ey + ry + 3], fill=(96, 50, 32, 82))
        draw.ellipse([ex - rx, ey - ry, ex + rx, ey + ry], fill=(228, 220, 212, 255))
        draw.ellipse([ex - 9, ey - 9, ex + 9, ey + 9], fill=(58, 30, 16, 255))
        draw.ellipse([ex - 4, ey - 4, ex + 4, ey + 4], fill=(12, 9, 10, 255))
        draw.ellipse([ex - 6, ey - 6, ex - 2, ey - 2], fill=(255, 252, 244, 250))
        draw.arc([ex - rx - 1, ey - ry - 1, ex + rx + 1, ey + ry + 1], start=192, end=348, fill=(24, 13, 10, 250), width=3)

    # Vertical Red Forehead Tilak brushstroke centered above brow bridge (y ~ 0.436)
    tx, ty = uv(0.0, 0.436, 0.076)
    draw.polygon([(tx, ty - 13), (tx + 4, ty + 8), (tx, ty + 11), (tx - 4, ty + 8)], fill=(214, 32, 22, 245))
    draw.ellipse([tx - 2, ty + 1, tx + 2, ty + 7], fill=(250, 92, 42, 235))

    # Subtle natural trimmed Mustache + upbeat joyful Smile
    must = [
        uv(-0.017, 0.377, 0.073), uv(-0.008, 0.382, 0.077), uv(0.0, 0.381, 0.078),
        uv(0.008, 0.382, 0.077), uv(0.017, 0.377, 0.073),
        uv(0.015, 0.374, 0.073), uv(0.0, 0.377, 0.078), uv(-0.015, 0.374, 0.073),
    ]
    draw.polygon(must, fill=(36, 21, 16, 175))

    mx, my = uv(0.0, 0.369, 0.077)
    # Curved smile lips + bright friendly teeth highlight
    draw.chord([mx - 23, my - 9, mx + 23, my + 12], start=5, end=175, fill=(138, 60, 50, 230))
    draw.chord([mx - 18, my - 6, mx + 18, my + 8], start=8, end=172, fill=(246, 240, 232, 245))
    draw.arc([mx - 24, my - 10, mx + 24, my + 13], start=8, end=172, fill=(112, 46, 38, 235), width=3)

    return jpeg_bytes(img, quality=92)


def build_shirt_texture(size: int = 1024) -> bytes:
    """Paint vibrant Teal / Orange / Crimson / Gold geometric Bollywood DJ shirt matching Reference Sheet."""
    rng = np.random.default_rng(777)
    img = Image.new("RGB", (size, size), (210, 82, 42))
    draw = ImageDraw.Draw(img, "RGBA")

    palette = [
        (13, 148, 136, 238),   # Peacock Teal
        (234, 88, 12, 232),    # Tangerine Orange
        (185, 28, 44, 226),    # Crimson
        (250, 204, 21, 234),   # Saffron Yellow
        (17, 94, 89, 232),     # Deep Teal
        (249, 115, 22, 220),   # Warm Amber
    ]

    # Crisp diamond/chevron Bollywood folk patchwork across shirt UVs
    cols = 10
    rows = 10
    cw = size / cols
    ch = size / rows
    for r in range(rows):
        for c in range(cols):
            cx = (c + 0.5 + (0.25 if r % 2 else -0.25)) * cw
            cy = (r + 0.5) * ch
            col = palette[(r * 3 + c * 5) % len(palette)]
            col2 = palette[(r * 5 + c * 2 + 2) % len(palette)]
            rx = cw * 0.55
            ry = ch * 0.55
            draw.polygon([(cx, cy - ry), (cx + rx, cy), (cx, cy + ry), (cx - rx, cy)], fill=col)
            draw.polygon(
                [(cx, cy - ry * 0.48), (cx + rx * 0.48, cy), (cx, cy + ry * 0.48), (cx - rx * 0.48, cy)],
                fill=col2,
            )
            if (r + c) % 2 == 0:
                draw.rectangle([cx - 5, cy - 5, cx + 5, cy + 5], fill=(254, 243, 199, 215))

    # Crisp center button placket & buttons aligned to front center U ~ 0.5
    px = size // 2
    draw.rectangle([px - 14, 0, px + 14, size], fill=(217, 119, 6, 235), outline=(120, 53, 15, 220), width=2)
    for by in range(int(size * 0.25), int(size * 0.92), int(size * 0.13)):
        draw.ellipse([px - 5, by - 5, px + 5, by + 5], fill=(254, 249, 195, 245))

    # Subtle linen weave grain
    arr = np.asarray(img, dtype=np.float32)
    weave = (np.sin(np.arange(size)[:, None] * 1.4) * np.cos(np.arange(size)[None, :] * 1.4)) * 4.5
    arr = np.clip(arr + weave[:, :, None] + rng.normal(0, 1.5, (size, size, 1)), 0, 255).astype(np.uint8)
    return jpeg_bytes(Image.fromarray(arr), quality=92)


def build_hair_texture(size: int = 512) -> bytes:
    """Rich dark espresso-black swept hair strand texture."""
    rng = np.random.default_rng(108)
    img = Image.new("RGB", (size, size), (22, 17, 18))
    draw = ImageDraw.Draw(img, "RGBA")
    for _ in range(900):
        x = int(rng.uniform(0, size))
        c = (46, 36, 38, 120) if rng.random() > 0.5 else (10, 8, 9, 165)
        draw.line([(x, 0), (x + int(rng.uniform(-12, 12)), size)], fill=c, width=2)
    return jpeg_bytes(img, quality=90)


def build_headphones_geometry() -> Tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """Build lightweight collar-resting DJ headphones & cord around Neck (y ~ 1.42..1.47, z ~ -0.19)."""
    verts: List[np.ndarray] = []
    uvs: List[np.ndarray] = []
    tris: List[np.ndarray] = []

    def add_tube(pts: np.ndarray, radius: float, segs: int = 10):
        base = sum(len(v) for v in verts)
        ring_v = []
        ring_uv = []
        n = len(pts)
        for i in range(n):
            t_dir = pts[min(n - 1, i + 1)] - pts[max(0, i - 1)]
            t_dir = t_dir / (np.linalg.norm(t_dir) + 1e-8)
            ref = np.array([0.0, 1.0, 0.0]) if abs(t_dir[1]) < 0.88 else np.array([1.0, 0.0, 0.0])
            b1 = np.cross(t_dir, ref)
            b1 /= np.linalg.norm(b1) + 1e-8
            b2 = np.cross(t_dir, b1)
            for s in range(segs):
                a = (s / segs) * 2.0 * math.pi
                ring_v.append(pts[i] + radius * (math.cos(a) * b1 + math.sin(a) * b2))
                ring_uv.append([s / segs, i / max(1, n - 1)])
        verts.append(np.array(ring_v, dtype=np.float32))
        uvs.append(np.array(ring_uv, dtype=np.float32))
        ring_t = []
        for i in range(n - 1):
            for s in range(segs):
                sn = (s + 1) % segs
                a0, a1 = base + i * segs + s, base + i * segs + sn
                b0, b1_i = base + (i + 1) * segs + s, base + (i + 1) * segs + sn
                ring_t.append([a0, b0, b1_i])
                ring_t.append([a0, b1_i, a1])
        tris.append(np.array(ring_t, dtype=np.uint32))

    # Padded headband collar sweeping behind neck & resting cleanly on top of collar
    ts = np.linspace(-0.74 * math.pi, 0.74 * math.pi, 22)
    band_pts = np.stack([
        0.106 * np.sin(ts),
        1.502 - 0.036 * np.cos(ts),
        (Z_OFF - 0.025) + 0.095 * np.cos(ts) * 0.72 - np.abs(np.sin(ts)) * 0.015,
    ], axis=1).astype(np.float32)
    add_tube(band_pts, radius=0.012, segs=10)

    # Matte left/right sculpted earcups resting cleanly above/outside collar on upper chest
    for side in (-1.0, 1.0):
        base = sum(len(v) for v in verts)
        cx, cy, cz = side * 0.102, 1.448, Z_OFF + 0.125
        u_segs, v_segs = 14, 10
        cup_v = []
        cup_uv = []
        for iv in range(v_segs + 1):
            phi = (iv / v_segs) * math.pi
            for iu in range(u_segs):
                th = (iu / u_segs) * 2.0 * math.pi
                px = math.sin(phi) * math.cos(th) * 0.019
                py = math.cos(phi) * 0.038
                pz = math.sin(phi) * math.sin(th) * 0.036
                rx = px * 0.88 + pz * (-side * 0.47)
                rz = px * (side * 0.47) + pz * 0.88
                cup_v.append([cx + rx, cy + py, cz + rz])
                cup_uv.append([iu / u_segs, iv / v_segs])
        verts.append(np.array(cup_v, dtype=np.float32))
        uvs.append(np.array(cup_uv, dtype=np.float32))
        cup_t = []
        for iv in range(v_segs):
            for iu in range(u_segs):
                iun = (iu + 1) % u_segs
                a0 = base + iv * u_segs + iu
                a1 = base + iv * u_segs + iun
                b0 = base + (iv + 1) * u_segs + iu
                b1 = base + (iv + 1) * u_segs + iun
                cup_t.append([a0, b0, b1])
                cup_t.append([a0, b1, a1])
        tris.append(np.array(cup_t, dtype=np.uint32))

    # Left headphone cable draping cleanly outside shirt front
    cord_pts = np.array([
        [0.102, 1.414, Z_OFF + 0.128],
        [0.098, 1.310, Z_OFF + 0.152],
        [0.092, 1.160, Z_OFF + 0.154],
        [0.088, 1.000, Z_OFF + 0.148],
    ], dtype=np.float32)
    add_tube(cord_pts, radius=0.0038, segs=6)

    pos_all = np.vstack(verts)
    uv_all = np.vstack(uvs)
    tri_all = np.vstack(tris)
    norms = compute_vertex_normals(pos_all, tri_all)
    return pos_all, norms, uv_all, tri_all


# ---------------------------------------------------------------------------
# 2. Geometry Processing Helpers
# ---------------------------------------------------------------------------

def compute_vertex_normals(pos: np.ndarray, tris: np.ndarray) -> np.ndarray:
    v0 = pos[tris[:, 0]]
    v1 = pos[tris[:, 1]]
    v2 = pos[tris[:, 2]]
    fn = np.cross(v1 - v0, v2 - v0)
    vn = np.zeros_like(pos, dtype=np.float32)
    np.add.at(vn, tris[:, 0], fn)
    np.add.at(vn, tris[:, 1], fn)
    np.add.at(vn, tris[:, 2], fn)
    lens = np.linalg.norm(vn, axis=1, keepdims=True)
    vn = np.where(lens > 1e-8, vn / np.maximum(lens, 1e-8), np.array([0.0, 0.0, 1.0], dtype=np.float32))
    return vn.astype(np.float32)


def keep_main_and_valid_islands(pos: np.ndarray, tris: np.ndarray, min_verts: int = 220) -> Tuple[np.ndarray, np.ndarray]:
    """Remove tiny disconnected stray polygon specks while preserving wristbands/cuffs."""
    n = len(pos)
    parent = np.arange(n, dtype=np.int32)

    def find(a: int) -> int:
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = int(parent[a])
        return int(a)

    for a, b, c in tris:
        ra, rb, rc = find(int(a)), find(int(b)), find(int(c))
        m = min(ra, rb, rc)
        parent[ra] = parent[rb] = parent[rc] = m

    roots = np.array([find(i) for i in range(n)], dtype=np.int32)
    vals, counts = np.unique(roots, return_counts=True)
    valid_roots = set(int(v) for v, cnt in zip(vals, counts) if cnt >= min_verts)
    tri_mask = np.array([int(roots[t[0]]) in valid_roots for t in tris], dtype=bool)
    kept_tris = tris[tri_mask]

    used = np.unique(kept_tris)
    remap = np.full(n, -1, dtype=np.int32)
    remap[used] = np.arange(len(used), dtype=np.int32)
    return pos[used], remap[kept_tris].astype(np.uint32)


def decimate_preserve_creases(
    pos: np.ndarray, tris: np.ndarray, target_tris: int = 30500, max_passes: int = 12
) -> Tuple[np.ndarray, np.ndarray]:
    """Vectorized independent-set shortest-edge collapse preserving creases & preventing fold pinches."""
    p = pos.astype(np.float64).copy()
    t = tris.astype(np.int32).copy()

    for _ in range(max_passes):
        if len(t) <= target_tris:
            break
        vn = compute_vertex_normals(p.astype(np.float32), t.astype(np.uint32))
        e01 = t[:, [0, 1]]
        e12 = t[:, [1, 2]]
        e20 = t[:, [2, 0]]
        edges = np.vstack([e01, e12, e20])
        a = np.minimum(edges[:, 0], edges[:, 1])
        b = np.maximum(edges[:, 0], edges[:, 1])
        keep_e = a != b
        edges = np.unique(np.stack([a[keep_e], b[keep_e]], axis=1), axis=0)

        u = edges[:, 0]
        v = edges[:, 1]
        lens = np.linalg.norm(p[v] - p[u], axis=1)
        ndot = np.sum(vn[u] * vn[v], axis=1)
        # Never collapse high-curvature ridges/wrinkles or sharp boundaries
        valid = ndot > 0.78
        if not valid.any():
            valid = ndot > 0.45
        edges = edges[valid]
        lens = lens[valid]

        # Protect face & hand detail slightly by weighting lengths 1.6x there
        mid_p = 0.5 * (p[edges[:, 0]] + p[edges[:, 1]])
        is_face = (mid_p[:, 1] > 0.34) & (mid_p[:, 2] > 0.02)
        is_hand = (mid_p[:, 1] < 0.04) & (np.abs(mid_p[:, 0]) > 0.13)
        score = lens * np.where(is_face | is_hand, 1.55, 1.0)

        order = np.argsort(score)
        edges_sorted = edges[order]

        need_remove = max(1, (len(t) - target_tris) // 2)
        used = np.zeros(len(p), dtype=bool)
        remap = np.arange(len(p), dtype=np.int32)
        collapsed = 0

        for eu, ev in edges_sorted:
            if used[eu] or used[ev]:
                continue
            used[eu] = True
            used[ev] = True
            # Place kept vertex eu cleanly at midpoint
            p[eu] = 0.5 * (p[eu] + p[ev])
            remap[ev] = eu
            collapsed += 1
            if collapsed >= need_remove:
                break

        if collapsed == 0:
            break
        t = remap[t]
        t = t[(t[:, 0] != t[:, 1]) & (t[:, 1] != t[:, 2]) & (t[:, 2] != t[:, 0])]

    # Compact unused vertices cleanly
    uniq_v = np.unique(t)
    comp = np.full(len(p), -1, dtype=np.int32)
    comp[uniq_v] = np.arange(len(uniq_v), dtype=np.int32)
    return p[uniq_v].astype(np.float32), comp[t].astype(np.uint32)


def gentle_laplacian_smooth(pos: np.ndarray, tris: np.ndarray, iters: int = 1, lam: float = 0.22) -> np.ndarray:
    """Lightly smooth micro-grid stair-stepping while protecting facial contours."""
    out = pos.copy()
    for _ in range(iters):
        acc = np.zeros_like(out)
        cnt = np.zeros(len(out), dtype=np.float32)
        for a, b in ((0, 1), (1, 2), (2, 0)):
            ia, ib = tris[:, a], tris[:, b]
            np.add.at(acc, ia, out[ib])
            np.add.at(acc, ib, out[ia])
            np.add.at(cnt, ia, 1.0)
            np.add.at(cnt, ib, 1.0)
        avg = acc / np.maximum(cnt[:, None], 1.0)
        # Keep face features tighter than shirt/arms
        is_face = (pos[:, 1] > 0.35) & (pos[:, 2] > 0.03)
        step = np.where(is_face[:, None], lam * 0.45, lam)
        out = out * (1.0 - step) + avg * step
    return out.astype(np.float32)


def mat4_look_down(pos_w: np.ndarray, target_w: np.ndarray) -> np.ndarray:
    """Build column-major 4x4 matrix centered at pos_w whose local -Y axis points along target_w - pos_w."""
    minus_y = target_w - pos_w
    minus_y /= np.linalg.norm(minus_y) + 1e-8
    by = -minus_y
    ref = np.array([0.0, 0.0, 1.0], dtype=np.float64)
    bx = np.cross(by, ref)
    if np.linalg.norm(bx) < 1e-5:
        bx = np.array([1.0, 0.0, 0.0], dtype=np.float64)
    else:
        bx /= np.linalg.norm(bx)
    bz = np.cross(bx, by)
    bz /= np.linalg.norm(bz) + 1e-8
    bx = np.cross(by, bz)
    m = np.eye(4, dtype=np.float64)
    m[:3, 0] = bx
    m[:3, 1] = by
    m[:3, 2] = bz
    m[:3, 3] = pos_w
    return m


def quat_from_mat3(r: np.ndarray) -> List[float]:
    """Return [x, y, z, w] quaternion from 3x3 rotation matrix."""
    tr = r[0, 0] + r[1, 1] + r[2, 2]
    if tr > 0:
        s = math.sqrt(tr + 1.0) * 2.0
        w = 0.25 * s
        x = (r[2, 1] - r[1, 2]) / s
        y = (r[0, 2] - r[2, 0]) / s
        z = (r[1, 0] - r[0, 1]) / s
    elif r[0, 0] > r[1, 1] and r[0, 0] > r[2, 2]:
        s = math.sqrt(1.0 + r[0, 0] - r[1, 1] - r[2, 2]) * 2.0
        w = (r[2, 1] - r[1, 2]) / s
        x = 0.25 * s
        y = (r[0, 1] + r[1, 0]) / s
        z = (r[0, 2] + r[2, 0]) / s
    elif r[1, 1] > r[2, 2]:
        s = math.sqrt(1.0 + r[1, 1] - r[0, 0] - r[2, 2]) * 2.0
        w = (r[0, 2] - r[2, 0]) / s
        x = (r[0, 1] + r[1, 0]) / s
        y = 0.25 * s
        z = (r[1, 2] + r[2, 1]) / s
    else:
        s = math.sqrt(1.0 + r[2, 2] - r[0, 0] - r[1, 1]) * 2.0
        w = (r[1, 0] - r[0, 1]) / s
        x = (r[0, 2] + r[2, 0]) / s
        y = (r[1, 2] + r[2, 1]) / s
        z = 0.25 * s
    n = math.sqrt(x * x + y * y + z * z + w * w)
    return [float(x / n), float(y / n), float(z / n), float(w / n)]


def main() -> None:
    raw = SRC_GLB.read_bytes()
    jlen = struct.unpack_from("<I", raw, 12)[0]
    gltf_in = json.loads(raw[20 : 20 + jlen])
    bin_start = 20 + jlen + 8
    bv0, bv1 = gltf_in["bufferViews"][0], gltf_in["bufferViews"][1]
    idx = np.frombuffer(raw, dtype=np.uint32, count=bv0["byteLength"] // 4, offset=bin_start + bv0["byteOffset"]).reshape(-1, 3)
    pos = np.frombuffer(raw, dtype=np.float32, count=bv1["byteLength"] // 4, offset=bin_start + bv1["byteOffset"]).reshape(-1, 3).copy()

    # Center head X cleanly around 0 before clipping & clustering
    pos[:, 0] -= X_CENTER

    # Clip concealed lower legs (keep y >= -0.075 hidden behind booth)
    keep_v = pos[:, 1] >= -0.075
    tri_keep = keep_v[idx].all(axis=1)
    idx_upper = idx[tri_keep]
    used = np.unique(idx_upper)
    remap = np.full(len(pos), -1, dtype=np.int32)
    remap[used] = np.arange(len(used), dtype=np.int32)
    pos_upper = pos[used]
    idx_upper = remap[idx_upper].astype(np.uint32)

    pos_clean, idx_clean = keep_main_and_valid_islands(pos_upper, idx_upper, min_verts=220)
    # Remove tiny AI dimple bump on right cheek smoothly before decimation
    cheek_mask = (
        (pos_clean[:, 0] > -0.042)
        & (pos_clean[:, 0] < -0.012)
        & (pos_clean[:, 1] > 0.372)
        & (pos_clean[:, 1] < 0.404)
        & (pos_clean[:, 2] > 0.045)
    )
    smoothed_all = gentle_laplacian_smooth(pos_clean, idx_clean, iters=16, lam=0.58)
    pos_clean[cheek_mask] = smoothed_all[cheek_mask]
    pos_clean = gentle_laplacian_smooth(pos_clean, idx_clean, iters=1, lam=0.22)
    pos_dec, idx_dec = decimate_preserve_creases(pos_clean, idx_clean, target_tris=30200, max_passes=14)
    normals = compute_vertex_normals(pos_dec, idx_dec)

    # Keep copy of centered pre-scale coords for exact anatomical segmentation & UVs
    orig = pos_dec.copy()
    world_pos = np.empty_like(pos_dec)
    world_pos[:, 0] = orig[:, 0] * SCALE
    world_pos[:, 1] = orig[:, 1] * SCALE + Y_OFF
    world_pos[:, 2] = orig[:, 2] * SCALE + Z_OFF

    # -----------------------------------------------------------------------
    # 3. Bone Hierarchy (Bind Pose aligned cleanly to sculpted arm A-pose!)
    # -----------------------------------------------------------------------
    # Measure exact right/left arm landmarks in world space
    def arm_center(side: float, y_min: float, y_max: float) -> np.ndarray:
        m = (orig[:, 1] >= y_min) & (orig[:, 1] <= y_max) & (orig[:, 0] * side > 0.125)
        pts = world_pos[m]
        return pts.mean(axis=0).astype(np.float64)

    p_elbow_R = arm_center(-1.0, 0.12, 0.16)
    p_hand_R = arm_center(-1.0, 0.015, 0.045)
    p_shoulder_R = np.array([-0.235, 1.310, p_elbow_R[2] + 0.005], dtype=np.float64)

    p_elbow_L = arm_center(1.0, 0.12, 0.16)
    p_hand_L = arm_center(1.0, 0.015, 0.045)
    p_shoulder_L = np.array([0.235, 1.310, p_elbow_L[2] + 0.005], dtype=np.float64)

    # World bone transforms (local -Y runs along arm segment so glbDjLoader IK matches zero-offset!)
    # Hand bones share exact Forearm axis direction so neutral wrist never introduces bind twist
    m_world = {
        "Spine": np.eye(4, dtype=np.float64),
        "Chest": np.eye(4, dtype=np.float64),
        "Neck": np.eye(4, dtype=np.float64),
        "Head": np.eye(4, dtype=np.float64),
        "Shoulder_R": mat4_look_down(p_shoulder_R, p_elbow_R),
        "Forearm_R": mat4_look_down(p_elbow_R, p_hand_R),
        "Hand_R": mat4_look_down(p_hand_R, p_hand_R + (p_hand_R - p_elbow_R)),
        "Shoulder_L": mat4_look_down(p_shoulder_L, p_elbow_L),
        "Forearm_L": mat4_look_down(p_elbow_L, p_hand_L),
        "Hand_L": mat4_look_down(p_hand_L, p_hand_L + (p_hand_L - p_elbow_L)),
    }
    m_world["Spine"][:3, 3] = [0.0, 0.88, Z_OFF]
    m_world["Chest"][:3, 3] = [0.0, 1.18, Z_OFF]
    m_world["Neck"][:3, 3] = [0.0, 1.41, Z_OFF]
    m_world["Head"][:3, 3] = [0.0, 1.50, Z_OFF + 0.01]

    bone_order = [
        "Spine", "Chest", "Neck", "Head",
        "Shoulder_R", "Forearm_R", "Hand_R",
        "Shoulder_L", "Forearm_L", "Hand_L",
    ]
    parents = {
        "Spine": None,
        "Chest": "Spine",
        "Neck": "Chest",
        "Head": "Neck",
        "Shoulder_R": "Chest",
        "Forearm_R": "Shoulder_R",
        "Hand_R": "Forearm_R",
        "Shoulder_L": "Chest",
        "Forearm_L": "Shoulder_L",
        "Hand_L": "Forearm_L",
    }
    bone_idx = {name: i for i, name in enumerate(bone_order)}

    # Compute local T/R relative to parent & column-major IBM
    joint_nodes = []
    ibms = []
    for name in bone_order:
        mw = m_world[name]
        p = parents[name]
        mlocal = mw if p is None else (np.linalg.inv(m_world[p]) @ mw)
        node: Dict[str, object] = {
            "name": name,
            "translation": [float(v) for v in mlocal[:3, 3]],
        }
        q = quat_from_mat3(mlocal[:3, :3])
        if abs(q[3] - 1.0) > 1e-5:
            node["rotation"] = q
        children = [bone_idx[c] for c, cp in parents.items() if cp == name]
        if children:
            node["children"] = children
        joint_nodes.append(node)
        ibms.append(np.linalg.inv(mw).T.astype(np.float32))  # Column-major for glTF 2.0

    # -----------------------------------------------------------------------
    # 4. Append Neck Headphones Geometry + Segment All Triangles into Materials
    # -----------------------------------------------------------------------
    hp_pos, hp_norm, hp_uv, hp_tris = build_headphones_geometry()
    n_body = len(world_pos)
    all_pos = np.vstack([world_pos, hp_pos]).astype(np.float32)
    all_norm = np.vstack([normals, hp_norm]).astype(np.float32)

    # UVs for body vertices (assigned cleanly per vertex; seam triangles cleanly separated by material!)
    # Head/Face UV:
    theta_h = np.arctan2(orig[:, 0], np.maximum(1e-4, orig[:, 2]))
    xn = theta_h / math.pi
    u_head = 0.5 + 0.5 * (0.76 * xn + 0.24 * (xn ** 3))
    v_head = np.clip((0.495 - orig[:, 1]) / 0.265, 0.01, 0.99)

    # Shirt UV (cylindrical/front planar wrap centered at chest):
    u_shirt = np.clip(0.5 + orig[:, 0] * 1.45, 0.02, 0.98)
    v_shirt = np.clip((0.335 - orig[:, 1]) / 0.36, 0.02, 0.98)

    # Hair / Arms UV:
    u_gen = np.clip(0.5 + orig[:, 0] * 2.2, 0.02, 0.98)
    v_gen = np.clip(0.5 + orig[:, 1] * 1.8, 0.02, 0.98)

    # Per-triangle anatomical material classification (evaluated at triangle centroid!)
    tri_cent = orig[idx_dec].mean(axis=1)
    cx, cy, cz = tri_cent[:, 0], tri_cent[:, 1], tri_cent[:, 2]
    absx = np.abs(cx)

    # Organic pompadour hairline separating hair vs forehead/ears/nape (cleanly above brow/forehead!)
    front_wave = 0.445 + 0.007 * np.cos(cx * 28.0) - 0.16 * np.maximum(0.0, absx - 0.038)
    hairline_y = np.where(cz > 0.0, front_wave, np.where(cz > -0.02, 0.408, 0.372))
    is_head_zone = cy >= 0.332
    is_hair = is_head_zone & (cy >= hairline_y)

    # Open V-neck collar skin notch on upper front chest (trimmed cleanly inside lapels)
    v_depth = np.clip((cy - 0.270) / 0.064, 0.0, 1.0)
    is_vneck_skin = (cy >= 0.270) & (cy < 0.334) & (cz > 0.016) & (absx <= 0.022 * v_depth + 0.003)

    # Arms below angled short-sleeve cuffs + wrist accessories
    is_arm_gap = absx > 0.118
    cuff_y = 0.172 + (absx - 0.145) * 0.22
    is_sleeve = (cy >= cuff_y) & (cy < 0.332) & is_arm_gap
    is_wrist_band = is_arm_gap & (cy >= 0.014) & (cy <= 0.036)
    is_tracker_L = is_wrist_band & (cx > 0.0)
    is_band_R = is_wrist_band & (cx < 0.0)
    is_bare_arm = is_arm_gap & (cy < cuff_y) & (~is_wrist_band)

    is_trousers = (cy < -0.020) & (~is_arm_gap)
    is_skin_head = (is_head_zone & (~is_hair)) | is_vneck_skin
    is_shirt = (~is_head_zone) & (~is_vneck_skin) & (~is_bare_arm) & (~is_wrist_band) & (~is_trousers)
    # Force sleeves explicitly into shirt
    is_shirt = is_shirt | is_sleeve

    # Material IDs:
    # 0: DJ_Skin_Head, 1: DJ_Hair, 2: DJ_Shirt, 3: DJ_Skin_Arms, 4: DJ_Trousers, 5: DJ_Accessories_Black, 6: DJ_Wristband_Red
    mat_id = np.full(len(idx_dec), 2, dtype=np.int32)
    mat_id[is_skin_head] = 0
    mat_id[is_hair] = 1
    mat_id[is_bare_arm] = 3
    mat_id[is_trousers] = 4
    mat_id[is_tracker_L] = 5
    mat_id[is_band_R] = 6

    # Pick per-vertex UV consistently from dominant material zone
    body_uv = np.stack([u_gen, v_gen], axis=1).astype(np.float32)
    # Assign head UVs to vertices >= 0.26 near center
    v_is_head = (orig[:, 1] >= 0.325) | ((orig[:, 1] >= 0.26) & (orig[:, 2] > 0.0) & (np.abs(orig[:, 0]) < 0.045))
    body_uv[v_is_head, 0] = u_head[v_is_head]
    body_uv[v_is_head, 1] = v_head[v_is_head]
    v_is_shirt = (~v_is_head) & (orig[:, 1] >= -0.025) & ((np.abs(orig[:, 0]) <= 0.125) | (orig[:, 1] >= 0.165))
    body_uv[v_is_shirt, 0] = u_shirt[v_is_shirt]
    body_uv[v_is_shirt, 1] = v_shirt[v_is_shirt]

    all_uv = np.vstack([body_uv, hp_uv]).astype(np.float32)

    # -----------------------------------------------------------------------
    # 5. Compute Smooth Skin Weights (`JOINTS_0`, `WEIGHTS_0`)
    # -----------------------------------------------------------------------
    n_all = len(all_pos)
    joints = np.zeros((n_all, 4), dtype=np.uint16)
    weights = np.zeros((n_all, 4), dtype=np.float32)

    # Body vertices weighted cleanly with air-gap isolation between arms & torso!
    for i in range(n_body):
        ox, oy, oz = orig[i]
        abx = abs(ox)
        # Neck + Head blend
        if oy >= 0.332:
            t_head = float(np.clip((oy - 0.335) / 0.032, 0.0, 1.0))
            if t_head > 0.99:
                joints[i, 0] = bone_idx["Head"]
                weights[i, 0] = 1.0
            else:
                joints[i, :2] = [bone_idx["Neck"], bone_idx["Head"]]
                weights[i, :2] = [1.0 - t_head, t_head]
        elif (abx > 0.136 and oy < 0.185) or (abx > 0.144 and 0.185 <= oy < 0.220) or (abx > 0.130 and oy >= 0.220):
            # Clean separation: below armpit (oy < 0.220), w_chest = 0.0 so inner forearm/bicep NEVER anchors to hip/chest!
            side_s = "L" if ox > 0 else "R"
            sh_i = bone_idx[f"Shoulder_{side_s}"]
            fa_i = bone_idx[f"Forearm_{side_s}"]
            ha_i = bone_idx[f"Hand_{side_s}"]
            ch_i = bone_idx["Chest"]

            w_chest = float(np.clip((0.174 - abx) / 0.044, 0.0, 1.0)) if oy >= 0.220 else 0.0
            w_arm = 1.0 - w_chest

            # Wide 9cm smooth elbow bend zone (oy 0.095..0.185)
            if oy > 0.185:
                joints[i, :2] = [ch_i, sh_i]
                weights[i, :2] = [w_chest, w_arm]
            elif oy > 0.095:
                u_blend = float(np.clip((oy - 0.095) / 0.090, 0.0, 1.0))
                joints[i, :2] = [sh_i, fa_i]
                weights[i, :2] = [u_blend, 1.0 - u_blend]
            elif oy > 0.052:
                joints[i, 0] = fa_i
                weights[i, 0] = 1.0
            else:
                f_keep = float(np.clip((oy - 0.012) / 0.040, 0.0, 1.0))
                joints[i, :2] = [fa_i, ha_i]
                weights[i, :2] = [f_keep, 1.0 - f_keep]
        else:
            # Central torso: smooth Spine -> Chest -> Neck blend
            if oy > 0.295:
                n_w = float(np.clip((oy - 0.295) / 0.040, 0.0, 1.0))
                joints[i, :2] = [bone_idx["Chest"], bone_idx["Neck"]]
                weights[i, :2] = [1.0 - n_w, n_w]
            else:
                c_w = float(np.clip((oy - 0.02) / 0.20, 0.0, 1.0))
                joints[i, :2] = [bone_idx["Spine"], bone_idx["Chest"]]
                weights[i, :2] = [1.0 - c_w, c_w]

        s = float(weights[i].sum())
        if s > 1e-6:
            weights[i] /= s
        else:
            joints[i, 0] = bone_idx["Chest"]
            weights[i, 0] = 1.0

    # Smooth skinning weights across topological mesh edges (converts hard bone steps into natural elastic folds!)
    dense_w = np.zeros((n_body, len(bone_order)), dtype=np.float32)
    for i in range(n_body):
        for slot in range(4):
            dense_w[i, joints[i, slot]] += weights[i, slot]

    # Lock hands & mid-torso below armpit from diffusing across air gaps; blur shoulder/armpit & elbow rings smoothly
    can_smooth = (orig[:, 1] >= 0.055) & (orig[:, 1] <= 0.345)
    for _ in range(8):
        acc = np.zeros_like(dense_w)
        cnt = np.zeros(n_body, dtype=np.float32)
        for a, b in ((0, 1), (1, 2), (2, 0)):
            ia, ib = idx_dec[:, a], idx_dec[:, b]
            np.add.at(acc, ia, dense_w[ib])
            np.add.at(acc, ib, dense_w[ia])
            np.add.at(cnt, ia, 1.0)
            np.add.at(cnt, ib, 1.0)
        avg = acc / np.maximum(cnt[:, None], 1.0)
        dense_w = np.where(can_smooth[:, None], dense_w * 0.55 + avg * 0.45, dense_w)

    # Re-pack top 4 normalized bone influences per vertex
    top4 = np.argsort(-dense_w, axis=1)[:, :4]
    for i in range(n_body):
        j4 = top4[i]
        w4 = dense_w[i, j4]
        s = float(w4.sum())
        if s > 1e-6:
            w4 /= s
        else:
            j4 = np.array([bone_idx["Chest"], 0, 0, 0], dtype=np.uint16)
            w4 = np.array([1.0, 0.0, 0.0, 0.0], dtype=np.float32)
        joints[i] = j4.astype(np.uint16)
        weights[i] = w4

    # Headphones weighted firmly across Chest (0.65) + Neck (0.35)
    for i in range(n_body, n_all):
        joints[i, :2] = [bone_idx["Chest"], bone_idx["Neck"]]
        weights[i, :2] = [0.65, 0.35]

    # -----------------------------------------------------------------------
    # 6. Five Subtle Facial Morph Targets (`blink_L`, `blink_R`, `smile_wide`, `mouth_open`, `brow_lift`)
    # -----------------------------------------------------------------------
    morph_names = ["blink_L", "blink_R", "smile_wide", "mouth_open", "brow_lift"]
    morph_deltas = [np.zeros_like(all_pos, dtype=np.float32) for _ in morph_names]
    body_orig = orig
    # Mask body verts only
    # Blink_L (x > 0) & Blink_R (x < 0): nudge upper eyelid band down slightly
    for m_i, side in ((0, 1.0), (1, -1.0)):
        eye_mask = (
            (body_orig[:, 0] * side > 0.011)
            & (body_orig[:, 0] * side < 0.032)
            & (body_orig[:, 1] > 0.413)
            & (body_orig[:, 1] < 0.422)
            & (body_orig[:, 2] > 0.055)
        )
        morph_deltas[m_i][:n_body][eye_mask, 1] = -0.0085

    # Smile_wide: lift mouth corners softly outward + upward
    corner_mask = (
        (np.abs(body_orig[:, 0]) > 0.009)
        & (np.abs(body_orig[:, 0]) < 0.024)
        & (body_orig[:, 1] > 0.362)
        & (body_orig[:, 1] < 0.376)
        & (body_orig[:, 2] > 0.062)
    )
    morph_deltas[2][:n_body][corner_mask, 0] = np.sign(body_orig[corner_mask, 0]) * 0.005
    morph_deltas[2][:n_body][corner_mask, 1] = 0.0045

    # Mouth_open: gentle lower lip / chin drop
    jaw_mask = (
        (np.abs(body_orig[:, 0]) < 0.022)
        & (body_orig[:, 1] > 0.348)
        & (body_orig[:, 1] < 0.369)
        & (body_orig[:, 2] > 0.055)
    )
    morph_deltas[3][:n_body][jaw_mask, 1] = -0.0075

    # Brow_lift: raise brow ridge subtly on energy peaks
    brow_mask = (
        (np.abs(body_orig[:, 0]) > 0.008)
        & (np.abs(body_orig[:, 0]) < 0.034)
        & (body_orig[:, 1] > 0.421)
        & (body_orig[:, 1] < 0.432)
        & (body_orig[:, 2] > 0.055)
    )
    morph_deltas[4][:n_body][brow_mask, 1] = 0.0055

    # -----------------------------------------------------------------------
    # 7. Assemble Multi-Primitive glTF 2.0 Binary Buffer & Write GLB
    # -----------------------------------------------------------------------
    hp_tris_offset = (hp_tris + n_body).astype(np.uint32)
    prim_specs = [
        (0, idx_dec[mat_id == 0].astype(np.uint32)),
        (1, idx_dec[mat_id == 1].astype(np.uint32)),
        (2, idx_dec[mat_id == 2].astype(np.uint32)),
        (3, idx_dec[mat_id == 3].astype(np.uint32)),
        (4, idx_dec[mat_id == 4].astype(np.uint32)),
        (5, np.vstack([idx_dec[mat_id == 5], hp_tris_offset]).astype(np.uint32)),
        (6, idx_dec[mat_id == 6].astype(np.uint32)),
    ]

    bin_chunks: List[bytes] = []
    buffer_views: List[dict] = []
    accessors: List[dict] = []

    def add_bv(raw_bytes: bytes, target: int | None = None) -> int:
        offset = sum(len(c) for c in bin_chunks)
        pad = (-len(raw_bytes)) % 4
        bin_chunks.append(raw_bytes + b"\x00" * pad)
        bv = {"buffer": 0, "byteOffset": offset, "byteLength": len(raw_bytes)}
        if target is not None:
            bv["target"] = target
        idx_bv = len(buffer_views)
        buffer_views.append(bv)
        return idx_bv

    def add_acc(bv_i: int, comp: int, count: int, acc_type: str, mn=None, mx=None) -> int:
        acc: Dict[str, object] = {
            "bufferView": bv_i,
            "componentType": comp,
            "count": count,
            "type": acc_type,
        }
        if mn is not None:
            acc["min"] = [float(x) for x in mn] if isinstance(mn, (list, tuple, np.ndarray)) else [int(mn)]
        if mx is not None:
            acc["max"] = [float(x) for x in mx] if isinstance(mx, (list, tuple, np.ndarray)) else [int(mx)]
        i = len(accessors)
        accessors.append(acc)
        return i

    pos_acc = add_acc(
        add_bv(all_pos.tobytes(), 34962), 5126, n_all, "VEC3",
        all_pos.min(axis=0), all_pos.max(axis=0),
    )
    norm_acc = add_acc(add_bv(all_norm.tobytes(), 34962), 5126, n_all, "VEC3")
    uv_acc = add_acc(add_bv(all_uv.tobytes(), 34962), 5126, n_all, "VEC2")
    jnt_acc = add_acc(add_bv(joints.tobytes(), 34962), 5123, n_all, "VEC4")
    wgt_acc = add_acc(add_bv(weights.tobytes(), 34962), 5126, n_all, "VEC4")

    morph_target_accs = []
    for delta in morph_deltas:
        d_acc = add_acc(
            add_bv(delta.tobytes(), 34962), 5126, n_all, "VEC3",
            delta.min(axis=0), delta.max(axis=0),
        )
        morph_target_accs.append({"POSITION": d_acc})

    primitives = []
    for m_idx, p_tris in prim_specs:
        if len(p_tris) == 0:
            continue
        flat = p_tris.reshape(-1).astype(np.uint32)
        i_acc = add_acc(add_bv(flat.tobytes(), 34963), 5125, len(flat), "SCALAR", int(flat.min()), int(flat.max()))
        primitives.append({
            "attributes": {
                "POSITION": pos_acc,
                "NORMAL": norm_acc,
                "TEXCOORD_0": uv_acc,
                "JOINTS_0": jnt_acc,
                "WEIGHTS_0": wgt_acc,
            },
            "indices": i_acc,
            "material": m_idx,
            "targets": morph_target_accs,
        })

    ibm_bytes = b"".join(m.tobytes() for m in ibms)
    ibm_acc = add_acc(add_bv(ibm_bytes), 5126, len(bone_order), "MAT4")

    # Embed textures
    face_bytes = build_face_texture(1024)
    shirt_bytes = build_shirt_texture(1024)
    hair_bytes = build_hair_texture(512)
    images = [
        {"bufferView": add_bv(face_bytes), "mimeType": "image/jpeg", "name": "face_skin"},
        {"bufferView": add_bv(shirt_bytes), "mimeType": "image/jpeg", "name": "shirt_pattern"},
        {"bufferView": add_bv(hair_bytes), "mimeType": "image/jpeg", "name": "hair_strands"},
    ]
    samplers = [{"magFilter": 9729, "minFilter": 9987, "wrapS": 10497, "wrapT": 10497}]
    textures = [{"sampler": 0, "source": i} for i in range(len(images))]

    materials = [
        {
            "name": "DJ_Skin_Head",
            "pbrMetallicRoughness": {"baseColorTexture": {"index": 0}, "metallicFactor": 0.0, "roughnessFactor": 0.68},
            "doubleSided": True,
        },
        {
            "name": "DJ_Hair",
            "pbrMetallicRoughness": {"baseColorTexture": {"index": 2}, "metallicFactor": 0.02, "roughnessFactor": 0.62},
        },
        {
            "name": "DJ_Shirt",
            "pbrMetallicRoughness": {"baseColorTexture": {"index": 1}, "metallicFactor": 0.0, "roughnessFactor": 0.78},
            "doubleSided": True,
        },
        {
            "name": "DJ_Skin_Arms",
            "pbrMetallicRoughness": {
                "baseColorFactor": [0.468, 0.172, 0.078, 1.0],
                "metallicFactor": 0.0,
                "roughnessFactor": 0.66,
            },
        },
        {
            "name": "DJ_Trousers",
            "pbrMetallicRoughness": {
                "baseColorFactor": [0.12, 0.16, 0.24, 1.0],
                "metallicFactor": 0.02,
                "roughnessFactor": 0.86,
            },
        },
        {
            "name": "DJ_Accessories_Black",
            "pbrMetallicRoughness": {
                "baseColorFactor": [0.09, 0.10, 0.13, 1.0],
                "metallicFactor": 0.38,
                "roughnessFactor": 0.42,
            },
        },
        {
            "name": "DJ_Wristband_Red",
            "pbrMetallicRoughness": {
                "baseColorFactor": [0.72, 0.10, 0.10, 1.0],
                "metallicFactor": 0.0,
                "roughnessFactor": 0.74,
            },
        },
    ]

    mesh_node_idx = len(joint_nodes)
    scene_nodes = joint_nodes + [
        {
            "name": "DjDhunSculptBody",
            "mesh": 0,
            "skin": 0,
        }
    ]

    gltf_out = {
        "asset": {"version": "2.0", "generator": "DHUN Uploaded Sculpt Processor"},
        "scene": 0,
        "scenes": [{"nodes": [0, mesh_node_idx]}],
        "nodes": scene_nodes,
        "skins": [{"joints": list(range(len(bone_order))), "inverseBindMatrices": ibm_acc, "skeleton": 0}],
        "meshes": [{"name": "DjDhunSculpt", "primitives": primitives, "extras": {"targetNames": morph_names}}],
        "materials": materials,
        "textures": textures,
        "images": images,
        "samplers": samplers,
        "buffers": [{"byteLength": sum(len(c) for c in bin_chunks)}],
        "bufferViews": buffer_views,
        "accessors": accessors,
    }

    json_bytes = json.dumps(gltf_out, separators=(",", ":")).encode("utf-8")
    j_pad = (-len(json_bytes)) % 4
    json_bytes += b" " * j_pad

    bin_blob = b"".join(bin_chunks)
    total_len = 12 + 8 + len(json_bytes) + 8 + len(bin_blob)
    header = struct.pack("<III", 0x46546C67, 2, total_len)
    j_hdr = struct.pack("<II", len(json_bytes), 0x4E4F534A)
    b_hdr = struct.pack("<II", len(bin_blob), 0x004E4942)

    OUT_GLB.parent.mkdir(parents=True, exist_ok=True)
    OUT_GLB.write_bytes(header + j_hdr + json_bytes + b_hdr + bin_blob)
    print(f"Wrote edited GLB: {OUT_GLB} ({total_len} bytes, verts={n_all}, tris={len(idx_dec) + len(hp_tris)})")


if __name__ == "__main__":
    main()
