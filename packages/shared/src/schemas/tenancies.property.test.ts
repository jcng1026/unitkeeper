import fc from "fast-check";
import { expect, test } from "vitest";
import { daysInMonth, rentPeriods } from "../rules/dates.ts";
import { DEPOSIT_TYPES, DepositInput, isMigrated, paidUpToProblem, rentForPeriod } from "./tenancies.ts";

// Property tests (CLAUDE.md: date and money maths) for the rent rules of US-13 and US-14. Each property is a
// promise from the functions' doc comments, checked over generated inputs instead of a few examples.

const pad = (n: number) => String(n).padStart(2, "0");

/** Calendar dates 2020–2035, biased towards month ends, where the month-end clamp lives (~22% of samples, measured). */
const isoDate = fc
  .record({
    y: fc.integer({ min: 2020, max: 2035 }),
    m: fc.integer({ min: 1, max: 12 }),
    d: fc.oneof(fc.integer({ min: 1, max: 31 }), fc.constantFrom(28, 29, 30, 31)),
  })
  .map(({ y, m, d }) => `${y}-${pad(m)}-${pad(Math.min(d, daysInMonth(y, m)))}`);

const months = fc.oneof(fc.integer({ min: 1, max: 120 }), fc.constantFrom(1, 2, 11, 12, 13, 24, 120));
/** Money in sen: positive whole numbers, with the small edges. */
const sen = fc.oneof(fc.integer({ min: 1, max: 10_000_000 }), fc.constantFrom(1, 99, 100, 180000));

/** Up to 6 amendments for a tenancy of `duration` months, one per starting month (the database's rule). */
const amendmentsFor = (duration: number) =>
  fc.uniqueArray(
    fc.record({ effectivePeriodNo: fc.integer({ min: 1, max: duration }), monthlyRentSen: sen }),
    { maxLength: 6, selector: (a) => a.effectivePeriodNo },
  );

const tenancy = months.chain((duration) =>
  fc.record({ duration: fc.constant(duration), initial: sen, amendments: amendmentsFor(duration) }),
);

const rents = ({
  duration,
  initial,
  amendments,
}: {
  duration: number;
  initial: number;
  amendments: { effectivePeriodNo: number; monthlyRentSen: number }[];
}) => Array.from({ length: duration }, (_, i) => rentForPeriod(i + 1, initial, amendments));

test("TC-TEN-009.4 property: with no amendments every month is the initial rent", () => {
  fc.assert(
    fc.property(months, sen, (duration, initial) => {
      expect(rents({ duration, initial, amendments: [] })).toEqual(Array(duration).fill(initial));
    }),
  );
});

test("TC-TEN-009.5 property: months before the first amendment keep the initial rent; an amendment's own month uses it", () => {
  fc.assert(
    fc.property(tenancy, (t) => {
      const r = rents(t);
      const first = Math.min(...t.amendments.map((a) => a.effectivePeriodNo), t.duration + 1);
      expect(r.slice(0, first - 1).every((x) => x === t.initial)).toBe(true);
      for (const a of t.amendments) expect(r[a.effectivePeriodNo - 1]).toBe(a.monthlyRentSen);
    }),
  );
});

test("TC-TEN-009.6 property: the rent changes only in a month an amendment starts", () => {
  fc.assert(
    fc.property(tenancy, (t) => {
      const r = rents(t);
      const starts = new Set(t.amendments.map((a) => a.effectivePeriodNo));
      for (let p = 2; p <= t.duration; p++) {
        if (!starts.has(p)) expect(r[p - 1]).toBe(r[p - 2]);
      }
    }),
  );
});

test("TC-TEN-009.7 property: the order amendments were entered in never matters", () => {
  fc.assert(
    fc.property(
      tenancy.chain((t) =>
        fc.tuple(fc.constant(t), fc.shuffledSubarray(t.amendments, { minLength: t.amendments.length })),
      ),
      ([t, shuffled]) => {
        expect(rents({ ...t, amendments: shuffled })).toEqual(rents(t));
      },
    ),
  );
});

/** A tenancy start and a "today" around it: before, on, or after the start. */
const startAndToday = fc.tuple(isoDate, months, isoDate);

test("TC-TEN-005.4 property: a past start needs an answer; a start today or later must not have a month", () => {
  fc.assert(
    fc.property(startAndToday, ([startDate, durationMonths, today]) => {
      const missing = paidUpToProblem({ startDate, durationMonths, paidUpTo: undefined }, today);
      const nothingPaid = paidUpToProblem({ startDate, durationMonths, paidUpTo: null }, today);
      const firstMonth = paidUpToProblem(
        { startDate, durationMonths, paidUpTo: startDate.slice(0, 7) },
        today,
      );
      if (startDate < today) {
        expect([missing, nothingPaid, firstMonth]).toEqual(["required", null, null]);
      } else {
        expect([missing, nothingPaid, firstMonth]).toEqual([null, null, "not_allowed"]);
      }
    }),
  );
});

test("TC-TEN-005.5 property: every month with rent due is accepted; the months just outside are not", () => {
  fc.assert(
    fc.property(isoDate, months, (startDate, durationMonths) => {
      const today = "2099-12-31"; // every start is in the past
      const dueMonths = rentPeriods(startDate, durationMonths).map((p) => p.dueDate.slice(0, 7));
      for (const m of dueMonths)
        expect(paidUpToProblem({ startDate, durationMonths, paidUpTo: m }, today)).toBeNull();
      const [y, mo] = startDate.split("-").map(Number) as [number, number];
      const before = mo === 1 ? `${y - 1}-12` : `${y}-${pad(mo - 1)}`;
      const last = dueMonths.at(-1) as string;
      const [ly, lm] = last.split("-").map(Number) as [number, number];
      const after = lm === 12 ? `${ly + 1}-01` : `${ly}-${pad(lm + 1)}`;
      expect(paidUpToProblem({ startDate, durationMonths, paidUpTo: before }, today)).toBe("outside");
      expect(paidUpToProblem({ startDate, durationMonths, paidUpTo: after }, today)).toBe("outside");
    }),
  );
});

test("TC-TEN-005.6 property: paid up to month k marks exactly the first k months, with no gaps", () => {
  fc.assert(
    fc.property(
      fc
        .tuple(isoDate, months)
        .chain(([s, d]) => fc.tuple(fc.constant(s), fc.constant(d), fc.integer({ min: 0, max: d }))),
      ([startDate, durationMonths, k]) => {
        const periods = rentPeriods(startDate, durationMonths);
        const paidUpTo = k === 0 ? null : periods[k - 1]?.dueDate.slice(0, 7);
        expect(periods.map((p) => isMigrated(p.dueDate, paidUpTo))).toEqual(periods.map((_, i) => i < k));
      },
    ),
  );
});

/** A deposit entry's refund part: each field present, null, or left out, with the 0 and empty-note edges. */
const maybe = <T>(arb: fc.Arbitrary<T>) => fc.oneof(arb, fc.constant(null), fc.constant(undefined));
const refund = fc.record({
  refundedAmountSen: maybe(fc.oneof(fc.integer({ min: 0, max: 100_000_000 }), fc.constant(0))),
  refundedOn: maybe(isoDate),
  refundNote: maybe(
    fc.oneof(fc.string({ maxLength: 20 }), fc.constantFrom("", "  ", "RM 400 for wall repair")),
  ),
});

test("TC-TEN-010.6 property: a refund date or note is accepted only with the refunded amount (0 counts)", () => {
  fc.assert(
    fc.property(fc.constantFrom(...DEPOSIT_TYPES), sen, refund, (type, amountReceivedSen, r) => {
      const result = DepositInput.safeParse({ type, amountReceivedSen, ...r });
      // A blank note is no note (optionalText turns it into null).
      const hasNote = r.refundNote != null && r.refundNote.trim() !== "";
      const expected = r.refundedAmountSen != null || (r.refundedOn == null && !hasNote);
      expect(result.success).toBe(expected);
      if (result.success) {
        // Recorded as typed: the amounts come back unchanged, nothing worked out from them (BR-09).
        expect(result.data.amountReceivedSen).toBe(amountReceivedSen);
        expect(result.data.refundedAmountSen ?? null).toBe(r.refundedAmountSen ?? null);
      }
    }),
  );
});

test("TC-TEN-010.7 property: negative or fractional sen are refused, for both amounts", () => {
  const bad = fc.oneof(
    fc.integer({ min: -100_000_000, max: -1 }),
    fc.constant(-1),
    fc.double({ min: 0.01, max: 1e6, noInteger: true, noNaN: true }),
  );
  fc.assert(
    fc.property(bad, fc.boolean(), (amount, asRefund) => {
      const input = asRefund
        ? { type: "security", amountReceivedSen: 100, refundedAmountSen: amount }
        : { type: "security", amountReceivedSen: amount };
      expect(DepositInput.safeParse(input).success).toBe(false);
    }),
  );
});
