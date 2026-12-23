import React, { useEffect, useRef } from "react";
import { useAwenet } from "../context/AwenetContext";
import type { RegionalParticleEffect } from "../core/geoControlEngine";

interface LightMote {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  rot: number;
  vrot: number;
  alpha: number;
  hue: "gold" | "teal" | "rose";
}

/**
 * Lightweight 30fps ambient & regional seasonal particle engine.
 * Renders soft motes normally, or snow / petals / leaves / frost / waterdrops / sparks / aurora
 * when Founder Admin assigns a seasonal or AI regional UI effect.
 */
export function AtmosphereCanvas() {
  const { surfaceStyle, comfortEffects, theme, activeGeoPolicy } = useAwenet();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const regionalEffect: RegionalParticleEffect =
    activeGeoPolicy?.effective?.uiTheme?.particleEffect || "none";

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
    const isFalling = ["snow", "petals", "leaves", "frost", "waterdrops"].includes(regionalEffect);
    const count = comfortEffects.motionLevel === "calm" ? 18 : regionalEffect !== "none" ? 34 : 24;
    const speedScale = comfortEffects.motionLevel === "calm" ? 0.25 : 0.48;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.25);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener("resize", resize);

    const motes: LightMote[] = Array.from({ length: count }, (_, idx) => ({
      x: ((idx * 173) % Math.max(320, width)) + 12,
      y: ((idx * 97) % Math.max(320, height)) + 12,
      vx: isFalling
        ? (((idx % 5) - 2) * 0.35) * speedScale
        : (((idx % 5) - 2) * 0.18 + 0.08) * speedScale,
      vy: isFalling
        ? (0.95 + (idx % 4) * 0.42) * speedScale
        : ((((idx + 2) % 5) - 2) * 0.16 - 0.06) * speedScale,
      r: regionalEffect === "leaves" || regionalEffect === "petals" ? 3.2 + (idx % 4) * 1.1 : 1.7 + (idx % 4) * 0.85,
      rot: (idx * 0.7) % (Math.PI * 2),
      vrot: (((idx % 3) - 1) * 0.03),
      alpha: regionalEffect !== "none" ? 0.35 + (idx % 4) * 0.1 : 0.18 + (idx % 4) * 0.08,
      hue: idx % 3 === 0 ? "gold" : idx % 3 === 1 ? "teal" : "rose"
    }));

    let lastFrame = 0;
    const frameIntervalMs = 33;

    const tick = (now: number) => {
      rafId = window.requestAnimationFrame(tick);
      if (document.hidden || now - lastFrame < frameIntervalMs) return;
      lastFrame = now;

      ctx.clearRect(0, 0, width, height);

      for (let i = 0; i < motes.length; i++) {
        const m = motes[i];
        m.x += m.vx + (isFalling ? Math.sin(now * 0.001 + i) * 0.18 : 0);
        m.y += m.vy;
        m.rot += m.vrot;
        if (m.x < -24) m.x = width + 24;
        if (m.x > width + 24) m.x = -24;
        if (m.y < -24) m.y = height + 24;
        if (m.y > height + 24) m.y = -24;

        if (regionalEffect === "snow" || regionalEffect === "frost") {
          ctx.beginPath();
          ctx.arc(m.x, m.y, m.r, 0, Math.PI * 2);
          ctx.fillStyle =
            regionalEffect === "frost"
              ? `rgba(125, 211, 252, ${m.alpha})`
              : `rgba(248, 250, 252, ${m.alpha})`;
          ctx.fill();
        } else if (regionalEffect === "petals" || regionalEffect === "leaves") {
          ctx.save();
          ctx.translate(m.x, m.y);
          ctx.rotate(m.rot);
          ctx.beginPath();
          ctx.ellipse(0, 0, m.r * 1.35, m.r * 0.72, 0, 0, Math.PI * 2);
          ctx.fillStyle =
            regionalEffect === "petals"
              ? `rgba(244, 114, 182, ${m.alpha})`
              : m.hue === "gold"
                ? `rgba(245, 158, 11, ${m.alpha})`
                : `rgba(234, 88, 12, ${m.alpha})`;
          ctx.fill();
          ctx.restore();
        } else if (regionalEffect === "waterdrops") {
          ctx.beginPath();
          ctx.ellipse(m.x, m.y, m.r * 0.55, m.r * 1.4, 0, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(56, 189, 248, ${m.alpha})`;
          ctx.fill();
        } else {
          let color: string;
          if (regionalEffect === "sparks" || regionalEffect === "sunbeams") {
            color = `rgba(251, 191, 36, ${m.alpha})`;
          } else if (regionalEffect === "aurora") {
            color = m.hue === "teal" ? `rgba(34, 211, 238, ${m.alpha})` : `rgba(167, 139, 250, ${m.alpha})`;
          } else if (theme === "dark") {
            color =
              m.hue === "gold"
                ? `rgba(223, 192, 122, ${m.alpha})`
                : m.hue === "teal"
                  ? `rgba(78, 196, 159, ${m.alpha * 0.9})`
                  : `rgba(128, 174, 232, ${m.alpha * 0.85})`;
          } else {
            color =
              m.hue === "gold"
                ? `rgba(180, 120, 62, ${m.alpha * 0.65})`
                : m.hue === "teal"
                  ? `rgba(29, 138, 104, ${m.alpha * 0.6})`
                  : `rgba(143, 79, 67, ${m.alpha * 0.62})`;
          }

          ctx.beginPath();
          ctx.arc(m.x, m.y, m.r, 0, Math.PI * 2);
          ctx.fillStyle = color;
          ctx.fill();
        }
      }
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", resize);
    };
  }, [active, comfortEffects.motionLevel, regionalEffect, theme]);

  if (!active) return null;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 h-full w-full opacity-85"
    />
  );
}
