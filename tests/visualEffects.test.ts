import assert from "node:assert/strict";
import test from "node:test";
import {
  buildVideoFilterCss,
  classifyMediaFile,
  clampComfortSettings,
  computeAudioEnergyNormalized,
  getVideoFxPreset,
  sanitizeCallReaction
} from "../src/core/visualEffects.ts";

test("Video FX preset lookup and filter string clamping", () => {
  assert.equal(getVideoFxPreset("cinema_gold").id, "cinema_gold");
  assert.equal(getVideoFxPreset("nonexistent").id, "original");

  assert.equal(buildVideoFilterCss("original"), "none");
  const adjusted = buildVideoFilterCss("silver_noir", {
    brightness: 200, // clamped to +40
    contrast: -100, // clamped to -40
    blurPx: 50 // clamped to 16
  });
  assert.ok(adjusted.includes("grayscale(1)"));
  assert.ok(adjusted.includes("brightness(1.40)"));
  assert.ok(adjusted.includes("contrast(0.60)"));
  assert.ok(adjusted.includes("blur(16px)"));
});

test("Comfort surface settings clamping and defaults", () => {
  const defaults = clampComfortSettings(undefined);
  assert.equal(defaults.surfaceStyle, "liquid");
  assert.equal(defaults.motionLevel, "balanced");
  assert.equal(defaults.glassBlurPx, 22);

  const clamped = clampComfortSettings({
    surfaceStyle: "cinema",
    motionLevel: "minimal",
    glassBlurPx: 999,
    ambientMotes: false,
    cinemaGlow: false
  });
  assert.equal(clamped.surfaceStyle, "cinema");
  assert.equal(clamped.motionLevel, "minimal");
  assert.equal(clamped.glassBlurPx, 32);
  assert.equal(clamped.ambientMotes, false);
  assert.equal(clamped.cinemaGlow, false);
});

test("Media file classification and call reaction allowlist", () => {
  assert.equal(classifyMediaFile("clip.webm", "application/octet-stream"), "video");
  assert.equal(classifyMediaFile("promo.bin", "video/mp4"), "video");
  assert.equal(classifyMediaFile("voice.ogg", "audio/ogg"), "audio");
  assert.equal(classifyMediaFile("cover.png", "image/png"), "image");
  assert.equal(classifyMediaFile("contract.txt", "text/plain"), "other");

  assert.equal(sanitizeCallReaction("🔥"), "🔥");
  assert.equal(sanitizeCallReaction("<script>"), null);
  assert.equal(computeAudioEnergyNormalized(new Uint8Array([0, 0, 0])), 0);
  assert.ok(computeAudioEnergyNormalized(new Uint8Array([160, 160, 160])) >= 0.99);
});
