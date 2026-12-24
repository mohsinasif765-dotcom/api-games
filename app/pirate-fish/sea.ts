/**
 * Pirate Fish sea: a canvas that swims the fish, flies the bullets and draws
 * the effects. It never decides a catch: a bullet touching a fish is reported
 * with onHit, and the page calls catchFish() when the server says it was
 * caught. All sizes are in design units of the pack's 860-wide screen
 * (u = canvas CSS width / 860).
 */
import { FISH, FISH_BY_CODE, type FishDef } from './config';

type Pt = { x: number; y: number };
type Sprite = { img: HTMLImageElement; shadow: HTMLCanvasElement; ratio: number };

type Fish = {
  id: number;
  def: FishDef;
  p0: Pt;
  p1: Pt;
  p2: Pt;
  p3: Pt;
  len: number;
  /** Path progress 0..1 (negative: still waiting to enter, for schools). */
  t: number;
  /** Sideways offset from the path (schools). */
  side: number;
  x: number;
  y: number;
  angle: number;
  phase: number;
  flash: number;
  /** Seconds since caught; -1 while alive. */
  dead: number;
};
type Bullet = { x: number; y: number; vx: number; vy: number; life: number; cost: number; target: number | null; bounces: number };
type Net = { x: number; y: number; t: number };
type Coin = { x: number; y: number; vx: number; vy: number; t: number; fly: number; sx: number; sy: number; done: boolean };
type Float = { x: number; y: number; text: string; t: number; big: boolean };

export type SeaCallbacks = {
  /** A bullet is about to leave the cannon: false stops it (no coins). */
  canFire: (cost: number) => boolean;
  /** A bullet touched a fish. */
  onHit: (fishId: number, code: string, cost: number) => void;
  /** A bullet vanished without touching a fish (its cost goes back). */
  onMiss: (cost: number) => void;
  /** The locked fish is gone (caught or swam away). */
  onLockLost: () => void;
  /** A boss swam in. */
  onBoss: (def: FishDef) => void;
  /** A coin reached the balance. */
  onCoin: () => void;
  onShot: () => void;
};

export type AutoPlan = { codes: Set<string>; under20: boolean };

const FIRE_GAP = 0.22;
const MAX_BULLETS = 30;
const BULLET_SPEED = 1250;
const BOSS_EVERY = 55;
const DESIGN_W = 860;

const rand = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <T,>(xs: T[]) => xs[Math.floor(Math.random() * xs.length)];
const bez = (a: number, b: number, c: number, d: number, t: number) => {
  const m = 1 - t;
  return m * m * m * a + 3 * m * m * t * b + 3 * m * t * t * c + t * t * t * d;
};
const bezD = (a: number, b: number, c: number, d: number, t: number) => {
  const m = 1 - t;
  return 3 * m * m * (b - a) + 6 * m * t * (c - b) + 3 * t * t * (d - c);
};

export class Sea {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private cb: SeaCallbacks;
  private sprites = new Map<string, Sprite>();
  private coinImg: HTMLImageElement | null = null;
  private bulletImg: HTMLCanvasElement | null = null;
  private netImg: HTMLCanvasElement | null = null;
  private W = 0;
  private H = 0;
  private u = 1;
  private dpr = 1;
  private raf = 0;
  private last = 0;
  private fish: Fish[] = [];
  private bullets: Bullet[] = [];
  private nets: Net[] = [];
  private coins: Coin[] = [];
  private floats: Float[] = [];
  private nextId = 1;
  private spawnClock = { small: 0, mid: 2, big: 4, special: 8 };
  private gone = new Map<number, Pt>();
  private fireClock = 0;
  private recoil = 0;

  /** Cannon pivot and muzzle reach, in canvas CSS px (set by the page). */
  pivot: Pt = { x: 0, y: 0 };
  reach = 60;
  /** Where coins fly to (the balance), in canvas CSS px. */
  coinTarget: Pt = { x: 0, y: 0 };
  cannonEl: HTMLElement | null = null;
  cost = 100;
  /** Finger / mouse held down: aim there and fire. */
  trigger: Pt | null = null;
  lockId: number | null = null;
  auto: AutoPlan | null = null;
  angle = -Math.PI / 2;
  /** Seconds until the next boss (counts while no boss is out). */
  bossIn = 25;
  running = false;

  constructor(canvas: HTMLCanvasElement, cb: SeaCallbacks) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
    this.cb = cb;
  }

  /** Load fish sprites (and make their shadows), the coin, bullet and net. */
  async load() {
    const load = (src: string) =>
      new Promise<HTMLImageElement>((ok, fail) => {
        const img = new Image();
        img.decoding = 'async';
        img.onload = () => ok(img);
        img.onerror = () => fail(new Error(`image ${src}`));
        img.src = src;
      });
    // A fish whose picture fails to load is never spawned (no hidden targets).
    await Promise.allSettled(
      FISH.map(async (f) => {
        const img = await load(f.art);
        const shadow = document.createElement('canvas');
        shadow.width = Math.max(1, Math.round(img.naturalWidth / 2));
        shadow.height = Math.max(1, Math.round(img.naturalHeight / 2));
        const s = shadow.getContext('2d')!;
        s.drawImage(img, 0, 0, shadow.width, shadow.height);
        s.globalCompositeOperation = 'source-in';
        s.fillStyle = '#062a24';
        s.fillRect(0, 0, shadow.width, shadow.height);
        this.sprites.set(f.code, { img, shadow, ratio: img.naturalHeight / img.naturalWidth });
      }),
    );
    this.coinImg = await load('/pirate-fish/coin.webp').catch(() => null);
    this.bulletImg = this.makeBullet();
    this.netImg = this.makeNet();
  }

  private makeBullet() {
    const c = document.createElement('canvas');
    c.width = 40;
    c.height = 96;
    const g = c.getContext('2d')!;
    const glow = g.createRadialGradient(20, 40, 2, 20, 48, 30);
    glow.addColorStop(0, 'rgba(160,255,255,0.9)');
    glow.addColorStop(1, 'rgba(0,180,255,0)');
    g.fillStyle = glow;
    g.fillRect(0, 0, 40, 96);
    const body = g.createLinearGradient(0, 10, 0, 86);
    body.addColorStop(0, '#ffffff');
    body.addColorStop(0.35, '#9ff6ff');
    body.addColorStop(1, 'rgba(30,140,255,0)');
    g.fillStyle = body;
    g.beginPath();
    g.ellipse(20, 40, 8, 30, 0, 0, Math.PI * 2);
    g.fill();
    return c;
  }

  private makeNet() {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d')!;
    g.translate(64, 64);
    g.strokeStyle = 'rgba(255,255,255,0.9)';
    g.lineWidth = 3;
    g.beginPath();
    g.arc(0, 0, 58, 0, Math.PI * 2);
    g.stroke();
    g.save();
    g.beginPath();
    g.arc(0, 0, 56, 0, Math.PI * 2);
    g.clip();
    g.strokeStyle = 'rgba(190,250,255,0.7)';
    g.lineWidth = 2;
    for (let k = -64; k <= 64; k += 14) {
      g.beginPath();
      g.moveTo(k - 64, -64);
      g.lineTo(k + 64, 64);
      g.moveTo(k + 64, -64);
      g.lineTo(k - 64, 64);
      g.stroke();
    }
    g.restore();
    const glow = g.createRadialGradient(0, 0, 10, 0, 0, 62);
    glow.addColorStop(0, 'rgba(120,240,255,0.35)');
    glow.addColorStop(1, 'rgba(120,240,255,0)');
    g.fillStyle = glow;
    g.fillRect(-64, -64, 128, 128);
    return c;
  }

  resize(w: number, h: number) {
    const first = this.W === 0;
    this.W = w;
    this.H = h;
    this.u = w / DESIGN_W;
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.round(w * this.dpr);
    this.canvas.height = Math.round(h * this.dpr);
    if (first) this.prefill();
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.last = performance.now();
    const tick = (now: number) => {
      if (!this.running) return;
      const dt = Math.min(0.05, (now - this.last) / 1000);
      this.last = now;
      this.update(dt);
      this.draw();
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this.raf);
  }

  // ─── fish ────────────────────────────────────────────────────

  /** A path across the sea: in from one edge, out of the opposite one. */
  private path(def: FishDef) {
    const { W, H } = this;
    const m = def.size * this.u * 0.75;
    const sideways = Math.random() < (def.cls === 'boss' || def.cls === 'special' ? 0.75 : 0.6);
    let p0: Pt, p3: Pt, p1: Pt, p2: Pt;
    if (sideways) {
      const ltr = Math.random() < 0.5;
      const y0 = rand(0.12, 0.8) * H;
      const y3 = rand(0.12, 0.8) * H;
      p0 = { x: ltr ? -m : W + m, y: y0 };
      p3 = { x: ltr ? W + m : -m, y: y3 };
      p1 = { x: ltr ? W * 0.33 : W * 0.67, y: y0 + rand(-0.25, 0.25) * H };
      p2 = { x: ltr ? W * 0.67 : W * 0.33, y: y3 + rand(-0.25, 0.25) * H };
    } else {
      const down = Math.random() < 0.5;
      const x0 = rand(0.1, 0.9) * W;
      const x3 = rand(0.1, 0.9) * W;
      p0 = { x: x0, y: down ? -m : H + m };
      p3 = { x: x3, y: down ? H + m : -m };
      p1 = { x: rand(0, 1) * W, y: down ? H * 0.33 : H * 0.67 };
      p2 = { x: rand(0, 1) * W, y: down ? H * 0.67 : H * 0.33 };
    }
    let len = 0;
    let prev = p0;
    for (let i = 1; i <= 24; i++) {
      const t = i / 24;
      const q = { x: bez(p0.x, p1.x, p2.x, p3.x, t), y: bez(p0.y, p1.y, p2.y, p3.y, t) };
      len += Math.hypot(q.x - prev.x, q.y - prev.y);
      prev = q;
    }
    return { p0, p1, p2, p3, len };
  }

  private spawn(def: FishDef, count = 1, at = 0) {
    if (!this.sprites.has(def.code)) return [];
    const p = this.path(def);
    const gap = (def.size * this.u * 0.9) / p.len;
    const out: Fish[] = [];
    for (let i = 0; i < count; i++) {
      const f: Fish = {
        id: this.nextId++,
        def,
        ...p,
        t: at - i * gap,
        side: count > 1 ? rand(-0.6, 0.6) * def.size * this.u : 0,
        x: p.p0.x,
        y: p.p0.y,
        angle: 0,
        phase: rand(0, 6.28),
        flash: 0,
        dead: -1,
      };
      this.place(f);
      this.fish.push(f);
      out.push(f);
    }
    return out;
  }

  private place(f: Fish) {
    const t = Math.max(0, Math.min(1, f.t));
    const dx = bezD(f.p0.x, f.p1.x, f.p2.x, f.p3.x, t);
    const dy = bezD(f.p0.y, f.p1.y, f.p2.y, f.p3.y, t);
    const d = Math.hypot(dx, dy) || 1;
    f.angle = Math.atan2(dy, dx);
    f.x = bez(f.p0.x, f.p1.x, f.p2.x, f.p3.x, t) - (dy / d) * f.side;
    f.y = bez(f.p0.y, f.p1.y, f.p2.y, f.p3.y, t) + (dx / d) * f.side;
  }

  /** Fill the sea at start so it isn't empty. */
  private prefill() {
    const smalls = FISH.filter((f) => f.cls === 'small');
    for (let i = 0; i < 7; i++) this.spawn(pick(smalls), 2 + Math.floor(Math.random() * 3), rand(0.1, 0.85));
    for (let i = 0; i < 2; i++) this.spawn(pick(FISH.filter((f) => f.cls === 'mid')), 1, rand(0.2, 0.7));
    this.spawn(pick(FISH.filter((f) => f.cls === 'big')), 1, rand(0.25, 0.6));
    this.spawn(pick(FISH.filter((f) => f.cls === 'special')), 1, rand(0.2, 0.5));
  }

  bossOnScreen() {
    return this.count('boss') > 0;
  }

  private count(cls: FishDef['cls']) {
    let n = 0;
    for (const f of this.fish) if (f.dead < 0 && f.def.cls === cls) n++;
    return n;
  }

  private spawner(dt: number) {
    const area = (this.W * this.H) / (this.u * this.u * 860 * 1390);
    const c = this.spawnClock;
    c.small -= dt;
    c.mid -= dt;
    c.big -= dt;
    c.special -= dt;
    if (c.small <= 0 && this.count('small') < 22 * area) {
      this.spawn(pick(FISH.filter((f) => f.cls === 'small')), 2 + Math.floor(Math.random() * 4));
      c.small = rand(0.7, 1.6);
    }
    if (c.mid <= 0 && this.count('mid') < 3) {
      this.spawn(pick(FISH.filter((f) => f.cls === 'mid')));
      c.mid = rand(3, 6);
    }
    if (c.big <= 0 && this.count('big') < 2) {
      this.spawn(pick(FISH.filter((f) => f.cls === 'big')));
      c.big = rand(7, 13);
    }
    if (c.special <= 0 && this.count('special') < 1) {
      this.spawn(pick(FISH.filter((f) => f.cls === 'special')));
      c.special = rand(10, 18);
    }
    if (this.count('boss') === 0) {
      this.bossIn -= dt;
      if (this.bossIn <= 0) {
        const def = pick(FISH.filter((f) => f.cls === 'boss'));
        this.spawn(def);
        this.bossIn = BOSS_EVERY;
        this.cb.onBoss(def);
      }
    }
  }

  /** The fish under a point (largest first), alive and on screen. */
  fishAt(x: number, y: number): number | null {
    let best: Fish | null = null;
    for (const f of this.fish) {
      if (f.dead >= 0 || !this.onScreen(f)) continue;
      const r = this.radius(f) * 1.25;
      if (Math.hypot(f.x - x, f.y - y) <= r && (!best || f.def.size > best.def.size)) best = f;
    }
    return best?.id ?? null;
  }

  /** Auto shoot: the most valuable chosen fish well inside the screen. */
  private autoTarget(plan: AutoPlan): number | null {
    let best: Fish | null = null;
    for (const f of this.fish) {
      if (f.dead >= 0 || f.t > 0.9) continue;
      if (!(plan.codes.has(f.def.code) || (plan.under20 && f.def.max < 20))) continue;
      const r = this.radius(f);
      if (f.x < r || f.x > this.W - r || f.y < r || f.y > this.pivot.y - this.reach) continue;
      if (!best || f.def.mean > best.def.mean) best = f;
    }
    return best?.id ?? null;
  }

  private radius(f: Fish) {
    return f.def.size * this.u * (f.def.turn ? 0.36 : 0.4);
  }

  private onScreen(f: Fish) {
    return f.x > 0 && f.x < this.W && f.y > 0 && f.y < this.H;
  }

  private find(id: number | null) {
    if (id == null) return null;
    for (const f of this.fish) if (f.id === id && f.dead < 0) return f;
    return null;
  }

  /** The server caught fish `id`: play it out and pay `win` in coins. */
  catchFish(id: number, code: string, mult: number, win: number) {
    const f = this.fish.find((x) => x.id === id);
    const at = f && f.dead < 0 ? { x: f.x, y: f.y } : (this.gone.get(id) ?? null);
    if (f && f.dead < 0) {
      f.dead = 0;
      f.flash = 0;
    }
    const p = at ?? { x: this.W / 2, y: this.H * 0.4 };
    const x = Math.max(40 * this.u, Math.min(this.W - 40 * this.u, p.x));
    const y = Math.max(60 * this.u, Math.min(this.H - 200 * this.u, p.y));
    const n = Math.max(3, Math.min(18, Math.round(2 + Math.log2(mult) * 2)));
    for (let i = 0; i < n; i++) {
      const a = rand(0, Math.PI * 2);
      const v = rand(90, 260) * this.u;
      this.coins.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 120 * this.u, t: -i * 0.03, fly: 0, sx: 0, sy: 0, done: false });
    }
    const big = (FISH_BY_CODE[code]?.mean ?? mult) >= 40;
    this.floats.push({ x, y, text: `+${Math.round(win).toLocaleString('en-US')}`, t: 0, big });
    if (this.lockId === id) {
      this.lockId = null;
      this.cb.onLockLost();
    }
  }

  // ─── update ──────────────────────────────────────────────────

  private update(dt: number) {
    const u = this.u;
    this.spawner(dt);

    for (const f of this.fish) {
      f.phase += dt * (f.def.turn ? 7 : 2.4);
      if (f.flash > 0) f.flash = Math.max(0, f.flash - dt);
      if (f.dead >= 0) {
        f.dead += dt;
        continue;
      }
      f.t += (f.def.speed * u * dt) / f.len;
      this.place(f);
    }
    // Remember where fish left, for a catch reported after they swam off.
    this.fish = this.fish.filter((f) => {
      const keep = f.dead >= 0 ? f.dead < 1.1 : f.t < 1.02;
      if (!keep && f.dead < 0) {
        this.gone.set(f.id, { x: f.x, y: f.y });
        if (this.lockId === f.id) {
          this.lockId = null;
          this.cb.onLockLost();
        }
      }
      return keep;
    });
    if (this.gone.size > 200) this.gone = new Map([...this.gone].slice(-100));

    // Aim and fire.
    let target = this.find(this.lockId);
    if (!target && this.lockId != null) {
      this.lockId = null;
      this.cb.onLockLost();
    }
    if (!target && this.auto) {
      this.lockId = this.autoTarget(this.auto);
      target = this.find(this.lockId);
    }
    const aim = target ? { x: target.x, y: target.y } : this.trigger;
    if (aim) {
      let a = Math.atan2(aim.y - this.pivot.y, aim.x - this.pivot.x);
      // Keep the cannon pointing up into the sea.
      if (a > 0) a = a > Math.PI / 2 ? -Math.PI + 0.12 : -0.12;
      this.angle = Math.max(-Math.PI + 0.12, Math.min(-0.12, a));
    }
    this.fireClock -= dt;
    if (aim && this.fireClock <= 0 && this.bullets.length < MAX_BULLETS) {
      if (this.cb.canFire(this.cost)) {
        const sp = BULLET_SPEED * u;
        const cx = Math.cos(this.angle);
        const cy = Math.sin(this.angle);
        this.bullets.push({
          x: this.pivot.x + cx * this.reach,
          y: this.pivot.y + cy * this.reach,
          vx: cx * sp,
          vy: cy * sp,
          life: 5,
          cost: this.cost,
          target: target?.id ?? null,
          bounces: 0,
        });
        this.recoil = 1;
        this.cb.onShot();
        this.fireClock = FIRE_GAP;
      } else {
        this.fireClock = 0.5;
      }
    }
    this.recoil = Math.max(0, this.recoil - dt * 8);
    if (this.cannonEl) {
      this.cannonEl.style.transform = `rotate(${this.angle + Math.PI / 2}rad) translateY(${this.recoil * 7 * u}px)`;
    }

    // Bullets.
    const br = 9 * u;
    const keep: Bullet[] = [];
    for (const b of this.bullets) {
      b.life -= dt;
      const tgt = b.target != null ? this.find(b.target) : null;
      if (b.target != null && !tgt) b.target = null;
      if (tgt) {
        const dx = tgt.x - b.x;
        const dy = tgt.y - b.y;
        const d = Math.hypot(dx, dy) || 1;
        const sp = BULLET_SPEED * u;
        b.vx = (dx / d) * sp;
        b.vy = (dy / d) * sp;
      }
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      if (!tgt) {
        if (b.x < 0 || b.x > this.W) {
          b.vx = -b.vx;
          b.x = Math.max(0, Math.min(this.W, b.x));
          b.bounces++;
        }
        if (b.y < 0 || b.y > this.H) {
          b.vy = -b.vy;
          b.y = Math.max(0, Math.min(this.H, b.y));
          b.bounces++;
        }
      }
      let hit: Fish | null = null;
      if (tgt) {
        if (Math.hypot(tgt.x - b.x, tgt.y - b.y) <= this.radius(tgt) + br) hit = tgt;
      } else {
        for (const f of this.fish) {
          if (f.dead >= 0 || !this.onScreen(f)) continue;
          if (Math.hypot(f.x - b.x, f.y - b.y) <= this.radius(f) + br) {
            hit = f;
            break;
          }
        }
      }
      if (hit) {
        hit.flash = 0.16;
        this.nets.push({ x: b.x, y: b.y, t: 0 });
        this.cb.onHit(hit.id, hit.def.code, b.cost);
        continue;
      }
      if (b.life <= 0 || b.bounces > 8) {
        this.cb.onMiss(b.cost);
        continue;
      }
      keep.push(b);
    }
    this.bullets = keep;

    for (const n of this.nets) n.t += dt;
    this.nets = this.nets.filter((n) => n.t < 0.4);

    for (const c of this.coins) {
      c.t += dt;
      if (c.t < 0) continue;
      if (c.t < 0.5) {
        c.vy += 520 * u * dt;
        c.x += c.vx * dt;
        c.y += c.vy * dt;
        c.vx *= 0.96;
        c.sx = c.x;
        c.sy = c.y;
      } else {
        c.fly = Math.min(1, c.fly + dt / 0.55);
        const k = c.fly * c.fly;
        c.x = c.sx + (this.coinTarget.x - c.sx) * k;
        c.y = c.sy + (this.coinTarget.y - c.sy) * k;
        if (c.fly >= 1 && !c.done) {
          c.done = true;
          this.cb.onCoin();
        }
      }
    }
    this.coins = this.coins.filter((c) => !c.done);
    for (const f of this.floats) f.t += dt;
    this.floats = this.floats.filter((f) => f.t < 1.4);
  }

  // ─── draw ────────────────────────────────────────────────────

  private draw() {
    const { ctx, u } = this;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.W, this.H);

    // Shadows, then fish (small under big).
    const order = [...this.fish].sort((a, b) => a.def.size - b.def.size);
    for (const f of order) if (f.dead < 0) this.drawFish(f, true);
    for (const f of order) this.drawFish(f, false);

    // Lock line and ring.
    const locked = this.find(this.lockId);
    if (locked) {
      const sx = this.pivot.x + Math.cos(this.angle) * this.reach;
      const sy = this.pivot.y + Math.sin(this.angle) * this.reach;
      ctx.save();
      ctx.setLineDash([10 * u, 12 * u]);
      ctx.lineDashOffset = -performance.now() / 30;
      ctx.strokeStyle = 'rgba(140,255,255,0.65)';
      ctx.lineWidth = 3 * u;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(locked.x, locked.y);
      ctx.stroke();
      ctx.setLineDash([]);
      const r = this.radius(locked) * 1.15;
      const spin = performance.now() / 600;
      ctx.translate(locked.x, locked.y);
      ctx.strokeStyle = '#8cffff';
      ctx.lineWidth = 4 * u;
      for (let k = 0; k < 4; k++) {
        ctx.beginPath();
        ctx.arc(0, 0, r, spin + (k * Math.PI) / 2, spin + (k * Math.PI) / 2 + 0.9);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.arc(0, 0, 6 * u, 0, Math.PI * 2);
      ctx.fillStyle = '#8cffff';
      ctx.fill();
      ctx.restore();
    }

    // Bullets.
    if (this.bulletImg) {
      const bw = 16 * u;
      const bh = 38 * u;
      for (const b of this.bullets) {
        ctx.save();
        ctx.translate(b.x, b.y);
        ctx.rotate(Math.atan2(b.vy, b.vx) + Math.PI / 2);
        ctx.drawImage(this.bulletImg, -bw / 2, -bh * 0.4, bw, bh);
        ctx.restore();
      }
    }
    // Nets.
    if (this.netImg) {
      for (const n of this.nets) {
        const k = n.t / 0.4;
        const s = (36 + 40 * Math.sqrt(k)) * u;
        ctx.globalAlpha = 1 - k * k;
        ctx.drawImage(this.netImg, n.x - s, n.y - s, s * 2, s * 2);
      }
      ctx.globalAlpha = 1;
    }
    // Coins.
    if (this.coinImg) {
      const s = 30 * u;
      for (const c of this.coins) {
        if (c.t < 0) continue;
        const spin = Math.abs(Math.cos(c.t * 9));
        ctx.drawImage(this.coinImg, c.x - (s * (0.35 + 0.65 * spin)) / 2, c.y - s / 2, s * (0.35 + 0.65 * spin), s);
      }
    }
    // Win texts.
    for (const f of this.floats) {
      const k = f.t / 1.4;
      const size = (f.big ? 50 : 38) * u * (f.t < 0.15 ? 0.6 + f.t * 2.7 : 1);
      ctx.globalAlpha = k > 0.7 ? (1 - k) / 0.3 : 1;
      ctx.font = `900 ${size}px -apple-system, "Segoe UI", Roboto, Arial, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 7 * u;
      ctx.strokeStyle = '#5a2a00';
      const y = f.y - 70 * u * k;
      ctx.strokeText(f.text, f.x, y);
      ctx.fillStyle = f.big ? '#ffe14d' : '#fff3b0';
      ctx.fillText(f.text, f.x, y);
    }
    ctx.globalAlpha = 1;
  }

  private drawFish(f: Fish, shadow: boolean) {
    const sp = this.sprites.get(f.def.code);
    if (!sp) return;
    const { ctx, u } = this;
    const w = f.def.size * u;
    const h = w * sp.ratio;
    ctx.save();
    if (shadow) ctx.translate(f.x + 10 * u, f.y + 16 * u);
    else ctx.translate(f.x, f.y);
    let alpha = 1;
    let scale = 1;
    if (f.dead >= 0) {
      const k = Math.min(1, f.dead / 1.1);
      ctx.rotate(f.dead * (f.def.cls === 'boss' ? 4 : 11));
      scale = 1 + 0.25 * Math.sin(Math.min(1, k * 2) * Math.PI) - 0.4 * k;
      alpha = k > 0.6 ? 1 - (k - 0.6) / 0.4 : 1;
    }
    if (f.def.turn) {
      if (f.dead < 0) ctx.rotate(f.angle);
      if (Math.cos(f.angle) < 0) ctx.scale(1, -1);
      ctx.rotate(-(f.def.tilt ?? 0));
      if (f.def.left) ctx.scale(-1, 1);
      ctx.scale(scale * (1 + 0.04 * Math.sin(f.phase)), scale);
    } else {
      ctx.translate(0, Math.sin(f.phase) * 5 * u);
      ctx.rotate(Math.sin(f.phase * 0.7) * 0.04);
      ctx.scale(scale, scale);
    }
    if (shadow) {
      ctx.globalAlpha = 0.26;
      ctx.drawImage(sp.shadow, -w / 2, -h / 2, w, h);
    } else {
      ctx.globalAlpha = alpha;
      ctx.drawImage(sp.img, -w / 2, -h / 2, w, h);
      const glow = f.dead >= 0 ? 0.5 + 0.5 * Math.sin(f.dead * 30) : f.flash > 0 ? 0.75 : 0;
      if (glow > 0) {
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = alpha * glow * 0.55;
        ctx.drawImage(sp.img, -w / 2, -h / 2, w, h);
      }
    }
    ctx.restore();
  }
}
