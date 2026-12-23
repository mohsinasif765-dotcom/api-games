/**
 * Flight chart drawing for the Crash page, in the reference's units: the
 * frame is 868u wide and u = chart width / 868. The axes are drawn (not the
 * Chart_Axes image) so the chart can grow taller on tall phones; spacing and
 * colours are taken from that image. Y axis at x = 80u, X axis 45u above the
 * chart bottom, axis top 28u below the chart top. Eight major Y ticks spread
 * over the axis height (8.54 steps) and eleven X ticks every 69.3u.
 */

export const AXIS_COLOR = 'rgb(224,155,215)';
export const Y_TICKS = 8;
export const X_TICKS = 11;
const Y_SPAN = 8.54;
const X_SP_U = 69.3;

/** Multiplier per Y tick and seconds per X tick, smallest first. */
export const Y_STEPS = [0.1, 0.2, 0.25, 0.5, 1, 2, 2.5, 5, 10, 20, 25];
export const X_STEPS = [1, 2, 3, 5, 10];

export type ChartGeom = {
  w: number;
  h: number;
  u: number;
  /** Origin (t = 0, m = 1) in CSS px. */
  ox: number;
  oy: number;
  axTop: number;
  axRight: number;
  ySp: number;
  xSp: number;
};

export function chartGeom(w: number, h: number): ChartGeom {
  const u = w / 868;
  const ox = 80 * u;
  const oy = h - 45 * u;
  const axTop = 28 * u;
  return {
    w,
    h,
    u,
    ox,
    oy,
    axTop,
    axRight: 850 * u,
    ySp: (oy - axTop) / Y_SPAN,
    xSp: X_SP_U * u,
  };
}

/** Smallest step that keeps the value inside `fill` of the axis. */
export function pickStep(steps: number[], need: number): number {
  for (const s of steps) if (s >= need) return s;
  return steps[steps.length - 1];
}

/** Y step so multiplier m sits at most ~75% up the axis. */
export const yStepFor = (m: number) => pickStep(Y_STEPS, (m - 1) / (Y_SPAN * 0.75));
/** X step so t seconds sits at most ~78% along the axis. */
export const xStepFor = (t: number) => pickStep(X_STEPS, t / (11.1 * 0.78));

export const xOf = (g: ChartGeom, t: number, xStep: number) => g.ox + (t / xStep) * g.xSp;
export const yOf = (g: ChartGeom, m: number, yStep: number) => g.oy - ((m - 1) / yStep) * g.ySp;

export function fmtStepLabel(v: number): string {
  if (v >= 10) return `${Math.round(v)}X`;
  return `${Number(v.toFixed(2))}X`;
}

export function drawAxes(c: CanvasRenderingContext2D, g: ChartGeom) {
  const lw = Math.max(1, 1.1 * g.u);
  c.save();
  c.strokeStyle = AXIS_COLOR;
  c.lineWidth = lw;
  c.beginPath();
  c.moveTo(g.ox, g.axTop);
  c.lineTo(g.ox, g.oy);
  c.lineTo(g.axRight, g.oy);
  // Y ticks (major every ySp, minor halfway) pointing left.
  for (let i = 1; i <= Y_SPAN * 2; i++) {
    const y = g.oy - (i * g.ySp) / 2;
    if (y < g.axTop - 1) break;
    const len = (i % 2 === 0 ? 7.5 : 4.5) * g.u;
    c.moveTo(g.ox, y);
    c.lineTo(g.ox - len, y);
  }
  // X ticks pointing down.
  for (let i = 1; i <= X_TICKS * 2; i++) {
    const x = g.ox + (i * g.xSp) / 2;
    if (x > g.axRight + 1) break;
    const len = (i % 2 === 0 ? 8.5 : 4.5) * g.u;
    c.moveTo(x, g.oy);
    c.lineTo(x, g.oy + len);
  }
  c.stroke();
  c.restore();
}

/** The climb line from launch to (tEnd, m(tEnd)), with a soft fill under it. */
export function drawCurve(
  c: CanvasRenderingContext2D,
  g: ChartGeom,
  growth: number,
  tEnd: number,
  xStep: number,
  yStep: number,
  crashed: boolean,
) {
  if (tEnd <= 0) return;
  const n = Math.max(12, Math.min(90, Math.ceil(tEnd * 6)));
  const pts: Array<[number, number]> = [];
  for (let i = 0; i <= n; i++) {
    const t = (tEnd * i) / n;
    pts.push([xOf(g, t, xStep), yOf(g, Math.exp(growth * t), yStep)]);
  }
  const [hx, hy] = pts[pts.length - 1];

  c.save();
  // Fill under the curve.
  const fill = c.createLinearGradient(0, hy, 0, g.oy);
  fill.addColorStop(0, crashed ? 'rgba(255,70,110,0.32)' : 'rgba(255,95,210,0.34)');
  fill.addColorStop(1, 'rgba(255,95,210,0)');
  c.beginPath();
  c.moveTo(g.ox, g.oy);
  for (const [x, y] of pts) c.lineTo(x, y);
  c.lineTo(hx, g.oy);
  c.closePath();
  c.fillStyle = fill;
  c.fill();

  // Line with a neon glow.
  const line = c.createLinearGradient(g.ox, g.oy, hx, hy);
  if (crashed) {
    line.addColorStop(0, '#ff9ab0');
    line.addColorStop(1, '#ff3d5e');
  } else {
    line.addColorStop(0, '#6ff3ff');
    line.addColorStop(1, '#ff5fd2');
  }
  c.strokeStyle = line;
  c.lineWidth = 5 * g.u;
  c.lineCap = 'round';
  c.lineJoin = 'round';
  c.shadowColor = crashed ? 'rgba(255,60,90,0.8)' : 'rgba(255,95,210,0.85)';
  c.shadowBlur = 14 * g.u;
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
  const layers: Array<[number, number, string, string]> = [
    [46, 15, 'rgba(255,120,30,0.55)', 'rgba(255,60,0,0)'],
    [32, 10, 'rgba(255,200,60,0.85)', 'rgba(255,120,30,0)'],
    [18, 6, 'rgba(255,255,220,0.95)', 'rgba(255,220,120,0)'],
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
