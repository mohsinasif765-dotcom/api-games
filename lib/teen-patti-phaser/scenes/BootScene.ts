import * as Phaser from 'phaser';
import { BET_OPTIONS } from '../config';
import type { TeenPattiController } from '../TeenPattiController';

export class BootScene extends Phaser.Scene {
  constructor() {
    super('BootScene');
  }

  preload() {
    this.cameras.main.setBackgroundColor('rgba(0,0,0,0)');
    this.reportProgress(5);

    // Ambient / legacy flag textures (HUD owns dessert + cards).
    this.load.image('card_back', '/teen-patti/webp/card_back.webp');
    for (const opt of BET_OPTIONS) {
      this.load.image(opt.textureKey, opt.image);
    }

    this.load.on('progress', (value: number) => {
      this.reportProgress(Math.round(Phaser.Math.Clamp(value, 0, 1) * 100));
    });

    this.load.on('loaderror', () => {
      // Missing optional assets must not stall the shell.
      this.reportProgress(100);
    });

    this.load.on('complete', () => {
      this.reportProgress(100);
      this.time.delayedCall(120, () => {
        this.scene.start('MainScene');
      });
    });
  }

  create() {
    // If the loader queue was empty / already done, ensure we leave Boot.
    if (!this.load.isLoading()) {
      this.reportProgress(100);
      this.scene.start('MainScene');
    }
  }

  private reportProgress(pct: number) {
    const controller = this.game.registry.get('controller') as
      | TeenPattiController
      | null;
    controller?.setLoadProgress(pct);
  }
}
