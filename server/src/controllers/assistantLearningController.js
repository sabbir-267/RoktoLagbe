// server/src/controllers/assistantLearningController.js
//
// Admin side of the assistant's learning (see chatbot/learning.js): what users asked
// that it couldn't answer, answers people liked or disliked, and what it has learned.

import mongoose from "mongoose";
import { asyncHandler } from "../utils/asyncHandler.js";
import AssistantLog from "../models/AssistantLog.js";
import LearnedPhrase from "../models/LearnedPhrase.js";
import LearnedAnswer from "../models/LearnedAnswer.js";
import { refreshLearning, getLearningStats, keyOf, learnedId } from "../chatbot/learning.js";

const DAY = 24 * 60 * 60 * 1000;
const cleanExamples = (list) => {
  const seen = new Set();
  return (list || [])
    .map((q) => String(q).trim().slice(0, 300))
    .filter((q) => q && !seen.has(keyOf(q)) && seen.add(keyOf(q)))
    .slice(0, 30);
};

// GET /api/assistant/learning  → numbers, questions to teach, liked AI answers
export const learningOverview = asyncHandler(async (req, res) => {
  const since = new Date(Date.now() - 30 * DAY);
  const [counts] = await AssistantLog.aggregate([
    { $match: { createdAt: { $gte: since } } },
    {
      $group: {
        _id: null,
        chats: { $sum: 1 },
        up: { $sum: { $cond: [{ $eq: ["$feedback", "up"] }, 1, 0] } },
        down: { $sum: { $cond: [{ $eq: ["$feedback", "down"] }, 1, 0] } },
        notUnderstood: { $sum: { $cond: ["$understood", 0, 1] } },
        learned: { $sum: { $cond: ["$learned", 1, 0] } },
      },
    },
  ]);

  const toTeach = await AssistantLog.aggregate([
    { $match: { status: "open", createdAt: { $gte: new Date(Date.now() - 90 * DAY) }, $or: [{ understood: false }, { feedback: "down" }] } },
    { $sort: { createdAt: 1 } },
    {
      $group: {
        _id: "$normalized",
        question: { $last: "$question" },
        reply: { $last: "$reply" },
        lang: { $last: "$lang" },
        engine: { $last: "$engine" },
        times: { $sum: 1 },
        dislikes: { $sum: { $cond: [{ $eq: ["$feedback", "down"] }, 1, 0] } },
        lastAsked: { $max: "$createdAt" },
      },
    },
    { $sort: { times: -1, lastAsked: -1 } },
    { $limit: 40 },
  ]);

  const likedRaw = await AssistantLog.find({ engine: "ai", feedback: "up", status: "open" })
    .sort({ feedbackAt: -1 })
    .limit(60)
    .select("question normalized reply lang feedbackAt")
    .lean();
  const seen = new Set();
  const liked = likedRaw.filter((l) => !seen.has(l.normalized) && seen.add(l.normalized)).slice(0, 20);

  const c = counts || { chats: 0, up: 0, down: 0, notUnderstood: 0, learned: 0 };
  res.json({
    success: true,
    stats: {
      ...c,
      _id: undefined,
      satisfaction: c.up + c.down ? Math.round((c.up / (c.up + c.down)) * 100) : null,
      ...getLearningStats(),
    },
    toTeach: toTeach.map((t) => ({ key: t._id, ...t, _id: undefined })),
    liked: liked.map((l) => ({ id: l._id, key: l.normalized, question: l.question, reply: l.reply, lang: l.lang, at: l.feedbackAt })),
  });
});

// Mark the logs these questions came from as taught (or ignored)
const closeLogs = (keys, status) =>
  keys.length ? AssistantLog.updateMany({ normalized: { $in: keys }, status: "open" }, { status }) : null;

// POST /api/assistant/learning/answers  Body: { title, examples[], answer: { en, bn }, keys?[] }
export const teachAnswer = asyncHandler(async (req, res) => {
  const { title, examples, answer = {}, keys = [] } = req.body;
  const list = cleanExamples(examples);
  if (!list.length) return res.status(400).json({ success: false, message: "Add at least one question" });
  if (!answer.en?.trim() && !answer.bn?.trim()) return res.status(400).json({ success: false, message: "Write the answer in English or Bangla" });

  const doc = await LearnedAnswer.create({
    title: title.trim(),
    examples: list,
    answer: { en: answer.en?.trim() || "", bn: answer.bn?.trim() || "" },
    createdBy: req.user._id,
  });
  await closeLogs([...keys, ...list.map(keyOf)], "taught");
  const stats = await refreshLearning();
  res.status(201).json({ success: true, answer: doc, stats });
});

// GET /api/assistant/learning/answers
export const listAnswers = asyncHandler(async (req, res) => {
  const answers = await LearnedAnswer.find().sort({ createdAt: -1 }).populate("createdBy", "name").lean();
  res.json({ success: true, answers });
});

// PATCH /api/assistant/learning/answers/:id  Body: any of { title, examples, answer, active }
export const updateAnswer = asyncHandler(async (req, res) => {
  const doc = await LearnedAnswer.findById(req.params.id);
  if (!doc) return res.status(404).json({ success: false, message: "Answer not found" });
  const { title, examples, answer, active } = req.body;
  if (title !== undefined) doc.title = title.trim();
  if (examples !== undefined) {
    const list = cleanExamples(examples);
    if (!list.length) return res.status(400).json({ success: false, message: "Add at least one question" });
    doc.examples = list;
  }
  if (answer !== undefined) {
    const en = answer.en?.trim() ?? doc.answer.en;
    const bn = answer.bn?.trim() ?? doc.answer.bn;
    if (!en && !bn) return res.status(400).json({ success: false, message: "Write the answer in English or Bangla" });
    doc.answer = { en, bn };
  }
  if (active !== undefined) doc.active = Boolean(active);
  await doc.save();
  const stats = await refreshLearning();
  res.json({ success: true, answer: doc, stats });
});

// DELETE /api/assistant/learning/answers/:id
export const deleteAnswer = asyncHandler(async (req, res) => {
  const doc = await LearnedAnswer.findByIdAndDelete(req.params.id);
  if (!doc) return res.status(404).json({ success: false, message: "Answer not found" });
  await LearnedPhrase.deleteMany({ intent: learnedId(doc._id) });
  const stats = await refreshLearning();
  res.json({ success: true, stats });
});

// GET /api/assistant/learning/phrases  → wordings learned from users' 👍
export const listPhrases = asyncHandler(async (req, res) => {
  const phrases = await LearnedPhrase.find().sort({ createdAt: -1 }).limit(200).lean();
  const ids = phrases
    .filter((p) => p.intent.startsWith("learned_"))
    .map((p) => p.intent.slice(8))
    .filter((id) => mongoose.isValidObjectId(id));
  const titles = new Map((await LearnedAnswer.find({ _id: { $in: ids } }).select("title").lean()).map((a) => [learnedId(a._id), a.title]));
  res.json({
    success: true,
    phrases: phrases.map((p) => ({ ...p, intentLabel: titles.get(p.intent) || p.intent.replace(/_/g, " ") })),
  });
});

// PATCH /api/assistant/learning/phrases/:id  Body: { active }
export const updatePhrase = asyncHandler(async (req, res) => {
  const p = await LearnedPhrase.findByIdAndUpdate(req.params.id, { active: Boolean(req.body.active) }, { new: true });
  if (!p) return res.status(404).json({ success: false, message: "Phrase not found" });
  const stats = await refreshLearning();
  res.json({ success: true, phrase: p, stats });
});

// POST /api/assistant/learning/ignore  Body: { keys[] }  → hide questions from the to-teach list
export const ignoreQuestions = asyncHandler(async (req, res) => {
  const r = await closeLogs(req.body.keys, "ignored");
  res.json({ success: true, updated: r?.modifiedCount || 0 });
});
