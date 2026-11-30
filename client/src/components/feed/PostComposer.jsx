import { useEffect, useRef, useState } from "react";
import toast from "react-hot-toast";
import { ImagePlus, X } from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import { createPost, uploadPostImage, POST_TEXT_MAX } from "../../services/posts";
import { resizePostImage } from "../../utils/imageResize";
import { feedError } from "../../utils/posts";
import UserAvatar from "../UserAvatar";
import KindChips from "./KindChips";

const PHOTO_ERROR = { notImage: "photoNotImage", tooBig: "photoTooBig", cantRead: "photoCantRead" };

// "Write a post" box at the top of the feed (logged-in users only).
// The photo is shrunk in the browser and uploaded as soon as it is chosen; the post then
// refers to it by its path.
export default function PostComposer({ t, n, onCreated }) {
  const { user } = useAuth();
  const [kind, setKind] = useState("experience");
  const [text, setText] = useState("");
  const [photo, setPhoto] = useState(null); // { preview, image } — image is null while uploading
  const [busy, setBusy] = useState(false);
  const fileRef = useRef(null);
  const uploadSeq = useRef(0);

  // Free the preview's memory when it is replaced or the composer goes away
  const preview = photo?.preview;
  useEffect(() => () => preview && URL.revokeObjectURL(preview), [preview]);

  async function choosePhoto(e) {
    const file = e.target.files?.[0];
    e.target.value = ""; // choosing the same file again still triggers a change
    if (!file) return;
    const seq = ++uploadSeq.current;
    try {
      const blob = await resizePostImage(file);
      if (seq !== uploadSeq.current) return;
      setPhoto({ preview: URL.createObjectURL(blob), image: null });
      const data = await uploadPostImage(blob);
      if (seq !== uploadSeq.current) return;
      if (!data?.image) throw new Error("cantRead");
      setPhoto((p) => (p ? { ...p, image: data.image } : p));
    } catch (err) {
      if (seq !== uploadSeq.current) return;
      setPhoto(null);
      toast.error(PHOTO_ERROR[err.message] ? t(PHOTO_ERROR[err.message]) : feedError(err, t));
    }
  }

  const removePhoto = () => {
    uploadSeq.current++;
    setPhoto(null);
  };

  const uploading = Boolean(photo && !photo.image);
  const body = text.trim();
  const canPost = !busy && !uploading && (body || photo?.image);

  async function submit(e) {
    e.preventDefault();
    if (!canPost) {
      if (!body && !photo) toast.error(t("textOrPhoto"));
      return;
    }
    setBusy(true);
    try {
      const payload = { kind };
      if (body) payload.text = body;
      if (photo?.image) payload.image = photo.image;
      const data = await createPost(payload);
      toast.success(t("posted"));
      setText("");
      setPhoto(null);
      setKind("experience");
      if (data?.post) onCreated(data.post);
    } catch (err) {
      toast.error(feedError(err, t));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="card p-4" aria-label={t("composerLabel")}>
      <div className="flex items-start gap-3">
        <UserAvatar name={user?.name} src={user?.avatar} size="h-10 w-10 text-sm" tone="red" />
        <div className="min-w-0 flex-1">
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={POST_TEXT_MAX}
            rows={3}
            aria-label={t("composerLabel")}
            placeholder={t("composerPlaceholder")}
            className="block w-full resize-y rounded-xl border border-gray-200 bg-gray-50 px-3 py-2.5 text-[15px] outline-none transition focus:border-brand-blue focus:bg-white focus:ring-2 focus:ring-blue-200"
          />
          <div className="mt-1 flex justify-between gap-2 text-xs text-gray-400">
            <span>{t("plainTextHint")}</span>
            <span className={`shrink-0 ${text.length > POST_TEXT_MAX - 100 ? "text-amber-600" : ""}`}>
              {n(text.length)}/{n(POST_TEXT_MAX)}
            </span>
          </div>
        </div>
      </div>

      {photo && (
        <div className="relative mt-3 overflow-hidden rounded-xl bg-gray-100">
          <img src={photo.preview} alt="" className={`max-h-72 w-full object-cover ${uploading ? "opacity-60" : ""}`} />
          {uploading && (
            <span className="absolute inset-x-0 bottom-0 bg-black/50 px-3 py-1.5 text-xs font-medium text-white">
              {t("uploadingPhoto")}
            </span>
          )}
          <button
            type="button"
            onClick={removePhoto}
            aria-label={t("removePhoto")}
            title={t("removePhoto")}
            className="absolute right-2 top-2 rounded-full bg-black/60 p-1.5 text-white transition hover:bg-black/80"
          >
            <X size={16} />
          </button>
        </div>
      )}

      <div className="mt-3">
        <KindChips value={kind} onChange={setKind} t={t} label={t("kindLabel")} />
      </div>

      <div className="mt-3 flex items-center justify-between gap-2 border-t border-gray-100 pt-3">
        <input ref={fileRef} type="file" accept="image/*" onChange={choosePhoto} className="hidden" />
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          disabled={busy}
          className="inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium text-gray-600 transition hover:bg-gray-50 hover:text-gray-900"
        >
          <ImagePlus size={18} className="text-green-600" /> {t("addPhoto")}
        </button>
        <button type="submit" disabled={!canPost} className="btn-primary px-6 py-2">
          {busy ? t("posting") : t("post")}
        </button>
      </div>
    </form>
  );
}
