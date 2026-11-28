// controllers/twoFactorController.js
//
// Two-step verification by email, required for admins, doctors and bank staff (utils/twoFactor.js).
//   1. POST /api/auth/login (or /google) with the right password → instead of a session the reply is
//        { twoFactor: "verify", challenge, emailHint, sent }  a 6-digit code was emailed, or
//        { twoFactor: "email",  challenge }                   the account has no email yet.
//      `challenge` is a 10-minute ticket, not a session.
//   2. "email" only: POST /2fa/send { challenge, email } emails a code to that address.
//      POST /2fa/send { challenge } also re-sends a code (once a minute at most).
//   3. POST /2fa/verify { challenge, code } → session token. A code entered for a new address
//      also saves that address on the account as verified (it just proved the inbox works).
// Codes: 6 digits, valid 10 minutes, used once, 5 wrong tries per code; only a hash is stored.

import crypto from "node:crypto";
import User from "../models/User.js";
import { ApiError } from "../utils/ApiError.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { signToken, signChallenge, readChallenge } from "../utils/token.js";
import { requiresTwoFactor } from "../utils/twoFactor.js";
import { sendLoginCodeEmail } from "../services/emailService.js";

const CODE_TTL_MS = 10 * 60 * 1000;
const RESEND_MS = 60 * 1000;
const MAX_ATTEMPTS = 5;
const CODE_FIELDS = "+twoFactor.codeHash +twoFactor.codeExpires +twoFactor.attempts +twoFactor.sentAt +twoFactor.email";

export const hashCode = (userId, code) =>
  crypto.createHmac("sha256", process.env.JWT_SECRET).update(`${userId}:${code}`).digest("hex");

const newCode = () => String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");

// "sa****@gmail.com" so the person knows where to look without revealing the address
export const maskEmail = (email) => {
  const [name, domain] = String(email).split("@");
  if (!domain) return "";
  return `${name.slice(0, 2)}${"*".repeat(Math.max(name.length - 2, 2))}@${domain}`;
};

// Creates a fresh code for `user` (loaded with CODE_FIELDS) and emails it to `to`
const sendCode = async (user, to) => {
  const code = newCode();
  user.set("twoFactor", {
    codeHash: hashCode(user._id, code),
    codeExpires: new Date(Date.now() + CODE_TTL_MS),
    attempts: 0,
    sentAt: new Date(),
    email: to === user.email ? undefined : to,
  });
  await user.save();
  await sendLoginCodeEmail(to, user.name, code);
};

// Login replies go through here: a session for normal accounts, a two-step challenge for the rest.
// `publicUser` is passed in by authController so the reply shape stays in one place.
export const sessionOrChallenge = async (user, publicUser, extra = {}) => {
  if (!requiresTwoFactor(user)) {
    return { success: true, token: signToken(user), user: publicUser(user, extra) };
  }
  const base = { success: true, challenge: signChallenge(user), user: { name: user.name, role: user.role } };
  if (!user.email) return { ...base, twoFactor: "email" };

  let sent = true;
  try {
    const full = await User.findById(user._id).select(CODE_FIELDS);
    await sendCode(full, user.email);
  } catch (err) {
    console.error("Login code email failed:", err.message);
    sent = false; // the page offers "Send again"
  }
  return { ...base, twoFactor: "verify", emailHint: maskEmail(user.email), sent };
};

const userFromChallenge = async (challenge) => {
  const decoded = readChallenge(challenge);
  if (!decoded) throw new ApiError(401, "This sign-in step expired. Please log in again.");
  const user = await User.findById(decoded.id).select(CODE_FIELDS);
  if (!user || !user.isActive) throw new ApiError(401, "User no longer exists or is deactivated");
  return user;
};

// POST /api/auth/2fa/send   Body: { challenge, email? }
// email: only for accounts without one. Without it, re-sends to the account's (or the pending) address.
export const sendTwoFactorCode = asyncHandler(async (req, res) => {
  const user = await userFromChallenge(req.body.challenge);

  let to = user.email || user.twoFactor?.email;
  const typed = typeof req.body.email === "string" ? req.body.email.trim().toLowerCase() : "";
  if (typed) {
    if (user.email) throw new ApiError(400, "The code is sent to the email already on your account");
    if (await User.exists({ email: typed, _id: { $ne: user._id } })) {
      throw new ApiError(409, "This email is used by another account");
    }
    to = typed;
  }
  if (!to) throw new ApiError(400, "Enter your email address");

  const wait = user.twoFactor?.sentAt ? RESEND_MS - (Date.now() - user.twoFactor.sentAt.getTime()) : 0;
  if (wait > 0) {
    throw new ApiError(429, `Please wait ${Math.ceil(wait / 1000)} seconds before asking for another code`);
  }

  await sendCode(user, to);
  res.json({ success: true, emailHint: maskEmail(to) });
});

// POST /api/auth/2fa/verify   Body: { challenge, code }
export const verifyTwoFactor = (publicUser, extraFor) =>
  asyncHandler(async (req, res) => {
    const user = await userFromChallenge(req.body.challenge);
    const tf = user.twoFactor || {};
    if (!tf.codeHash || !tf.codeExpires || tf.codeExpires < new Date()) {
      throw new ApiError(400, "This code has expired. Send a new one.");
    }
    if ((tf.attempts || 0) >= MAX_ATTEMPTS) {
      throw new ApiError(400, "Too many wrong tries. Send a new code.");
    }

    const code = String(req.body.code || "").replace(/\s+/g, "");
    const ok =
      /^\d{6}$/.test(code) &&
      crypto.timingSafeEqual(Buffer.from(hashCode(user._id, code)), Buffer.from(tf.codeHash));
    if (!ok) {
      await User.updateOne({ _id: user._id }, { $inc: { "twoFactor.attempts": 1 } });
      const left = MAX_ATTEMPTS - (tf.attempts || 0) - 1;
      throw new ApiError(400, left > 0 ? `That code is not right. ${left} ${left === 1 ? "try" : "tries"} left.` : "Too many wrong tries. Send a new code.");
    }

    // Used once: clear it atomically, so the same code can't log in twice
    const cleared = await User.updateOne(
      { _id: user._id, "twoFactor.codeHash": tf.codeHash },
      { $unset: { "twoFactor.codeHash": 1, "twoFactor.codeExpires": 1, "twoFactor.attempts": 1 } }
    );
    if (!cleared.modifiedCount) throw new ApiError(400, "This code was already used. Send a new one.");

    // The code reached this inbox, so the address is verified (and saved, if it was typed at login)
    if (tf.email && !user.email) {
      if (await User.exists({ email: tf.email, _id: { $ne: user._id } })) {
        throw new ApiError(409, "This email is used by another account");
      }
      user.email = tf.email;
    }
    user.isEmailVerified = true;
    user.set("twoFactor.email", undefined);
    await user.save();

    res.json({
      success: true,
      token: signToken(user, { mfa: true }),
      user: publicUser(user, extraFor ? await extraFor(user) : {}),
    });
  });
