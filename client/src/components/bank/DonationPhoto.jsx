import { useEffect, useState } from "react";
import { ImageOff, X } from "lucide-react";
import { fetchBankDonationPhoto } from "../../services/banks";

// A donation record's picture. It is staff-only, so it is fetched with the login token
// and shown from a local blob URL. Click the thumbnail to see it full size.
export default function DonationPhoto({ bankId, recordId, version }) {
  const [state, setState] = useState({ url: null, failed: false });
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let url = null;
    let cancelled = false;
    fetchBankDonationPhoto(bankId, recordId)
      .then((blob) => {
        if (cancelled) return;
        url = URL.createObjectURL(blob);
        setState({ url, failed: false });
      })
      .catch(() => !cancelled && setState({ url: null, failed: true }));
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [bankId, recordId, version]);

  if (state.failed) {
    return (
      <span className="flex h-14 w-14 items-center justify-center rounded-lg bg-gray-100 text-gray-400" title="Picture unavailable">
        <ImageOff size={18} />
      </span>
    );
  }
  if (!state.url) return <span className="block h-14 w-14 animate-pulse rounded-lg bg-gray-100" />;

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="shrink-0" aria-label="View picture">
        <img src={state.url} alt="Donation" className="h-14 w-14 rounded-lg object-cover ring-1 ring-gray-200" />
      </button>
      {open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setOpen(false)}
        >
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="absolute right-4 top-4 rounded-full bg-white/90 p-2 text-gray-700 hover:bg-white"
            aria-label="Close"
          >
            <X size={20} />
          </button>
          <img src={state.url} alt="Donation" className="max-h-full max-w-full rounded-xl" onClick={(e) => e.stopPropagation()} />
        </div>
      )}
    </>
  );
}
