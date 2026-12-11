import { ApiError,Button,EmptyState,ErrorNotice,Loading,Notice } from "@cadence/screen-ui";
import { useCallback,useEffect,useLayoutEffect,useMemo,useRef,useState } from "react";
import { patchRoute } from "../../bridge/route";
import { findReadObservation,getScope,markUnreachable,routable,scopeError,useHostDirty,useScope } from "../../bridge/scope";
import type { Section } from "../../bridge/services";
import Broadcasts from "./Broadcasts";
import AiAgent from "./AiAgent";
import {
  aiPauseSupported,
  aiRulesEditable,
  aiRulesSupported,
  readAiControlState,
  removeAiRule,
  saveAiRule,
  updateChatAiPause,
  type WabaAiControlState,
  type WabaChatMode,
  type WabaRuleScope,
} from "./aiRules";
import Connection from "./Connection";
import { parsePreferencesReceipt,readPreferences,savePreferences,type Preferences,type Provider,type SavedPreferences } from "./preferences";
import Inbox, { type InboxQueue } from "./Inbox";
import Templates,{ type Recipient } from "./Templates";
import "./waba.css";

export default function WabaScreen() {
  const snapshot = useScope();
  // Keep a chosen recipient while moving between Templates and Inbox.
  const [recipient, setRecipient] = useState<Recipient | null>(null);
  const [saved, setSaved] = useState<SavedPreferences | null | undefined>(() => {
    const initial = getScope();
    if (!initial) return undefined;
    const obs = findReadObservation(initial.readObservations, "records.show", { record_id: "waba_settings" });
    return obs === undefined ? undefined : parsePreferencesReceipt(obs, initial.scope.installId) ?? undefined;
  });
  const [readError, setReadError] = useState(false);
  const [confirmedVisit, setConfirmedVisit] = useState(-1);
  const [saveError, setSaveError] = useState<"owner" | "uncertain" | null>(null);
  const [saving, setSaving] = useState(false);
  const saveInProgress = useRef(false);
  const [pick, setPick] = useState<Provider | null>(null);
  const provider = saved?.profile.provider;
  const routeProvider = snapshot?.route.params?.provider === "official" || snapshot?.route.params?.provider === "linked"
    ? snapshot.route.params.provider
    : undefined;
  const effectiveProvider = routeProvider ?? provider;
  const [frameDirty, setReplyDirty] = useState(false);
  const hostDirty = useHostDirty();
  const replyDirty = frameDirty || hostDirty;
  // The host re-pushes the scope every few seconds as a new object; pages key
  // their reads on this stable one, so a push never resets loaded data or forms.
  const installId = snapshot?.scope.installId, digest = snapshot?.digest;
  const installScope = useMemo(() => installId === undefined || digest === undefined ? null : { installId, digest }, [installId, digest]);
  const scope = useMemo(() => installScope && effectiveProvider ? { ...installScope, ...(effectiveProvider === "linked" ? { provider: "linked" as const } : {}) } : null, [installScope, effectiveProvider]);
  const [readVersion, setReadVersion] = useState(0);
  const refresh = useCallback(() => { setSaveError(null); setConfirmedVisit(-1); setReadVersion(n => n + 1); }, []);
  const section = snapshot?.route.section;
  const sectionVisit = useRef<{ section: Section | undefined; number: number }>({ section, number: 0 });
  if (sectionVisit.current.section !== section) sectionVisit.current = { section, number: sectionVisit.current.number + 1 };
  const visit = sectionVisit.current.number;
  const savedRef = useRef(saved);
  savedRef.current = saved;
  const replyDirtyRef = useRef(replyDirty);
  replyDirtyRef.current = replyDirty;
  const installScopeRef = useRef(installScope);
  installScopeRef.current = installScope;
  const sectionRef = useRef(section);
  sectionRef.current = section;
  const mountedRef = useRef(true);
  const quietSyncSeq = useRef(0);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);
  useEffect(() => {
    if (!installScope) return;
    let active = true;
    const seq = ++quietSyncSeq.current;
    const latest = getScope();
    const obs = readVersion === 0 && latest
      ? findReadObservation(latest.readObservations, "records.show", { record_id: "waba_settings" })
      : undefined;
    const hydrated = obs === undefined ? null : parsePreferencesReceipt(obs, installScope.installId);
    if (hydrated && savedRef.current === undefined) setSaved(hydrated);
    setReadError(false);
    void readPreferences(installScope).then(value => {
      if (!active || seq !== quietSyncSeq.current || saveInProgress.current || (section === "inbox" && replyDirtyRef.current)) return;
      savedRef.current = value;
      setSaved(prev => sameSavedPreferences(prev, value) ? prev : value);
      setConfirmedVisit(visit);
      setPick(null);
    }, () => {
      if (active && seq === quietSyncSeq.current && !saveInProgress.current) setReadError(true);
    });
    return () => { active = false; quietSyncSeq.current += 1; };
  }, [installScope, readVersion, section, visit]);
  type SavedPref = Awaited<ReturnType<typeof readPreferences>>;
  function sameSavedPreferences(a: SavedPref | undefined, b: SavedPref): boolean {
    if (a === b) return true;
    if (!a || !b) return false;
    return (
      a.revision === b.revision
      && a.profile.provider === b.profile.provider
      && a.profile.reply_mode === b.profile.reply_mode
    );
  }
  const syncPreferencesQuiet = useCallback(() => {
    const activeScope = installScopeRef.current;
    if (!activeScope || saveInProgress.current || replyDirtyRef.current || savedRef.current === undefined) return;
    const seq = ++quietSyncSeq.current;
    void readPreferences(activeScope).then(next => {
      if (!mountedRef.current || quietSyncSeq.current !== seq || saveInProgress.current || replyDirtyRef.current) return;
      if (installScopeRef.current !== activeScope || sectionRef.current !== "inbox") return;
      setConfirmedVisit(sectionVisit.current.number);
      setReadError(false);
      const prev = savedRef.current;
      if (prev === undefined || sameSavedPreferences(prev, next)) return;
      savedRef.current = next;
      setSaved(next);
      setPick(null);
    }, () => {
      if (mountedRef.current && quietSyncSeq.current === seq) setReadError(true);
    });
  }, []);
  useEffect(() => {
    if (section !== "inbox" || typeof document === "undefined") return;
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        syncPreferencesQuiet();
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => document.removeEventListener("visibilitychange", onVisibilityChange);
  }, [section, syncPreferencesQuiet]);
  // No host push within the window: say the host is unreachable instead of waiting forever.
  useEffect(() => { const t = setTimeout(markUnreachable, 15000); return () => clearTimeout(t); }, []);
  const routeFocus = useRef<Section | null>(null);
  const [returnError, setReturnError] = useState(false);
  const [navError, setNavError] = useState(false);
  const [localInboxId, setLocalInboxId] = useState<string | null>(null);
  const [aiState, setAiState] = useState<WabaAiControlState | null>(null);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiReadVersion, setAiReadVersion] = useState(0);
  const rulesEnabled = aiRulesSupported(snapshot?.actions);
  useEffect(() => {
    if (!installScope || !rulesEnabled) return;
    let active = true;
    setAiError(null);
    void readAiControlState(installScope).then(
      next => { if (active) setAiState(next); },
      err => { if (active) setAiError(err instanceof Error ? err.message : "Failed to load AI rules."); },
    );
    return () => { active = false; };
  }, [installScope, rulesEnabled, aiReadVersion]);
  useLayoutEffect(() => {
    if (routeFocus.current !== section) return;
    const heading = document.getElementById(section === "inbox" ? "waba-inbox-title"
      : section === "templates" ? "waba-templates-title"
      : section === "broadcasts" ? "waba-broadcasts-title"
      : "waba-provider-title");
    if (!heading) return;
    routeFocus.current = null;
    heading.focus();
  }, [section, confirmedVisit, effectiveProvider, readError]);
  useLayoutEffect(() => {
    if (section === "inbox" && effectiveProvider === "official" && localInboxId) setLocalInboxId(null);
  }, [section, effectiveProvider, localInboxId]);
  useEffect(() => {
    if (effectiveProvider !== "official") { setLocalInboxId(null); setRecipient(null); }
  }, [effectiveProvider]);
  if (!snapshot || !installScope) return scopeError() ? <ErrorNotice>{scopeError()}</ErrorNotice> : <Loading>Waiting for the verified WhatsApp mount…</Loading>;
  const { route, actions } = snapshot;
  const zh = snapshot.presentationLocale === "zh-TW";
  async function go(nextSection: Section, recordId: string | null = null) {
    routeFocus.current = nextSection;
    setNavError(false);
    try { await patchRoute({ section: nextSection, view: "list", record_id: recordId }); }
    catch (e) { routeFocus.current = null; throw e; }
  }
  async function openConversationFromTemplates(conversation: string) {
    setNavError(false);
    const id = routable(conversation) ? conversation : null;
    setLocalInboxId(id === null ? conversation : null);
    try { await go("inbox", id); }
    catch { setLocalInboxId(null); setNavError(true); }
  }
  // Display affordances only, derived from the host-granted actions (members
  // get the reads); the host independently refuses every write it did not grant.
  const can = (...verbs: string[]) => verbs.every(v => actions.includes(v));
  const canEdit = can("records.create", "records.update");
  const canEditAi = aiRulesEditable(actions);
  const canPauseAi = aiPauseSupported(actions);
  async function handleSaveAiRule(input: {
    scope: WabaRuleScope;
    scopeKey?: string;
    mode: WabaChatMode;
    label?: string | null;
    mentionAliases?: string[];
  }) {
    if (!installScope) return;
    setAiBusy(true);
    setAiError(null);
    try {
      const rule = await saveAiRule(installScope, input);
      setAiState(prev => {
        const base: WabaAiControlState = prev ?? { viewerRole: canEditAi ? "owner" : "member", rules: [], pauses: [] };
        const filtered = base.rules.filter(r => !(r.scope === rule.scope && r.scopeKey === rule.scopeKey));
        return { ...base, rules: [rule, ...filtered] };
      });
    } finally {
      setAiBusy(false);
    }
  }
  async function handleDeleteAiRule(ruleId: string) {
    if (!installScope) return;
    setAiBusy(true);
    setAiError(null);
    try {
      await removeAiRule(installScope, ruleId);
      setAiState(prev => prev ? { ...prev, rules: prev.rules.filter(r => r.ruleId !== ruleId) } : prev);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : "Failed to delete AI rule.");
      throw err;
    } finally {
      setAiBusy(false);
    }
  }
  async function handlePauseAiChat(conversationId: string, action: "pause" | "resume", durationMinutes = 30) {
    if (!installScope) return;
    setAiBusy(true);
    setAiError(null);
    try {
      const pause = await updateChatAiPause(installScope, {
        conversationId,
        action,
        ...(action === "pause" ? { durationMinutes, reason: "manual_pause" } : {}),
      });
      setAiState(prev => {
        const base: WabaAiControlState = prev ?? { viewerRole: canEditAi ? "owner" : "member", rules: [], pauses: [] };
        const filtered = base.pauses.filter(p => p.conversationId !== conversationId);
        return { ...base, pauses: pause ? [pause, ...filtered] : filtered };
      });
    } catch (err) {
      setAiError(err instanceof Error ? err.message : "Failed to update AI pause.");
      throw err;
    } finally {
      setAiBusy(false);
    }
  }
  async function apply(profile: Preferences) {
    if (!installScope || saved === undefined || replyDirty || saveInProgress.current || saveError || !canEdit) return;
    saveInProgress.current = true;
    quietSyncSeq.current++;
    setSaving(true);
    try {
      const next = await savePreferences(installScope, profile, saved?.revision ?? null);
      savedRef.current = next;
      setSaved(next);
      setConfirmedVisit(visit);
      setReadError(false);
      setPick(null);
    } catch (error) {
      setSaveError(error instanceof ApiError && error.code === "owner_required" ? "owner" : "uncertain");
    } finally {
      saveInProgress.current = false;
      setSaving(false);
      if (sectionVisit.current.number !== visit) setReadVersion(n => n + 1);
    }
  }
  const linked = effectiveProvider === "linked";
  const viewer = { canConnect: can("whatsapp.connect_session"), canReply: can("whatsapp.reply.prepare", "whatsapp.reply.send"), canTemplate: !linked && provider === "official" && confirmedVisit === visit && can("whatsapp.template.prepare", "whatsapp.template.send") };
  const rights = { draft: can("whatsapp.broadcast.draft"), estimate: can("whatsapp.broadcast.estimate"), test: can("whatsapp.broadcast.test.prepare", "whatsapp.broadcast.test.send"), send: can("whatsapp.broadcast.prepare", "whatsapp.broadcast.send"), stop: can("whatsapp.broadcast.stop") };
  const mode = saved?.profile.reply_mode ?? "copilot";
  // Parked assistant drafts apply to both Official and Linked inboxes when copilot mode is active;
  // chat brief/open and handoff controls remain Official-only.
  const showDrafts = mode === "copilot" && can("whatsapp.draft.show");
  const copilot = !linked && showDrafts;
  // When the host supports Cadence 5-mode AI control, Cadence is the single AI brain
  // (@whatsapp-cs + 5-mode + 30-min human auto-pause), so hide legacy FavCRM handoff
  // controls to avoid dual-AI confusion. Older hosts keep legacy handoff for compatibility.
  const handoff = rulesEnabled
    ? { set: false, release: false }
    : { set: !linked && can("whatsapp.handoff.set"), release: !linked && can("whatsapp.handoff.release") };
  const assist = { show: showDrafts, brief: copilot && can("chat.whatsapp.brief"), open: copilot && can("chat.whatsapp.open"), discard: showDrafts && can("whatsapp.draft.discard") };
  const routeParamId = route.params?.id?.trim() || null;
  const rawFilter = route.params?.filter;
  const routeParamFilter: InboxQueue | null = rawFilter === "all" || rawFilter === "unread" || rawFilter === "needs_reply" || rawFilter === "due" ? rawFilter : null;
  const hasRouteParams = !!(route.params && Object.keys(route.params).length > 0);
  const settings = route.section === "connection";
  const chosen = pick ?? provider;
  const saveNotice = saveError === "owner"
    ? <ErrorNotice bare>{zh ? "只有工作區擁有人可儲存設定。" : "Only a workspace owner can save these settings."}</ErrorNotice>
    : saveError && <ErrorNotice onRetry={refresh}>{zh ? "無法確認儲存結果，請重新讀取設定。" : "Couldn’t confirm the save. Reload the saved settings before trying again."}</ErrorNotice>;
  return <main className="app-outlet waba" key={`${installScope.installId}:${snapshot.digest}`}>
    {readError && (saved === undefined || route.section === "templates" || route.section === "broadcasts") ? <ErrorNotice onRetry={refresh}>{zh ? "無法讀取此安裝的 WhatsApp 設定。" : "Couldn’t read the WhatsApp settings for this installation."}</ErrorNotice>
    : saved === undefined || ((route.section === "templates" || route.section === "broadcasts") && confirmedVisit !== visit) ? <Loading>{zh ? "正在讀取 WhatsApp 設定…" : "Reading WhatsApp settings…"}</Loading>
    : settings ? <div className="waba-settings">
      <header className="waba-head"><h1>{zh ? "設定" : "Settings"}</h1></header>
      <div className="waba-connection-picker">
        <fieldset className="waba-provider" aria-describedby="waba-provider-hint" disabled={!canEdit || replyDirty || saving || !!saveError}>
          <legend id="waba-provider-title" tabIndex={-1}>{zh ? "收件匣連線" : "Inbox connection"}</legend>
          <label><input type="radio" name="waba-provider" value="official" checked={chosen === "official"} onChange={() => setPick("official")} /> {zh ? "官方 API (FavCRM)" : "Official API (FavCRM)"}</label>
          <label><input type="radio" name="waba-provider" value="linked" checked={chosen === "linked"} onChange={() => setPick("linked")} /> {zh ? "已連結裝置" : "Linked device"}</label>
        </fieldset>
        <p id="waba-provider-hint" className="waba-muted">{!canEdit
          ? (zh ? "只有工作區擁有人可設定連線。" : "Only a workspace owner can set the connection.")
          : replyDirty ? (zh ? "請先儲存或取消目前的修改。" : "Save or cancel your changes before changing the connection.")
          : (zh ? "此安裝每次只使用一個連線。儲存不會中斷任何連線。" : "This installation uses one connection at a time. Saving doesn’t disconnect either provider.")}</p>
        <div className="waba-head">
          {canEdit && <Button size="sm" variant="primary" loading={saving} disabled={!chosen || chosen === provider || replyDirty || !!saveError}
            onClick={() => { if (chosen) void apply({ provider: chosen, reply_mode: mode }); }}>{zh ? "儲存連線" : "Save connection"}</Button>}
          {scope && <Button size="sm" disabled={saving || chosen !== provider} onClick={() => { setReturnError(false); void go("inbox").catch(() => setReturnError(true)); }}>{zh ? "開啟收件匣" : "Open Inbox"}</Button>}
        </div>
        {saveNotice}
        {returnError && <ErrorNotice bare>{zh ? "無法開啟收件匣，請從側欄選取收件匣。" : "Couldn’t open the Inbox. Choose Inbox in the sidebar."}</ErrorNotice>}
      </div>
      {provider && <AiAgent
        mode={mode}
        editable={canEdit && !replyDirty && !saveError}
        busy={saving}
        onMode={reply_mode => { void apply({ provider, reply_mode }); }}
        rulesSupported={rulesEnabled}
        canEditRules={canEditAi}
        aiState={aiState}
        aiBusy={aiBusy}
        aiError={aiError}
        onRetryAi={() => setAiReadVersion(v => v + 1)}
        onSaveRule={handleSaveAiRule}
        onDeleteRule={handleDeleteAiRule}
        onResumePause={conversationId => handlePauseAiChat(conversationId, "resume")}
      />}
      {linked && <Notice>{zh ? "只供測試帳戶使用。服務異常中止時，可能會遺失傳入訊息。" : "Test accounts only. Incoming messages can be lost after a crash."}</Notice>}
      {scope && <Connection key={provider} scope={scope} canConnect={viewer.canConnect} />}
    </div> : !scope ? <EmptyState name="connection" title={zh ? "選擇 WhatsApp 連線" : "Choose a WhatsApp connection"}>{zh ? "請由工作區擁有人在設定中選取連線。" : "A workspace owner needs to choose a connection in Settings."} <Button size="sm" onClick={() => { setReturnError(false); void go("connection").catch(() => setReturnError(true)); }}>{zh ? "開啟設定" : "Open Settings"}</Button>{returnError && <p>{zh ? "請在側欄選取設定。" : "Choose Settings in the sidebar."}</p>}</EmptyState>
      : route.section === "templates" ? (effectiveProvider === "official" && provider === "official" ? <div className="waba-tool-page">
          {navError && <ErrorNotice onRetry={() => { if (recipient) void openConversationFromTemplates(recipient.conversationId); }}>{zh ? "無法開啟對話。" : "Couldn’t open the conversation."}</ErrorNotice>}
          <Templates scope={scope} canSend={viewer.canTemplate} recipient={recipient} onRecipient={setRecipient} openConversation={id => { void openConversationFromTemplates(id); }} />
        </div> : <EmptyState name="templates" title={zh ? "訊息範本僅適用於官方 API" : "Templates require Official API"}>{zh ? "已連結裝置不支援 WhatsApp 訊息範本。請在設定切換至官方 API (FavCRM)。" : "WhatsApp templates are available only with Official API (FavCRM)."} <Button size="sm" onClick={() => { setReturnError(false); void go("connection").catch(() => setReturnError(true)); }}>{zh ? "開啟設定" : "Open Settings"}</Button></EmptyState>)
      : route.section === "broadcasts" ? (effectiveProvider === "official" && provider === "official" ? <div className="waba-tool-page">
          <Broadcasts scope={scope} rights={rights} />
        </div> : <EmptyState name="broadcasts" title={zh ? "群發訊息僅適用於官方 API" : "Broadcasts require Official API"}>{zh ? "已連結裝置不支援群發訊息。請在設定切換至官方 API (FavCRM)。" : "WhatsApp broadcasts are available only with Official API (FavCRM)."} <Button size="sm" onClick={() => { setReturnError(false); void go("connection").catch(() => setReturnError(true)); }}>{zh ? "開啟設定" : "Open Settings"}</Button></EmptyState>)
      : <>
        {readError && confirmedVisit !== visit && <ErrorNotice onRetry={refresh}>{zh ? "無法確認 WhatsApp 連線。" : "Couldn’t confirm the WhatsApp connection."}</ErrorNotice>}
        {navError && <ErrorNotice onRetry={() => { void go("templates").catch(() => setNavError(true)); }}>{zh ? "無法開啟範本。" : "Couldn’t open Templates."}</ErrorNotice>}
        <Inbox
          key={effectiveProvider}
          scope={scope}
          canReply={viewer.canReply}
          canTemplate={viewer.canTemplate}
          assist={assist}
          handoff={handoff}
          routeId={linked ? null : route.record_id}
          initialId={localInboxId}
          routeParamId={routeParamId}
          initialFilter={routeParamFilter}
          hasRouteParams={hasRouteParams}
          onRecipient={to => { setRecipient(to); void go("templates").catch(() => setNavError(true)); }}
          replyDirty={replyDirty}
          onDirtyChange={setReplyDirty}
          openSettings={() => go("connection")}
          aiControl={rulesEnabled ? {
            state: aiState,
            busy: aiBusy,
            canEditRules: canEdit && canEditAi,
            canPause: canPauseAi,
            fallbackCopilotMode: mode,
            onSaveChatMode: (conversationId, nextMode) => handleSaveAiRule({ scope: "chat", scopeKey: conversationId, mode: nextMode }),
            onResetChatMode: handleDeleteAiRule,
            onPauseChat: handlePauseAiChat,
          } : undefined}
        />
      </>}
  </main>;
}
