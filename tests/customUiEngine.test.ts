import test from "node:test";
import assert from "node:assert/strict";
import {
  buildLocalUiCssBlock,
  customUiStorageKey,
  DEFAULT_CUSTOM_UI_CONFIG,
  isSafeUiQueryActive,
  MODULE_CATALOG,
  normalizeCustomUiConfig,
  renderInterpolatedShellHtml,
  sanitizeLocalCss,
  sanitizeLocalShellHtml
} from "../src/core/customUiEngine.ts";

test("customUiEngine: exposes full MODULE_CATALOG with unique IDs", () => {
  const ids = MODULE_CATALOG.map(m => m.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.includes("browser"));
  assert.ok(ids.includes("governance"));
  assert.ok(ids.includes("developer"));
});

test("customUiEngine: scopes storage key per AWE-ID cleanly", () => {
  assert.equal(customUiStorageKey("awe_12345"), "awenet.uiStudio.v1.awe_12345");
  assert.equal(customUiStorageKey(""), "awenet.uiStudio.v1.guest");
});

test("customUiEngine: sanitizes dangerous CSS & HTML script injections while keeping valid UI markup", () => {
  const dirtyCss = `@import url("http://evil.test"); body { background: red; } .x { behavior: expression(alert(1)); }`;
  const cleanCss = sanitizeLocalCss(dirtyCss);
  assert.ok(!/@import/i.test(cleanCss));
  assert.ok(!/expression\s*\(/i.test(cleanCss));
  assert.ok(cleanCss.includes("background: red"));

  const dirtyHtml = `<div onclick="alert(1)"><button data-aw-nav="browser">Home</button><script>steal()</script></div>`;
  const cleanHtml = sanitizeLocalShellHtml(dirtyHtml);
  assert.ok(!/<script/i.test(cleanHtml));
  assert.ok(!/onclick=/i.test(cleanHtml));
  assert.ok(cleanHtml.includes('data-aw-nav="browser"'));
});

test("customUiEngine: builds CSS block only when enabled and interpolates tokens safely", () => {
  assert.equal(buildLocalUiCssBlock(DEFAULT_CUSTOM_UI_CONFIG), "");
  const cfg = normalizeCustomUiConfig({
    enabled: true,
    layoutMode: "custom-code",
    accentHex: "#FFAA00",
    fontFamily: "mono",
    customCss: ".aw-box { border-width: 2px; }"
  });
  const css = buildLocalUiCssBlock(cfg);
  assert.ok(css.includes("#FFAA00"));
  assert.ok(css.includes("JetBrains Mono"));
  assert.ok(css.includes(".aw-box { border-width: 2px; }"));

  const rendered = renderInterpolatedShellHtml("<b>{{brand}}</b> <span>{{alias}}</span>", {
    brand: "<X>",
    alias: "Ararat",
    uid: "ararat33",
    balance: "99.0",
    activeModule: "browser"
  });
  assert.ok(rendered.includes("&lt;X&gt;"));
  assert.ok(rendered.includes("Ararat"));
});

test("customUiEngine: detects safe_ui bypass query param", () => {
  assert.equal(isSafeUiQueryActive("?safe_ui=1"), true);
  assert.equal(isSafeUiQueryActive("?foo=bar"), false);
});

test("crypto: inspectKeyfile handles BOM, base64 encoding, wrapped JSON, and plain JWK regardless of file name", async () => {
  const { inspectKeyfile, parseNetsklKeyfile } = await import("../src/core/crypto.ts");

  // 1. Plain JWK with BOM (like files exported on Windows or named .txt/.dat/.bak)
  const plainObj = {
    aweId: "awe_test1234567890abcdef1234",
    alias: "AraratFounder",
    algorithm: "Ed25519",
    publicKeyJwk: { kty: "OKP", crv: "Ed25519", x: "11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrGwHEndZsHr" },
    privateKeyJwk: { kty: "OKP", crv: "Ed25519", d: "nWGxne_9WmC6hEr0kuwsxERJxWl7MmkZcDusAxyuf2A", x: "11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrGwHEndZsHr" }
  };
  const withBom = "\uFEFF" + JSON.stringify(plainObj);
  const infoBom = inspectKeyfile(withBom);
  assert.equal(infoBom.kind, "plain");
  assert.equal(infoBom.encrypted, false);
  assert.equal(infoBom.aweId, "awe_test1234567890abcdef1234");

  // 2. Wrapped object: { identity: { ... } }
  const wrapped = JSON.stringify({ identity: plainObj });
  const infoWrapped = inspectKeyfile(wrapped);
  assert.equal(infoWrapped.kind, "plain");
  assert.equal(infoWrapped.encrypted, false);

  // 3. Base64-encoded file content (no JSON extensions)
  const b64 = Buffer.from(JSON.stringify(plainObj), "utf8").toString("base64");
  const infoB64 = inspectKeyfile(b64);
  assert.equal(infoB64.kind, "plain");
  assert.equal(infoB64.encrypted, false);

  // 4. Parse plain keyfile directly without password
  const parsed = await parseNetsklKeyfile(b64, "");
  assert.equal(parsed.aweId, "awe_test1234567890abcdef1234");
  assert.equal(parsed.alias, "AraratFounder");
});

