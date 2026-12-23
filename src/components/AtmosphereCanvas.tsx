import React, { useEffect, useRef } from "react";
import { useAwenet } from "../context/AwenetContext";
import { SEASONAL_UI_PRESETS, type RegionalParticleEffect } from "../core/geoControlEngine";

interface SeasonalParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  rot: number;
  vrot: number;
  alpha: number;
  phase: number;
  variant: number;
}

function drawSnowflake(ctx: CanvasRenderingContext2D, r: number, color: string, outlineColor: string) {
  ctx.save();
  ctx.lineCap = "round";
  ctx.strokeStyle = outlineColor;
  ctx.lineWidth = Math.max(1.2, r * 0.22);
  for (let arm = 0; arm < 6; arm++) {
    ctx.rotate(Math.PI / 3);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, -r);
    ctx.moveTo(0, -r * 0.56);
    ctx.lineTo(-r * 0.28, -r * 0.78);
    ctx.moveTo(0, -r * 0.56);
    ctx.lineTo(r * 0.28, -r * 0.78);
    ctx.stroke();
  }
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(0.85, r * 0.14);
  for (let arm = 0; arm < 6; arm++) {
    ctx.rotate(Math.PI / 3);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, -r);
    ctx.moveTo(0, -r * 0.56);
    ctx.lineTo(-r * 0.28, -r * 0.78);
    ctx.moveTo(0, -r * 0.56);
    ctx.lineTo(r * 0.28, -r * 0.78);
    ctx.stroke();
  }
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(0, 0, Math.max(1, r * 0.18), 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawSakuraPetal(ctx: CanvasRenderingContext2D, r: number, fill: string, stroke: string) {
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(0, r * 0.7);
  ctx.bezierCurveTo(-r * 0.95, r * 0.2, -r * 0.9, -r * 0.95, -r * 0.18, -r * 0.9);
  ctx.lineTo(0, -r * 0.58);
  ctx.lineTo(r * 0.18, -r * 0.9);
  ctx.bezierCurveTo(r * 0.9, -r * 0.95, r * 0.95, r * 0.2, 0, r * 0.7);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = stroke;
  ctx.lineWidth = 0.7;
  ctx.stroke();
  ctx.restore();
}

function drawAutumnLeaf(ctx: CanvasRenderingContext2D, r: number, fill: string, vein: string, maple: boolean) {
  ctx.save();
  ctx.beginPath();
  if (maple) {
    ctx.moveTo(0, -r * 1.15);
    ctx.lineTo(r * 0.26, -r * 0.45);
    ctx.lineTo(r * 0.88, -r * 0.55);
    ctx.lineTo(r * 0.52, r * 0.05);
    ctx.lineTo(r * 0.95, r * 0.25);
    ctx.lineTo(r * 0.35, r * 0.48);
    ctx.lineTo(r * 0.42, r * 0.72);
    ctx.lineTo(0, r * 0.56);
    ctx.lineTo(-r * 0.42, r * 0.72);
    ctx.lineTo(-r * 0.35, r * 0.48);
    ctx.lineTo(-r * 0.95, r * 0.25);
    ctx.lineTo(-r * 0.52, r * 0.05);
    ctx.lineTo(-r * 0.88, -r * 0.55);
    ctx.lineTo(-r * 0.26, -r * 0.45);
    ctx.closePath();
  } else {
    ctx.moveTo(0, -r * 1.1);
    ctx.quadraticCurveTo(r * 0.95, -r * 0.3, 0, r * 0.82);
    ctx.quadraticCurveTo(-r * 0.95, -r * 0.3, 0, -r * 1.1);
    ctx.closePath();
  }
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = vein;
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  ctx.moveTo(0, -r * 0.65);
  ctx.lineTo(0, r * 1.05);
  ctx.stroke();
  ctx.restore();
}

function drawFourPointStar(ctx: CanvasRenderingContext2D, r: number, color: string) {
  ctx.save();
  ctx.beginPath();
  const inner = r * 0.26;
  for (let i = 0; i < 8; i++) {
    const rad = i % 2 === 0 ? r : inner;
    const angle = (i * Math.PI) / 4;
    const px = Math.cos(angle) * rad;
    const py = Math.sin(angle) * rad;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();
}

function drawIceCrystal(ctx: CanvasRenderingContext2D, r: number, fill: string, stroke: string) {
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(0, -r * 1.15);
  ctx.lineTo(r * 0.62, 0);
  ctx.lineTo(0, r * 1.15);
  ctx.lineTo(-r * 0.62, 0);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = stroke;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();
}

function drawWaterdrop(ctx: CanvasRenderingContext2D, r: number, fill: string, stroke: string) {
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(0, -r * 1.15);
  ctx.bezierCurveTo(r * 0.85, -r * 0.1, r * 0.8, r * 0.95, 0, r * 0.95);
  ctx.bezierCurveTo(-r * 0.8, r * 0.95, -r * 0.85, -r * 0.1, 0, -r * 1.15);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = stroke;
  ctx.lineWidth = 0.7;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(-r * 0.22, r * 0.22, Math.max(0.8, r * 0.16), 0, Math.PI * 2);
  ctx.fillStyle = "rgba(255,255,255,0.75)";
  ctx.fill();
  ctx.restore();
}

/**
 * Rich, lightweight 30fps seasonal & ambient particle engine.
 * Renders crisp vector snowflakes, cherry blossom petals, maple leaves, holiday stars,
 * sunlit rays/bokeh, frost crystals, waterdrops, sparks, and opal aurora ribbons.
 */
export function AtmosphereCanvas() {
  const { surfaceStyle, comfortEffects, theme, activeGeoPolicy, appearance } = useAwenet();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const globalPreset =
    appearance.seasonalPreset && appearance.seasonalPreset !== "default"
      ? SEASONAL_UI_PRESETS.find(p => p.id === appearance.seasonalPreset)
      : undefined;

  const regionalEffect: RegionalParticleEffect =
    activeGeoPolicy?.effective?.uiTheme?.particleEffect &&
    activeGeoPolicy.effective.uiTheme.particleEffect !== "none"
      ? activeGeoPolicy.effective.uiTheme.particleEffect
      : globalPreset?.particleEffect || "none";
  const regionalPreset =
    activeGeoPolicy?.effective?.uiTheme?.presetId &&
    activeGeoPolicy.effective.uiTheme.presetId !== "default"
      ? activeGeoPolicy.effective.uiTheme.presetId
      : appearance.seasonalPreset || "default";
  const isNewYear = regionalEffect === "newyear" || regionalPreset === "new_year";

  const active =
    (surfaceStyle !== "solid" || regionalEffect !== "none") &&
    comfortEffects.ambientMotes &&
    comfortEffects.motionLevel !== "minimal";

  useEffect(() => {
    if (!active) return;
    if (typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      return;
    }

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let rafId = 0;
    let width = 0;
    let height = 0;
    const isFalling = ["snow", "newyear", "petals", "leaves", "frost", "waterdrops"].includes(regionalEffect);
    const isRising = regionalEffect === "sparks";
    const count = comfortEffects.motionLevel === "calm" ? 20 : regionalEffect !== "none" ? 42 : 22;
    const speedScale = comfortEffects.motionLevel === "calm" ? 0.3 : 0.6;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener("resize", resize);

    const particles: SeasonalParticle[] = Array.from({ length: count }, (_, idx) => ({
      x: ((idx * 179 + 37) % Math.max(320, width)),
      y: ((idx * 113 + 29) % Math.max(320, height)),
      vx: isFalling
        ? (((idx % 7) - 3) * 0.24) * speedScale
        : isRising
          ? (((idx % 5) - 2) * 0.16) * speedScale
          : (((idx % 5) - 2) * 0.2 + 0.08) * speedScale,
      vy: isFalling
        ? (0.9 + (idx % 5) * 0.34) * speedScale
        : isRising
          ? -(0.7 + (idx % 4) * 0.32) * speedScale
          : ((((idx + 2) % 5) - 2) * 0.14 - 0.05) * speedScale,
      size:
        regionalEffect === "leaves"
          ? 7.5 + (idx % 5) * 1.9
          : regionalEffect === "petals"
            ? 5.8 + (idx % 4) * 1.7
            : regionalEffect === "snow" || regionalEffect === "frost" || isNewYear
              ? 4.6 + (idx % 5) * 1.8
              : regionalEffect === "waterdrops"
                ? 4.4 + (idx % 4) * 1.4
                : 3.2 + (idx % 4) * 1.4,
      rot: (idx * 0.9) % (Math.PI * 2),
      vrot: ((idx % 2 === 0 ? 1 : -1) * (0.008 + (idx % 4) * 0.0045)),
      alpha: regionalEffect !== "none" ? 0.52 + (idx % 4) * 0.11 : 0.22 + (idx % 4) * 0.07,
      phase: idx * 1.37,
      variant: idx % 4
    }));

    let lastFrame = 0;
    const frameIntervalMs = 33;

    const tick = (now: number) => {
      rafId = window.requestAnimationFrame(tick);
      if (document.hidden || now - lastFrame < frameIntervalMs) return;
      lastFrame = now;
      const t = now * 0.001;

      ctx.clearRect(0, 0, width, height);

      // Ambient diagonal sunbeams for Summer
      if (regionalEffect === "sunbeams") {
        ctx.save();
        for (let b = 0; b < 4; b++) {
          const bx = width * (0.12 + b * 0.24) + Math.sin(t * 0.35 + b) * 40;
          const beamW = 120 + b * 24;
          const grad = ctx.createLinearGradient(bx, 0, bx + 180, height * 0.78);
          grad.addColorStop(0, "rgba(251, 191, 36, 0.16)");
          grad.addColorStop(0.55, "rgba(254, 240, 138, 0.07)");
          grad.addColorStop(1, "rgba(254, 240, 138, 0)");
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.moveTo(bx - beamW * 0.3, 0);
          ctx.lineTo(bx + beamW * 0.7, 0);
          ctx.lineTo(bx + beamW * 2.1, height);
          ctx.lineTo(bx + beamW * 0.55, height);
          ctx.closePath();
          ctx.fill();
        }
        ctx.restore();
      }

      // Soft drifting Opal Aurora ribbons
      if (regionalEffect === "aurora") {
        ctx.save();
        for (let band = 0; band < 3; band++) {
          const yBase = height * (0.16 + band * 0.12);
          ctx.beginPath();
          ctx.moveTo(0, yBase);
          for (let x = 0; x <= width; x += 60) {
            const y = yBase + Math.sin(x * 0.004 + t * 0.5 + band * 1.6) * 34;
            ctx.lineTo(x, y);
          }
          ctx.lineTo(width, yBase + 130);
          ctx.lineTo(0, yBase + 130);
          ctx.closePath();
          const grad = ctx.createLinearGradient(0, yBase - 30, 0, yBase + 130);
          const col = band === 0 ? "139, 92, 246" : band === 1 ? "6, 182, 212" : "244, 114, 182";
          grad.addColorStop(0, `rgba(${col}, 0)`);
          grad.addColorStop(0.45, `rgba(${col}, 0.09)`);
          grad.addColorStop(1, `rgba(${col}, 0)`);
          ctx.fillStyle = grad;
          ctx.fill();
        }
        ctx.restore();
      }

      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        p.x += p.vx + (isFalling ? Math.sin(t * 0.9 + p.phase) * 0.45 : Math.cos(t * 0.6 + p.phase) * 0.15);
        p.y += p.vy;
        p.rot += p.vrot;
        if (p.x < -30) p.x = width + 30;
        if (p.x > width + 30) p.x = -30;
        if (p.y < -30) p.y = height + 30;
        if (p.y > height + 30) p.y = -30;

        const twinkle = 0.72 + Math.sin(t * 2.4 + p.phase) * 0.28;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);

        if (isNewYear) {
          if (p.variant === 0) {
            drawFourPointStar(ctx, p.size * 1.15, `rgba(212, 155, 39, ${p.alpha * twinkle})`);
          } else if (p.variant === 1) {
            drawSnowflake(
              ctx,
              p.size * 1.15,
              `rgba(255, 255, 255, ${p.alpha})`,
              `rgba(56, 142, 210, ${p.alpha * 0.42})`
            );
          } else if (p.variant === 2) {
            drawFourPointStar(ctx, p.size * 0.85, `rgba(14, 143, 99, ${p.alpha * twinkle * 0.85})`);
          } else {
            ctx.fillStyle = `rgba(200, 45, 77, ${p.alpha * twinkle * 0.68})`;
            ctx.fillRect(-p.size * 0.45, -p.size * 0.22, p.size * 0.9, p.size * 0.44);
          }
        } else if (regionalEffect === "snow") {
          drawSnowflake(
            ctx,
            p.size * 1.1,
            `rgba(255, 255, 255, ${p.alpha * 0.95})`,
            `rgba(14, 116, 180, ${p.alpha * 0.42})`
          );
        } else if (regionalEffect === "frost") {
          if (p.variant === 0 || p.variant === 2) {
            drawSnowflake(
              ctx,
              p.size * 1.2,
              `rgba(240, 249, 255, ${p.alpha})`,
              `rgba(3, 105, 161, ${p.alpha * 0.48})`
            );
          } else {
            drawIceCrystal(
              ctx,
              p.size,
              `rgba(125, 211, 252, ${p.alpha * 0.52})`,
              `rgba(2, 132, 199, ${p.alpha * 0.62})`
            );
          }
        } else if (regionalEffect === "petals") {
          const fills = [
            `rgba(244, 114, 182, ${p.alpha * 0.78})`,
            `rgba(251, 182, 206, ${p.alpha * 0.88})`,
            `rgba(253, 216, 232, ${p.alpha * 0.9})`,
            `rgba(254, 240, 138, ${p.alpha * 0.75})`
          ];
          const strokes = [
            `rgba(190, 24, 93, ${p.alpha * 0.35})`,
            `rgba(219, 39, 119, ${p.alpha * 0.3})`,
            `rgba(236, 72, 153, ${p.alpha * 0.28})`,
            `rgba(202, 138, 4, ${p.alpha * 0.28})`
          ];
          if (p.variant === 3) {
            drawFourPointStar(ctx, p.size * 0.72, `rgba(217, 119, 6, ${p.alpha * twinkle * 0.55})`);
          } else {
            drawSakuraPetal(ctx, p.size, fills[p.variant], strokes[p.variant]);
          }
        } else if (regionalEffect === "leaves") {
          const palette = [
            ["#EA580C", "#7C2D12"],
            ["#D97706", "#78350F"],
            ["#DC2626", "#7F1D1D"],
            ["#EAB308", "#854D0E"]
          ];
          const [fillHex, veinHex] = palette[p.variant];
          ctx.globalAlpha = Math.min(0.85, p.alpha * 1.05);
          drawAutumnLeaf(ctx, p.size, fillHex, veinHex, p.variant !== 3);
        } else if (regionalEffect === "waterdrops") {
          drawWaterdrop(
            ctx,
            p.size,
            `rgba(14, 165, 233, ${p.alpha * 0.6})`,
            `rgba(2, 132, 199, ${p.alpha * 0.5})`
          );
        } else if (regionalEffect === "sunbeams") {
          const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, p.size * 2.2);
          glow.addColorStop(0, `rgba(245, 158, 11, ${p.alpha * twinkle * 0.55})`);
          glow.addColorStop(0.5, `rgba(253, 224, 71, ${p.alpha * twinkle * 0.22})`);
          glow.addColorStop(1, "rgba(253, 224, 71, 0)");
          ctx.fillStyle = glow;
          ctx.beginPath();
          ctx.arc(0, 0, p.size * 2.2, 0, Math.PI * 2);
          ctx.fill();
        } else if (regionalEffect === "sparks") {
          const c = p.variant % 2 === 0 ? `rgba(217, 119, 6, ${p.alpha * twinkle})` : `rgba(234, 88, 12, ${p.alpha * twinkle * 0.85})`;
          drawFourPointStar(ctx, p.size * 1.05, c);
        } else if (regionalEffect === "aurora") {
          const c =
            p.variant === 0
              ? `rgba(124, 58, 237, ${p.alpha * twinkle * 0.65})`
              : p.variant === 1
                ? `rgba(8, 145, 178, ${p.alpha * twinkle * 0.65})`
                : `rgba(219, 39, 119, ${p.alpha * twinkle * 0.5})`;
          drawFourPointStar(ctx, p.size * 0.9, c);
        } else {
          // Subtle default ambient motes
          const color =
            theme === "dark"
              ? p.variant === 0
                ? `rgba(223, 192, 122, ${p.alpha})`
                : p.variant === 1
                  ? `rgba(78, 196, 159, ${p.alpha * 0.9})`
                  : `rgba(128, 174, 232, ${p.alpha * 0.85})`
              : p.variant === 0
                ? `rgba(180, 120, 62, ${p.alpha * 0.55})`
                : p.variant === 1
                  ? `rgba(29, 138, 104, ${p.alpha * 0.5})`
                  : `rgba(143, 79, 67, ${p.alpha * 0.52})`;
          ctx.beginPath();
          ctx.arc(0, 0, p.size * 0.72, 0, Math.PI * 2);
          ctx.fillStyle = color;
          ctx.fill();
        }

        ctx.restore();
      }
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", resize);
    };
  }, [active, comfortEffects.motionLevel, isNewYear, regionalEffect, theme]);

  if (!active) return null;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 h-full w-full opacity-95"
    />
  );
}
