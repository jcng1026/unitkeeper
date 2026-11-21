import type { FastifyRequest } from "fastify";
import type { Db } from "../db/client.ts";
import { auditEntries } from "../db/schema/index.ts";
import { newId } from "../lib/security.ts";

/** A transaction or the database itself: audit entries are written in the same transaction as the change. */
type Writer = Pick<Db, "insert">;

export interface AuditEntry {
  action: string;
  userId?: string | null;
  entityType?: string;
  entityId?: string;
  details?: Record<string, unknown>;
  request?: FastifyRequest;
}

/**
 * Appends one audit entry (FR-AUD-001/002). Never put renter personal data in `details` for other entities;
 * refer to the renter by id instead (database.md §2, "audit vs purge").
 */
export async function audit(db: Writer, entry: AuditEntry): Promise<void> {
  await db.insert(auditEntries).values({
    id: newId(),
    action: entry.action,
    userId: entry.userId ?? null,
    entityType: entry.entityType ?? null,
    entityId: entry.entityId ?? null,
    details: entry.details ?? null,
    ip: entry.request?.ip ?? null,
    userAgent: entry.request?.headers["user-agent"] ?? null,
  });
}
