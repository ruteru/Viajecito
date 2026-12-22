"""
Draws the Viajecito logo and writes every file the app needs into assets/icon/.

    python scripts/make-logo.py          (needs numpy and Pillow: pip install numpy pillow)

The logo is the front right corner of a small car, in isometric view, white on blue. It is NOT a drawing: it is a 3D model built here from
numbers (a rounded nose, a shoulder, a crowned hood, a wheel arch with its flare, a wheel with a tire, a rim, a brake disc ...), projected
to the screen and painted polygon by polygon, far to near ("painter's algorithm"). Changing a number and running the script again changes
the logo. How it is put together, and what went wrong on the way, is in assets/icon/README.md.

Output (all in assets/icon/): icon.png, logo.png, logo-256.png,
splash-icon.png, favicon.png and logo.svg (the same polygons, as vectors).
"""
import math
import os
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw

OUT = os.environ.get('LOGO_OUT') or str(Path(__file__).resolve().parent.parent / 'assets' / 'icon')
S, K = 1024, 4
BLUE_TOP, BLUE_BOT = (24, 168, 255), (6, 96, 245)
WHITE, TINT, MID, DEEP = (255, 255, 255), (206, 228, 255), (132, 190, 252), (84, 156, 244)
SHADOW = (0, 52, 170, 36)
DEG = math.pi / 180
Lv = np.array([0.45, 0.15, 0.88]); Lv = Lv / np.linalg.norm(Lv)
VIEW = np.array([1.0, 1.0, 1.0]) / math.sqrt(3)

def tone(f, lo=0.0):
    f = float(np.clip(f, lo, 1.0))
    return tuple(int(round(MID[i] + (255 - MID[i]) * f)) for i in range(3))
def body(n): return tone(0.66 + 0.32 * float(np.dot(n, Lv)))
def part(n, lo=0.35): return tone(0.55 + 0.6 * float(np.dot(n, Lv)), lo)
def P(x, y, z): return ((x - y) * math.cos(30 * DEG), (x + y) * math.sin(30 * DEG) - z)

polys = []
def add(group, pts, col):
    polys.append((group, sum(x + y + z for x, y, z in pts) / len(pts), pts, col))
def normal(pts):
    a, b, c = np.array(pts[0]), np.array(pts[len(pts) // 3]), np.array(pts[2 * len(pts) // 3])
    n = np.cross(b - a, c - a)
    m = np.linalg.norm(n)
    n = n / m if m else np.array([0, 0, 1.0])
    return n if np.dot(n, VIEW) >= 0 else -n

# ================================================================================================ the shape of the body
A, B, YC = 0.86, 0.62, -0.62      # half width, length of the nose, and where the nose starts (the plan is a rounded rectangle: a superellipse)
PW = 2.7
Z0, RS = 0.24, 0.17               # the sill, and the radius of the shoulder
TUCK = 0.055                      # how much the body tucks in at the sill
ARCH = (-0.95, 0.38, 0.45)        # y, z, radius of the wheel arch
YBACK = -3.4
def hoodz(y, x=0.69):     # by default at the edge of the hood, where it has no crown: the shoulder is built to this height
    roll = max(0.0, 1.0 + y / 0.40)
    crown = 0.04 * max(0.0, 1 - (x / 0.69) ** 2)       # exactly zero at the edge of the hood (0.69), so hood and shoulder meet with no step
    return 0.80 + 0.15 * min(1.0, -y / 1.4) - 0.07 * roll * roll + crown
def rs_at(y):
    """The rounding of the shoulder is full along the fender and dies away along the door, over the 24 cm after the windshield starts."""
    if y >= -1.4: return 1.0
    f = min(1.0, (-1.4 - y) / 0.24)
    return 1.0 - f * f * (3 - 2 * f)
def zs(y): return hoodz(y) - RS * rs_at(y)      # where the shoulder starts: it ends exactly at the hood

def outline(t):
    """The plan of the nose, t from 0 (the side, going forward) to 180 (round the front to the other side): point and outward normal."""
    c, s = math.cos(t * DEG), math.sin(t * DEG)
    e = 2.0 / PW
    x = A * math.copysign(abs(c) ** e, c); y = YC + B * abs(s) ** e
    h = 0.5
    c2, s2 = math.cos((t + h) * DEG), math.sin((t + h) * DEG); c1, s1 = math.cos((t - h) * DEG), math.sin((t - h) * DEG)
    x2 = A * math.copysign(abs(c2) ** e, c2); y2 = YC + B * abs(s2) ** e
    x1 = A * math.copysign(abs(c1) ** e, c1); y1 = YC + B * abs(s1) ** e
    tx, ty = x2 - x1, y2 - y1
    m = math.hypot(tx, ty) or 1
    return (x, y), (ty / m, -tx / m)

def section(u, y, front=0.0, ytop=None):
    """The cross section: u from 0 (the sill) to 1 (the start of the shoulder) to 2 (the top of the shoulder). Gives how far in from the outline, and the height."""
    top = zs(y if ytop is None else ytop)
    rs = RS * (rs_at(y) if ytop is None else 1.0)
    if u <= 1:
        w = 1 - u
        z = Z0 + u * (top - Z0)
        inset = TUCK * w * w - front * max(0.0, 1 - (z - Z0) / 0.22) ** 2
        return inset, z
    phi = (u - 1) * 90 * DEG
    return rs * (1 - math.cos(phi)), top + rs * math.sin(phi)

def surf(t, u, extra=0.0, front=1.0):
    (x, y), (nx, ny) = outline(t)
    # the front of the nose pushes out at the chin
    f = 0.045 * front * max(0.0, math.sin(t * DEG)) ** 1.5
    inset, z = section(u, y, f, y - ny * RS)
    d = inset - extra
    return (x - nx * d, y - ny * d, z)

def side_surf(y, u, extra=0.0):
    inset, z = section(u, y)
    return (A - inset + extra, y, z)

# ---- 0, 1: the shadow on the ground, and the inside of the arch
for grow, alpha in [(0.32, 12), (0.22, 14), (0.13, 16), (0.06, 20)]:
    add(0, [(1.18 * math.cos(a * DEG) * (1 + grow * 0.6) + 0.05, -1.45 + 2.15 * math.sin(a * DEG) * (1 + grow * 0.4), 0) for a in range(0, 360, 12)], (0, 52, 170, alpha))
well = [(0.55, ARCH[0] + ARCH[2] * math.cos(a * DEG), ARCH[1] + ARCH[2] * math.sin(a * DEG)) for a in range(0, 361, 10)]
add(1, well, DEEP)

# ---- 2: the wheel
RW, WW = 0.38, 0.62
FACEW = WW / 2
WC = (0.69, ARCH[0], 0.38)
wheel = []
def w_add(layer, pts, col): wheel.append((layer, pts, col))
def w_polar(r, a, x): return (x, r * math.cos(a * DEG), r * math.sin(a * DEG))
def w_ring(r0, r1, x, col, layer, step=6):
    for a in range(0, 360, step):
        w_add(layer, [w_polar(r0, a - 0.4, x), w_polar(r1, a - 0.4, x), w_polar(r1, a + step + 0.4, x), w_polar(r0, a + step + 0.4, x)], col)
def w_disc(c, r, x, col, layer, n=20):
    w_add(layer, [(x, c[0] + r * math.cos(i * 2 * math.pi / n), c[1] + r * math.sin(i * 2 * math.pi / n)) for i in range(n)], col)
VIS = (-50, 140)
for a in range(VIS[0], VIS[1], 3):
    w_add(0, [w_polar(1, a - 0.3, -FACEW), w_polar(1, a + 3.3, -FACEW), w_polar(1, a + 3.3, FACEW), w_polar(1, a - 0.3, FACEW)], MID)
for x0, x1, off in [(-FACEW, -FACEW / 3, 0.0), (-FACEW / 3 + 0.012, FACEW / 3 - 0.012, 5.0), (FACEW / 3, FACEW, 0.0)]:
    for i in range(-6, 20):
        a = i * 10 + off
        if not (VIS[0] < a + 3.5 < VIS[1]): continue
        n = np.array([0, math.cos((a + 3.5) * DEG), math.sin((a + 3.5) * DEG)])
        s = 4.0 if x0 >= 0 else -4.0 if x1 <= 0 else 0.0
        w_add(1, [w_polar(1, a, x0), w_polar(1, a + 7, x0), w_polar(1, a + 7 + s, x1), w_polar(1, a + s, x1)], part(n))
w_ring(0.62, 0.965, FACEW, WHITE, 2); w_ring(0.965, 1.0, FACEW, MID, 2)
w_ring(0.895, 0.915, FACEW, MID, 3); w_ring(0.745, 0.765, FACEW, MID, 3)
for i in range(72):
    a = i * 5
    w_add(3, [w_polar(0.925, a, FACEW), w_polar(0.955, a, FACEW), w_polar(0.955, a + 1.6, FACEW), w_polar(0.925, a + 1.6, FACEW)], MID)
for a0, a1 in [(0, 34), (40, 52), (58, 90), (96, 104), (110, 150), (156, 166), (172, 210), (216, 224), (230, 262), (268, 290)]:
    a0 += 20; a1 += 20
    w_add(3, [w_polar(0.79, a, FACEW) for a in np.linspace(a0, a1, max(3, int((a1 - a0) / 6)))] + [w_polar(0.85, a, FACEW) for a in np.linspace(a1, a0, max(3, int((a1 - a0) / 6)))], MID)
# the rim protector (a raised ring on the sidewall), a row of dots, and a second row of lettering
w_ring(0.625, 0.655, FACEW + 0.012, WHITE, 3.5); w_ring(0.655, 0.665, FACEW + 0.012, MID, 3.5)
for i in range(60):
    a_ = i * 6 + 1
    w_add(3.6, [w_polar(0.672, a_, FACEW), w_polar(0.690, a_, FACEW), w_polar(0.690, a_ + 2.4, FACEW), w_polar(0.672, a_ + 2.4, FACEW)], MID)
for a0, a1 in [(10, 22), (30, 70), (78, 96), (104, 150), (158, 170), (180, 236), (244, 262), (270, 330)]:
    w_add(3.6, [w_polar(0.705, a, FACEW) for a in np.linspace(a0, a1, max(3, int((a1 - a0) / 6)))] + [w_polar(0.735, a, FACEW) for a in np.linspace(a1, a0, max(3, int((a1 - a0) / 6)))], MID)
# the lip of the rim: a bevel, lit on the outside and shaded inside, with a groove
w_ring(0.50, 0.605, FACEW - 0.025, WHITE, 4)
w_ring(0.585, 0.605, FACEW - 0.025, TINT, 4.1)
w_ring(0.535, 0.545, FACEW - 0.025, MID, 4.1)
w_ring(0.46, 0.50, FACEW - 0.025, TINT, 4)
RB, RECESS = 0.47, 0.13
for a in range(140, 320, 4):
    n = np.array([0, -math.cos((a + 2) * DEG), -math.sin((a + 2) * DEG)])
    x0, x1 = FACEW - 0.025, FACEW - 0.025 - RECESS
    w_add(5, [w_polar(RB, a - 0.3, x0), w_polar(RB, a + 4.3, x0), w_polar(RB, a + 4.3, x1), w_polar(RB, a - 0.3, x1)], part(n, 0.1))
XR = FACEW - 0.025 - RECESS
# the brake disc, behind the spokes, with its slots and the caliper
XD = XR - 0.045
w_ring(0.15, 0.405, XD, TINT, 5.5)
w_ring(0.385, 0.405, XD, MID, 5.6)
w_ring(0.15, 0.175, XD, MID, 5.6)
for i in range(28):
    a_ = i * 360 / 28
    w_add(5.7, [w_polar(0.20, a_, XD), w_polar(0.36, a_ + 1.2, XD), w_polar(0.36, a_ + 3.4, XD), w_polar(0.20, a_ + 2.2, XD)], DEEP)
for dx, col in ((0.0, MID), (0.05, WHITE)):
    w_add(5.8, [w_polar(r, a, XD + dx) for r, a in [(0.23, 205), (0.43, 205), (0.43, 250), (0.23, 250)]], col)
w_add(5.9, [w_polar(r, a, XD + 0.052) for r, a in [(0.27, 212), (0.40, 212), (0.40, 243), (0.27, 243)]], TINT)
w_add(5.9, [w_polar(0.335, a, XD + 0.054) for a in np.linspace(215, 240, 6)] + [w_polar(0.345, a, XD + 0.054) for a in np.linspace(240, 215, 6)], MID)
# the spokes: five stems that each fork in two thin arms to the rim, with a ridge along each
def sp_poly(c0, c1, r0, r1):
    t = math.atan2(c1[1] - c0[1], c1[0] - c0[0]); nx, ny = -math.sin(t), math.cos(t)
    return [(c0[0] + nx * r0, c0[1] + ny * r0), (c1[0] + nx * r1, c1[1] + ny * r1), (c1[0] - nx * r1, c1[1] - ny * r1), (c0[0] - nx * r0, c0[1] - ny * r0)]
def draw_spoke(c0, c1, r0, r1, ridge=True):
    q = sp_poly(c0, c1, r0, r1)
    for dx, col, ly in ((0.0, MID, 6), (0.045, WHITE, 7)):
        w_add(ly, [(XR + dx, a, b) for a, b in q], col); w_disc(c0, r0, XR + dx, col, ly, 12); w_disc(c1, r1, XR + dx, col, ly, 12)
    if ridge:
        w_add(7.1, [(XR + 0.046, *((c0[0] * 0.7 + c1[0] * 0.3 + (r0 * 0.3) * -math.sin(math.atan2(c1[1] - c0[1], c1[0] - c0[0]))), (c0[1] * 0.7 + c1[1] * 0.3 + (r0 * 0.3) * math.cos(math.atan2(c1[1] - c0[1], c1[0] - c0[0])))))] + [(XR + 0.046, c1[0] * 0.9 + c0[0] * 0.1, c1[1] * 0.9 + c0[1] * 0.1), (XR + 0.046, c0[0] * 0.7 + c1[0] * 0.3, c0[1] * 0.7 + c1[1] * 0.3)], TINT)
for i in range(5):
    deg = 90 + i * 72
    def pt(r, d): return (r * math.cos(d * DEG), r * math.sin(d * DEG))
    fork = pt(0.27, deg)
    draw_spoke(pt(0.11, deg), fork, 0.040, 0.030, False)
    for side in (-1, 1):
        draw_spoke(fork, pt(0.46, deg + side * 17), 0.028, 0.040, False)
# the hub: a plate, a ring of five lug nuts, and a centre cap with rings
for x, col, ly in ((XR, MID, 6), (XR + 0.045, WHITE, 8)): w_disc((0, 0), 0.155, x, col, ly, 32)
w_ring_hub = [(0.15, 0.13, TINT, 8.1), (0.115, 0.10, MID, 8.1)]
for i in range(5):
    t = (90 + 36 + i * 72) * DEG
    c = (0.108 * math.cos(t), 0.108 * math.sin(t))
    w_disc(c, 0.026, XR + 0.05, MID, 9, 6)
    w_disc(c, 0.016, XR + 0.054, WHITE, 9.1, 6)
    w_disc(c, 0.006, XR + 0.056, MID, 9.2, 6)
w_disc((0, 0), 0.078, XR + 0.052, TINT, 9.3, 28)
w_disc((0, 0), 0.062, XR + 0.056, WHITE, 9.4, 28)
w_disc((0, 0), 0.044, XR + 0.058, MID, 9.5, 24)
w_disc((0, 0), 0.034, XR + 0.060, TINT, 9.6, 24)
w_disc((0, 0), 0.014, XR + 0.062, WHITE, 9.7, 16)
for layer, pts, col in wheel:
    q = [(WC[0] + RW * x, WC[1] + RW * y, WC[2] + RW * z) for x, y, z in pts]
    polys.append((2 + layer / 100.0, sum(a + b + c for a, b, c in q) / len(q), q, col))

def surface_quads(group, grid, col=None, hide=None, lo=0.0, interior=None):
    """Draw a grid of points as quads, shaded by their own normal; quads turned away from the viewer are left out."""
    for i in range(len(grid) - 1):
        for j in range(len(grid[0]) - 1):
            q = [grid[i][j], grid[i + 1][j], grid[i + 1][j + 1], grid[i][j + 1]]
            if hide and hide(q): continue
            n = normal(q)
            if interior is not None:
                c = np.mean(np.array(q), axis=0)
                raw = np.cross(np.array(q[1]) - np.array(q[0]), np.array(q[3]) - np.array(q[0]))
                m = np.linalg.norm(raw)
                if m == 0: continue
                raw = raw / m
                if np.dot(raw, c - np.array(interior)) < 0: raw = -raw
                if np.dot(raw, VIEW) <= 0.02: continue
                n = raw
            if np.dot(np.cross(np.array(q[1]) - np.array(q[0]), np.array(q[3]) - np.array(q[0])), VIEW) < 0 and col is None and False: continue
            add(group, q, col or body(n))

# ================================================================================================ the body
# the side, from the nose back to the rear, with the wheel arch cut out of it (a flare is put round the cut afterwards)
ys = [YC - i * 0.10 for i in range(int((YC - YBACK) / 0.10) + 1)]
us = [i * 0.1 for i in range(0, 11)]
side_grid = [[side_surf(y, u) for u in us] for y in ys]
_T0 = math.degrees(math.asin((Z0 - ARCH[1]) / ARCH[2]))
def in_arch(q):
    """A piece of the side panel is left out if any part of it is over the opening of the arch (the wheel shows through there). What is left
    out never reaches further than the flare round the arch, which covers it."""
    if q[0][0] <= A - 0.2: return False
    return min(math.hypot(p[1] - ARCH[0], p[2] - ARCH[1]) for p in q) < ARCH[2]
underlay = [(A - 0.07, YC, Z0 + 0.04)] + [(A - 0.07, ARCH[0] + ARCH[2] * math.cos(a * DEG), max(Z0 + 0.04, ARCH[1] + ARCH[2] * math.sin(a * DEG))) for a in np.linspace(math.degrees(math.asin((Z0 - ARCH[1]) / ARCH[2])), 180 - math.degrees(math.asin((Z0 - ARCH[1]) / ARCH[2])), 40)] + [(A - 0.07, YBACK, Z0 + 0.04), (A - 0.07, YBACK, 0.95), (A - 0.07, -1.4, 0.95), (A - 0.07, YC, 0.78)]
add(2.9, underlay, tone(0.93))
surface_quads(3, side_grid, hide=in_arch)
# the shoulder, going round the nose and back along the side
ts = list(range(0, 181, 3))
us_full = [i * 0.1 for i in range(0, 21)]
arc_grid = [[surf(t, u) for u in us_full] for t in ts]
surface_quads(3, arc_grid, interior=(0.0, YC, 0.45))
# the shoulder along the side up to the windshield
us_sh = [1 + i * 0.1 for i in range(0, 11)]
ys_sh = [YC - i * 0.10 for i in range(int((YC + 1.7) / 0.10 + 0.5) + 1)]    # past the windshield, until the rounding of the shoulder has died away into the door
shoulder_side = [[side_surf(y, u) for u in us_sh] for y in ys_sh]
surface_quads(3, shoulder_side)
# the left side, which the nose runs into: its wall and shoulder, back to the windshield (we only see its top)
def side_surf_left(y, u):
    inset, z = section(u, y)
    return (-(A - inset), y, z)
left_wall = [[side_surf_left(y, u) for u in us_full] for y in ys_sh]
surface_quads(3, left_wall, interior=(0.0, -0.9, 0.45))
# the top: the hood and the fenders, a polar grid inside the nose, then a strip along the side up to the windshield
def inset_pt(t, d):
    (x, y), (nx, ny) = outline(t)
    return (x - nx * d, y - ny * d)
def hood_pt(x, y): return (x, y, hoodz(y, x))
hood_grid = []
C0 = (0.0, YC)
for k in range(0, 9):
    al = k / 8
    row = []
    for t in range(0, 181, 3):
        edge = surf(t, 2.0)      # the top of the shoulder: the hood starts exactly on it, so the two share an edge and nothing shows between them
        qx, qy = edge[0], edge[1]
        x = C0[0] + al * (qx - C0[0]); y = C0[1] + al * (qy - C0[1])
        row.append(edge if k == 8 else hood_pt(x, y))
    hood_grid.append(row)
surface_quads(4, hood_grid)
xs_top = [-(A - RS) + i * (2 * (A - RS)) / 14 for i in range(15)]
back_grid = [[hood_pt(x, y) for x in xs_top] for y in np.linspace(YC, -1.4, 17)]    # down to the very foot of the windshield
surface_quads(4, back_grid)

# ---- the flare round the wheel arch: a raised lip, so the arch has an edge and not a hole
t0 = math.degrees(math.asin((Z0 - ARCH[1]) / ARCH[2]))
def taper(a):
    """1 along the arch, falling to 0 over the last 20 degrees at each end, where the arch meets the sill: the lip dies away into the panel."""
    e = max(0.0, min(a - t0, (180 - t0) - a)) / 20.0
    e = min(1.0, e)
    return e * e * (3 - 2 * e)
def flare_pt(a, r):
    lip = 0.032 * max(0.0, 1 - (r - ARCH[2]) / 0.11) ** 2 * taper(a)
    y = ARCH[0] + r * math.cos(a * DEG)
    z = max(Z0, ARCH[1] + r * math.sin(a * DEG))
    tuck = TUCK * max(0.0, 1 - (z - Z0) / (zs(y) - Z0)) ** 2     # the panel tucks in towards the sill, and the flare goes with it
    return (A - tuck + lip, y, z)
radii = [ARCH[2] + i * 0.0325 for i in range(0, 5)]
angles = np.linspace(t0 + 5, 180 - t0 - 5, 60)
flare = [[flare_pt(a, r) for r in radii] for a in angles]
surface_quads(5, flare, col=None)
add(5.1, [flare_pt(a, ARCH[2]) for a in angles] + [(A + 0.034 * taper(a), ARCH[0] + (ARCH[2] - 0.012) * math.cos(a * DEG), ARCH[1] + (ARCH[2] - 0.012) * math.sin(a * DEG)) for a in angles[::-1]], MID)
# the inside of the arch: the wall of the wheel well, from the edge of the lip back to the floor of the well. We see the far side of it,
# lit from the side, so it has a gradient and the wheel has something to stand in
XWELL = 0.50
for a in np.arange(t0 + 5, 180 - t0 - 5, 3.0):
    a1 = min(a + 3.0, 180 - t0 - 5)
    n = np.array([0.0, -math.cos((a + 1.5) * DEG), -math.sin((a + 1.5) * DEG)])
    if float(np.dot(n, VIEW)) < 0.03: continue
    y0, z0 = ARCH[0] + ARCH[2] * math.cos(a * DEG), ARCH[1] + ARCH[2] * math.sin(a * DEG)
    y1, z1 = ARCH[0] + ARCH[2] * math.cos(a1 * DEG), ARCH[1] + ARCH[2] * math.sin(a1 * DEG)
    xa, xb = A + 0.032 * taper(a), A + 0.032 * taper(a1)
    # a gradient along the depth: light at the lip, darker towards the floor
    for k in range(4):
        f0, f1 = k / 4, (k + 1) / 4
        xs0 = xa + (XWELL - xa) * f0; xs1 = xa + (XWELL - xa) * f1
        xt0 = xb + (XWELL - xb) * f0; xt1 = xb + (XWELL - xb) * f1
        add(1.5 + k * 0.01, [(xs0, y0, z0), (xt0, y1, z1), (xt1, y1, z1), (xs1, y0, z0)], tone(0.62 - 0.40 * (f0 + f1) / 2 + 0.22 * float(np.dot(-n, Lv)), 0.12))

# ================================================================================================ surface details, put on the body by (t, u)
def chaikin(pts, n=3, closed=True):
    for _ in range(n):
        out = []
        m = len(pts)
        for i in range(m if closed else m - 1):
            p, q = pts[i], pts[(i + 1) % m]
            out += [(0.75 * p[0] + 0.25 * q[0], 0.75 * p[1] + 0.25 * q[1]), (0.25 * p[0] + 0.75 * q[0], 0.25 * p[1] + 0.75 * q[1])]
        pts = out
    return pts
def patch(group, tu, col, extra=0.004):
    add(group, [surf(t, u, extra) for t, u in tu], col)
def patch2(group, tu, col, extra=0.004):
    """The same patch on both sides of the car (t mirrored round the front)."""
    patch(group, tu, col, extra)
    patch(group, [(111 + ((180 - t) - 111) * 0.43, u) for t, u in tu], col, extra)
def scaled(tu, f):
    ct = sum(p[0] for p in tu) / len(tu); cu = sum(p[1] for p in tu) / len(tu)
    return [(ct + (t - ct) * f, cu + (u - cu) * f) for t, u in tu]
def ellipse_tu(ct, cu, rt, ru, n=18): return [(ct + rt * math.cos(i * 2 * math.pi / n), cu + ru * math.sin(i * 2 * math.pi / n)) for i in range(n)]

# the headlight: an almond that wraps round the corner and sweeps up the fender
hl = chaikin([(6, 0.78), (9, 0.64), (28, 0.58), (54, 0.60), (67, 0.68), (69, 0.82), (58, 1.00), (36, 1.16), (16, 1.18), (7, 1.02)], 3)
patch2(6, hl, MID, 0.006)
patch2(6.1, scaled(hl, 0.86), TINT, 0.010)
patch2(6.2, ellipse_tu(26, 0.86, 8.5, 0.12), MID, 0.012)
patch2(6.3, ellipse_tu(26, 0.86, 5.6, 0.08), WHITE, 0.014)
patch2(6.2, ellipse_tu(54, 0.80, 6.5, 0.095), MID, 0.012)
patch2(6.3, ellipse_tu(54, 0.80, 4.2, 0.06), WHITE, 0.014)
patch2(6.2, chaikin([(10, 1.10), (40, 1.10), (62, 0.97), (40, 1.03), (12, 1.05)], 3), WHITE, 0.012)      # a highlight along the top of the lens
# the grille: a wide shape between the headlights, a frame, horizontal bars and the badge in the middle
gr = chaikin([(73, 0.64), (73, 1.04), (107, 1.04), (107, 0.64)], 2)
patch(6, gr, MID, 0.005)
patch(6.05, scaled(gr, 0.92), DEEP, 0.007)
for i in range(6):
    u = 0.70 + i * 0.055
    patch(6.1, [(75, u), (105, u), (105, u + 0.022), (75, u + 0.022)], TINT, 0.010)
patch(6.2, ellipse_tu(90, 0.86, 6.5, 0.12), MID, 0.013)
patch(6.3, ellipse_tu(90, 0.86, 4.6, 0.085), WHITE, 0.016)
patch(6.4, ellipse_tu(90, 0.86, 2.0, 0.036), MID, 0.018)
# the plate recess, below the grille
patch(6, [(81, 0.26), (99, 0.26), (99, 0.45), (81, 0.45)], MID, 0.005)
patch(6.1, [(82, 0.28), (98, 0.28), (98, 0.43), (82, 0.43)], WHITE, 0.008)
# the intake of the bumper, a wide mouth with a mesh, and the fog lights with their trim
patch(6, chaikin([(60, 0.06), (60, 0.22), (70, 0.26), (110, 0.26), (120, 0.22), (120, 0.06), (110, 0.03), (70, 0.03)], 2), DEEP, 0.005)
for i in range(3):
    u = 0.07 + i * 0.05
    patch(6.1, [(64, u), (116, u), (116, u + 0.014), (64, u + 0.014)], TINT, 0.007)
patch(6, ellipse_tu(40, 0.30, 7.5, 0.13), MID, 0.006)
patch(6.1, ellipse_tu(40, 0.30, 5.2, 0.09), TINT, 0.008)
patch(6.2, ellipse_tu(40, 0.30, 2.6, 0.045), WHITE, 0.010)
# the chin: a lip under the bumper, and the line where bumper and nose meet
# the character line along the shoulder, and a band of reflection above it
def side_strip(u0, u1, col, y0=YC, y1=-3.4, extra=0.003, group=5.9):
    add(group, [side_surf(y0, u0, extra), side_surf(y1, u0, extra), side_surf(y1, u1, extra), side_surf(y0, u1, extra)], col)
AY0, AY1 = ARCH[0] + ARCH[2] + 0.13, ARCH[0] - ARCH[2] - 0.13   # the arch with its flare, along the side
side_strip(1.30, 1.355, TINT, AY1, -1.4) if AY1 > -1.4 else None
side_strip(1.0, 1.02, MID, AY1, -3.4)
side_strip(0.0, 0.05, MID, ARCH[0] - ARCH[2] * math.cos(t0 * DEG) - 0.12, -3.4)

# the hood: two sculpted bulges and a centre groove, and the gap between hood and fender
def crease(xa, xb, ya, yb, w, col, lift=0.004):
    """A thin line on the hood from (xa, ya) to (xb, yb), w wide."""
    n = 8
    left, right = [], []
    for k in range(n + 1):
        f = k / n
        x = xa + (xb - xa) * f; y = ya + (yb - ya) * f
        left.append((x - w / 2, y, hoodz(y, x - w / 2) + lift)); right.append((x + w / 2, y, hoodz(y, x + w / 2) + lift))
    add(7, left + right[::-1], col)
for sgn in (1, -1):
    crease(sgn * 0.44, sgn * 0.17, -1.30, -0.16, 0.026, MID)
    crease(sgn * 0.44 + sgn * 0.03, sgn * 0.17 + sgn * 0.03, -1.30, -0.16, 0.014, TINT)

# ================================================================================================ the rest: windshield, window, door, mirror
SX = A
def sd(y, z): return (SX + 0.002, y, z)
WY0, WZ0, WY1, WZ1 = -1.4, hoodz(-1.4) - 0.012, -2.4, 1.46
def ws(x, f): return (x, WY0 + (WY1 - WY0) * f, WZ0 + (WZ1 - WZ0) * f)
nW = np.array([0, 0.43, 0.9]); nW = nW / np.linalg.norm(nW)
add(8, [ws(-0.69, 0), ws(0.69, 0), ws(0.69, 1), ws(-0.69, 1)], body(nW))
GLASS, GLASS_TOP, DARKEST = (92, 160, 244), (74, 142, 238), (40, 100, 214)
# the glass, a little darker towards the roof where it reflects the sky; its frame is the white panel behind it
add(8.1, [ws(-0.60, 0.07), ws(0.60, 0.07), ws(0.60, 0.93), ws(-0.60, 0.93)], GLASS)
add(8.11, [ws(-0.60, 0.50), ws(0.60, 0.50), ws(0.60, 0.93), ws(-0.60, 0.93)], GLASS_TOP)
add(8.12, [ws(-0.60, 0.46), ws(0.60, 0.46), ws(0.60, 0.50), ws(-0.60, 0.50)], (84, 152, 241))    # where the two tones meet, soft
# the black band at the foot (the cowl), exactly as wide as the glass
add(8.13, [ws(-0.60, 0.0), ws(0.60, 0.0), ws(0.60, 0.075), ws(-0.60, 0.075)], DARKEST)
# the wipers, parked along the foot of the glass: thin, dark, with a pivot at the middle
for xa, xb in ((-0.50, -0.06), (0.04, 0.50)):
    add(8.25, [ws(xa, 0.100), ws(xb, 0.116), ws(xb, 0.133), ws(xa, 0.117)], DARKEST)
# two reflections, narrow and close in colour to the glass
add(8.2, [ws(0.42, 0.075), ws(0.33, 0.075), ws(0.06, 0.93), ws(0.15, 0.93)], (118, 180, 248))
add(8.2, [ws(0.27, 0.075), ws(0.245, 0.075), ws(-0.02, 0.93), ws(0.005, 0.93)], (118, 180, 248))
ZB2 = hoodz(-1.4) + 0.0
add(7.9, [ws(-0.69, 0), ws(0.69, 0), hood_pt(0.69, -1.2), hood_pt(-0.69, -1.2)], tone(0.97))
nP = np.array([0.6, 0.3, 0.75]); nP = nP / np.linalg.norm(nP)
add(8.05, [ws(0.69, 0), (A, WY0, ZB2), (A, WY1 - 0.03, 1.425), ws(0.69, 1)], body(nP))                    # the pillar between the windshield and the side
add(8.05, [(A, WY0, ZB2), (0.69, WY0, ZB2), (0.69, -1.64, ZB2 + 0.03), (A, -1.64, ZB2 + 0.03)], body(np.array([0, 0, 1.0])))  # the cowl beside the windshield
# the left pillar: the shoulder of the left side goes on rising along the edge of the windshield, so the line of the car does not stop
def left_edge(u):
    inset, z = section(u, WY0)
    return (-(A - inset), WY0, z)
for k in range(10):
    u0, u1 = 1 + k * 0.1, 1.1 + k * 0.1
    # the last strip runs a little under the frame of the windshield, so the two meet with no hairline of sky between them
    ov = 0.025 if k == 9 else 0.0
    top0 = (-A + (A - 0.69) * (u0 - 1), WY1, 1.425 if u0 < 1.999 else WZ1)
    top1 = (-A + (A - 0.69) * (u1 - 1) + ov, WY1, 1.425 if u1 < 1.999 else WZ1)
    e0, e1 = left_edge(u0), left_edge(u1)
    e1 = (e1[0] + ov, e1[1], e1[2])
    q = [e0, top0, top1, e1]
    add(8.05, q, body(normal(q)) if k < 6 else body(nW))     # the upper strips take the colour of the frame they join
add(8.05, [ws(-0.69, 1), ws(0.69, 1), (A, WY1, 1.425), (A, YBACK, 1.425), (-A, YBACK, 1.425), (-A, WY1, 1.425)], body(np.array([0, 0, 1.0])))   # the roof
add(8.3, [sd(-1.4, ZB2), sd(-2.4, 1.425), sd(-3.4, 1.425), sd(-3.4, ZB2)], body(np.array([1.0, 0, 0])))
add(8.4, [sd(-1.62, ZB2 + 0.03), sd(-2.34, 1.39), sd(-3.4, 1.39), sd(-3.4, ZB2 + 0.03)], DEEP)
add(8.5, [sd(-1.9, ZB2 + 0.03), sd(-2.0, ZB2 + 0.03), sd(-2.55, 1.39), sd(-2.45, 1.39)], MID)
add(8.5, [sd(-2.3, ZB2 + 0.03), sd(-2.34, ZB2 + 0.03), sd(-2.7, 1.39), sd(-2.66, 1.39)], MID)
add(8.4, [sd(-1.78, 0.30), sd(-1.80, 0.30), sd(-1.80, ZB2 - 0.07), sd(-1.78, ZB2 - 0.07)], MID)
# the mirror: a rounded housing on an arm on the door. We look at it from the front and from outside, so what is seen is the shell, the arm,
# the indicator and the shadow it throws on the door; the glass looks backwards.
MC = (A + 0.125, -1.585, ZB2 + 0.075)      # centre of the housing
MR = (0.14, 0.16, 0.088)                   # half sizes: out from the door, along the car, up
def mpt(th, ph, k=1.0):
    t, f = th * DEG, ph * DEG
    taper = 1.0 - 0.22 * max(0.0, math.sin(t))      # the shell narrows towards the front, like a drop
    return (MC[0] + MR[0] * k * math.sin(f) * math.cos(t) * taper, MC[1] + MR[1] * k * math.sin(f) * math.sin(t), MC[2] + MR[2] * k * math.cos(f))
def mnormal(th, ph):
    t, f = th * DEG, ph * DEG
    n = np.array([math.sin(f) * math.cos(t) / MR[0], math.sin(f) * math.sin(t) / MR[1], math.cos(f) / MR[2]])
    return n / np.linalg.norm(n)
def mshade(n):   # more contrast than the paint: white on top, pale blue on the sides, deeper under the edge
    return tone(0.16 + 0.88 * float(np.dot(n, Lv)))
# the shadow it throws on the door (the light comes from the right, the front and above, so it falls back and down)
sh = [(A + 0.003, -1.60 - 0.12 * math.cos(a * DEG) - 0.05, ZB2 - 0.07 - 0.075 * math.sin(a * DEG)) for a in range(0, 360, 20)]
add(8.9, sh, (0, 70, 200, 62))
# the arm: a wedge from the door to the underside of the housing
add(9, [(A, -1.50, ZB2 - 0.03), (A + 0.09, -1.54, ZB2 - 0.005), (A + 0.09, -1.66, ZB2 - 0.005), (A, -1.70, ZB2 - 0.03)], part(np.array([0, 0, 1.0]), 0.5))
add(9, [(A + 0.09, -1.54, ZB2 - 0.005), (A + 0.09, -1.66, ZB2 - 0.005), (A + 0.09, -1.66, ZB2 - 0.05), (A + 0.09, -1.54, ZB2 - 0.05)], tone(0.45))
# the shell, a half ellipsoid facing out and forward
for th in range(-40, 181, 4):
    for ph in range(0, 180, 4):
        q = [mpt(th - 0.3, ph - 0.3), mpt(th + 4.3, ph - 0.3), mpt(th + 4.3, ph + 4.3), mpt(th - 0.3, ph + 4.3)]
        n = mnormal(th + 2, ph + 2)
        if float(np.dot(n, VIEW)) < 0.02: continue
        add(9.2, q, mshade(n))
# a highlight on the top, a small rounded slot on the outer front
def blob(th0, ph0, rt, rp, k=1.01, n=16):
    return [mpt(th0 + rt * math.cos(i * 2 * math.pi / n), ph0 + rp * math.sin(i * 2 * math.pi / n), k) for i in range(n)]
add(9.3, blob(62, 34, 22, 8, 1.006), WHITE)

# ================================================================================================ project, place, draw
polys.sort(key=lambda p: (p[0], p[1]))
PIX = 330
ORIGIN = P(*WC)
TARGET = (650, 650)
def to_canvas(q):
    x, y = P(*q)
    return ((x - ORIGIN[0]) * PIX + TARGET[0], (y - ORIGIN[1]) * PIX + TARGET[1])
canvas = [(col, [to_canvas(q) for q in pts]) for _, _, pts, col in polys]

def render(size, scale=1.0):
    k = size / S
    layer = Image.new('RGBA', (size * K, size * K), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    tx = lambda p: (((p[0] - S / 2) * scale + S / 2) * k * K, ((p[1] - S / 2) * scale + S / 2) * k * K)
    for col, pts in canvas:
        if len(col) == 4:
            fill = col
        else:
            fill = col + (255,)
        if fill[3] < 255:
            tmp = Image.new('RGBA', layer.size, (0, 0, 0, 0))
            ImageDraw.Draw(tmp).polygon([tx(p) for p in pts], fill=fill)
            layer.alpha_composite(tmp)
            d = ImageDraw.Draw(layer)
        else:
            # an outline of the same colour closes the hairline between neighbouring pieces, where what is behind would show
            d.polygon([tx(p) for p in pts], fill=fill, outline=fill)
    return layer.resize((size, size), Image.LANCZOS)

def gradient(size):
    y = np.linspace(0, 1, size)[:, None]; x = np.linspace(0, 1, size)[None, :]
    t = np.clip(0.75 * y + 0.25 * x, 0, 1)
    img = np.zeros((size, size, 3), np.float32)
    for i in range(3): img[..., i] = BLUE_TOP[i] * (1 - t) + BLUE_BOT[i] * t
    return Image.fromarray(img.astype(np.uint8), 'RGB')
def save(img, name): img.save(os.path.join(OUT, name), optimize=True)

icon = gradient(S).convert('RGBA'); icon.alpha_composite(render(S)); save(icon.convert('RGB'), 'icon.png')
rounded = icon.copy()
mask = Image.new('L', (S * K, S * K), 0)
ImageDraw.Draw(mask).rounded_rectangle((0, 0, S * K - 1, S * K - 1), radius=int(0.235 * S * K), fill=255)
rounded.putalpha(mask.resize((S, S), Image.LANCZOS)); save(rounded, 'logo.png')
save(rounded.resize((256, 256), Image.LANCZOS), 'logo-256.png')   # the one the screens of the app show
sp = Image.new('RGBA', (S, S), (0, 0, 0, 0)); sp.alpha_composite(render(S, 0.8)); save(sp, 'splash-icon.png')
save(icon.convert('RGB').resize((96, 96), Image.LANCZOS), 'favicon.png')

def rgb(c): return f'rgb({c[0]},{c[1]},{c[2]})' if len(c) == 3 else f'rgb({c[0]},{c[1]},{c[2]})" fill-opacity="{c[3] / 255:.2f}'
body_svg = ['  <path fill="{}" d="M {} Z"/>'.format(rgb(col), ' L '.join(f'{x:.1f} {y:.1f}' for x, y in pts)) for col, pts in canvas]
svg = f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {S} {S}" width="{S}" height="{S}">
  <title>Viajecito</title>
  <defs>
    <linearGradient id="sky" x1="0" y1="0" x2="0.25" y2="1">
      <stop offset="0" stop-color="rgb{BLUE_TOP}"/>
      <stop offset="1" stop-color="rgb{BLUE_BOT}"/>
    </linearGradient>
    <clipPath id="tile"><rect width="{S}" height="{S}" rx="{int(0.235 * S)}"/></clipPath>
  </defs>
  <rect width="{S}" height="{S}" rx="{int(0.235 * S)}" fill="url(#sky)"/>
  <g clip-path="url(#tile)">
''' + '\n'.join(body_svg) + '\n  </g>\n</svg>\n'
open(os.path.join(OUT, 'logo.svg'), 'w', encoding='utf8').write(svg)
print('done', len(canvas))
