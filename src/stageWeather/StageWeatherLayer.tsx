import { memo, useEffect, useMemo, useRef } from 'react';
import {
  getStageBackgroundScene,
  projectSceneToStage,
  UNKNOWN_BACKGROUND_SCENE,
  type FractionRect,
} from '../utils/stageBackgroundScene.ts';
import { prefersReducedMotion, subscribeReducedMotion } from '../utils/reducedMotion.ts';
import type { WeatherSurfaceState } from '../utils/weatherSurfaceTheme.ts';
import { createFrameGovernor, type StageWeatherQuality } from './frameGovernor.ts';
import { createStageWeather, type StageRect, type StageWeather } from './stageWeatherGl.ts';
import { resolveStageWeatherScene, type StageWeatherReading } from './stageWeatherMapping.ts';
import './stageWeather.css';

export interface StageWeatherLayerProps {
  /** Weather named by the stage badge; an indoor stage passes `isOutdoor={false}`. */
  weatherMode: string;
  weather?: StageWeatherReading | null;
  weatherSurface?: WeatherSurfaceState | null;
  isOutdoor: boolean;
  backgroundId: string;
  /** A member's own place picture covers the catalog picture. */
  hasPlaceBackdrop?: boolean;
  timeOfDay: string;
  theme: string;
  soleStageTopPct?: number;
  modelImageUrl?: string | null;
  mirrorX?: boolean;
  /** False while the garment cards are laid out: then only the layer behind them is drawn. */
  showFigure: boolean;
  paused?: boolean;
  still?: boolean;
  /** Anything else that moves the picture or the figure inside the stage. */
  layoutKey?: string;
  onAvailabilityChange?: (available: boolean) => void;
}

const COVER_POLL_MS = 500;
const SETTLE_MS = 420;
const LIGHT_W = 480;
const DARK_SCENE_LUMA = 0.36;
const SHEET_SELECTOR = '.hig-modal-backdrop, [role="dialog"][aria-modal="true"]';

/** Visible part of a cutout, as fractions of its file; the whole file if it cannot be read. */
const cutoutBoxes = new Map<string, StageRect>();
function measureCutout(img: HTMLImageElement): StageRect {
  const key = img.currentSrc || img.src;
  const known = cutoutBoxes.get(key);
  if (known) return known;
  let box: StageRect = { x: 0.3, y: 0.06, w: 0.4, h: 0.9 };
  try {
    const w = 72;
    const h = Math.max(1, Math.round((w * img.naturalHeight) / img.naturalWidth));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(img, 0, 0, w, h);
    const px = ctx.getImageData(0, 0, w, h).data;
    let top = h;
    let bottom = -1;
    let left = w;
    let right = -1;
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        if (px[(y * w + x) * 4 + 3] < 90) continue;
        top = Math.min(top, y);
        bottom = y;
        left = Math.min(left, x);
        right = Math.max(right, x);
      }
    }
    if (bottom > top && right > left) {
      box = { x: left / w, y: top / h, w: (right - left + 1) / w, h: (bottom - top + 1) / h };
    }
  } catch {
    // A picture from another origin: the usual framing of a cutout is close enough.
  }
  if (cutoutBoxes.size > 24) cutoutBoxes.clear();
  cutoutBoxes.set(key, box);
  return box;
}

function toStage(el: Element, stage: DOMRect): FractionRect {
  const r = el.getBoundingClientRect();
  return {
    x: (r.left - stage.left) / stage.width,
    y: (r.top - stage.top) / stage.height,
    w: r.width / stage.width,
    h: r.height / stage.height,
  };
}

/** Where a picture with `object-fit: contain` really paints inside its element. */
function containBox(img: HTMLImageElement, stage: DOMRect): FractionRect {
  const box = img.getBoundingClientRect();
  const k = Math.min(box.width / img.naturalWidth, box.height / img.naturalHeight);
  const w = img.naturalWidth * k;
  const h = img.naturalHeight * k;
  return {
    x: (box.left + (box.width - w) / 2 - stage.left) / stage.width,
    y: (box.top + (box.height - h) / 2 - stage.top) / stage.height,
    w: w / stage.width,
    h: h / stage.height,
  };
}

/**
 * The background as the stage shows it: placed, and dimmed by the same filter. Weather takes its
 * colors from this copy, so an evening stage gives evening rain. Null if it cannot be read.
 */
function paintLight(
  img: HTMLImageElement,
  place: FractionRect,
  aspect: number
): { canvas: HTMLCanvasElement; luma: number } | null {
  try {
    const canvas = document.createElement('canvas');
    canvas.width = LIGHT_W;
    canvas.height = Math.max(1, Math.round(LIGHT_W / aspect));
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    const filter = getComputedStyle(img).filter;
    const hasFilter = Boolean(filter && filter !== 'none');
    const canFilter = typeof ctx.filter === 'string';
    if (hasFilter && canFilter) ctx.filter = filter;
    const box = [
      place.x * canvas.width,
      place.y * canvas.height,
      place.w * canvas.width,
      place.h * canvas.height,
    ] as const;
    // object-fit: cover of the element
    const k = Math.max(box[2] / img.naturalWidth, box[3] / img.naturalHeight);
    const sw = box[2] / k;
    const sh = box[3] / k;
    ctx.drawImage(img, (img.naturalWidth - sw) / 2, img.naturalHeight - sh, sw, sh, ...box);
    if (hasFilter && !canFilter) {
      const dim = Number(/brightness\(([\d.]+)\)/.exec(filter)?.[1] ?? 1);
      if (dim < 1) {
        ctx.fillStyle = `rgba(0, 0, 0, ${1 - dim})`;
        ctx.fillRect(0, 0, canvas.width, canvas.height);
      }
    }
    const mini = document.createElement('canvas');
    mini.width = 16;
    mini.height = 16;
    const m = mini.getContext('2d', { willReadFrequently: true })!;
    m.drawImage(canvas, 0, 0, 16, 16);
    const px = m.getImageData(0, 0, 16, 16).data;
    let sum = 0;
    for (let i = 0; i < px.length; i += 4) sum += px[i] * 0.3 + px[i + 1] * 0.59 + px[i + 2] * 0.11;
    return { canvas, luma: sum / (px.length / 4) / 255 };
  } catch {
    return null;
  }
}

const isReady = (img: HTMLImageElement | null | undefined): img is HTMLImageElement =>
  Boolean(img && img.complete && img.naturalWidth > 0);

/**
 * Weather of the outfit stage: one canvas behind the figure, one in front of it, both under every
 * control. Loaded after the first paint; the 2D overlay takes over when WebGL is not available.
 */
const StageWeatherLayer = memo(function StageWeatherLayer(props: StageWeatherLayerProps) {
  const { weatherMode, weather, weatherSurface, isOutdoor, showFigure } = props;
  const backRef = useRef<HTMLDivElement | null>(null);
  const frontRef = useRef<HTMLDivElement | null>(null);
  const propsRef = useRef(props);
  propsRef.current = props;
  const syncRef = useRef<((settle?: boolean) => void) | null>(null);

  const resolved = useMemo(
    () => (isOutdoor ? resolveStageWeatherScene(weatherMode, weather, weatherSurface) : null),
    [isOutdoor, weatherMode, weather, weatherSurface]
  );
  const sceneRef = useRef(resolved);
  sceneRef.current = resolved;

  useEffect(() => {
    const backHost = backRef.current;
    const frontHost = frontRef.current;
    const stage = backHost?.parentElement;
    if (!backHost || !frontHost || !stage) return undefined;

    // Made here, not in JSX: a context that was given back cannot be asked for again on the same canvas.
    const back = document.createElement('canvas');
    const front = document.createElement('canvas');
    back.className = 'stage-weather-canvas';
    front.className = 'stage-weather-canvas';
    backHost.replaceChildren(back);
    frontHost.replaceChildren(front);

    const governor = createFrameGovernor();
    let fx: StageWeather;
    let covered = false;
    let running = false;
    let quality: StageWeatherQuality | undefined;
    let timer = 0;
    let frame = 0;
    let sized = '';
    let drawn = '';
    let lightKey = '';
    let light: ReturnType<typeof paintLight> = null;
    let disposed = false;

    const run = () => {
      const p = propsRef.current;
      const next = Boolean(sceneRef.current && !p.paused && !covered);
      if (next === running) return;
      running = next;
      if (next) fx.start();
      else fx.stop();
    };

    try {
      fx = createStageWeather({
        back,
        front,
        onAvailable: (ok) => propsRef.current.onAvailabilityChange?.(ok),
        onFrame: (delta) => {
          const next = governor.push(delta);
          if (!next) return;
          quality = next;
          backHost.dataset.quality = next;
          fx.set({ quality: next });
        },
      });
    } catch (error) {
      // A shader this driver refuses: the 2D overlay takes over.
      if (import.meta.env?.DEV) console.warn('[stageWeather]', error);
      propsRef.current.onAvailabilityChange?.(false);
      return undefined;
    }
    if (fx.stats().lost) {
      fx.dispose();
      propsRef.current.onAvailabilityChange?.(false);
      return undefined;
    }
    propsRef.current.onAvailabilityChange?.(true);

    const watched = new WeakSet<HTMLImageElement>();
    const whenLoaded = (img: HTMLImageElement | null | undefined) => {
      if (!img || watched.has(img)) return;
      watched.add(img);
      img.addEventListener('load', () => sync(true));
    };

    const apply = () => {
      frame = 0;
      if (disposed) return;
      const p = propsRef.current;
      const scene = sceneRef.current;
      backHost.hidden = !scene;
      frontHost.hidden = !scene || !p.showFigure;
      const rect = stage.getBoundingClientRect();
      if (!scene || rect.width < 2 || rect.height < 2) {
        run();
        return;
      }

      const photo = stage.querySelector<HTMLImageElement>('img.atelier-stage-environment-photo');
      const plane = stage.querySelector<HTMLElement>('.atelier-parallax-plane--l1.is-active');
      const place = p.hasPlaceBackdrop
        ? stage.querySelector<HTMLImageElement>('[data-maps-place-backdrop="true"] img')
        : null;
      whenLoaded(photo);
      whenLoaded(place);
      const picture = p.hasPlaceBackdrop ? place : photo;
      const whole: FractionRect = { x: 0, y: 0, w: 1, h: 1 };
      const pictureBox = picture ? toStage(p.hasPlaceBackdrop ? picture : plane || picture, rect) : whole;
      const soleY = Math.min(0.96, Math.max(0.6, (p.soleStageTopPct ?? 85.5) / 100));
      const floor = p.hasPlaceBackdrop
        ? projectSceneToStage(UNKNOWN_BACKGROUND_SCENE, whole, soleY)
        : projectSceneToStage(getStageBackgroundScene(p.backgroundId), pictureBox, soleY);

      if (isReady(picture)) {
        const key = [
          picture.currentSrc,
          getComputedStyle(picture).filter,
          ...[pictureBox.x, pictureBox.y, pictureBox.w, pictureBox.h].map((v) => v.toFixed(2)),
          (rect.width / rect.height).toFixed(2),
        ].join('|');
        if (key !== lightKey) {
          lightKey = key;
          light = paintLight(picture, pictureBox, rect.width / rect.height);
        }
      } else if (!picture) {
        lightKey = '';
        light = null;
      }

      const person = p.showFigure
        ? stage.querySelector<HTMLImageElement>('img[data-ai-vton-img="true"]')
        : null;
      whenLoaded(person);
      let figure: StageRect | null = null;
      if (isReady(person)) {
        const box = containBox(person, rect);
        const cut = measureCutout(person);
        const cutX = p.mirrorX ? 1 - cut.x - cut.w : cut.x;
        figure = {
          x: box.x + box.w * cutX,
          y: box.y + box.h * cut.y,
          w: box.w * cut.w,
          h: box.h * cut.h,
        };
      }
      frontHost.hidden = !figure;

      const size = `${Math.round(rect.width)}x${Math.round(rect.height)}`;
      const key = JSON.stringify([scene, floor, figure, soleY, lightKey, size, p.still, quality, p.theme]);
      if (key === drawn) {
        run();
        return;
      }
      drawn = key;
      fx.set({
        ...scene,
        dryFlash: scene.dryFlash,
        dusty: scene.dusty,
        dark: light ? light.luma < DARK_SCENE_LUMA : p.theme === 'dark' || p.timeOfDay === 'night',
        ...floor,
        soleY,
        figure,
        light: light ? { image: light.canvas, rect: whole } : null,
        reducedMotion: prefersReducedMotion(),
        quality: p.still ? 'still' : quality,
      });
      if (size !== sized) {
        sized = size;
        fx.resize();
      }
      backHost.dataset.ready = 'true';
      run();
    };

    /** Once now and, when something may still be gliding into place, once more after it. */
    const sync = (settle = false) => {
      if (disposed) return;
      if (!frame) frame = requestAnimationFrame(apply);
      if (!settle) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => sync(), SETTLE_MS);
    };
    syncRef.current = sync;

    // A sheet over the stage: no need to draw what nobody sees.
    const poll = window.setInterval(() => {
      if (document.hidden) return;
      const viewer = stage.parentElement || stage;
      const now = Array.from(document.querySelectorAll(SHEET_SELECTOR)).some((el) => {
        if (viewer.contains(el) || el.contains(stage)) return false;
        const a = el.getBoundingClientRect();
        const b = stage.getBoundingClientRect();
        const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        return w > 0 && h > 0 && w * h > b.width * b.height * 0.3;
      });
      if (now === covered) return;
      covered = now;
      run();
    }, COVER_POLL_MS);

    const resizeObserver =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => sync(true));
    resizeObserver?.observe(stage);
    const onSettled = (ev: TransitionEvent) => {
      if (ev.propertyName === 'transform' || ev.propertyName === 'filter') sync();
    };
    stage.addEventListener('transitionend', onSettled);
    const unsubscribeMotion = subscribeReducedMotion(() => {
      drawn = '';
      sync();
    });
    sync(true);

    return () => {
      disposed = true;
      syncRef.current = null;
      window.clearInterval(poll);
      window.clearTimeout(timer);
      if (frame) cancelAnimationFrame(frame);
      resizeObserver?.disconnect();
      stage.removeEventListener('transitionend', onSettled);
      unsubscribeMotion();
      fx.dispose();
      backHost.replaceChildren();
      frontHost.replaceChildren();
    };
  }, []);

  useEffect(() => {
    syncRef.current?.(true);
  }, [
    resolved,
    showFigure,
    props.backgroundId,
    props.hasPlaceBackdrop,
    props.timeOfDay,
    props.theme,
    props.soleStageTopPct,
    props.modelImageUrl,
    props.mirrorX,
    props.paused,
    props.still,
    props.layoutKey,
  ]);

  return (
    <>
      <div
        ref={backRef}
        className="stage-weather-layer is-back"
        data-testid="stage-weather-back"
        data-weather-kind={resolved?.kind ?? 'none'}
        data-weather-level={resolved?.level ?? 0}
        aria-hidden="true"
      />
      <div
        ref={frontRef}
        className="stage-weather-layer is-front"
        data-testid="stage-weather-front"
        aria-hidden="true"
      />
    </>
  );
});

export default StageWeatherLayer;
