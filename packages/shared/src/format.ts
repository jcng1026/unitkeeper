/** Money is stored as integer sen (ADR-007); format it only at the edge: 180000 → "RM 1,800.00". */
export function formatRM(sen: number): string {
  if (!Number.isInteger(sen)) throw new RangeError(`Money must be whole sen, got ${sen}`);
  const sign = sen < 0 ? "-" : "";
  const ringgit = new Intl.NumberFormat("en-MY", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Math.abs(sen) / 100);
  return `${sign}RM ${ringgit}`;
}

/** "2027-03-15" → "15/03/2027" (NFR-LOC-002, same in both languages). */
export function formatDate(iso: string): string {
  const [y, m, d] = iso.split("-");
  return `${d}/${m}/${y}`;
}

/**
 * A moment shown as Malaysia business time (architecture §8): "2027-03-16T00:58:00Z" → "16/03/2027 08:58".
 * Same in both languages, like formatDate.
 */
export function formatDateTime(instant: string | Date): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Kuala_Lumpur",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(new Date(instant))
      .map((p) => [p.type, p.value]),
  );
  return `${parts.day}/${parts.month}/${parts.year} ${parts.hour}:${parts.minute}`;
}
