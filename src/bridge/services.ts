import { ApiError } from "@cadence/screen-ui";
import { channel } from "./channel";
import { assertCurrentScope,requireOperation,type DisplayScope } from "./scope";

type Bag = Record<string, unknown>;
/** Host operation names and argument shapes pinned to the CAD-1562 host
 *  door (favcrm/cadence#1138) and its CAD-1590 v2 verbs (favcrm/cadence#1171).
 *  No key, digest, company or connection field exists: the host derives each
 *  of them. */
export interface CallArgs {
  "records.list": { table: "inbox_work" | "inbox_notes" | "inbox_transcripts"; filters: { field: string; op: "eq" | "in" | "lte" | "gte" | "contains"; value: string | string[] }[]; limit?: number; cursor?: string; order_by?: { field: string; direction?: "asc" | "desc" } };
  "records.show": { record_id: string; table?: "inbox_work" | "inbox_notes" | "inbox_transcripts" } | { waba_crm: { action: "show"; conversation_id: string } | { action: "open"; conversation_id: string; expected_revision: string } | { action: "find"; conversation_id: string; query: string } | { action: "navigate"; navigation_receipt: string } };
  "records.create": { record_id: string; profile: { provider: "official" | "linked"; reply_mode: "copilot" | "human-only" }; table?: never } | { record_id: string; table: "inbox_work"; profile: { inbox_scope: string; thread_ref: string; display_name: string | null; state: "needs_reply" | "waiting" | "done"; follow_up_on: string | null; seen_inbound: number } } | { record_id: string; table: "inbox_notes"; profile: { thread_ref: string; body: string; noted_at: number } } | { record_id: string; table: "inbox_transcripts"; profile: { provider: "official" | "linked"; conversation_id: string; message_id: string; sha256: string; transcript: string; transcribed_at: number } };
  "records.update": ((Exclude<CallArgs["records.create"], { table: "inbox_notes" } | { table: "inbox_transcripts" }>) & { expected_revision: number }) | { waba_crm: { action: "link"; conversation_id: string; customer_id: string; expected_revision: null } | { action: "unlink"; conversation_id: string; expected_revision: string } };
  "whatsapp.status": Bag;
  "whatsapp.connect_session": Bag;
  "whatsapp.conversations.list": { cursor?: string; limit?: number };
  "whatsapp.conversations.show": { conversation_id: string };
  "whatsapp.messages": { conversation_id: string; cursor?: string; limit?: number };
  "whatsapp.reply.prepare": { conversation_id: string; text: string; reply_to_message_id?: string };
  "whatsapp.reply.status": { effect_id: string };
  "whatsapp.templates.list": { status?: "approved" | "all" };
  "whatsapp.template.show": { template_id: string };
  "whatsapp.template.prepare": { conversation_id: string; template_id: string; variables: Record<string, string> };
  "whatsapp.template.status": { effect_id: string };
  "whatsapp.broadcasts.list": { cursor?: string; limit?: number };
  "whatsapp.broadcast.show": { broadcast_id: string };
  "whatsapp.broadcast.estimate": { broadcast_id: string };
  "whatsapp.broadcast.results": { broadcast_id: string; cursor?: string; limit?: number; status?: string };
  "whatsapp.broadcast.draft": { broadcast_id?: string; name: string; template_id: string; body_parameters: string[]; audience: Audience };
  "whatsapp.broadcast.test.prepare": { broadcast_id: string; to: string };
  "whatsapp.broadcast.prepare": { broadcast_id: string; send_at?: string };
  // CAD-1636 (favcrm/cadence#1187): the reply copilot's draft reads and discard.
  "chat.whatsapp.open": { conversation_id: string };
  "whatsapp.draft.show": { conversation_id: string };
  "whatsapp.draft.discard": { conversation_id: string };
  // AOS-849 / WABA-14: workspace/channel/tag/chat AI control rules and human pauses.
  "whatsapp.ai_rules.list": Record<string, never>;
  "whatsapp.ai_rules.upsert": {
    scope: "chat" | "channel" | "tag" | "default";
    scope_key?: string;
    mode: "off" | "read_only" | "mention" | "assist" | "auto";
    label?: string | null;
    mention_aliases?: string[];
  };
  "whatsapp.ai_rules.delete": { rule_id: string };
  "whatsapp.ai_pause.set": {
    conversation_id: string;
    action: "pause" | "resume";
    duration_ms?: number;
    duration_minutes?: number;
    reason?: string;
  };
  // CAD-1651 (favcrm/cadence#1199): takeover. Set is an operator write; release is a host confirm card.
  "whatsapp.handoff.set": { conversation_id: string };
  "screen.route.patch": { section?: Section; view?: "list" | "new"; record_id?: string | null; segment_id?: string | null; params?: Record<string, string>; replace?: boolean };
}
export type Section = "connection" | "inbox" | "templates" | "broadcasts";
/** Q6: a segment or up to 1000 individual accounts; `all` and `csv` are not offered. */
export type Audience = { source: "segment"; segment_id: string } | { source: "individual"; account_ids: string[] };
export interface SlotArgs {
  "whatsapp.reply.send": { conversation_id: string; text: string; effect_id: string; reply_to_message_id?: string };
  "whatsapp.template.send": { effect_id: string; conversation_id: string; template_id: string; variables: Record<string, string> };
  "whatsapp.broadcast.test.send": { effect_id: string };
  "whatsapp.broadcast.send": { effect_id: string };
  "whatsapp.broadcast.stop": { broadcast_id: string };
  /** CAD-1636: the host shows the card; the operator's tap confirms this exact guidance (at most 2000). */
  "chat.whatsapp.brief": { conversation_id: string; guidance: string };
  "whatsapp.handoff.release": { conversation_id: string };
}
// A closed field allowlist is checked again at runtime before serialization.
export const CALL_FIELDS: Record<keyof CallArgs, readonly string[]> = {
  "records.list": ["table", "filters", "limit", "cursor", "order_by"],
  "records.show": ["record_id", "table", "waba_crm"], "records.create": ["record_id", "profile", "table"],
  "records.update": ["record_id", "profile", "expected_revision", "table", "waba_crm"],
  "whatsapp.status": [], "whatsapp.connect_session": [],
  "whatsapp.conversations.list": ["cursor", "limit"], "whatsapp.conversations.show": ["conversation_id"],
  "whatsapp.messages": ["conversation_id", "cursor", "limit"],
  "whatsapp.reply.prepare": ["conversation_id", "text", "reply_to_message_id"], "whatsapp.reply.status": ["effect_id"],
  "whatsapp.templates.list": ["status"], "whatsapp.template.show": ["template_id"],
  "whatsapp.template.prepare": ["conversation_id", "template_id", "variables"], "whatsapp.template.status": ["effect_id"],
  "whatsapp.broadcasts.list": ["cursor", "limit"], "whatsapp.broadcast.show": ["broadcast_id"], "whatsapp.broadcast.estimate": ["broadcast_id"],
  "whatsapp.broadcast.results": ["broadcast_id", "cursor", "limit", "status"],
  "whatsapp.broadcast.draft": ["broadcast_id", "name", "template_id", "body_parameters", "audience"],
  "whatsapp.broadcast.test.prepare": ["broadcast_id", "to"], "whatsapp.broadcast.prepare": ["broadcast_id", "send_at"],
  "chat.whatsapp.open": ["conversation_id"], "whatsapp.draft.show": ["conversation_id"], "whatsapp.draft.discard": ["conversation_id"],
  "whatsapp.ai_rules.list": [],
  "whatsapp.ai_rules.upsert": ["scope", "scope_key", "mode", "label", "mention_aliases"],
  "whatsapp.ai_rules.delete": ["rule_id"],
  "whatsapp.ai_pause.set": ["conversation_id", "action", "duration_ms", "duration_minutes", "reason"],
  "whatsapp.handoff.set": ["conversation_id"],
  "screen.route.patch": ["section", "view", "record_id", "segment_id", "params", "replace"],
};
export const SLOT_FIELDS: Record<keyof SlotArgs, readonly string[]> = {
  "whatsapp.reply.send": ["conversation_id", "text", "effect_id", "reply_to_message_id"],
  "whatsapp.template.send": ["effect_id", "conversation_id", "template_id", "variables"],
  "whatsapp.broadcast.test.send": ["effect_id"], "whatsapp.broadcast.send": ["effect_id"], "whatsapp.broadcast.stop": ["broadcast_id"],
  "chat.whatsapp.brief": ["conversation_id", "guidance"],
  "whatsapp.handoff.release": ["conversation_id"],
};
export const OPERATIONS = [...Object.keys(CALL_FIELDS), ...Object.keys(SLOT_FIELDS)];
const LINKED_CALLS = new Set(["whatsapp.status", "whatsapp.connect_session", "whatsapp.conversations.list", "whatsapp.conversations.show", "whatsapp.messages", "whatsapp.reply.prepare", "whatsapp.reply.status", "whatsapp.draft.show", "whatsapp.draft.discard"]);
const LINKED_SLOTS = new Set(["whatsapp.reply.send"]);
const WORKSPACE_HOST_CALLS = new Set(["whatsapp.ai_rules.list", "whatsapp.ai_rules.upsert", "whatsapp.ai_rules.delete", "whatsapp.ai_pause.set"]);
function providerArgs(scope: DisplayScope, verb: string, args: Bag, slot: boolean): Bag {
  const clean = cleanArgs(verb, args, slot);
  if (scope.provider !== "linked" || verb.startsWith("records.") || (!slot && WORKSPACE_HOST_CALLS.has(verb))) return clean;
  if (!(slot ? LINKED_SLOTS : LINKED_CALLS).has(verb)) throw new ApiError("This operation is not available for linked devices.", 400);
  return { ...clean, provider: "linked" };
}
export function cleanArgs(verb: string, args: Bag, slot: boolean): Bag {
  const fields = (slot ? SLOT_FIELDS : CALL_FIELDS)[verb as never] as readonly string[] | undefined;
  if (!fields || !args || typeof args !== "object" || Array.isArray(args)) throw new ApiError("Unlisted WhatsApp operation", 400);
  for (const key of Object.keys(args)) if (!fields.includes(key)) throw new ApiError(`Refused WhatsApp field: ${key}`, 400);
  if ("waba_crm" in args) {
    const value = args.waba_crm;
    if (slot || !value || typeof value !== "object" || Array.isArray(value) || Object.keys(args).length !== 1) throw new ApiError("Invalid CRM request", 400);
    const crm = value as Bag;
    const fieldsByAction: Record<string, string[]> = verb === "records.show"
      ? { show: ["action", "conversation_id"], find: ["action", "conversation_id", "query"], open: ["action", "conversation_id", "expected_revision"], navigate: ["action", "navigation_receipt"] }
      : verb === "records.update"
        ? { link: ["action", "conversation_id", "customer_id", "expected_revision"], unlink: ["action", "conversation_id", "expected_revision"] }
        : {};
    const allowed = typeof crm.action === "string" ? fieldsByAction[crm.action] : undefined;
    if (!allowed || Object.keys(crm).length !== allowed.length || !allowed.every(key => Object.hasOwn(crm, key)) ||
        (crm.action === "navigate" ? (typeof crm.navigation_receipt !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(crm.navigation_receipt)) : (typeof crm.conversation_id !== "string" || !crm.conversation_id)) ||
        (crm.action === "find" && (typeof crm.query !== "string" || crm.query.length < 2 || crm.query.length > 120)) ||
        (crm.action === "link" && (typeof crm.customer_id !== "string" || !crm.customer_id || crm.expected_revision !== null)) ||
        ((crm.action === "open" || crm.action === "unlink") && (typeof crm.expected_revision !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(crm.expected_revision)))) throw new ApiError("Invalid CRM request", 400);
  }
  const value = Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined));
  // The host's per-operation budgets (`recordArgsLimit`).
  const cap = verb === "whatsapp.broadcast.draft" ? 196608 : ["whatsapp.reply.prepare", "whatsapp.reply.send", "whatsapp.template.prepare", "whatsapp.template.send"].includes(verb) ? 49152 : 16384;
  if (new TextEncoder().encode(JSON.stringify(value)).length > cap) throw new ApiError("WhatsApp request exceeds its operation budget", 413);
  return value;
}
export async function serviceCall<T = unknown, K extends keyof CallArgs = keyof CallArgs>(scope: DisplayScope, verb: K, args: CallArgs[K]): Promise<T> {
  assertCurrentScope(scope); requireOperation(verb);
  return await channel.request("call", verb, providerArgs(scope, verb, args as Bag, false)) as T;
}
export async function serviceSlot<T = unknown, K extends keyof SlotArgs = keyof SlotArgs>(scope: DisplayScope, verb: K, args: SlotArgs[K]): Promise<T> {
  assertCurrentScope(scope); requireOperation(verb);
  return await channel.request("slot", verb, providerArgs(scope, verb, args as Bag, true)) as T;
}
