import { useEffect, useRef } from "react";
import { X } from "lucide-react";

// Closes on Escape and stops the page behind from scrolling while open
function useModalBehaviour(onClose) {
  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);
}

// Moves focus into the dialog when it opens (unless something inside already took it) and
// back to where it was when it closes
function useDialogFocus(ref) {
  useEffect(() => {
    const prev = document.activeElement;
    const el = ref.current;
    if (el && !el.contains(document.activeElement)) el.focus();
    return () => {
      if (prev && typeof prev.focus === "function" && document.contains(prev)) prev.focus();
    };
  }, [ref]);
}

// A simple dialog: a sheet from the bottom on phones, a centred card on larger screens
export default function FeedModal({ title, closeLabel, onClose, children }) {
  const dialogRef = useRef(null);
  useModalBehaviour(onClose);
  useDialogFocus(dialogRef);
  return (
    <div
      className="fixed inset-0 z-[70] flex items-end justify-center bg-black/50 sm:items-center sm:p-4"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-t-2xl bg-white p-5 shadow-xl outline-none sm:rounded-2xl"
      >
        <div className="flex items-start justify-between gap-3">
          <h2 className="text-lg font-semibold text-gray-900">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={closeLabel}
            className="-mr-1 -mt-1 rounded-lg p-1.5 text-gray-500 transition hover:bg-gray-100 hover:text-gray-800"
          >
            <X size={20} />
          </button>
        </div>
        <div className="mt-3">{children}</div>
      </div>
    </div>
  );
}

// A photo shown large on a dark background
export function ImageViewer({ src, alt, closeLabel, onClose }) {
  useModalBehaviour(onClose);
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={alt}
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/90 p-2 sm:p-6"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <button
        type="button"
        onClick={onClose}
        aria-label={closeLabel}
        autoFocus
        className="absolute right-3 top-3 rounded-full bg-white/10 p-2 text-white transition hover:bg-white/20"
      >
        <X size={22} />
      </button>
      <img src={src} alt={alt} className="max-h-full max-w-full rounded-lg object-contain" />
    </div>
  );
}
