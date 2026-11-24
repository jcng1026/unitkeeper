import type { FastifyRequest } from "fastify";
import {
  type RenterData,
  type RenterUpdateData,
  formatIdNumber,
  maskIdNumber,
  phoneDigits,
} from "@unitkeeper/shared";
import { type SQL, and, asc, eq, ilike, isNull, ne, or, sql } from "drizzle-orm";
import { changedFields } from "../../audit/diff.ts";
import { audit } from "../../audit/write.ts";
import type { Db } from "../../db/client.ts";
import { renters, tenancies } from "../../db/schema/index.ts";
import type { Clock } from "../../lib/clock.ts";
import { AppError, notFound } from "../../lib/errors.ts";
import { newId } from "../../lib/security.ts";

// US-11 Record a renter (FR-RNT-001 to -004). Admin-only (CR-006): the routes check the permission matrix
// before anything here runs.

export interface RenterDeps {
  db: Db;
  clock: Clock;
}

/** A phone column as digits, "+60 1…" read as "01…": the SQL twin of phoneDigits() in packages/shared. */
const phoneDigitsSql = (column: typeof renters.phone) =>
  sql`regexp_replace(regexp_replace(${column}, '\\D', '', 'g'), '^601', '01')`;

/** Not deleted and not purged (Sprint 6): the renters anyone works with. */
const current = and(isNull(renters.deletedAt), isNull(renters.purgedAt));

/** What lists and the detail page show: never the full ID number (FR-RNT-004, FR-ACL-006). */
const summaryColumns = {
  id: renters.id,
  fullName: renters.fullName,
  idType: renters.idType,
  idLast4: renters.idLast4,
  phone: renters.phone,
};

type Summary = {
  id: string;
  fullName: string | null;
  idType: "nric" | "passport" | null;
  idLast4: string | null;
};

/** Replaces the type and last 4 with the masked number, e.g. `******-**-5678`. */
function masked<T extends Summary>({ idType, idLast4, ...rest }: T) {
  return { ...rest, idType, idMasked: idType && idLast4 ? maskIdNumber(idType, idLast4) : null };
}

const naturally = new Intl.Collator("en", { sensitivity: "base" });

/**
 * Renters matching a search: part of the name (any case, Chinese as typed), part of the phone number (digits,
 * however it was typed), or the last 4 characters of the ID (FR-SRCH-001). No search: everyone.
 */
function matching(query?: string): SQL | undefined {
  const q = query?.trim();
  if (!q) return undefined;
  const conditions = [ilike(renters.fullName, `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`)];
  const digits = q.replace(/\D/g, "");
  if (digits.length >= 3 && /^[\d\s+-]+$/.test(q)) {
    conditions.push(sql`${phoneDigitsSql(renters.phone)} like ${`%${phoneDigits(q)}%`}`);
  }
  if (/^[A-Za-z0-9]{4}$/.test(q)) conditions.push(eq(renters.idLast4, q.toUpperCase()));
  return or(...conditions);
}

export async function listRenters(deps: RenterDeps, query?: string, limit = 200) {
  const rows = await deps.db
    .select(summaryColumns)
    .from(renters)
    .where(and(current, matching(query)))
    .orderBy(asc(renters.fullName))
    .limit(limit);
  return rows.sort((a, b) => naturally.compare(a.fullName ?? "", b.fullName ?? "")).map(masked);
}

/** FR-RNT-004: everything about one renter except the full ID number. */
export async function getRenter(deps: RenterDeps, id: string) {
  const [row] = await deps.db
    .select({
      ...summaryColumns,
      email: renters.email,
      nationality: renters.nationality,
      emergencyName: renters.emergencyName,
      emergencyPhone: renters.emergencyPhone,
      employer: renters.employer,
      notes: renters.notes,
      createdAt: renters.createdAt,
      updatedAt: renters.updatedAt,
    })
    .from(renters)
    .where(and(eq(renters.id, id), current));
  if (!row) throw notFound();
  return masked(row);
}

/**
 * FR-RNT-003: other renters with the same phone number or the same ID number. A warning, not a block: the form
 * offers to open the existing record, or to save anyway.
 */
async function duplicatesOf(
  db: Db,
  input: RenterData,
  { except, phone = true, idNumber = true }: { except?: string; phone?: boolean; idNumber?: boolean } = {},
) {
  if (!phone && !idNumber) return [];
  const rows = await db
    .select({ ...summaryColumns, idNumber: renters.idNumber })
    .from(renters)
    .where(
      and(
        current,
        except ? ne(renters.id, except) : undefined,
        or(
          phone ? sql`${phoneDigitsSql(renters.phone)} = ${phoneDigits(input.phone)}` : undefined,
          // CR-007: a renter without an ID can only match on the phone.
          idNumber && input.idType && input.idNumber
            ? and(eq(renters.idType, input.idType), eq(renters.idNumber, input.idNumber))
            : undefined,
        ),
      ),
    );
  return rows.map(({ idNumber: theirId, phone: theirPhone, ...row }) => ({
    ...masked(row),
    // As in any renter list, so the new-tenancy pop-up can pick the match instead (CR-007).
    phone: theirPhone,
    matchedOn: [
      ...(phone && theirPhone !== null && phoneDigits(theirPhone) === phoneDigits(input.phone)
        ? ["phone"]
        : []),
      ...(idNumber && input.idNumber && theirId === input.idNumber && row.idType === input.idType
        ? ["idNumber"]
        : []),
    ],
  }));
}

const possibleDuplicate = (matches: unknown[]) =>
  new AppError(409, "POSSIBLE_DUPLICATE", "errors.renters.possibleDuplicate", { matches });

/** The columns written from the form; `allowDuplicate` only steers the check. */
function columnsFrom(input: RenterData) {
  const columns: Partial<RenterData> = { ...input };
  delete columns.allowDuplicate;
  return {
    ...(columns as Omit<RenterData, "allowDuplicate">),
    idLast4: input.idNumber?.slice(-4) ?? null,
  };
}

/** Before/after values for the audit log, but never a full ID number in it (security design §4.3). */
function auditChanges(before: Record<string, unknown>, after: Record<string, unknown>) {
  const changes = changedFields(before, after);
  if (changes.idNumber) {
    changes.idNumber = { from: "(changed)", to: `…${String(after.idLast4 ?? "")}` };
  }
  return changes;
}

export async function createRenter(
  deps: RenterDeps,
  actorId: string,
  input: RenterData,
  request?: FastifyRequest,
) {
  if (!input.allowDuplicate) {
    const matches = await duplicatesOf(deps.db, input);
    if (matches.length > 0) throw possibleDuplicate(matches);
  }
  const id = newId();
  await deps.db.transaction(async (tx) => {
    await tx.insert(renters).values({ id, ...columnsFrom(input) });
    await audit(tx, {
      action: "renter.created",
      userId: actorId,
      entityType: "renter",
      entityId: id,
      details: { idType: input.idType, duplicateConfirmed: input.allowDuplicate === true },
      request,
    });
  });
  return getRenter(deps, id);
}

/** Changing the ID type needs the new number: a passport number isn't an NRIC. */
const idNumberNeeded = () =>
  new AppError(400, "VALIDATION_FAILED", "errors.validation", {
    fields: [{ path: "idNumber", code: "required" }],
  });

export async function updateRenter(
  deps: RenterDeps,
  actorId: string,
  id: string,
  update: RenterUpdateData,
  request?: FastifyRequest,
) {
  const [before] = await deps.db
    .select()
    .from(renters)
    .where(and(eq(renters.id, id), current));
  if (!before) throw notFound();
  // No ID number typed: keep the current one (the form never has it, FR-RNT-004), or still none (CR-007).
  if (update.idNumber === undefined && before.idNumber !== null && update.idType !== before.idType) {
    throw idNumberNeeded();
  }
  const input: RenterData =
    update.idNumber !== undefined
      ? { ...update, idNumber: update.idNumber }
      : { ...update, idType: before.idNumber === null ? null : update.idType, idNumber: before.idNumber };
  const after = columnsFrom(input);
  const changes = auditChanges(before, after);
  if (Object.keys(changes).length === 0) return getRenter(deps, id);
  // Warn again only about what changed: a duplicate phone that was already saved "anyway" isn't news.
  if (!input.allowDuplicate) {
    const matches = await duplicatesOf(deps.db, input, {
      except: id,
      phone: changes.phone !== undefined,
      idNumber: changes.idNumber !== undefined || changes.idType !== undefined,
    });
    if (matches.length > 0) throw possibleDuplicate(matches);
  }
  await deps.db.transaction(async (tx) => {
    await tx
      .update(renters)
      .set({ ...after, updatedAt: deps.clock.now() })
      .where(eq(renters.id, id));
    await audit(tx, {
      action: "renter.updated",
      userId: actorId,
      entityType: "renter",
      entityId: id,
      details: { changes },
      request,
    });
  });
  return getRenter(deps, id);
}

/** FR-RNT-004: the full ID number, for an Admin who taps "Show". Every reveal is recorded. */
export async function revealIdNumber(
  deps: RenterDeps,
  actorId: string,
  id: string,
  request?: FastifyRequest,
) {
  const [row] = await deps.db
    .select({ idType: renters.idType, idNumber: renters.idNumber })
    .from(renters)
    .where(and(eq(renters.id, id), current));
  if (!row?.idType || !row.idNumber) throw notFound();
  await audit(deps.db, {
    action: "renter.id_revealed",
    userId: actorId,
    entityType: "renter",
    entityId: id,
    request,
  });
  return { idNumber: formatIdNumber(row.idType, row.idNumber) };
}

const renterHasTenancies = () => new AppError(409, "RENTER_HAS_TENANCIES", "errors.renters.hasTenancies");

/**
 * CR-008: hides a renter with no tenancies (one entered by mistake, or never housed). A renter with tenancies says
 * so (409): their history is kept, and archive or purge (FR-RET-002/003) is how old renters are put away.
 */
export async function deleteRenter(deps: RenterDeps, actorId: string, id: string, request?: FastifyRequest) {
  const now = deps.clock.now();
  await deps.db.transaction(async (tx) => {
    // Locked: a new tenancy share-locks the same row, so one can't be added while this renter is being deleted.
    const [renter] = await tx
      .select({ id: renters.id })
      .from(renters)
      .where(and(eq(renters.id, id), current))
      .for("update");
    if (!renter) throw notFound();
    const [tenancy] = await tx
      .select({ id: tenancies.id })
      .from(tenancies)
      .where(and(eq(tenancies.renterId, id), isNull(tenancies.deletedAt)))
      .limit(1);
    if (tenancy) throw renterHasTenancies();
    await tx.update(renters).set({ deletedAt: now, updatedAt: now }).where(eq(renters.id, id));
    // By id only: no personal data in the audit log (it outlives a purge, FR-AUD-005).
    await audit(tx, {
      action: "renter.deleted",
      userId: actorId,
      entityType: "renter",
      entityId: id,
      request,
    });
  });
}
