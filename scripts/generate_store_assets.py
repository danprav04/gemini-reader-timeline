#!/usr/bin/env python3
"""Generate Chrome Web Store Small Promo Tile (440x280, 24-bit RGB PNG, no alpha)."""

from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "store-assets"
ICON_PATH = ROOT / "icons" / "icon-128.png"

W, H = 440, 280


def load_font(size: int, bold: bool = False):
    candidates = (
        [
            "C:/Windows/Fonts/segoeuib.ttf",
            "C:/Windows/Fonts/arialbd.ttf",
            "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
        ]
        if bold
        else [
            "C:/Windows/Fonts/segoeui.ttf",
            "C:/Windows/Fonts/arial.ttf",
            "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        ]
    )
    for path in candidates:
        p = Path(path)
        if p.exists():
            return ImageFont.truetype(str(p), size)
    return ImageFont.load_default()


def build_small_promo() -> Image.Image:
    # 24-bit RGB (no alpha channel per Chrome Web Store image requirements)
    bg = Image.new("RGB", (W, H), (14, 15, 20))
    px = bg.load()
    cx, cy = W * 0.5, H * 0.32
    for y in range(H):
        ty = y / (H - 1)
        base_r = int(round(20 * (1 - ty) + 11 * ty))
        base_g = int(round(23 * (1 - ty) + 12 * ty))
        base_b = int(round(33 * (1 - ty) + 17 * ty))
        for x in range(W):
            dx = (x - cx) / (W * 0.65)
            dy = (y - cy) / (H * 0.85)
            dist = (dx * dx + dy * dy) ** 0.5
            glow = max(0.0, 1.0 - dist) ** 2.0
            r = min(255, int(base_r + glow * 26))
            g = min(255, int(base_g + glow * 42))
            b = min(255, int(base_b + glow * 82))
            px[x, y] = (r, g, b)

    draw = ImageDraw.Draw(bg)

    # Paste centered icon (RGBA icon composited cleanly onto opaque RGB canvas)
    icon = Image.open(ICON_PATH).convert("RGBA")
    icon_size = 92
    icon_resized = icon.resize((icon_size, icon_size), Image.Resampling.LANCZOS)
    bg.paste(icon_resized, ((W - icon_size) // 2, 34), icon_resized)

    title_font = load_font(25, bold=True)
    sub_font = load_font(14, bold=False)
    pill_font = load_font(11, bold=False)

    title = "Reader Timeline"
    tb = draw.textbbox((0, 0), title, font=title_font)
    draw.text(((W - (tb[2] - tb[0])) // 2, 136), title, fill=(242, 244, 249), font=title_font)

    subtitle = "for Gemini Listen"
    sb = draw.textbbox((0, 0), subtitle, font=sub_font)
    draw.text(((W - (sb[2] - sb[0])) // 2, 170), subtitle, fill=(168, 198, 250), font=sub_font)

    # Compact feature pill badges
    pills = ["Scrubbable", "Alt+Click Seek", "Speed & Save"]
    gap = 8
    pad_x = 10
    pill_h = 24
    widths = []
    for label in pills:
        bb = draw.textbbox((0, 0), label, font=pill_font)
        widths.append((bb[2] - bb[0]) + pad_x * 2)
    total_w = sum(widths) + gap * (len(pills) - 1)
    x = (W - total_w) // 2
    y = 216
    for label, pw in zip(pills, widths):
        draw.rounded_rectangle(
            [x, y, x + pw, y + pill_h],
            radius=12,
            fill=(28, 32, 44),
            outline=(138, 180, 248),
            width=1,
        )
        bb = draw.textbbox((0, 0), label, font=pill_font)
        th = bb[3] - bb[1]
        draw.text((x + pad_x, y + (pill_h - th) // 2 - 1), label, fill=(214, 230, 255), font=pill_font)
        x += pw + gap

    return bg


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    promo = build_small_promo()
    out_path = OUT_DIR / "small-promo-440x280.png"
    promo.save(out_path, format="PNG", optimize=True)
    assert promo.size == (440, 280) and promo.mode == "RGB"
    print(f"Wrote {out_path} ({promo.size[0]}x{promo.size[1]}, {promo.mode})")


if __name__ == "__main__":
    main()
