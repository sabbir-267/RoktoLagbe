// server/src/controllers/assistantController.js
import { asyncHandler } from "../utils/asyncHandler.js";
import { replyOffline, welcome } from "../chatbot/engine.js";
import { replyWithClaude } from "../chatbot/claudeAssistant.js";
import { recordChat, giveFeedback } from "../chatbot/learning.js";

// ASSISTANT_ENGINE: "auto" (default) uses Claude when ANTHROPIC_API_KEY is set and the
// free offline assistant otherwise, or whenever the Claude call fails. "offline" never
// calls the API; "ai" never falls back.
const engineSetting = () => (process.env.ASSISTANT_ENGINE || "auto").toLowerCase();
const aiEnabled = () => {
  const s = engineSetting();
  return s === "ai" || (s === "auto" && Boolean(process.env.ANTHROPIC_API_KEY));
};

// GET /api/assistant/welcome?lang=bn
export const getWelcome = (req, res) => {
  const lang = req.query.lang === "bn" ? "bn" : "en";
  res.json({ success: true, ...welcome(lang), engine: aiEnabled() ? "ai" : "offline" });
};

// POST /api/assistant/chat   Body: { message, history?: [{ role, content, intent? }], lang? }
export const chat = asyncHandler(async (req, res) => {
  const { message, history = [], lang = "en" } = req.body;
  const args = { text: message.trim(), history, lang: lang === "bn" ? "bn" : "en", user: req.user };

  if (aiEnabled()) {
    try {
      const out = await replyWithClaude(args);
      const log = await logSafely({ ...args, reply: out.reply, engine: "ai" });
      return res.json({ success: true, engine: "ai", suggestions: [], ...out, ...log });
    } catch (err) {
      if (engineSetting() === "ai") throw err;
      // Log the error type only, never the user's message
      console.error("AI assistant unavailable, using the offline assistant:", err?.status ?? "", err?.message ?? "");
    }
  }

  const out = await replyOffline(args);
  const log = await logSafely({ ...args, reply: out.reply, engine: "offline", intent: out.intent ?? null, confidence: out.confidence });
  res.json({ success: true, ...out, ...log });
});

// A failed log must never cost the user their answer
const logSafely = async ({ text, reply, lang, user, engine, intent, confidence }) => {
  try {
    return await recordChat({ question: text, reply, lang, engine, intent, confidence, user });
  } catch (err) {
    console.error("Assistant log failed:", err.message);
    return {};
  }
};

// POST /api/assistant/feedback   Body: { logId, token, value: "up" | "down" }
export const feedback = asyncHandler(async (req, res) => {
  const { logId, token, value } = req.body;
  const out = await giveFeedback({ logId, token, value, user: req.user });
  if (!out) return res.status(404).json({ success: false, message: "That reply can't be rated any more." });
  res.json({ success: true, ...out });
});
