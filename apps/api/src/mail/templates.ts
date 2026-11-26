import { formatDate, formatDateTime, formatRM } from "@unitkeeper/shared";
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

/**
 * One line of the digest: a rent month (amount, due date, days overdue), a tenancy (its end date) or a viewing
 * (its start, an ISO time, and who asked for or attends it: a user, never the prospect).
 */
export interface DigestItem {
  propertyName: string;
  unitNumber: string;
  date: string;
  amountSen?: number;
  days?: number;
  who?: string;
}

/** US-23 (FR-NOT-005): what the digest lists, and how many of each there are in all (a list may be cut short). */
export interface DigestParams {
  counts: {
    due: number;
    overdue: number;
    renewals: number;
    ended: number;
    requests?: number;
    viewings?: number;
  };
  /** US-38: viewing requests waiting for a decision; today's approved viewings (Sprint 5, so optional). */
  requests?: DigestItem[];
  viewings?: DigestItem[];
  due: DigestItem[];
  overdue: DigestItem[];
  renewals: DigestItem[];
  ended: DigestItem[];
}

/**
 * US-23 (FR-NOT-005/008/009, CR-010): the Admin's one email of the morning, in their language: viewing requests
 * waiting, today's viewings, rent due soon, rent overdue, tenancies ending soon, tenancies ended but not closed. Only property, unit, amount and dates, and a
 * link: never the renter's name, phone or ID (FR-NOT-009). Sections with nothing in them are left out.
 */
export function digestMail(opts: { to: string; lang: Lang; params: DigestParams; link: string }): Mail {
  const zh = opts.lang === "zh-CN";
  const { counts } = opts.params;
  const place = (i: DigestItem) =>
    zh ? `${i.unitNumber}，${i.propertyName}` : `${i.unitNumber}, ${i.propertyName}`;
  const money = (i: DigestItem) => formatRM(i.amountSen ?? 0);
  const days = (n: number) => (zh ? `${n} 天` : `${n} day${n === 1 ? "" : "s"}`);
  const time = (iso: string) => formatDateTime(iso).slice(11);
  const all: { title: string; total: number; items: DigestItem[]; line: (i: DigestItem) => string }[] = [
    {
      title: zh ? "待处理的看房申请" : "Viewing requests waiting",
      total: counts.requests ?? 0,
      items: opts.params.requests ?? [],
      line: (i) =>
        zh
          ? `${place(i)} · ${formatDateTime(i.date)} · ${i.who ?? ""} 申请`
          : `${place(i)} · ${formatDateTime(i.date)} · from ${i.who ?? ""}`,
    },
    {
      title: zh ? "今日看房" : "Viewings today",
      total: counts.viewings ?? 0,
      items: opts.params.viewings ?? [],
      line: (i) => `${time(i.date)} · ${place(i)} · ${i.who ?? ""}`,
    },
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

/** FR-NOT-007: the viewing notifications, sent by email straight away (not in the digest). */
export const VIEWING_KINDS = [
  "viewing_requested",
  "viewing_scheduled",
  "viewing_approved",
  "viewing_declined",
  "viewing_cancelled",
  "viewing_expired",
  "viewing_today",
  "viewing_move_requested",
  "viewing_handover_requested",
  "viewing_moved",
  "viewing_handed_over",
  "viewing_converted",
  "viewing_unit_unavailable",
] as const;
export type ViewingKind = (typeof VIEWING_KINDS)[number];

/** What a viewing notification carries: the unit, the time, and who asked; never the prospect (FR-NOT-009). */
export interface ViewingParams {
  unitNumber: string;
  propertyName: string;
  startsAt: string;
  durationMin: number;
  byName?: string | null;
  reason?: string | null;
}

/**
 * FR-NOT-007/008/009: one viewing notification by email, in the reader's language: the unit, property, time and
 * length, and a link. The prospect is never named.
 */
export function viewingMail(opts: {
  to: string;
  lang: Lang;
  kind: ViewingKind;
  params: ViewingParams;
  link: string;
}): Mail {
  const p = opts.params;
  const zh = opts.lang === "zh-CN";
  const place = zh ? `${p.unitNumber}，${p.propertyName}` : `${p.unitNumber}, ${p.propertyName}`;
  const when = `${formatDateTime(p.startsAt)} (${p.durationMin} ${zh ? "分钟" : "min"})`;
  const overlap = p.reason === "overlap";
  const reason = overlap
    ? zh
      ? "同一时间已批准了另一个看房。"
      : "Another viewing was approved for this time."
    : p.reason
      ? (zh ? "原因：" : "Reason: ") + p.reason
      : null;
  const subjects: Record<ViewingKind, [string, string]> = {
    viewing_requested: [
      `Viewing request from ${p.byName ?? "an Agent"}: ${place}`,
      `${p.byName ?? "代理"} 申请看房：${place}`,
    ],
    viewing_scheduled: [`Viewing booked for you: ${place}`, `已为您预约看房：${place}`],
    viewing_approved: [`Viewing approved: ${place}`, `看房已批准：${place}`],
    viewing_declined: [`Viewing request declined: ${place}`, `看房申请被拒绝：${place}`],
    viewing_cancelled: [`Viewing cancelled: ${place}`, `看房已取消：${place}`],
    viewing_expired: [`Viewing request expired: ${place}`, `看房申请已过期：${place}`],
    viewing_today: [`Viewing today: ${place}`, `今天看房：${place}`],
    viewing_move_requested: [
      `${p.byName ?? "An Agent"} asks to move a viewing: ${place}`,
      `${p.byName ?? "代理"} 申请更改看房时间：${place}`,
    ],
    viewing_handover_requested: [
      `${p.byName ?? "An Agent"} asks to hand over a viewing: ${place}`,
      `${p.byName ?? "代理"} 申请转交看房：${place}`,
    ],
    viewing_moved: [`Viewing moved: ${place}`, `看房时间已更改：${place}`],
    viewing_handed_over: [`Viewing handed over: ${place}`, `看房已转交：${place}`],
    viewing_converted: [
      `${place}: ${p.byName ?? "the Agent"}'s prospect wants to rent`,
      `${place}：${p.byName ?? "代理"} 的客户想租`,
    ],
    viewing_unit_unavailable: [
      `Unit no longer available for your viewing: ${place}`,
      `您看房的单位已不可用：${place}`,
    ],
  };
  const extra: Record<ViewingKind, [string, string] | null> = {
    viewing_requested: ["Approve or decline it in UnitKeeper.", "请在 UnitKeeper 中批准或拒绝。"],
    viewing_scheduled: null,
    viewing_approved: null,
    viewing_declined: null,
    viewing_cancelled: null,
    viewing_expired: ["Nobody decided on it before it was due to start.", "开始前无人处理此申请。"],
    viewing_today: null,
    viewing_move_requested: [
      "Approve or decline the new time in UnitKeeper.",
      "请在 UnitKeeper 中批准或拒绝新时间。",
    ],
    viewing_handover_requested: ["Approve or decline it in UnitKeeper.", "请在 UnitKeeper 中批准或拒绝。"],
    viewing_moved: null,
    viewing_handed_over: null,
    viewing_converted: ["Set the unit to Reserved in UnitKeeper.", "请在 UnitKeeper 中将单位设为已预订。"],
    viewing_unit_unavailable: [
      "The viewing stays booked; check with an Admin before you go.",
      "看房仍然保留；前往前请先与管理员确认。",
    ],
  };
  const more = extra[opts.kind];
  return {
    to: opts.to,
    subject: subjects[opts.kind][zh ? 1 : 0],
    text: [
      place,
      zh ? `时间：${when}` : `When: ${when}`,
      ...(reason && (opts.kind === "viewing_declined" || opts.kind === "viewing_cancelled") ? [reason] : []),
      ...(more ? [more[zh ? 1 : 0]] : []),
      "",
      zh ? `在 UnitKeeper 中打开：${opts.link}` : `Open in UnitKeeper: ${opts.link}`,
    ].join("\n"),
  };
}
