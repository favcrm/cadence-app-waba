import { ApiError, Field } from "@cadence/screen-ui";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { getScope, type DisplayScope } from "../../bridge/scope";
import { serviceCall } from "../../bridge/services";

const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const uuid = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
type Customer = { id: string; display_name: string; tags: string[] };
type Match = { id: string; display_name: string; phone_suffix: string | null };
type Status = { state: "unlinked"; revision: null } | { state: "stale"; revision: string } | { state: "linked"; revision: string; customer: Customer };
function status(value: unknown): Status {
  if (!object(value)) throw new Error("Invalid CRM status");
  if (value.state === "unlinked" && value.revision === null) return { state: "unlinked", revision: null };
  if (value.state === "stale" && uuid(value.revision)) return { state: "stale", revision: value.revision };
  if (value.state === "linked" && uuid(value.revision) && object(value.customer) && typeof value.customer.id === "string" && typeof value.customer.display_name === "string" && Array.isArray(value.customer.tags) && value.customer.tags.every(tag => typeof tag === "string")) return { state: "linked", revision: value.revision, customer: { id: value.customer.id, display_name: value.customer.display_name, tags: value.customer.tags } };
  throw new Error("Invalid CRM status");
}
function matches(value: unknown): Match[] {
  if (!object(value) || !Array.isArray(value.customers) || !value.customers.every((row: unknown) => object(row) && typeof row.id === "string" && typeof row.display_name === "string" && (row.phone_suffix === null || typeof row.phone_suffix === "string"))) throw new Error("Invalid CRM search");
  return value.customers as Match[];
}
type Problem = "access" | "unavailable" | "uncertain" | "navigation" | null;
function problem(error: unknown): Problem {
  return error instanceof ApiError && (error.status === 401 || error.status === 403 || error.code === "record_access_unavailable") ? "access" : "unavailable";
}

export default function CrmContact({ scope, conversationId, zh, navigationGuard }: { scope: DisplayScope; conversationId: string; zh: boolean; navigationGuard: () => () => boolean }) {
  const [current, setCurrent] = useState<Status | null>(null);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Match[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState<Problem>(null);
  const active = useRef(true);
  const pending = useRef(false);
  const panel = useRef<HTMLElement>(null);
  const drawerOpen = () => {
    const drawer = panel.current?.closest("[role=dialog]");
    // DrawerShell marks a close immediately but delays onClose until its exit animation ends.
    return !!drawer && !drawer.hasAttribute("data-closing");
  };
  useLayoutEffect(() => () => { active.current = false; }, []);
  const valid = useCallback(() => {
    const before = getScope();
    return active.current && before?.scope.installId === scope.installId && before.digest === scope.digest &&
      before.actions.includes("records.update") && before.actions.includes("records.show");
  }, [scope]);
  const refresh = useCallback(async () => {
    const value = await serviceCall(scope, "records.show", { waba_crm: { action: "show", conversation_id: conversationId } });
    const next = status(value);
    if (valid()) setCurrent(next);
  }, [scope, conversationId, valid]);
  useEffect(() => {
    active.current = true;
    void refresh().catch(error => { if (valid()) setIssue(problem(error)); });
    return () => { active.current = false; };
  }, [refresh, valid]);
  async function readStatus() {
    if (pending.current || !valid()) return;
    pending.current = true; setBusy(true); setIssue(null); setCurrent(null); setResults(null);
    try { await refresh(); } catch (error) { if (valid()) setIssue(problem(error)); }
    finally { pending.current = false; if (valid()) setBusy(false); }
  }
  async function search(event: FormEvent) {
    event.preventDefault(); event.stopPropagation();
    const text = query.trim();
    if (pending.current || !valid() || text.length < 2 || text.length > 120) return;
    pending.current = true; setBusy(true); setIssue(null); setResults(null);
    try {
      const value = await serviceCall(scope, "records.show", { waba_crm: { action: "find", conversation_id: conversationId, query: text } });
      const rows = matches(value);
      if (valid()) setResults(rows);
    } catch (error) { if (valid()) setIssue(problem(error)); }
    finally { pending.current = false; if (valid()) setBusy(false); }
  }
  async function change(action: "link" | "unlink", customerId?: string) {
    if (pending.current || !valid() || !current || (action === "link" && (current.state !== "unlinked" || !customerId)) || (action === "unlink" && current.state === "unlinked")) return;
    pending.current = true; setBusy(true); setIssue(null);
    const revision = current.revision;
    try {
      const value = action === "link"
        ? await serviceCall(scope, "records.update", { waba_crm: { action, conversation_id: conversationId, customer_id: customerId!, expected_revision: null } })
        : await serviceCall(scope, "records.update", { waba_crm: { action, conversation_id: conversationId, expected_revision: revision! } });
      const next = status(value);
      if (valid()) { setCurrent(next); setResults(null); }
    } catch {
      if (valid()) {
        setCurrent(null); setResults(null); setIssue("uncertain");
        try { await refresh(); } catch { /* Keep the uncertainty visible; never repeat a write. */ }
      }
    } finally { pending.current = false; if (valid()) setBusy(false); }
  }
  async function openCustomer() {
    if (pending.current || !valid() || !drawerOpen() || current?.state !== "linked") return;
    const stillSelected = navigationGuard();
    pending.current = true; setBusy(true); setIssue(null);
    try {
      const result = await serviceCall(scope, "records.show", { waba_crm: { action: "open", conversation_id: conversationId, expected_revision: current.revision } });
      if (!valid() || !stillSelected() || !drawerOpen()) return;
      if (object(result) && result.state === "opening" && uuid(result.navigation_receipt)) {
        const opened = await serviceCall(scope, "records.show", { waba_crm: { action: "navigate", navigation_receipt: result.navigation_receipt } });
        if (!object(opened) || opened.state !== "opened") throw new Error("Invalid CRM navigation receipt");
      } else {
        const next = status(result);
        setCurrent(next);
        setIssue("navigation");
      }
    } catch (error) {
      if (valid() && stillSelected() && drawerOpen()) {
        if (error instanceof ApiError && error.code === "navigation_cancelled") setIssue("navigation");
        else { setCurrent(null); setIssue(problem(error)); }
      }
    } finally { pending.current = false; if (valid()) setBusy(false); }
  }
  return <section ref={panel} className="waba-drawer-sect" aria-labelledby="waba-crm-title" onKeyDown={event => { if (event.key === "Enter") event.stopPropagation(); }}>
    <h4 id="waba-crm-title">{zh ? "CRM 客戶" : "CRM customer"}</h4>
    <div role="status" aria-live="polite">{busy ? (zh ? "處理中…" : "Working…") : !current && !issue ? (zh ? "正在載入 CRM…" : "Loading CRM…") : null}</div>
    {issue && <p role="alert">{issue === "access" ? (zh ? "無法存取 CRM 客戶。" : "You do not have access to CRM customers.") : issue === "uncertain" ? (zh ? "未能確認變更；已嘗試重新讀取狀態，請先確認後再操作。" : "The change could not be confirmed. Status was refreshed where possible; check it before acting again.") : issue === "navigation" ? (zh ? "未開啟客戶 360，請從目前對話重試。" : "Customer 360 did not open. Try again from the current conversation.") : (zh ? "CRM 暫時無法使用。" : "CRM is unavailable.")}</p>}
    {issue && issue !== "navigation" && <button type="button" className="btn btn-sm btn-ghost" aria-disabled={busy} onClick={() => { void readStatus(); }}>{zh ? "重新讀取狀態" : "Refresh status"}</button>}
    {current?.state === "stale" && <><p>{zh ? "連結的客戶已不可用或無法存取。" : "The linked customer is no longer available or accessible."}</p><button type="button" className="btn btn-sm" aria-disabled={busy} onClick={() => { void change("unlink"); }}>{zh ? "移除連結" : "Unlink"}</button></>}
    {current?.state === "linked" && <><p><strong>{current.customer.display_name}</strong></p><p>{zh ? "標籤（唯讀）" : "Tags (read only)"}: {current.customer.tags.length ? current.customer.tags.join(", ") : "—"}</p><div className="waba-work-actions"><button type="button" className="btn btn-sm" aria-disabled={busy} onClick={() => { void openCustomer(); }}>{zh ? "開啟客戶 360" : "Open Customer 360"}</button><button type="button" className="btn btn-sm" aria-disabled={busy} onClick={() => { void change("unlink"); }}>{zh ? "移除連結" : "Unlink"}</button></div></>}
    {current?.state === "unlinked" && <><p>{zh ? "尚未連結 CRM 客戶。" : "No CRM customer linked."}</p><form className="waba-work-form" onSubmit={event => { void search(event); }}><Field label={zh ? "搜尋現有客戶" : "Search existing customers"}>{props => <input {...props} className="field" type="search" autoComplete="off" maxLength={120} readOnly={busy} value={query} onChange={event => { setQuery(event.currentTarget.value); setResults(null); }} />}</Field><button type="submit" className="btn btn-sm" aria-disabled={busy || query.trim().length < 2}>{zh ? "搜尋" : "Search"}</button></form>{results && (results.length ? <ul>{results.map(row => <li key={row.id}><span>{row.display_name}{row.phone_suffix ? ` · ${row.phone_suffix}` : ""}</span> <button type="button" className="btn btn-sm" aria-disabled={busy} onClick={() => { void change("link", row.id); }}>{zh ? "連結" : "Link"}</button></li>)}</ul> : <p>{zh ? "找不到客戶。" : "No customers found."}</p>)}</>}
  </section>;
}
