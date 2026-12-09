import { BadgeCheck } from "lucide-react";

// Verified donor tick: a deep-blue filled badge with a white check
export default function VerifiedTick({ size = 16, label, className = "" }) {
  return (
    <BadgeCheck
      size={size}
      fill="#0b4fc4"
      strokeWidth={2.25}
      className={`shrink-0 text-[#fff] ${className}`}
      aria-label={label}
      role="img"
    />
  );
}
