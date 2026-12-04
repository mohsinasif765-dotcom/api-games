import * as Phaser from 'phaser';
import { LITE, SYMBOLS } from '../config';

export class BootScene extends Phaser.Scene {
  constructor() {
    super('BootScene');
  }

  preload() {
    this.cameras.main.setBackgroundColor('#1a0a2e');

    const v = 'v=16';
    this.load.image('game_bg', `/loard-of-olympus/bg.webp?${v}`);
    this.load.image('zeus_character', `${LITE}/zeus.webp?${v}`);
    this.load.image('main_frame', `/loard-of-olympus/main-container.webp?${v}`);

    for (const s of SYMBOLS) {
      this.load.image(s.textureKey, `${s.image}?${v}`);
    }

    this.load.image('footer_bar', `${LITE}/footer-bar.webp?${v}`);
    this.load.image('win_amount', `${LITE}/win-bar.webp?${v}`);
    this.load.image('balance_frame', `${LITE}/balance-frame.webp?${v}`);
    this.load.image('bet_bar', `${LITE}/bet-bar.webp?${v}`);
    this.load.image('minus_btn', `${LITE}/btn-minus.webp?${v}`);
    this.load.image('plus_btn', `${LITE}/btn-plus.webp?${v}`);
    this.load.image('mult_btn', `${LITE}/btn-mult.webp?${v}`);
    this.load.image('spin_btn', `${LITE}/btn-spin.webp?${v}`);
    this.load.image('back_btn', `${LITE}/btn-back.webp?${v}`);
    this.load.image('menu_btn', `${LITE}/btn-menu.webp?${v}`);
    this.load.image('home_btn', '/fruit-party/home.webp');
    this.load.image('chip_gold', '/fruit-party/chips/coin_gold.webp');

    const onProgress = this.game.registry.get('onLoadProgress') as
      | ((pct: number) => void)
      | undefined;

    this.load.on('progress', (value: number) => {
      onProgress?.(Math.round(Phaser.Math.Clamp(value, 0, 1) * 100));
    });

    this.load.on('complete', () => {
      onProgress?.(100);
      this.scene.start('MainScene', {
        controller: this.game.registry.get('controller'),
      });
    });
  }
}
