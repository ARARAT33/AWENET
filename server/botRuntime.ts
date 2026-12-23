import crypto from "node:crypto";
import { z } from "zod";
import { sha256Hex } from "./crypto.ts";
import type { AwenetDatabase } from "./db.ts";
import type { RealtimeHub } from "./ws.ts";

export type BotRuleTrigger = "command" | "contains" | "exact" | "regex" | "welcome";
export type BotRuleAction = "reply" | "poll" | "pin_reply" | "warn_delete" | "announce";

export interface BotRule {
  triggerType: BotRuleTrigger;
  pattern: string;
  action: BotRuleAction;
  response: string;
  pollOptions?: string[];
  description?: string;
}

export interface ParsedBotSpec {
  name?: string;
  handle?: string;
  description?: string;
  runtimeType: "manifest" | "awescript" | "webhook";
  commands: string[];
  rules: BotRule[];
  scriptFilename: string;
  scriptContent: string;
  scriptSha256: string;
}

const botRuleSchema = z.object({
  triggerType: z.enum(["command", "contains", "exact", "regex", "welcome"]),
  pattern: z.string().trim().min(1).max(120),
  action: z.enum(["reply", "poll", "pin_reply", "warn_delete", "announce"]).default("reply"),
  response: z.string().trim().min(1).max(1200),
  pollOptions: z.array(z.string().trim().min(1).max(80)).min(2).max(8).optional(),
  description: z.string().trim().max(120).optional()
});

const botManifestSchema = z.object({
  name: z.string().trim().min(2).max(60).optional(),
  handle: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9_]{3,32}$/)
    .optional(),
  description: z.string().trim().max(300).optional(),
  commands: z.array(z.string().trim().min(1).max(32)).max(30).optional(),
  rules: z.array(botRuleSchema).max(40).default([]),
  autoReplies: z
    .array(z.object({ trigger: z.string().trim().min(1).max(80), response: z.string().trim().min(1).max(800) }))
    .max(20)
    .optional()
});

/**
 * Rejects regex patterns prone to catastrophic backtracking (nested quantifiers).
 */
function isSafeRegexPattern(pattern: string): boolean {
  if (!pattern || pattern.length > 100) return false;
  if (/(\+|\*|\{[0-9,]+\})\s*\)(\+|\*|\{[0-9,]+\})/.test(pattern)) return false;
  if (/\([^)]*(\+|\*)[^)]*\)\s*(\+|\*)/.test(pattern)) return false;
  try {
    new RegExp(pattern, "i");
    return true;
  } catch {
    return false;
  }
}

/**
 * Parses a special uploaded bot file (.bot.json, .awe.bot, .json, .awescript, .js, .txt)
 * strictly as declarative data rules — NEVER executing arbitrary JS code.
 */
export function parseBotFile(filename: string, rawContent: string): ParsedBotSpec {
  const safeName = filename.trim().slice(0, 120) || "bot.bot.json";
  const content = rawContent.trim();
  if (!content) {
    throw new Error("Bot file is empty.");
  }
  if (content.length > 65536) {
    throw new Error("Bot file exceeds 64 KB limit.");
  }

  const lowerName = safeName.toLowerCase();
  const sha = sha256Hex(content);

  // 1. Structured JSON manifest (.bot.json, .awe.bot, .json, or content starting with '{')
  if (lowerName.endsWith(".json") || lowerName.endsWith(".awe.bot") || content.startsWith("{")) {
    let rawJson: unknown;
    try {
      rawJson = JSON.parse(content);
    } catch {
      throw new Error("Invalid JSON in bot manifest file.");
    }
    const parsed = botManifestSchema.safeParse(rawJson);
    if (!parsed.success) {
      throw new Error("Bot manifest failed validation. Include valid rules[] with triggerType, pattern, action, and response.");
    }
    const rules: BotRule[] = [];
    for (const r of parsed.data.rules) {
      if (r.triggerType === "regex" && !isSafeRegexPattern(r.pattern)) {
        throw new Error(`Unsafe or invalid regex pattern rejected: "${r.pattern}".`);
      }
      rules.push(r);
    }
    for (const ar of parsed.data.autoReplies || []) {
      rules.push({
        triggerType: ar.trigger.startsWith("/") ? "command" : "contains",
        pattern: ar.trigger,
        action: "reply",
        response: ar.response
      });
    }
    const derivedCommands = Array.from(
      new Set([
        ...(parsed.data.commands || []),
        ...rules.filter(r => r.triggerType === "command").map(r => r.pattern.split(/\s+/)[0])
      ])
    ).slice(0, 30);

    return {
      name: parsed.data.name,
      handle: parsed.data.handle,
      description: parsed.data.description,
      runtimeType: "manifest",
      commands: derivedCommands.length > 0 ? derivedCommands : ["/help", "/status"],
      rules,
      scriptFilename: safeName,
      scriptContent: content,
      scriptSha256: sha
    };
  }

  // 2. Declarative .awescript / .js / .txt rule parser (NO eval, NO Function, NO child_process!)
  const rules: BotRule[] = [];
  let botName: string | undefined;
  let botHandle: string | undefined;
  let botDesc: string | undefined;

  const lines = content.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith("//") || line.startsWith("#")) {
      const nameMeta = line.match(/^(?:\/\/|#)\s*@name\s+(.+)$/i);
      if (nameMeta) botName = nameMeta[1].trim().slice(0, 60);
      const handleMeta = line.match(/^(?:\/\/|#)\s*@handle\s+([a-z0-9_]{3,32})$/i);
      if (handleMeta) botHandle = handleMeta[1].toLowerCase();
      const descMeta = line.match(/^(?:\/\/|#)\s*@description\s+(.+)$/i);
      if (descMeta) botDesc = descMeta[1].trim().slice(0, 300);
      continue;
    }

    // on("/cmd", "Reply text") or command("/cmd", "Reply text")
    const cmdMatch = line.match(/^(?:on|command|cmd)\s*\(\s*["']([^"']{1,80})["']\s*,\s*["']([^"']{1,800})["']\s*\)\s*;?$/i);
    if (cmdMatch) {
      const pat = cmdMatch[1].trim();
      rules.push({
        triggerType: pat.startsWith("/") ? "command" : "contains",
        pattern: pat,
        action: "reply",
        response: cmdMatch[2]
      });
      continue;
    }

    // contains("word", "Reply text")
    const containsMatch = line.match(/^contains\s*\(\s*["']([^"']{1,80})["']\s*,\s*["']([^"']{1,800})["']\s*\)\s*;?$/i);
    if (containsMatch) {
      rules.push({
        triggerType: "contains",
        pattern: containsMatch[1].trim(),
        action: "reply",
        response: containsMatch[2]
      });
      continue;
    }

    // block("badword", "Warning text")
    const blockMatch = line.match(/^block\s*\(\s*["']([^"']{1,80})["']\s*,\s*["']([^"']{1,400})["']\s*\)\s*;?$/i);
    if (blockMatch) {
      rules.push({
        triggerType: "contains",
        pattern: blockMatch[1].trim(),
        action: "warn_delete",
        response: blockMatch[2]
      });
      continue;
    }

    // announce("/news", "Announcement text")
    const annMatch = line.match(/^(?:announce|pin)\s*\(\s*["']([^"']{1,80})["']\s*,\s*["']([^"']{1,800})["']\s*\)\s*;?$/i);
    if (annMatch) {
      rules.push({
        triggerType: annMatch[1].trim().startsWith("/") ? "command" : "exact",
        pattern: annMatch[1].trim(),
        action: "pin_reply",
        response: annMatch[2]
      });
      continue;
    }

    // poll("/vote", "Question?", ["Opt A", "Opt B"])
    const pollMatch = line.match(/^poll\s*\(\s*["']([^"']{1,80})["']\s*,\s*["']([^"']{2,200})["']\s*,\s*(\[[^\]]+\])\s*\)\s*;?$/i);
    if (pollMatch) {
      try {
        const opts = JSON.parse(pollMatch[3].replace(/'/g, '"')) as unknown;
        if (Array.isArray(opts) && opts.length >= 2 && opts.length <= 8) {
          rules.push({
            triggerType: "command",
            pattern: pollMatch[1].trim(),
            action: "poll",
            response: pollMatch[2].trim(),
            pollOptions: opts.map(o => String(o).trim().slice(0, 80)).filter(Boolean)
          });
        }
      } catch {
        // skip invalid poll line
      }
      continue;
    }

    // Shorthand: /ping => Pong from {{node}}!
    const arrowMatch = line.match(/^([/a-zA-Z0-9_\s-]{1,60})\s*=>\s*(.{1,800})$/);
    if (arrowMatch) {
      const pat = arrowMatch[1].trim();
      rules.push({
        triggerType: pat.startsWith("/") ? "command" : "contains",
        pattern: pat,
        action: "reply",
        response: arrowMatch[2].trim()
      });
    }
  }

  if (rules.length === 0) {
    throw new Error(
      "No valid declarative bot rules found. Use JSON (.bot.json / .awe.bot) or lines like: command(\"/ping\", \"Pong from {{node}}!\")"
    );
  }

  const commands = Array.from(
    new Set(rules.filter(r => r.triggerType === "command").map(r => r.pattern.split(/\s+/)[0]))
  ).slice(0, 30);

  return {
    name: botName,
    handle: botHandle,
    description: botDesc,
    runtimeType: "awescript",
    commands: commands.length > 0 ? commands : ["/help"],
    rules,
    scriptFilename: safeName,
    scriptContent: content,
    scriptSha256: sha
  };
}

export function interpolateBotTemplate(
  template: string,
  vars: {
    user: string;
    channel: string;
    args: string;
    node: string;
    members: number;
    messages: number;
    botHandle: string;
    status: string;
  }
): string {
  return template
    .replace(/\{\{\s*user\s*\}\}/gi, vars.user)
    .replace(/\{\{\s*channel\s*\}\}/gi, vars.channel)
    .replace(/\{\{\s*args\s*\}\}/gi, vars.args)
    .replace(/\{\{\s*node\s*\}\}/gi, vars.node)
    .replace(/\{\{\s*members\s*\}\}/gi, String(vars.members))
    .replace(/\{\{\s*messages\s*\}\}/gi, String(vars.messages))
    .replace(/\{\{\s*bot\s*\}\}/gi, `@${vars.botHandle}`)
    .replace(/\{\{\s*status\s*\}\}/gi, vars.status)
    .replace(/\{\{\s*time\s*\}\}/gi, new Date().toISOString().slice(11, 19) + " UTC");
}

function logBotRun(
  store: AwenetDatabase,
  params: {
    botId: string;
    channelId: string;
    nodeId: string;
    triggerText: string;
    actionSummary: string;
    status: "ok" | "blocked" | "failover" | "error";
    latencyMs: number;
  }
) {
  try {
    const id = `blog_${crypto.randomBytes(6).toString("hex")}`;
    store.db
      .prepare(
        `INSERT INTO bot_execution_logs(id, bot_id, channel_id, node_id, trigger_text, action_summary, status, latency_ms, created_at)
         VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        params.botId,
        params.channelId,
        params.nodeId || "local-mesh-relay",
        params.triggerText.slice(0, 240),
        params.actionSummary.slice(0, 300),
        params.status,
        Math.max(0, Math.round(params.latencyMs)),
        Date.now()
      );
  } catch {
    // non-fatal logging
  }
}

/**
 * Resolves the active online network server node assigned to a bot,
 * failing over automatically to the next healthy assigned node if the primary is offline.
 */
export function resolveActiveBotNode(
  store: AwenetDatabase,
  botRow: Record<string, unknown>,
  channelIdForLog = "system"
): { nodeId: string; nodeName: string; failedOver: boolean; onlineReplicaCount: number; assignedCount: number } {
  let targetIds: string[] = [];
  try {
    const parsed = JSON.parse(String(botRow.target_node_ids_json || "[]"));
    if (Array.isArray(parsed)) targetIds = parsed.map(String).filter(Boolean);
  } catch {
    targetIds = [];
  }

  const prevActive = String(botRow.active_node_id || "");
  let chosenId = "";
  let chosenName = "local-mesh-relay";
  let onlineCount = 0;

  if (targetIds.length > 0) {
    const placeholders = targetIds.map(() => "?").join(",");
    const nodes = store.db
      .prepare(
        `SELECT node_id, cluster_name, status FROM nodes WHERE node_id IN (${placeholders}) AND removed_at IS NULL`
      )
      .all(...targetIds) as Array<{ node_id: string; cluster_name: string; status: string }>;

    const onlineNodes = targetIds
      .map(id => nodes.find(n => n.node_id === id && n.status === "online"))
      .filter((n): n is { node_id: string; cluster_name: string; status: string } => Boolean(n));

    onlineCount = onlineNodes.length;
    if (onlineNodes.length > 0) {
      chosenId = onlineNodes[0].node_id;
      chosenName = `${onlineNodes[0].cluster_name} (${onlineNodes[0].node_id.slice(-6)})`;
    }
  } else {
    // Auto-select top healthy node if user hasn't pinned specific servers
    const topNode = store.db
      .prepare("SELECT node_id, cluster_name FROM nodes WHERE status = 'online' AND removed_at IS NULL ORDER BY reputation_score DESC LIMIT 1")
      .get() as { node_id: string; cluster_name: string } | undefined;
    if (topNode) {
      chosenId = topNode.node_id;
      chosenName = `${topNode.cluster_name} (${topNode.node_id.slice(-6)})`;
      onlineCount = 1;
    }
  }

  if (!chosenId) {
    chosenId = "local-mesh-relay";
    chosenName = "Local Mesh Relay (failover)";
  }

  const failedOver = Boolean(prevActive && prevActive !== chosenId && chosenId !== "local-mesh-relay") ||
    Boolean(prevActive && prevActive !== "local-mesh-relay" && chosenId === "local-mesh-relay");

  if (prevActive !== chosenId) {
    store.db
      .prepare("UPDATE chat_bots SET active_node_id = ?, last_heartbeat_at = ? WHERE id = ?")
      .run(chosenId, Date.now(), String(botRow.id));
    if (failedOver) {
      logBotRun(store, {
        botId: String(botRow.id),
        channelId: channelIdForLog,
        nodeId: chosenId,
        triggerText: `node_change:${prevActive}`,
        actionSummary: `Automatic failover from ${prevActive} to ${chosenName}`,
        status: "failover",
        latencyMs: 1
      });
    }
  } else {
    store.db
      .prepare("UPDATE chat_bots SET last_heartbeat_at = ? WHERE id = ?")
      .run(Date.now(), String(botRow.id));
  }

  return {
    nodeId: chosenId,
    nodeName: chosenName,
    failedOver,
    onlineReplicaCount: onlineCount,
    assignedCount: targetIds.length
  };
}

function getBotRules(botRow: Record<string, unknown>): BotRule[] {
  const out: BotRule[] = [];
  try {
    const parsed = JSON.parse(String(botRow.rules_json || "[]"));
    if (Array.isArray(parsed)) {
      for (const r of parsed) {
        const v = botRuleSchema.safeParse(r);
        if (v.success) out.push(v.data);
      }
    }
  } catch {
    // ignore
  }
  if (out.length === 0) {
    try {
      const legacy = JSON.parse(String(botRow.auto_replies_json || "[]"));
      if (Array.isArray(legacy)) {
        for (const item of legacy) {
          if (item && typeof item.trigger === "string" && typeof item.response === "string") {
            out.push({
              triggerType: item.trigger.startsWith("/") ? "command" : "contains",
              pattern: item.trigger,
              action: "reply",
              response: item.response
            });
          }
        }
      }
    } catch {
      // ignore
    }
  }
  return out;
}

export function matchBotRule(
  text: string,
  rules: BotRule[]
): { rule: BotRule; args: string } | null {
  const trimmed = text.trim();
  const lower = trimmed.toLowerCase();

  for (const rule of rules) {
    if (rule.triggerType === "command") {
      const cmd = rule.pattern.trim().toLowerCase();
      if (lower === cmd || lower.startsWith(`${cmd} `)) {
        return { rule, args: trimmed.slice(rule.pattern.trim().length).trim() };
      }
    } else if (rule.triggerType === "exact") {
      if (lower === rule.pattern.trim().toLowerCase()) {
        return { rule, args: "" };
      }
    } else if (rule.triggerType === "contains") {
      if (lower.includes(rule.pattern.trim().toLowerCase())) {
        return { rule, args: trimmed };
      }
    } else if (rule.triggerType === "regex") {
      if (isSafeRegexPattern(rule.pattern)) {
        try {
          const rx = new RegExp(rule.pattern, "i");
          const m = trimmed.match(rx);
          if (m) return { rule, args: m[1] || m[0] || "" };
        } catch {
          // skip
        }
      }
    }
  }
  return null;
}

function postBotSignedMessage(
  store: AwenetDatabase,
  hub: RealtimeHub,
  params: {
    botRow: Record<string, unknown>;
    channelId: string;
    text: string;
    nodeId: string;
    pin?: boolean;
  }
): { id: string; body: string } {
  const msgId = `msg_bot_${crypto.randomBytes(6).toString("hex")}`;
  const now = Date.now();
  const handle = String(params.botRow.handle);
  const fullBody = `[BOT @${handle} · ${params.nodeId.slice(-6)}] ${params.text}`;
  const botSig = `bot-hmac:${crypto
    .createHmac("sha256", String(params.botRow.webhook_secret))
    .update(`${msgId}|${params.channelId}|${fullBody}`)
    .digest("hex")}`;

  store.db
    .prepare(
      `INSERT INTO messages(id, channel_id, sender_id, body, encoding, signature, verified, created_at)
       VALUES(?, ?, ?, ?, 'signed-plain', ?, 1, ?)`
    )
    .run(msgId, params.channelId, String(params.botRow.owner_id), fullBody, botSig, now);

  if (params.pin) {
    store.db
      .prepare("UPDATE channel_settings SET pinned_message_id = ?, updated_at = ? WHERE channel_id = ?")
      .run(msgId, now, params.channelId);
    hub.broadcast("messenger:pinned", { channelId: params.channelId, messageId: msgId });
  }

  const ownerRow = store.db
    .prepare("SELECT alias FROM identities WHERE awe_id = ?")
    .get(String(params.botRow.owner_id)) as { alias: string } | undefined;

  hub.broadcast("message:created", {
    id: msgId,
    channelId: params.channelId,
    senderId: String(params.botRow.owner_id),
    senderAlias: `@${handle}`,
    body: fullBody,
    encoding: "signed-plain",
    signature: botSig,
    verified: true,
    isBot: true,
    botHandle: handle,
    botNodeId: params.nodeId,
    createdAt: now,
    ownerAlias: ownerRow?.alias || handle
  });

  return { id: msgId, body: fullBody };
}

/**
 * Evaluates all running bots installed in a channel whenever a message is sent.
 */
export function dispatchBotsForMessage(
  store: AwenetDatabase,
  hub: RealtimeHub,
  params: {
    channelId: string;
    messageId: string;
    senderAlias: string;
    text: string;
    isBotMessage?: boolean;
  }
): Array<{ botHandle: string; nodeId: string; action: string; reply: string }> {
  if (params.isBotMessage || params.text.startsWith("[BOT @")) return [];

  const chSettings = store.db
    .prepare("SELECT allow_bots FROM channel_settings WHERE channel_id = ?")
    .get(params.channelId) as { allow_bots?: number } | undefined;
  if (chSettings && Number(chSettings.allow_bots ?? 1) === 0) return [];

  const chRow = store.db.prepare("SELECT name FROM channels WHERE id = ?").get(params.channelId) as
    | { name: string }
    | undefined;
  const channelName = chRow?.name || params.channelId;

  const bots = store.db
    .prepare(
      `SELECT cb.* FROM chat_bots cb
       JOIN chat_bot_channels cbc ON cbc.bot_id = cb.id
       WHERE cbc.channel_id = ? AND cb.enabled = 1 AND COALESCE(cb.status, 'running') = 'running'`
    )
    .all(params.channelId) as Array<Record<string, unknown>>;

  if (bots.length === 0) return [];

  const membersCount = Number(
    (store.db.prepare("SELECT COUNT(*) AS c FROM channel_members WHERE channel_id = ?").get(params.channelId) as { c: number }).c
  );
  const msgCount = Number(
    (store.db.prepare("SELECT COUNT(*) AS c FROM messages WHERE channel_id = ? AND deleted_at IS NULL").get(params.channelId) as { c: number }).c
  );

  const outputs: Array<{ botHandle: string; nodeId: string; action: string; reply: string }> = [];

  for (const botRow of bots) {
    const startMs = Date.now();
    const rules = getBotRules(botRow);
    const botHandle = String(botRow.handle);
    const nodeInfo = resolveActiveBotNode(store, botRow, params.channelId);

    // Built-in /help & /status command support for every running bot
    const lowerText = params.text.trim().toLowerCase();
    let matched = matchBotRule(params.text, rules);
    if (!matched && (lowerText === `/help@${botHandle}` || (lowerText === "/help" && bots.length === 1))) {
      const cmds = JSON.parse(String(botRow.commands_json || "[]")) as string[];
      matched = {
        rule: {
          triggerType: "command",
          pattern: "/help",
          action: "reply",
          response: `Available commands: ${cmds.length > 0 ? cmds.join(", ") : "/status"} · Hosted on ${nodeInfo.nodeName}`
        },
        args: ""
      };
    } else if (!matched && (lowerText === `/status@${botHandle}` || (lowerText === "/status" && bots.length === 1))) {
      matched = {
        rule: {
          triggerType: "command",
          pattern: "/status",
          action: "reply",
          response: `Online on ${nodeInfo.nodeName} · ${nodeInfo.onlineReplicaCount}/${Math.max(1, nodeInfo.assignedCount)} replicas healthy · ${msgCount} messages in #${channelName}`
        },
        args: ""
      };
    }

    if (!matched) continue;

    const rendered = interpolateBotTemplate(matched.rule.response, {
      user: params.senderAlias,
      channel: channelName,
      args: matched.args,
      node: nodeInfo.nodeName,
      members: membersCount,
      messages: msgCount,
      botHandle,
      status: "running"
    });

    if (matched.rule.action === "warn_delete") {
      store.db.prepare("UPDATE messages SET deleted_at = ? WHERE id = ?").run(Date.now(), params.messageId);
      hub.broadcast("message:deleted", { id: params.messageId, channelId: params.channelId });
      postBotSignedMessage(store, hub, {
        botRow,
        channelId: params.channelId,
        text: `Moderation notice for ${params.senderAlias}: ${rendered}`,
        nodeId: nodeInfo.nodeId
      });
    } else if (matched.rule.action === "poll" && matched.rule.pollOptions && matched.rule.pollOptions.length >= 2) {
      const pollId = `poll_${crypto.randomBytes(6).toString("hex")}`;
      store.db
        .prepare(
          `INSERT INTO chat_polls(id, channel_id, created_by, question, options_json, multi_select, closed, created_at)
           VALUES(?, ?, ?, ?, ?, 0, 0, ?)`
        )
        .run(pollId, params.channelId, String(botRow.owner_id), rendered.slice(0, 240), JSON.stringify(matched.rule.pollOptions), Date.now());
      hub.broadcast("messenger:poll", { channelId: params.channelId, pollId });
      postBotSignedMessage(store, hub, {
        botRow,
        channelId: params.channelId,
        text: `Poll launched: "${rendered}" (${matched.rule.pollOptions.join(" / ")})`,
        nodeId: nodeInfo.nodeId
      });
    } else {
      postBotSignedMessage(store, hub, {
        botRow,
        channelId: params.channelId,
        text: rendered,
        nodeId: nodeInfo.nodeId,
        pin: matched.rule.action === "pin_reply"
      });
    }

    const latencyMs = Math.max(1, Date.now() - startMs);
    store.db
      .prepare("UPDATE chat_bots SET runs_count = COALESCE(runs_count, 0) + 1, last_heartbeat_at = ? WHERE id = ?")
      .run(Date.now(), String(botRow.id));

    logBotRun(store, {
      botId: String(botRow.id),
      channelId: params.channelId,
      nodeId: nodeInfo.nodeId,
      triggerText: params.text,
      actionSummary: `${matched.rule.action}: ${rendered.slice(0, 120)}`,
      status: matched.rule.action === "warn_delete" ? "blocked" : "ok",
      latencyMs
    });

    hub.broadcast("messenger:bot-run", {
      botId: String(botRow.id),
      botHandle,
      channelId: params.channelId,
      nodeId: nodeInfo.nodeId,
      action: matched.rule.action,
      latencyMs
    });

    outputs.push({ botHandle, nodeId: nodeInfo.nodeId, action: matched.rule.action, reply: rendered });
  }

  return outputs;
}

/**
 * Dry-runs a bot rule test directly on the bot's active network server node without needing external daemons.
 */
export function testBotCommand(
  store: AwenetDatabase,
  botRow: Record<string, unknown>,
  input: string,
  userAlias: string,
  channelName = "sandbox"
): { matched: boolean; reply: string; action: string; nodeId: string; nodeName: string; latencyMs: number } {
  const startMs = Date.now();
  const nodeInfo = resolveActiveBotNode(store, botRow, "sandbox");
  const rules = getBotRules(botRow);
  const botHandle = String(botRow.handle);
  const matched = matchBotRule(input, rules);

  if (!matched) {
    const cmds = JSON.parse(String(botRow.commands_json || "[]")) as string[];
    const lower = input.trim().toLowerCase();
    if (lower === "/status" || lower === "/help") {
      const reply =
        lower === "/help"
          ? `Commands: ${cmds.join(", ") || "/status"}`
          : `Healthy on ${nodeInfo.nodeName} (${nodeInfo.onlineReplicaCount}/${Math.max(1, nodeInfo.assignedCount)} online nodes)`;
      const latencyMs = Math.max(1, Date.now() - startMs);
      logBotRun(store, {
        botId: String(botRow.id),
        channelId: "sandbox",
        nodeId: nodeInfo.nodeId,
        triggerText: `[TEST] ${input}`,
        actionSummary: `reply: ${reply}`,
        status: "ok",
        latencyMs
      });
      return { matched: true, reply, action: "reply", nodeId: nodeInfo.nodeId, nodeName: nodeInfo.nodeName, latencyMs };
    }
    return {
      matched: false,
      reply: `No rule matched "${input}". Configured commands: ${cmds.join(", ") || "none"}`,
      action: "none",
      nodeId: nodeInfo.nodeId,
      nodeName: nodeInfo.nodeName,
      latencyMs: Math.max(1, Date.now() - startMs)
    };
  }

  const reply = interpolateBotTemplate(matched.rule.response, {
    user: userAlias,
    channel: channelName,
    args: matched.args,
    node: nodeInfo.nodeName,
    members: 1,
    messages: 0,
    botHandle,
    status: String(botRow.status || "running")
  });
  const latencyMs = Math.max(1, Date.now() - startMs);
  logBotRun(store, {
    botId: String(botRow.id),
    channelId: "sandbox",
    nodeId: nodeInfo.nodeId,
    triggerText: `[TEST] ${input}`,
    actionSummary: `${matched.rule.action}: ${reply.slice(0, 120)}`,
    status: matched.rule.action === "warn_delete" ? "blocked" : "ok",
    latencyMs
  });

  return {
    matched: true,
    reply,
    action: matched.rule.action,
    nodeId: nodeInfo.nodeId,
    nodeName: nodeInfo.nodeName,
    latencyMs
  };
}
