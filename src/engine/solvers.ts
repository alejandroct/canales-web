/** Métodos numéricos usados por el motor hidráulico. */

export const G = 9.81;

export class HydraulicError extends Error {}

/**
 * Raíz de f en [a, b] por el método de Brent (bisección + secante + interpolación
 * cuadrática inversa). Requiere f(a)·f(b) <= 0.
 */
export function brent(f: (x: number) => number, a: number, b: number, tol = 1e-10, maxIter = 200): number {
  let fa = f(a);
  let fb = f(b);
  if (fa === 0) return a;
  if (fb === 0) return b;
  if (fa * fb > 0) throw new HydraulicError('La raíz no está acotada en el intervalo dado.');
  if (Math.abs(fa) < Math.abs(fb)) {
    [a, b] = [b, a];
    [fa, fb] = [fb, fa];
  }
  let c = a;
  let fc = fa;
  let d = b - a;
  let mflag = true;
  for (let i = 0; i < maxIter; i++) {
    let s: number;
    if (fa !== fc && fb !== fc) {
      s =
        (a * fb * fc) / ((fa - fb) * (fa - fc)) +
        (b * fa * fc) / ((fb - fa) * (fb - fc)) +
        (c * fa * fb) / ((fc - fa) * (fc - fb));
    } else {
      s = b - (fb * (b - a)) / (fb - fa);
    }
    const lo = (3 * a + b) / 4;
    const cond1 = !((s > Math.min(lo, b) && s < Math.max(lo, b)));
    const cond2 = mflag && Math.abs(s - b) >= Math.abs(b - c) / 2;
    const cond3 = !mflag && Math.abs(s - b) >= Math.abs(c - d) / 2;
    const cond4 = mflag && Math.abs(b - c) < tol;
    const cond5 = !mflag && Math.abs(c - d) < tol;
    if (cond1 || cond2 || cond3 || cond4 || cond5) {
      s = (a + b) / 2;
      mflag = true;
    } else {
      mflag = false;
    }
    const fs = f(s);
    d = c;
    c = b;
    fc = fb;
    if (fa * fs < 0) {
      b = s;
      fb = fs;
    } else {
      a = s;
      fa = fs;
    }
    if (Math.abs(fa) < Math.abs(fb)) {
      [a, b] = [b, a];
      [fa, fb] = [fb, fa];
    }
    if (fb === 0 || Math.abs(b - a) < tol * Math.max(1, Math.abs(b))) return b;
  }
  return b;
}

/**
 * Busca un intervalo [lo, hi] con cambio de signo para una función creciente desde lo,
 * duplicando hi hasta `limit`.
 */
export function bracketUp(f: (x: number) => number, lo: number, hi: number, limit = 1e5): [number, number] {
  const flo = f(lo);
  let fhi = f(hi);
  while (flo * fhi > 0) {
    lo = hi;
    hi *= 2;
    if (hi > limit) throw new HydraulicError('No se encontró solución: revise los datos.');
    fhi = f(hi);
  }
  return [lo, hi];
}

/** Máximo de una función unimodal en [a, b] por sección áurea. */
export function goldenMax(f: (x: number) => number, a: number, b: number, tol = 1e-9): { x: number; fx: number } {
  const gr = (Math.sqrt(5) - 1) / 2;
  let c = b - gr * (b - a);
  let d = a + gr * (b - a);
  let fc = f(c);
  let fd = f(d);
  while (Math.abs(b - a) > tol * Math.max(1, Math.abs(a) + Math.abs(b))) {
    if (fc > fd) {
      b = d;
      d = c;
      fd = fc;
      c = b - gr * (b - a);
      fc = f(c);
    } else {
      a = c;
      c = d;
      fc = fd;
      d = a + gr * (b - a);
      fd = f(d);
    }
  }
  const x = (a + b) / 2;
  return { x, fx: f(x) };
}

/** Integral de Simpson compuesta en [a, b] con n subintervalos (n par). */
export function simpson(f: (x: number) => number, a: number, b: number, n = 200): number {
  if (b <= a) return 0;
  if (n % 2) n++;
  const h = (b - a) / n;
  let s = f(a) + f(b);
  for (let i = 1; i < n; i++) s += f(a + i * h) * (i % 2 ? 4 : 2);
  return (s * h) / 3;
}

export function assertPositive(name: string, v: number): void {
  if (!Number.isFinite(v) || v <= 0) throw new HydraulicError(`${name} debe ser un número mayor que cero.`);
}

export function assertNonNegative(name: string, v: number): void {
  if (!Number.isFinite(v) || v < 0) throw new HydraulicError(`${name} debe ser un número mayor o igual a cero.`);
}

/** Integral por Simpson adaptativo con tolerancia absoluta `eps`. */
export function adaptiveSimpson(f: (x: number) => number, a: number, b: number, eps = 1e-10, maxDepth = 26): number {
  const fa = f(a);
  const fb = f(b);
  const m = (a + b) / 2;
  const fm = f(m);
  const whole = ((b - a) / 6) * (fa + 4 * fm + fb);
  const rec = (a: number, b: number, fa: number, fm: number, fb: number, whole: number, eps: number, depth: number): number => {
    const m = (a + b) / 2;
    const lm = (a + m) / 2;
    const rm = (m + b) / 2;
    const flm = f(lm);
    const frm = f(rm);
    const left = ((m - a) / 6) * (fa + 4 * flm + fm);
    const right = ((b - m) / 6) * (fm + 4 * frm + fb);
    const delta = left + right - whole;
    if (depth <= 0 || Math.abs(delta) <= 15 * eps) return left + right + delta / 15;
    return rec(a, m, fa, flm, fm, left, eps / 2, depth - 1) + rec(m, b, fm, frm, fb, right, eps / 2, depth - 1);
  };
  return rec(a, b, fa, fm, fb, whole, eps, maxDepth);
}
