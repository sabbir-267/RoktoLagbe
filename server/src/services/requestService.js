import BloodRequest from "../models/BloodRequest.js";
import { cancelRidesForRequest } from "./rideService.js";

export const REQUEST_GRACE_MS = 24 * 60 * 60 * 1000;

export const expireStaleRequests = async () => {
  const filter = {
    status: { $in: ["open", "in_progress"] },
    neededBy: { $lte: new Date(Date.now() - REQUEST_GRACE_MS) },
  };
  const ids = await BloodRequest.find(filter).distinct("_id");
  if (!ids.length) return 0;
  const res = await BloodRequest.updateMany({ ...filter, _id: { $in: ids } }, { $set: { status: "expired" } });
  // Free rides to an expired request are cancelled (rides are also settled lazily when read)
  for (const id of ids) await cancelRidesForRequest(id);
  return res.modifiedCount;
};

export const startRequestExpirySweep = (intervalMs = 60 * 60 * 1000) => {
  const run = async () => {
    try {
      const n = await expireStaleRequests();
      if (n) console.log(`🗓️  Marked ${n} request(s) as expired`);
    } catch (err) {
      console.error("Request expiry sweep failed:", err.message);
    }
  };
  run();
  setInterval(run, intervalMs).unref();
};