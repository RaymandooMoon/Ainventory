// The ainvtry.com homepage background, built from the site's own files. Nothing here redraws it:
// the silk is createLoginThreeController and the snow is createSnowScene, both unchanged.
import { createLoginThreeController } from '../../src/components/auth/loginThreeScenes.ts';
import { toStageNormalizedCoords } from '../../src/components/auth/marbleBackdropMath.ts';
import { createSnowScene } from '../../src/site/snow/snowScene.js';
import { resolveSnowLevel } from '../../src/utils/snowSeason.ts';

const root = document.documentElement;
const stage = document.querySelector<HTMLElement>('.sitebg')!;
const [silk, snow] = [...stage.querySelectorAll('canvas')];
const mq = matchMedia('(prefers-color-scheme:dark)');
const dark = () => (root.dataset.theme ? root.dataset.theme === 'dark' : mq.matches);

const start = () => {
  const off = () => stage.classList.remove('silk');
  const ctrl = createLoginThreeController(silk, {
    initialDark: dark(),
    initialStage: 'intro',
    initialVariant: 'luxury',
    reducedMotion: false,
    initialExternalMarbleHidden: true, // the glass marble presses the site's menus; there are none here
    initialMarbleControlMode: 'click',
    onFirstFrame: () => stage.classList.add('silk'),
    onOverlayRender: () => { (window as unknown as { __onSilk?: (c: HTMLCanvasElement) => void }).__onSilk?.(silk); return false; }, // lets the metal see the silk
    onContextLostChange: (lost) => stage.classList.toggle('silk', !lost),
    onBootDiagnostics: off,
  });
  const flakes = createSnowScene({
    onFailure: () => { snow.hidden = true; },
    canvas: snow, stage, dock: null, getCapElements: () => [], getDockButtons: () => [], manButton: null,
    reducedMotion: false, theme: dark() ? 'dark' : 'light', level: resolveSnowLevel(), showFlakes: true,
    onFirstFrame: () => stage.classList.add('snow'),
  });
  flakes?.setManVisible(false);
  const size = () => { ctrl?.resize(stage.clientWidth, stage.clientHeight); flakes?.measure(); };
  const theme = () => { ctrl?.setTheme(dark()); flakes?.setTheme(dark() ? 'dark' : 'light'); };
  const seen = () => { if (document.hidden) flakes?.stop(); else { flakes?.setLevel(resolveSnowLevel()); flakes?.start(); } };
  new ResizeObserver(size).observe(stage);
  new MutationObserver(theme).observe(root, { attributes: true, attributeFilter: ['data-theme'] });
  mq.addEventListener('change', theme);
  document.addEventListener('visibilitychange', seen);
  addEventListener('pointermove', (e) => {
    const p = toStageNormalizedCoords(e.clientX, e.clientY, stage.getBoundingClientRect());
    if (p) ctrl?.setPointer(p.nx, p.ny, 0);
  }, { passive: true });
  seen();
  (window as unknown as { __sitebg: unknown }).__sitebg = { ctrl, flakes };
};
start();
