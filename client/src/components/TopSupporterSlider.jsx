import { useEffect, useState } from "react";
import UserAvatar from "./UserAvatar";

const SHOW_MS = 10000; // each supporter stays on screen for 10 seconds
const SLIDE_MS = 700;

const RING = ["ring-[#f4b400]", "ring-[#94a3b8]", "ring-[#f08a4b]"];
const BADGE = ["bg-[#f4b400]", "bg-[#94a3b8]", "bg-[#f08a4b]"];

// Lifeline Fund top supporters, one at a time: each is shown for 10 seconds, then slides out to
// the left as the next one slides in from the right. After the last it carries on to #1.
// Pauses while the pointer or keyboard focus is on it. Names and pictures only, never amounts.
export default function TopSupporterSlider({ people, n, t }) {
  const count = people.length;
  const [pos, setPos] = useState(0); // may briefly be `count` (a copy of #1) to keep sliding left
  const [animate, setAnimate] = useState(true);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (count < 2 || paused) return undefined;
    const id = setTimeout(() => setPos((p) => p + 1), SHOW_MS);
    return () => clearTimeout(id);
  }, [pos, count, paused]);

  // After sliding onto the copy of #1, jump back to the real #1 without animation
  const onEnd = () => {
    if (pos >= count) {
      setAnimate(false);
      setPos(0);
    }
  };
  useEffect(() => {
    if (animate) return undefined;
    const id = requestAnimationFrame(() => requestAnimationFrame(() => setAnimate(true)));
    return () => cancelAnimationFrame(id);
  }, [animate]);

  const current = pos % count;
  const slides = count > 1 ? [...people, people[0]] : people;

  return (
    <div
      className="mt-4"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      aria-roledescription="carousel"
      aria-label={t("topTitle")}
    >
      <div className="overflow-hidden">
        <ol
          onTransitionEnd={(e) => e.target === e.currentTarget && onEnd()}
          className="flex"
          style={{
            transform: `translateX(-${pos * 100}%)`,
            transition: animate ? `transform ${SLIDE_MS}ms cubic-bezier(.4,0,.2,1)` : "none",
          }}
        >
          {slides.map((s, i) => {
            const rank = i % count;
            return (
              <li
                key={i}
                className="flex w-full shrink-0 flex-col items-center px-2 py-2 text-center sm:flex-row sm:justify-center sm:gap-6 sm:text-left"
                aria-hidden={i % count !== current || i === count}
                aria-label={`${n(rank + 1)}. ${s.name}`}
              >
                <div className="relative">
                  <UserAvatar
                    name={s.name}
                    src={s.avatar}
                    tone="soft"
                    size="h-24 w-24 text-3xl"
                    className={`ring-4 ${RING[rank] || "ring-gray-200"}`}
                  />
                  <span
                    className={`absolute -bottom-1 -right-1 flex h-8 w-8 items-center justify-center rounded-full text-sm font-bold text-[#fff] ring-2 ring-white ${
                      BADGE[rank] || "bg-brand-blue"
                    }`}
                  >
                    {n(rank + 1)}
                  </span>
                </div>
                <div className="mt-3 sm:mt-0">
                  <p className="text-xs font-semibold uppercase tracking-wide text-brand-red">
                    {t("topRank", { rank: n(rank + 1) })}
                  </p>
                  <p className="mt-1 text-2xl font-bold text-gray-900">{s.name}</p>
                  <p className="mt-1 text-sm text-gray-500">{t("topThanks")}</p>
                </div>
              </li>
            );
          })}
        </ol>
      </div>

      {count > 1 && (
        <>
          {/* Time left for this supporter */}
          <div className="mx-auto mt-4 h-1 max-w-xs overflow-hidden rounded-full bg-gray-100">
            <div
              key={`${current}-${paused}`}
              className="h-full rounded-full bg-brand-red"
              style={{ animation: paused ? "none" : `lf-fill ${SHOW_MS}ms linear forwards`, width: paused ? "100%" : 0 }}
            />
          </div>
          <div className="mt-3 flex justify-center gap-1.5">
            {people.map((s, i) => (
              <button
                key={i}
                type="button"
                onClick={() => {
                  setAnimate(true);
                  setPos(i);
                }}
                aria-label={`${n(i + 1)}. ${s.name}`}
                aria-current={i === current}
                className={`h-2 rounded-full transition-all ${i === current ? "w-6 bg-brand-red" : "w-2 bg-gray-300 hover:bg-gray-400"}`}
              />
            ))}
          </div>
        </>
      )}
    </div>
  );
}
