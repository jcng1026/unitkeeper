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

/**
 * FR-NOT-002/008/009: a rent reminder by email, in the Admin's language. Only the property, unit, amount, due date
 * and a link: never the renter's name, phone or ID (FR-NOT-009).
 */
export function rentReminderMail(opts: {
  to: string;
  lang: Lang;
  kind: "rent_d7" | "rent_due" | "rent_overdue";
  params: {
    propertyName: string;
    unitNumber: string;
    amountSen: number;
    dueDate: string;
    daysOverdue: number;
  };
  link: string;
}): Mail {
  const p = opts.params;
  const place = `${p.unitNumber}, ${p.propertyName}`;
  const amount = formatRM(p.amountSen);
  const due = formatDate(p.dueDate);
  if (opts.lang === "zh-CN") {
    const subject =
      opts.kind === "rent_d7"
        ? `${due} 租金到期：${place}`
        : opts.kind === "rent_due"
          ? `今天租金到期：${place}`
          : `租金逾期 ${p.daysOverdue} 天：${place}`;
    return {
      to: opts.to,
      subject,
      text: [
        place,
        `金额：${amount}`,
        `到期日：${due}`,
        ...(opts.kind === "rent_overdue" ? [`已逾期 ${p.daysOverdue} 天`] : []),
        "",
        `在 UnitKeeper 中打开：${opts.link}`,
        "",
        "您收到此邮件是因为您是 UnitKeeper 的管理员。付款记录后，提醒即会停止。",
      ].join("\n"),
    };
  }
  const days = `${p.daysOverdue} day${p.daysOverdue === 1 ? "" : "s"}`;
  const subject =
    opts.kind === "rent_d7"
      ? `Rent due ${due}: ${place}`
      : opts.kind === "rent_due"
        ? `Rent due today: ${place}`
        : `Rent overdue ${days}: ${place}`;
  return {
    to: opts.to,
    subject,
    text: [
      place,
      `Amount: ${amount}`,
      `Due: ${due}`,
      ...(opts.kind === "rent_overdue" ? [`Overdue: ${days}`] : []),
      "",
      `Open in UnitKeeper: ${opts.link}`,
      "",
      "You get this because you're an Admin of UnitKeeper. Reminders stop once the payment is recorded.",
    ].join("\n"),
  };
}
