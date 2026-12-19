"""
Generate crisp procedural sci-fi PBR texture maps (PNG) using numpy + Blender's image writer
so that glTF export packs authentic panel seams, subtle grime, brushed titanium, and roughness
variation directly inside ship.glb and ring_module.glb.
"""
import os
import math
import numpy as np
import bpy


def _hash2(x, y, seed=0):
    n = np.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453123
    return n - np.floor(n)


def _value_noise(size, freq, seed=0):
    y = np.linspace(0, freq, size, endpoint=False)
    x = np.linspace(0, freq, size, endpoint=False)
    gx, gy = np.meshgrid(x, y)
    ix = np.floor(gx).astype(np.int32)
    iy = np.floor(gy).astype(np.int32)
    fx = gx - ix
    fy = gy - iy
    ux = fx * fx * (3.0 - 2.0 * fx)
    uy = fy * fy * (3.0 - 2.0 * fy)
    ix0 = ix % freq
    iy0 = iy % freq
    ix1 = (ix + 1) % freq
    iy1 = (iy + 1) % freq
    a = _hash2(ix0, iy0, seed)
    b = _hash2(ix1, iy0, seed)
    c = _hash2(ix0, iy1, seed)
    d = _hash2(ix1, iy1, seed)
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy


def _fbm(size, base_freq=4, octaves=4, seed=0):
    acc = np.zeros((size, size), dtype=np.float32)
    amp = 0.5
    norm = 0.0
    freq = base_freq
    for i in range(octaves):
        acc += amp * _value_noise(size, freq, seed + i * 17)
        norm += amp
        amp *= 0.5
        freq *= 2
    return acc / norm


def _height_to_normal(h, strength=3.0):
    dx = (np.roll(h, -1, axis=1) - np.roll(h, 1, axis=1)) * strength
    dy = (np.roll(h, -1, axis=0) - np.roll(h, 1, axis=0)) * strength
    nx = -dx
    ny = -dy
    nz = np.ones_like(h)
    inv_len = 1.0 / np.sqrt(nx * nx + ny * ny + nz * nz + 1e-8)
    rgb = np.stack([
        nx * inv_len * 0.5 + 0.5,
        ny * inv_len * 0.5 + 0.5,
        nz * inv_len * 0.5 + 0.5,
    ], axis=-1)
    return np.clip(rgb, 0.0, 1.0)


def _save_png(arr_rgb, path, colorspace='sRGB'):
    """arr_rgb: (H, W, 3) float32 in [0, 1]."""
    h, w, c = arr_rgb.shape
    rgba = np.ones((h, w, 4), dtype=np.float32)
    rgba[..., :c] = np.clip(arr_rgb, 0.0, 1.0)
    # Flip vertically because Blender image pixels start bottom-left
    img = bpy.data.images.new(os.path.basename(path), width=w, height=h, alpha=False)
    img.colorspace_settings.name = colorspace
    img.pixels.foreach_set(rgba.ravel())
    img.filepath_raw = path
    img.file_format = 'PNG'
    img.save()
    bpy.data.images.remove(img)


def _make_panel_mask(size, divisions_x=4, divisions_y=4, seed=10):
    """Creates crisp sci-fi hull panel grid with staggered seams and fasteners."""
    yy, xx = np.meshgrid(np.linspace(0, 1, size, endpoint=False),
                         np.linspace(0, 1, size, endpoint=False), indexing='ij')
    panel_id = np.zeros((size, size), dtype=np.float32)
    seam = np.zeros((size, size), dtype=np.float32)
    rivet = np.zeros((size, size), dtype=np.float32)

    cell_y = np.floor(yy * divisions_y).astype(np.int32)
    fy = (yy * divisions_y) - cell_y
    # Stagger alternate rows slightly for aerospace realism
    stagger = (cell_y % 2) * 0.37
    sx = (xx * divisions_x + stagger) % divisions_x
    cell_x = np.floor(sx).astype(np.int32)
    fx = sx - cell_x

    panel_id = _hash2(cell_x, cell_y, seed)

    # Secondary sub-panel split on some cells
    sub_mask = (panel_id > 0.55)
    fx_s = np.where(sub_mask, (fx * 2.0) % 1.0, fx)
    fy_s = np.where(sub_mask, fy, fy)

    w_x = 0.011
    w_y = 0.014
    d_edge = np.minimum(np.minimum(fx_s, 1.0 - fx_s), np.minimum(fy_s, 1.0 - fy_s))
    seam = np.clip(1.0 - (d_edge / 0.014), 0.0, 1.0)
    seam = seam * seam

    # Tiny bevel highlight adjacent to seam
    bevel_lip = np.exp(-((d_edge - 0.020) ** 2) / (0.008 ** 2)) * 0.35

    # Corner rivets / fasteners
    rx = np.minimum(np.abs(fx_s - 0.055), np.abs(fx_s - 0.945))
    ry = np.minimum(np.abs(fy_s - 0.07), np.abs(fy_s - 0.93))
    rdist = np.sqrt(rx * rx + ry * ry)
    rivet = np.clip(1.0 - rdist / 0.012, 0.0, 1.0)

    # Larger structural seam line across the whole sheet
    major_x = np.clip(1.0 - np.minimum(xx, 1.0 - xx) / 0.006, 0.0, 1.0)
    major_y = np.clip(1.0 - np.minimum(np.abs(yy - 0.5), np.minimum(yy, 1.0 - yy)) / 0.006, 0.0, 1.0)
    seam = np.clip(seam + np.maximum(major_x, major_y) * 0.9, 0.0, 1.0)

    height = 0.65 + (panel_id - 0.5) * 0.06 - seam * 0.55 - rivet * 0.16 + bevel_lip * 0.08
    return panel_id, seam, rivet, np.clip(height, 0.0, 1.0)


def generate_all_textures(out_dir):
    os.makedirs(out_dir, exist_ok=True)
    size = 1024

    # 1. Matte Ceramic White Spacecraft Hull (Albeo + Roughness + Normal)
    pid, seam, rivet, height = _make_panel_mask(size, divisions_x=5, divisions_y=6, seed=11)
    noise_lo = _fbm(size, base_freq=4, octaves=4, seed=21)
    noise_hi = _fbm(size, base_freq=16, octaves=3, seed=31)
    # Subtle micro-streaking along flight direction (Y axis)
    streak = np.repeat(_fbm(size, base_freq=24, octaves=2, seed=41)[0:1, :], size, axis=0)
    streak = 0.55 * streak + 0.45 * _fbm(size, base_freq=8, octaves=3, seed=43)

    # Base warm-cool aerospace ceramic white (#D6D7D3 range, NEVER blown-out pure white)
    base_val = 0.72 + (pid - 0.5) * 0.085 - (noise_lo - 0.5) * 0.075 - (streak - 0.5) * 0.045
    grime = np.clip((seam * 0.7 + (1.0 - noise_lo) * 0.25) * 0.42, 0.0, 0.55)
    c_r = base_val * (1.0 - grime * 0.55) + 0.012
    c_g = base_val * (1.0 - grime * 0.56) + 0.008
    c_b = base_val * (1.0 - grime * 0.52) - 0.004
    # Subtle industrial stencil lines on a couple panels
    albedo_ceramic = np.stack([c_r, c_g, c_b], axis=-1)
    albedo_ceramic *= (1.0 - rivet[..., None] * 0.28)
    _save_png(albedo_ceramic, os.path.join(out_dir, 'ceramic_albedo.png'), 'sRGB')

    rough_ceramic = 0.44 + (1.0 - pid) * 0.10 + (noise_hi - 0.5) * 0.14 + grime * 0.22 + seam * 0.24
    rough_ceramic = np.clip(rough_ceramic, 0.28, 0.88)
    _save_png(np.stack([rough_ceramic]*3, axis=-1), os.path.join(out_dir, 'ceramic_rough.png'), 'Non-Color')

    height_c = np.clip(height + (noise_hi - 0.5) * 0.04, 0.0, 1.0)
    normal_ceramic = _height_to_normal(height_c, strength=5.0)
    _save_png(normal_ceramic, os.path.join(out_dir, 'ceramic_normal.png'), 'Non-Color')

    # 2. Brushed Dark Titanium Metal (Structure, Ribs, Belly Frame, Dyson Truss)
    pid_t, seam_t, rivet_t, height_t = _make_panel_mask(size, divisions_x=4, divisions_y=4, seed=71)
    # Fine horizontal brushed grain
    brush_seed = _hash2(np.arange(size)[None, :] * 0.1, np.arange(size)[:, None] * 1.0, seed=99)
    brush_lo = _fbm(size, base_freq=8, octaves=3, seed=55)
    brush = 0.5 * brush_seed + 0.5 * np.repeat(brush_lo[:, 0:1], size, axis=1)
    brush = (brush - 0.5) * 0.06
    ti_base = 0.36 + (pid_t - 0.5) * 0.08 + brush - seam_t * 0.12
    ti_albedo = np.stack([ti_base * 0.94, ti_base * 0.99, ti_base * 1.08], axis=-1)
    ti_albedo *= (1.0 - rivet_t[..., None] * 0.22)
    _save_png(ti_albedo, os.path.join(out_dir, 'titanium_albedo.png'), 'sRGB')

    ti_rough = 0.32 + (1.0 - pid_t) * 0.12 + (brush_lo - 0.5) * 0.14 + seam_t * 0.26
    ti_rough = np.clip(ti_rough, 0.22, 0.72)
    _save_png(np.stack([ti_rough]*3, axis=-1), os.path.join(out_dir, 'titanium_rough.png'), 'Non-Color')

    ti_norm = _height_to_normal(np.clip(height_t + brush * 0.45, 0.0, 1.0), strength=4.2)
    _save_png(ti_norm, os.path.join(out_dir, 'titanium_normal.png'), 'Non-Color')

    # 3. Dark Burnt-Orange Aerospace Hazard Stripe Material
    yy, xx = np.meshgrid(np.linspace(0, 1, size, endpoint=False),
                         np.linspace(0, 1, size, endpoint=False), indexing='ij')
    wear = _fbm(size, base_freq=10, octaves=4, seed=123)
    stripe = (((xx + yy * 1.2) * 10.0) % 1.0)
    is_orange = (stripe < 0.62).astype(np.float32)
    # Mix burnt aerospace orange (#B84A14) with charcoal dark trim
    or_r = np.where(is_orange > 0.5, 0.72, 0.14) * (0.85 + wear * 0.25)
    or_g = np.where(is_orange > 0.5, 0.27, 0.15) * (0.85 + wear * 0.25)
    or_b = np.where(is_orange > 0.5, 0.08, 0.17) * (0.85 + wear * 0.25)
    _save_png(np.stack([or_r, or_g, or_b], axis=-1), os.path.join(out_dir, 'orange_albedo.png'), 'sRGB')
    or_rough = np.clip(0.42 + wear * 0.22, 0.30, 0.78)
    _save_png(np.stack([or_rough]*3, axis=-1), os.path.join(out_dir, 'orange_rough.png'), 'Non-Color')

    # 4. Heat Shield Dark Carbon Tiles (belly / leading edges / ring blast plates)
    pid_h, seam_h, _, height_h = _make_panel_mask(size, divisions_x=10, divisions_y=12, seed=201)
    wear_h = _fbm(size, base_freq=8, octaves=4, seed=209)
    hs_val = 0.11 + (pid_h - 0.5) * 0.045 - seam_h * 0.055 + (wear_h - 0.5) * 0.035
    hs_albedo = np.stack([hs_val * 1.02, hs_val * 0.99, hs_val * 0.96], axis=-1)
    _save_png(hs_albedo, os.path.join(out_dir, 'heatshield_albedo.png'), 'sRGB')
    hs_rough = np.clip(0.58 + (1.0 - pid_h) * 0.18 + wear_h * 0.18 + seam_h * 0.16, 0.42, 0.92)
    _save_png(np.stack([hs_rough]*3, axis=-1), os.path.join(out_dir, 'heatshield_rough.png'), 'Non-Color')
    _save_png(_height_to_normal(height_h, strength=6.5), os.path.join(out_dir, 'heatshield_normal.png'), 'Non-Color')

    # 5. Dyson Ring Weathered Hull (heavier grime, larger structural panel seams)
    pid_r, seam_r, rivet_r, height_r = _make_panel_mask(size, divisions_x=6, divisions_y=3, seed=307)
    wear_r = _fbm(size, base_freq=6, octaves=4, seed=313)
    rust = np.clip((wear_r - 0.64) * 1.3, 0.0, 0.18)
    dr_base = 0.44 + (pid_r - 0.5) * 0.12 - seam_r * 0.16 - (1.0 - wear_r) * 0.08
    dr_r = dr_base * 0.98 + rust * 0.14
    dr_g = dr_base * 0.98 + rust * 0.06
    dr_b = dr_base * 1.04 - rust * 0.03
    _save_png(np.stack([dr_r, dr_g, dr_b], axis=-1), os.path.join(out_dir, 'ring_armor_albedo.png'), 'sRGB')
    dr_rough = np.clip(0.38 + (1.0 - pid_r) * 0.14 + wear_r * 0.18 + seam_r * 0.26, 0.26, 0.85)
    _save_png(np.stack([dr_rough]*3, axis=-1), os.path.join(out_dir, 'ring_armor_rough.png'), 'Non-Color')
    _save_png(_height_to_normal(height_r, strength=6.0), os.path.join(out_dir, 'ring_armor_normal.png'), 'Non-Color')

    print(f"[textures] Generated procedural PBR maps in {out_dir}")
