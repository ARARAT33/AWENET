#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

interface CliConfig {
  url: string;
  token?: string;
}

interface ParsedArgs {
  positional: string[];
  url?: string;
  token?: string;
  botToken?: string;
  json: boolean;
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
  fs.mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 });
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2), { mode: 0o600 });
}

function parseArgs(argv: string[]): ParsedArgs {
  const positional: string[] = [];
  let url: string | undefined;
  let token: string | undefined;
  let botToken: string | undefined;
  let json = false;

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--json") {
      json = true;
    } else if (a === "--url" && argv[i + 1]) {
      url = argv[++i].replace(/\/+$/, "");
    } else if (a.startsWith("--url=")) {
      url = a.slice(6).replace(/\/+$/, "");
    } else if (a === "--token" && argv[i + 1]) {
      token = argv[++i];
    } else if (a.startsWith("--token=")) {
      token = a.slice(8);
    } else if (a === "--bot-token" && argv[i + 1]) {
      botToken = argv[++i];
    } else if (a.startsWith("--bot-token=")) {
      botToken = a.slice(12);
    } else {
      positional.push(a);
    }
  }

  return { positional, url, token, botToken, json };
}

function output(data: unknown, asJson: boolean, humanText?: string) {
  if (asJson || !humanText) {
    console.log(JSON.stringify(data, null, 2));
  } else {
    console.log(humanText);
  }
}

async function api<T = unknown>(
  cfg: CliConfig,
  method: string,
  route: string,
  body?: unknown,
  extraHeaders?: Record<string, string>
): Promise<T> {
  const headers: Record<string, string> = { ...(extraHeaders || {}) };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (cfg.token && !headers.Authorization) headers.Authorization = `Bearer ${cfg.token}`;

  const res = await fetch(`${cfg.url}${route}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });

  const contentType = res.headers.get("content-type") || "";
  if (!res.ok) {
    const errPayload = contentType.includes("json")
      ? await res.json().catch(() => ({}))
      : { message: await res.text().catch(() => "") };
    console.error(`HTTP ${res.status} ${method} ${route}: ${JSON.stringify(errPayload)}`);
    process.exit(1);
  }

  if (contentType.includes("json")) {
    return (await res.json()) as T;
  }
  return (await res.text()) as unknown as T;
}

function printHelp() {
  console.log(`AWENET CLI v1.0 — Universal Network Command Interface

Usage:
  npm run cli -- <command> [subcommand] [args] [--url URL] [--token TOKEN] [--json]

Global Options:
  --url <url>          Target AWENET server (env: AWENET_URL, default: http://127.0.0.1:3000)
  --token <token>      Bearer session token (env: AWENET_TOKEN)
  --bot-token <token>  Bot API token for chat bot-send (env: AWENET_BOT_TOKEN)
  --json               Emit strict JSON output for scripts and CI/CD

Core & Diagnostics:
  help                                           Show this help
  status                                         Show active CLI configuration
  health                                         Check live backend health & schema version
  ice                                            Inspect dynamic WebRTC STUN/TURN ICE config
  config set-url <url>                           Persist default server URL
  config set-token <token>                       Persist session token (~/.awenet/config.json)
  config show                                    Show saved config (token masked)

Identity & Crypto:
  whoami | identity whoami                       Show authenticated AWE-ID profile
  identity register <alias> [uid]                Generate Ed25519 keypair, register & save token
  identity uid <newUid>                          Update your mutable @uid handle
  identity lookup <uid>                          Look up public identity by @uid

Federation (Live Multi-Node Sync):
  federation info                                Show local node manifest & SHA-256 digest
  federation peers                               List registered remote AWENET peer servers
  federation add <label> <url> [region]          Register a remote AWENET peer server
  federation sync <peerId>                       Sync manifest, schema & latency over HTTP/HTTPS
  federation remove <peerId>                     Remove a federation peer

2NODE Mesh Nodes, Hierarchical Groups & Sharing:
  nodes list                                     List registered mesh nodes
  nodes stats                                    Show aggregate node telemetry
  nodes register <name> <region> [capabilities]  Register a new node (comma-separated caps)
  nodes share <nodeId> <0-100> [mode]            Set network share % & public|hybrid|private mode
  nodes entitlements <nodeId>                    Inspect DNS/cache/security/Sign-with-AWE-ID entitlements
  nodes groups                                   List hierarchical node groups & recursive stats
  nodes group-create <name> [parentGroupId]      Create a node group (optionally nested)
  nodes group-add <groupId> <nodeId>             Add a node to a group
  nodes group-nest <groupId> <parentGroupId>     Nest a group inside a parent super-group

Wallet & Payments:
  wallet [balance]                               Show ONECOIN balance & ledger integrity
  wallet send <toAweId> <amount> [memo]          Send ONECOIN atomically
  payments fees                                  Show ONEBANK fee schedule (1-5%)
  payments intents                               List your payment intents
  payments verify <intentId>                     Verify payment intent status

Files & Distributed Vault:
  files list                                     List files in your distributed vault
  files upload <path>                            Upload local file across storage servers
  files download <fileId> <outPath>              Reconstruct & download a stored file
  files verify <fileId>                          Verify SHA-256 shard integrity on disk
  files share <fileId>                           Create a 24h expiring share link

Messenger & Bots:
  chat list                                      List your channels & DMs
  chat create <name>                             Create a new channel
  chat discover [query]                          Discover public channels & communities
  chat join <inviteCode>                         Join a channel using an invite code
  chat send <channelId> <text>                   Post a message to a channel
  chat polls <channelId>                         List polls in a channel
  chat bot-send <channelId> <text>               Send message using --bot-token

Developer Ecosystem, Backends & CI/CD:
  dev overview                                   Show developer workspace KPIs
  dev tools                                      List real developer tools catalog
  dev projects                                   List developer projects
  dev project-create <name> [runtime] [repoUrl]  Create a project entry
  dev services                                   List declarative backend services on network
  dev deploy-service <name> <slug> [type]        Deploy a backend API/site/bot/worker service
  dev invoke <serviceId> <METHOD> <path> [json]  Invoke a backend service route live
  dev kv <serviceId> [set <key> <val>]           Inspect or update backend service KV store
  dev bindings                                   List site-to-node / group bindings
  dev bind-site <domain> <node|group> <id>       Bind a site to a specific node or group
  dev keys                                       List active API keys (hashed server-side)
  dev key-create <label>                         Create a scoped API key
  dev openapi                                    Fetch OpenAPI 3.1 specification JSON
  dev workflows                                  List live .github/workflows pipelines

Admin Network Fabric (Founder only):
  admin fabric                                   Inspect fleet sharing, nested groups & backend services
  admin api-pulse                                Inspect live API telemetry, webhooks & bridges
  dev webhooks                                   List registered HMAC webhooks
  dev bridges                                    List event-to-target connection bridges
  dev bridge-trigger <bridgeId> [jsonPayload]    Trigger a connection bridge live
  dev telemetry                                  View live API latency & status metrics
  dev graph                                      Fetch relational topology graph JSON
  dev batch <q1,q2,...>                          Run unified multi-query batch API
  admin service-mod <id> <running|paused|stopped> Moderate a backend service status

Post-Quantum Security:
  pqc registry                                   Show FIPS 203/204/205 algorithm registry
  pqc self-test                                  Run live backend PQC self-test

Sites, Apps & Backups:
  sites list                                     List published AWENET domains
  sites resolve <domain>                         Resolve AWENET DNS record
  sites publish <domain> <title> <file>          Publish HTML file to .awe/.netx/etc.
  apps list                                      List App Store packages
  backup list                                    List SQLite snapshots (Founder only)
  backup create [label]                          Trigger VACUUM INTO backup (Founder only)
`);
}

async function main() {
  const parsed = parseArgs(process.argv.slice(2));
  const args = parsed.positional;
  const cmd = args[0] || "help";
  const sub = args[1];

  const baseCfg = loadConfig();
  const cfg: CliConfig = {
    url: parsed.url || baseCfg.url,
    token: parsed.token || baseCfg.token
  };

  if (cmd === "help" || cmd === "-h" || cmd === "--help") {
    printHelp();
    return;
  }

  if (cmd === "status" || (cmd === "config" && sub === "show")) {
    const info = {
      url: cfg.url,
      tokenConfigured: Boolean(cfg.token),
      configPath: CONFIG_PATH
    };
    output(info, parsed.json, `URL:   ${cfg.url}\nToken: ${cfg.token ? "configured" : "not set"}\nFile:  ${CONFIG_PATH}`);
    return;
  }

  if (cmd === "config" && sub === "set-url" && args[2]) {
    const next = { ...baseCfg, url: args[2].replace(/\/+$/, "") };
    saveConfig(next);
    output({ saved: true, url: next.url }, parsed.json, `Saved URL: ${next.url}`);
    return;
  }

  if (cmd === "config" && sub === "set-token" && args[2]) {
    const next = { ...baseCfg, token: args[2] };
    saveConfig(next);
    output({ saved: true }, parsed.json, `Saved session token to ${CONFIG_PATH} (mode 0600).`);
    return;
  }

  if (cmd === "health") {
    output(await api(cfg, "GET", "/api/health"), parsed.json);
    return;
  }

  if (cmd === "ice") {
    output(await api(cfg, "GET", "/api/webrtc/ice-servers"), parsed.json);
    return;
  }

  // Identity
  if (cmd === "whoami" || (cmd === "identity" && sub === "whoami")) {
    output(await api(cfg, "GET", "/api/auth/me"), parsed.json);
    return;
  }

  if (cmd === "identity" && sub === "register" && args[2]) {
    const alias = args[2];
    const desiredUid = args[3];
    const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
    const publicKeyJwk = publicKey.export({ format: "jwk" }) as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const k of Object.keys(publicKeyJwk).sort()) sorted[k] = publicKeyJwk[k];
    const hashHex = crypto.createHash("sha256").update(JSON.stringify(sorted)).digest("hex");
    const aweId = `awe_${hashHex.slice(0, 24)}`;

    const chal = await api<{ nonce: string; transcript: string }>(cfg, "POST", "/api/auth/challenge", {
      aweId,
      purpose: "register"
    });
    const sigBuf = crypto.sign(null, Buffer.from(chal.transcript, "utf8"), privateKey);
    const result = await api<{ token?: string; identity?: Record<string, unknown> }>(cfg, "POST", "/api/auth/register", {
      algorithm: "Ed25519",
      publicKeyJwk,
      alias,
      deviceLabel: "AWENET CLI",
      devicePlatform: `${process.platform}/${process.arch}`,
      nonce: chal.nonce,
      signature: sigBuf.toString("base64")
    });
    if (result.token) {
      saveConfig({ url: cfg.url, token: result.token });
      if (desiredUid) {
        const uidRes = await api<{ uid?: string }>({ url: cfg.url, token: result.token }, "PATCH", "/api/identities/uid", {
          uid: desiredUid
        });
        if (result.identity && uidRes.uid) result.identity.uid = uidRes.uid;
      }
    }
    output(result, parsed.json);
    return;
  }

  if (cmd === "identity" && sub === "uid" && args[2]) {
    output(await api(cfg, "PATCH", "/api/identities/uid", { uid: args[2] }), parsed.json);
    return;
  }

  if (cmd === "identity" && sub === "lookup" && args[2]) {
    output(await api(cfg, "GET", `/api/identities/by-uid/${encodeURIComponent(args[2])}`), parsed.json);
    return;
  }

  // Federation
  if (cmd === "federation") {
    if (!sub || sub === "info") {
      output(await api(cfg, "GET", "/api/federation/info"), parsed.json);
      return;
    }
    if (sub === "peers") {
      output(await api(cfg, "GET", "/api/federation/peers"), parsed.json);
      return;
    }
    if (sub === "add" && args[2] && args[3]) {
      output(
        await api(cfg, "POST", "/api/federation/peers", {
          label: args[2],
          peerUrl: args[3],
          region: args[4] || "global"
        }),
        parsed.json
      );
      return;
    }
    if (sub === "sync" && args[2]) {
      output(await api(cfg, "POST", `/api/federation/peers/${encodeURIComponent(args[2])}/sync`), parsed.json);
      return;
    }
    if (sub === "remove" && args[2]) {
      output(await api(cfg, "DELETE", `/api/federation/peers/${encodeURIComponent(args[2])}`), parsed.json);
      return;
    }
  }

  // Nodes
  if (cmd === "nodes") {
    if (!sub || sub === "list") {
      output(await api(cfg, "GET", "/api/nodes"), parsed.json);
      return;
    }
    if (sub === "stats") {
      output(await api(cfg, "GET", "/api/nodes/stats"), parsed.json);
      return;
    }
    if (sub === "register" && args[2]) {
      const region = args[3] || "global";
      const capabilities = args[4] ? args[4].split(",").map(s => s.trim()).filter(Boolean) : ["relay", "storage"];
      output(
        await api(cfg, "POST", "/api/nodes/register", { name: args[2], region, capabilities }),
        parsed.json
      );
      return;
    }
  }

  // Wallet
  if (cmd === "wallet") {
    if (!sub || sub === "balance") {
      const data = await api<{
        accountId: string;
        balance: number;
        integrity: { valid: boolean; checkedEntries: number };
      }>(cfg, "GET", "/api/wallet");
      output(
        data,
        parsed.json,
        `Account: ${data.accountId}\nBalance: ${data.balance.toFixed(3)} ONECOIN\nLedger:  ${
          data.integrity.valid ? "VALID" : "INVALID"
        } (${data.integrity.checkedEntries} entries)`
      );
      return;
    }
    if (sub === "send" && args[2] && args[3]) {
      const amount = Number(args[3]);
      if (!Number.isFinite(amount) || amount <= 0) {
        console.error("Amount must be a positive number.");
        process.exit(1);
      }
      output(
        await api(cfg, "POST", "/api/wallet/transfer", {
          toAweId: args[2],
          amount,
          memo: args.slice(4).join(" ") || "Sent via AWENET CLI"
        }),
        parsed.json
      );
      return;
    }
  }

  // Payments
  if (cmd === "payments") {
    if (sub === "fees") {
      output(await api(cfg, "GET", "/api/payments/fee-schedule"), parsed.json);
      return;
    }
    if (sub === "intents") {
      output(await api(cfg, "GET", "/api/payments/intents"), parsed.json);
      return;
    }
    if (sub === "verify" && args[2]) {
      output(await api(cfg, "POST", `/api/payments/intents/${encodeURIComponent(args[2])}/verify`), parsed.json);
      return;
    }
  }

  // Files
  if (cmd === "files") {
    if (!sub || sub === "list") {
      output(await api(cfg, "GET", "/api/files"), parsed.json);
      return;
    }
    if (sub === "upload" && args[2]) {
      const filePath = path.resolve(args[2]);
      const data = fs.readFileSync(filePath);
      output(
        await api(cfg, "POST", "/api/files", {
          name: path.basename(filePath),
          mimeType: "application/octet-stream",
          contentBase64: data.toString("base64")
        }),
        parsed.json
      );
      return;
    }
    if (sub === "download" && args[2] && args[3]) {
      const headers: Record<string, string> = {};
      if (cfg.token) headers.Authorization = `Bearer ${cfg.token}`;
      const res = await fetch(`${cfg.url}/api/files/${encodeURIComponent(args[2])}/download`, { headers });
      if (!res.ok) {
        console.error(`HTTP ${res.status} downloading file ${args[2]}`);
        process.exit(1);
      }
      const buf = Buffer.from(await res.arrayBuffer());
      const outPath = path.resolve(args[3]);
      fs.writeFileSync(outPath, buf);
      output({ downloaded: true, bytes: buf.length, path: outPath }, parsed.json, `Downloaded ${buf.length} bytes -> ${outPath}`);
      return;
    }
    if (sub === "verify" && args[2]) {
      output(await api(cfg, "POST", `/api/files/${encodeURIComponent(args[2])}/verify`), parsed.json);
      return;
    }
    if (sub === "share" && args[2]) {
      output(await api(cfg, "POST", `/api/files/${encodeURIComponent(args[2])}/share-link`, {}), parsed.json);
      return;
    }
  }

  // Messenger & Bots
  if (cmd === "chat") {
    if (!sub || sub === "list") {
      output(await api(cfg, "GET", "/api/channels"), parsed.json);
      return;
    }
    if (sub === "create" && args[2]) {
      output(await api(cfg, "POST", "/api/channels", { name: args.slice(2).join(" "), type: "channel" }), parsed.json);
      return;
    }
    if (sub === "discover") {
      const q = args[2] ? `?q=${encodeURIComponent(args.slice(2).join(" "))}` : "";
      output(await api(cfg, "GET", `/api/messenger/discover${q}`), parsed.json);
      return;
    }
    if (sub === "join" && args[2]) {
      output(await api(cfg, "POST", `/api/messenger/join/${encodeURIComponent(args[2])}`), parsed.json);
      return;
    }
    if (sub === "send" && args[2] && args[3]) {
      output(
        await api(cfg, "POST", `/api/channels/${encodeURIComponent(args[2])}/messages`, {
          content: args.slice(3).join(" ")
        }),
        parsed.json
      );
      return;
    }
    if (sub === "polls" && args[2]) {
      output(await api(cfg, "GET", `/api/messenger/channels/${encodeURIComponent(args[2])}/polls`), parsed.json);
      return;
    }
    if (sub === "bot-send" && args[2] && args[3]) {
      const botToken = parsed.botToken || process.env.AWENET_BOT_TOKEN || "";
      if (!botToken) {
        console.error("Provide --bot-token <token> or AWENET_BOT_TOKEN.");
        process.exit(1);
      }
      output(
        await api(
          cfg,
          "POST",
          "/api/bots/messages",
          { channelId: args[2], content: args.slice(3).join(" ") },
          { "X-AWENET-BOT-TOKEN": botToken }
        ),
        parsed.json
      );
      return;
    }
  }

  // Developer Ecosystem
  if (cmd === "dev") {
    if (!sub || sub === "overview") {
      output(await api(cfg, "GET", "/api/developer/overview"), parsed.json);
      return;
    }
    if (sub === "projects") {
      output(await api(cfg, "GET", "/api/developer/projects"), parsed.json);
      return;
    }
    if (sub === "project-create" && args[2]) {
      output(
        await api(cfg, "POST", "/api/developer/projects", {
          name: args[2],
          runtime: args[3] || "web",
          repoUrl: args[4] || ""
        }),
        parsed.json
      );
      return;
    }
    if (sub === "keys") {
      output(await api(cfg, "GET", "/api/developer/api-keys"), parsed.json);
      return;
    }
    if (sub === "key-create" && args[2]) {
      output(
        await api(cfg, "POST", "/api/developer/api-keys", {
          label: args.slice(2).join(" "),
          scopes: ["read", "write"]
        }),
        parsed.json
      );
      return;
    }
    if (sub === "openapi") {
      output(await api(cfg, "GET", "/api/developer/openapi.json"), parsed.json);
      return;
    }
    if (sub === "workflows") {
      output(await api(cfg, "GET", "/api/developer/workflows"), parsed.json);
      return;
    }
    if (sub === "tools") {
      output(await api(cfg, "GET", "/api/dev/tools"), parsed.json);
      return;
    }
    if (sub === "services") {
      output(await api(cfg, "GET", "/api/dev/services"), parsed.json);
      return;
    }
    if (sub === "deploy-service" && args[2] && args[3]) {
      output(
        await api(cfg, "POST", "/api/dev/services", {
          name: args[2],
          slug: args[3],
          serviceType: args[4] || "api"
        }),
        parsed.json
      );
      return;
    }
    if (sub === "invoke" && args[2]) {
      let body: Record<string, unknown> = {};
      if (args[5]) {
        try { body = JSON.parse(args[5]) as Record<string, unknown>; } catch { body = {}; }
      }
      output(
        await api(cfg, "POST", `/api/dev/services/${encodeURIComponent(args[2])}/invoke`, {
          method: (args[3] || "GET").toUpperCase(),
          path: args[4] || "/health",
          body
        }),
        parsed.json
      );
      return;
    }
    if (sub === "kv" && args[2]) {
      if (args[3] === "set" && args[4]) {
        output(
          await api(cfg, "PUT", `/api/dev/services/${encodeURIComponent(args[2])}/kv`, {
            key: args[4],
            value: args.slice(5).join(" ")
          }),
          parsed.json
        );
        return;
      }
      output(await api(cfg, "GET", `/api/dev/services/${encodeURIComponent(args[2])}/kv`), parsed.json);
      return;
    }
    if (sub === "bindings") {
      output(await api(cfg, "GET", "/api/sites/bindings"), parsed.json);
      return;
    }
    if (sub === "bind-site" && args[2] && args[3] && args[4]) {
      output(
        await api(cfg, "PUT", `/api/sites/${encodeURIComponent(args[2])}/binding`, {
          targetType: args[3],
          targetId: args[4]
        }),
        parsed.json
      );
      return;
    }
    if (sub === "webhooks") {
      output(await api(cfg, "GET", "/api/dev/webhooks"), parsed.json);
      return;
    }
    if (sub === "bridges") {
      output(await api(cfg, "GET", "/api/dev/bridges"), parsed.json);
      return;
    }
    if (sub === "bridge-trigger" && args[2]) {
      let payload: Record<string, unknown> = {};
      if (args[3]) {
        try {
          payload = JSON.parse(args[3]) as Record<string, unknown>;
        } catch {
          payload = { raw: args[3] };
        }
      }
      output(
        await api(cfg, "POST", `/api/dev/bridges/${encodeURIComponent(args[2])}/trigger`, { payload }),
        parsed.json
      );
      return;
    }
    if (sub === "telemetry") {
      output(await api(cfg, "GET", "/api/dev/telemetry"), parsed.json);
      return;
    }
    if (sub === "graph") {
      output(await api(cfg, "GET", "/api/v1/graph"), parsed.json);
      return;
    }
    if (sub === "batch" && args[2]) {
      const queries = args[2].split(",").map(s => s.trim()).filter(Boolean);
      output(await api(cfg, "POST", "/api/v1/batch", { queries }), parsed.json);
      return;
    }
  }

  // Node Groups & Sharing Split
  if (cmd === "nodes") {
    if (sub === "share" && args[2] && args[3] !== undefined) {
      output(
        await api(cfg, "PATCH", `/api/nodes/${encodeURIComponent(args[2])}/sharing`, {
          networkSharePercent: Number(args[3]),
          ...(args[4] ? { accessMode: args[4] } : {})
        }),
        parsed.json
      );
      return;
    }
    if (sub === "entitlements" && args[2]) {
      output(await api(cfg, "GET", `/api/nodes/${encodeURIComponent(args[2])}/entitlements`), parsed.json);
      return;
    }
    if (sub === "groups") {
      output(await api(cfg, "GET", "/api/nodes/groups"), parsed.json);
      return;
    }
    if (sub === "group-create" && args[2]) {
      output(
        await api(cfg, "POST", "/api/nodes/groups", {
          name: args[2],
          ...(args[3] ? { parentGroupId: args[3] } : {})
        }),
        parsed.json
      );
      return;
    }
    if (sub === "group-add" && args[2] && args[3]) {
      output(
        await api(cfg, "POST", `/api/nodes/groups/${encodeURIComponent(args[2])}/members`, {
          nodeId: args[3]
        }),
        parsed.json
      );
      return;
    }
    if (sub === "group-nest" && args[2] && args[3]) {
      output(
        await api(cfg, "PATCH", `/api/nodes/groups/${encodeURIComponent(args[2])}`, {
          parentGroupId: args[3]
        }),
        parsed.json
      );
      return;
    }
  }

  // Admin Network Fabric
  if (cmd === "admin") {
    if (sub === "fabric") {
      output(await api(cfg, "GET", "/api/admin/network-fabric"), parsed.json);
      return;
    }
    if (sub === "service-mod" && args[2] && args[3]) {
      output(
        await api(cfg, "POST", `/api/admin/services/${encodeURIComponent(args[2])}/moderate`, {
          status: args[3]
        }),
        parsed.json
      );
      return;
    }
    if (sub === "api-pulse") {
      output(await api(cfg, "GET", "/api/admin/api-pulse"), parsed.json);
      return;
    }
  }

  // Post-Quantum Security
  if (cmd === "pqc") {
    if (sub === "registry") {
      output(await api(cfg, "GET", "/api/pqc/registry"), parsed.json);
      return;
    }
    if (sub === "self-test") {
      output(await api(cfg, "POST", "/api/pqc/self-test"), parsed.json);
      return;
    }
  }

  // Sites & DNS
  if (cmd === "sites") {
    if (!sub || sub === "list") {
      output(await api(cfg, "GET", "/api/sites"), parsed.json);
      return;
    }
    if (sub === "resolve" && args[2]) {
      output(await api(cfg, "GET", `/api/dns/resolve/${encodeURIComponent(args[2])}`), parsed.json);
      return;
    }
    if (sub === "publish" && args[2] && args[3] && args[4]) {
      const html = fs.readFileSync(args[4], "utf8");
      output(
        await api(cfg, "POST", "/api/sites", {
          domain: args[2],
          title: args[3],
          description: "Published via AWENET CLI",
          category: "Utility",
          html
        }),
        parsed.json
      );
      return;
    }
  }

  if (cmd === "apps" && (!sub || sub === "list")) {
    output(await api(cfg, "GET", "/api/apps"), parsed.json);
    return;
  }

  // Founder Backups
  if (cmd === "backup") {
    if (!sub || sub === "list") {
      output(await api(cfg, "GET", "/api/admin/backups"), parsed.json);
      return;
    }
    if (sub === "create") {
      output(await api(cfg, "POST", "/api/admin/backups", { label: args[2] || "cli" }), parsed.json);
      return;
    }
  }

  console.error(`Unknown command: ${args.join(" ")}`);
  printHelp();
  process.exit(1);
}

main().catch(err => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
