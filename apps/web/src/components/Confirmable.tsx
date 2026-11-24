import { useMutation } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { errorMessage } from "../lib/errors.ts";
import { FormError } from "./AuthShell.tsx";

/**
 * An action that needs a second, deliberate click: the first opens a short explanation and a confirm button
 * (no pop-up dialog, so it works the same on a phone and with a keyboard). NFR-USE-003.
 */
export function Confirmable(props: {
  icon: ReactNode;
  label: string;
  help: string;
  warning?: string;
  confirmLabel: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <div className="confirmable">
      <button type="button" className="row link" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        {props.icon}
        <span className="grow">
          <span className="l1">{props.label}</span>
          <span className="l2 wrap">{props.help}</span>
        </span>
      </button>
      {open && (
        <div className="confirm-box">
          {props.warning && <p className="warn-text">{props.warning}</p>}
          <div className="btns">
            <button
              type="button"
              className={`btn ${props.danger ? "danger" : ""}`}
              disabled={props.busy}
              onClick={() => {
                props.onConfirm();
                setOpen(false);
              }}
            >
              {props.busy && <span className="spin" aria-hidden="true" />}
              {props.confirmLabel}
            </button>
            <button type="button" className="btn secondary" onClick={() => setOpen(false)}>
              {t("cancel")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * CR-008: "Delete …" at the bottom of a record's page, Admin only (the pages are). Soft delete: the record leaves
 * every list, and the audit log keeps who deleted it. When something still depends on it, the server says what
 * (409), shown here.
 */
export function DeleteRecord(props: {
  label: string;
  help: string;
  confirmLabel: string;
  remove: () => Promise<unknown>;
  onDeleted: () => void | Promise<void>;
}) {
  const remove = useMutation({ mutationFn: props.remove, onSuccess: props.onDeleted });
  const { t } = useTranslation();
  return (
    <section className="section">
      <div className="card list">
        <Confirmable
          icon={<Trash2 size={20} strokeWidth={1.5} aria-hidden="true" className="t3" />}
          label={props.label}
          help={props.help}
          confirmLabel={props.confirmLabel}
          danger
          busy={remove.isPending}
          onConfirm={() => remove.mutate()}
        />
        {remove.error && (
          <div className="row">
            <FormError>{errorMessage(t, remove.error)}</FormError>
          </div>
        )}
      </div>
    </section>
  );
}
