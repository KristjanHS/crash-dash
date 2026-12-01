/** A roster row seated right after the row whose id is `after`, instead of at its list position. */
interface Seated<T> {
  readonly row: T;
  readonly after: string;
}

export type RosterEntry<T> = T | Seated<T>;

function isSeated<T extends { readonly id: string }>(entry: RosterEntry<T>): entry is Seated<T> {
  return "row" in entry && "after" in entry;
}

/** Unseated rows keep declaration order; each seated row lands right after its anchor (several on
 *  one anchor: declaration order, each followed by its own seated rows). Throws on an unknown anchor. */
export function seatRoster<T extends { readonly id: string }>(entries: readonly RosterEntry<T>[]): T[] {
  const base: T[] = [];
  const seatedAfter = new Map<string, T[]>();
  for (const entry of entries) {
    if (isSeated(entry)) {
      const rows = seatedAfter.get(entry.after) ?? [];
      rows.push(entry.row);
      seatedAfter.set(entry.after, rows);
    } else {
      base.push(entry);
    }
  }
  const out: T[] = [];
  const place = (row: T): void => {
    out.push(row);
    const next = seatedAfter.get(row.id);
    if (next === undefined) return;
    seatedAfter.delete(row.id);
    for (const seated of next) place(seated);
  };
  for (const row of base) place(row);
  if (seatedAfter.size > 0) {
    const orphans = [...seatedAfter].map(([anchor, rows]) => `${rows.map((r) => r.id).join("/")} after "${anchor}"`);
    throw new Error(`seatRoster: seat anchor not in the roster: ${orphans.join("; ")}`);
  }
  return out;
}
