# The Viajecito logo

The logo is the front right corner of a small car, in isometric view, white on blue (`logo.svg`, `logo.png`). It is **not a drawing**: it is a
3D model built from numbers by [`scripts/make-logo.py`](../../scripts/make-logo.py), projected to the screen and painted polygon by polygon.
To change the logo you change a number and run the script again; nobody edits the PNG files by hand.

```
pip install numpy pillow
npm run make:logo          # same as: python scripts/make-logo.py
```

The script writes every file below into this folder (about 30 seconds). Changing the icon on a phone needs the native app to be built again
(`npx expo prebuild --platform android`, then the build, see `scripts/build-android-windows.ps1`), because the icons are part of it.

| File                             | Use                                                                                                                                                                                                                              |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `icon.png`                       | full square, white and blue, for stores and other places that round it themselves                                                                                                                                                |
| `logo.png`, `logo-256.png`       | rounded; `logo.png` is the icon of the app, in `app.json` as `icon` (Android shows it as it is, with no adaptive icon, so nothing is cropped); `logo-256.png` is the one the screens of the app show (`src/ui/screens/Lock.jsx`) |
| `splash-icon.png`, `favicon.png` | splash screen (white on the blue of the background) and web                                                                                                                                                                      |
| `logo.svg`                       | the same polygons as vectors (about 500 KB: it has thousands of pieces)                                                                                                                                                          |

Colours: `#18A8FF` to `#0660F5` (top to bottom) for the background, white, and pale blues (`#CEE4FF`, `#84BEFC`, `#549CF4`) for the shading.

## How it is made

Everything is in one script, in this order.

1. **The space.** Metres. `x` is to the right of the car, `y` forward, `z` up. The viewer is at `(+x, +y, +z)`, so the faces that can be seen are the
   right side, the front and the top. `P(x, y, z)` is the isometric projection: `x` goes right and down, `y` left and down, `z` up.
2. **The shape of the body** (`outline`, `section`, `surf`, `side_surf`):
   - the plan of the nose is a _superellipse_ (a rounded rectangle, `A` wide, `B` long, exponent `PW`); `outline(t)` gives a point and its outward
     normal for `t` from 0 (the right side) round the front to 180 (the left side);
   - `section(u, y)` is the cross section: `u` from 0 to 1 goes up the wall (tucked in `TUCK` at the sill), from 1 to 2 it rounds over the shoulder
     (radius `RS`) and ends exactly at the height of the hood (`hoodz`);
   - `surf(t, u)` puts the two together: a point of the body by (position along the outline, height on the section). Details (headlights, grille,
     bumper intake, fog light) are placed with the same pair `(t, u)` by `patch`, so they follow the curved surface and wrap round the corner.
3. **Surfaces.** A surface is a grid of points drawn as small quads (`surface_quads`), each shaded by its own normal against the light `Lv`
   (`body`, `part`, `tone`). More and smaller quads give a smoother gradient (the mirror shell uses 4 degree steps).
4. **The wheel arch** is a hole in the side wall (`in_arch`) with a raised lip (`flare`, tapered to nothing where it meets the sill, `taper`) and
   an inner wall with a gradient (`XWELL`), so it has depth. The wheel (tire with tread, lettered sidewall, rim, spokes with forks, brake disc,
   hub) is built in its own units (radius 1) and placed inside the arch.
5. **Order of drawing** (`polys.sort`): each polygon has a _group_ number and its own depth; groups decide what covers what (ground shadow, wheel
   well, wheel, body, flare, details, windshield, mirror), depth sorts inside a group. Parts that are seen from the outside only are chosen with
   a normal test (`surface_quads(..., interior=...)` leaves out the faces turned away).
6. **Drawing** (`render`): the polygons are painted at 4 times the size and reduced (smooth edges). Translucent ones (shadows) are blended; solid ones
   are painted with an outline of their own colour, which closes the hairline between neighbouring pieces.
7. **Outputs** (the table above), and the SVG from the same polygons.

## Changing it

| To change                         | Look at                                                                                    |
| --------------------------------- | ------------------------------------------------------------------------------------------ |
| the width, nose, rounding         | `A`, `B`, `YC`, `PW` (plan of the nose), `RS` (shoulder radius), `TUCK` (tuck at the sill) |
| the height of the hood, its crown | `hoodz` (the crown is exactly zero at the edge of the hood, `0.69`)                        |
| the wheel and the arch            | `ARCH` (position and radius), `RW`, `WC`, `flare_pt`, the spokes in `draw_spoke`           |
| the light and the shading         | `Lv`, `body`, `part`, `tone`, `mshade` (mirror)                                            |
| the framing                       | `PIX` (pixels per metre) and `TARGET` (where the centre of the wheel falls)                |
| the colours                       | `BLUE_TOP`, `BLUE_BOT`, `WHITE`, `TINT`, `MID`, `DEEP`                                     |

After a change, look at the result ZOOMED, a quarter of the picture at a time: the faults that matter are small.

## What went wrong on the way (and the rules that came out of it)

- **Do not cover a fault with a piece.** A hairline of sky between two parts, or a step where two surfaces meet, is a fault in the geometry. Adding a
  white polygon "to cover it" makes a new line at the edge of the patch. Fix the surface so that both share the same edge (the hood starts exactly on
  the top of the shoulder, `edge = surf(t, 2.0)`), or the same height (the crown is zero at the edge).
- **The line of the car has to be continuous.** The left shoulder goes on up the pillar and the rounding of the shoulder dies away along the door
  (`rs_at`), so the outline never stops or sticks out.
- **A surface that ends has to end smoothly.** The flare round the wheel arch ends at the sill with a lip of zero height (`taper`), and follows the
  tuck of the panel; otherwise it ends in a flap or a step.
- **Hide what is seen from behind.** On a rounded nose, faces turned away from the viewer are drawn over the ones in front unless they are left out.
- **Pieces left out must be covered by something real.** The wall is left out only where the wheel shows through; what is left out never goes
  further than the flare that covers it, and nothing is left out beyond the ends of the flare.
- **Seams between pieces are not geometry.** If a thin line shows between two neighbours, it is the rasteriser (a hairline). Paint each solid piece with
  an outline of its own colour; do not add parts.
- **Painting translucent shapes** over solid ones needs real blending: drawing them with an alpha replaces what is under them.
- **Too much light flattens it.** With the light at full strength almost everything clips to white and the form is lost: `body` leaves room
  (`0.66 + 0.32 * dot`) so the curves show.
