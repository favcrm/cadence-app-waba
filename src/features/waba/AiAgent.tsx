import { useState } from "react";
import { Button, ErrorNotice, Field, Notice } from "@cadence/screen-ui";
import { useScope } from "../../bridge/scope";
import {
  WABA_CHAT_MODES,
  modeMeta,
  type WabaAiControlState,
  type WabaChatMode,
  type WabaRuleScope,
} from "./aiRules";
import type { CopilotMode } from "./preferences";

export interface AiAgentProps {
  mode: CopilotMode;
  editable: boolean;
  busy: boolean;
  onMode: (m: CopilotMode) => void;
  rulesSupported?: boolean;
  canEditRules?: boolean;
  aiState?: WabaAiControlState | null;
  aiBusy?: boolean;
  aiError?: string | null;
  onRetryAi?: () => void;
  onSaveRule?: (input: {
    scope: WabaRuleScope;
    scopeKey?: string;
    mode: WabaChatMode;
    label?: string | null;
    mentionAliases?: string[];
  }) => Promise<unknown>;
  onDeleteRule?: (ruleId: string) => Promise<unknown>;
  onResumePause?: (conversationId: string) => Promise<unknown>;
}

/** The AI agent section: 5-mode Workspace Default, Channel defaults, Chat/Tag overrides & active pauses. */
export default function AiAgent({
  mode,
  editable,
  busy,
  onMode,
  rulesSupported = false,
  canEditRules = false,
  aiState = null,
  aiBusy = false,
  aiError = null,
  onRetryAi,
  onSaveRule,
  onDeleteRule,
  onResumePause,
}: AiAgentProps) {
  const zh = useScope()?.presentationLocale === "zh-TW";
  const [channelId, setChannelId] = useState("");
  const [channelLabel, setChannelLabel] = useState("");
  const [channelMode, setChannelMode] = useState<WabaChatMode>("read_only");
  const [overrideScope, setOverrideScope] = useState<"tag" | "chat">("tag");
  const [overrideKey, setOverrideKey] = useState("");
  const [overrideMode, setOverrideMode] = useState<WabaChatMode>("mention");
  const [overrideAliases, setOverrideAliases] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);

  if (!rulesSupported || !onSaveRule) {
    return (
      <section className="waba-page waba-settings" aria-labelledby="waba-ai-title">
        <header className="waba-head"><h1 id="waba-ai-title" tabIndex={-1}>{zh ? "AI 助理" : "AI agent"}</h1></header>
        <Field label={zh ? "回覆模式" : "Reply mode"} hint={mode === "copilot"
          ? (zh ? "助理可擬寫草稿，每次傳送仍須由你核准。" : "The assistant can draft replies. You still approve each send.")
          : (zh ? "隱藏助理草稿。由你撰寫及核准回覆。" : "Assistant drafts are hidden. You write and approve replies.")}>
          {c => <select {...c} className="field" value={mode} disabled={!editable || busy} onChange={e => onMode(e.currentTarget.value === "human-only" ? "human-only" : "copilot")}>
            <option value="copilot">{zh ? "助理草擬回覆" : "Copilot"}</option>
            <option value="human-only">{zh ? "只限人手回覆" : "Human-only"}</option>
          </select>}
        </Field>
        {busy ? <p className="waba-muted" role="status">{zh ? "正在儲存…" : "Saving…"}</p> : !editable &&
          <p className="waba-muted">{zh ? "只有工作區擁有人可更改模式。" : "Only a workspace owner can change the mode."}</p>}
      </section>
    );
  }

  const rules = aiState?.rules ?? [];
  const pauses = aiState?.pauses ?? [];
  const defaultRule = rules.find(r => r.scope === "default") ?? null;
  const activeDefaultMode: WabaChatMode = defaultRule?.mode ?? (mode === "human-only" ? "off" : "assist");
  const channelRules = rules.filter(r => r.scope === "channel");
  const overrideRules = rules.filter(r => r.scope === "tag" || r.scope === "chat");
  const ownerCanEdit = editable && canEditRules;
  const disabled = !ownerCanEdit || busy || aiBusy;

  async function selectWorkspaceDefault(nextMode: WabaChatMode) {
    if (disabled || !onSaveRule) return;
    setLocalError(null);
    try {
      await onSaveRule({ scope: "default", mode: nextMode });
      const targetCopilot: CopilotMode = nextMode === "off" ? "human-only" : "copilot";
      if (targetCopilot !== mode) onMode(targetCopilot);
    } catch (e) {
      setLocalError(e instanceof Error ? e.message : (zh ? "儲存預設模式失敗。" : "Failed to save default mode."));
    }
  }

  async function submitChannelRule(e: React.FormEvent) {
    e.preventDefault();
    if (disabled || !onSaveRule || !channelId.trim()) return;
    setLocalError(null);
    try {
      await onSaveRule({
        scope: "channel",
        scopeKey: channelId.trim(),
        mode: channelMode,
        ...(channelLabel.trim() ? { label: channelLabel.trim() } : { label: null }),
      });
      setChannelId("");
      setChannelLabel("");
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : (zh ? "新增頻道規則失敗。" : "Failed to save channel rule."));
    }
  }

  async function submitOverrideRule(e: React.FormEvent) {
    e.preventDefault();
    if (disabled || !onSaveRule || !overrideKey.trim()) return;
    setLocalError(null);
    const aliases = overrideMode === "mention"
      ? overrideAliases.split(",").map(s => s.trim()).filter(Boolean)
      : undefined;
    try {
      await onSaveRule({
        scope: overrideScope,
        scopeKey: overrideKey.trim(),
        mode: overrideMode,
        ...(aliases && aliases.length > 0 ? { mentionAliases: aliases } : {}),
      });
      setOverrideKey("");
      setOverrideAliases("");
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : (zh ? "新增規則失敗。" : "Failed to save override rule."));
    }
  }

  const activeMeta = modeMeta(activeDefaultMode, zh);

  return (
    <section className="waba-page waba-settings" aria-labelledby="waba-ai-title">
      <header className="waba-head">
        <div>
          <h1 id="waba-ai-title" tabIndex={-1}>{zh ? "Cadence AI 客服 (@whatsapp-cs)" : "Cadence AI (@whatsapp-cs)"}</h1>
          <p className="waba-muted">{zh ? "所有 WhatsApp AI 回覆與草稿均由工作區綁定的 @whatsapp-cs 專屬客服執行。優先順序：人工暫停 (30 分鐘) > 對話 > 頻道 > 標籤 > 工作區預設。" : "All WhatsApp AI drafts and replies run through your workspace @whatsapp-cs agent. Precedence: Human pause (30m) > Chat > Channel > Tag > Workspace default."}</p>
        </div>
      </header>

      {aiError && <ErrorNotice onRetry={onRetryAi}>{aiError}</ErrorNotice>}
      {localError && <ErrorNotice bare>{localError}</ErrorNotice>}

      <div className="waba-ai-card">
        <div className="waba-ai-card-head">
          <strong>{zh ? "工作區預設模式" : "Workspace default"}</strong>
          <span className="waba-ai-badge" data-tone={activeMeta.tone}>{activeMeta.label}</span>
        </div>
        <div className="waba-ai-ladder" role="radiogroup" aria-label={zh ? "工作區預設模式" : "Workspace default mode"}>
          {WABA_CHAT_MODES.map(m => {
            const info = modeMeta(m, zh);
            const selected = activeDefaultMode === m;
            return (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={selected}
                className="waba-ai-step"
                data-selected={selected ? "yes" : "no"}
                data-tone={info.tone}
                disabled={disabled}
                onClick={() => { void selectWorkspaceDefault(m); }}
              >
                <span>{info.shortLabel}</span>
              </button>
            );
          })}
        </div>
        <p className="waba-muted">{activeMeta.hint}</p>
        {!ownerCanEdit && <p className="waba-muted">{zh ? "只有工作區擁有人可修改 AI 規則；成員可檢視並在收件匣暫停個別對話。" : "Only a workspace owner can edit AI rules; members can view rules and pause/resume individual chats."}</p>}
      </div>

      <div className="waba-ai-card">
        <div className="waba-ai-card-head">
          <strong>{zh ? "頻道預設規則" : "Channel defaults"}</strong>
          <span className="waba-muted">{channelRules.length}</span>
        </div>
        {channelRules.length > 0 ? (
          <ul className="waba-ai-list">
            {channelRules.map(rule => {
              const info = modeMeta(rule.mode, zh);
              return (
                <li key={rule.ruleId} className="waba-ai-row">
                  <div className="waba-ai-row-meta">
                    <strong>{rule.label || rule.scopeKey}</strong>
                    {rule.label && <small className="waba-muted">{rule.scopeKey}</small>}
                  </div>
                  <div className="waba-ai-row-actions">
                    <span className="waba-ai-badge" data-tone={info.tone}>{info.shortLabel}</span>
                    {ownerCanEdit && onDeleteRule && (
                      <Button size="sm" variant="ghost" disabled={aiBusy} onClick={() => { void onDeleteRule(rule.ruleId); }}>{zh ? "移除" : "Remove"}</Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        ) : <p className="waba-muted">{zh ? "未設定特定頻道規則，所有號碼均套用工作區預設。" : "No channel overrides configured. All numbers inherit Workspace default."}</p>}
        {ownerCanEdit && (
          <form className="waba-ai-form" onSubmit={submitChannelRule}>
            <input className="field" placeholder={zh ? "頻道 ID / 電話號碼 ID" : "Channel / Phone ID"} value={channelId} disabled={disabled} onChange={e => setChannelId(e.currentTarget.value)} aria-label={zh ? "頻道 ID" : "Channel ID"} />
            <input className="field" placeholder={zh ? "名稱 (選填)" : "Label (optional)"} value={channelLabel} disabled={disabled} onChange={e => setChannelLabel(e.currentTarget.value)} aria-label={zh ? "頻道名稱" : "Channel label"} />
            <select className="field" value={channelMode} disabled={disabled} onChange={e => setChannelMode(e.currentTarget.value as WabaChatMode)} aria-label={zh ? "頻道模式" : "Channel mode"}>
              {WABA_CHAT_MODES.map(m => <option key={m} value={m}>{modeMeta(m, zh).label}</option>)}
            </select>
            <Button size="sm" type="submit" disabled={disabled || !channelId.trim()}>{zh ? "套用頻道規則" : "Save channel"}</Button>
          </form>
        )}
      </div>

      <div className="waba-ai-card">
        <div className="waba-ai-card-head">
          <strong>{zh ? "標籤與對話覆寫" : "Tag & chat overrides"}</strong>
          <span className="waba-muted">{overrideRules.length}</span>
        </div>
        {overrideRules.length > 0 ? (
          <ul className="waba-ai-list">
            {overrideRules.map(rule => {
              const info = modeMeta(rule.mode, zh);
              return (
                <li key={rule.ruleId} className="waba-ai-row">
                  <div className="waba-ai-row-meta">
                    <span><small className="waba-ai-scope">{rule.scope}</small> <strong>{rule.scopeKey}</strong></span>
                    {rule.mode === "mention" && rule.mentionAliases.length > 0 && <small className="waba-muted">{rule.mentionAliases.join(", ")}</small>}
                  </div>
                  <div className="waba-ai-row-actions">
                    <span className="waba-ai-badge" data-tone={info.tone}>{info.shortLabel}</span>
                    {ownerCanEdit && onDeleteRule && (
                      <Button size="sm" variant="ghost" disabled={aiBusy} onClick={() => { void onDeleteRule(rule.ruleId); }}>{zh ? "移除" : "Remove"}</Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        ) : <p className="waba-muted">{zh ? "未設定標籤或個別對話覆寫。" : "No tag or chat overrides configured."}</p>}
        {ownerCanEdit && (
          <form className="waba-ai-form" onSubmit={submitOverrideRule}>
            <select className="field" value={overrideScope} disabled={disabled} onChange={e => setOverrideScope(e.currentTarget.value === "chat" ? "chat" : "tag")} aria-label={zh ? "規則範圍" : "Rule scope"}>
              <option value="tag">{zh ? "標籤" : "Tag"}</option>
              <option value="chat">{zh ? "對話" : "Chat"}</option>
            </select>
            <input className="field" placeholder={overrideScope === "tag" ? (zh ? "例如 vip" : "e.g. vip") : (zh ? "對話 ID" : "Conversation ID")} value={overrideKey} disabled={disabled} onChange={e => setOverrideKey(e.currentTarget.value)} aria-label={zh ? "標籤或對話 ID" : "Tag or conversation ID"} />
            <select className="field" value={overrideMode} disabled={disabled} onChange={e => setOverrideMode(e.currentTarget.value as WabaChatMode)} aria-label={zh ? "覆寫模式" : "Override mode"}>
              {WABA_CHAT_MODES.map(m => <option key={m} value={m}>{modeMeta(m, zh).label}</option>)}
            </select>
            {overrideMode === "mention" && (
              <input className="field" placeholder={zh ? "自訂提及詞 (逗號分隔)" : "Aliases (comma-separated)"} value={overrideAliases} disabled={disabled} onChange={e => setOverrideAliases(e.currentTarget.value)} aria-label={zh ? "提及別名" : "Mention aliases"} />
            )}
            <Button size="sm" type="submit" disabled={disabled || !overrideKey.trim()}>{zh ? "新增規則" : "Add rule"}</Button>
          </form>
        )}
      </div>

      {pauses.length > 0 && (
        <div className="waba-ai-card">
          <div className="waba-ai-card-head">
            <strong>{zh ? "目前暫停中的對話" : "Active AI pauses"}</strong>
            <span className="waba-muted">{pauses.length}</span>
          </div>
          <ul className="waba-ai-list">
            {pauses.map(pause => {
              const mins = Math.max(1, Math.ceil((pause.pausedUntilMs - Date.now()) / 60_000));
              return (
                <li key={pause.conversationId} className="waba-ai-row">
                  <div className="waba-ai-row-meta">
                    <strong>{pause.conversationId}</strong>
                    <small className="waba-muted">
                      {pause.reason === "knowledge_gap"
                        ? (zh ? `待補充知識 · 剩餘約 ${mins} 分鐘` : `Knowledge gap · ~${mins}m left`)
                        : (zh ? `剩餘約 ${mins} 分鐘 (${pause.reason})` : `~${mins}m left (${pause.reason})`)}
                    </small>
                  </div>
                  <div className="waba-ai-row-actions">
                    {pause.reason === "knowledge_gap" && (
                      <span className="waba-ai-badge" data-tone="warn">{zh ? "待補充知識" : "Knowledge gap"}</span>
                    )}
                    {onResumePause && (
                      <Button size="sm" variant="ghost" disabled={aiBusy} onClick={() => { void onResumePause(pause.conversationId); }}>{zh ? "恢復 AI" : "Resume"}</Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {(busy || aiBusy) && <Notice>{zh ? "正在同步 AI 設定…" : "Updating AI settings…"}</Notice>}
    </section>
  );
}
