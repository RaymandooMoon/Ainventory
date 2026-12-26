import { memo, useEffect, useRef } from 'react';
import type { TimeOfDayPhase } from '../utils/tomorrowPromptPolicy.ts';
import {
  resolveOverlayWeather,
  shouldMountWeatherCanvas,
  type OverlayWeatherMode,
} from '../utils/weatherCanvasPolicy.ts';

export type WeatherCanvasOverlayMode = OverlayWeatherMode;

export interface WeatherCanvasOverlayProps {
  weather: WeatherCanvasOverlayMode;
  isDark?: boolean;
  timeOfDay?: TimeOfDayPhase;
  umbrellaCollisionEnabled?: boolean;
  isIndoorStage?: boolean;
  className?: string;
}

interface RainDrop {
  x: number;
  y: number;
  vx: number;
  vy: number;
  len: number;
  thickness: number;
  alpha: number;
  collidesUmbrella: boolean;
  floorDepthNorm: number;
}

interface RainSplash {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  alpha: number;
  life: number;
  maxLife: number;
}

interface FloorRipple {
  x: number;
  y: number;
  rx: number;
  minRx: number;
  maxRx: number;
  alpha: number;
  life: number;
  maxLife: number;
}

interface WindRibbon {
  x: number;
  y: number;
  vx: number;
  len: number;
  curveAmp: number;
  thickness: number;
  alpha: number;
  phase: number;
}

interface AmbientMote {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  alpha: number;
  phase: number;
}

const RIPPLE_MIN_Y_RATIO = 0.85;
const RIPPLE_MAX_Y_RATIO = 0.985;
const RIPPLE_ASPECT_RATIO = 4.3;

/**
 * Layer 3 (`z-index: 30`, `pointer-events: none`) Standalone Weather Environment Overlay.
 * Renders real-time HTML5 Canvas atmospheric physics directly IN FRONT OF the model & umbrella
 * with automatic Dark/Light stage contrast compensation, rain-only moody dimming tint,
 * diagonal semi-transparent rain streaks, and bottom-15% concentric perspective water ripples.
 */
const WeatherCanvasOverlay = memo(function WeatherCanvasOverlay({
  weather,
  isDark = false,
  timeOfDay = 'day',
  umbrellaCollisionEnabled = true,
  isIndoorStage = false,
  className = '',
}: WeatherCanvasOverlayProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const activeWeather: WeatherCanvasOverlayMode = resolveOverlayWeather(weather, isIndoorStage);
  const mountsCanvas = shouldMountWeatherCanvas(activeWeather);

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return undefined;

    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;

    if (isIndoorStage) {
      const w = Math.max(1, Math.min(2048, container.clientWidth || 380));
      const h = Math.max(1, Math.min(2048, container.clientHeight || 480));
      const dpr = Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, 2);
      canvas.width = Math.min(2048, Math.round(w * dpr));
      canvas.height = Math.min(2048, Math.round(h * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      return undefined;
    }

    let width = Math.max(1, Math.min(2048, container.clientWidth || 380));
    let height = Math.max(1, Math.min(2048, container.clientHeight || 480));
    let dpr = Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, 2);

    // Particle pools initialized per weather mode
    const rainDrops: RainDrop[] = [];
    const rainSplashes: RainSplash[] = [];
    const floorRipples: FloorRipple[] = [];
    const windRibbons: WindRibbon[] = [];
    const motes: AmbientMote[] = [];
    const nightStars: Array<{ x: number; y: number; r: number; alpha: number; phase: number }> = [];
    if (timeOfDay === 'night') {
      const starCount = activeWeather === 'rain' || activeWeather === 'cloudy' ? 14 : 36;
      for (let i = 0; i < starCount; i += 1) {
        nightStars.push({
          x: Math.random() * width,
          y: height * (0.04 + Math.random() * 0.44),
          r: 0.7 + Math.random() * 1.4,
          alpha:
            activeWeather === 'rain' || activeWeather === 'cloudy'
              ? 0.14 + Math.random() * 0.18
              : 0.34 + Math.random() * 0.48,
          phase: Math.random() * Math.PI * 2,
        });
      }
    }

    const syncCanvasSize = () => {
      const prevW = width;
      const prevH = height;
      const nextW = Math.max(1, Math.min(2048, container.clientWidth || 380));
      const nextH = Math.max(1, Math.min(2048, container.clientHeight || 480));
      dpr = Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, 2);
      width = nextW;
      height = nextH;
      const targetW = Math.min(2048, Math.round(width * dpr));
      const targetH = Math.min(2048, Math.round(height * dpr));
      if (canvas.width !== targetW) canvas.width = targetW;
      if (canvas.height !== targetH) canvas.height = targetH;

      if (prevW > 0 && prevH > 0 && (prevW !== width || prevH !== height)) {
        const sx = width / prevW;
        const sy = height / prevH;
        for (let i = 0; i < rainDrops.length; i += 1) {
          rainDrops[i].x *= sx;
          rainDrops[i].y *= sy;
        }
        for (let i = 0; i < floorRipples.length; i += 1) {
          floorRipples[i].x *= sx;
          floorRipples[i].y = Math.min(
            height * RIPPLE_MAX_Y_RATIO,
            Math.max(height * RIPPLE_MIN_Y_RATIO, floorRipples[i].y * sy)
          );
        }
        for (let i = 0; i < windRibbons.length; i += 1) {
          windRibbons[i].x *= sx;
          windRibbons[i].y *= sy;
        }
        for (let i = 0; i < motes.length; i += 1) {
          motes[i].x *= sx;
          motes[i].y *= sy;
        }
      }
    };
    syncCanvasSize();

    const createFloorRipple = (
      x: number,
      y: number,
      initialProgress = 0,
      radiusScale = 1
    ): FloorRipple => {
      const minY = height * RIPPLE_MIN_Y_RATIO;
      const maxY = height * RIPPLE_MAX_Y_RATIO;
      const clampedY = Math.min(maxY, Math.max(minY, y));
      const depthNorm = (clampedY - minY) / Math.max(1, maxY - minY);
      const perspectiveScale = (0.78 + depthNorm * 0.46) * radiusScale;
      const minRx = 2.0;
      const maxRx = (17 + Math.random() * 16) * perspectiveScale;
      const maxLife = 1.28 + Math.random() * 0.42;
      const clampedProg = Math.min(0.92, Math.max(0, initialProgress));
      const eased = 1 - Math.pow(1 - clampedProg, 2.15);
      return {
        x,
        y: clampedY,
        rx: minRx + (maxRx - minRx) * eased,
        minRx,
        maxRx,
        alpha: isDark ? 0.64 : 0.68,
        life: clampedProg * maxLife,
        maxLife,
      };
    };

    if (activeWeather === 'rain') {
      const count = 90;
      for (let i = 0; i < count; i += 1) {
        const isForeground = i % 12 < 5; // ~42% foreground layer, ~58% mid-ground layer
        rainDrops.push({
          x: Math.random() * (width * 1.24) - width * 0.08,
          y: Math.random() * height,
          vx: -(1.42 + Math.random() * 1.12),
          vy: isForeground ? 14.4 + Math.random() * 4.2 : 10.6 + Math.random() * 3.3,
          len: isForeground ? 19 + Math.random() * 12 : 12 + Math.random() * 8,
          thickness: isForeground
            ? 1.12 + Math.random() * 0.23
            : 0.85 + Math.random() * 0.22,
          alpha: isForeground ? 0.46 + Math.random() * 0.24 : 0.27 + Math.random() * 0.17,
          collidesUmbrella: i % 10 < 6, // 60% bounce off open umbrella canopy, 40% pass in front of model
          floorDepthNorm: Math.random(),
        });
      }

      // Seed 4 staggered concentric ripples in the bottom 15% zone (around model boots + center floor)
      const seededRipples: Array<[number, number, number, number]> = [
        [width * 0.42, height * 0.914, 0.34, 1.05],
        [width * 0.56, height * 0.934, 0.18, 1.0],
        [width * 0.48, height * 0.878, 0.54, 0.94],
        [width * 0.68, height * 0.902, 0.24, 0.98],
      ];
      for (const [rxPos, ryPos, prog, rScale] of seededRipples) {
        floorRipples.push(createFloorRipple(rxPos, ryPos, prog, rScale));
      }
    } else if (activeWeather === 'wind') {
      for (let i = 0; i < 9; i += 1) {
        windRibbons.push({
          x: Math.random() * width,
          y: height * (0.12 + (i / 9) * 0.76),
          vx: 8.5 + Math.random() * 5.5,
          len: 95 + Math.random() * 110,
          curveAmp: (Math.random() > 0.5 ? 1 : -1) * (10 + Math.random() * 16),
          thickness: 1.2 + Math.random() * 1.2,
          alpha: 0.26 + Math.random() * 0.24,
          phase: Math.random() * Math.PI * 2,
        });
      }
      for (let i = 0; i < 26; i += 1) {
        motes.push({
          x: Math.random() * width,
          y: Math.random() * height,
          vx: 6.5 + Math.random() * 4.8,
          vy: (Math.random() - 0.5) * 1.4,
          radius: 1.4 + Math.random() * 1.8,
          alpha: 0.32 + Math.random() * 0.3,
          phase: Math.random() * Math.PI * 2,
        });
      }
    } else if (activeWeather === 'cloudy') {
      for (let i = 0; i < 5; i += 1) {
        motes.push({
          x: Math.random() * width,
          y: height * (0.08 + i * 0.14),
          vx: 0.24 + Math.random() * 0.28,
          vy: 0,
          radius: Math.max(90, width * (0.36 + Math.random() * 0.22)),
          alpha: 0.05 + Math.random() * 0.04,
          phase: Math.random() * Math.PI * 2,
        });
      }
    }

    if (activeWeather === 'rain') {
      // Subtle perimeter glass condensation micro-beads (upper/side glass edges, never covering model face)
      for (let i = 0; i < 18; i += 1) {
        const onLeftEdge = i % 2 === 0;
        const edgeBand = onLeftEdge
          ? Math.random() * (width * 0.14)
          : width - Math.random() * (width * 0.14);
        motes.push({
          x: i < 6 ? Math.random() * width : edgeBand,
          y: i < 6 ? Math.random() * (height * 0.12) : Math.random() * (height * 0.68),
          vx: 0,
          vy: 0.03 + Math.random() * 0.07,
          radius: 1.0 + Math.random() * 1.6,
          alpha: isDark ? 0.28 + Math.random() * 0.2 : 0.3 + Math.random() * 0.2,
          phase: Math.random() * Math.PI * 2,
        });
      }
    }

    const isAnimatedWeather =
      activeWeather === 'rain' ||
      activeWeather === 'wind' ||
      activeWeather === 'cloudy';

    let rafId = 0;
    let isPaused = typeof document !== 'undefined' && document.hidden;
    let lastTs = performance.now();
    let elapsedSec = 0;
    let rippleEnsureTimerSec = 0;

    const renderFrame = (now: number) => {
      if (isPaused) return;
      const dt = Math.min(0.05, Math.max(0.008, (now - lastTs) / 1000));
      lastTs = now;
      elapsedSec += dt;
      const frameScale = dt * 60;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      if (activeWeather === 'rain') {
        // Open umbrella canopy dome ellipse (overhead ~15° backward-tilted canopy zone)
        const umbCx = width * 0.5;
        const umbCy = height * 0.205;
        const umbRx = width * 0.235;
        const umbRy = height * 0.082;
        const minRippleY = height * RIPPLE_MIN_Y_RATIO;
        const maxRippleY = height * RIPPLE_MAX_Y_RATIO;
        const rippleZoneSpan = Math.max(1, maxRippleY - minRippleY);

        // Keep center-floor ripple presence lively without waiting
        rippleEnsureTimerSec += dt;
        if (rippleEnsureTimerSec >= 0.36) {
          rippleEnsureTimerSec = 0;
          if (floorRipples.length < 6) {
            const seedX = width * (0.36 + Math.random() * 0.32);
            const seedY = minRippleY + Math.random() * rippleZoneSpan * 0.85;
            floorRipples.push(createFloorRipple(seedX, seedY, 0));
          }
        }

        // 1) Update & draw bottom-15% concentric perspective water ripples FIRST so falling foreground streaks pass cleanly in front
        for (let i = floorRipples.length - 1; i >= 0; i -= 1) {
          const rp = floorRipples[i];
          rp.life += dt;
          if (rp.life >= rp.maxLife) {
            floorRipples.splice(i, 1);
            continue;
          }

          const progress = Math.min(1, rp.life / rp.maxLife);
          const eased = 1 - Math.pow(1 - progress, 2.15);
          rp.rx = rp.minRx + (rp.maxRx - rp.minRx) * eased;

          const rxRatio = Math.min(1, Math.max(0, rp.rx / Math.max(1, rp.maxRx)));
          const ringAlpha = rp.alpha * Math.pow(1 - rxRatio, 1.35);
          if (ringAlpha <= 0.008) continue;

          const clampedY = Math.min(maxRippleY, Math.max(minRippleY, rp.y));
          const ry = Math.max(0.65, rp.rx / RIPPLE_ASPECT_RATIO);

          // Primary outer harmonic ring: subtle wet-stone refraction trough + crisp specular crest
          ctx.strokeStyle = isDark
            ? `rgba(2, 6, 23, ${ringAlpha * 0.56})`
            : `rgba(30, 41, 59, ${ringAlpha * 0.36})`;
          ctx.lineWidth = 1.55;
          ctx.beginPath();
          ctx.ellipse(rp.x, clampedY + 0.5, rp.rx, ry, 0, 0, Math.PI * 2);
          ctx.stroke();

          ctx.strokeStyle = isDark
            ? `rgba(224, 242, 254, ${ringAlpha * 0.92})`
            : `rgba(255, 255, 255, ${Math.min(0.96, ringAlpha * 1.12)})`;
          ctx.lineWidth = 1.12;
          ctx.beginPath();
          ctx.ellipse(rp.x, clampedY, rp.rx, ry, 0, 0, Math.PI * 2);
          ctx.stroke();

          // Secondary mid harmonic ring at 0.62 * rx
          const midRx = rp.rx * 0.62;
          if (midRx > 1.8) {
            const midRy = Math.max(0.45, midRx / RIPPLE_ASPECT_RATIO);
            if (!isDark) {
              ctx.strokeStyle = `rgba(45, 58, 76, ${ringAlpha * 0.22})`;
              ctx.lineWidth = 1.1;
              ctx.beginPath();
              ctx.ellipse(rp.x, clampedY + 0.35, midRx, midRy, 0, 0, Math.PI * 2);
              ctx.stroke();
            }
            ctx.strokeStyle = isDark
              ? `rgba(186, 230, 253, ${ringAlpha * 0.66})`
              : `rgba(248, 250, 252, ${ringAlpha * 0.84})`;
            ctx.lineWidth = 0.88;
            ctx.beginPath();
            ctx.ellipse(rp.x, clampedY, midRx, midRy, 0, 0, Math.PI * 2);
            ctx.stroke();
          }

          // Delicate inner harmonic ring at 0.30 * rx when rx > 9
          if (rp.rx > 9) {
            const innerRx = rp.rx * 0.3;
            const innerRy = Math.max(0.35, innerRx / RIPPLE_ASPECT_RATIO);
            ctx.strokeStyle = isDark
              ? `rgba(224, 242, 254, ${ringAlpha * 0.44})`
              : `rgba(255, 255, 255, ${ringAlpha * 0.62})`;
            ctx.lineWidth = 0.7;
            ctx.beginPath();
            ctx.ellipse(rp.x, clampedY, innerRx, innerRy, 0, 0, Math.PI * 2);
            ctx.stroke();
          }
        }

        // 2) Update & draw natural diagonal semi-transparent rain streaks (0.85px ~ 1.35px)
        ctx.lineCap = 'round';
        for (let i = 0; i < rainDrops.length; i += 1) {
          const drop = rainDrops[i];
          drop.x += drop.vx * frameScale;
          drop.y += drop.vy * frameScale;

          // Check collision with upper open umbrella canopy dome
          if (umbrellaCollisionEnabled && drop.collidesUmbrella && drop.y <= umbCy + umbRy * 0.2) {
            const nx = (drop.x - umbCx) / Math.max(1, umbRx);
            const ny = (drop.y - umbCy) / Math.max(1, umbRy);
            if (nx * nx + ny * ny <= 1 && ny <= 0.18) {
              if (rainSplashes.length < 72) {
                const splashCount = 2 + (i % 2);
                for (let s = 0; s < splashCount; s += 1) {
                  rainSplashes.push({
                    x: drop.x,
                    y: drop.y,
                    vx: (Math.random() - 0.5) * 3.2 + nx * 1.8,
                    vy: -(1.6 + Math.random() * 2.2),
                    radius: 0.95 + Math.random() * 0.95,
                    alpha: isDark ? 0.82 : 0.78,
                    life: 0,
                    maxLife: 0.26 + Math.random() * 0.16,
                  });
                }
              }
              drop.x = Math.random() * (width * 1.24) - width * 0.06;
              drop.y = -20 - Math.random() * 60;
              drop.floorDepthNorm = Math.random();
              continue;
            }
          }

          // Bottom 15% floor impact (`floorY` strictly within [height * 0.85, height * 0.985])
          const floorY = minRippleY + drop.floorDepthNorm * rippleZoneSpan;
          if (drop.y >= floorY) {
            if (
              floorRipples.length < 22 &&
              drop.x >= width * 0.06 &&
              drop.x <= width * 0.94 &&
              Math.random() < 0.44
            ) {
              floorRipples.push(createFloorRipple(drop.x, floorY, 0));
              if (rainSplashes.length < 72 && Math.random() < 0.5) {
                rainSplashes.push({
                  x: drop.x,
                  y: floorY - 0.8,
                  vx: (Math.random() - 0.5) * 1.5,
                  vy: -(1.05 + Math.random() * 1.25),
                  radius: 0.85 + Math.random() * 0.65,
                  alpha: isDark ? 0.72 : 0.76,
                  life: 0,
                  maxLife: 0.2 + Math.random() * 0.1,
                });
              }
            }
            drop.x = Math.random() * (width * 1.24) - width * 0.06;
            drop.y = -20 - Math.random() * 70;
            drop.floorDepthNorm = Math.random();
            continue;
          }

          if (drop.x < -40) {
            drop.x = width + 20;
          }

          const dx = (drop.vx / drop.vy) * drop.len;
          const tailX = drop.x - dx;
          const tailY = drop.y - drop.len;
          const midX = tailX + dx * 0.54;
          const midY = tailY + drop.len * 0.54;
          ctx.lineWidth = drop.thickness;
          ctx.strokeStyle = isDark
            ? `rgba(186, 222, 255, ${(drop.alpha * 0.34).toFixed(3)})`
            : `rgba(116, 148, 184, ${(drop.alpha * 0.42).toFixed(3)})`;
          ctx.beginPath();
          ctx.moveTo(tailX, tailY);
          ctx.lineTo(midX, midY);
          ctx.stroke();

          ctx.strokeStyle = isDark
            ? `rgba(232, 244, 255, ${drop.alpha.toFixed(3)})`
            : `rgba(244, 250, 255, ${Math.min(0.88, drop.alpha * 1.16).toFixed(3)})`;
          ctx.beginPath();
          ctx.moveTo(midX, midY);
          ctx.lineTo(drop.x, drop.y);
          ctx.stroke();
        }

        // 3) Update & draw umbrella canopy & floor crown micro-splash droplets
        for (let i = rainSplashes.length - 1; i >= 0; i -= 1) {
          const sp = rainSplashes[i];
          sp.life += dt;
          if (sp.life >= sp.maxLife) {
            rainSplashes.splice(i, 1);
            continue;
          }
          sp.vy += 0.22 * frameScale;
          sp.x += sp.vx * frameScale;
          sp.y += sp.vy * frameScale;
          const fade = 1 - sp.life / sp.maxLife;
          ctx.fillStyle = isDark
            ? `rgba(224, 242, 254, ${sp.alpha * fade})`
            : `rgba(248, 250, 252, ${sp.alpha * fade})`;
          ctx.beginPath();
          ctx.arc(sp.x, sp.y, sp.radius, 0, Math.PI * 2);
          ctx.fill();
        }

        // 4) Subtle perimeter glass condensation micro-beads with specular pinpoint highlight
        for (let i = 0; i < motes.length; i += 1) {
          const bead = motes[i];
          bead.y += bead.vy * frameScale * (0.35 + 0.65 * Math.max(0, Math.sin(elapsedSec * 0.9 + bead.phase)));
          if (bead.y > height * 0.78) {
            bead.y = Math.random() * (height * 0.14);
          }
          ctx.fillStyle = isDark
            ? `rgba(203, 228, 255, ${bead.alpha * 0.65})`
            : `rgba(255, 255, 255, ${bead.alpha * 0.78})`;
          ctx.beginPath();
          ctx.ellipse(bead.x, bead.y, bead.radius * 0.85, bead.radius * 1.15, 0, 0, Math.PI * 2);
          ctx.fill();

          ctx.fillStyle = `rgba(255, 255, 255, ${Math.min(0.95, bead.alpha * 1.15)})`;
          ctx.beginPath();
          ctx.arc(bead.x - bead.radius * 0.25, bead.y - bead.radius * 0.3, Math.max(0.45, bead.radius * 0.32), 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (activeWeather === 'wind') {
        ctx.lineCap = 'round';
        for (let i = 0; i < windRibbons.length; i += 1) {
          const rb = windRibbons[i];
          rb.x += rb.vx * frameScale;
          if (rb.x - rb.len > width + 40) {
            rb.x = -40;
            rb.y = height * (0.1 + Math.random() * 0.78);
          }
          const x0 = rb.x - rb.len;
          const y0 = rb.y + Math.sin(elapsedSec * 2 + rb.phase) * 6;
          const cx = rb.x - rb.len * 0.45;
          const cy = y0 + rb.curveAmp;
          const x1 = rb.x;
          const y1 = y0 + rb.curveAmp * 0.25;

          const grad = ctx.createLinearGradient(x0, y0, x1, y1);
          const strokeRgb = isDark ? '203, 213, 225' : '71, 85, 105';
          grad.addColorStop(0, `rgba(${strokeRgb}, 0)`);
          grad.addColorStop(0.5, `rgba(${strokeRgb}, ${rb.alpha})`);
          grad.addColorStop(1, `rgba(${strokeRgb}, 0)`);

          ctx.strokeStyle = grad;
          ctx.lineWidth = rb.thickness;
          ctx.beginPath();
          ctx.moveTo(x0, y0);
          ctx.quadraticCurveTo(cx, cy, x1, y1);
          ctx.stroke();
        }

        for (let i = 0; i < motes.length; i += 1) {
          const m = motes[i];
          m.x += m.vx * frameScale;
          m.y += (m.vy + Math.sin(elapsedSec * 3 + m.phase) * 0.4) * frameScale;
          if (m.x > width + 16) {
            m.x = -12;
            m.y = Math.random() * height;
          }
          ctx.fillStyle = isDark
            ? `rgba(226, 232, 240, ${m.alpha})`
            : `rgba(71, 85, 105, ${m.alpha})`;
          ctx.beginPath();
          ctx.ellipse(m.x, m.y, m.radius * 1.7, m.radius * 0.7, 0.22, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (activeWeather === 'heatwave') {
        // Warm solar flare halo in top-right corner
        const sunX = width * 0.88;
        const sunY = height * 0.08;
        const sunR = Math.min(width, height) * 0.46;
        const sunGrad = ctx.createRadialGradient(sunX, sunY, 4, sunX, sunY, sunR);
        sunGrad.addColorStop(
          0,
          isDark ? 'rgba(251, 191, 36, 0.24)' : 'rgba(245, 158, 11, 0.22)'
        );
        sunGrad.addColorStop(
          0.45,
          isDark ? 'rgba(251, 146, 60, 0.09)' : 'rgba(251, 146, 60, 0.09)'
        );
        sunGrad.addColorStop(1, 'rgba(251, 146, 60, 0)');
        ctx.fillStyle = sunGrad;
        ctx.fillRect(0, 0, width, height);

        // Rising heat-haze shimmer motes
        for (let i = 0; i < motes.length; i += 1) {
          const m = motes[i];
          m.y += m.vy * frameScale;
          m.x += Math.sin(elapsedSec * 2.6 + m.phase) * 0.55 * frameScale;
          if (m.y < -12) {
            m.y = height + 10;
            m.x = Math.random() * width;
          }
          const pulse = 0.55 + 0.45 * Math.sin(elapsedSec * 3.1 + m.phase);
          ctx.fillStyle = isDark
            ? `rgba(253, 224, 71, ${m.alpha * pulse})`
            : `rgba(217, 119, 6, ${m.alpha * pulse})`;
          ctx.beginPath();
          ctx.arc(m.x, m.y, m.radius, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (activeWeather === 'cloudy') {
        // Soft drifting overcast mist bands
        for (let i = 0; i < motes.length; i += 1) {
          const m = motes[i];
          m.x += m.vx * frameScale;
          if (m.x - m.radius > width) {
            m.x = -m.radius;
          }
          const g = ctx.createRadialGradient(m.x, m.y, 4, m.x, m.y, m.radius);
          const rgb = isDark ? '148, 163, 184' : '100, 116, 139';
          g.addColorStop(0, `rgba(${rgb}, ${m.alpha})`);
          g.addColorStop(1, `rgba(${rgb}, 0)`);
          ctx.fillStyle = g;
          ctx.save();
          ctx.translate(m.x, m.y);
          ctx.scale(1.6, 0.42);
          ctx.beginPath();
          ctx.arc(0, 0, m.radius, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      } else if (activeWeather === 'clear' || activeWeather === 'forecast' || activeWeather === 'realtime') {
        // Galaxy Weather Live Time-of-Day Sky Illumination
        if (timeOfDay === 'night') {
          const moonX = width * 0.78;
          const moonY = height * 0.14;
          const moonHalo = ctx.createRadialGradient(
            moonX,
            moonY,
            3,
            moonX,
            moonY,
            Math.min(width, height) * 0.36
          );
          moonHalo.addColorStop(0, 'rgba(226, 232, 240, 0.24)');
          moonHalo.addColorStop(0.35, 'rgba(148, 163, 184, 0.08)');
          moonHalo.addColorStop(1, 'rgba(15, 23, 42, 0)');
          ctx.fillStyle = moonHalo;
          ctx.fillRect(0, 0, width, height);
        } else if (timeOfDay === 'sunset' || timeOfDay === 'sunrise') {
          const isSunset = timeOfDay === 'sunset';
          const horizonGrad = ctx.createRadialGradient(
            width * (isSunset ? 0.22 : 0.78),
            height * 0.36,
            8,
            width * (isSunset ? 0.22 : 0.78),
            height * 0.36,
            Math.min(width, height) * 0.68
          );
          horizonGrad.addColorStop(
            0,
            isSunset ? 'rgba(251, 146, 60, 0.24)' : 'rgba(251, 191, 166, 0.22)'
          );
          horizonGrad.addColorStop(
            0.48,
            isSunset ? 'rgba(244, 114, 182, 0.10)' : 'rgba(253, 224, 172, 0.09)'
          );
          horizonGrad.addColorStop(1, 'rgba(251, 146, 60, 0)');
          ctx.fillStyle = horizonGrad;
          ctx.fillRect(0, 0, width, height);
        } else {
          // Crisp bright daytime Galaxy weather sunbeams from top-right
          ctx.save();
          const beamAlpha = activeWeather === 'clear' ? 0.14 : 0.09;
          const beamGrad = ctx.createLinearGradient(width * 0.92, 0, width * 0.22, height * 0.74);
          beamGrad.addColorStop(
            0,
            isDark ? `rgba(253, 230, 138, ${beamAlpha})` : `rgba(255, 214, 102, ${beamAlpha + 0.03})`
          );
          beamGrad.addColorStop(1, 'rgba(253, 230, 138, 0)');
          ctx.fillStyle = beamGrad;
          ctx.beginPath();
          ctx.moveTo(width * 0.54, 0);
          ctx.lineTo(width, 0);
          ctx.lineTo(width, height * 0.48);
          ctx.lineTo(width * 0.16, height * 0.88);
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        }

        for (let i = 0; i < motes.length; i += 1) {
          const m = motes[i];
          m.x += m.vx * frameScale;
          m.y += m.vy * frameScale;
          if (m.y < -8) {
            m.y = height + 8;
            m.x = Math.random() * width;
          }
          if (m.x < -8) m.x = width + 8;
          if (m.x > width + 8) m.x = -8;
          const twinkle = 0.5 + 0.5 * Math.sin(elapsedSec * 2 + m.phase);
          ctx.fillStyle =
            timeOfDay === 'night'
              ? `rgba(226, 232, 240, ${m.alpha * 0.7 * twinkle})`
              : timeOfDay === 'sunset'
                ? `rgba(253, 186, 116, ${m.alpha * twinkle})`
                : isDark
                  ? `rgba(254, 240, 138, ${m.alpha * twinkle})`
                  : `rgba(217, 119, 6, ${m.alpha * 0.78 * twinkle})`;
          ctx.beginPath();
          ctx.arc(m.x, m.y, m.radius, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (activeWeather === 'mild') {
        // Soft warm-spring champagne skylight glow + gentle drifting blossom/breeze bokeh
        const springGlow = ctx.createRadialGradient(
          width * 0.76,
          height * 0.12,
          6,
          width * 0.76,
          height * 0.12,
          Math.min(width, height) * 0.54
        );
        springGlow.addColorStop(
          0,
          isDark ? 'rgba(254, 215, 170, 0.14)' : 'rgba(253, 186, 116, 0.14)'
        );
        springGlow.addColorStop(1, 'rgba(254, 215, 170, 0)');
        ctx.fillStyle = springGlow;
        ctx.fillRect(0, 0, width, height);

        for (let i = 0; i < motes.length; i += 1) {
          const m = motes[i];
          m.x += (m.vx + Math.sin(elapsedSec * 1.4 + m.phase) * 0.16) * frameScale;
          m.y += m.vy * frameScale;
          if (m.y < -10) {
            m.y = height + 10;
            m.x = Math.random() * width;
          }
          if (m.x > width + 10) m.x = -10;
          const pulse = 0.55 + 0.45 * Math.sin(elapsedSec * 1.8 + m.phase);
          ctx.fillStyle = isDark
            ? `rgba(255, 237, 213, ${m.alpha * pulse})`
            : `rgba(234, 88, 12, ${m.alpha * 0.58 * pulse})`;
          ctx.beginPath();
          ctx.ellipse(m.x, m.y, m.radius * 1.25, m.radius * 0.85, m.phase * 0.3, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Celestial twinkling night stars across the upper sky horizon (Galaxy Weather night effect)
      if (timeOfDay === 'night' && nightStars.length > 0) {
        for (let i = 0; i < nightStars.length; i += 1) {
          const st = nightStars[i];
          const twinkle = 0.45 + 0.55 * Math.sin(elapsedSec * 2.2 + st.phase);
          ctx.fillStyle = `rgba(241, 245, 249, ${(st.alpha * twinkle).toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(st.x, st.y, st.r, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      if (isAnimatedWeather) {
        rafId = window.requestAnimationFrame(renderFrame);
      }
    };

    let isVisibleInViewport = true;
    const syncPauseState = () => {
      const nextPaused = (typeof document !== 'undefined' && document.hidden) || !isVisibleInViewport;
      if (nextPaused) {
        isPaused = true;
        if (rafId) {
          window.cancelAnimationFrame(rafId);
          rafId = 0;
        }
      } else if (isPaused) {
        isPaused = false;
        lastTs = performance.now();
        if (isAnimatedWeather && !rafId) {
          rafId = window.requestAnimationFrame(renderFrame);
        }
      }
    };

    const handleVisibilityChange = () => {
      syncPauseState();
    };

    const intersectionObserver =
      typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver(
            (entries) => {
              const entry = entries[0];
              if (entry) {
                isVisibleInViewport = entry.isIntersecting;
                syncPauseState();
              }
            },
            { threshold: 0.01 }
          )
        : null;
    intersectionObserver?.observe(container);

    const resizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            syncCanvasSize();
            if (!isAnimatedWeather) {
              ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
              ctx.clearRect(0, 0, width, height);
            }
          })
        : null;
    resizeObserver?.observe(container);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    if (!isAnimatedWeather) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);
    } else if (!isPaused) {
      rafId = window.requestAnimationFrame(renderFrame);
    }

    return () => {
      if (rafId) {
        window.cancelAnimationFrame(rafId);
      }
      intersectionObserver?.disconnect();
      resizeObserver?.disconnect();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [activeWeather, isDark, timeOfDay, umbrellaCollisionEnabled, isIndoorStage]);

  const isRain = activeWeather === 'rain';

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      data-weather-overlay={activeWeather}
      data-weather-foreground={activeWeather}
      data-weather-tod={timeOfDay}
      data-indoor-lighting={isIndoorStage ? 'ivory-ambient' : undefined}
      data-studio-rain-layer={isRain ? 'true' : undefined}
      className={`weather-canvas-overlay weather-foreground-overlay studio-weather-foreground-overlay weather-fg-${activeWeather} tod-${timeOfDay} ${isIndoorStage ? 'is-indoor-stage' : ''} ${isRain ? 'studio-25d-rain-layer is-canvas-rain' : ''} ${className}`.trim()}
      style={{
        position: 'absolute',
        inset: 0,
        width: '100%',
        height: '100%',
        zIndex: 30,
        pointerEvents: 'none',
        overflow: 'hidden',
      }}
    >
      {isRain && (
        <div
          aria-hidden="true"
          data-weather-rain-tint="true"
          className="weather-canvas-rain-tint"
          style={{
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            zIndex: 30,
            pointerEvents: 'none',
            background: isDark ? 'rgba(8, 10, 14, 0.15)' : 'rgba(14, 16, 20, 0.11)',
          }}
        />
      )}
      {mountsCanvas && (
        <canvas
          ref={canvasRef}
          data-weather-foreground-canvas="true"
          data-weather-mode={activeWeather}
          className="weather-canvas-overlay-el weather-foreground-canvas-el studio-weather-foreground-canvas"
          style={{
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            zIndex: 31,
            pointerEvents: 'none',
            display: 'block',
            opacity: 0.76,
          }}
        />
      )}
    </div>
  );
});

export default WeatherCanvasOverlay;
