import { useCallback, useRef, useState } from "react";
import toast from "react-hot-toast";
import { Share2, Repeat2, Link as LinkIcon, Send, MessageCircle, ExternalLink } from "lucide-react";
import { sharePost, trackShareLink, POST_TEXT_MAX } from "../../services/posts";
import { feedError, postUrl } from "../../utils/posts";
import FeedModal from "./FeedModal";
import usePopover from "./usePopover";

const itemClass =
  "flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm text-gray-700 transition hover:bg-gray-50 hover:text-gray-900";

async function copyText(text) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  // Older browsers: a hidden textarea and execCommand
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.position = "fixed";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.select();
  const ok = document.execCommand("copy");
  ta.remove();
  if (!ok) throw new Error("copy failed");
}

// Share button with its menu: share to the feed (optional text), copy link, the phone's own
// share sheet, WhatsApp and Facebook. External shares are counted with POST /share-link.
// Guests can use the external options; "Share to feed" needs an account.
export default function ShareMenu({ post, t, actionClass, canShare, onShared, onShareCount }) {
  const [open, setOpen] = useState(false);
  const [dialog, setDialog] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const wrapRef = useRef(null);
  const close = useCallback(() => setOpen(false), []);
  usePopover(open, wrapRef, close);

  const url = postUrl(post.id);
  const snippet = (post.text || post.sharedPost?.text || "").slice(0, 140);
  const message = snippet ? `${snippet}${snippet.length >= 140 ? "…" : ""}\n${url}` : url;
  const canNativeShare = typeof navigator !== "undefined" && typeof navigator.share === "function";

  const track = () => {
    trackShareLink(post.id)
      .then((d) => typeof d?.shareCount === "number" && onShareCount(d.shareCount))
      .catch(() => {});
  };

  const copyLink = async () => {
    setOpen(false);
    try {
      await copyText(url);
      toast.success(t("linkCopied"));
      track();
    } catch {
      toast(t("copyFailed", { url }));
    }
  };

  const nativeShare = async () => {
    setOpen(false);
    try {
      await navigator.share({ title: t("shareTitle"), text: snippet || t("shareTitle"), url });
      track();
    } catch {
      /* cancelled by the user, or not allowed */
    }
  };

  const openDialog = () => {
    setOpen(false);
    if (!canShare()) return;
    setText("");
    setDialog(true);
  };
  const closeDialog = useCallback(() => setDialog(false), []);

  async function submitShare(e) {
    e.preventDefault();
    setBusy(true);
    try {
      const data = await sharePost(post.id, text.trim());
      toast.success(t("sharedToFeed"));
      setDialog(false);
      if (data?.post) onShared(data.post);
    } catch (err) {
      toast.error(feedError(err, t));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div ref={wrapRef} className="relative flex min-w-0 flex-1">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        className={`${actionClass} w-full`}
      >
        <Share2 size={18} aria-hidden="true" className="shrink-0" />
        <span className="truncate">{t("share")}</span>
      </button>

      {open && (
        <div
          role="menu"
          className="absolute bottom-full right-0 z-20 mb-2 w-56 overflow-hidden rounded-xl border border-gray-100 bg-white py-1 shadow-lg ring-1 ring-black/5"
        >
          <button type="button" role="menuitem" onClick={openDialog} className={itemClass}>
            <Repeat2 size={16} className="text-gray-400" /> {t("shareToFeed")}
          </button>
          <button type="button" role="menuitem" onClick={copyLink} className={itemClass}>
            <LinkIcon size={16} className="text-gray-400" /> {t("copyLink")}
          </button>
          {canNativeShare && (
            <button type="button" role="menuitem" onClick={nativeShare} className={itemClass}>
              <Send size={16} className="text-gray-400" /> {t("shareVia")}
            </button>
          )}
          <a
            role="menuitem"
            href={`https://wa.me/?text=${encodeURIComponent(message)}`}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => {
              setOpen(false);
              track();
            }}
            className={itemClass}
          >
            <MessageCircle size={16} className="text-green-600" /> {t("whatsapp")}
            <ExternalLink size={12} className="ml-auto text-gray-300" aria-hidden="true" />
          </a>
          <a
            role="menuitem"
            href={`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}`}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => {
              setOpen(false);
              track();
            }}
            className={itemClass}
          >
            <Share2 size={16} className="text-blue-600" /> {t("facebook")}
            <ExternalLink size={12} className="ml-auto text-gray-300" aria-hidden="true" />
          </a>
        </div>
      )}

      {dialog && (
        <FeedModal title={t("shareDialogTitle")} closeLabel={t("common:close")} onClose={closeDialog}>
          <form onSubmit={submitShare}>
            <label className="block">
              <span className="text-sm font-medium text-gray-700">{t("shareTextLabel")}</span>
              <textarea
                value={text}
                onChange={(e) => setText(e.target.value)}
                maxLength={POST_TEXT_MAX}
                rows={3}
                autoFocus
                placeholder={t("shareTextPlaceholder")}
                className="mt-1 w-full resize-y rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm outline-none focus:border-brand-blue focus:ring-2 focus:ring-blue-200"
              />
            </label>
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={closeDialog} disabled={busy} className="btn-secondary px-4 py-2">
                {t("common:cancel")}
              </button>
              <button type="submit" disabled={busy} className="btn-primary px-4 py-2">
                <Repeat2 size={16} /> {busy ? t("sharing") : t("shareNow")}
              </button>
            </div>
          </form>
        </FeedModal>
      )}
    </div>
  );
}
