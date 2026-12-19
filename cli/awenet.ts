#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

interface CliConfig {
  url: string;
  token?: string;
}

const CONFIG_DIR = path.join(os.homedir(), ".awenet");
const CONFIG_PATH = path.join(CONFIG_DIR, "config.json");

function loadConfig(): CliConfig {
  let fileCfg: Partial<CliConfig> = {};
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      fileCfg = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8")) as Partial<CliConfig>;
    }
  } catch {
    fileCfg = {};
  }
  return {
    url: (process.env.AWENET_URL || fileCfg.url || "http://127.0.0.1:3000").replace(/\/+$/, ""),
    token: process.env.AWENET_TOKEN || fileCfg.token
  };
}

function saveConfig(cfg: CliConfig) {
  fs.mkdirSync(CONFIG_DIR, { recursive: true });
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2), { mode: 0o600 });
}

async function api(method: string, route: string, body?: unknown) {
  const cfg = loadConfig();
  const headers: Record<string, string> = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (cfg.token) headers.Authorization = `Bearer ${cfg.token}`;

  const res = await fetch(`${cfg.url}${route}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error(`HTTP ${res.status}: ${JSON.stringify(data)}`);
    process.exit(1);
  }
  return data;
}

function printHelp() {
  console.log(`AWENET CLI

Usage:
  npm run cli -- <command> [options]

Environment / Config:
  AWENET_URL    Backend base URL (default: http://127.0.0.1:3000)
  AWENET_TOKEN  Bearer session token (optional for public health check)

Commands:
  help                                     Show this help message
  health                                   Check backend & SQLite status
  status                                   Show server URL and config status
  config set-url <url>                     Save default AWENET backend URL
  config set-token <token>                 Save session token in ~/.awenet/config.json (0600)
  whoami                                   Show authenticated AWE-ID profile
  wallet                                   Show ONECOIN balance & ledger integrity
  nodes list                               List registered 2NODE nodes
  sites list                               List published .awe domains
  sites publish <domain> <title> <file>    Publish an HTML file to an .awe domain
  apps list                                List App Store packages
  files list                               List files in your vault
  files upload <path>                      Upload a local file to your vault
`);
}

async function main() {
  const args = process.argv.slice(2);
  const cmd = args[0] || "help";
  const sub = args[1];

  if (cmd === "help" || cmd === "-h" || cmd === "--help") {
    printHelp();
    return;
  }

  if (cmd === "status") {
    const cfg = loadConfig();
    console.log(`URL:   ${cfg.url}`);
    console.log(`Token: ${cfg.token ? "configured" : "not set"}`);
    console.log(`File:  ${CONFIG_PATH}`);
    return;
  }

  if (cmd === "config" && sub === "set-url" && args[2]) {
    const cfg = loadConfig();
    cfg.url = args[2].replace(/\/+$/, "");
    saveConfig(cfg);
    console.log(`Saved URL: ${cfg.url}`);
    return;
  }

  if (cmd === "config" && sub === "set-token" && args[2]) {
    const cfg = loadConfig();
    cfg.token = args[2];
    saveConfig(cfg);
    console.log("Saved session token to ~/.awenet/config.json (mode 0600).");
    return;
  }

  if (cmd === "health") {
    console.log(JSON.stringify(await api("GET", "/api/health"), null, 2));
    return;
  }

  if (cmd === "whoami") {
    console.log(JSON.stringify(await api("GET", "/api/auth/me"), null, 2));
    return;
  }

  if (cmd === "wallet") {
    const data = (await api("GET", "/api/wallet")) as {
      accountId: string;
      balance: number;
      integrity: { valid: boolean; checkedEntries: number };
    };
    console.log(`Account: ${data.accountId}`);
    console.log(`Balance: ${data.balance.toFixed(3)} ONECOIN`);
    console.log(`Ledger:  ${data.integrity.valid ? "VALID" : "INVALID"} (${data.integrity.checkedEntries} entries)`);
    return;
  }

  if (cmd === "nodes" && sub === "list") {
    console.log(JSON.stringify(await api("GET", "/api/nodes"), null, 2));
    return;
  }

  if (cmd === "sites" && sub === "list") {
    console.log(JSON.stringify(await api("GET", "/api/sites"), null, 2));
    return;
  }

  if (cmd === "sites" && sub === "publish" && args[2] && args[3] && args[4]) {
    const html = fs.readFileSync(args[4], "utf8");
    const res = await api("POST", "/api/sites", {
      domain: args[2],
      title: args[3],
      description: "Published via AWENET CLI",
      category: "Utility",
      html
    });
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  if (cmd === "apps" && sub === "list") {
    console.log(JSON.stringify(await api("GET", "/api/apps"), null, 2));
    return;
  }

  if (cmd === "files" && sub === "list") {
    console.log(JSON.stringify(await api("GET", "/api/files"), null, 2));
    return;
  }

  if (cmd === "files" && sub === "upload" && args[2]) {
    const filePath = path.resolve(args[2]);
    const data = fs.readFileSync(filePath);
    const res = await api("POST", "/api/files", {
      name: path.basename(filePath),
      mimeType: "application/octet-stream",
      contentBase64: data.toString("base64")
    });
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  console.error(`Unknown command: ${args.join(" ")}`);
  printHelp();
  process.exit(1);
}

main().catch(err => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
