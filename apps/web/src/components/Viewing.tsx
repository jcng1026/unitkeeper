import { OVERLAP_DECLINE_REASON, type ViewingStatus } from "@unitkeeper/shared";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import type { Viewing, ViewingPerson } from "../api/viewings.ts";

/** "Sat 20 Mar, 14:00–14:30" in the reader's language, Malaysia time. */
export function useViewingTime() {
  const { i18n } = useTranslation();
  const locale = i18n.language === "zh-CN" ? "zh-CN" : "en-GB";
  const tz = "Asia/Kuala_Lumpur";
  const day = new Intl.DateTimeFormat(locale, {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: tz,
  });
  const hm = new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: tz,
  });
  return {
    day: (iso: string) => day.format(new Date(iso)),
    time: (iso: string) => hm.format(new Date(iso)),
    span: (v: { startsAt: string; durationMin: number }) =>
      `${hm.format(new Date(v.startsAt))}–${hm.format(new Date(new Date(v.startsAt).getTime() + v.durationMin * 60_000))}`,
    full: (v: { startsAt: string; durationMin: number }) =>
      `${day.format(new Date(v.startsAt))}, ${hm.format(new Date(v.startsAt))}–${hm.format(
        new Date(new Date(v.startsAt).getTime() + v.durationMin * 60_000),
      )}`,
  };
}

const TONE: Record<ViewingStatus, string> = {
  requested: "warn",
  scheduled: "pos",
  declined: "neg",
  expired: "",
  cancelled: "",
  completed_interested: "pos",
  completed_not_interested: "",
  no_show: "neg",
  converted: "acc",
};

export function ViewingStatusLabel({ status }: { status: ViewingStatus }) {
  const { t } = useTranslation();
  return <span className={`status ${TONE[status]}`}>{t(`vst_${status}`)}</span>;
}

/** A declined or cancelled viewing's reason; the automatic ones in the reader's language. */
export const reasonText = (t: TFunction, reason: string | null) =>
  reason === OVERLAP_DECLINE_REASON
    ? t("viewingOverlapReason")
    : // FR-VIEW-015 and FR-AUTH-011: the app's own reasons, in the reader's language.
      reason === "replaced"
      ? t("viewingReplacedReason")
      : reason === "deactivated"
        ? t("viewingDeactivatedReason")
        : reason === "original_cancelled"
          ? t("viewingOriginalCancelledReason")
          : reason;

const who = (t: TFunction, p: ViewingPerson) =>
  `${p.name} (${t(p.role === "admin" ? "roleAdmin" : "roleAgent")})`;

/**
 * US-28 (FR-VIEW-003, BR-07): who is responsible and who goes. One person: "Tan — Assigned & attending". Two:
 * the assigned person in red labelled "Assigned", the attending person in blue labelled "Attending". The colour
 * is never the only cue: the label is always there (NFR-ACC-001).
 */
export function ViewingPeople({
  v,
  compact = false,
}: {
  v: Pick<Viewing, "assigned" | "attending">;
  compact?: boolean;
}) {
  const { t } = useTranslation();
  if (v.assigned.id === v.attending.id) {
    return (
      <span className={`people ${compact ? "compact" : ""}`}>
        <span className="person">
          <span className="pdot assigned" aria-hidden="true" />
          <span className="pdot attending" aria-hidden="true" />
          {who(t, v.assigned)} — {t("assignedAndAttending")}
        </span>
      </span>
    );
  }
  return (
    <span className={`people ${compact ? "compact" : ""}`}>
      <span className="person assigned-text">
        <span className="pdot assigned" aria-hidden="true" />
        {who(t, v.assigned)} — {t("assignedLabel")}
      </span>
      <span className="person attending-text">
        <span className="pdot attending" aria-hidden="true" />
        {who(t, v.attending)} — {t("attendingLabel")}
      </span>
    </span>
  );
}

/** A viewing in a list: when and where, its status, and who. Opens the viewing. */
export function ViewingRow({ v }: { v: Viewing }) {
  const time = useViewingTime();
  return (
    <Link to={`/viewings/${v.id}`} className="row link viewing-row">
      <span className="grow">
        <span className="l1">
          {time.full(v)} · {v.unitNumber}, {v.propertyName}
        </span>
        <span className="l2 wrap">
          <ViewingStatusLabel status={v.status} /> <ViewingPeople v={v} compact />
        </span>
      </span>
    </Link>
  );
}
