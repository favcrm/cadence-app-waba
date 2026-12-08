import type { DisplayScope } from "../../bridge/scope";
import { serviceCall } from "../../bridge/services";

const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const integer = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;

export async function listConversationTranscripts(
  scope: DisplayScope,
  provider: "official" | "linked",
  conversationId: string,
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!conversationId) return out;
  try {
    let cursor: string | undefined;
    for (let page = 0; page < 5; page++) {
      const result = await serviceCall(scope, "records.list", {
        table: "inbox_transcripts",
        filters: [
          { field: "provider", op: "eq", value: provider },
          { field: "conversation_id", op: "eq", value: conversationId },
        ],
        limit: 100,
        ...(cursor ? { cursor } : {}),
      });
      if (!object(result) || !Array.isArray(result.records)) break;
      for (const item of result.records) {
        if (!object(item) || item.table !== "inbox_transcripts" || !object(item.profile)) continue;
        const p = item.profile;
        if (
          p.provider === provider &&
          p.conversation_id === conversationId &&
          typeof p.message_id === "string" &&
          p.message_id.length > 0 &&
          typeof p.transcript === "string"
        ) {
          out.set(p.message_id, p.transcript);
        }
      }
      if (!result.truncated || typeof result.next_cursor !== "string" || !result.next_cursor) break;
      cursor = result.next_cursor;
    }
  } catch {
    // Hosts/installs without schema v3 migration or read rights tolerate empty cache gracefully.
  }
  return out;
}

export async function saveMessageTranscript(
  scope: DisplayScope,
  entry: {
    provider: "official" | "linked";
    conversationId: string;
    messageId: string;
    sha256: string;
    transcript: string;
  },
): Promise<void> {
  if (!entry.conversationId || !entry.messageId || !/^[0-9a-f]{64}$/.test(entry.sha256)) return;
  const recordId =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  const boundedTranscript = entry.transcript.slice(0, 8000);
  try {
    const result = await serviceCall(scope, "records.create", {
      table: "inbox_transcripts",
      record_id: recordId,
      profile: {
        provider: entry.provider,
        conversation_id: entry.conversationId.slice(0, 256),
        message_id: entry.messageId.slice(0, 256),
        sha256: entry.sha256,
        transcript: boundedTranscript,
        transcribed_at: Math.max(0, Math.min(8_640_000_000_000_000, Date.now())),
      },
    });
    if (object(result) && object(result.record) && object(result.record.profile)) {
      const saved = result.record.profile;
      if (!integer(saved.transcribed_at)) return;
    }
  } catch {
    // Non-fatal: already shown in UI, and host screen-audio replay prevents duplicate billing.
  }
}
