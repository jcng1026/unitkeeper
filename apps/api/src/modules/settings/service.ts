import { DEFAULT_SETTINGS, Settings, type SettingsUpdate } from "@unitkeeper/shared";
import { sql } from "drizzle-orm";
import type { FastifyRequest } from "fastify";
import { audit } from "../../audit/write.ts";
import type { Db } from "../../db/client.ts";
import { settings } from "../../db/schema/index.ts";
import type { Clock } from "../../lib/clock.ts";

// US-34 Settings (FR-SET-001/002): the business settings an Admin may change. The daily run reads them each time
// it starts, so a change applies from the next run.

export interface SettingsDeps {
  db: Db;
  clock: Clock;
}

/** Each setting's row key (schema.sql: run_time, rent_lead_days, renewal_lead_days, retention_years). */
const KEYS: { [K in keyof Settings]: string } = {
  runTime: "run_time",
  rentLeadDays: "rent_lead_days",
  renewalLeadDays: "renewal_lead_days",
  retentionYears: "retention_years",
};
const names = Object.keys(KEYS) as (keyof Settings)[];

/** The settings in force: each saved value, or its default. A saved value no longer valid falls back on its own. */
export async function getSettings(db: Pick<Db, "select">): Promise<Settings> {
  const rows = await db.select({ key: settings.key, value: settings.value }).from(settings);
  const saved = new Map(rows.map((r) => [r.key, r.value]));
  const valid = (name: keyof Settings) => {
    const parsed = Settings.shape[name].safeParse(saved.get(KEYS[name]));
    return parsed.success ? parsed.data : DEFAULT_SETTINGS[name];
  };
  return {
    runTime: valid("runTime") as string,
    rentLeadDays: valid("rentLeadDays") as number,
    renewalLeadDays: valid("renewalLeadDays") as number,
    retentionYears: valid("retentionYears") as number,
  };
}

/**
 * FR-SET-002: saves the settings that changed, and records each change (from, to) in one audit entry. Nothing
 * changed: nothing is written. Returns the settings now in force.
 */
export async function updateSettings(
  deps: SettingsDeps,
  userId: string,
  update: SettingsUpdate,
  request?: FastifyRequest,
) {
  return deps.db.transaction(async (tx) => {
    // One change at a time: two Admins saving at once each see the other's values when recording "from".
    await tx.execute(sql`lock table ${settings} in share row exclusive mode`);
    const current = await getSettings(tx);
    const changes: Record<string, { from: unknown; to: unknown }> = {};
    const now = deps.clock.now();
    for (const name of names) {
      const to = update[name];
      if (to === undefined || to === current[name]) continue;
      changes[name] = { from: current[name], to };
      await tx
        .insert(settings)
        .values({ key: KEYS[name], value: to, updatedBy: userId, updatedAt: now })
        .onConflictDoUpdate({
          target: settings.key,
          set: { value: to, updatedBy: userId, updatedAt: now },
        });
    }
    if (Object.keys(changes).length > 0) {
      await audit(tx, {
        action: "settings.changed",
        userId,
        entityType: "settings",
        details: { changes },
        request,
      });
    }
    return { ...current, ...update } as Settings;
  });
}
