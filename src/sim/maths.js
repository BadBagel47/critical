// Sines and the like, counted the same way in every browser (D-331).
//
// The language promises that + - * / and Math.sqrt give the very same answer everywhere, but not that Math.sin,
// Math.cos, Math.atan2, Math.hypot, Math.exp and the power ** do: Chrome, Safari and Firefox differ in the last digit.
// Online each player's browser steps the game for itself, so one such digit is enough for the players to come out of
// step within seconds (found with tools/onlinestress.mjs and by running the same game in two engines). So the game's
// logic takes them from here, and never from Math (tests/onlinestress.test.js).
//
// The polynomials are those of fdlibm:
//   Copyright (C) 1993 by Sun Microsystems, Inc. All rights reserved. Developed at SunSoft, a Sun Microsystems, Inc.
//   business. Permission to use, copy, modify, and distribute this software is freely granted, provided that this
//   notice is preserved.

export const sq = (x) => x * x;
export const hypot = (x, y) => Math.sqrt(x * x + y * y);

// Sine and cosine of x + y, where x is within a quarter turn's half of 0 and y is what x was rounded off by.
function sinNear(x, y) {
  const z = x * x;
  const v = z * x;
  const r =
    8.33333333332248946124e-3 +
    z *
      (-1.98412698298579493134e-4 +
        z * (2.75573137070700676789e-6 + z * (-2.50507602534068634195e-8 + z * 1.58969099521155010221e-10)));
  return x - (z * (0.5 * y - v * r) - y - v * -1.66666666666666324348e-1);
}
function cosNear(x, y) {
  const z = x * x;
  const r =
    z *
    (4.16666666666666019037e-2 +
      z *
        (-1.38888888888741095749e-3 +
          z *
            (2.48015872894767294178e-5 +
              z * (-2.75573143513906633035e-7 + z * (2.0875723212981748279e-9 + z * -1.13596475577881948265e-11)))));
  const half = 0.5 * z;
  const w = 1 - half;
  return w + (1 - w - half + (z * r - x * y));
}

// Sine (0) or cosine (1) of an angle: the quarter turns are taken away first, with the part of a quarter turn that
// has no room in one number taken away by itself.
function wave(a, quarter) {
  if (!Number.isFinite(a)) return NaN;
  const n = Math.floor(a * 6.36619772367581382433e-1 + 0.5);
  let x = a;
  let y = 0;
  if (n !== 0) {
    const t = a - n * 1.57079632673412561417;
    let w = n * 6.0771005063039659766e-11;
    const r = t - w;
    w = n * 2.02226624879595063154e-21 - (t - r - w);
    x = r - w;
    y = r - x - w;
  }
  const q = (((n + quarter) % 4) + 4) % 4;
  const v = q % 2 ? cosNear(x, y) : sinNear(x, y);
  return q > 1 ? -v : v;
}
export const sin = (a) => wave(a, 0);
export const cos = (a) => wave(a, 1);

const ATAN_HI = [0, 4.63647609000806093515e-1, 7.85398163397448278999e-1, 9.82793723247329054082e-1, Math.PI / 2];
const ATAN_LO = [
  0, 2.26987774529616870924e-17, 3.06161699786838301793e-17, 1.39033110312309984516e-17, 6.12323399573676603587e-17,
];
// The angle whose tangent is x, for an x that is not below 0.
function atan(x) {
  let k = 0;
  if (x >= 2.4375) {
    k = 4;
    x = -1 / x;
  } else if (x >= 1.1875) {
    k = 3;
    x = (x - 1.5) / (1 + 1.5 * x);
  } else if (x >= 0.6875) {
    k = 2;
    x = (x - 1) / (x + 1);
  } else if (x >= 0.4375) {
    k = 1;
    x = (2 * x - 1) / (2 + x);
  }
  const z = x * x;
  const w = z * z;
  const s1 =
    z *
    (3.33333333333329318027e-1 +
      w *
        (1.42857142725034663711e-1 +
          w *
            (9.09088713343650656196e-2 +
              w * (6.66107313738753120669e-2 + w * (4.97687799461593236017e-2 + w * 1.62858201153657823623e-2)))));
  const s2 =
    w *
    (-1.99999999998764832476e-1 +
      w *
        (-1.1111110405462355788e-1 +
          w * (-7.69187620504482999495e-2 + w * (-5.83357013379057348645e-2 + w * -3.6531572744216915527e-2))));
  if (k === 0) return x - x * (s1 + s2);
  return ATAN_HI[k] - (x * (s1 + s2) - ATAN_LO[k] - x);
}
const below = (v) => v < 0 || Object.is(v, -0);
// As Math.atan2, with its answers for nothing over nothing.
export function atan2(y, x) {
  if (Number.isNaN(y) || Number.isNaN(x)) return NaN;
  let a;
  if (y === 0) a = 0;
  else if (x === 0) a = Math.PI / 2;
  else a = atan(Math.abs(y / x));
  if (below(x) && x !== 0) a = Math.PI - (a - 1.2246467991473531772e-16);
  else if (y === 0 && below(x)) a = Math.PI;
  return below(y) ? -a : a;
}

// e to the x, for the small powers of the drag and the like.
export function exp(x) {
  if (Number.isNaN(x)) return NaN;
  if (x > 709) return Infinity;
  if (x < -740) return 0;
  const k = Math.floor(x * 1.442695040888963387 + 0.5);
  const hi = x - k * 6.9314718036912381649e-1;
  const lo = k * 1.90821492927058770002e-10;
  const r = hi - lo;
  const t = r * r;
  const c =
    r -
    t *
      (1.66666666666666019037e-1 +
        t *
          (-2.77777777770155933842e-3 +
            t * (6.61375632143793436117e-5 + t * (-1.6533902205465251539e-6 + t * 4.13813679705723846039e-8))));
  let y = 1 - (lo - (r * c) / (2 - c) - hi);
  for (let i = k; i > 0; i--) y *= 2;
  for (let i = k; i < 0; i++) y /= 2;
  return y;
}
