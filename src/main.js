import * as THREE from 'three';
import { SoundEngine } from './audio.js';
import { SubwayGame } from './game.js';
import { loadCharacterModels } from './models.js';
import { SaveManager } from './storage.js';
import { createTextureLibrary } from './textures.js';
import { UIController } from './ui.js';
import { World } from './world.js';

async function bootstrap() {
  const container = document.getElementById('canvas-container');
  const loadingOverlay = document.getElementById('loading-overlay');
  const loadingBar = document.getElementById('loading-bar');
  const loadingStatus = document.getElementById('loading-status');

  const manager = new THREE.LoadingManager();
  manager.onProgress = (_url, loaded, total) => {
    const pct = total > 0 ? Math.min(100, Math.round((loaded / total) * 100)) : 50;
    if (loadingBar) loadingBar.style.width = `${pct}%`;
    if (loadingStatus) loadingStatus.textContent = `LOADING 3D ASSETS... ${pct}%`;
  };

  const save = new SaveManager();
  const audio = new SoundEngine(save.data.muted);
  const textures = createTextureLibrary(manager);
  const models = await loadCharacterModels(manager);

  if (loadingBar) loadingBar.style.width = '100%';

  const world = new World(container, textures);
  const ui = new UIController({ save, audio });

  const game = new SubwayGame({ world, textures, models, audio, save, ui });

  ui.setCallbacks({
    onPlay: () => game.startRun(),
    onPause: () => game.pause(),
    onResume: () => game.resumeWithCountdown(),
    onHome: () => game.returnToMenu(),
    onHoverboard: () => game.activateHoverboard(),
    onAppearanceChange: () => game.refreshAppearance(),
    onCycleTime: () => game.cycleTimePhase(),
  });

  if (loadingOverlay) {
    loadingOverlay.classList.add('fade-out');
    setTimeout(() => loadingOverlay.classList.add('hidden'), 260);
  }

  // Expose handle for debugging / QA verification
  window.__SUBWAY_GAME__ = game;
}

bootstrap();
