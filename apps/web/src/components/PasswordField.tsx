import { ArrowBigUp, Eye, EyeOff } from "lucide-react";
import { type KeyboardEvent, useId, useState } from "react";
import { useTranslation } from "react-i18next";

/** Password input with show/hide and a Caps Lock warning (prototype option C). */
export function PasswordField({
  label,
  value,
  onChange,
  autoComplete,
  error,
  help,
  disabled,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: "current-password" | "new-password";
  error?: string;
  help?: string;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [show, setShow] = useState(false);
  const [caps, setCaps] = useState(false);
  const checkCaps = (e: KeyboardEvent<HTMLInputElement>) => setCaps(e.getModifierState("CapsLock"));

  return (
    <div className={`field ${error ? "err" : ""}`}>
      <label htmlFor={id}>{label}</label>
      <div className="pw-wrap">
        <input
          id={id}
          type={show ? "text" : "password"}
          autoComplete={autoComplete}
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={checkCaps}
          onKeyUp={checkCaps}
          aria-invalid={!!error}
          aria-describedby={help || error ? `${id}-note` : undefined}
        />
        <button
          type="button"
          className="icon-btn"
          aria-label={t(show ? "hidePassword" : "showPassword")}
          aria-pressed={show}
          onClick={() => setShow((v) => !v)}
        >
          {show ? <EyeOff size={18} strokeWidth={1.5} /> : <Eye size={18} strokeWidth={1.5} />}
        </button>
      </div>
      {caps && (
        <span className="caps">
          <ArrowBigUp size={14} strokeWidth={1.5} aria-hidden="true" />
          {t("capsOn")}
        </span>
      )}
      {(error || help) && (
        <span id={`${id}-note`} className={error ? "errmsg" : "help"}>
          {error ?? help}
        </span>
      )}
    </div>
  );
}
