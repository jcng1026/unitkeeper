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
