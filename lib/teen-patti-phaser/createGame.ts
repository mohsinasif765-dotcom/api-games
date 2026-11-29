import * as Phaser from 'phaser';
import { GAME_HEIGHT, GAME_WIDTH } from './config';
import { TeenPattiController } from './TeenPattiController';
import { BootScene } from './scenes/BootScene';
import { MainScene } from './scenes/MainScene';

export type CreateTeenPattiGameOptions = {
  parent: HTMLElement;
  controller: TeenPattiController;
};

export function createTeenPattiGame({
  parent,
  controller,
}: CreateTeenPattiGameOptions): Phaser.Game {
  return new Phaser.Game({
    type: Phaser.AUTO,
    parent,
    width: GAME_WIDTH,
    height: GAME_HEIGHT,
    backgroundColor: '#00000000',
    transparent: true,
    scene: [BootScene, MainScene],
    scale: {
      mode: Phaser.Scale.FIT,
      autoCenter: Phaser.Scale.CENTER_BOTH,
      width: GAME_WIDTH,
      height: GAME_HEIGHT,
    },
    audio: { disableWebAudio: false },
    banner: false,
    callbacks: {
      preBoot: (game) => {
        game.registry.set('controller', controller);
      },
    },
  });
}
