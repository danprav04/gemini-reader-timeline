#!/usr/bin/env python3
"""Generate crisp dark-mode icons for Gemini Reader Timeline using Pillow."""

from pathlib import Path
from PIL import Image, ImageDraw

OUT_DIR = Path(__file__).resolve().parent.parent / "icons"
SIZE = 512  # 4x supersample for crisp downscaling


def lerp(a: float, b: float, t: float) -> float:
    return a + (b - a) * t


def lerp_color(c1, c2, t: float):
    t = max(0.0, min(1.0, t))
    return tuple(int(round(lerp(c1[i], c2[i], t))) for i in range(len(c1)))


def build_base_icon() -> Image.Image:
    # Supersampled RGBA canvas
    img = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))

    # Background rounded squircle mask
    pad = 24
    radius = 112
    mask = Image.new("L", (SIZE, SIZE), 0)
    mdraw = ImageDraw.Draw(mask)
    mdraw.rounded_rectangle([pad, pad, SIZE - pad, SIZE - pad], radius=radius, fill=255)

    # Dark obsidian diagonal gradient background with subtle Gemini blue-violet glow
    bg = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    px = bg.load()
    c_top = (24, 27, 36, 255)
    c_bot = (12, 13, 18, 255)
    cx, cy = SIZE * 0.50, SIZE * 0.34
    for y in range(SIZE):
        ty = y / (SIZE - 1)
        row_c = lerp_color(c_top, c_bot, ty)
        for x in range(SIZE):
            dx = (x - cx) / (SIZE * 0.62)
            dy = (y - cy) / (SIZE * 0.62)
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
    odraw.rounded_rectangle(
        [pad + 3, pad + 3, SIZE - pad - 3, SIZE - pad - 3],
        radius=radius - 3,
        outline=(138, 180, 248, 72),
        width=6,
    )

    # Centered audio waveform bars (Gemini blue -> periwinkle -> lavender)
    bars = [
        (0.24, 0.34),
        (0.37, 0.60),
        (0.50, 0.80),
        (0.63, 0.54),
        (0.76, 0.30),
    ]
    bar_width = 36
    wave_cy = 216
    max_half_h = 112
    c_left = (138, 180, 248, 255)   # #8AB4F8
    c_right = (176, 152, 255, 255)  # soft lavender

    for idx, (fx, amp) in enumerate(bars):
        bx = int(round(SIZE * fx))
        hh = int(round(max_half_h * amp))
        t = idx / (len(bars) - 1)
        col = lerp_color(c_left, c_right, t)
        odraw.rounded_rectangle(
            [bx - bar_width // 2, wave_cy - hh, bx + bar_width // 2, wave_cy + hh],
            radius=bar_width // 2,
            fill=col,
        )

    # Scrubbable timeline rail near the bottom
    rail_y = 374
    rail_x0 = 102
    rail_x1 = SIZE - 102
    rail_h = 16
    thumb_x = int(lerp(rail_x0, rail_x1, 0.58))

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
    glow_r = 40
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
    thumb_r = 24
    tdraw.ellipse(
        [thumb_x - thumb_r, rail_y - thumb_r, thumb_x + thumb_r, rail_y + thumb_r],
        fill=(244, 247, 255, 255),
        outline=(138, 180, 248, 245),
        width=6,
    )
    img = Image.alpha_composite(img, thumb_layer)

    return img


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    base = build_base_icon()
    for sz in (16, 32, 48, 128):
        out_path = OUT_DIR / f"icon-{sz}.png"
        resized = base.resize((sz, sz), Image.Resampling.LANCZOS)
        resized.save(out_path, format="PNG", optimize=True)
        print(f"Wrote {out_path} ({sz}x{sz})")


if __name__ == "__main__":
    main()
