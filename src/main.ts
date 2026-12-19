import './style.css';
import { createRenderSystem } from './render/pipeline';
import { HeliosRiftGame } from './game/gameState';

async function bootstrap(): Promise<void> {
  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
  const dummyBoost = { value: 0 };
  const game = new HeliosRiftGame(dummyBoost);

  const renderSys = await createRenderSystem(canvas, game.scene, game.camera);
  // Link real TSL boost uniform node directly to game state
  Object.defineProperty(dummyBoost, 'value', {
    get: () => renderSys.boostUniform.value,
    set: (v: number) => {
      renderSys.boostUniform.value = v;
    },
  });

  const maxAniso = Math.min(8, (renderSys.renderer as unknown as { getMaxAnisotropy?: () => number }).getMaxAnisotropy?.() ?? 4);
  await game.init(maxAniso);

  const onResize = () => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    game.camera.aspect = w / h;
    game.camera.updateProjectionMatrix();
    renderSys.setSize(w, h);
  };
  window.addEventListener('resize', onResize);

  // Clean read-only debug handle for automated visual verification
  (window as unknown as Record<string, unknown>).__HELIOS__ = {
    backend: renderSys.backendName,
    getTelemetry: () => game.getDebugTelemetry(),
    getAssets: () => game.getAssetSources(),
    start: () => game.startGame(),
    setBoost: (on: boolean) => game.forceBoostForDebug(on),
  };

  let lastTime = performance.now();
  const tick = (now: number) => {
    const dt = (now - lastTime) * 0.001;
    lastTime = now;
    game.update(dt);
    renderSys.render();
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);

  console.info(`[HELIOS RIFT] Ready — backend: ${renderSys.backendName}, assets:`, game.getAssetSources());
}

bootstrap().catch((err) => {
  console.error('[HELIOS RIFT] Initialization failed:', err);
});
