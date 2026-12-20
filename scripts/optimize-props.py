"""Curate painted furniture PNGs into apps/client/public/assets/props/.

Inputs are the raw packs unzipped at the repo root (never committed):
  craftpix-551899-free-zombie-tds-tilesets-buildings-and-furniture/
  BasicFurniture/
Each pick is cropped to its alpha bounds, Lanczos-downscaled to its max edge, padded by 2 px
and saved as an optimised 256-colour PNG. Usage: python scripts/optimize-props.py
"""

import glob
import os

from PIL import Image

CRAFT = 'craftpix-551899-free-zombie-tds-tilesets-buildings-and-furniture/Objects/PNG/objects_house_'
BASIC = 'BasicFurniture/BasicFurniture_0000s_'
OUT = 'apps/client/public/assets/props'

PICKS = {
    'sofa_brown': (CRAFT + '0003_Layer-4.png', 256),
    'armchair_brown': (CRAFT + '0010_Layer-11.png', 160),
    'armchair_slate': (CRAFT + '0011_Layer-12.png', 160),
    'chair_wood': (CRAFT + '0014_Layer-15.png', 112),
    'chair_wood_dark': (CRAFT + '0016_Layer-17.png', 112),
    'chair_office': (CRAFT + '0023_Layer-24.png', 112),
    'chair_office_grey': (CRAFT + '0024_Layer-25.png', 112),
    'tv_crt': (CRAFT + '0021_Layer-22.png', 160),
    'bed_double_brown': (CRAFT + '0034_Layer-35.png', 256),
    'bed_double_slate': (CRAFT + '0035_Layer-36.png', 256),
    'bed_single_slate': (CRAFT + '0038_Layer-39.png', 224),
    'bed_single_black': (CRAFT + '0036_Layer-37.png', 224),
    'table_long_dark': (CRAFT + '0039_Layer-40.png', 256),
    'table_dark': (CRAFT + '0044_Layer-45.png', 224),
    'table_round_dark': (CRAFT + '0045_Layer-46.png', 192),
    'cabinet_wood': (CRAFT + '0048_Layer-49.png', 160),
    'side_table_dark': (CRAFT + '0053_Layer-54.png', 128),
    'shelf_long_dark': (CRAFT + '0058_Layer-59.png', 256),
    'plant_broad': (CRAFT + '0054_Layer-55.png', 160),
    'plant_fern': (CRAFT + '0056_Layer-57.png', 160),
    'washbasin': (BASIC + '0005s_0001_Washbasin-green.png', 128),
}


def main() -> None:
    os.makedirs(OUT, exist_ok=True)
    total = 0
    for name, (pattern, edge) in PICKS.items():
        src = glob.glob(pattern)[0]
        im = Image.open(src).convert('RGBA')
        im = im.crop(im.getbbox())
        scale = edge / max(im.size)
        if scale < 1:
            im = im.resize((max(1, round(im.width * scale)), max(1, round(im.height * scale))), Image.LANCZOS)
        padded = Image.new('RGBA', (im.width + 4, im.height + 4), (0, 0, 0, 0))
        padded.paste(im, (2, 2))
        quant = padded.quantize(colors=256, method=Image.Quantize.FASTOCTREE, dither=Image.Dither.NONE)
        path = os.path.join(OUT, name + '.png')
        quant.save(path, optimize=True)
        total += os.path.getsize(path)
        print(f'{name:20s} {padded.size[0]}x{padded.size[1]}')
    print(f'{len(PICKS)} props, {total / 1024:.0f} KB')


if __name__ == '__main__':
    main()
