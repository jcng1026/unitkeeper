/**
 * FR-AUD-001: an update's audit entry records the before and after values of the fields that changed, and only
 * those: `{ askingRentSen: { from: 180000, to: 190000 } }`. Unchanged fields are left out.
 */
export function changedFields<T extends Record<string, unknown>>(
  before: T,
  after: Partial<T>,
): Record<string, { from: unknown; to: unknown }> {
  const changes: Record<string, { from: unknown; to: unknown }> = {};
  for (const key of Object.keys(after)) {
    const from = before[key] ?? null;
    const to = after[key] ?? null;
    if (from !== to) changes[key] = { from, to };
  }
  return changes;
}

/** True when PostgreSQL refused a row because a UNIQUE index already has that value (error 23505). */
export function isUniqueViolation(err: unknown, constraint?: string): boolean {
  const pgError = (err as { cause?: { code?: string; constraint?: string } } | null)?.cause ?? err;
  const e = pgError as { code?: string; constraint?: string } | null;
  return e?.code === "23505" && (constraint === undefined || e.constraint === constraint);
}
