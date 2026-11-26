import { formatDate, formatRM } from "@unitkeeper/shared";
import type { Mail } from "./mailer.ts";

type Lang = "en" | "zh-CN";

/** Invitation email (FR-AUTH-001/002), in the invitee's language. Contains no renter personal data (FR-NOT-009). */
export function invitationMail(opts: { to: string; name: string; link: string; lang: Lang }): Mail {
  if (opts.lang === "zh-CN") {
    return {
      to: opts.to,
      subject: "您已受邀使用 UnitKeeper",
      text: [
        `${opts.name}，您好：`,
        "",
        "您已受邀使用 UnitKeeper。请在 72 小时内打开以下链接，设置密码和两步验证：",
        opts.link,
        "",
        "此链接只能使用一次。如果您没有预期收到此邮件，请忽略。",
      ].join("\n"),
    };
  }
  return {
    to: opts.to,
    subject: "You're invited to UnitKeeper",
    text: [
      `Hello ${opts.name},`,
      "",
      "You've been invited to UnitKeeper. Open this link within 72 hours to set your password and two-step verification:",
      opts.link,
      "",
      "The link works once. If you weren't expecting this email, you can ignore it.",
    ].join("\n"),
  };
}

/** Password reset email (FR-AUTH-008), in the user's language. */
export function passwordResetMail(opts: { to: string; name: string; link: string; lang: Lang }): Mail {
  if (opts.lang === "zh-CN") {
    return {
      to: opts.to,
      subject: "重设您的 UnitKeeper 密码",
      text: [
        `${opts.name}，您好：`,
        "",
        "请在 1 小时内打开以下链接，设置新密码：",
        opts.link,
        "",
        "此链接只能使用一次。设置新密码后，您在所有设备上都会被登出，下次登录仍需输入两步验证码。",
        "如果您没有申请重设密码，请忽略此邮件，您的密码不会改变。",
      ].join("\n"),
    };
  }
  return {
    to: opts.to,
    subject: "Reset your UnitKeeper password",
    text: [
      `Hello ${opts.name},`,
      "",
      "Open this link within 1 hour to choose a new password:",
      opts.link,
      "",
      "The link works once. Setting a new password signs you out everywhere, and your next login still asks for your two-step code.",
      "If you didn't ask for this, ignore this email; your password stays the same.",
    ].join("\n"),
  };
}

/** One line of the digest: a rent month (amount, due date, days overdue) or a tenancy (its end date). */
export interface DigestItem {
  propertyName: string;
  unitNumber: string;
  date: string;
  amountSen?: number;
  days?: number;
}

/** US-23 (FR-NOT-005): what the digest lists, and how many of each there are in all (a list may be cut short). */
export interface DigestParams {
  counts: { due: number; overdue: number; renewals: number; ended: number };
  due: DigestItem[];
  overdue: DigestItem[];
  renewals: DigestItem[];
  ended: DigestItem[];
}

/**
 * US-23 (FR-NOT-005/008/009, CR-010): the Admin's one email of the morning, in their language: rent due soon, rent
 * overdue, tenancies ending soon, tenancies ended but not closed. Only property, unit, amount and dates, and a
 * link: never the renter's name, phone or ID (FR-NOT-009). Sections with nothing in them are left out.
 */
export function digestMail(opts: { to: string; lang: Lang; params: DigestParams; link: string }): Mail {
  const zh = opts.lang === "zh-CN";
  const { counts } = opts.params;
  const place = (i: DigestItem) =>
    zh ? `${i.unitNumber}，${i.propertyName}` : `${i.unitNumber}, ${i.propertyName}`;
  const money = (i: DigestItem) => formatRM(i.amountSen ?? 0);
  const days = (n: number) => (zh ? `${n} 天` : `${n} day${n === 1 ? "" : "s"}`);
  const all: { title: string; total: number; items: DigestItem[]; line: (i: DigestItem) => string }[] = [
    {
      title: zh ? "即将到期的租金" : "Rent due soon",
      total: counts.due,
      items: opts.params.due,
      line: (i) =>
        zh
          ? `${place(i)} · ${money(i)} · ${formatDate(i.date)} 到期`
          : `${place(i)} · ${money(i)} · due ${formatDate(i.date)}`,
    },
    {
      title: zh ? "逾期租金" : "Rent overdue",
      total: counts.overdue,
      items: opts.params.overdue,
      line: (i) =>
        zh
          ? `${place(i)} · ${money(i)} · 逾期 ${days(i.days ?? 0)}`
          : `${place(i)} · ${money(i)} · ${days(i.days ?? 0)} overdue`,
    },
    {
      title: zh ? "即将到期的租约（续约）" : "Tenancies ending soon (renewal)",
      total: counts.renewals,
      items: opts.params.renewals,
      line: (i) =>
        zh ? `${place(i)} · ${formatDate(i.date)} 结束` : `${place(i)} · ends ${formatDate(i.date)}`,
    },
    {
      title: zh ? "已结束但未结算的租约" : "Tenancies ended but not closed",
      total: counts.ended,
      items: opts.params.ended,
      line: (i) =>
        zh ? `${place(i)} · ${formatDate(i.date)} 已结束` : `${place(i)} · ended ${formatDate(i.date)}`,
    },
  ];
  const sections = all.filter((s) => s.total > 0);
  const summary = sections.map((s) => `${s.title}${zh ? "：" : ": "}${s.total}`).join(zh ? "；" : "; ");
  const body = sections.flatMap((s) => {
    const more = s.total - s.items.length;
    return [
      `${s.title} (${s.total})`,
      ...s.items.map((i) => `- ${s.line(i)}`),
      ...(more > 0
        ? [zh ? `- 另有 ${more} 项，请在 UnitKeeper 中查看` : `- and ${more} more in UnitKeeper`]
        : []),
      "",
    ];
  });
  return {
    to: opts.to,
    subject: zh ? `UnitKeeper 今日提醒 · ${summary}` : `UnitKeeper today · ${summary}`,
    text: [
      ...body,
      zh ? `在 UnitKeeper 中打开：${opts.link}` : `Open UnitKeeper: ${opts.link}`,
      "",
      zh
        ? "您收到此邮件是因为您是 UnitKeeper 的管理员。每天早上最多一封；没有需要处理的事项时不会发送。"
        : "You get this because you're an Admin of UnitKeeper: one email a morning at most, and none when nothing needs attention.",
    ].join("\n"),
  };
}
