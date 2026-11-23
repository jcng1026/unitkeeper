/** "June 2026" / "2026年6月" for a "2026-06" month, in the reader's language. */
export function monthName(month: string, language: string) {
  const [y, m] = month.split("-").map(Number);
  return new Intl.DateTimeFormat(language === "zh-CN" ? "zh-CN" : "en-MY", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(y ?? 2000, (m ?? 1) - 1, 1)));
}
