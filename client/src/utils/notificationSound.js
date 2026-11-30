// Short, soft sounds for new notifications and chat messages, made with the Web Audio API (no sound file).
// Browsers only allow sound after the person has clicked or typed on the page, so the audio is
// "unlocked" on the first interaction. The choice to mute is remembered in this browser.

const PREF_KEY = "rokto_notif_sound"; // "off" = muted
const LAST_KEY = "rokto_notif_sound_at"; // + ":kind", so several open tabs play a sound only once
const MIN_GAP_MS = 2000;

let ctx = null;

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

// Plays `notes` unless muted, or the same sound played very recently here or in another tab
const lastLocal = {};
function playOnce(kind, notes, force) {
  if (!force && !soundEnabled()) return;
  const now = Date.now();
  const key = `${LAST_KEY}:${kind}`;
  if (!force) {
    if (now - (lastLocal[kind] || 0) < MIN_GAP_MS) return;
    if (now - (Number(store.get(key)) || 0) < MIN_GAP_MS) return; // another tab just played it
  }
  lastLocal[kind] = now;
  store.set(key, String(now));

  const c = getContext();
  if (!c) return;
  const play = () => notes(c, c.currentTime + 0.01);
  if (c.state === "suspended") c.resume().then(play).catch(() => {});
  else play();
}

// Notifications: a rising two-note chime
export const playNotificationSound = ({ force = false } = {}) =>
  playOnce(
    "notification",
    (c, t) => {
      tone(c, 880, t, 0.18, 0.12); // A5
      tone(c, 1318.5, t + 0.12, 0.28, 0.1); // E6
    },
    force
  );

// Chat messages: a quieter, quick "pop" so the two can be told apart
export const playMessageSound = ({ force = false } = {}) =>
  playOnce(
    "message",
    (c, t) => {
      tone(c, 740, t, 0.09, 0.09); // F#5
      tone(c, 988, t + 0.07, 0.14, 0.08); // B5
    },
    force
  );
