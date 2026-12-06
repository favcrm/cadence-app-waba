import { ApiError } from "@cadence/screen-ui";
import type { DisplayScope } from "../../bridge/scope";
import { serviceCall } from "../../bridge/services";

export const WABA_CHAT_MODES = ["off", "read_only", "mention", "assist", "auto"] as const;
export type WabaChatMode = (typeof WABA_CHAT_MODES)[number];
export type WabaRuleScope = "chat" | "channel" | "tag" | "default";

export interface WabaAiRule {
  ruleId: string;
  scope: WabaRuleScope;
  scopeKey: string;
  mode: WabaChatMode;
  label: string | null;
  mentionAliases: string[];
  updatedBy: string;
  updatedAt: number;
}

export interface WabaAiPause {
  conversationId: string;
  pausedUntilMs: number;
  reason: string;
  pausedBy: string;
  updatedAt: number;
}

export interface WabaAiControlState {
  viewerRole: "owner" | "member";
  rules: WabaAiRule[];
  pauses: WabaAiPause[];
}

export interface EffectiveChatMode {
  mode: WabaChatMode;
  source: "handoff" | "paused" | WabaRuleScope | "unconfigured";
  sourceLabel: string;
  rule: WabaAiRule | null;
  pause: WabaAiPause | null;
  remainingMinutes: number | null;
}

const MODE_RESTRICTIVENESS: Record<WabaChatMode, number> = {
  off: 0,
  read_only: 1,
  mention: 2,
  assist: 3,
  auto: 4,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function isMode(value: unknown): value is WabaChatMode {
  return typeof value === "string" && (WABA_CHAT_MODES as readonly string[]).includes(value);
}

function isRuleScope(value: unknown): value is WabaRuleScope {
  return value === "chat" || value === "channel" || value === "tag" || value === "default";
}

function parseRule(raw: unknown): WabaAiRule | null {
  if (!isRecord(raw)) return null;
  if (
    typeof raw.rule_id !== "string" ||
    !isRuleScope(raw.scope) ||
    typeof raw.scope_key !== "string" ||
    !isMode(raw.mode)
  ) {
    return null;
  }
  return {
    ruleId: raw.rule_id,
    scope: raw.scope,
    scopeKey: raw.scope_key,
    mode: raw.mode,
    label: typeof raw.label === "string" ? raw.label : null,
    mentionAliases: Array.isArray(raw.mention_aliases)
      ? raw.mention_aliases.filter((v): v is string => typeof v === "string")
      : [],
    updatedBy: typeof raw.updated_by === "string" ? raw.updated_by : "",
    updatedAt: typeof raw.updated_at === "number" ? raw.updated_at : 0,
  };
}

function parsePause(raw: unknown): WabaAiPause | null {
  if (!isRecord(raw)) return null;
  if (
    typeof raw.conversation_id !== "string" ||
    typeof raw.paused_until_ms !== "number"
  ) {
    return null;
  }
  return {
    conversationId: raw.conversation_id,
    pausedUntilMs: raw.paused_until_ms,
    reason: typeof raw.reason === "string" ? raw.reason : "manual_pause",
    pausedBy: typeof raw.paused_by === "string" ? raw.paused_by : "",
    updatedAt: typeof raw.updated_at === "number" ? raw.updated_at : 0,
  };
}

export function aiRulesSupported(actions: readonly string[] | undefined): boolean {
  return Array.isArray(actions) && actions.includes("whatsapp.ai_rules.list");
}

export function aiRulesEditable(actions: readonly string[] | undefined): boolean {
  return Array.isArray(actions) && actions.includes("whatsapp.ai_rules.upsert");
}

export function aiPauseSupported(actions: readonly string[] | undefined): boolean {
  return Array.isArray(actions) && actions.includes("whatsapp.ai_pause.set");
}

export function modeMeta(mode: WabaChatMode, zh: boolean): {
  label: string;
  shortLabel: string;
  hint: string;
  tone: "off" | "muted" | "warn" | "accent" | "good";
} {
  switch (mode) {
    case "off":
      return {
        label: zh ? "關閉" : "Off",
        shortLabel: zh ? "關閉" : "Off",
        hint: zh ? "AI 忽略傳入訊息，僅由人工回覆。" : "AI ignores incoming messages; human-only replies.",
        tone: "off",
      };
    case "read_only":
      return {
        label: zh ? "唯讀理解" : "Read-only",
        shortLabel: zh ? "唯讀" : "Read-only",
        hint: zh ? "只擷取內容及整理 CRM 紀錄，停用回覆或草稿工具。" : "Reads context & updates CRM only; reply & draft tools stay locked.",
        tone: "muted",
      };
    case "mention":
      return {
        label: zh ? "提及才喚醒" : "Mention",
        shortLabel: zh ? "提及" : "Mention",
        hint: zh ? "僅在回覆 AI 或出現 @agent / /ai 時啟動。" : "Wakes only when @mentioned, /ai prefixed, or replying to AI.",
        tone: "warn",
      };
    case "assist":
      return {
        label: zh ? "輔助草擬" : "Assist",
        shortLabel: zh ? "輔助" : "Assist",
        hint: zh ? "自動擬寫草稿供人工審閱（按 Tab 套用），不自動傳送。" : "Prepares ghost drafts for review (Tab to apply); never auto-sends.",
        tone: "accent",
      };
    case "auto":
      return {
        label: zh ? "自動回覆" : "Auto",
        shortLabel: zh ? "自動" : "Auto",
        hint: zh ? "AI 可在核准範圍內自動執行及回覆（人工發訊即暫停 30 分鐘）。" : "Autonomous replies within routine bounds; pauses 30m after human reply.",
        tone: "good",
      };
  }
}

export async function readAiControlState(scope: DisplayScope): Promise<WabaAiControlState> {
  const raw = await serviceCall<unknown>(scope, "whatsapp.ai_rules.list", {});
  if (!isRecord(raw)) throw new ApiError("Invalid AI rules response", 502);
  const rules = Array.isArray(raw.rules)
    ? raw.rules.map(parseRule).filter((r): r is WabaAiRule => r !== null)
    : [];
  const pauses = Array.isArray(raw.pauses)
    ? raw.pauses.map(parsePause).filter((p): p is WabaAiPause => p !== null)
    : [];
  return {
    viewerRole: raw.viewer_role === "owner" ? "owner" : "member",
    rules,
    pauses,
  };
}

export async function saveAiRule(
  scope: DisplayScope,
  input: {
    scope: WabaRuleScope;
    scopeKey?: string;
    mode: WabaChatMode;
    label?: string | null;
    mentionAliases?: string[];
  },
): Promise<WabaAiRule> {
  const raw = await serviceCall<unknown>(scope, "whatsapp.ai_rules.upsert", {
    scope: input.scope,
    ...(input.scope !== "default" && input.scopeKey ? { scope_key: input.scopeKey } : {}),
    mode: input.mode,
    ...(input.label !== undefined ? { label: input.label } : {}),
    ...(input.mentionAliases ? { mention_aliases: input.mentionAliases } : {}),
  });
  const parsed = isRecord(raw) ? parseRule(raw.rule) : null;
  if (!parsed) throw new ApiError("AI rule save could not be confirmed", 502);
  return parsed;
}

export async function removeAiRule(scope: DisplayScope, ruleId: string): Promise<void> {
  await serviceCall(scope, "whatsapp.ai_rules.delete", { rule_id: ruleId });
}

export async function updateChatAiPause(
  scope: DisplayScope,
  input: {
    conversationId: string;
    action: "pause" | "resume";
    durationMinutes?: number;
    reason?: string;
  },
): Promise<WabaAiPause | null> {
  const raw = await serviceCall<unknown>(scope, "whatsapp.ai_pause.set", {
    conversation_id: input.conversationId,
    action: input.action,
    ...(input.action === "pause" && input.durationMinutes ? { duration_minutes: input.durationMinutes } : {}),
    ...(input.reason ? { reason: input.reason } : {}),
  });
  if (!isRecord(raw)) throw new ApiError("AI pause update failed", 502);
  return raw.pause ? parsePause(raw.pause) : null;
}

export function resolveEffectiveChatMode(input: {
  conversationId: string;
  channelConnectionId?: string | null;
  contactTags?: readonly string[];
  handoffAt?: string | null;
  state: WabaAiControlState | null;
  fallbackCopilotMode: "copilot" | "human-only";
  zh: boolean;
  nowMs?: number;
}): EffectiveChatMode {
  const nowMs = input.nowMs ?? Date.now();
  const { zh, state } = input;
  const fallbackMode: WabaChatMode = input.fallbackCopilotMode === "human-only" ? "off" : "assist";

  if (input.handoffAt) {
    return {
      mode: "off",
      source: "handoff",
      sourceLabel: zh ? "人工接手對話中" : "Human takeover active",
      rule: null,
      pause: null,
      remainingMinutes: null,
    };
  }

  const pause = state?.pauses.find(p => p.conversationId === input.conversationId && p.pausedUntilMs > nowMs) ?? null;
  if (pause) {
    const mins = Math.max(1, Math.ceil((pause.pausedUntilMs - nowMs) / 60_000));
    return {
      mode: "off",
      source: "paused",
      sourceLabel: pause.reason === "knowledge_gap"
        ? (zh ? `缺少知識庫內容 · 已暫停 (${mins} 分鐘)` : `Waiting for human answer (knowledge gap · ${mins}m)`)
        : pause.reason === "human_reply"
        ? (zh ? `人工回覆後暫停 ${mins} 分鐘` : `Paused ${mins}m after human reply`)
        : (zh ? `已暫停 ${mins} 分鐘` : `Paused for ${mins}m`),
      rule: null,
      pause,
      remainingMinutes: mins,
    };
  }

  const rules = state?.rules ?? [];
  const chatRule = rules.find(r => r.scope === "chat" && r.scopeKey === input.conversationId) ?? null;
  if (chatRule) {
    return {
      mode: chatRule.mode,
      source: "chat",
      sourceLabel: zh ? "此對話自訂規則" : "Chat override",
      rule: chatRule,
      pause: null,
      remainingMinutes: null,
    };
  }

  const chan = input.channelConnectionId?.trim() || null;
  const channelRule = chan ? rules.find(r => r.scope === "channel" && r.scopeKey === chan) ?? null : null;
  if (channelRule) {
    return {
      mode: channelRule.mode,
      source: "channel",
      sourceLabel: channelRule.label ? (zh ? `頻道：${channelRule.label}` : `Channel: ${channelRule.label}`) : (zh ? "頻道預設" : "Channel rule"),
      rule: channelRule,
      pause: null,
      remainingMinutes: null,
    };
  }

  const tags = new Set((input.contactTags ?? []).map(t => t.trim().toLowerCase()).filter(Boolean));
  if (tags.size > 0) {
    const tagMatches = rules
      .filter(r => r.scope === "tag" && tags.has(r.scopeKey.toLowerCase()))
      .sort((a, b) => MODE_RESTRICTIVENESS[a.mode] - MODE_RESTRICTIVENESS[b.mode] || b.updatedAt - a.updatedAt);
    if (tagMatches[0]) {
      return {
        mode: tagMatches[0].mode,
        source: "tag",
        sourceLabel: zh ? `標籤：${tagMatches[0].scopeKey}` : `Tag: ${tagMatches[0].scopeKey}`,
        rule: tagMatches[0],
        pause: null,
        remainingMinutes: null,
      };
    }
  }

  const defaultRule = rules.find(r => r.scope === "default") ?? null;
  if (defaultRule) {
    return {
      mode: defaultRule.mode,
      source: "default",
      sourceLabel: zh ? "繼承工作區預設" : "Workspace default",
      rule: defaultRule,
      pause: null,
      remainingMinutes: null,
    };
  }

  return {
    mode: fallbackMode,
    source: "unconfigured",
    sourceLabel: zh ? "工作區預設" : "Workspace default",
    rule: null,
    pause: null,
    remainingMinutes: null,
  };
}
