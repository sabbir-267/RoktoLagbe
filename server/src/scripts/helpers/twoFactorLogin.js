// server/src/scripts/helpers/twoFactorLogin.js
//
// Test helper: logs in through the API and, for accounts that need two-step verification
// (admin / doctor / bank staff), completes the second step without reading any inbox:
// it stores a known code for the account directly in the database, then submits it.
// (Accounts that have an email still get the real code emailed by the login itself.)

import jwt from "jsonwebtoken";
import User from "../../models/User.js";
import { hashCode } from "../../controllers/twoFactorController.js";

export const TEST_CODE = "246810";

export const plantCode = (userId, code = TEST_CODE) =>
  User.updateOne(
    { _id: userId },
    {
      $set: {
        "twoFactor.codeHash": hashCode(userId, code),
        "twoFactor.codeExpires": new Date(Date.now() + 10 * 60 * 1000),
        "twoFactor.attempts": 0,
      },
    }
  );

export const loginThrough2fa = async (api, body) => {
  const first = await api("POST", "/api/auth/login", null, body);
  if (first.status !== 200 || !first.data?.twoFactor) return first;
  const { id } = jwt.decode(first.data.challenge);
  await plantCode(id);
  return api("POST", "/api/auth/2fa/verify", null, { challenge: first.data.challenge, code: TEST_CODE });
};
