"""Self-contained ISO/IEC 18004 QR Code (Byte mode, ECC-L, V2–V4) SVG generator (100% Python)."""
from __future__ import annotations

_EXP = [0] * 512
_LOG = [0] * 256
_x = 1
for _i in range(255):
    _EXP[_i] = _x
    _LOG[_x] = _i
    _x <<= 1
    if _x & 0x100:
        _x ^= 0x11D
for _i in range(255, 512):
    _EXP[_i] = _EXP[_i - 255]


def _gf_mul(a: int, b: int) -> int:
    return 0 if (a == 0 or b == 0) else _EXP[_LOG[a] + _LOG[b]]


def _rs_gen_poly(deg: int) -> list[int]:
    poly = [1]
    for i in range(deg):
        nxt = [0] * (len(poly) + 1)
        for j, p in enumerate(poly):
            nxt[j] ^= p
            nxt[j + 1] ^= _gf_mul(p, _EXP[i])
        poly = nxt
    return poly


def _rs_encode(data: list[int], ec_len: int) -> list[int]:
    gen = _rs_gen_poly(ec_len)
    rem = list(data) + [0] * ec_len
    for i in range(len(data)):
        coef = rem[i]
        if coef != 0:
            for j in range(1, len(gen)):
                rem[i + j] ^= _gf_mul(gen[j], coef)
    return rem[len(data):]


_VERSIONS = [
    (2, 25, 34, 10, [6, 18]),
    (3, 29, 55, 15, [6, 22]),
    (4, 33, 80, 20, [6, 26]),
]


def _place_finder(grid: list[list[int | None]], r0: int, c0: int) -> None:
    size = len(grid)
    for dr in range(-1, 8):
        for dc in range(-1, 8):
            r, c = r0 + dr, c0 + dc
            if 0 <= r < size and 0 <= c < size:
                if 0 <= dr <= 6 and 0 <= dc <= 6:
                    on = dr in (0, 6) or dc in (0, 6) or (2 <= dr <= 4 and 2 <= dc <= 4)
                    grid[r][c] = 1 if on else 0
                else:
                    grid[r][c] = 0


def _place_align(grid: list[list[int | None]], r0: int, c0: int) -> None:
    for dr in range(-2, 3):
        for dc in range(-2, 3):
            grid[r0 + dr][c0 + dc] = 1 if max(abs(dr), abs(dc)) in (0, 2) else 0


def _format_bits(mask: int) -> int:
    data = (0b01 << 3) | mask
    rem = data << 10
    for i in range(14, 9, -1):
        if rem & (1 << i):
            rem ^= 0x537 << (i - 10)
    return ((data << 10) | rem) ^ 0x5412


def qr_matrix(text: str) -> list[list[int]]:
    raw = text.encode("utf-8")
    chosen = next((v for v in _VERSIONS if len(raw) + 3 <= v[2]), None)
    if chosen is None:
        raw = raw[:76]
        chosen = _VERSIONS[-1]

    _, size, data_cw, ec_cw, aligns = chosen
    bits: list[int] = []

    def push(val: int, n: int) -> None:
        for i in range(n - 1, -1, -1):
            bits.append((val >> i) & 1)

    push(0b0100, 4)
    push(len(raw), 8)
    for b in raw:
        push(b, 8)
    push(0, min(4, data_cw * 8 - len(bits)))
    while len(bits) % 8 != 0:
        bits.append(0)
    codewords = [int("".join(str(b) for b in bits[i:i + 8]), 2) for i in range(0, len(bits), 8)]
    pad = [0xEC, 0x11]
    pi = 0
    while len(codewords) < data_cw:
        codewords.append(pad[pi % 2])
        pi += 1
    full = codewords + _rs_encode(codewords, ec_cw)
    all_bits = [(cw >> i) & 1 for cw in full for i in range(7, -1, -1)]

    grid: list[list[int | None]] = [[None] * size for _ in range(size)]
    _place_finder(grid, 0, 0)
    _place_finder(grid, 0, size - 7)
    _place_finder(grid, size - 7, 0)
    for r in aligns:
        for c in aligns:
            if grid[r][c] is None:
                _place_align(grid, r, c)
    for i in range(8, size - 8):
        if grid[6][i] is None:
            grid[6][i] = 1 if i % 2 == 0 else 0
        if grid[i][6] is None:
            grid[i][6] = 1 if i % 2 == 0 else 0
    grid[size - 8][8] = 1

    for i in range(9):
        if grid[8][i] is None:
            grid[8][i] = 0
        if grid[i][8] is None:
            grid[i][8] = 0
    for i in range(size - 8, size):
        if grid[8][i] is None:
            grid[8][i] = 0
        if grid[i][8] is None:
            grid[i][8] = 0

    bi = 0
    col = size - 1
    up = True
    while col > 0:
        if col == 6:
            col -= 1
        rows = range(size - 1, -1, -1) if up else range(size)
        for r in rows:
            for c in (col, col - 1):
                if grid[r][c] is None:
                    bit = all_bits[bi] if bi < len(all_bits) else 0
                    bi += 1
                    if (r + c) % 2 == 0:
                        bit ^= 1
                    grid[r][c] = bit
        col -= 2
        up = not up

    fmt = _format_bits(0)
    for i in range(6):
        b = (fmt >> i) & 1
        grid[i][8] = b
        grid[8][size - 1 - i] = b
    grid[7][8] = (fmt >> 6) & 1
    grid[8][size - 7] = (fmt >> 6) & 1
    grid[8][8] = (fmt >> 7) & 1
    grid[8][size - 8] = (fmt >> 7) & 1
    grid[8][7] = (fmt >> 8) & 1
    grid[size - 7][8] = (fmt >> 8) & 1
    for i in range(9, 15):
        b = (fmt >> i) & 1
        grid[8][14 - i] = b
        grid[size - 15 + i][8] = b

    return [[int(cell or 0) for cell in row] for row in grid]


def qr_svg(text: str, quiet: int = 4) -> str:
    mat = qr_matrix(text)
    n = len(mat)
    total = n + 2 * quiet
    rects = [
        f'<rect x="{c + quiet}" y="{r + quiet}" width="1" height="1"/>'
        for r, row in enumerate(mat)
        for c, val in enumerate(row)
        if val
    ]
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {total} {total}" shape-rendering="crispEdges">'
        f'<rect width="{total}" height="{total}" fill="#ffffff"/>'
        f'<g fill="#111827">{"".join(rects)}</g>'
        f'</svg>'
    )
