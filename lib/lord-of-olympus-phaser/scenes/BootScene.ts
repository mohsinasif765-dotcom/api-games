import * as Phaser from 'phaser';
import { SYMBOLS } from '../config';

export class BootScene extends Phaser.Scene {
  constructor() {
    super('BootScene');
  }

  preload() {
    this.cameras.main.setBackgroundColor('#1a0a2e');

    const v = 'v=15';
    this.load.image('game_bg', `/loard-of-olympus/bg.webp?${v}`);
    this.load.image('zeus_character', `/loard-of-olympus/zeus_character.png?${v}`);
    this.load.image('main_frame', `/loard-of-olympus/main-container.webp?${v}`);

    for (const s of SYMBOLS) {
      this.load.image(s.textureKey, `${s.image}?${v}`);
    }

    this.load.image('footer_bar', `/loard-of-olympus/nabbhar.png?${v}`);
    this.load.image('win_amount', `/loard-of-olympus/win-amount.png?${v}`);
    this.load.image('balance_frame', `/loard-of-olympus/balance%20.png?${v}`);
    this.load.image('bet_bar', `/loard-of-olympus/bate-trade.png?${v}`);
    this.load.image('minus_btn', `/loard-of-olympus/mines.png?${v}`);
    this.load.image('plus_btn', `/loard-of-olympus/ples-butten.png?${v}`);
    this.load.image('mult_btn', `/loard-of-olympus/paver-X.png?${v}`);
    this.load.image('spin_btn', `/loard-of-olympus/spin-butten.png?${v}`);
    this.load.image('back_btn', `/loard-of-olympus/back-butten.png?${v}`);
    this.load.image('menu_btn', `/loard-of-olympus/game-main-butten.png?${v}`);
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
