// Links that open Uber or Pathao for a ride to the hospital.
// Neither offers a public booking API, so the ride itself is booked in their app.

const PATHAO_ANDROID_PACKAGE = "com.pathao.user";
const PATHAO_PLAY = `https://play.google.com/store/apps/details?id=${PATHAO_ANDROID_PACKAGE}`;
const PATHAO_WEB = "https://pathao.com/";

export const isAndroid = () => typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent);

export const hospitalAddress = (hospital) => [hospital?.name, hospital?.district].filter(Boolean).join(", ");

// Uber universal link: opens the Uber app (or m.uber.com) with the hospital as the destination.
// fromMyLocation: the pickup is where the phone is (donor booking for themself); otherwise
// Uber asks for the pickup, so the requester can type the donor's address.
export function uberLink(hospital, { fromMyLocation = false } = {}) {
  const p = new URLSearchParams({ action: "setPickup" });
  if (fromMyLocation) p.set("pickup", "my_location");
  if (Number.isFinite(hospital?.lat) && Number.isFinite(hospital?.lng)) {
    p.set("dropoff[latitude]", String(hospital.lat));
    p.set("dropoff[longitude]", String(hospital.lng));
    if (hospital.name) p.set("dropoff[nickname]", hospital.name);
    const address = hospitalAddress(hospital);
    if (address) p.set("dropoff[formatted_address]", address);
  }
  return `https://m.uber.com/ul/?${p}`;
}

// Pathao has no public deep link for a destination: open the app on Android (Play Store if
// it isn't installed), pathao.com elsewhere. The hospital address is copied for pasting.
export function pathaoLink() {
  if (!isAndroid()) return PATHAO_WEB;
  return (
    "intent://#Intent;action=android.intent.action.MAIN;category=android.intent.category.LAUNCHER;" +
    `package=${PATHAO_ANDROID_PACKAGE};S.browser_fallback_url=${encodeURIComponent(PATHAO_PLAY)};end`
  );
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

// ISO string <-> value of an <input type="datetime-local">
export const toLocalInput = (value) => {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};
export const fromLocalInput = (value) => (value ? new Date(value).toISOString() : "");
