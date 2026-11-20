import i18n from "i18next";
import { initReactI18next } from "react-i18next";

// NFR-LOC-001: every key must exist in both languages; the i18n test fails if the key sets differ.
export const resources = {
  en: {
    translation: {
      stepSignIn: "Sign in",
      stepVerify: "Verify",
      loginHeading: "Sign in with your invited email",
      signInLead: "UnitKeeper is private. Accounts are created by an Admin's invitation.",
      email: "Email",
      password: "Password",
      showPassword: "Show password",
      hidePassword: "Hide password",
      continue: "Continue",
      forgot: "Forgot password",
      noAccount: "No account? Ask an Admin to invite you.",
      emailErr: "Enter your email address",
      passwordErr: "Enter your password",
      readyHint: "Next you'll need a 6-digit code from your authenticator app, so have your phone ready.",
      guideTitle: "Two steps, about 20 seconds",
      guideStep1: "Your email and password, the ones you set when you accepted the invitation.",
      guideStep2: "A 6-digit code from your authenticator app. Look for the UnitKeeper entry.",
      privateNet: "Private network connection",
      notYet: "Sign-in arrives in Sprint 1. This screen is the walking skeleton.",
      apiOk: "API connected",
      apiDown: "API not reachable",
    },
  },
  "zh-CN": {
    translation: {
      stepSignIn: "登录",
      stepVerify: "验证",
      loginHeading: "使用受邀邮箱登录",
      signInLead: "UnitKeeper 是私有系统，账户由管理员邀请创建。",
      email: "电子邮箱",
      password: "密码",
      showPassword: "显示密码",
      hidePassword: "隐藏密码",
      continue: "继续",
      forgot: "忘记密码",
      noAccount: "没有账户？请让管理员邀请您。",
      emailErr: "请输入电子邮箱",
      passwordErr: "请输入密码",
      readyHint: "下一步需要身份验证器应用中的 6 位验证码，请准备好手机。",
      guideTitle: "两个步骤，大约 20 秒",
      guideStep1: "您的邮箱和密码，即接受邀请时设置的那一组。",
      guideStep2: "身份验证器应用中的 6 位验证码，请找到 UnitKeeper 这一项。",
      privateNet: "私有网络连接",
      notYet: "登录功能将在第 1 个冲刺中完成，此页面为最小可运行骨架。",
      apiOk: "API 已连接",
      apiDown: "无法连接 API",
    },
  },
} as const;

export type Language = keyof typeof resources;

void i18n.use(initReactI18next).init({
  resources,
  lng: "en",
  fallbackLng: "en",
  interpolation: { escapeValue: false }, // React already escapes output
});

export default i18n;
