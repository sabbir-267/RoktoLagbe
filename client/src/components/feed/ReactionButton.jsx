import { useCallback, useEffect, useRef, useState } from "react";
import { Heart, SmilePlus } from "lucide-react";
import { REACTIONS } from "../../services/posts";
import { REACTION_EMOJI } from "../../utils/posts";
import usePopover from "./usePopover";

const LONG_PRESS_MS = 450;
const HOVER_OPEN_MS = 450;
const HOVER_CLOSE_MS = 300;

const COLOR = { love: "text-brand-red", support: "text-amber-700", inspired: "text-brand-blue" };

// Tap = ❤️ Love (tap again to remove). Hover (mouse), long-press (touch) or the small
// smiley button opens the picker with ❤️ Love, 🤝 Support and ✨ Inspired.
// onReact(type) — picking the reaction you already have removes it.
export default function ReactionButton({ myReaction, onReact, canReact, t, actionClass }) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef(null);
  const pressTimer = useRef(null);
  const hoverTimer = useRef(null);
  const longPressed = useRef(false);

  const close = useCallback(() => setOpen(false), []);
  usePopover(open, wrapRef, close);

  useEffect(
    () => () => {
      clearTimeout(pressTimer.current);
      clearTimeout(hoverTimer.current);
    },
    []
  );

  const openPicker = () => {
    if (!canReact()) return;
    setOpen(true);
  };

  const pick = (type) => {
    setOpen(false);
    onReact(type);
  };

  const onPointerDown = (e) => {
    longPressed.current = false;
    if (e.pointerType === "mouse") return;
    clearTimeout(pressTimer.current);
    pressTimer.current = setTimeout(() => {
      longPressed.current = true;
      openPicker();
    }, LONG_PRESS_MS);
  };
  const cancelPress = () => clearTimeout(pressTimer.current);

  const onMainClick = () => {
    if (longPressed.current) {
      longPressed.current = false; // the long-press already opened the picker
      return;
    }
    onReact(myReaction || "love");
  };

  const onMouseEnter = (e) => {
    if (e.pointerType && e.pointerType !== "mouse") return;
    clearTimeout(hoverTimer.current);
    hoverTimer.current = setTimeout(() => setOpen(true), HOVER_OPEN_MS);
  };
  const onMouseLeave = () => {
    clearTimeout(hoverTimer.current);
    hoverTimer.current = setTimeout(() => setOpen(false), HOVER_CLOSE_MS);
  };

  return (
    <div
      ref={wrapRef}
      className="relative flex min-w-0 flex-1"
      onPointerEnter={onMouseEnter}
      onPointerLeave={(e) => e.pointerType === "mouse" && onMouseLeave()}
    >
      {open && (
        <div
          role="toolbar"
          aria-label={t("chooseReaction")}
          className="absolute bottom-full left-0 z-20 mb-2 flex gap-1 rounded-full border border-gray-100 bg-white p-1.5 shadow-lg ring-1 ring-black/5"
        >
          {REACTIONS.map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => pick(r)}
              title={t(`react_${r}`)}
              aria-label={t(`react_${r}`)}
              aria-pressed={myReaction === r}
              className={`flex h-11 w-11 items-center justify-center rounded-full text-2xl transition hover:scale-110 hover:bg-gray-100 ${
                myReaction === r ? "bg-gray-100" : ""
              }`}
            >
              <span aria-hidden="true">{REACTION_EMOJI[r]}</span>
            </button>
          ))}
        </div>
      )}
      <button
        type="button"
        onClick={onMainClick}
        onPointerDown={onPointerDown}
        onPointerUp={cancelPress}
        onPointerCancel={cancelPress}
        onPointerLeave={cancelPress}
        onContextMenu={(e) => e.preventDefault()}
        aria-pressed={Boolean(myReaction)}
        className={`${actionClass} min-w-0 flex-1 select-none ${myReaction ? COLOR[myReaction] : ""}`}
      >
        {myReaction ? (
          <span aria-hidden="true" className="text-base leading-none">
            {REACTION_EMOJI[myReaction]}
          </span>
        ) : (
          <Heart size={18} aria-hidden="true" className="shrink-0" />
        )}
        <span className="truncate">{t(`react_${myReaction || "love"}`)}</span>
      </button>
      <button
        type="button"
        onClick={() => (open ? setOpen(false) : openPicker())}
        aria-label={t("chooseReaction")}
        aria-expanded={open}
        title={t("chooseReaction")}
        className="flex w-8 shrink-0 items-center justify-center rounded-lg text-gray-400 transition hover:bg-gray-50 hover:text-gray-700"
      >
        <SmilePlus size={16} />
      </button>
    </div>
  );
}
