import { Star } from "lucide-react";

// Read-only stars, e.g. ★★★★☆
export function Stars({ value = 0, size = 14, className = "" }) {
  return (
    <span className={`inline-flex items-center gap-0.5 ${className}`} aria-label={`${value} / 5`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Star key={n} size={size} className={n <= Math.round(value) ? "fill-amber-400 text-amber-400" : "text-gray-300"} />
      ))}
    </span>
  );
}

// A donor's average, e.g. "★ 4.8 (12)"; nothing when they have no ratings yet
export function RatingBadge({ rating, className = "" }) {
  if (!rating?.count) return null;
  return (
    <span className={`inline-flex items-center gap-1 text-xs font-semibold text-amber-600 ${className}`} title={`${rating.avg} / 5`}>
      <Star size={13} className="fill-amber-400 text-amber-400" />
      {Number(rating.avg).toFixed(1)}
      <span className="font-normal text-gray-400">({rating.count})</span>
    </span>
  );
}

// Pick 1-5 stars. labelFor(n) gives each button's accessible name.
export function StarPicker({ value, onChange, labelFor = (n) => `${n}`, size = 28, disabled = false }) {
  return (
    <div className="flex items-center gap-1">
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          disabled={disabled}
          onClick={() => onChange(n)}
          aria-label={labelFor(n)}
          aria-pressed={n <= value}
          className="rounded p-0.5 transition hover:scale-110 disabled:opacity-60"
        >
          <Star size={size} className={n <= value ? "fill-amber-400 text-amber-400" : "text-gray-300"} />
        </button>
      ))}
    </div>
  );
}
