import { useState } from "react";
import toast from "react-hot-toast";
import { Flag } from "lucide-react";
import { reportPost, REPORT_REASONS, REPORT_NOTE_MAX } from "../../services/posts";
import { feedError } from "../../utils/posts";
import FeedModal from "./FeedModal";

// Asks why the post is a problem, then sends the report. onDone() runs when the post is
// reported (now, or already earlier).
export default function ReportDialog({ postId, t, n, onClose, onDone }) {
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    if (!reason) return;
    setBusy(true);
    try {
      const body = { reason };
      if (note.trim()) body.note = note.trim();
      await reportPost(postId, body);
      toast.success(t("reportSent"));
      onDone();
    } catch (err) {
      if (err.response?.status === 409) {
        toast(t("alreadyReported"));
        onDone();
      } else {
        toast.error(feedError(err, t));
        setBusy(false);
      }
    }
  }

  return (
    <FeedModal title={t("reportTitle")} closeLabel={t("common:close")} onClose={onClose}>
      <form onSubmit={submit}>
        <p className="text-sm text-gray-500">{t("reportIntro")}</p>
        <fieldset className="mt-3 space-y-1">
          <legend className="sr-only">{t("reportTitle")}</legend>
          {REPORT_REASONS.map((r) => (
            <label
              key={r}
              className={`flex cursor-pointer items-center gap-3 rounded-lg border px-3 py-2.5 text-sm transition ${
                reason === r ? "border-brand-red bg-red-50/60 text-gray-900" : "border-gray-200 text-gray-700 hover:bg-gray-50"
              }`}
            >
              <input
                type="radio"
                name="reason"
                value={r}
                checked={reason === r}
                onChange={() => setReason(r)}
                className="accent-brand-red"
              />
              {t(`reason_${r}`)}
            </label>
          ))}
        </fieldset>
        <label className="mt-3 block">
          <span className="text-sm font-medium text-gray-700">{t("reportNote")}</span>
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={REPORT_NOTE_MAX}
            rows={2}
            className="mt-1 w-full resize-y rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm outline-none focus:border-brand-blue focus:ring-2 focus:ring-blue-200"
          />
          <span className="mt-0.5 block text-right text-xs text-gray-400">
            {n(note.length)}/{n(REPORT_NOTE_MAX)}
          </span>
        </label>
        <div className="mt-3 flex justify-end gap-2">
          <button type="button" onClick={onClose} disabled={busy} className="btn-secondary px-4 py-2">
            {t("common:cancel")}
          </button>
          <button type="submit" disabled={busy || !reason} className="btn-primary px-4 py-2">
            <Flag size={16} /> {t("sendReport")}
          </button>
        </div>
      </form>
    </FeedModal>
  );
}
