import { useEffect, useState } from "react";
import { isPoint, toPoint, fromLngLat } from "../map/geo";
import { RIDE_PENDING_MS } from "../../services/riders";

// The current time, refreshed every `everyMs` (for "time left" counters)
export function useNow(everyMs = 15000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(id);
  }, [everyMs]);
  return now;
}

// When a pending ride request stops waiting for an answer
export function expiresAtOf(ride) {
  if (!ride) return null;
  if (ride.expiresAt) return new Date(ride.expiresAt).getTime();
  if (ride.createdAt) return new Date(ride.createdAt).getTime() + RIDE_PENDING_MS;
  return null;
}

// Milliseconds a pending request has left (0 when time is up, null when unknown)
export function msLeft(ride, now) {
  const at = expiresAtOf(ride);
  return at == null ? null : Math.max(0, at - now);
}

// The status to show: a pending ride past its 30 minutes is shown as expired
// (the server applies the same rule on its next read)
export function shownStatus(ride, now) {
  if (ride?.status === "pending" && msLeft(ride, now) === 0) return "expired";
  return ride?.status || "";
}

// { lat, lng } of a pickup / hospital object, or null (null/empty coordinates are not 0,0)
export function pointOf(obj) {
  if (!obj) return null;
  const lng = obj.lng ?? obj.lon;
  if (obj.lat == null || lng == null || obj.lat === "" || lng === "") return null;
  return toPoint(obj);
}

// A rider's base location from RiderOwn (GeoJSON point, or latitude/longitude fields)
export function riderPoint(rider) {
  if (!rider) return null;
  const fromGeo = fromLngLat(rider.location?.coordinates);
  if (fromGeo) return fromGeo;
  return pointOf(rider.location) || pointOf({ lat: rider.latitude, lng: rider.longitude });
}

// Hospital text for when there is no pin
export const hospitalText = (hospital) => [hospital?.name, hospital?.district].filter(Boolean).join(", ");

// Google Maps directions link. origin/destination: { lat, lng } or address text; origin may be
// empty (Google then starts from the phone's current location).
export function directionsUrl(origin, destination) {
  const part = (v) => {
    if (isPoint(v)) return `${v.lat},${v.lng}`;
    const text = String(v || "").trim();
    return text || null;
  };
  const params = new URLSearchParams({ api: "1" });
  const o = part(origin);
  const d = part(destination);
  if (o) params.set("origin", o);
  if (d) params.set("destination", d);
  return `https://www.google.com/maps/dir/?${params.toString().replace(/%2C/g, ",")}`;
}

// Pickup as a directions target: coordinates when known, otherwise the address text
export const pickupTarget = (pickup) => pointOf(pickup) || pickup?.address || "";
export const hospitalTarget = (hospital) => pointOf(hospital) || hospitalText(hospital);

// A pickup time close to the request time means "as soon as possible"
export function isAsap(ride) {
  if (!ride?.pickupAt) return true;
  const created = ride.createdAt ? new Date(ride.createdAt).getTime() : null;
  if (created == null) return false;
  return new Date(ride.pickupAt).getTime() - created < 2 * 60 * 1000;
}

// First name only
export const firstName = (name) => String(name || "").trim().split(/\s+/)[0] || "";

// Value for <input type="datetime-local"> in the browser's own time zone
export function toLocalInput(ms) {
  const d = new Date(ms);
  const pad = (v) => String(v).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
