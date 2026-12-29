// A node's system log (journal) as Proxmox sends it: plain lines, with a
// cursor before the first and after the last one.
const CURSOR = /^s=[0-9a-f]+;i=/;
export function readJournal(raw: unknown): { lines: string[]; first?: string } {
  const l = Array.isArray(raw) ? raw.map(String) : [];
  return { lines: l.filter((x) => !CURSOR.test(x) && x !== '-- No entries --'), first: l.find((x) => CURSOR.test(x)) };
}
/** The query for the newest lines, the ones before a cursor, or a range of days (Proxmox takes no line limit with a range). */
export function journalQuery(o: { from?: string; to?: string; before?: string; n?: number }): string {
  if (o.from || o.to) {
    const at = (day: string, end: boolean) => Math.floor(new Date(`${day}T${end ? '23:59:59' : '00:00:00'}`).getTime() / 1000);
    const until = o.to ? at(o.to, true) : 0;
    // no start day: a week before the end, not the whole log
    return `since=${o.from ? at(o.from, false) : until - 7 * 86400}${until ? `&until=${until}` : ''}`;
  }
  return `lastentries=${o.n ?? 500}${o.before ? `&endcursor=${encodeURIComponent(o.before)}` : ''}`;
}
