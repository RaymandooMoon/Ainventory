#!/usr/bin/env python3
"""
Generate monochrome Apple HIG iNVTRY native iOS & Android app icons and splash screens.
- Replaces Capacitor default blue placeholders with crisp 4x-supersampled iNVTRY hanger marks.
- Enforces opaque RGB (zero alpha channel) on iOS AppIcon-512@2x.png for App Store validation.
"""

from __future__ import annotations

import math
from pathlib import Path
from PIL import Image, ImageDraw

REPO_ROOT = Path(__file__).resolve().parent.parent
LOGO_LIGHT = REPO_ROOT / "public/assets/brand/cloth-v2/logo-light-1120.webp"

DARK_BG = (29, 29, 31)       # #1D1D1F Apple HIG Carbon Ink
WHITE = (255, 255, 255)      # #FFFFFF Pure Gallery White
DARK_BG_RGBA = (29, 29, 31, 255)
WHITE_RGBA = (255, 255, 255, 255)
TRANSPARENT = (0, 0, 0, 0)


def draw_thick_polyline(draw: ImageDraw.ImageDraw, pts: list[tuple[float, float]], width: float, fill):
    """Draw a smooth round-capped, round-joined polyline at supersampled resolution."""
    r = width / 2.0
    for i in range(len(pts) - 1):
        x1, y1 = pts[i]
        x2, y2 = pts[i + 1]
        draw.line([(x1, y1), (x2, y2)], fill=fill, width=max(1, int(round(width))))
    for x, y in pts:
        draw.ellipse([x - r, y - r, x + r, y + r], fill=fill)


def draw_hanger_glyph(draw: ImageDraw.ImageDraw, cx: float, cy: float, size: float, stroke_color):
    """
    Draw the official iNVTRY hanger emblem (matching public/icon.svg viewBox 0 0 128 128)
    centered at (cx, cy) scaled to `size` x `size`.
    """
    s = size / 128.0
    ox = cx - 64.0 * s
    oy = cy - 64.0 * s
    sw = 6.5 * s

    def p(x: float, y: float) -> tuple[float, float]:
        return (ox + x * s, oy + y * s)

    # Top hook arc: center (64, 35.5), radius ~10, spanning from ~115 deg to ~360 deg
    hook_pts: list[tuple[float, float]] = []
    # Smooth hook matching public/icon.svg
    for deg in range(180, 361, 8):
        rad = math.radians(deg)
        hx = 64.0 + 9.8 * math.cos(rad)
        hy = 35.5 + 9.5 * math.sin(rad)
        hook_pts.append(p(hx, hy))
    # Left curve inward to neck
    hook_pts.insert(0, p(54.2, 35.5))
    # Right curve down into stem
    for deg in range(0, 95, 10):
        rad = math.radians(deg)
        hx = 64.0 + 9.8 * math.cos(rad)
        hy = 35.5 + 9.5 * math.sin(rad)
        hook_pts.append(p(hx, hy))
    hook_pts.append(p(64.0, 54.0))
    draw_thick_polyline(draw, hook_pts, sw, stroke_color)

    # Triangular hanger body with rounded base corners
    body_pts: list[tuple[float, float]] = [p(64.0, 54.0), p(25.0, 77.0)]
    # Left bottom corner rounded arc (center 30, 86, radius 10, angles 150 -> 90)
    for deg in range(210, 85, -10):
        rad = math.radians(deg)
        body_pts.append(p(30.0 + 10.0 * math.cos(rad), 86.0 + 10.0 * math.sin(rad)))
    body_pts.append(p(98.0, 96.0))
    # Right bottom corner rounded arc (center 98, 86, radius 10, angles 90 -> -30)
    for deg in range(90, -35, -10):
        rad = math.radians(deg)
        body_pts.append(p(98.0 + 10.0 * math.cos(rad), 86.0 + 10.0 * math.sin(rad)))
    body_pts.append(p(64.0, 54.0))
    draw_thick_polyline(draw, body_pts, sw, stroke_color)

    # Center dot (cx=64, cy=79, r=4.8)
    dot_x, dot_y = p(64.0, 79.0)
    dot_r = 4.8 * s
    draw.ellipse([dot_x - dot_r, dot_y - dot_r, dot_x + dot_r, dot_y + dot_r], fill=stroke_color)


def render_app_icon(px: int, *, shape: str = "square", opaque_rgb: bool = False) -> Image.Image:
    """Render supersampled iNVTRY app icon in square, rounded, circle, or foreground-only form."""
    ss = 4
    w = px * ss
    if shape == "foreground":
        # Android adaptive icon foreground: 108dp canvas with safe 66dp central zone
        img = Image.new("RGBA", (w, w), TRANSPARENT)
        draw = ImageDraw.Draw(img)
        badge_r = w * 0.27
        # Centered dark monochrome badge inside adaptive safe zone
        x0, y0 = w / 2 - badge_r, w / 2 - badge_r
        x1, y1 = w / 2 + badge_r, w / 2 + badge_r
        draw.rounded_rectangle([x0, y0, x1, y1], radius=w * 0.12, fill=DARK_BG_RGBA)
        draw_hanger_glyph(draw, w / 2, w / 2, badge_r * 1.9, WHITE_RGBA)
        return img.resize((px, px), Image.Resampling.LANCZOS)

    img = Image.new("RGBA", (w, w), DARK_BG_RGBA if opaque_rgb else TRANSPARENT)
    draw = ImageDraw.Draw(img)
    if shape == "square":
        draw.rectangle([0, 0, w, w], fill=DARK_BG_RGBA)
    elif shape == "rounded":
        pad = w * 0.04
        draw.rounded_rectangle([pad, pad, w - pad, w - pad], radius=w * 0.22, fill=DARK_BG_RGBA)
    elif shape == "circle":
        pad = w * 0.04
        draw.ellipse([pad, pad, w - pad, w - pad], fill=DARK_BG_RGBA)

    draw_hanger_glyph(draw, w / 2, w / 2, w * 0.84, WHITE_RGBA)
    resized = img.resize((px, px), Image.Resampling.LANCZOS)
    if opaque_rgb:
        return resized.convert("RGB")
    return resized


def render_splash(width: int, height: int) -> Image.Image:
    """Render a white splash screen with the iNVTRY logo in the middle."""
    img = Image.new("RGB", (width, height), WHITE)
    min_dim = min(width, height)
    # A square picture (iOS) is cut to the width of a phone, so the logo takes less of it.
    logo_width = int(round(min_dim * (0.28 if width == height else 0.62)))
    logo = Image.open(LOGO_LIGHT).convert("RGBA")
    logo = logo.resize((logo_width, round(logo_width * logo.height / logo.width)), Image.Resampling.LANCZOS)
    img.paste(logo, ((width - logo.width) // 2, (height - logo.height) // 2), logo)
    return img


def main() -> None:
    # 1. iOS AppIcon (1024x1024 RGB, strictly zero alpha for App Store Connect)
    ios_icon = REPO_ROOT / "ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png"
    render_app_icon(1024, shape="square", opaque_rgb=True).save(ios_icon, "PNG", optimize=True)
    print(f"Wrote {ios_icon.relative_to(REPO_ROOT)}")

    # 2. iOS Splash imageset (2732x2732 RGB)
    ios_splash = render_splash(2732, 2732)
    for name in ["splash-2732x2732.png", "splash-2732x2732-1.png", "splash-2732x2732-2.png"]:
        target = REPO_ROOT / "ios/App/App/Assets.xcassets/Splash.imageset" / name
        ios_splash.save(target, "PNG", optimize=True)
        print(f"Wrote {target.relative_to(REPO_ROOT)}")

    # 3. Android mipmap launcher icons
    android_mipmaps = {
        "mipmap-mdpi": (48, 108),
        "mipmap-hdpi": (72, 162),
        "mipmap-xhdpi": (96, 216),
        "mipmap-xxhdpi": (144, 324),
        "mipmap-xxxhdpi": (192, 432),
    }
    res_root = REPO_ROOT / "android/app/src/main/res"
    for folder, (legacy_px, fg_px) in android_mipmaps.items():
        d = res_root / folder
        render_app_icon(legacy_px, shape="rounded").save(d / "ic_launcher.png", "PNG", optimize=True)
        render_app_icon(legacy_px, shape="circle").save(d / "ic_launcher_round.png", "PNG", optimize=True)
        render_app_icon(fg_px, shape="foreground").save(d / "ic_launcher_foreground.png", "PNG", optimize=True)
        print(f"Wrote {folder} launcher icons ({legacy_px}px / {fg_px}px)")

    # 4. Android splash screens (all landscape, portrait & default densities)
    android_splashes = {
        "drawable/splash.png": (480, 320),
        "drawable-land-mdpi/splash.png": (480, 320),
        "drawable-land-hdpi/splash.png": (800, 480),
        "drawable-land-xhdpi/splash.png": (1280, 720),
        "drawable-land-xxhdpi/splash.png": (1600, 960),
        "drawable-land-xxxhdpi/splash.png": (1920, 1280),
        "drawable-port-mdpi/splash.png": (320, 480),
        "drawable-port-hdpi/splash.png": (480, 800),
        "drawable-port-xhdpi/splash.png": (720, 1280),
        "drawable-port-xxhdpi/splash.png": (960, 1600),
        "drawable-port-xxxhdpi/splash.png": (1280, 1920),
    }
    for rel, (w, h) in android_splashes.items():
        target = res_root / rel
        render_splash(w, h).save(target, "PNG", optimize=True)
        print(f"Wrote {target.relative_to(REPO_ROOT)} ({w}x{h})")


if __name__ == "__main__":
    main()
