// A fresh head can retain an older loaded tail only when the two windows join.
// Reuse an exhausted live window only while its first-page cursor is unchanged.
// A terminal fresh head is authoritative; a changed boundary can reveal backfill.
export function refreshPage<T>(previous: { rows: T[]; cursor: string | null }, previousHeadCursor: string | null, fresh: { rows: T[]; cursor: string | null }, key: (row: T) => string): { rows: T[]; cursor: string | null } {
  const last = fresh.rows.at(-1);
  if (!last || !fresh.cursor || (!previous.cursor && previousHeadCursor !== fresh.cursor)) return fresh;
  const join = previous.rows.findIndex(row => key(row) === key(last));
  if (join < 0 || join === previous.rows.length - 1) return fresh;
  const seen = new Set(fresh.rows.map(key));
  return { rows: [...fresh.rows, ...previous.rows.slice(join + 1).filter(row => !seen.has(key(row)))], cursor: previous.cursor };
}
