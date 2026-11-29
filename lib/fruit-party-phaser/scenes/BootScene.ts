import * as Phaser from 'phaser';
import { CHIPS, FRUIT_ITEMS } from '../config';

export class BootScene extends Phaser.Scene {
  constructor() {
    super('BootScene');
  }

  /**
   * Loads every texture. The loading screen itself is the shared DOM
   * GameSplash (app/fruit-party/page.tsx) — it shows instantly, before any
   * texture arrives — so this scene only reports progress on game.events:
   *   'load-progress' (0–1) and 'load-complete'.
   */
  preload() {
    this.cameras.main.setBackgroundColor('rgba(0,0,0,0)');

    this.load.image('frame', '/fruit-party/partymain-frame.webp');
    this.load.image('chip_gold', '/fruit-party/chips/coin-small.webp');
    this.load.image('cell_box1', '/fruit-party/box1.webp');
    this.load.image('cell_box2', '/fruit-party/box2.webp');
    this.load.image('timer_box', '/fruit-party/timer-box.webp');
    this.load.image('timer_box_light', '/fruit-party/timerboxlight.webp');
    this.load.image('cell_highlight', '/fruit-party/highlight.webp');
    this.load.image('win_spark', '/fruit-party/win-spark.webp');
    this.load.image('result_popup', '/fruit-party/result-popup.webp');
    this.load.image('chip_pill_on', '/fruit-party/chip_pill_selected.webp');
    this.load.image('chip_pill_off', '/fruit-party/chip_pill_unselected.webp');
    this.load.image('chip_pedestal_on', '/fruit-party/chip_pedestal_selected.webp');
    this.load.image('chip_pedestal_off', '/fruit-party/chip_pedestal_unselected.webp');
    this.load.image('auto_btn', '/fruit-party/autobutton.webp');
    this.load.image('speaker_btn', '/fruit-party/speaker.webp');
    this.load.image('home_btn', '/fruit-party/home.webp');

    for (const fruit of FRUIT_ITEMS) {
      this.load.image(fruit.textureKey, fruit.image);
    }
    for (const chip of CHIPS) {
      this.load.image(chip.textureKey, chip.image);
    }

    this.load.on('progress', (value: number) => {
      this.game.events.emit('load-progress', value);
    });

    this.load.once('complete', () => {
      this.game.events.emit('load-complete');
      this.scene.start('MainScene', {
        controller: this.game.registry.get('controller'),
      });
    });
  }
}
