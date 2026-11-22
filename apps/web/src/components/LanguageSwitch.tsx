import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { type Me, authApi, meKey } from "../api/auth.ts";
import i18n, { type Language } from "../i18n.ts";

/** Switch the interface language right now: every text re-renders, typed values stay (React state is kept). */
export function applyLanguage(lng: Language) {
  void i18n.changeLanguage(lng);
  document.documentElement.lang = lng;
}

/**
 * EN / 中文 (FR-AUTH-014). On the sign-in pages it only changes the screen; signed in, pass `onChange` to save
 * the choice (useSaveLanguage) so it follows the user to every device and into their emails.
 */
export function LanguageSwitch({ onChange }: { onChange?: (lng: Language) => void }) {
  const { t, i18n: current } = useTranslation();
  return (
    <div className="segs" role="group" aria-label={t("language")}>
      {(["en", "zh-CN"] as const).map((lng) => (
        <button
          key={lng}
          type="button"
          className="seg"
          aria-pressed={current.language === lng}
          onClick={() => {
            if (current.language === lng) return;
            applyLanguage(lng);
            onChange?.(lng);
          }}
        >
          {lng === "en" ? "EN" : "中文"}
        </button>
      ))}
    </div>
  );
}

/**
 * Saves the signed-in user's language (PATCH /me). The screen has already switched; if saving fails, it switches
 * back, so what you see always matches what is saved.
 */
export function useSaveLanguage() {
  const queryClient = useQueryClient();
  const save = useMutation({
    mutationFn: authApi.updateMe,
    onSuccess: ({ user }) => queryClient.setQueryData<Me | null>(meKey, user),
    onError: () => {
      const saved = queryClient.getQueryData<Me | null>(meKey)?.language;
      if (saved) applyLanguage(saved);
    },
  });
  return (lng: Language) => save.mutate(lng);
}
