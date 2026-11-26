import { describe, expect, test } from "vitest";
import { DIGEST_LIST_LIMIT } from "../modules/reminders/run.ts";
import { type DigestItem, type DigestParams, digestMail } from "./templates.ts";

// US-23 (FR-NOT-005/009, CR-010): the digest email on its own, every section in both languages.
const item = (n: number, extra: Partial<DigestItem> = {}): DigestItem => ({
  propertyName: "Residensi Aman",
  unitNumber: `B-12-${n}`,
  date: "2027-03-15",
  ...extra,
});
const full: DigestParams = {
  counts: { due: 1, overdue: 1, renewals: 1, ended: 1 },
  due: [item(1, { amountSen: 180000, days: 0 })],
  overdue: [item(2, { amountSen: 95050, days: 1 })],
  renewals: [item(3, { date: "2028-01-14" })],
  ended: [item(4, { date: "2027-03-09" })],
};

describe("TC-NOT-008 US-23 digest email", () => {
  test("every section, in English: amounts, dates, days, and the link", () => {
    const mail = digestMail({ to: "a@x.test", lang: "en", params: full, link: "https://uk.test/" });
    expect(mail.subject).toBe(
      "UnitKeeper today · Rent due soon: 1; Rent overdue: 1; Tenancies ending soon (renewal): 1; Tenancies ended but not closed: 1",
    );
    expect(mail.text).toContain("Rent due soon (1)\n- B-12-1, Residensi Aman · RM 1,800.00 · due 15/03/2027");
    expect(mail.text).toContain("Rent overdue (1)\n- B-12-2, Residensi Aman · RM 950.50 · 1 day overdue");
    expect(mail.text).toContain("- B-12-3, Residensi Aman · ends 14/01/2028");
    expect(mail.text).toContain("- B-12-4, Residensi Aman · ended 09/03/2027");
    expect(mail.text).toContain("Open UnitKeeper: https://uk.test/");
  });

  test("in 中文", () => {
    const mail = digestMail({ to: "a@x.test", lang: "zh-CN", params: full, link: "https://uk.test/" });
    expect(mail.subject).toMatch(/^UnitKeeper 今日提醒 · 即将到期的租金：1；逾期租金：1；/);
    expect(mail.text).toContain("- B-12-1，Residensi Aman · RM 1,800.00 · 15/03/2027 到期");
    expect(mail.text).toContain("- B-12-2，Residensi Aman · RM 950.50 · 逾期 1 天");
    expect(mail.text).toContain("- B-12-3，Residensi Aman · 14/01/2028 结束");
    expect(mail.text).not.toMatch(/[A-Za-z]{4,} (due|overdue|ends|ended)\b/);
  });

  test("empty sections are left out; a long list is cut and the rest counted", () => {
    const many = Array.from({ length: DIGEST_LIST_LIMIT }, (_, i) => item(i, { amountSen: 100 }));
    const mail = digestMail({
      to: "a@x.test",
      lang: "en",
      params: {
        counts: { due: 0, overdue: 25, renewals: 0, ended: 0 },
        due: [],
        overdue: many,
        renewals: [],
        ended: [],
      },
      link: "https://uk.test/",
    });
    expect(mail.subject).toBe("UnitKeeper today · Rent overdue: 25");
    expect(mail.text).not.toContain("Rent due soon");
    expect(mail.text).not.toContain("Tenancies");
    expect(mail.text.match(/^- B-12-/gm)).toHaveLength(DIGEST_LIST_LIMIT);
    expect(mail.text).toContain("- and 5 more in UnitKeeper");
  });
});
