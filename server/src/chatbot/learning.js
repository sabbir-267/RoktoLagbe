// server/src/chatbot/learning.js
//
// How the RoktoLagbe assistant learns from its users.
//
//  1. Every question and reply is logged (phone numbers and emails masked, kept 180 days).
//  2. 👍 on an offline answer from a logged-in user: that wording becomes a new training
//     example for the intent, and the model retrains at once (a few milliseconds).
//     👎 on an answer reached through a learned wording switches that wording off again.
//  3. Questions the model didn't understand, and answers people disliked, wait in the
//     admin portal. An admin's answer becomes a new intent for the offline model and is
//     added to the AI assistant's knowledge. Users never teach facts directly, so nobody
//     can make the assistant say something wrong about blood donation.

import crypto from "node:crypto";
import knowledge from "./knowledge.js";
import { normalize } from "./nlp.js";
import { setKnowledge, classifyText } from "./engine.js";
import AssistantLog from "../models/AssistantLog.js";
import LearnedPhrase from "../models/LearnedPhrase.js";
import LearnedAnswer from "../models/LearnedAnswer.js";

// Intents whose wording is never learned (too generic, or safety answers)
const NO_LEARN = new Set(["greeting", "fallback", "emergency", "thanks", "goodbye"]);
const DAILY_LEARN_LIMIT = Number(process.env.ASSISTANT_LEARN_LIMIT) || 20; // per user
const REFRESH_EVERY = 10 * 60 * 1000;

export const learnedId = (answerId) => `learned_${answerId}`;

// Hide phone numbers, emails and long numbers before anything is stored
export const maskPersonal = (text) =>
  String(text ?? "")
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, "[email]")
    .replace(/(?:\+?880[\s-]?|0)1[3-9](?:[\s-]?\d){8}/g, "[phone]")
    .replace(/[০-৯\d][০-৯\d\s-]{6,}[০-৯\d]/g, "[number]");

export const keyOf = (text) => normalize(text).slice(0, 300);

const BASE_EXAMPLES = new Set(knowledge.flatMap((i) => i.examples.map(keyOf)));
const BASE_IDS = new Set(knowledge.map((i) => i.id));

// ---------- The knowledge in use ----------

let learnedPrompt = "";
let stats = { phrases: 0, answers: 0, examples: 0, refreshedAt: null };

export const getLearnedPrompt = () => learnedPrompt;
export const getLearningStats = () => stats;

// Rebuild base knowledge + everything learned, and retrain the offline model
export const refreshLearning = async () => {
  const [phrases, answers] = await Promise.all([
    LearnedPhrase.find({ active: true }).select("text intent").lean(),
    LearnedAnswer.find({ active: true }).sort({ createdAt: 1 }).lean(),
  ]);

  const extra = new Map(); // intent → extra examples
  for (const p of phrases) {
    if (!extra.has(p.intent)) extra.set(p.intent, []);
    extra.get(p.intent).push(p.text);
  }

  const kb = knowledge.map((i) => (extra.has(i.id) ? { ...i, examples: [...i.examples, ...extra.get(i.id)] } : i));
  for (const a of answers) {
    const id = learnedId(a._id);
    const examples = [...a.examples, ...(extra.get(id) || [])].filter(Boolean);
    if (!examples.length || !(a.answer.en || a.answer.bn)) continue;
    kb.push({ id, examples, answer: { en: a.answer.en || a.answer.bn, bn: a.answer.bn || a.answer.en }, learned: true });
  }

  const examples = setKnowledge(kb);

  learnedPrompt = answers.length
    ? answers
        .map((a) => {
          const qs = a.examples.slice(0, 5).map((q) => `"${q}"`).join(", ");
          return `### ${a.title}\nPeople ask: ${qs}\n${a.answer.en ? `English: ${a.answer.en}\n` : ""}${a.answer.bn ? `Bangla: ${a.answer.bn}` : ""}`.trim();
        })
        .join("\n\n")
    : "";

  stats = { phrases: phrases.length, answers: answers.length, examples, refreshedAt: new Date() };
  return stats;
};

// Load what was learned when the server starts, and re-check every few minutes
// (in case another server instance learned something)
export const startLearning = async () => {
  try {
    const s = await refreshLearning();
    console.log(`🧠 Assistant learning loaded: ${s.phrases} learned phrasings, ${s.answers} taught answers`);
  } catch (err) {
    console.error("Assistant learning failed to load:", err.message);
  }
  setInterval(() => refreshLearning().catch(() => {}), REFRESH_EVERY).unref();
};

// ---------- Logging and feedback ----------

// Save one exchange; returns { logId, feedbackToken } for the 👍/👎 buttons
export const recordChat = async ({ question, reply, lang, engine, intent, confidence, user }) => {
  // For AI replies, also note what the offline model makes of the question
  let offline = { intent, score: confidence };
  if (engine === "ai" || intent === undefined) offline = classifyText(question);
  const masked = maskPersonal(question).slice(0, 1000);
  const token = crypto.randomBytes(12).toString("hex");
  const log = await AssistantLog.create({
    user: user?._id,
    question: masked,
    normalized: keyOf(masked),
    reply: String(reply || "").slice(0, 4000),
    lang,
    engine,
    intent: offline.intent || null,
    confidence: Number((offline.score || 0).toFixed(3)),
    understood: Boolean(offline.intent),
    token,
  });
  if (offline.intent?.startsWith("learned_")) {
    LearnedAnswer.updateOne({ _id: offline.intent.slice(8) }, { $inc: { timesUsed: 1 } }).catch(() => {});
  }
  return { logId: String(log._id), feedbackToken: token };
};

const canLearnFrom = (log) =>
  log.engine === "offline" &&
  log.understood &&
  log.intent &&
  !NO_LEARN.has(log.intent) &&
  (BASE_IDS.has(log.intent) || log.intent.startsWith("learned_")) &&
  !/\[(?:phone|email|number)\]/.test(log.question) &&
  log.normalized.length >= 6 &&
  log.normalized.length <= 300 &&
  !BASE_EXAMPLES.has(log.normalized);

// value: "up" | "down". Returns { learned, unlearned }
export const giveFeedback = async ({ logId, token, value, user }) => {
  const log = await AssistantLog.findById(logId).select("+token");
  if (!log || !log.token || log.token !== token) return null;
  if (log.feedback === value) return { learned: false, unlearned: false };
  log.feedback = value;
  log.feedbackAt = new Date();

  let learned = false;
  let unlearned = false;
  const phrase = log.normalized ? await LearnedPhrase.findOne({ normalized: log.normalized }) : null;

  if (value === "up" && user && canLearnFrom(log)) {
    if (phrase) {
      if (phrase.intent === log.intent) {
        phrase.votes += 1;
        if (!phrase.active && phrase.votes > phrase.downVotes) phrase.active = learned = true;
        await phrase.save();
      }
    } else {
      const today = new Date(Date.now() - 24 * 60 * 60 * 1000);
      const recent = await LearnedPhrase.countDocuments({ learnedFrom: user._id, createdAt: { $gte: today } });
      if (recent < DAILY_LEARN_LIMIT) {
        try {
          await LearnedPhrase.create({ text: log.question.slice(0, 300), normalized: log.normalized, intent: log.intent, learnedFrom: user._id });
          learned = true;
        } catch (err) {
          if (err.code !== 11000) throw err; // someone else just taught the same wording
        }
      }
    }
    log.learned = learned || log.learned;
  }

  if (value === "down" && phrase && phrase.intent === log.intent && phrase.active) {
    phrase.downVotes += 1;
    // A wording learned from users is dropped at the first 👎 that outweighs its 👍s
    if (phrase.source === "user" && phrase.downVotes >= phrase.votes) {
      phrase.active = false;
      unlearned = true;
    }
    await phrase.save();
  }

  await log.save();
  if (learned || unlearned) await refreshLearning();
  return { learned, unlearned };
};
