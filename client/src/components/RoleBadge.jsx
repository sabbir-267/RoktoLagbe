import { ShieldCheck, Stethoscope, Building2 } from "lucide-react";
import useT from "../i18n/useT";
import layout from "../i18n/layout";

// Small round badge on a profile picture showing the account's role.
// Fixed colours (not palette classes), so they look the same in light and dark mode.
const ROLES = {
  admin: { Icon: ShieldCheck, bg: "bg-[#7c3aed]", label: "roleAdmin" },
  doctor: { Icon: Stethoscope, bg: "bg-[#1a66d9]", label: "roleDoctor" },
  bank_staff: { Icon: Building2, bg: "bg-[#0e9f6e]", label: "roleStaff" },
};

function RoleBadge({ role, size = 14, className = "" }) {
  const { t } = useT(layout);
  const r = ROLES[role];
  if (!r) return null;
  const { Icon } = r;
  return (
    <span
      role="img"
      aria-label={t(r.label)}
      title={t(r.label)}
      className={`absolute -bottom-0.5 -right-0.5 flex items-center justify-center rounded-full p-[2px] text-[#fff] ring-2 ring-white ${r.bg} ${className}`}
    >
      <Icon size={size} strokeWidth={2.5} />
    </span>
  );
}

// Wrap a profile picture to put the role badge on its corner (admin, doctor, bank staff)
export default function WithRole({ role, badgeSize, children }) {
  if (!ROLES[role]) return children;
  return (
    <span className="relative inline-flex shrink-0">
      {children}
      <RoleBadge role={role} size={badgeSize} />
    </span>
  );
}
