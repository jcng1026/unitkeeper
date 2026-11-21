import { type ClipboardEvent, type KeyboardEvent, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";

/**
 * Six boxes for the 6-digit code. Typing moves to the next box, Backspace goes back, and pasting
 * "482913" (or "482 913") fills all six. The phone shows a number pad, and the first box offers the
 * code from an SMS or password manager via autocomplete="one-time-code".
 */
export function OtpInput({
  value,
  onChange,
  invalid,
  disabled,
  label,
}: {
  value: string;
  onChange: (value: string) => void;
  invalid?: boolean;
  disabled?: boolean;
  label: string;
}) {
  const { t } = useTranslation();
  const boxes = useRef<(HTMLInputElement | null)[]>([]);
  const digits = Array.from({ length: 6 }, (_, i) => value[i] ?? "");
  const focus = (i: number) => boxes.current[Math.max(0, Math.min(5, i))]?.focus();

  // After a wrong code the boxes empty; put the cursor back in the first one, so the next code can be typed
  // straight away. The boxes are disabled while checking, which is what took the cursor away.
  useEffect(() => {
    if (invalid && !disabled) boxes.current[0]?.focus();
  }, [invalid, disabled]);

  function setFrom(index: number, typed: string) {
    const clean = typed.replace(/\D/g, "");
    if (!clean) return;
    const next = [...digits];
    for (let k = 0; k < clean.length && index + k < 6; k++) next[index + k] = clean[k] ?? "";
    onChange(next.join(""));
    focus(index + clean.length);
  }

  function onKeyDown(i: number, e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Backspace" && !digits[i] && i > 0) {
      const next = [...digits];
      next[i - 1] = "";
      onChange(next.join(""));
      focus(i - 1);
      e.preventDefault();
    } else if (e.key === "ArrowLeft") focus(i - 1);
    else if (e.key === "ArrowRight") focus(i + 1);
  }

  function onPaste(i: number, e: ClipboardEvent<HTMLInputElement>) {
    e.preventDefault();
    setFrom(i, e.clipboardData.getData("text"));
  }

  return (
    <div className={`otp-row ${invalid ? "err" : ""}`} role="group" aria-label={label}>
      {digits.map((d, i) => (
        <input
          // Six fixed positions: the index is the identity.
          key={i}
          ref={(el) => {
            boxes.current[i] = el;
          }}
          className={d ? "filled" : undefined}
          inputMode="numeric"
          pattern="[0-9]*"
          maxLength={i === 0 ? 6 : 1}
          autoComplete={i === 0 ? "one-time-code" : "off"}
          aria-label={t("digitN", { n: i + 1 })}
          aria-invalid={invalid || undefined}
          value={d}
          disabled={disabled}
          // Selecting on focus means typing replaces the digit instead of being blocked by maxLength.
          onFocus={(e) => e.target.select()}
          onChange={(e) => {
            const typed = e.target.value;
            if (typed === "") {
              const next = [...digits];
              next[i] = "";
              onChange(next.join(""));
            } else {
              // A whole code (autofill into the first box) fills all six; otherwise keep the newest digit.
              setFrom(i, typed.length >= 6 ? typed : typed.slice(-1));
            }
          }}
          onKeyDown={(e) => onKeyDown(i, e)}
          onPaste={(e) => onPaste(i, e)}
        />
      ))}
    </div>
  );
}
