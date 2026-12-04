import * as Phaser from 'phaser';
import {
  BOARD_UV,
  BUY_FREE_SPINS_MULT,
  COLS,
  DOUBLE_CHANCE_BET_MULT,
  PANEL_UV,
  ROWS,
  SYMBOLS,
  symbolById,
  type ClusterWin,
  type SymbolId,
} from '../config';
import type { LordOfOlympusController } from '../LordOfOlympusController';

function crisp(text: Phaser.GameObjects.Text) {
  const dpr =
    typeof window !== 'undefined'
      ? Math.min(window.devicePixelRatio || 2, 3)
      : 2;
  text.setResolution(dpr);
  return text;
}

function formatCoins(n: number) {
  const sign = n < 0 ? '-' : '';
  const abs = Math.abs(n);
  if (abs >= 1_000_000_000) {
    const v = abs / 1_000_000_000;
    return `${sign}${trimDec(v)}B`;
  }
  if (abs >= 1_000_000) {
    const v = abs / 1_000_000;
    return `${sign}${trimDec(v)}M`;
  }
  if (abs >= 1000) {
    const v = abs / 1000;
    return `${sign}${trimDec(v)}K`;
  }
  return `${sign}${Math.round(abs)}`;
}

function trimDec(v: number) {
  if (Number.isInteger(v) || Math.abs(v - Math.round(v)) < 0.05) {
    return String(Math.round(v));
  }
  return v.toFixed(1).replace(/\.0$/, '');
}

type CellView = {
  img: Phaser.GameObjects.Image;
  cx: number;
  cy: number;
  size: number;
};

type FrameLayout = {
  fx: number;
  fy: number;
  fw: number;
  fh: number;
  left: number;
  top: number;
  board: { x: number; y: number; w: number; h: number };
  panel: (uv: { cx: number; cy: number; w: number; h: number }) => {
    cx: number;
    cy: number;
    w: number;
    h: number;
  };
};

export class MainScene extends Phaser.Scene {
  private ctrl!: LordOfOlympusController;
  private unsubs: Array<() => void> = [];

  private balanceText: Phaser.GameObjects.Text | null = null;
  private betText: Phaser.GameObjects.Text | null = null;
  private winText!: Phaser.GameObjects.Text;
  private toastText!: Phaser.GameObjects.Text;
  private doubleBetText!: Phaser.GameObjects.Text;
  private buyPriceText!: Phaser.GameObjects.Text;
  private winSymImg!: Phaser.GameObjects.Image;
  private winSymLabel!: Phaser.GameObjects.Text;
  private winSymCount!: Phaser.GameObjects.Text;
  private winSymSize = 64;
  private doubleChanceOn = false;
  private doubleToggleGfx!: Phaser.GameObjects.Graphics;
  private doubleToggleLabel!: Phaser.GameObjects.Text;

  private cells: CellView[] = [];
  private highlightGfx!: Phaser.GameObjects.Graphics;

  private pendingGrid: SymbolId[] | null = null;
  private pendingTotalWin = 0;
  private pendingClusterWins: ClusterWin[] = [];
  private landing = false;
  /** Reels finished their run but the server's grid hasn't arrived yet. */
  private awaitingResult = false;
  private reelsDone = false;
  private waiting = false;
  private resultPopup: Phaser.GameObjects.Container | null = null;
  private menuOpen = false;
  private menuRoot: Phaser.GameObjects.Container | null = null;
  private menuBlocker: Phaser.GameObjects.Rectangle | null = null;
  private musicToggleGfx: Phaser.GameObjects.Graphics | null = null;
  private soundToggleGfx: Phaser.GameObjects.Graphics | null = null;
  private sheet: Phaser.GameObjects.Container | null = null;
  private sheetBlocker: Phaser.GameObjects.Rectangle | null = null;

  constructor() {
    super('MainScene');
  }

  init(data: { controller?: LordOfOlympusController }) {
    this.ctrl =
      data?.controller ||
      (this.game.registry.get('controller') as LordOfOlympusController);
  }

  create() {
    const { width, height } = this.scale;
    this.cameras.main.setBackgroundColor('#2a1848');
    this.cameras.main.setRoundPixels(true);

    const onReady = this.game.registry.get('onGameReady') as
      | (() => void)
      | undefined;
    onReady?.();

    this.buildAtmosphere(width, height);
    const layout = this.placeFrame(width, height);
    this.placeZeus(width, layout);
    this.buildBanner(width, layout);
    this.buildGrid(layout);
    this.highlightGfx = this.add.graphics().setDepth(8);
    this.buildFeaturePanels(layout);
    this.buildChrome(width);
    this.buildFooter(width, height);
    this.bindController();
    this.refreshFeaturePrices();

    this.input.once('pointerdown', () => this.ctrl.unlockAudio());
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.shutdown());
  }

  /** Full-bleed temple sky behind the reel frame. */
  private buildAtmosphere(width: number, height: number) {
    const sky = this.add.image(width / 2, height * 0.45, 'game_bg').setDepth(0);
    sky.texture.setFilter(Phaser.Textures.FilterMode.LINEAR);
    const skyCover =
      Math.max(width / sky.width, height / sky.height) * 1.05;
    sky.setScale(skyCover).setAlpha(0.95);

    this.add
      .rectangle(width / 2, height * 0.82, width, height * 0.45, 0x1a0a2e, 0.22)
      .setDepth(0.5);
  }

  /** Zeus stands in the sky, feet tucked behind the reel frame. */
  private placeZeus(width: number, layout: FrameLayout) {
    const zeus = this.add.image(width / 2, 0, 'zeus_character').setDepth(1);
    zeus.texture.setFilter(Phaser.Textures.FilterMode.LINEAR);
    zeus.setOrigin(0.5, 1);
    const foot = layout.top + layout.fh * 0.05;
    const headRoom = 118;
    const maxH = Math.max(200, foot - headRoom);
    const maxW = width * 0.7;
    let zh = maxH;
    let zw = zh * (704 / 960);
    if (zw > maxW) {
      zw = maxW;
      zh = zw * (960 / 704);
    }
    zeus.setDisplaySize(zw, zh);
    const drop = 56;
    zeus.setPosition(width / 2, foot + drop);
    this.tweens.add({
      targets: zeus,
      y: foot + drop + 46,
      duration: 1400,
      yoyo: true,
      repeat: -1,
      ease: 'Sine.easeInOut',
    });
  }

  private placeFrame(width: number, height: number): FrameLayout {
    const frame = this.add.image(0, 0, 'main_frame').setDepth(2);
    frame.texture.setFilter(Phaser.Textures.FilterMode.LINEAR);

    const footerReserve = height * 0.105;
    const targetW = width * 0.985;
    const maxH = height * 0.78;
    const scale = Math.min(targetW / frame.width, maxH / frame.height);
    const fw = frame.width * scale;
    const fh = frame.height * scale;
    const fx = width / 2;
    const fy = height - footerReserve - fh / 2;
    frame.setPosition(fx, fy).setDisplaySize(fw, fh);

    const left = fx - fw / 2;
    const top = fy - fh / 2;
    const board = {
      x: left + BOARD_UV.x0 * fw,
      y: top + BOARD_UV.y0 * fh,
      w: (BOARD_UV.x1 - BOARD_UV.x0) * fw,
      h: (BOARD_UV.y1 - BOARD_UV.y0) * fh,
    };

    const panel = (uv: { cx: number; cy: number; w: number; h: number }) => ({
      cx: left + uv.cx * fw,
      cy: top + uv.cy * fh,
      w: uv.w * fw,
      h: uv.h * fh,
    });

    return { fx, fy, fw, fh, left, top, board, panel };
  }

  private buildBanner(width: number, layout: FrameLayout) {
    const y = layout.top + layout.fh * 0.06;
    crisp(
      this.add
        .text(width / 2, y, '9+ SAME SYMBOLS PAY ANYWHERE', {
          fontFamily: 'Arial Black, Arial, Helvetica, sans-serif',
          fontSize: '22px',
          color: '#FFF59D',
          fontStyle: 'bold',
          stroke: '#3a1800',
          strokeThickness: 5,
        })
        .setOrigin(0.5)
        .setDepth(6),
    );
  }

  private buildGrid(layout: FrameLayout) {
    const { board } = layout;

    // Reserve a big share of board width as gutters so 6 columns clearly spread
    const gapFrac = 0.48; // 48% of board width = space BETWEEN columns
    const gapX = (board.w * gapFrac) / (COLS - 1);
    const cellW = (board.w * (1 - gapFrac)) / COLS;
    const cellH = board.h / ROWS;
    // Fill each column cell — cropped assets keep the gem looking large
    const symSize = Math.round(Math.min(cellW * 1.18, cellH * 0.94));

    // Cascade left pull: leftmost moves most, each next column a bit less
    const leftPull = [
      board.w * 0.055,
      board.w * 0.040,
      board.w * 0.028,
      board.w * 0.018,
      board.w * 0.010,
      board.w * 0.004,
    ];

    this.cells = [];
    for (let row = 0; row < ROWS; row++) {
      for (let col = 0; col < COLS; col++) {
        const i = row * COLS + col;
        const cx = Math.round(
          board.x + col * (cellW + gapX) + cellW / 2 - (leftPull[col] ?? 0),
        );
        const cy = Math.round(board.y + (row + 0.5) * cellH);
        const start = SYMBOLS[i % SYMBOLS.length]!;
        const img = this.add
          .image(cx, cy, start.textureKey)
          .setOrigin(0.5, 0.5)
          .setDepth(5);
        img.texture.setFilter(Phaser.Textures.FilterMode.LINEAR);
        const cell: CellView = { img, cx, cy, size: symSize };
        this.fitCell(cell, start.textureKey);
        this.cells.push(cell);
      }
    }
  }

  private buildFeaturePanels(layout: FrameLayout) {
    const left = layout.panel(PANEL_UV.left);
    const center = layout.panel(PANEL_UV.center);
    const right = layout.panel(PANEL_UV.right);
    const bar = layout.panel(PANEL_UV.bar);

    // —— Left panel: winning symbol showcase ——
    crisp(
      this.add
        .text(left.cx, left.cy - left.h * 0.38, 'WIN SYMBOL', {
          fontFamily: 'Arial, Helvetica, sans-serif',
          fontSize: '11px',
          color: '#C9A227',
          fontStyle: 'bold',
        })
        .setOrigin(0.5)
        .setDepth(41),
    );
    const symBox = Math.round(Math.min(left.w, left.h) * 0.55);
    this.winSymSize = symBox;
    this.winSymImg = this.add
      .image(left.cx, left.cy + left.h * 0.02, SYMBOLS[0]!.textureKey)
      .setDisplaySize(symBox, symBox)
      .setAlpha(0.25)
      .setDepth(41);
    this.winSymImg.texture.setFilter(Phaser.Textures.FilterMode.LINEAR);
    this.winSymLabel = crisp(
      this.add
        .text(left.cx, left.cy + left.h * 0.38, '—', {
          fontFamily: 'Arial, Helvetica, sans-serif',
          fontSize: '12px',
          color: '#FFE9A0',
          fontStyle: 'bold',
        })
        .setOrigin(0.5)
        .setDepth(41),
    );
    this.winSymCount = crisp(
      this.add
        .text(left.cx, left.cy - left.h * 0.18, '', {
          fontFamily: 'Arial, Helvetica, sans-serif',
          fontSize: '13px',
          color: '#FFEB3B',
          fontStyle: 'bold',
        })
        .setOrigin(0.5)
        .setDepth(42),
    );

    // —— Double Chance (parchment center) ——
    crisp(
      this.add
        .text(center.cx, center.cy - center.h * 0.28, 'DOUBLE CHANCE\nTO WIN FEATURE', {
          fontFamily: 'Arial, Helvetica, sans-serif',
          fontSize: '13px',
          color: '#3a2208',
          fontStyle: 'bold',
          align: 'center',
          lineSpacing: 2,
        })
        .setOrigin(0.5)
        .setDepth(41),
    );
    this.doubleBetText = crisp(
      this.add
        .text(center.cx - center.w * 0.18, center.cy + center.h * 0.22, 'BET 0', {
          fontFamily: 'Arial, Helvetica, sans-serif',
          fontSize: '14px',
          color: '#2a1800',
          fontStyle: 'bold',
        })
        .setOrigin(0.5)
        .setDepth(41),
    );

    this.doubleToggleGfx = this.add.graphics().setDepth(41);
    this.doubleToggleLabel = crisp(
      this.add
        .text(0, 0, 'OFF', {
          fontFamily: 'Arial, Helvetica, sans-serif',
          fontSize: '12px',
          color: '#FFFFFF',
          fontStyle: 'bold',
        })
        .setOrigin(0.5)
        .setDepth(42),
    );
    const toggleHit = this.add
      .rectangle(
        center.cx + center.w * 0.28,
        center.cy + center.h * 0.22,
        72,
        28,
        0xffffff,
        0.001,
      )
      .setInteractive({ useHandCursor: true })
      .setDepth(43);
    toggleHit.on('pointerdown', () => {
      this.doubleChanceOn = !this.doubleChanceOn;
      this.drawDoubleToggle(
        center.cx + center.w * 0.28,
        center.cy + center.h * 0.22,
      );
      this.refreshFeaturePrices();
      this.showToast(
        this.doubleChanceOn
          ? 'Double Chance ON (coming soon)'
          : 'Double Chance OFF',
      );
    });
    this.drawDoubleToggle(
      center.cx + center.w * 0.28,
      center.cy + center.h * 0.22,
    );

    // —— Buy Free Spins (blue right) ——
    crisp(
      this.add
        .text(right.cx, right.cy - right.h * 0.22, 'BUY FREE\nSPINS', {
          fontFamily: 'Arial, Helvetica, sans-serif',
          fontSize: '14px',
          color: '#FFE9A0',
          fontStyle: 'bold',
          align: 'center',
          lineSpacing: 2,
        })
        .setOrigin(0.5)
        .setDepth(41),
    );
    this.buyPriceText = crisp(
      this.add
        .text(right.cx, right.cy + right.h * 0.28, '0', {
          fontFamily: 'Arial, Helvetica, sans-serif',
          fontSize: '22px',
          color: '#FFEB3B',
          fontStyle: 'bold',
        })
        .setOrigin(0.5)
        .setDepth(41),
    );
    const buyHit = this.add
      .rectangle(right.cx, right.cy, right.w * 0.9, right.h * 0.85, 0xffffff, 0.001)
      .setInteractive({ useHandCursor: true })
      .setDepth(43);
    buyHit.on('pointerdown', () => {
      this.showToast('Buy Free Spins coming soon');
    });

    // —— Win bar ——
    this.winText = crisp(
      this.add
        .text(bar.cx, bar.cy, '0', {
          fontFamily: 'Arial, Helvetica, sans-serif',
          fontSize: '26px',
          color: '#FFFFFF',
          fontStyle: 'bold',
          stroke: '#4a148c',
          strokeThickness: 3,
        })
        .setOrigin(0.5)
        .setDepth(41),
    );
  }

  private drawDoubleToggle(cx: number, cy: number) {
    const g = this.doubleToggleGfx;
    g.clear();
    const w = 64;
    const h = 26;
    const on = this.doubleChanceOn;
    g.fillStyle(on ? 0x2e7d32 : 0x43a047, 1);
    g.fillRoundedRect(cx - w / 2, cy - h / 2, w, h, 8);
    g.lineStyle(1.5, 0xe8f5e9, 0.9);
    g.strokeRoundedRect(cx - w / 2, cy - h / 2, w, h, 8);
    // knob
    const kx = on ? cx + w / 2 - 12 : cx - w / 2 + 12;
    g.fillStyle(0xffffff, 1);
    g.fillCircle(kx, cy, 9);
    this.doubleToggleLabel
      .setText(on ? 'ON' : 'OFF')
      .setPosition(cx + (on ? -8 : 8), cy);
  }

  private refreshFeaturePrices() {
    const bet = this.ctrl.bet;
    const shown = this.doubleChanceOn
      ? Math.round(bet * DOUBLE_CHANCE_BET_MULT)
      : bet;
    this.doubleBetText?.setText(`BET ${formatCoins(shown)}`);
    this.buyPriceText?.setText(formatCoins(bet * BUY_FREE_SPINS_MULT));
  }

  private buildChrome(width: number) {
    const backW = 92;
    const backH = Math.round(backW * (384 / 346));
    const back = this.add
      .image(18 + backW / 2, 18 + backH / 2, 'back_btn')
      .setDisplaySize(backW, backH)
      .setInteractive({ useHandCursor: true })
      .setDepth(50);
    back.texture.setFilter(Phaser.Textures.FilterMode.LINEAR);
    back.on('pointerdown', () => {
      if (typeof window !== 'undefined') window.history.back();
    });

    const menuW = 92;
    const menuH = Math.round(menuW * (371 / 342));
    const menu = this.add
      .image(width - 18 - menuW / 2, 18 + menuH / 2, 'menu_btn')
      .setDisplaySize(menuW, menuH)
      .setInteractive({ useHandCursor: true })
      .setDepth(100);
    menu.texture.setFilter(Phaser.Textures.FilterMode.LINEAR);
    menu.on('pointerdown', () => {
      this.ctrl.unlockAudio();
      this.setMenu(!this.menuOpen);
    });
    this.buildMenu(width);

    this.toastText = crisp(
      this.add
        .text(width / 2, 100, '', {
          fontFamily: 'Arial, Helvetica, sans-serif',
          fontSize: '22px',
          color: '#FFE082',
          fontStyle: 'bold',
          backgroundColor: '#000000dd',
          padding: { x: 16, y: 10 },
        })
        .setOrigin(0.5)
        .setDepth(80)
        .setAlpha(0),
    );
  }

  private buildMenu(width: number) {
    const panelW = 330;
    const panelH = 300;
    const right = width - 12;
    const top = 118;
    const left = right - panelW;

    const blocker = this.add
      .rectangle(width / 2, 720, width, 1440, 0x000000, 0.001)
      .setDepth(91)
      .setVisible(false);
    blocker.on('pointerdown', () => this.setMenu(false));
    this.menuBlocker = blocker;

    const root = this.add.container(0, 0).setDepth(92).setVisible(false);
    this.menuRoot = root;

    const g = this.add.graphics();
    g.fillStyle(0x4a1230, 0.97);
    g.fillRoundedRect(left, top, panelW, panelH, 22);
    g.lineStyle(4, 0xe6b34a, 1);
    g.strokeRoundedRect(left, top, panelW, panelH, 22);
    g.fillStyle(0x4a1230, 1);
    g.fillRoundedRect(right - 86, top - 18, 70, 28, 10);
    root.add(g);

    const div = this.add.graphics();
    div.lineStyle(2, 0xe6b34a, 0.45);
    for (const y of [top + 78, top + 150, top + 222]) {
      div.lineBetween(left + 22, y, right - 22, y);
    }
    root.add(div);

    const rows: { label: string; y: number; action: 'music' | 'sound' | 'records' | 'rules' }[] = [
      { label: 'MUSIC', y: top + 42, action: 'music' },
      { label: 'SOUND', y: top + 114, action: 'sound' },
      { label: 'RECORDS', y: top + 186, action: 'records' },
      { label: 'RULES', y: top + 258, action: 'rules' },
    ];

    for (const row of rows) {
      root.add(
        crisp(
          this.add
            .text(left + 28, row.y, row.label, {
              fontFamily: 'Arial Black, Arial, Helvetica, sans-serif',
              fontSize: '28px',
              color: '#F5C542',
            })
            .setOrigin(0, 0.5),
        ),
      );
      const hit = this.add
        .rectangle(left + panelW / 2, row.y, panelW - 20, 66, 0xffffff, 0.001)
        .setInteractive({ useHandCursor: true });
      hit.on('pointerdown', () => this.onMenuAction(row.action));
      root.add(hit);
    }

    this.musicToggleGfx = this.add.graphics();
    this.soundToggleGfx = this.add.graphics();
    root.add(this.musicToggleGfx);
    root.add(this.soundToggleGfx);
    this.paintToggle(this.musicToggleGfx, right - 62, rows[0]!.y, this.ctrl.musicOn);
    this.paintToggle(this.soundToggleGfx, right - 62, rows[1]!.y, this.ctrl.soundOn);
  }

  private paintToggle(
    g: Phaser.GameObjects.Graphics,
    x: number,
    y: number,
    on: boolean,
  ) {
    g.clear();
    const w = 78;
    const h = 34;
    g.fillStyle(0xe56a1a, 1);
    g.fillRoundedRect(x - w / 2, y - h / 2, w, h, 17);
    const kx = on ? x + w / 2 - 17 : x - w / 2 + 17;
    g.fillStyle(on ? 0x3dce3a : 0x8a8a8a, 1);
    g.fillCircle(kx, y, 13);
    g.lineStyle(2, 0xffffff, 0.85);
    g.strokeCircle(kx, y, 13);
  }

  private setMenu(open: boolean) {
    this.menuOpen = open;
    this.menuRoot?.setVisible(open);
    this.menuBlocker?.setVisible(open);
    if (!this.menuBlocker) return;
    if (open) this.menuBlocker.setInteractive();
    else this.menuBlocker.disableInteractive();
  }

  private onMenuAction(action: 'music' | 'sound' | 'records' | 'rules') {
    if (action === 'music') {
      this.ctrl.setMusic(!this.ctrl.musicOn);
      this.paintToggle(this.musicToggleGfx!, this.scale.width - 12 - 62, 118 + 42, this.ctrl.musicOn);
      return;
    }
    if (action === 'sound') {
      this.ctrl.setSound(!this.ctrl.soundOn);
      this.paintToggle(this.soundToggleGfx!, this.scale.width - 12 - 62, 118 + 114, this.ctrl.soundOn);
      return;
    }
    if (action === 'records') {
      const lines = this.ctrl.records.length
        ? this.ctrl.records.map(
            (r) => `BET ${formatCoins(r.bet)}    WIN ${formatCoins(r.win)}`,
          )
        : ['No spins yet'];
      this.openSheet('RECORDS', lines);
      return;
    }
    this.setMenu(false);
    this.ctrl.openRules();
  }

  private openSheet(title: string, lines: string[]) {
    this.closeSheet();
    this.setMenu(false);
    const { width, height } = this.scale;
    const blocker = this.add
      .rectangle(width / 2, height / 2, width, height, 0x000000, 0.5)
      .setInteractive()
      .setDepth(96);
    blocker.on('pointerdown', () => this.closeSheet());
    this.sheetBlocker = blocker;

    const w = 560;
    const h = Math.min(780, 180 + lines.length * 42);
    const c = this.add.container(width / 2, height / 2).setDepth(97);
    const g = this.add.graphics();
    g.fillStyle(0x4a1230, 0.98);
    g.fillRoundedRect(-w / 2, -h / 2, w, h, 24);
    g.lineStyle(4, 0xe6b34a, 1);
    g.strokeRoundedRect(-w / 2, -h / 2, w, h, 24);
    const heading = crisp(
      this.add
        .text(0, -h / 2 + 46, title, {
          fontFamily: 'Arial Black, Arial, Helvetica, sans-serif',
          fontSize: '32px',
          color: '#F5C542',
        })
        .setOrigin(0.5),
    );
    const body = crisp(
      this.add
        .text(0, -h / 2 + 96, lines.join('\n'), {
          fontFamily: 'Arial, Helvetica, sans-serif',
          fontSize: '22px',
          color: '#FFE082',
          align: 'center',
          wordWrap: { width: w - 72 },
          lineSpacing: 10,
        })
        .setOrigin(0.5, 0),
    );
    const close = crisp(
      this.add
        .text(0, h / 2 - 40, 'CLOSE', {
          fontFamily: 'Arial Black, Arial, Helvetica, sans-serif',
          fontSize: '24px',
          color: '#F5C542',
        })
        .setOrigin(0.5)
        .setInteractive({ useHandCursor: true }),
    );
    close.on('pointerdown', () => this.closeSheet());
    c.add([g, heading, body, close]);
    this.sheet = c;
  }

  /** Footer from the trimmed reference pieces: bar, win, balance, bet, plus, x1, spin. */
  private buildFooter(width: number, height: number) {
    const place = (
      key: string,
      x: number,
      y: number,
      w: number,
      h: number,
      depth: number,
    ) => {
      const img = this.add.image(x, y, key).setDisplaySize(w, h).setDepth(depth);
      img.texture.setFilter(Phaser.Textures.FilterMode.LINEAR);
      return img;
    };

    const barW = width * 0.98;
    const barSrc = this.textures.get('footer_bar').getSourceImage() as {
      width: number;
      height: number;
    };
    const barH = barW * (barSrc.height / barSrc.width);
    const barX = width / 2;
    const barY = height - barH / 2 - 4;
    place('footer_bar', barX, barY, barW, barH, 40);

    const winSrc = this.textures.get('win_amount').getSourceImage() as {
      width: number;
      height: number;
    };
    const winW = barW * 0.82;
    const winH = winW * (winSrc.height / winSrc.width);
    const barTop = barY - barH / 2;
    const winY = barTop + winH * 0.28;
    const win = place('win_amount', barX, winY, winW, winH, 46);

    const balSrc = this.textures.get('balance_frame').getSourceImage() as {
      width: number;
      height: number;
    };
    const spinSrc = this.textures.get('spin_btn').getSourceImage() as {
      width: number;
      height: number;
    };
    const minusSrc = this.textures.get('minus_btn').getSourceImage() as {
      width: number;
      height: number;
    };
    const plusSrc = this.textures.get('plus_btn').getSourceImage() as {
      width: number;
      height: number;
    };
    const betSrc = this.textures.get('bet_bar').getSourceImage() as {
      width: number;
      height: number;
    };
    const gap = 8;
    const side = 6;
    let balH = barH * 0.82;
    let btnH = barH * 0.48;
    let betH = barH * 0.34;
    let spinH = barH * 0.56;
    const measure = () => {
      const bw = balH * (balSrc.width / balSrc.height);
      const mw = btnH * (minusSrc.width / minusSrc.height);
      const pw = btnH * (plusSrc.width / plusSrc.height);
      const tw = betH * (betSrc.width / betSrc.height);
      const sw = spinH * (spinSrc.width / spinSrc.height);
      return {
        bw,
        mw,
        pw,
        tw,
        sw,
        total:
          side + bw + gap + mw + gap + tw + gap + pw + gap + pw + gap + sw + side,
      };
    };
    const fit = (width * 0.995) / measure().total;
    balH *= fit;
    btnH *= fit;
    betH *= fit;
    spinH *= fit;
    const sized = measure();
    const rowY = barY + barH * 0.08;
    const bal = place('balance_frame', side + sized.bw / 2, rowY, sized.bw, balH, 48);
    let x = side + sized.bw + gap;
    const minus = place('minus_btn', x + sized.mw / 2, rowY, sized.mw, btnH, 48);
    x += sized.mw + gap;
    const bet = place('bet_bar', x + sized.tw / 2, rowY, sized.tw, betH, 48);
    x += sized.tw + gap;
    const plus = place('plus_btn', x + sized.pw / 2, rowY, sized.pw, btnH, 48);
    x += sized.pw + gap;
    const mult = place('mult_btn', x + sized.pw / 2, rowY, sized.pw, btnH, 48);
    x += sized.pw + gap;
    const spinScale = 0.84;
    const spin = place(
      'spin_btn',
      x + sized.sw / 2 - 16,
      rowY,
      sized.sw * spinScale,
      spinH * spinScale,
      48,
    );
    const hit = (img: Phaser.GameObjects.Image, fn: () => void) => {
      const zone = this.add
        .rectangle(img.x, img.y, img.displayWidth, img.displayHeight, 0xffffff, 0.001)
        .setInteractive({ useHandCursor: true })
        .setDepth(55);
      zone.on('pointerdown', () => {
        this.ctrl.unlockAudio();
        fn();
      });
    };
    hit(minus, () => this.ctrl.bumpBet(-1));
    hit(plus, () => this.ctrl.bumpBet(1));
    hit(mult, () => this.ctrl.toggleFast());
    hit(spin, () => void this.ctrl.spin());

    this.balanceText = crisp(
      this.add
        .text(bal.x, bal.y + balH * 0.28, '0', {
          fontFamily: 'Arial, Helvetica, sans-serif',
          fontSize: '22px',
          color: '#FFFFFF',
          fontStyle: 'bold',
        })
        .setOrigin(0.5)
        .setDepth(50),
    );
    this.betText = crisp(
      this.add
        .text(bet.x, bet.y, formatCoins(this.ctrl.bet), {
          fontFamily: 'Arial Black, Arial, Helvetica, sans-serif',
          fontSize: '26px',
          color: '#FFFFFF',
          fontStyle: 'bold',
        })
        .setOrigin(0.5)
        .setDepth(50),
    );
    this.winText
      .setText('0')
      .setPosition(win.x, win.y - winH * 0.14)
      .setDepth(50)
      .setVisible(true);
    this.winText.setFontSize(36);
  }

  private closeSheet() {
    this.sheetBlocker?.disableInteractive();
    this.sheetBlocker?.destroy();
    this.sheetBlocker = null;
    this.sheet?.destroy(true);
    this.sheet = null;
  }


  private fitCell(cell: CellView, textureKey?: string) {
    if (textureKey) cell.img.setTexture(textureKey);
    cell.img.setOrigin(0.5, 0.5);
    // Display size first, never leave a bare setScale(1) after it
    cell.img.setDisplaySize(cell.size, cell.size);
    cell.img.setPosition(cell.cx, cell.cy).setAlpha(1);
  }

  private pulseFromDisplaySize(
    img: Phaser.GameObjects.Image,
    factor: number,
    duration: number,
    repeat = 0,
  ) {
    const baseX = img.scaleX;
    const baseY = img.scaleY;
    this.tweens.killTweensOf(img);
    this.tweens.add({
      targets: img,
      scaleX: baseX * factor,
      scaleY: baseY * factor,
      duration,
      yoyo: true,
      repeat,
      onComplete: () => img.setScale(baseX, baseY),
    });
  }

  private bindController() {
    const c = this.ctrl;
    this.unsubs.push(
      c.on('balance', (v) => this.balanceText?.setText(formatCoins(v))),
      c.on('bet', (v) => {
        this.betText?.setText(formatCoins(v));
        this.refreshFeaturePrices();
      }),
      c.on('toast', (msg) => this.showToast(msg)),
      c.on('spinStart', () => this.playSpin()),
      c.on('spinResult', (r) => this.onSpinResult(r)),
      c.on('spinComplete', () => {}),
      c.on('ready', (r) => {
        this.balanceText?.setText(formatCoins(r.balance));
        this.betText?.setText(formatCoins(r.bet));
        this.refreshFeaturePrices();
      }),
    );
    this.balanceText?.setText(formatCoins(c.balance));
    this.betText?.setText(formatCoins(c.bet));
  }

  private showToast(msg: string) {
    this.toastText.setText(msg).setAlpha(1);
    this.tweens.killTweensOf(this.toastText);
    this.tweens.add({
      targets: this.toastText,
      alpha: 0,
      delay: 1800,
      duration: 280,
    });
  }

  /** Reels start at once; the server's grid (spinResult) decides where they land. */
  private playSpin() {
    this.landing = false;
    this.awaitingResult = true;
    this.reelsDone = false;
    this.waiting = false;
    this.ctrl.playSfx('/fruit-party/sounds/spin_start.mp3');
    this.hideResultPopup();
    this.pendingGrid = null;
    this.pendingTotalWin = 0;
    this.pendingClusterWins = [];
    this.highlightGfx.clear();
    this.winText.setText('0');
    this.clearWinSymbol();

    this.cells.forEach((cell) => {
      this.tweens.killTweensOf(cell.img);
      this.fitCell(cell);
    });

    const fast = this.ctrl.isFast;
    const spinMs = fast ? 800 : 2000;
    const stagger = fast ? 45 : 110;

    let landed = false;
    for (let col = 0; col < COLS; col++) {
      for (let row = 0; row < ROWS; row++) {
        const i = row * COLS + col;
        const cell = this.cells[i]!;
        const delay = col * stagger;
        this.tweens.add({
          targets: cell.img,
          alpha: { from: 1, to: 0.4 },
          duration: 65,
          yoyo: true,
          repeat: Math.floor(spinMs / 130),
          delay,
          onUpdate: () => {
            if (Math.random() > 0.55) {
              const rnd = SYMBOLS[Math.floor(Math.random() * SYMBOLS.length)]!;
              this.fitCell(cell, rnd.textureKey);
            }
          },
          onComplete: () => {
            this.fitCell(cell);
            if (col === COLS - 1 && row === ROWS - 1 && !landed) {
              landed = true;
              this.reelsDone = true;
              this.tryLand();
            }
          },
        });
      }
    }
  }

  private onSpinResult(
    r: { grid: SymbolId[]; totalWin: number; clusterWins: ClusterWin[] } | null,
  ) {
    this.awaitingResult = false;
    this.pendingGrid = r?.grid ?? null;
    this.pendingTotalWin = r?.totalWin ?? 0;
    this.pendingClusterWins = r?.clusterWins ?? [];
    this.tryLand();
  }

  /** Land once both the reel run and the server result are in. */
  private tryLand() {
    if (!this.reelsDone || this.landing) return;
    if (this.awaitingResult) {
      this.keepSpinning();
      return;
    }
    this.landReels();
  }

  /** Slow network: keep the reels flickering until the result arrives. */
  private keepSpinning() {
    if (this.waiting) return;
    this.waiting = true;
    this.cells.forEach((cell) => {
      this.tweens.add({
        targets: cell.img,
        alpha: { from: 1, to: 0.4 },
        duration: 65,
        yoyo: true,
        repeat: -1,
        onUpdate: () => {
          if (Math.random() > 0.55) {
            const rnd = SYMBOLS[Math.floor(Math.random() * SYMBOLS.length)]!;
            this.fitCell(cell, rnd.textureKey);
          }
        },
      });
    });
  }

  private landReels() {
    if (this.landing) return;
    this.landing = true;
    this.waiting = false;

    if (!this.pendingGrid) {
      // Failed spin: stop any wait flicker and settle the cells as they are.
      this.cells.forEach((cell) => {
        this.tweens.killTweensOf(cell.img);
        cell.img.setAlpha(1);
        this.fitCell(cell);
      });
      void this.ctrl.finishSpin();
      return;
    }
    const grid = this.pendingGrid;

    grid.forEach((id, i) => {
      const cell = this.cells[i]!;
      const def = symbolById(id)!;
      this.tweens.killTweensOf(cell.img);
      this.fitCell(cell, def.textureKey);
      this.pulseFromDisplaySize(cell.img, 1.05, 100);
    });

    this.showResult({
      totalWin: this.pendingTotalWin,
      clusterWins: this.pendingClusterWins,
    });

    void this.ctrl.finishSpin();
  }

  private clearWinSymbol() {
    if (!this.winSymImg) return;
    this.tweens.killTweensOf(this.winSymImg);
    this.winSymImg.setScale(1);
    this.winSymImg.setDisplaySize(this.winSymSize, this.winSymSize);
    this.winSymImg.setAlpha(0.25);
    this.winSymLabel?.setText('—');
    this.winSymCount?.setText('');
  }

  private showWinSymbol(top: ClusterWin) {
    const def = symbolById(top.symbol);
    if (!def || !this.winSymImg) return;
    this.tweens.killTweensOf(this.winSymImg);
    this.winSymImg.setTexture(def.textureKey);
    this.winSymImg.setScale(1);
    this.winSymImg.setDisplaySize(this.winSymSize, this.winSymSize);
    this.winSymImg.setAlpha(1);
    this.winSymLabel.setText(top.symbol.toUpperCase());
    this.winSymCount.setText(`${top.count}×`);
    this.pulseFromDisplaySize(this.winSymImg, 1.12, 160, 2);
  }

  private showResult(payload: {
    totalWin: number;
    clusterWins: ClusterWin[];
  }) {
    const win = Math.max(0, Math.round(payload.totalWin));
    if (win > 0) this.ctrl.playSfx('/teen-patti/sounds/win_fanfare.mp3');
    this.winText.setText(formatCoins(win));
    this.highlightGfx.clear();

    if (win <= 0 || payload.clusterWins.length === 0) {
      this.clearWinSymbol();
      return;
    }

    const winCells = new Set<number>();
    payload.clusterWins.forEach((cw) =>
      cw.cells.forEach((i) => winCells.add(i)),
    );

    this.highlightGfx.lineStyle(3, 0xffeb3b, 0.9);
    winCells.forEach((idx) => {
      const cell = this.cells[idx]!;
      const s = cell.size * 0.52;
      this.highlightGfx.strokeRoundedRect(
        cell.cx - s,
        cell.cy - s,
        s * 2,
        s * 2,
        10,
      );
      this.fitCell(cell);
      this.pulseFromDisplaySize(cell.img, 1.12, 160, 2);
    });

    const top = payload.clusterWins.reduce((a, b) =>
      a.payout >= b.payout ? a : b,
    );
    this.showWinSymbol(top);
    this.showWinPopup(win, top);
  }

  private showWinPopup(win: number, top: ClusterWin) {
    this.hideResultPopup();
    const { width, height } = this.scale;
    const c = this.add
      .container(width / 2, height * 0.4)
      .setDepth(120)
      .setAlpha(0);
    this.resultPopup = c;

    const panelW = Math.min(420, width * 0.78);
    const panelH = 220;
    const g = this.add.graphics();
    g.fillStyle(0x000000, 0.35);
    g.fillRoundedRect(
      -panelW / 2 - 8,
      -panelH / 2 - 8,
      panelW + 16,
      panelH + 16,
      28,
    );
    g.fillStyle(0xd4af37, 1);
    g.fillRoundedRect(
      -panelW / 2 - 3,
      -panelH / 2 - 3,
      panelW + 6,
      panelH + 6,
      24,
    );
    g.fillGradientStyle(0x2a1850, 0x2a1850, 0x12061f, 0x12061f, 1);
    g.fillRoundedRect(-panelW / 2, -panelH / 2, panelW, panelH, 22);
    g.lineStyle(2, 0xffe9a0, 0.7);
    g.strokeRoundedRect(
      -panelW / 2 + 6,
      -panelH / 2 + 6,
      panelW - 12,
      panelH - 12,
      18,
    );

    const title = crisp(
      this.add
        .text(0, -68, 'YOU WIN!', {
          fontFamily: 'Arial, Helvetica, sans-serif',
          fontSize: '36px',
          color: '#FFE9A0',
          fontStyle: 'bold',
          stroke: '#3a1800',
          strokeThickness: 5,
        })
        .setOrigin(0.5),
    );

    const amount = crisp(
      this.add
        .text(0, -8, `+${formatCoins(win)}`, {
          fontFamily: 'Arial, Helvetica, sans-serif',
          fontSize: '48px',
          color: '#FFFFFF',
          fontStyle: 'bold',
          stroke: '#4a148c',
          strokeThickness: 6,
        })
        .setOrigin(0.5),
    );

    const sub = crisp(
      this.add
        .text(0, 52, `${top.count}× ${top.symbol.toUpperCase()} cluster`, {
          fontFamily: 'Arial, Helvetica, sans-serif',
          fontSize: '16px',
          color: '#F5D76E',
          fontStyle: 'bold',
        })
        .setOrigin(0.5),
    );

    c.add([g, title, amount, sub]);
    c.setScale(0.82);

    this.tweens.add({
      targets: c,
      alpha: 1,
      scaleX: 1,
      scaleY: 1,
      duration: 280,
      ease: 'Back.easeOut',
    });
    this.tweens.add({
      targets: c,
      alpha: 0,
      scaleX: 0.9,
      scaleY: 0.9,
      delay: 2200,
      duration: 320,
      ease: 'Cubic.easeIn',
      onComplete: () => this.hideResultPopup(),
    });
  }

  private hideResultPopup() {
    if (!this.resultPopup) return;
    this.tweens.killTweensOf(this.resultPopup);
    this.resultPopup.destroy(true);
    this.resultPopup = null;
  }

  shutdown() {
    this.closeSheet();
    this.unsubs.forEach((u) => u());
    this.unsubs = [];
  }
}
