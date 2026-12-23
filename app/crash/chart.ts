/**
 * Flight chart drawing for the Crash page, in the reference's units: the
 * frame is 868u wide and u = chart width / 868. The axes are drawn (not the
 * Chart_Axes image) so the chart can grow taller on tall phones; spacing and
 * colours are taken from that image. Y axis at x = 80u, X axis 45u above the
 * chart bottom, axis top 28u below the chart top. At rest: Y 1.1X…1.8X over
 * 8.54 steps of the axis height, X 1 s every 69.3u.
 */

export const AXIS_COLOR = 'rgb(224,155,215)';
const Y_SPAN = 8.54;
const X_SP_U = 69.3;

/** Multiplier per Y tick and seconds per X tick, smallest first. */
export const Y_STEPS = [0.1, 0.2, 0.25, 0.5, 1, 2, 5, 10, 20, 50];
export const X_STEPS = [1, 2, 3, 5, 10, 15, 20];

export type ChartGeom = {
  w: number;
  h: number;
  u: number;
  /** Origin (t = 0, m = 1) in CSS px. */
  ox: number;
  oy: number;
  axTop: number;
  axRight: number;
  /** Plot width / height in px (origin → right end / top of the axes). */
  pw: number;
  ph: number;
};

export function chartGeom(w: number, h: number): ChartGeom {
  const u = w / 868;
  const ox = 80 * u;
  const oy = h - 45 * u;
  const axTop = 28 * u;
  const axRight = 850 * u;
  return { w, h, u, ox, oy, axTop, axRight, pw: axRight - ox, ph: oy - axTop };
}

/**
 * The view grows continuously (no step jumps): seconds and multiplier span
 * across the plot. At rest it is the reference's 0–11.1 s × 1–1.854X; once the
 * rocket reaches HEAD_X / HEAD_Y of the plot it stays there and the chart
 * compresses under it, so the rocket never snaps back.
 */
export const X_RANGE0 = 770 / X_SP_U;
export const Y_RANGE0 = Y_SPAN * 0.1;
const HEAD_X = 0.7;
const HEAD_Y = 0.68;
/** Smooth max (4-norm): no kink where the view starts to grow, so the rocket
 *  eases into its spot instead of stopping dead. Head stays monotonic. */
const smax = (a: number, b: number) => Math.pow(a ** 4 + b ** 4, 0.25);
export const xRangeFor = (t: number) => smax(X_RANGE0, t / HEAD_X);
export const yRangeFor = (m: number) => smax(Y_RANGE0, (m - 1) / HEAD_Y);

export const xOf = (g: ChartGeom, t: number, xr: number) => g.ox + (t / xr) * g.pw;
export const yOf = (g: ChartGeom, m: number, yr: number) => g.oy - ((m - 1) / yr) * g.ph;

/** Smallest step from `steps` that is at least `need`. */
export function pickStep(steps: number[], need: number): number {
  for (const s of steps) if (s >= need - 1e-9) return s;
  return steps[steps.length - 1];
}

export function fmtStepLabel(v: number): string {
  if (v >= 10) return `${Math.round(v)}X`;
  return `${Number(v.toFixed(2))}X`;
}

const LABEL_FONT = (u: number) =>
  `400 ${21 * u}px -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif`;

/** Axes, ticks and labels for the current view (xr seconds × yr multiplier). */
export function drawAxes(c: CanvasRenderingContext2D, g: ChartGeom, xr: number, yr: number) {
  const lw = Math.max(1, 1.1 * g.u);
  const yStep = pickStep(Y_STEPS, yr / Y_SPAN);
  const xStep = pickStep(X_STEPS, xr / X_RANGE0);
  c.save();
  c.strokeStyle = AXIS_COLOR;
  c.lineWidth = lw;
  c.beginPath();
  c.moveTo(g.ox, g.axTop);
  c.lineTo(g.ox, g.oy);
  c.lineTo(g.axRight, g.oy);
  // Y ticks pointing left, on whole multiples of the step (2X, 4X…, not
  // 3X, 5X…): major at each step, minor halfway.
  const half = yStep / 2;
  for (let k = Math.floor(1 / half + 1e-9) + 1; ; k++) {
    const y = yOf(g, k * half, yr);
    if (y < g.axTop - 1) break;
    const len = (k % 2 === 0 ? 7.5 : 4.5) * g.u;
    c.moveTo(g.ox, y);
    c.lineTo(g.ox - len, y);
  }
  // X ticks pointing down.
  for (let k = 0.5; ; k += 0.5) {
    const x = xOf(g, k * xStep, xr);
    if (x > g.axRight + 1) break;
    const len = (k % 1 === 0 ? 8.5 : 4.5) * g.u;
    c.moveTo(x, g.oy);
    c.lineTo(x, g.oy + len);
  }
  c.stroke();

  c.fillStyle = '#fff';
  c.font = LABEL_FONT(g.u);
  c.textBaseline = 'middle';
  c.textAlign = 'right';
  for (let k = Math.floor(1 / yStep + 1e-9) + 1; ; k++) {
    const y = yOf(g, k * yStep, yr);
    if (y < g.axTop - 1) break;
    c.fillText(fmtStepLabel(k * yStep), 71 * g.u, y);
  }
  c.textAlign = 'center';
  for (let k = 1; ; k++) {
    const x = xOf(g, k * xStep, xr);
    if (x > g.axRight + 1) break;
    c.fillText(`${k * xStep}s`, x, g.oy + 22 * g.u);
  }
  c.restore();
}

/** The climb line from launch to (tEnd, m(tEnd)). */
export function drawCurve(
  c: CanvasRenderingContext2D,
  g: ChartGeom,
  growth: number,
  tEnd: number,
  xr: number,
  yr: number,
  crashed: boolean,
) {
  if (tEnd <= 0) return;
  const n = Math.max(16, Math.min(120, Math.ceil(tEnd * 8)));
  const pts: Array<[number, number]> = [];
  for (let i = 0; i <= n; i++) {
    const t = (tEnd * i) / n;
    pts.push([xOf(g, t, xr), yOf(g, Math.exp(growth * t), yr)]);
  }
  // A plain red trail, as in the reference (no fill, no neon).
  c.save();
  c.strokeStyle = crashed ? '#b81d24' : '#e3262d';
  c.lineWidth = 4 * g.u;
  c.lineCap = 'round';
  c.lineJoin = 'round';
  c.shadowColor = 'rgba(80, 0, 10, 0.35)';
  c.shadowBlur = 2 * g.u;
  c.beginPath();
  pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
  c.stroke();
  c.restore();
}

/** Exhaust flame behind the nozzle; `dir` is the rocket's heading (radians). */
export function drawFlame(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  dir: number,
  u: number,
  time: number,
) {
  const back = dir + Math.PI;
  const flick = 0.85 + 0.15 * Math.sin(time * 38) + 0.08 * Math.sin(time * 61);
  c.save();
  c.translate(x, y);
  c.rotate(back);
  c.globalCompositeOperation = 'lighter';
  // Long white-hot core, yellow body, soft orange glow (reference flame).
  const layers: Array<[number, number, string, string]> = [
    [150, 34, 'rgba(255,150,60,0.42)', 'rgba(255,80,0,0)'],
    [115, 22, 'rgba(255,225,120,0.85)', 'rgba(255,160,40,0)'],
    [80, 12, 'rgba(255,255,240,1)', 'rgba(255,240,170,0)'],
  ];
  for (const [len, rad, inner, outer] of layers) {
    const L = len * u * flick;
    const R = rad * u;
    const grd = c.createRadialGradient(L * 0.25, 0, 0, L * 0.25, 0, L);
    grd.addColorStop(0, inner);
    grd.addColorStop(1, outer);
    c.fillStyle = grd;
    c.beginPath();
    c.ellipse(L * 0.45, 0, L * 0.6, R, 0, 0, Math.PI * 2);
    c.fill();
  }
  c.restore();
}

export type Particle = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
  size: number;
  color: string;
  glow: boolean;
};

export function stepParticles(c: CanvasRenderingContext2D, ps: Particle[], dt: number) {
  c.save();
  for (let i = ps.length - 1; i >= 0; i--) {
    const p = ps[i];
    p.life += dt;
    if (p.life >= p.max) {
      ps.splice(i, 1);
      continue;
    }
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.vx *= 1 - 1.6 * dt;
    p.vy = p.vy * (1 - 1.6 * dt) + (p.glow ? 40 : -12) * dt;
    const k = 1 - p.life / p.max;
    c.globalAlpha = k;
    c.globalCompositeOperation = p.glow ? 'lighter' : 'source-over';
    c.fillStyle = p.color;
    c.beginPath();
    c.arc(p.x, p.y, Math.max(0.5, p.size * (p.glow ? k : 1 + (1 - k) * 1.5)), 0, Math.PI * 2);
    c.fill();
  }
  c.restore();
}

/** Burst of sparks and smoke where the rocket blew up. */
export function explode(ps: Particle[], x: number, y: number, u: number) {
  const colors = ['#fff3b0', '#ffd34d', '#ff8a2a', '#ff3d5e'];
  for (let i = 0; i < 70; i++) {
    const a = Math.random() * Math.PI * 2;
    const s = (120 + Math.random() * 420) * u;
    ps.push({
      x,
      y,
      vx: Math.cos(a) * s,
      vy: Math.sin(a) * s,
      life: 0,
      max: 0.5 + Math.random() * 0.7,
      size: (2 + Math.random() * 4) * u,
      color: colors[i % colors.length],
      glow: true,
    });
  }
  for (let i = 0; i < 18; i++) {
    const a = Math.random() * Math.PI * 2;
    const s = (30 + Math.random() * 90) * u;
    ps.push({
      x,
      y,
      vx: Math.cos(a) * s,
      vy: Math.sin(a) * s,
      life: 0,
      max: 0.9 + Math.random() * 0.6,
      size: (8 + Math.random() * 10) * u,
      color: 'rgba(90,60,110,0.55)',
      glow: false,
    });
  }
}
