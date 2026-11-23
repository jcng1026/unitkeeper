import { endDate } from "@unitkeeper/shared";
import { afterAll, describe, expect, test } from "vitest";
import { createPool } from "../../db/client.ts";

// Differential tests for rules computed in two places (REVIEW.md, "Rules implemented in two places"): the
// database's generated columns on `tenancies` and the shared code the tenancy form previews with. Both sides see
// the same inputs: every start date from 2020 to 2032 (all month ends, leap days and year ends included) with
// durations around the month and year boundaries. The database side evaluates the columns' own generation
// expressions, read from the catalog, so the test follows the real table rather than a copy of its SQL.
const url = process.env.DATABASE_URL;

describe.skipIf(!url)("rules in two places: tenancies' generated columns vs packages/shared", () => {
  const pool = createPool(url ?? "");
  afterAll(async () => {
    await pool.end();
  });

  const DURATIONS = [1, 2, 3, 6, 11, 12, 13, 23, 24, 25, 59, 60, 61, 119, 120];

  /** The SQL a generated column is computed with, as PostgreSQL stores it. */
  async function generationExpression(column: string) {
    const { rows } = await pool.query<{ expr: string }>(
      `select pg_get_expr(d.adbin, d.adrelid) as expr
         from pg_attrdef d
         join pg_attribute a on a.attrelid = d.adrelid and a.attnum = d.adnum
        where d.adrelid = 'tenancies'::regclass and a.attname = $1 and a.attgenerated = 's'`,
      [column],
    );
    expect(rows, `tenancies.${column} should be a generated column`).toHaveLength(1);
    return rows[0]?.expr ?? "";
  }

  /** Evaluates an expression over start_date and duration_months for every input, in the database. */
  async function evaluate(expr: string) {
    const { rows } = await pool.query<{ start: string; months: number; value: string }>(
      `select start_date::text as start, duration_months as months, (${expr})::text as value
         from (select s::date as start_date, n::smallint as duration_months
                 from generate_series('2020-01-01'::date, '2032-12-31'::date, interval '1 day') s
                 cross join unnest($1::int[]) n) t`,
      [DURATIONS],
    );
    return rows;
  }

  test("TC-TEN-002.3 end date: the generated column and endDate() agree for every start and duration", async () => {
    const rows = await evaluate(await generationExpression("end_date"));
    const diffs = rows
      .map((r) => ({ input: [r.start, r.months], db: r.value, shared: endDate(r.start, r.months) }))
      .filter((d) => d.db !== d.shared);
    expect(rows.length).toBe(4749 * DURATIONS.length);
    expect(diffs.slice(0, 15), `${diffs.length} of ${rows.length} differ`).toEqual([]);
  });

  test("TC-RENT-002.3 anchor day: the generated column and the day rentPeriods() takes from the start", async () => {
    const rows = await evaluate(await generationExpression("anchor_day"));
    // rentPeriods() anchors every due date on the start date's day of the month (FR-RENT-002).
    const diffs = rows
      .map((r) => ({ input: r.start, db: r.value, shared: String(Number(r.start.slice(8, 10))) }))
      .filter((d) => d.db !== d.shared);
    expect(diffs.slice(0, 15), `${diffs.length} of ${rows.length} differ`).toEqual([]);
  });
});
