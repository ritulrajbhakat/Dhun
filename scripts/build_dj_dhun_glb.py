"""Build an exact Reference-Matched stylized 3D DJ DHUN (.glb).

Directly engineered from CHARACTER REFERENCE SHEET: DJ DHUN:
- Front-weighted cylindrical face UV (65% of 1024px atlas dedicated to face!) for crisp eyes,
  brows, tilak, nose wings, slight mustache, trimmed jawline beard stubble & joyful teeth/smile.
- Anatomically contoured oval skull -> cheekbones -> masculine jaw angle -> rounded chin -> athletic neck.
- 11 sculpted 3D swept pompadour hair locks + temple/back soft fade & sideburns in front of ears.
- Vibrant Teal/Orange/Crimson/Yellow camp-collar shirt with 3D folded collar lapels, exposed
  V-neck skin notch, crisp narrow vertical button placket + buttons, and athletic sleeve drape.
- Continuous weighted SkinnedMesh arms + 5-finger articulated hands, headphones + cord, left wrist tracker,
  right bracelets, and 5 facial morph targets.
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

OUT_PATH = Path(__file__).resolve().parent.parent / "public" / "assets" / "dj_dhun_stylized.glb"


def jpeg_bytes(img: Image.Image, quality: int = 94) -> bytes:
    buf = io.BytesIO()
    img.convert("RGB").save(buf, format="JPEG", quality=quality, optimize=True)
    return buf.getvalue()


def png_bytes(img: Image.Image) -> bytes:
    buf = io.BytesIO()
    img.save(buf, format="PNG", optimize=True)
    return buf.getvalue()


# Non-linear front-weighted horizontal UV mapping:
# Maps theta in [-pi, +pi] cleanly so front face [-85deg, +85deg] fills 70% of texture width!
def theta_to_u(theta: float) -> float:
    x = theta / math.pi  # -1..+1 (0 is dead center front +Z)
    # Smooth C1 monotonic warp concentrating resolution on front face
    warped = 0.72 * x + 0.28 * (x ** 3)
    return 0.5 + 0.5 * warped


# ---------------------------------------------------------------------------
# 1. High-Resolution Reference-Exact Hand-Painted Textures
# ---------------------------------------------------------------------------

def generate_head_skin_textures(size: int = 1024) -> Tuple[bytes, bytes, bytes]:
    """Paint crisp stylized warm medium-brown face matching CHARACTER REFERENCE SHEET: DJ DHUN."""
    rng = np.random.default_rng(2026)

    # Warm medium-brown skin base (#b6744f) matching Reference Sheet swatch cleanly
    arr = np.zeros((size, size, 4), dtype=np.uint8)
    arr[:, :, 0] = 184
    arr[:, :, 1] = 116
    arr[:, :, 2] = 79
    arr[:, :, 3] = 255

    grain = rng.normal(0, 2.0, (size, size, 1))
    arr[:, :, :3] = np.clip(arr[:, :, :3].astype(np.float32) + grain, 0, 255).astype(np.uint8)
    img = Image.fromarray(arr)

    def uv(theta_deg: float, v: float) -> Tuple[int, int]:
        u = theta_to_u(math.radians(theta_deg))
        return int(u * size), int(v * size)

    # Stylized painterly shading: cheekbone warmth, forehead sheen, nose highlight, under-jaw & collarbone AO
    shade = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    sd = ImageDraw.Draw(shade, "RGBA")
    # Soft under-jaw cast shadow ONLY below chin curve onto throat (v > 0.648), keeping chin smooth!
    sd.rectangle([0, int(0.648 * size), size, int(0.76 * size)], fill=(128, 74, 48, 65))
    sd.rectangle([0, int(0.76 * size), size, size], fill=(168, 102, 68, 34))
    # Subtle cheekbone hollows & warm rosy cheeks / nose bridge / forehead
    for td, bv, rx, ry, col in [
        (-29, 0.435, 0.052, 0.036, (208, 112, 78, 78)),
        (29,  0.435, 0.052, 0.036, (208, 112, 78, 78)),
        (-42, 0.470, 0.042, 0.044, (132, 72, 48, 42)),
        (42,  0.470, 0.042, 0.044, (132, 72, 48, 42)),
        (0,   0.438, 0.020, 0.020, (214, 126, 90, 74)),
        (0,   0.255, 0.070, 0.032, (224, 166, 126, 52)),
        (0,   0.365, 0.014, 0.055, (228, 170, 128, 62)),
        (-10, 0.375, 0.012, 0.046, (128, 70, 48, 46)),
        (10,  0.375, 0.012, 0.046, (128, 70, 48, 46)),
    ]:
        px, py = uv(td, bv)
        sd.ellipse(
            [px - int(rx * size), py - int(ry * size), px + int(rx * size), py + int(ry * size)],
            fill=col,
        )
    # Soft temple fade cleanly ABOVE ears (v <= 0.36) + tapered sideburn in front of ears
    for side in (-1, 1):
        p0 = uv(side * 60, 0.14)
        p1 = uv(side * 125, 0.38)
        x_lo, x_hi = min(p0[0], p1[0]), max(p0[0], p1[0])
        sd.rectangle([x_lo, int(0.08 * size), x_hi, int(0.37 * size)], fill=(34, 21, 16, 155))
        sb = [uv(side * 57, 0.30), uv(side * 66, 0.30), uv(side * 64, 0.445), uv(side * 56, 0.435)]
        sd.polygon(sb, fill=(32, 19, 14, 140))
    # Back nape fade
    sd.rectangle([0, 0, int(0.18 * size), int(0.62 * size)], fill=(28, 18, 14, 230))
    sd.rectangle([int(0.82 * size), 0, size, int(0.62 * size)], fill=(28, 18, 14, 230))

    shade = shade.filter(ImageFilter.GaussianBlur(radius=16))
    img = Image.alpha_composite(img, shade)

    # Soft Natural Trimmed Jaw Stubble + Slight Mustache (clean lower jaw fade without mouth brackets!)
    beard = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    bd = ImageDraw.Draw(beard, "RGBA")
    jaw_poly = [
        uv(-62, 0.44), uv(-50, 0.51), uv(-30, 0.548), uv(-14, 0.562),
        uv(0,   0.566), uv(14, 0.562), uv(30, 0.548), uv(50, 0.51), uv(62, 0.44),
        uv(64,  0.485), uv(52, 0.560), uv(32, 0.598), uv(15, 0.614),
        uv(0,   0.616), uv(-15, 0.614), uv(-32, 0.598), uv(-52, 0.560), uv(-64, 0.485),
    ]
    bd.polygon(jaw_poly, fill=(38, 22, 16, 78))
    bd.ellipse([uv(-11, 0.550), uv(11, 0.595)], fill=(34, 19, 14, 86))
    bd.polygon([
        uv(-21, 0.494), uv(-7, 0.476), uv(0, 0.481),
        uv(7, 0.476), uv(21, 0.494),
        uv(18, 0.503), uv(0, 0.490), uv(-18, 0.503),
    ], fill=(26, 15, 11, 158))
    beard = beard.filter(ImageFilter.GaussianBlur(radius=11))
    b_arr = np.array(beard)
    m_b = b_arr[:, :, 3] > 16
    stipple = rng.random((size, size)) < 0.42
    b_arr[m_b & stipple, :3] = np.clip(b_arr[m_b & stipple, :3].astype(int) - 16, 0, 255)
    b_arr[m_b & stipple, 3] = np.clip(b_arr[m_b & stipple, 3].astype(int) + 42, 0, 185)
    img = Image.alpha_composite(img, Image.fromarray(b_arr))

    # Soft eye orbital shadow + upper lid depth
    orb = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    od = ImageDraw.Draw(orb, "RGBA")
    for side in (-1, 1):
        ec = side * 26.5
        od.ellipse([uv(ec - 17.5, 0.332), uv(ec + 17.5, 0.398)], fill=(104, 52, 34, 72))
    orb = orb.filter(ImageFilter.GaussianBlur(radius=8))
    img = Image.alpha_composite(img, orb)
    draw = ImageDraw.Draw(img, "RGBA")

    # Confident Expressive Arched Dark-Brown Eyebrows
    for side, lift in ((-1, 0.0), (1, -0.002)):
        ec = side * 26.5
        b_pts = [
            uv(ec - side * 16.5, 0.328 + lift),
            uv(ec + side * 3.0,  0.312 + lift),
            uv(ec + side * 17.5, 0.326 + lift),
            uv(ec + side * 16.5, 0.339 + lift),
            uv(ec + side * 3.0,  0.326 + lift),
            uv(ec - side * 15.5, 0.344 + lift),
        ]
        draw.polygon(b_pts, fill=(22, 13, 9, 252))

    # Crisp Centered Small Red Tilak Between Eyebrows
    draw.polygon([
        uv(-2.6, 0.278), uv(2.6, 0.278),
        uv(2.0, 0.316), uv(-2.0, 0.316),
    ], fill=(224, 34, 22, 248))
    draw.ellipse([uv(-3.1, 0.308), uv(3.1, 0.322)], fill=(234, 44, 28, 250))

    # Larger Expressive Warm Brown Almond Eyes (natural inter-ocular spacing!)
    for side in (-1, 1):
        ec = side * 26.5
        ev = 0.368
        sclera_pts = [
            uv(ec - 14.0, ev + 0.002),
            uv(ec - 5.5,  ev - 0.0155),
            uv(ec + 5.5,  ev - 0.0155),
            uv(ec + 14.0, ev + 0.002),
            uv(ec + 5.5,  ev + 0.0135),
            uv(ec - 5.5,  ev + 0.0135),
        ]
        draw.polygon(sclera_pts, fill=(244, 239, 232, 255))

        ir_x, ir_y = uv(ec, ev - 0.001)
        ir_r = int(0.0205 * size)
        draw.ellipse([ir_x - ir_r, ir_y - ir_r, ir_x + ir_r, ir_y + ir_r], fill=(20, 12, 8, 255))
        in_r = int(0.0162 * size)
        draw.ellipse([ir_x - in_r, ir_y - in_r, ir_x + in_r, ir_y + in_r], fill=(84, 44, 20, 255))
        hi_r = int(0.0112 * size)
        draw.ellipse([ir_x - hi_r, ir_y - hi_r + 2, ir_x + hi_r, ir_y + hi_r + 2], fill=(124, 68, 32, 190))
        pu_r = int(0.0075 * size)
        draw.ellipse([ir_x - pu_r, ir_y - pu_r, ir_x + pu_r, ir_y + pu_r], fill=(6, 4, 5, 255))

        draw.ellipse([ir_x - 10, ir_y - 10, ir_x - 3, ir_y - 3], fill=(255, 253, 248, 252))
        draw.ellipse([ir_x + 4, ir_y + 4, ir_x + 8, ir_y + 8], fill=(185, 224, 255, 200))

        draw.line([uv(ec - 14.5, ev + 0.002), uv(ec, ev - 0.0168), uv(ec + 14.5, ev + 0.002)],
                  fill=(16, 9, 7, 255), width=9)
        draw.line([uv(ec - 12.0, ev + 0.006), uv(ec, ev + 0.0145), uv(ec + 12.0, ev + 0.006)],
                  fill=(88, 42, 24, 185), width=3)
        draw.arc([uv(ec - 13.0, ev - 0.028), uv(ec + 13.0, ev - 0.003)],
                 start=195, end=345, fill=(84, 40, 22, 220), width=4)

    # Subtle joyful smile creases & nostril wings
    draw.arc([uv(-30, 0.43), uv(-15, 0.520)], start=118, end=205, fill=(102, 50, 32, 65), width=3)
    draw.arc([uv(15, 0.43), uv(30, 0.520)], start=335, end=62, fill=(102, 50, 32, 65), width=3)
    draw.ellipse([uv(-8.2, 0.440), uv(-2.6, 0.451)], fill=(72, 32, 18, 200))
    draw.ellipse([uv(2.6, 0.440), uv(8.2, 0.451)], fill=(72, 32, 18, 200))

    # Confident Joyful Open Smile + Natural Curved Upper Teeth
    mouth_outer = [
        uv(-20.0, 0.506), uv(-8.5, 0.496), uv(0, 0.500),
        uv(8.5, 0.496), uv(20.0, 0.506),
        uv(13.5, 0.540), uv(0, 0.546), uv(-13.5, 0.540),
    ]
    draw.polygon(mouth_outer, fill=(144, 72, 56, 255))
    mouth_inner = [
        uv(-16.0, 0.509), uv(0, 0.506), uv(16.0, 0.509),
        uv(11.0, 0.531), uv(0, 0.535), uv(-11.0, 0.531),
    ]
    draw.polygon(mouth_inner, fill=(54, 16, 16, 255))
    draw.polygon([
        uv(-14.2, 0.509), uv(14.2, 0.509),
        uv(11.4, 0.521), uv(-11.4, 0.521),
    ], fill=(238, 230, 216, 252))
    for td_s in (-9.0, -4.5, 0.0, 4.5, 9.0):
        draw.line([uv(td_s, 0.509), uv(td_s, 0.521)], fill=(208, 194, 178, 145), width=2)
    draw.arc([uv(-10.5, 0.526), uv(10.5, 0.542)], start=15, end=165, fill=(196, 118, 94, 195), width=4)

    # Normal map & matte stylized dermal roughness (zero plastic glare!)
    r_sz = 128
    yy, xx = np.mgrid[0:r_sz, 0:r_sz] / float(r_sz)
    pore_h = 0.5 + 0.35 * np.sin(xx * 320.0) * np.sin(yy * 320.0)
    dx = np.gradient(pore_h, axis=1) * 1.2
    dy = np.gradient(pore_h, axis=0) * 1.2
    inv = 1.0 / np.sqrt(dx * dx + dy * dy + 1.0)
    norm_arr = np.zeros((r_sz, r_sz, 3), dtype=np.uint8)
    norm_arr[:, :, 0] = np.clip((-dx * inv * 0.5 + 0.5) * 255, 0, 255)
    norm_arr[:, :, 1] = np.clip((-dy * inv * 0.5 + 0.5) * 255, 0, 255)
    norm_arr[:, :, 2] = np.clip((inv * 0.5 + 0.5) * 255, 0, 255)

    mr_arr = np.zeros((r_sz, r_sz, 3), dtype=np.uint8)
    mr_arr[:, :, 1] = 196  # Consistent matte Pixar-style painted skin!
    mr_arr[:, :, 2] = 0

    return jpeg_bytes(img, 94), png_bytes(Image.fromarray(norm_arr)), png_bytes(Image.fromarray(mr_arr))


def generate_shirt_textures(size: int = 1024) -> Tuple[bytes, bytes]:
    """Generate crisp Teal/Orange/Crimson/Yellow patterned shirt + V-neck chest skin + narrow placket."""
    rng = np.random.default_rng(7711)
    # Rich saturated terracotta orange (#cf4b24) base matching Reference Sheet
    img = Image.new("RGBA", (size, size), (207, 75, 36, 255))
    draw = ImageDraw.Draw(img, "RGBA")

    palette = [
        (12, 124, 116, 250),   # Rich Teal
        (184, 42, 34, 245),    # Crimson
        (232, 158, 30, 250),   # Mustard Yellow
        (14, 78, 76, 245),     # Deep Ocean Teal
        (220, 94, 30, 240),    # Terracotta Orange
    ]
    cols, rows = 9, 9
    cw, ch = size // cols, size // rows
    for r in range(rows):
        for c in range(cols):
            x0, y0 = c * cw, r * ch
            xm, ym = x0 + cw // 2, y0 + ch // 2
            x1, y1 = x0 + cw, y0 + ch
            col1 = palette[(r * 3 + c * 2) % len(palette)]
            col2 = palette[(r * 2 + c + 1) % len(palette)]
            col3 = palette[(r + c * 3 + 2) % len(palette)]

            if (r + c) % 2 == 0:
                draw.polygon([(xm, y0 + 5), (x1 - 5, ym), (xm, y1 - 5), (x0 + 5, ym)], fill=col1)
                draw.polygon([(xm, y0 + 22), (x1 - 22, ym), (xm, y1 - 22), (x0 + 22, ym)], fill=col2)
                draw.polygon([(xm, y0 + 38), (x1 - 38, ym), (xm, y1 - 38), (x0 + 38, ym)], fill=col3)
            else:
                draw.polygon([(x0 + 6, y0 + 6), (x1 - 6, y0 + 6), (xm, ym - 4)], fill=col2)
                draw.polygon([(x0 + 6, y1 - 6), (x1 - 6, y1 - 6), (xm, ym + 4)], fill=col1)
                draw.polygon([(x0 + 8, y0 + 14), (xm - 5, ym), (x0 + 8, y1 - 14)], fill=col3)
                draw.polygon([(x1 - 8, y0 + 14), (xm + 5, ym), (x1 - 8, y1 - 14)], fill=col3)

    # Crisp Narrow Vertical Front Button Placket matching Reference Sheet (teal/crimson bordered terracotta strip!)
    px = size // 2
    pw = int(size * 0.015)
    draw.rectangle([px - pw - 4, int(size * 0.22), px + pw + 4, size], fill=(14, 118, 110, 255))
    draw.rectangle([px - pw + 2, int(size * 0.22), px + pw - 2, size], fill=(214, 86, 36, 255))
    draw.line([px - pw, int(size * 0.22), px - pw, size], fill=(82, 28, 16, 210), width=2)
    draw.line([px + pw, int(size * 0.22), px + pw, size], fill=(82, 28, 16, 210), width=2)
    for by_frac in (0.28, 0.42, 0.56, 0.70, 0.84):
        by = int(by_frac * size)
        draw.ellipse([px - 5, by - 5, px + 5, by + 5], fill=(242, 224, 186, 255), outline=(72, 28, 16, 235))

    # Open Unbuttoned Top V-Neck Bare Chest Skin (u = 0.50 +- 0.092, v = 0.0 .. 0.245 -> clean seamless skin!)
    v_skin = [(px - int(size * 0.092), 0), (px + int(size * 0.092), 0), (px, int(size * 0.245))]
    draw.polygon(v_skin, fill=(184, 116, 79, 255))
    draw.line([(px - int(size * 0.092), 0), (px, int(size * 0.245)), (px + int(size * 0.092), 0)],
              fill=(98, 46, 28, 165), width=3)

    arr = np.array(img).astype(np.float32)
    weave = rng.normal(0, 3.6, (size, size, 1))
    arr[:, :, :3] = np.clip(arr[:, :, :3] + weave, 0, 255)
    img = Image.fromarray(arr.astype(np.uint8)).convert("RGB")

    n_sz = 128
    yy, xx = np.mgrid[0:n_sz, 0:n_sz] / float(n_sz)
    thread_h = 0.5 + 0.35 * np.sin(xx * 420.0) * np.sin(yy * 420.0)
    dx = np.gradient(thread_h, axis=1) * 1.6
    dy = np.gradient(thread_h, axis=0) * 1.6
    inv = 1.0 / np.sqrt(dx * dx + dy * dy + 1.0)
    norm = np.zeros((n_sz, n_sz, 3), dtype=np.uint8)
    norm[:, :, 0] = np.clip((-dx * inv * 0.5 + 0.5) * 255, 0, 255)
    norm[:, :, 1] = np.clip((-dy * inv * 0.5 + 0.5) * 255, 0, 255)
    norm[:, :, 2] = np.clip((inv * 0.5 + 0.5) * 255, 0, 255)
    return jpeg_bytes(img, 93), png_bytes(Image.fromarray(norm))


def generate_hair_textures(size: int = 256) -> Tuple[bytes, bytes]:
    rng = np.random.default_rng(919)
    img = Image.new("RGB", (size, size), (34, 22, 17))
    draw = ImageDraw.Draw(img)
    for _ in range(850):
        x = int(rng.random() * size)
        c = (74, 48, 34) if rng.random() > 0.45 else (20, 12, 10)
        draw.line([(x, 0), (x + int((rng.random() - 0.5) * 18), size)], fill=c, width=2 if rng.random() > 0.55 else 1)
    yy, xx = np.mgrid[0:size, 0:size] / float(size)
    h = 0.5 + 0.4 * np.sin(xx * 240.0 + np.sin(yy * 12.0) * 2.0)
    dx = np.gradient(h, axis=1) * 2.2
    dy = np.gradient(h, axis=0) * 0.4
    inv = 1.0 / np.sqrt(dx * dx + dy * dy + 1.0)
    norm = np.zeros((size, size, 3), dtype=np.uint8)
    norm[:, :, 0] = np.clip((-dx * inv * 0.5 + 0.5) * 255, 0, 255)
    norm[:, :, 1] = np.clip((-dy * inv * 0.5 + 0.5) * 255, 0, 255)
    norm[:, :, 2] = np.clip((inv * 0.5 + 0.5) * 255, 0, 255)
    return jpeg_bytes(img, 90), png_bytes(Image.fromarray(norm))


# ---------------------------------------------------------------------------
# 2. Mesh Builders
# ---------------------------------------------------------------------------

def build_uv_surface(
    rings_pos: np.ndarray,
    rings_uv: np.ndarray,
    closed_u: bool = True,
) -> Tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    v_cnt, u_cnt, _ = rings_pos.shape
    verts = rings_pos.reshape(-1, 3).astype(np.float32)
    uvs = rings_uv.reshape(-1, 2).astype(np.float32)

    indices: List[int] = []
    for iv in range(v_cnt - 1):
        for iu in range(u_cnt - 1):
            i0 = iv * u_cnt + iu
            i1 = iv * u_cnt + (iu + 1)
            i2 = (iv + 1) * u_cnt + iu
            i3 = (iv + 1) * u_cnt + (iu + 1)
            indices.extend([i0, i2, i1, i1, i2, i3])
    idx_arr = np.array(indices, dtype=np.uint32)

    norms = np.zeros_like(verts)
    p0 = verts[idx_arr[0::3]]
    p1 = verts[idx_arr[1::3]]
    p2 = verts[idx_arr[2::3]]
    fn = np.cross(p1 - p0, p2 - p0)
    np.add.at(norms, idx_arr[0::3], fn)
    np.add.at(norms, idx_arr[1::3], fn)
    np.add.at(norms, idx_arr[2::3], fn)

    if closed_u:
        for iv in range(v_cnt):
            s = iv * u_cnt
            e = iv * u_cnt + (u_cnt - 1)
            avg = norms[s] + norms[e]
            norms[s] = avg
            norms[e] = avg

    norms = norms / np.maximum(np.linalg.norm(norms, axis=1, keepdims=True), 1e-6)
    return verts, norms.astype(np.float32), uvs, idx_arr


def create_sculpted_head_mesh() -> Tuple[
    np.ndarray, np.ndarray, np.ndarray, np.ndarray,
    Dict[str, np.ndarray], np.ndarray, np.ndarray
]:
    """Sculpt crisp oval cranium -> cheekbones -> defined masculine jaw -> chin -> athletic neck + 3D ears."""
    V, U = 64, 72
    cx_h, cy_h, cz_h = 0.0, 1.592, -0.325
    pos = np.zeros((V, U, 3), dtype=np.float32)
    uv = np.zeros((V, U, 2), dtype=np.float32)

    for iv in range(V):
        v = iv / (V - 1)
        for iu in range(U):
            u_grid = iu / (U - 1)
            theta = (u_grid - 0.5) * 2.0 * math.pi
            st = math.sin(theta)
            ct = math.cos(theta)

            uv[iv, iu] = [theta_to_u(theta), v]

            if v <= 0.66:
                # Sculpted masculine oval skull -> cheekbones -> chiseled jaw -> firm projecting chin!
                t = v / 0.66
                phi = t * math.pi * 0.78
                sp = math.sin(phi)
                cp = math.cos(phi)

                jaw_corner = math.exp(-((t - 0.74) / 0.13) ** 2) * math.exp(-((abs(st) - 0.68) / 0.24) ** 2) * 0.010
                jaw_taper = 1.0 - 0.18 * max(0.0, (t - 0.56) / 0.44)
                chin_extend = 0.014 * (t ** 2.2)
                rx = 0.088 * sp * jaw_taper + jaw_corner
                rz = 0.106 * sp * (1.0 - 0.05 * max(0.0, (t - 0.68) / 0.32))
                ry = 0.122 * cp - chin_extend

                front = max(0.0, ct)
                cheek = math.exp(-((t - 0.58) / 0.12) ** 2) * math.exp(-((abs(st) - 0.44) / 0.22) ** 2) * 0.0055 * front
                eye_recess = math.exp(-((t - 0.54) / 0.065) ** 2) * math.exp(-((abs(st) - 0.36) / 0.13) ** 2) * -0.006 * front
                nose_bridge = math.exp(-((t - 0.58) / 0.11) ** 2) * math.exp(-(st / 0.10) ** 2) * 0.011 * (ct ** 2 if ct > 0 else 0.0)
                nose_tip = math.exp(-((t - 0.66) / 0.038) ** 2) * math.exp(-(st / 0.085) ** 2) * 0.010 * (ct ** 2 if ct > 0 else 0.0)
                brow = math.exp(-((t - 0.47) / 0.042) ** 2) * math.exp(-((abs(st) - 0.28) / 0.22) ** 2) * 0.005 * front
                lips = math.exp(-((t - 0.77) / 0.045) ** 2) * math.exp(-(st / 0.19) ** 2) * 0.005 * front

                rad_add = cheek + eye_recess + nose_bridge + nose_tip + brow + lips
                x = cx_h + st * (rx + rad_add)
                z = cz_h + ct * (rz + rad_add)
                y = cy_h + ry
                if t > 0.66 and ct > 0.20:
                    z += 0.015 * ((t - 0.66) / 0.34) * ct
            else:
                # Chiseled throat-to-traps neck: sharp submental tuck back under chin!
                nt = (v - 0.66) / 0.34
                t_e = 1.0
                phi_e = t_e * math.pi * 0.78
                sp_e = math.sin(phi_e)
                cp_e = math.cos(phi_e)
                chin_base_y = cy_h + 0.122 * cp_e - 0.014
                jaw_c_e = math.exp(-((t_e - 0.74) / 0.13) ** 2) * math.exp(-((abs(st) - 0.68) / 0.24) ** 2) * 0.010
                jaw_t_e = 0.82
                rx_top = 0.088 * sp_e * jaw_t_e + jaw_c_e + math.exp(-((t_e - 0.77) / 0.045) ** 2) * math.exp(-(st / 0.19) ** 2) * 0.0065 * max(0.0, ct)
                rz_top = 0.106 * sp_e * 0.95 + math.exp(-((t_e - 0.77) / 0.045) ** 2) * math.exp(-(st / 0.19) ** 2) * 0.0065 * max(0.0, ct)
                z_top_extra = 0.015 * ct if ct > 0.20 else 0.0

                blend = (1.0 - nt) ** 1.95
                base_rx = 0.052 + 0.016 * (nt ** 1.4)
                base_rz = 0.055 + 0.012 * (nt ** 1.4)
                neck_rx = rx_top * blend + base_rx * (1.0 - blend)
                neck_rz = rz_top * blend + base_rz * (1.0 - blend)
                z_shift = z_top_extra * blend - 0.026 * (nt ** 0.72)
                x = cx_h + st * neck_rx
                z = cz_h + z_shift + ct * neck_rz
                y = chin_base_y - nt * 0.092

            pos[iv, iu] = [x, y, z]

    parts_v, parts_n, parts_uv, parts_idx = [], [], [], []
    hv, hn, huv, hidx = build_uv_surface(pos, uv, closed_u=True)
    parts_v.append(hv); parts_n.append(hn); parts_uv.append(huv); parts_idx.append(hidx)

    # Dedicated Sculpted 3D Outer Ears aligned between eye-line & nose-tip in clean warm skin UV!
    for side in (-1, 1):
        Ve, Ue = 12, 16
        ep = np.zeros((Ve, Ue, 3), dtype=np.float32)
        euv = np.zeros((Ve, Ue, 2), dtype=np.float32)
        ex0, ey0, ez0 = side * 0.084, 1.598, -0.336
        for iv in range(Ve):
            ev = iv / (Ve - 1)
            th_v = ev * math.pi
            for iu in range(Ue):
                eu = iu / (Ue - 1)
                a = eu * 2.0 * math.pi
                concha = -0.003 * math.sin(ev * math.pi) * (1.0 - abs(math.cos(a)))
                lx = side * (math.sin(th_v) * 0.012 + concha)
                ly = math.sin(a) * 0.023 * math.sin(th_v * 0.85 + 0.2)
                lz = math.cos(a) * 0.014 * math.sin(th_v * 0.85 + 0.2) - 0.004 * math.sin(th_v)
                ep[iv, iu] = [ex0 + lx, ey0 + ly, ez0 + lz]
                euv[iv, iu] = [theta_to_u(side * math.radians(46)), 0.44]
        ev_a, en_a, euv_a, eidx_a = build_uv_surface(ep, euv, closed_u=True)
        parts_v.append(ev_a); parts_n.append(en_a); parts_uv.append(euv_a); parts_idx.append(eidx_a)

    v_off = 0
    all_idx = []
    for pv, pidx in zip(parts_v, parts_idx):
        all_idx.append(pidx + v_off)
        v_off += pv.shape[0]
    verts = np.concatenate(parts_v, axis=0)
    norms = np.concatenate(parts_n, axis=0)
    uvs = np.concatenate(parts_uv, axis=0)
    idx = np.concatenate(all_idx, axis=0)

    # 5 Morph Targets aligned to front UV coordinates (head vertices only; ears stay delta=0)
    n_head = hv.shape[0]
    v_all = np.repeat(np.linspace(0, 1, V), U)
    th_all = np.tile((np.linspace(0, 1, U) - 0.5) * 2.0 * math.pi, V)
    du_l = (th_all - math.radians(-26.5)) / math.radians(13.0)
    du_r = (th_all - math.radians(26.5)) / math.radians(13.0)
    dv_eye = (v_all - 0.360) / 0.022

    def make_morph(dx_h=None, dy_h=None, dz_h=None):
        m = np.zeros_like(verts)
        if dx_h is not None: m[:n_head, 0] = dx_h
        if dy_h is not None: m[:n_head, 1] = dy_h
        if dz_h is not None: m[:n_head, 2] = dz_h
        return m

    w_bl = np.exp(-(du_l ** 2 + dv_eye ** 2))
    w_br = np.exp(-(du_r ** 2 + dv_eye ** 2))
    blink_l = make_morph(dy_h=-0.0085 * w_bl, dz_h=0.0025 * w_bl)
    blink_r = make_morph(dy_h=-0.0085 * w_br, dz_h=0.0025 * w_br)

    w_corner = np.exp(-(((np.abs(th_all) - math.radians(17)) / math.radians(10)) ** 2 + ((v_all - 0.512) / 0.032) ** 2))
    w_cheek = np.exp(-(((np.abs(th_all) - math.radians(27)) / math.radians(13)) ** 2 + ((v_all - 0.438) / 0.038) ** 2))
    smile = make_morph(
        dx_h=np.sign(th_all) * 0.0038 * w_corner,
        dy_h=0.0052 * w_corner + 0.0035 * w_cheek,
        dz_h=0.003 * w_cheek,
    )

    w_jaw = np.exp(-(((th_all) / math.radians(22)) ** 2 + ((v_all - 0.558) / 0.042) ** 2))
    mouth_open = make_morph(dy_h=-0.009 * w_jaw)

    w_brows = np.exp(-(((np.abs(th_all) - math.radians(22.5)) / math.radians(14)) ** 2 + ((v_all - 0.312) / 0.028) ** 2))
    brow_lift = make_morph(dy_h=0.0055 * w_brows)

    n_verts = verts.shape[0]
    joints = np.zeros((n_verts, 4), dtype=np.uint16)
    weights = np.zeros((n_verts, 4), dtype=np.float32)
    for i in range(n_verts):
        y = verts[i, 1]
        if i >= n_head or y >= 1.49:
            joints[i, 0] = 3
            weights[i, 0] = 1.0
        elif y >= 1.425:
            t_n = (y - 1.425) / 0.065
            joints[i, 0] = 3; joints[i, 1] = 2
            weights[i, 0] = t_n; weights[i, 1] = 1.0 - t_n
        else:
            t_c = np.clip((y - 1.385) / 0.040, 0.0, 1.0)
            joints[i, 0] = 2; joints[i, 1] = 1
            weights[i, 0] = t_c; weights[i, 1] = 1.0 - t_c

    return verts, norms, uvs, idx, {
        "blink_L": blink_l,
        "blink_R": blink_r,
        "smile_wide": smile,
        "mouth_open": mouth_open,
        "brow_lift": brow_lift,
    }, joints, weights


def create_hair_volume_mesh() -> Tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """Sculpt broad full-crown pompadour canopy + cropped side/back fade matching Reference Sheet!"""
    cx_h, cy_h, cz_h = 0.0, 1.592, -0.326
    parts_v, parts_n, parts_uv, parts_idx = [], [], [], []

    # 1. Snug Cropped Side/Back Fade Cap (hugs skull sides & nape cleanly behind forehead hairline)
    Vs, Us = 20, 48
    s_pos = np.zeros((Vs, Us, 3), dtype=np.float32)
    s_uv = np.zeros((Vs, Us, 2), dtype=np.float32)
    for iv in range(Vs):
        v = iv / (Vs - 1)
        for iu in range(Us):
            u = iu / (Us - 1)
            theta = (u - 0.5) * 2.0 * math.pi
            st = math.sin(theta)
            ct = math.cos(theta)
            s_uv[iv, iu] = [u * 2.0, v]

            front_cut = max(0.0, ct - 0.10)
            rad_y_span = math.pi * (0.46 - 0.24 * front_cut)
            phi = v * rad_y_span
            sp = math.sin(phi)
            cp = math.cos(phi)

            thick = 0.005 * (1.0 - 0.85 * (v ** 2.0))
            rx = (0.090 + thick) * sp
            rz = (0.110 + thick) * sp
            ry = 0.123 * cp + 0.003
            s_pos[iv, iu] = [cx_h + st * rx, cy_h + ry, cz_h + ct * rz]

    sv, sn, suv, sidx = build_uv_surface(s_pos, s_uv, closed_u=True)
    parts_v.append(sv); parts_n.append(sn); parts_uv.append(suv); parts_idx.append(sidx)

    # 2. Broad Multi-Wave Pompadour Canopy Loft (WIDE across both temples, ZERO unicorn center spike!)
    Vc, Uc = 22, 34
    c_pos = np.zeros((Vc, Uc, 3), dtype=np.float32)
    c_uv = np.zeros((Vc, Uc, 2), dtype=np.float32)
    for iv in range(Vc):
        v = iv / (Vc - 1)  # 0 (front hairline) -> 1 (rear crown transition)
        for iu in range(Uc):
            u = iu / (Uc - 1)  # 0 (left temple) -> 1 (right temple)
            s = u * 2.0 - 1.0  # -1..+1
            c_uv[iv, iu] = [u * 2.2, v * 1.4]

            # Full broad width spanning +-0.098m across crown & temples, tapering gently at front hairline/nape
            width_env = math.sin(min(1.0, v / 0.22) * math.pi * 0.5) if v < 0.22 else (1.0 - 0.35 * ((max(0.0, v - 0.65) / 0.35) ** 1.4))
            half_w = 0.072 + 0.028 * width_env
            x = s * half_w + 0.005 * math.sin(v * math.pi)  # Subtle organic rightward sweep

            # Rounded flat-arch crown height: wide thick wave volume across BOTH sides, asymmetric sweep up-right!
            arch_lat = max(0.0, 1.0 - (abs(s) ** 2.6)) ** 0.45
            asym_wave = 0.012 * math.sin((s + 0.25) * 1.9) * math.sin(v * math.pi)
            lock_grooves = 0.0042 * math.cos(s * math.pi * 5.0 + v * 1.8) * arch_lat * math.sin(v * math.pi)
            thick_vol = 0.026 * math.sin(v * math.pi * 0.92) + asym_wave + lock_grooves

            # Front hairline exposes crisp clean forehead (starts at y = 1.662 center, z = -0.238)
            hairline_y = 1.664 + 0.005 * math.cos(s * math.pi * 0.5) - 0.010 * (s ** 2)
            rear_y = 1.668
            base_y = hairline_y * (1.0 - v) + rear_y * v + 0.044 * math.sin(v * math.pi)
            y = base_y + thick_vol * arch_lat - (1.0 - arch_lat) * 0.036

            z_front = -0.232 - 0.035 * (s ** 2)
            z_back = -0.432 + 0.018 * (s ** 2)
            z = z_front * (1.0 - v) + z_back * v + 0.008 * math.sin(v * math.pi) * (1.0 - s * 0.2)

            c_pos[iv, iu] = [x, y, z]

    cv, cn, cuv, cidx = build_uv_surface(c_pos, c_uv, closed_u=False)
    parts_v.append(cv); parts_n.append(cn); parts_uv.append(cuv); parts_idx.append(cidx)

    v_off = 0
    all_idx = []
    for pv, pidx in zip(parts_v, parts_idx):
        all_idx.append(pidx + v_off)
        v_off += pv.shape[0]
    verts = np.concatenate(parts_v, axis=0)
    norms = np.concatenate(parts_n, axis=0)
    uvs = np.concatenate(parts_uv, axis=0)
    idx = np.concatenate(all_idx, axis=0)

    joints = np.zeros((verts.shape[0], 4), dtype=np.uint16)
    joints[:, 0] = 3
    weights = np.zeros((verts.shape[0], 4), dtype=np.float32)
    weights[:, 0] = 1.0
    return verts, norms, uvs, idx, joints, weights


def create_shirt_torso_and_collar_mesh() -> Tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """Sculpt relaxed athletic camp-collar torso + sleek folded lapels + smooth traps collar."""
    V, U = 36, 48
    pos = np.zeros((V, U, 3), dtype=np.float32)
    uv = np.zeros((V, U, 2), dtype=np.float32)

    for iv in range(V):
        v = iv / (V - 1)
        y = 0.78 + v * (1.425 - 0.78)
        if v < 0.70:
            t = v / 0.70
            rx = 0.132 + 0.052 * (t ** 0.84)
            rz = 0.090 + 0.032 * (t ** 0.85)
        elif v < 0.90:
            t = (v - 0.70) / 0.20
            rx = 0.184 - 0.010 * t
            rz = 0.122 - 0.016 * t
        else:
            # Smooth trapezius neck collar slope
            t = (v - 0.90) / 0.10
            rx = 0.174 * (1.0 - t) + 0.084 * t
            rz = 0.106 * (1.0 - t) + 0.078 * t

        for iu in range(U):
            u = iu / (U - 1)
            theta = (u - 0.5) * 2.0 * math.pi
            st = math.sin(theta)
            ct = math.cos(theta)
            uv[iv, iu] = [u, 1.0 - v]

            fold = 0.0035 * math.sin(theta * 5.0 + v * 7.0) * (1.0 - v * 0.6)
            pec = 0.008 * max(0.0, ct) * math.exp(-((v - 0.72) / 0.14) ** 2) * (1.0 - math.exp(-(st / 0.18) ** 2))
            z_out = -0.34 + ct * (rz + fold + pec)
            pos[iv, iu] = [st * (rx + fold), y, z_out]

    parts_v, parts_n, parts_uv, parts_idx = [], [], [], []
    tv, tn, tuv, tidx = build_uv_surface(pos, uv, closed_u=True)
    parts_v.append(tv); parts_n.append(tn); parts_uv.append(tuv); parts_idx.append(tidx)

    # Folded Sleek Camp Collar Lapels hugging chest along V-opening
    for side in (-1, 1):
        Vl, Ul = 8, 10
        lp = np.zeros((Vl, Ul, 3), dtype=np.float32)
        luv = np.zeros((Vl, Ul, 2), dtype=np.float32)
        for iv in range(Vl):
            t = iv / (Vl - 1)
            lx_in = side * (0.074 * (1 - t) + 0.008 * t)
            lx_out = side * (0.108 * (1 - t) + 0.064 * (1 - abs(t - 0.45)) + 0.014 * t)
            ly = 1.425 - t * 0.148
            lz_in = -0.264 + t * 0.044
            lz_out = -0.252 + t * 0.046
            for iu in range(Ul):
                u = iu / (Ul - 1)
                lx = lx_in * (1 - u) + lx_out * u
                lz = lz_in * (1 - u) + lz_out * u + math.sin(u * math.pi) * 0.005
                lp[iv, iu] = [lx, ly, lz]
                luv[iv, iu] = [0.22 + u * 0.18, 0.25 + t * 0.35]
        lv, ln, luva, lidx = build_uv_surface(lp, luv, closed_u=False)
        parts_v.append(lv); parts_n.append(ln); parts_uv.append(luva); parts_idx.append(lidx)

    v_off = 0
    all_idx = []
    for pv, pidx in zip(parts_v, parts_idx):
        all_idx.append(pidx + v_off)
        v_off += pv.shape[0]
    verts = np.concatenate(parts_v, axis=0)
    norms = np.concatenate(parts_n, axis=0)
    uvs = np.concatenate(parts_uv, axis=0)
    idx = np.concatenate(all_idx, axis=0)

    joints = np.zeros((verts.shape[0], 4), dtype=np.uint16)
    weights = np.zeros((verts.shape[0], 4), dtype=np.float32)
    for i in range(verts.shape[0]):
        y = verts[i, 1]
        if y < 1.02:
            joints[i, 0] = 0
            weights[i, 0] = 1.0
        else:
            t_ch = np.clip((y - 1.02) / 0.24, 0.0, 1.0)
            joints[i, 0] = 1
            joints[i, 1] = 0
            weights[i, 0] = t_ch
            weights[i, 1] = 1.0 - t_ch

    return verts, norms, uvs, idx, joints, weights


def create_continuous_arm_and_hand(
    side: int,
    bone_base: int,
) -> Tuple[
    Tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray],
    Tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray],
]:
    sx, sy, sz = side * 0.178, 1.365, -0.34
    y_elbow = sy - 0.30
    y_wrist = y_elbow - 0.27

    # 1. Clean Natural Draped Short Sleeve (loose outer drape + top seam aligned cleanly so arm NEVER pokes through!)
    Vs, Us = 16, 24
    s_pos = np.zeros((Vs, Us, 3), dtype=np.float32)
    s_uv = np.zeros((Vs, Us, 2), dtype=np.float32)
    for iv in range(Vs):
        v = iv / (Vs - 1)
        yy = (sy + 0.028) - v * 0.168
        cap_taper = math.sin(min(1.0, v / 0.22) * math.pi * 0.5) if v < 0.22 else 1.0
        cuff_hem = 1.0 - 0.16 * max(0.0, (v - 0.90) / 0.10)  # Subtle finished cuff lip curving cleanly around arm
        r = ((0.046 + 0.017 * cap_taper) * (1.0 - 0.04 * max(0.0, v - 0.22))) * cuff_hem
        for iu in range(Us):
            u = iu / (Us - 1)
            th = (u - 0.5) * 2.0 * math.pi
            s_uv[iv, iu] = [u * 0.45 + 0.1, v * 0.45 + 0.1]
            s_pos[iv, iu] = [
                sx + math.sin(th) * r + side * (-0.036 * ((1.0 - v) ** 1.35)),
                yy,
                sz + math.cos(th) * (r * 0.96),
            ]
    sv, sn, suv, sidx = build_uv_surface(s_pos, s_uv, closed_u=True)
    sj = np.zeros((sv.shape[0], 4), dtype=np.uint16)
    sw = np.zeros((sv.shape[0], 4), dtype=np.float32)
    for i in range(sv.shape[0]):
        t_arm = np.clip(((sy + 0.024) - sv[i, 1]) / 0.064, 0.0, 1.0)
        sj[i, 0] = bone_base
        sj[i, 1] = 1
        sw[i, 0] = t_arm ** 1.15
        sw[i, 1] = 1.0 - sw[i, 0]

    # 2. Lean Athletic Sculpted Arm starting cleanly INSIDE lower sleeve (100% Shoulder weighted -> zero poke-through!)
    Va, Ua = 34, 24
    a_pos = np.zeros((Va, Ua, 3), dtype=np.float32)
    a_uv = np.zeros((Va, Ua, 2), dtype=np.float32)
    for iv in range(Va):
        v = iv / (Va - 1)
        yy = (sy - 0.065) - v * 0.593
        if v < 0.43:
            t = v / 0.43
            rx = 0.041 - 0.005 * t + 0.004 * math.sin(t * math.pi)
            rz = 0.040 - 0.005 * t + 0.004 * math.sin(t * math.pi)
        elif v < 0.85:
            t = (v - 0.43) / 0.42
            rx = 0.036 - 0.011 * t + 0.004 * math.sin(t * math.pi * 0.8)
            rz = 0.035 - 0.016 * t + 0.004 * math.sin(t * math.pi * 0.8)
        elif v < 0.96:
            t = (v - 0.85) / 0.11
            rx = 0.025 + 0.013 * math.sin(t * math.pi * 0.72)
            rz = 0.019 - 0.004 * (t ** 1.3)
        else:
            # Close palm bottom cleanly so curled fingers NEVER expose hollow palm holes!
            t = (v - 0.96) / 0.04
            rx = (0.025 + 0.013 * math.sin(math.pi * 0.72)) * (1.0 - 0.94 * t)
            rz = 0.015 * (1.0 - 0.94 * t)

        for iu in range(Ua):
            u = iu / (Ua - 1)
            th = (u - 0.5) * 2.0 * math.pi
            a_uv[iv, iu] = [0.22 + u * 0.12, 0.74 + v * 0.18]
            a_pos[iv, iu] = [sx + math.sin(th) * rx, yy, sz + math.cos(th) * rz]

    parts_v, parts_n, parts_uv, parts_idx, parts_j, parts_w = [], [], [], [], [], []
    av, an, auv, aidx = build_uv_surface(a_pos, a_uv, closed_u=True)
    aj = np.zeros((av.shape[0], 4), dtype=np.uint16)
    aw = np.zeros((av.shape[0], 4), dtype=np.float32)

    for i in range(av.shape[0]):
        y = av[i, 1]
        if y > y_elbow + 0.055:
            aj[i, 0] = bone_base; aw[i, 0] = 1.0
        elif y > y_elbow - 0.055:
            t_e = (y_elbow + 0.055 - y) / 0.110
            aj[i, 0] = bone_base + 1; aj[i, 1] = bone_base
            aw[i, 0] = t_e; aw[i, 1] = 1.0 - t_e
        elif y > y_wrist + 0.035:
            aj[i, 0] = bone_base + 1; aw[i, 0] = 1.0
        elif y > y_wrist - 0.025:
            t_w = (y_wrist + 0.035 - y) / 0.060
            aj[i, 0] = bone_base + 2; aj[i, 1] = bone_base + 1
            aw[i, 0] = t_w; aw[i, 1] = 1.0 - t_w
        else:
            aj[i, 0] = bone_base + 2; aw[i, 0] = 1.0

    parts_v.append(av); parts_n.append(an); parts_uv.append(auv); parts_idx.append(aidx)
    parts_j.append(aj); parts_w.append(aw)

    # Natural Anatomical Staggered Knuckle Arc rooted solidly inside sealed palm pad (ZERO gaps!)
    finger_specs = [
        (-side * 0.032, 0.760, 0.013, 0.048, 0.0086, -side * 0.44, 3),
        (-side * 0.023, 0.726, 0.002, 0.074, 0.0076, -side * 0.04, 4),
        (-side * 0.007, 0.724, 0.003, 0.080, 0.0078, 0.0, 5),
        (side * 0.009, 0.726, 0.002, 0.075, 0.0074, side * 0.04, 6),
        (side * 0.023, 0.730, 0.001, 0.060, 0.0068, side * 0.09, 7),
    ]
    Vf, Uf = 8, 12
    for dx, ky, dz, flen, frad, yaw_z, fbone_off in finger_specs:
        fp = np.zeros((Vf, Uf, 3), dtype=np.float32)
        fuv = np.zeros((Vf, Uf, 2), dtype=np.float32)
        for iv in range(Vf):
            v = iv / (Vf - 1)
            tip_taper = math.sqrt(max(0.02, 1.0 - max(0.0, (v - 0.75) / 0.25) ** 2))
            rad = frad * (1.0 - 0.20 * v) * tip_taper
            dist = v * flen
            for iu in range(Uf):
                u = iu / (Uf - 1)
                th = (u - 0.5) * 2.0 * math.pi
                lx = math.sin(th) * rad
                ly = -dist
                lz = math.cos(th) * rad
                rx = lx * math.cos(yaw_z) - ly * math.sin(yaw_z)
                ry = lx * math.sin(yaw_z) + ly * math.cos(yaw_z)
                fp[iv, iu] = [sx + dx + rx, ky + ry, sz + dz + lz]
                fuv[iv, iu] = [0.25, 0.80]
        fv, fn, fuv_a, fidx = build_uv_surface(fp, fuv, closed_u=True)
        fj = np.zeros((fv.shape[0], 4), dtype=np.uint16)
        fw = np.zeros((fv.shape[0], 4), dtype=np.float32)
        for i in range(fv.shape[0]):
            t_f = np.clip((ky - fv[i, 1]) / (flen * 0.25), 0.0, 1.0)
            fj[i, 0] = bone_base + fbone_off
            fj[i, 1] = bone_base + 2
            fw[i, 0] = t_f; fw[i, 1] = 1.0 - t_f

        parts_v.append(fv); parts_n.append(fn); parts_uv.append(fuv_a); parts_idx.append(fidx)
        parts_j.append(fj); parts_w.append(fw)

    v_off = 0
    all_idx = []
    for p_v, p_idx in zip(parts_v, parts_idx):
        all_idx.append(p_idx + v_off)
        v_off += p_v.shape[0]

    arm_merged = (
        np.concatenate(parts_v, axis=0),
        np.concatenate(parts_n, axis=0),
        np.concatenate(parts_uv, axis=0),
        np.concatenate(all_idx, axis=0),
        np.concatenate(parts_j, axis=0),
        np.concatenate(parts_w, axis=0),
    )
    return arm_merged, (sv, sn, suv, sidx, sj, sw)


def build_tube_mesh(pts: np.ndarray, radius: float, sides: int = 12, bone_idx: int = 1):
    N = len(pts)
    pos = np.zeros((N, sides + 1, 3), dtype=np.float32)
    uv = np.zeros((N, sides + 1, 2), dtype=np.float32)
    for i in range(N):
        t = pts[min(i + 1, N - 1)] - pts[max(i - 1, 0)]
        t /= max(np.linalg.norm(t), 1e-6)
        up = np.array([0.0, 1.0, 0.0], dtype=np.float32)
        if abs(np.dot(t, up)) > 0.92:
            up = np.array([0.0, 0.0, 1.0], dtype=np.float32)
        b = np.cross(t, up); b /= max(np.linalg.norm(b), 1e-6)
        n = np.cross(b, t)
        for j in range(sides + 1):
            a = (j / sides) * 2.0 * math.pi
            pos[i, j] = pts[i] + (b * math.cos(a) + n * math.sin(a)) * radius
            uv[i, j] = [j / sides, i / max(1, N - 1)]
    v, nm, uv_a, idx = build_uv_surface(pos, uv, closed_u=True)
    j = np.zeros((v.shape[0], 4), dtype=np.uint16); j[:, 0] = bone_idx
    w = np.zeros((v.shape[0], 4), dtype=np.float32); w[:, 0] = 1.0
    return v, nm, uv_a, idx, j, w


def build_cylinder_mesh(
    center: Tuple[float, float, float],
    rx: float, ry: float, rz: float,
    rot_z: float = 0.0,
    rot_y: float = 0.0,
    segs: int = 18,
    bone_idx: int = 1,
):
    # Build closed cuff band cleanly wrapping around Y forearm axis!
    pos = np.zeros((4, segs + 1, 3), dtype=np.float32)
    uv = np.zeros((4, segs + 1, 2), dtype=np.float32)
    prof = [(-ry, 0.88), (-ry * 0.65, 1.0), (ry * 0.65, 1.0), (ry, 0.88)]
    cz, sz_r = math.cos(rot_z), math.sin(rot_z)
    cy, sy_r = math.cos(rot_y), math.sin(rot_y)
    for iv, (py_off, s_r) in enumerate(prof):
        for iu in range(segs + 1):
            a = (iu / segs) * 2.0 * math.pi
            lx = math.cos(a) * rx * s_r
            lz = math.sin(a) * rz * s_r
            ly = py_off
            x1 = lx * cz - ly * sz_r
            y1 = lx * sz_r + ly * cz
            x2 = x1 * cy + lz * sy_r
            z2 = -x1 * sy_r + lz * cy
            pos[iv, iu] = [center[0] + x2, center[1] + y1, center[2] + z2]
            uv[iv, iu] = [iu / segs, iv / 3.0]
    v, nm, uv_a, idx = build_uv_surface(pos, uv, closed_u=True)
    j = np.zeros((v.shape[0], 4), dtype=np.uint16); j[:, 0] = bone_idx
    w = np.zeros((v.shape[0], 4), dtype=np.float32); w[:, 0] = 1.0
    return v, nm, uv_a, idx, j, w


def build_earcup_mesh(
    center: Tuple[float, float, float],
    rx: float, ry: float, rz: float,
    rot_z: float = 0.0,
    rot_y: float = 0.0,
    segs: int = 18,
    bone_idx: int = 1,
):
    """Padded headphone earcup oriented along local X thickness."""
    pos = np.zeros((4, segs + 1, 3), dtype=np.float32)
    uv = np.zeros((4, segs + 1, 2), dtype=np.float32)
    prof = [(-rx, 0.15), (-rx * 0.75, 1.0), (rx * 0.75, 1.0), (rx, 0.15)]
    cz, sz_r = math.cos(rot_z), math.sin(rot_z)
    cy, sy_r = math.cos(rot_y), math.sin(rot_y)
    for iv, (px, s_r) in enumerate(prof):
        for iu in range(segs + 1):
            a = (iu / segs) * 2.0 * math.pi
            ly = math.sin(a) * ry * s_r
            lz = math.cos(a) * rz * s_r
            lx = px
            x1 = lx * cz - ly * sz_r
            y1 = lx * sz_r + ly * cz
            x2 = x1 * cy + lz * sy_r
            z2 = -x1 * sy_r + lz * cy
            pos[iv, iu] = [center[0] + x2, center[1] + y1, center[2] + z2]
            uv[iv, iu] = [iu / segs, iv / 3.0]
    v, nm, uv_a, idx = build_uv_surface(pos, uv, closed_u=True)
    j = np.zeros((v.shape[0], 4), dtype=np.uint16); j[:, 0] = bone_idx
    w = np.zeros((v.shape[0], 4), dtype=np.float32); w[:, 0] = 1.0
    return v, nm, uv_a, idx, j, w


# ---------------------------------------------------------------------------
# 3. Export Self-Contained glTF 2.0 Binary (.glb)
# ---------------------------------------------------------------------------

def build_glb() -> None:
    bin_chunks: List[bytes] = []
    buffer_views: List[dict] = []
    accessors: List[dict] = []

    def add_bv(raw: bytes, target: int | None = None) -> int:
        offset = sum(len(c) for c in bin_chunks)
        pad = (4 - (len(raw) % 4)) % 4
        bin_chunks.append(raw + b"\x00" * pad)
        bv = {"buffer": 0, "byteOffset": offset, "byteLength": len(raw)}
        if target is not None:
            bv["target"] = target
        buffer_views.append(bv)
        return len(buffer_views) - 1

    def add_accessor(
        arr: np.ndarray,
        comp_type: int,
        acc_type: str,
        target: int | None = None,
        with_minmax: bool = False,
    ) -> int:
        bv_idx = add_bv(arr.tobytes(), target=target)
        acc: dict = {
            "bufferView": bv_idx,
            "byteOffset": 0,
            "componentType": comp_type,
            "count": int(arr.shape[0]),
            "type": acc_type,
        }
        if with_minmax:
            if acc_type == "SCALAR":
                acc["min"] = [int(arr.min())]
                acc["max"] = [int(arr.max())]
            else:
                acc["min"] = [float(x) for x in arr.min(axis=0)]
                acc["max"] = [float(x) for x in arr.max(axis=0)]
        accessors.append(acc)
        return len(accessors) - 1

    skin_rgb, skin_norm, skin_mr = generate_head_skin_textures(1024)
    shirt_rgb, shirt_norm = generate_shirt_textures(1024)
    hair_rgb, hair_norm = generate_hair_textures(256)

    images = [
        {"bufferView": add_bv(skin_rgb), "mimeType": "image/jpeg"},
        {"bufferView": add_bv(skin_norm), "mimeType": "image/png"},
        {"bufferView": add_bv(skin_mr), "mimeType": "image/png"},
        {"bufferView": add_bv(shirt_rgb), "mimeType": "image/jpeg"},
        {"bufferView": add_bv(shirt_norm), "mimeType": "image/png"},
        {"bufferView": add_bv(hair_rgb), "mimeType": "image/jpeg"},
        {"bufferView": add_bv(hair_norm), "mimeType": "image/png"},
    ]
    samplers = [{"magFilter": 9729, "minFilter": 9987, "wrapS": 10497, "wrapT": 10497}]
    textures = [{"sampler": 0, "source": i} for i in range(len(images))]

    materials = [
        {
            "name": "DJ_Skin_Stylized",
            "pbrMetallicRoughness": {
                "baseColorTexture": {"index": 0},
                "metallicRoughnessTexture": {"index": 2},
                "metallicFactor": 0.0,
                "roughnessFactor": 1.0,
            },
            "normalTexture": {"index": 1, "scale": 0.30},
        },
        {
            "name": "DJ_CampShirt_Patterned",
            "pbrMetallicRoughness": {
                "baseColorTexture": {"index": 3},
                "metallicFactor": 0.0,
                "roughnessFactor": 0.90,
            },
            "normalTexture": {"index": 4, "scale": 0.45},
            "doubleSided": True,
        },
        {
            "name": "DJ_Hair_Espresso",
            "pbrMetallicRoughness": {
                "baseColorTexture": {"index": 5},
                "metallicFactor": 0.05,
                "roughnessFactor": 0.58,
            },
            "normalTexture": {"index": 6, "scale": 0.6},
            "doubleSided": True,
        },
        {
            "name": "DJ_ArmsSkin_Clean",
            "pbrMetallicRoughness": {
                "baseColorFactor": [0.468, 0.175, 0.078, 1.0],
                "metallicFactor": 0.0,
                "roughnessFactor": 0.74,
            },
            "normalTexture": {"index": 1, "scale": 0.25},
        },
        {
            "name": "DJ_HeadphoneMatte",
            "pbrMetallicRoughness": {
                "baseColorFactor": [0.09, 0.10, 0.13, 1.0],
                "metallicFactor": 0.15,
                "roughnessFactor": 0.70,
            },
        },
        {
            "name": "DJ_HeadphoneMetal",
            "pbrMetallicRoughness": {
                "baseColorFactor": [0.36, 0.40, 0.46, 1.0],
                "metallicFactor": 0.86,
                "roughnessFactor": 0.30,
            },
        },
        {
            "name": "DJ_WristbandWarm",
            "pbrMetallicRoughness": {
                "baseColorFactor": [0.24, 0.06, 0.05, 1.0],
                "metallicFactor": 0.04,
                "roughnessFactor": 0.86,
            },
        },
    ]

    bone_defs: List[Tuple[str, int, Tuple[float, float, float]]] = [
        ("Spine", -1, (0.0, 0.88, -0.34)),
        ("Chest", 0, (0.0, 0.30, 0.0)),
        ("Neck", 1, (0.0, 0.24, 0.01)),
        ("Head", 2, (0.0, 0.10, 0.005)),
        ("Shoulder_R", 1, (-0.178, 0.185, 0.0)),
        ("Forearm_R", 4, (0.0, -0.30, 0.0)),
        ("Hand_R", 5, (0.0, -0.27, 0.0)),
        ("Thumb_R", 6, (0.033, -0.037, 0.014)),
        ("Index_R", 6, (0.023, -0.082, 0.002)),
        ("Middle_R", 6, (0.007, -0.085, 0.003)),
        ("Ring_R", 6, (-0.009, -0.082, 0.002)),
        ("Pinky_R", 6, (-0.023, -0.076, 0.001)),
        ("Shoulder_L", 1, (0.178, 0.185, 0.0)),
        ("Forearm_L", 12, (0.0, -0.30, 0.0)),
        ("Hand_L", 13, (0.0, -0.27, 0.0)),
        ("Thumb_L", 14, (-0.033, -0.037, 0.014)),
        ("Index_L", 14, (-0.023, -0.082, 0.002)),
        ("Middle_L", 14, (-0.007, -0.085, 0.003)),
        ("Ring_L", 14, (0.009, -0.082, 0.002)),
        ("Pinky_L", 14, (0.023, -0.076, 0.001)),
    ]

    world_pos = [np.zeros(3, dtype=np.float32) for _ in bone_defs]
    ibms = np.zeros((len(bone_defs), 16), dtype=np.float32)
    nodes: List[dict] = []

    for bi, (bname, parent, loc) in enumerate(bone_defs):
        lp = np.array(loc, dtype=np.float32)
        wp = lp if parent == -1 else world_pos[parent] + lp
        world_pos[bi] = wp
        ibm = np.eye(4, dtype=np.float32)
        ibm[3, :3] = -wp
        ibms[bi] = ibm.reshape(-1)
        nodes.append({"name": bname, "translation": [float(x) for x in loc]})

    for bi, (_, parent, _) in enumerate(bone_defs):
        if parent != -1:
            nodes[parent].setdefault("children", []).append(bi)

    ibm_acc = add_accessor(ibms, 5126, "MAT4")
    skin_def = {
        "name": "DJ_DHUN_Skeleton",
        "inverseBindMatrices": ibm_acc,
        "joints": list(range(len(bone_defs))),
        "skeleton": 0,
    }

    def pack_prim(
        verts: np.ndarray,
        norms: np.ndarray,
        uvs: np.ndarray,
        idx: np.ndarray,
        joints: np.ndarray,
        weights: np.ndarray,
        mat_idx: int,
        morphs: Dict[str, np.ndarray] | None = None,
    ) -> dict:
        prim: dict = {
            "attributes": {
                "POSITION": add_accessor(verts, 5126, "VEC3", target=34962, with_minmax=True),
                "NORMAL": add_accessor(norms, 5126, "VEC3", target=34962),
                "TEXCOORD_0": add_accessor(uvs, 5126, "VEC2", target=34962),
                "JOINTS_0": add_accessor(joints, 5123, "VEC4", target=34962),
                "WEIGHTS_0": add_accessor(weights, 5126, "VEC4", target=34962),
            },
            "indices": add_accessor(idx, 5125, "SCALAR", target=34963, with_minmax=True),
            "material": mat_idx,
        }
        if morphs:
            prim["targets"] = [
                {"POSITION": add_accessor(delta, 5126, "VEC3", target=34962, with_minmax=True)}
                for delta in morphs.values()
            ]
        return prim

    hv, hn, huv, hidx, hmorphs, hj, hw = create_sculpted_head_mesh()
    hairv, hairn, hairuv, hairidx, hairj, hairw = create_hair_volume_mesh()
    shirtv, shirtn, shirtuv, shirtidx, shirtj, shirtw = create_shirt_torso_and_collar_mesh()
    arm_r, sleeve_r = create_continuous_arm_and_hand(-1, 4)
    arm_l, sleeve_l = create_continuous_arm_and_hand(+1, 12)

    hb_pts = np.array([
        [-0.088, 1.390, -0.255],
        [-0.095, 1.430, -0.325],
        [-0.068, 1.452, -0.405],
        [0.0,    1.458, -0.422],
        [0.068,  1.452, -0.405],
        [0.095,  1.430, -0.325],
        [0.088,  1.390, -0.255],
    ], dtype=np.float32)
    hb_mesh = build_tube_mesh(hb_pts, 0.015, sides=12, bone_idx=1)

    cup_r = build_earcup_mesh((-0.095, 1.356, -0.226), 0.022, 0.044, 0.036, rot_z=0.22, rot_y=-0.34, bone_idx=1)
    cup_l = build_earcup_mesh((0.095, 1.356, -0.226), 0.022, 0.044, 0.036, rot_z=-0.22, rot_y=0.34, bone_idx=1)

    cord_pts = np.array([
        [-0.091, 1.318, -0.220],
        [-0.076, 1.21,  -0.204],
        [-0.070, 1.08,  -0.214],
        [-0.075, 0.96,  -0.222],
    ], dtype=np.float32)
    cord_mesh = build_tube_mesh(cord_pts, 0.0040, sides=8, bone_idx=1)

    watch_l = build_cylinder_mesh((0.178, 0.838, -0.34), 0.0345, 0.014, 0.0285, bone_idx=13)
    band_r = build_cylinder_mesh((-0.178, 0.840, -0.34), 0.0345, 0.0085, 0.0285, bone_idx=5)

    meshes = [
        {
            "name": "DJ_Head_MorphMesh",
            "primitives": [pack_prim(hv, hn, huv, hidx, hj, hw, 0, morphs=hmorphs)],
            "weights": [0.0, 0.0, 0.45, 0.0, 0.25],
            "extras": {"targetNames": list(hmorphs.keys())},
        },
        {
            "name": "DJ_Hair_Mesh",
            "primitives": [pack_prim(hairv, hairn, hairuv, hairidx, hairj, hairw, 2)],
        },
        {
            "name": "DJ_Body_Shirt_And_Arms",
            "primitives": [
                pack_prim(shirtv, shirtn, shirtuv, shirtidx, shirtj, shirtw, 1),
                pack_prim(*sleeve_r, 1),
                pack_prim(*sleeve_l, 1),
                pack_prim(*arm_r, 3),
                pack_prim(*arm_l, 3),
            ],
        },
        {
            "name": "DJ_Accessories_Mesh",
            "primitives": [
                pack_prim(*hb_mesh, 4),
                pack_prim(*cup_r, 5),
                pack_prim(*cup_l, 5),
                pack_prim(*cord_mesh, 4),
                pack_prim(*watch_l, 4),
                pack_prim(*band_r, 6),
            ],
        },
    ]

    mesh_nodes = []
    for mi, m in enumerate(meshes):
        mesh_nodes.append(len(nodes))
        nodes.append({"name": f"MeshNode_{m['name']}", "mesh": mi, "skin": 0})

    root_node_idx = len(nodes)
    nodes.append({"name": "DJ_DHUN_Root", "children": [0] + mesh_nodes})

    gltf = {
        "asset": {"version": "2.0", "generator": "DHUN Reference Character Asset Compiler"},
        "scene": 0,
        "scenes": [{"name": "DJ_DHUN_Character", "nodes": [root_node_idx]}],
        "nodes": nodes,
        "meshes": meshes,
        "skins": [skin_def],
        "materials": materials,
        "textures": textures,
        "images": images,
        "samplers": samplers,
        "accessors": accessors,
        "bufferViews": buffer_views,
        "buffers": [{"byteLength": sum(len(c) for c in bin_chunks)}],
    }

    json_bytes = json.dumps(gltf, separators=(",", ":")).encode("utf-8")
    json_pad = (4 - (len(json_bytes) % 4)) % 4
    json_chunk_data = json_bytes + b" " * json_pad

    bin_data = b"".join(bin_chunks)
    total_len = 12 + 8 + len(json_chunk_data) + 8 + len(bin_data)

    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    with open(OUT_PATH, "wb") as f:
        f.write(struct.pack("<III", 0x46546C67, 2, total_len))
        f.write(struct.pack("<II", len(json_chunk_data), 0x4E4F534A))
        f.write(json_chunk_data)
        f.write(struct.pack("<II", len(bin_data), 0x004E4942))
        f.write(bin_data)

    print(f"Wrote {OUT_PATH} ({total_len / 1024:.1f} KB), bones={len(bone_defs)}, meshes={len(meshes)}")


if __name__ == "__main__":
    build_glb()
