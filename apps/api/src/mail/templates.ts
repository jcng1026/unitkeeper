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
