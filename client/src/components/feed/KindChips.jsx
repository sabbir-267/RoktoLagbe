import { POST_KINDS } from "../../services/posts";

// Pick the kind of post (story, thank you, awareness, question)
export default function KindChips({ value, onChange, t, label }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-1.5">
      {POST_KINDS.map((k) => (
        <button
          key={k}
          type="button"
          role="radio"
          aria-checked={value === k}
          onClick={() => onChange(k)}
          className={`rounded-full border px-3 py-1 text-xs font-semibold transition ${
            value === k
              ? "border-brand-red bg-brand-red text-white"
              : "border-gray-200 bg-white text-gray-600 hover:border-gray-300 hover:text-gray-900"
          }`}
        >
          {t(`kind_${k}`)}
        </button>
      ))}
    </div>
  );
}
