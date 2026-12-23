import test from "node:test";
import assert from "node:assert/strict";
import {
  buildRegionalThemeCss,
  createDefaultGeoPolicy,
  findRegionDescriptor,
  matchesRegionBucket,
  resolveEffectiveGeoPolicy,
  SEASONAL_UI_PRESETS,
  type GeoPolicyRecord
} from "../src/core/geoControlEngine.ts";

test("geoControlEngine: resolves Country > Continent > Global precedence", () => {
  const globalPol = createDefaultGeoPolicy(findRegionDescriptor("GLOBAL")!);
  globalPol.uiTheme = { ...globalPol.uiTheme, presetId: "spring", particleEffect: "petals", greeting: "Global Spring" };

  const euPol = createDefaultGeoPolicy(findRegionDescriptor("EU")!);
  euPol.accessMode = "read_only";
  euPol.privileges.feeDiscountPct = 20;

  const amPol = createDefaultGeoPolicy(findRegionDescriptor("AM")!);
  amPol.accessMode = "privileged_vip";
  amPol.privileges = { feeDiscountPct: 50, rewardMultiplier: 2, priorityRelay: true, badgeLabel: "Yerevan VIP" };
  amPol.uiTheme = { ...amPol.uiTheme, presetId: "new_year", particleEffect: "snow", greeting: "Happy New Year AM" };

  const policies: GeoPolicyRecord[] = [globalPol, euPol, amPol];

  const amRes = resolveEffectiveGeoPolicy(policies, "AM", "AS");
  assert.equal(amRes.matchedPolicyCode, "AM");
  assert.equal(amRes.effective.accessMode, "privileged_vip");
  assert.equal(amRes.effective.privileges.feeDiscountPct, 50);
  assert.equal(amRes.effective.uiTheme.particleEffect, "snow");

  const deRes = resolveEffectiveGeoPolicy(policies, "DE", "EU");
  assert.equal(deRes.matchedPolicyCode, "EU");
  assert.equal(deRes.effective.accessMode, "read_only");
  assert.equal(deRes.effective.uiTheme.particleEffect, "petals"); // inherited from global since EU left default

  const brRes = resolveEffectiveGeoPolicy(policies, "BR", "SA");
  assert.equal(brRes.matchedPolicyCode, "GLOBAL");
  assert.equal(brRes.effective.uiTheme.greeting, "Global Spring");
});

test("geoControlEngine: matches node regionBucket strings accurately for countries and continents", () => {
  assert.equal(matchesRegionBucket("AM-Yerevan-01", "AM"), true);
  assert.equal(matchesRegionBucket("EU-Frankfurt", "EU"), true);
  assert.equal(matchesRegionBucket("Germany / Frankfurt", "DE"), true);
  assert.equal(matchesRegionBucket("US-Ashburn", "AM"), false);
  assert.equal(matchesRegionBucket("Tokyo-AP", "AS"), true);
});

test("geoControlEngine: seasonal presets and regional CSS generator produce valid scoped CSS", () => {
  const ny = SEASONAL_UI_PRESETS.find(p => p.id === "new_year");
  assert.ok(ny);
  assert.equal(ny.particleEffect, "snow");
  const css = buildRegionalThemeCss({
    presetId: ny.id,
    customName: ny.label,
    accentHex: ny.accentHex,
    tealHex: ny.tealHex,
    canvasBgHex: ny.canvasBgHex,
    surfaceBgHex: ny.surfaceBgHex,
    textHex: ny.textHex,
    particleEffect: ny.particleEffect,
    greeting: ny.greeting,
    customCss: ny.customCss
  });
  assert.ok(css.includes("--aw-accent: #F5C563"));
  assert.ok(css.includes(".aw-geo-ribbon"));
});
