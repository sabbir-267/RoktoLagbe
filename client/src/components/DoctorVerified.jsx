import { BadgeCheck } from "lucide-react";
import useT from "../i18n/useT";
import doctors from "../i18n/doctors";

// Green "Verified" label shown beside an approved doctor's name
export default function DoctorVerified({ className = "" }) {
  const { t } = useT(doctors);
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-0.5 rounded-full bg-green-50 px-1.5 py-0.5 text-[11px] font-semibold leading-none text-green-700 ring-1 ring-green-200 ${className}`}
    >
      <BadgeCheck size={13} strokeWidth={2.5} aria-hidden="true" />
      {t("verified")}
    </span>
  );
}
