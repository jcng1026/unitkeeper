import type { UnitStatus } from "@unitkeeper/shared";
import { useTranslation } from "react-i18next";

/** Colour of the dot per status (prototype): vacant stands out (needs a renter), occupied is calm. */
const TONE: Record<UnitStatus, string> = {
  vacant: "acc",
  reserved: "warn",
  occupied: "pos",
  notice_given: "warn",
  unavailable: "",
};

export function UnitStatusLabel({ status }: { status: UnitStatus }) {
  const { t } = useTranslation();
  return <span className={`status ${TONE[status]}`}>{t(`st_${status}`)}</span>;
}
