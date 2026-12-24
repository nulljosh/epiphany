# Epiphany brand kit and design system

A map pin with rising bars inside: the map and the markets in one mark.

## The mark
One bold flat white glyph on an accent gradient tile. No text, no outline, no emblem.

- `../Epiphany.icon` is the source of truth (Icon Composer). Light and dark fills are set in it.
- `../icon.svg` is the flat copy for READMEs (shown at 80 px). `icon-1024.png` is the App Store icon, no alpha.
- `mark.svg` is the glyph alone in `currentColor` for your own background.
- Clear space equal to the width of the glyph's thickest stroke. Smallest size 16 px.

## Colour
| Role | Value |
|---|---|
| Accent | `#1462e0` |
| Gradient top | `#5aaeff` |
| Text | `#1d1d1f` light, `#f5f5f7` dark |
| Background | `#ffffff` light, `#000000` dark; the landing uses paper `#fbfbfd` light, night `#070b16` dark |
| Surface | `#f5f5f7` light, `#1c1c1e` dark; night surface `#0f1526`, line `#1e2740` |

The accent is for actions, links and the icon. Never brown, beige, purple or teal.

## Type
- **Epiphany Sans** for everything you read: Lato under the SIL Open Font License, renamed and pinned by `scripts/gen_font.py`, with the curly quotes and apostrophe redrawn as laurel leaves from Apollo's crown. Where San Francisco exists (every Apple device) the stack uses SF first and this fills in elsewhere. Four weights, 400 to 700, proportional.
- **Headlines** use the same sans as everything else, bold with tight tracking (-0.035 em), sentence case. Never caps, never a second typeface.
- Fallback is the system stack. Scale 34/41 bold, 22/28, 17/24, 15/20, 13/18. Licences ship in `fonts/`.

## Theme
The mark is the app's own things, a map pin and a chart. The laurel is still the quote mark, the art is Prometheus carrying fire (Jan Cossiers, 1637, public domain), the god whose name means forethought, dithered to halftone in the accent blue by `scripts/gen_art.py`. One colour only; the theme lives in the drawing and the type, not in gold or gradients.

## Space and shape
- Space on the 8 point grid: 4, 8, 12, 16, 24, 32, 48. Side margin 20. Reading column 680.
- Radii: cards 28, grouped lists 20, controls fully round, icon 22 percent.
- Controls are 48 points tall capsules, one height in a row. Focus is a 4 point ring at 30 percent accent.
- Motion is 0.2 s ease and honours reduced motion.

`tokens.css` holds the app's accent. Everything else comes from the shared token file.
