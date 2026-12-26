#!/usr/bin/env python3
"""Generate crisp dark-mode icons for Reader Timeline for Gemini using Pillow.

Produces:
- icon-128.png: CWS-compliant 96x96 centered artwork with 16px transparent margin on all sides.
- icon-48.png, icon-32.png, icon-16.png: tighter toolbar margins for crisp legibility at small sizes.
"""

from pathlib import Path
from PIL import Image, ImageDraw

OUT_DIR = Path(__file__).resolve().parent.parent / "icons"
SIZE = 512  # 4x supersample for crisp downscaling


def lerp(a: float, b: float, t: float) -> float:
    return a + (b - a) * t


def lerp_color(c1, c2, t: float):
    t = max(0.0, min(1.0, t))
    return tuple(int(round(lerp(c1[i], c2[i], t))) for i in range(len(c1)))


def build_base_icon(pad: int = 24) -> Image.Image:
    # Supersampled RGBA canvas
    img = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))

    # Scale inner artwork relative to outer squircle box
    inner_size = SIZE - 2 * pad
    scale = inner_size / (SIZE - 48)  # Normalized against original pad=24 geometry
    cx = SIZE * 0.5
    cy = SIZE * 0.5

    def sx(val: float) -> float:
        return cx + (val - SIZE * 0.5) * scale

    def sy(val: float) -> float:
        return cy + (val - SIZE * 0.5) * scale

    # Background rounded squircle mask
    radius = int(round(112 * scale))
    mask = Image.new("L", (SIZE, SIZE), 0)
    mdraw = ImageDraw.Draw(mask)
    mdraw.rounded_rectangle([pad, pad, SIZE - pad, SIZE - pad], radius=radius, fill=255)

    # Dark obsidian diagonal gradient background with subtle blue-violet glow
    bg = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    px = bg.load()
    c_top = (24, 27, 36, 255)
    c_bot = (12, 13, 18, 255)
    gx, gy = SIZE * 0.50, sy(SIZE * 0.34)
    g_rad = inner_size * 0.68
    for y in range(pad, SIZE - pad):
        ty = (y - pad) / max(1, inner_size - 1)
        row_c = lerp_color(c_top, c_bot, ty)
        for x in range(pad, SIZE - pad):
            dx = (x - gx) / g_rad
            dy = (y - gy) / g_rad
            dist = (dx * dx + dy * dy) ** 0.5
            glow = max(0.0, 1.0 - dist) ** 2.1
            r = min(255, int(row_c[0] + glow * 28))
            g = min(255, int(row_c[1] + glow * 44))
            b = min(255, int(row_c[2] + glow * 82))
            px[x, y] = (r, g, b, 255)

    img.paste(bg, (0, 0), mask)

    # Properly alpha-composited overlay layer for semi-transparent shapes
    overlay = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    odraw = ImageDraw.Draw(overlay)

    # Subtle inner specular rim inside squircle
    rim_inset = max(1, int(round(3 * scale)))
    rim_width = max(2, int(round(6 * scale)))
    odraw.rounded_rectangle(
        [pad + rim_inset, pad + rim_inset, SIZE - pad - rim_inset, SIZE - pad - rim_inset],
        radius=max(1, radius - rim_inset),
        outline=(138, 180, 248, 72),
        width=rim_width,
    )

    # Centered audio waveform bars (blue -> periwinkle -> lavender)
    bars = [
        (0.24, 0.34),
        (0.37, 0.60),
        (0.50, 0.80),
        (0.63, 0.54),
        (0.76, 0.30),
    ]
    bar_width = max(4, int(round(36 * scale)))
    wave_cy = sy(216)
    max_half_h = 112 * scale
    c_left = (138, 180, 248, 255)   # #8AB4F8
    c_right = (176, 152, 255, 255)  # soft lavender

    for idx, (fx, amp) in enumerate(bars):
        bx = int(round(sx(SIZE * fx)))
        hh = int(round(max_half_h * amp))
        t = idx / (len(bars) - 1)
        col = lerp_color(c_left, c_right, t)
        odraw.rounded_rectangle(
            [bx - bar_width // 2, wave_cy - hh, bx + bar_width // 2, wave_cy + hh],
            radius=bar_width // 2,
            fill=col,
        )

    # Scrubbable timeline rail near the bottom
    rail_y = sy(374)
    rail_x0 = sx(102)
    rail_x1 = sx(SIZE - 102)
    rail_h = max(4, int(round(16 * scale)))
    thumb_x = int(round(lerp(rail_x0, rail_x1, 0.58)))

    # Inactive track (properly blended translucent white over dark bg)
    odraw.rounded_rectangle(
        [rail_x0, rail_y - rail_h // 2, rail_x1, rail_y + rail_h // 2],
        radius=rail_h // 2,
        fill=(255, 255, 255, 52),
    )

    # Active played segment
    odraw.rounded_rectangle(
        [rail_x0, rail_y - rail_h // 2, thumb_x, rail_y + rail_h // 2],
        radius=rail_h // 2,
        fill=(138, 180, 248, 255),
    )

    # Soft glow ring around thumb
    glow_r = 40 * scale
    odraw.ellipse(
        [thumb_x - glow_r, rail_y - glow_r, thumb_x + glow_r, rail_y + glow_r],
        fill=(138, 180, 248, 62),
    )

    # Composite overlay cleanly clipped to the squircle mask
    clipped = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    clipped.paste(overlay, (0, 0), mask)
    img = Image.alpha_composite(img, clipped)

    # Crisp opaque thumb on top
    thumb_layer = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    tdraw = ImageDraw.Draw(thumb_layer)
    thumb_r = 24 * scale
    tdraw.ellipse(
        [thumb_x - thumb_r, rail_y - thumb_r, thumb_x + thumb_r, rail_y + thumb_r],
        fill=(244, 247, 255, 255),
        outline=(138, 180, 248, 245),
        width=max(2, int(round(6 * scale))),
    )
    img = Image.alpha_composite(img, thumb_layer)

    return img


def clean_alpha_dust(img: Image.Image, threshold: int = 2) -> Image.Image:
    """Zero out microscopic Lanczos alpha ringing on transparent corners."""
    px = img.load()
    w, h = img.size
    for y in range(h):
        for x in range(w):
            r, g, b, a = px[x, y]
            if a <= threshold:
                px[x, y] = (0, 0, 0, 0)
    return img


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    # Toolbar sizes (tighter margins for crisp legibility at 16/32/48px)
    toolbar_base = build_base_icon(pad=24)
    for sz in (16, 32, 48):
        out_path = OUT_DIR / f"icon-{sz}.png"
        resized = clean_alpha_dust(toolbar_base.resize((sz, sz), Image.Resampling.LANCZOS))
        resized.save(out_path, format="PNG", optimize=True)
        print(f"Wrote {out_path} ({sz}x{sz})")

    # Store / install icon (exact 16px transparent margin around 96x96 artwork per CWS guidelines)
    store_base = build_base_icon(pad=64)
    store_icon = clean_alpha_dust(store_base.resize((128, 128), Image.Resampling.LANCZOS))
    out_128 = OUT_DIR / "icon-128.png"
    store_icon.save(out_128, format="PNG", optimize=True)
    print(f"Wrote {out_128} (128x128, 16px transparent margin)")


if __name__ == "__main__":
    main()
