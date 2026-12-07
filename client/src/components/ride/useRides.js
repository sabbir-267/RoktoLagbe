import { useCallback, useEffect, useState } from "react";
import { getRides } from "../../services/rides";
import { useChatEvent } from "../../context/MessagesContext";

// Loads the rides of a request and keeps them live via "ride:update" socket events.
// -> { loaded, hidden, hospital, rides, setRide(donorId, ride) }
export default function useRides(requestId) {
  const [state, setState] = useState({ key: null, hidden: false, hospital: null, rides: [] });

  useEffect(() => {
    let cancelled = false;
    getRides(requestId)
      .then((data) => {
        if (!cancelled) setState({ key: requestId, hidden: false, hospital: data?.hospital || null, rides: data?.rides || [] });
      })
      .catch((err) => {
        if (cancelled) return;
        const s = err.response?.status;
        setState({ key: requestId, hidden: s === 403 || s === 404, hospital: null, rides: [] });
      });
    return () => {
      cancelled = true;
    };
  }, [requestId]);

  const setRide = useCallback((donorId, ride) => {
    setState((s) => ({
      ...s,
      rides: s.rides.map((row) => (String(row.donorId) === String(donorId) ? { ...row, ride } : row)),
    }));
  }, []);

  useChatEvent(
    "ride:update",
    useCallback(
      (msg) => {
        if (msg && String(msg.requestId) === String(requestId)) setRide(msg.donorId, msg.ride);
      },
      [requestId, setRide]
    )
  );

  return { loaded: state.key === requestId, hidden: state.hidden, hospital: state.hospital, rides: state.rides, setRide };
}
