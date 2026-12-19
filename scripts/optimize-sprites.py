"""One-off sprite optimizer for the Riley Gombart top-down survivor/zombie packs (CC-BY 3.0).

Reads raw frames from <repo>/public/assets/pack/ (git-ignored: unzip the original packs there
to regenerate; delete them afterwards), picks a smooth subset of frames per
animation, crops every animation to the union alpha bounds of its frames, downsamples
with Lanczos by a single uniform SCALE (so relative sizes between animations are kept),
packs each animation into one horizontal strip PNG under
apps/client/public/assets/pack/, and writes the frame/pivot/muzzle metadata to
apps/client/src/render/sprite-manifest.ts.

Usage: python scripts/optimize-sprites.py [--debug <dir>]
Requires Pillow (dev-time only; not a runtime dependency).
"""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "public" / "assets" / "pack"
OUT = ROOT / "apps" / "client" / "public" / "assets" / "pack"
MANIFEST = ROOT / "apps" / "client" / "src" / "render" / "sprite-manifest.ts"
SCALE = 0.45

# key -> (source dir relative to SRC, file prefix, frame indices, kind)
# kind: torso (pivot = shoulder/head centre, muzzle = barrel tip), feet, zombie
ANIMS: dict[str, tuple[str, str, list[int], str]] = {}


def evenly(total: int, count: int) -> list[int]:
    if count >= total:
        return list(range(total))
    return [round(i * total / count) for i in range(count)]


for weapon in ("handgun", "rifle", "shotgun"):
    reload_total = 15 if weapon == "handgun" else 20
    ANIMS[f"{weapon}_idle"] = (f"survivor/{weapon}/idle", f"survivor-idle_{weapon}", evenly(20, 3), "torso")
    ANIMS[f"{weapon}_move"] = (f"survivor/{weapon}/move", f"survivor-move_{weapon}", evenly(20, 6), "torso")
    ANIMS[f"{weapon}_shoot"] = (f"survivor/{weapon}/shoot", f"survivor-shoot_{weapon}", [0, 1, 2], "torso")
    ANIMS[f"{weapon}_reload"] = (f"survivor/{weapon}/reload", f"survivor-reload_{weapon}", evenly(reload_total, 6), "torso")

ANIMS["feet_idle"] = ("survivor/feet/idle", "survivor-idle", [0], "feet")
ANIMS["feet_walk"] = ("survivor/feet/walk", "survivor-walk", evenly(20, 6), "feet")
ANIMS["feet_strafe_left"] = ("survivor/feet/strafe_left", "survivor-strafe_left", evenly(20, 6), "feet")
ANIMS["feet_strafe_right"] = ("survivor/feet/strafe_right", "survivor-strafe_right", evenly(20, 6), "feet")
ANIMS["zombie_idle"] = ("zombie", "skeleton-idle", evenly(17, 4), "zombie")
ANIMS["zombie_move"] = ("zombie", "skeleton-move", evenly(17, 6), "zombie")
ANIMS["zombie_attack"] = ("zombie", "skeleton-attack", evenly(9, 5), "zombie")


def body_centre(img: Image.Image) -> tuple[float, float]:
    """Alpha centroid of the left 58% of the opaque bounds: the head/shoulder mass,
    excluding the forward arms and weapon that extend along +x."""
    alpha = img.split()[3]
    x0, y0, x1, y1 = alpha.getbbox()
    cut = x0 + (x1 - x0) * 0.58
    sx = sy = n = 0
    px = alpha.load()
    for y in range(y0, y1):
        for x in range(x0, int(cut)):
            if px[x, y] > 128:
                sx += x
                sy += y
                n += 1
    return sx / n, sy / n


def muzzle_tip(img: Image.Image) -> tuple[float, float]:
    alpha = img.split()[3]
    x0, y0, x1, y1 = alpha.getbbox()
    px = alpha.load()
    xs = x1 - 1
    ys = [y for y in range(y0, y1) if px[xs, y] > 64]
    while not ys and xs > x0:
        xs -= 1
        ys = [y for y in range(y0, y1) if px[xs, y] > 64]
    return xs + 1.0, sum(ys) / len(ys)


def main() -> None:
    debug_dir = None
    if "--debug" in sys.argv:
        debug_dir = Path(sys.argv[sys.argv.index("--debug") + 1])
        debug_dir.mkdir(parents=True, exist_ok=True)

    manifest: dict[str, dict] = {}
    # Torso pivots are shared per weapon (from its idle frame 0, aligned by matching the
    # head across animations) so swapping idle->shoot->reload never jitters.
    for key, (rel, prefix, frames, kind) in ANIMS.items():
        imgs = [Image.open(SRC / rel / f"{prefix}_{i}.png").convert("RGBA") for i in frames]
        boxes = [im.split()[3].getbbox() for im in imgs]
        ux0 = min(b[0] for b in boxes) - 2
        uy0 = min(b[1] for b in boxes) - 2
        ux1 = max(b[2] for b in boxes) + 2
        uy1 = max(b[3] for b in boxes) + 2
        cw, ch = ux1 - ux0, uy1 - uy0
        fw, fh = max(1, round(cw * SCALE)), max(1, round(ch * SCALE))

        if kind == "feet":
            pivot = ((ux0 + ux1) / 2, (uy0 + uy1) / 2)
        else:
            cs = [body_centre(im) for im in imgs]
            pivot = (sum(c[0] for c in cs) / len(cs), sum(c[1] for c in cs) / len(cs))
        muzzle = muzzle_tip(imgs[0]) if kind == "torso" else None

        strip = Image.new("RGBA", (fw * len(imgs), fh), (0, 0, 0, 0))
        for i, im in enumerate(imgs):
            crop = im.crop((ux0, uy0, ux1, uy1)).resize((fw, fh), Image.LANCZOS)
            strip.alpha_composite(crop, (i * fw, 0))
        out_dir = OUT / rel.split("/")[0]
        out_dir.mkdir(parents=True, exist_ok=True)
        out_path = out_dir / f"{key}.png"
        # Quantise to a 256-colour palette: halves size and is visually lossless at this scale.
        strip.quantize(colors=256, method=Image.FASTOCTREE, dither=Image.NONE).save(out_path, optimize=True)

        entry = {
            "src": f"./assets/pack/{rel.split('/')[0]}/{key}.png",
            "frames": len(imgs),
            "w": fw,
            "h": fh,
            "px": round((pivot[0] - ux0) * SCALE, 1),
            "py": round((pivot[1] - uy0) * SCALE, 1),
        }
        if muzzle:
            entry["mx"] = round((muzzle[0] - ux0) * SCALE, 1)
            entry["my"] = round((muzzle[1] - uy0) * SCALE, 1)
        manifest[key] = entry

        if debug_dir:
            dbg = imgs[0].crop((ux0, uy0, ux1, uy1)).copy()
            bg = Image.new("RGBA", dbg.size, (190, 190, 190, 255))
            bg.alpha_composite(dbg)
            d = ImageDraw.Draw(bg)
            cx, cy = pivot[0] - ux0, pivot[1] - uy0
            d.line([cx - 12, cy, cx + 12, cy], fill=(255, 0, 0), width=2)
            d.line([cx, cy - 12, cx, cy + 12], fill=(255, 0, 0), width=2)
            if muzzle:
                mx, my = muzzle[0] - ux0, muzzle[1] - uy0
                d.ellipse([mx - 5, my - 5, mx + 5, my + 5], outline=(255, 0, 255), width=2)
            bg.save(debug_dir / f"{key}.png")

    body = json.dumps(manifest, indent=2)
    MANIFEST.write_text(
        "// GENERATED by scripts/optimize-sprites.py. Do not edit by hand.\n"
        "// Riley Gombart top-down survivor & zombie packs (CC-BY 3.0), see public/assets/pack/ATTRIBUTION.txt.\n"
        "// Frames face +x. px/py = rotation pivot, mx/my = barrel tip, in frame pixels.\n"
        "export interface SpriteAnimMeta {\n"
        "  src: string;\n  frames: number;\n  w: number;\n  h: number;\n  px: number;\n  py: number;\n"
        "  mx?: number;\n  my?: number;\n}\n\n"
        f"export const SPRITE_SCALE = {SCALE};\n\n"
        f"export const SPRITE_ANIMS = {body} as const satisfies Record<string, SpriteAnimMeta>;\n\n"
        "export type SpriteAnimKey = keyof typeof SPRITE_ANIMS;\n",
        encoding="utf-8",
    )
    total = sum(p.stat().st_size for p in OUT.rglob("*.png"))
    print(f"{len(manifest)} strips, {total / 1024:.1f} KB")


if __name__ == "__main__":
    main()
