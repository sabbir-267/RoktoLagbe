// A short, soft two-note chime for new notifications, made with the Web Audio API (no sound file).
// Browsers only allow sound after the person has clicked or typed on the page, so the audio is
// "unlocked" on the first interaction. The choice to mute is remembered in this browser.

const PREF_KEY = "rokto_notif_sound"; // "off" = muted
const LAST_KEY = "rokto_notif_sound_at"; // so several open tabs play it only once
const MIN_GAP_MS = 2000;

let ctx = null;
let lastLocal = 0;

const store = {
  get: (k) => {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set: (k, v) => {
    try {
      localStorage.setItem(k, v);
    } catch {
      /* private mode etc. */
    }
  },
};

export const soundEnabled = () => store.get(PREF_KEY) !== "off";
export const setSoundEnabled = (on) => store.set(PREF_KEY, on ? "on" : "off");

const getContext = () => {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  if (!ctx) ctx = new AC();
  return ctx;
};

// Call once at start-up: the first click/tap/key press makes later sounds allowed
export function unlockNotificationSound() {
  const unlock = () => {
    const c = getContext();
    if (c && c.state === "suspended") c.resume().catch(() => {});
    window.removeEventListener("pointerdown", unlock);
    window.removeEventListener("keydown", unlock);
  };
  window.addEventListener("pointerdown", unlock);
  window.addEventListener("keydown", unlock);
}

const tone = (c, freq, start, duration, volume) => {
  const osc = c.createOscillator();
  const gain = c.createGain();
  osc.type = "sine";
  osc.frequency.setValueAtTime(freq, start);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(volume, start + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  osc.connect(gain).connect(c.destination);
  osc.start(start);
  osc.stop(start + duration + 0.02);
};

export function playNotificationSound({ force = false } = {}) {
  if (!force && !soundEnabled()) return;
  const now = Date.now();
  if (!force) {
    if (now - lastLocal < MIN_GAP_MS) return;
    const lastAny = Number(store.get(LAST_KEY)) || 0;
    if (now - lastAny < MIN_GAP_MS) return; // another tab just played it
  }
  lastLocal = now;
  store.set(LAST_KEY, String(now));

  const c = getContext();
  if (!c) return;
  const play = () => {
    const t = c.currentTime + 0.01;
    tone(c, 880, t, 0.18, 0.12); // A5
    tone(c, 1318.5, t + 0.12, 0.28, 0.1); // E6
  };
  if (c.state === "suspended") c.resume().then(play).catch(() => {});
  else play();
}
