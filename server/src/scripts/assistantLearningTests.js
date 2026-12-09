// server/src/scripts/assistantLearningTests.js
//
// The assistant learning from users: chats are logged, 👍 teaches new wordings, 👎 undoes
// them, and admins teach answers to questions it could not answer.
//
// Needs the API running with the free offline engine, so no AI calls are paid for:
//   ASSISTANT_ENGINE=offline PORT=5055 node src/server.js
//   BASE_URL=http://localhost:5055 npm run test:assistant-learning

import "dotenv/config";
import bcrypt from "bcryptjs";
import mongoose from "mongoose";
import { connectDB } from "../config/db.js";
import User from "../models/User.js";
import AssistantLog from "../models/AssistantLog.js";
import LearnedPhrase from "../models/LearnedPhrase.js";
import LearnedAnswer from "../models/LearnedAnswer.js";
import { loginThrough2fa } from "./helpers/twoFactorLogin.js";

const BASE = process.env.BASE_URL || "http://localhost:5000";
const PASSWORD = "password123";
const RUN = Date.now().toString(36).toUpperCase();

let passed = 0;
let failed = 0;
const check = (name, ok, detail = "") => {
  ok ? passed++ : failed++;
  console.log(`${ok ? "✅" : "❌"} ${name}${!ok && detail ? `\n     → ${detail}` : ""}`);
};

const api = async (method, path, token, body) => {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const res = await fetch(BASE + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  if (res.status === 429) throw new Error(`Rate limited (429) on ${method} ${path}. Restart the server.`);
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* non-JSON */
  }
  return { status: res.status, data };
};

const created = { userIds: [], logIds: [], keys: [], answerIds: [] };

const makeUser = async (label, role = "user") => {
  let phone;
  for (let i = 0; i < 50 && !phone; i++) {
    const p = "0199995" + String(Math.floor(Math.random() * 1e4)).padStart(4, "0");
    if (!(await User.exists({ phone: p }))) phone = p;
  }
  const user = await User.create({ name: `ZZ Learn ${label} ${RUN}`, phone, passwordHash: await bcrypt.hash(PASSWORD, 10), role });
  created.userIds.push(user._id);
  const r = await loginThrough2fa(api, { phone, password: PASSWORD });
  if (r.status !== 200) throw new Error(`Could not log in ${label}: ${r.status}`);
  return { id: String(user._id), token: r.data.token };
};

const ask = async (message, token, lang = "en") => {
  const r = await api("POST", "/api/assistant/chat", token, { message, lang, history: [] });
  if (r.data?.logId) created.logIds.push(r.data.logId);
  return r;
};
const rate = (r, value, token) =>
  api("POST", "/api/assistant/feedback", token, { logId: r.data?.logId, token: r.data?.feedbackToken, value });

// A new wording of "how long between donations" that isn't in knowledge.js
const PHRASE = "gap between two donations kotodin";
const NONSENSE = `zxqv blorf quantum pineapple ${RUN.toLowerCase()}`;
const NONSENSE2 = "what is blorf exactly";

const run = async () => {
  const health = await api("GET", "/api/health").catch(() => null);
  if (!health || health.status !== 200) throw new Error(`API not reachable at ${BASE}.`);
  const welcome = await api("GET", "/api/assistant/welcome");
  if (welcome.data?.engine !== "offline") throw new Error("Start the API with ASSISTANT_ENGINE=offline for this test (AI replies cost money).");
  await connectDB();
  if (await LearnedPhrase.exists({ normalized: PHRASE })) throw new Error(`"${PHRASE}" was learned earlier; remove it first.`);
  created.keys.push(PHRASE, NONSENSE, NONSENSE2);
  const user = await makeUser("User");
  const admin = await makeUser("Admin", "admin");

  console.log("— Logging —");
  const p = await ask("my number is 01712345678, can I donate?", user.token);
  check("a reply comes with a log id and a rating token", p.status === 200 && p.data?.logId && p.data?.feedbackToken, JSON.stringify(p.data));
  const plog = await AssistantLog.findById(p.data?.logId).lean();
  check("  the phone number is masked in the log", plog && !plog.question.includes("01712345678") && plog.question.includes("[phone]"), plog?.question);
  const wrong = await api("POST", "/api/assistant/feedback", null, { logId: p.data?.logId, token: "0123456789abcdef", value: "up" });
  check("rating with a wrong token is refused (404)", wrong.status === 404, `status ${wrong.status}`);

  console.log("\n— Learning a new wording from 👍 —");
  const first = await ask(PHRASE, user.token);
  check("the offline bot understands the new wording", first.data?.intent === "donation_gap", JSON.stringify(first.data?.intent));
  const guestAsk = await ask(PHRASE, null);
  const g = await rate(guestAsk, "up", null);
  check("a guest's 👍 is saved but teaches nothing", g.status === 200 && g.data?.learned === false, JSON.stringify(g.data));
  const up = await rate(first, "up", user.token);
  check("a member's 👍 teaches it the wording", up.status === 200 && up.data?.learned === true, JSON.stringify(up.data));
  const phrase = await LearnedPhrase.findOne({ normalized: PHRASE }).lean();
  check("  saved as a learned phrase for that intent", phrase?.intent === "donation_gap" && phrase.active, JSON.stringify(phrase));
  const again = await ask(PHRASE, user.token);
  check("  asked again, it is now more confident", again.data?.confidence > first.data?.confidence, `${first.data?.confidence} → ${again.data?.confidence}`);
  const down = await rate(again, "down", user.token);
  check("a 👎 on that answer unlearns the wording", down.data?.unlearned === true, JSON.stringify(down.data));
  const after = await LearnedPhrase.findOne({ normalized: PHRASE }).lean();
  check("  the phrase is switched off", after?.active === false, JSON.stringify(after));

  console.log("\n— Admins teach what it couldn't answer —");
  const unknown = await ask(NONSENSE, user.token);
  check("an unknown question gets the 'didn't understand' reply", unknown.data?.intent === null, JSON.stringify(unknown.data?.intent));
  const nope = await api("GET", "/api/assistant/learning", user.token);
  check("a normal user can't open the learning page (403)", nope.status === 403, `status ${nope.status}`);
  const ov = await api("GET", "/api/assistant/learning", admin.token);
  const item = ov.data?.toTeach?.find((t) => t.question === NONSENSE);
  check("admins see it in 'questions to teach'", ov.status === 200 && Boolean(item), JSON.stringify(ov.data?.toTeach?.slice(0, 3)));
  check("  with numbers for the last 30 days", typeof ov.data?.stats?.chats === "number" && ov.data.stats.chats >= 5, JSON.stringify(ov.data?.stats));
  const bad = await api("POST", "/api/assistant/learning/answers", admin.token, { title: "Blorf", examples: [NONSENSE], answer: {} });
  check("an answer with no text is refused (400)", bad.status === 400, `status ${bad.status}`);
  const ANSWER = `Blorf is a test word, ${RUN}.`;
  const taught = await api("POST", "/api/assistant/learning/answers", admin.token, {
    title: `ZZ Blorf ${RUN}`, examples: [NONSENSE, NONSENSE2], answer: { en: ANSWER }, keys: [item?.key].filter(Boolean),
  });
  if (taught.data?.answer?._id) created.answerIds.push(taught.data.answer._id);
  check("an admin teaches an answer (201)", taught.status === 201 && taught.data?.stats?.answers >= 1, JSON.stringify(taught.data));
  const learnt = await ask(NONSENSE2, user.token);
  check("the bot now answers with the taught answer", learnt.data?.reply === ANSWER && learnt.data?.intent?.startsWith("learned_"), JSON.stringify(learnt.data));
  const bn = await ask(NONSENSE2, user.token, "bn");
  check("  in Bangla too (English text when no Bangla was written)", bn.data?.reply === ANSWER, bn.data?.reply);
  const ov2 = await api("GET", "/api/assistant/learning", admin.token);
  check("  and the question left the to-teach list", !ov2.data?.toTeach?.some((t) => t.question === NONSENSE));
  const off = await api("PATCH", `/api/assistant/learning/answers/${taught.data?.answer?._id}`, admin.token, { active: false });
  check("switching the answer off works", off.status === 200 && off.data?.answer?.active === false);
  const gone = await ask(NONSENSE2, user.token);
  check("  then the bot no longer gives it", gone.data?.reply !== ANSWER, gone.data?.reply);
  const list = await api("GET", "/api/assistant/learning/phrases", admin.token);
  check("admins can list learned phrasings", list.status === 200 && list.data?.phrases?.some((x) => x.normalized === PHRASE));
  const del = await api("DELETE", `/api/assistant/learning/answers/${taught.data?.answer?._id}`, admin.token);
  check("deleting a taught answer works", del.status === 200);
};

const cleanup = async () => {
  try {
    const [u, l, p, a] = await Promise.all([
      User.deleteMany({ _id: { $in: created.userIds }, name: /^ZZ Learn / }),
      AssistantLog.deleteMany({ $or: [{ _id: { $in: created.logIds } }, { user: { $in: created.userIds } }] }),
      LearnedPhrase.deleteMany({ normalized: { $in: created.keys } }),
      LearnedAnswer.deleteMany({ $or: [{ _id: { $in: created.answerIds } }, { title: new RegExp(`^ZZ .*${RUN}$`) }] }),
    ]);
    console.log(`\n🧹 Test data removed: ${u.deletedCount} users, ${l.deletedCount} logs, ${p.deletedCount} phrases, ${a.deletedCount} answers`);
  } catch (err) {
    console.error(`Cleanup failed (delete "ZZ Learn ... ${RUN}" data manually):`, err.message);
  }
};

try {
  await run();
} catch (err) {
  failed++;
  console.error("\n💥 Test run aborted:", err.message);
} finally {
  if (mongoose.connection.readyState === 1) {
    await cleanup();
    await mongoose.disconnect();
  }
  console.log(`\nResult: ${passed} passed, ${failed} failed`);
  process.exitCode = failed ? 1 : 0;
}
