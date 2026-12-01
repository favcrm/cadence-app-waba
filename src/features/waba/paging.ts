// A fresh head can retain an older loaded tail only when the two windows join.
// Keep an exhausted window built from multiple live pages when its head shifts.
// A fresh terminal head wins; a formerly single-page window must allow backfill.
export function refreshPage<T>(previous: { rows: T[]; cursor: string | null }, previousHeadCursor: string | null, fresh: { rows: T[]; cursor: string | null }, key: (row: T) => string): { rows: T[]; cursor: string | null } {
  const last = fresh.rows.at(-1);
  if (!last || !fresh.cursor || (!previous.cursor && !previousHeadCursor)) return fresh;
  const join = previous.rows.findIndex(row => key(row) === key(last));
  if (join < 0 || join === previous.rows.length - 1) return fresh;
  const seen = new Set(fresh.rows.map(key));
  return { rows: [...fresh.rows, ...previous.rows.slice(join + 1).filter(row => !seen.has(key(row)))], cursor: previous.cursor };
}
