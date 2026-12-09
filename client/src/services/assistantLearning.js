import { api } from "./api";

// Admin: what the RoktoLagbe assistant has learned, and teaching it new answers
export const getLearningOverview = () =>
  api.get("/assistant/learning").then((r) => r.data);
export const listTaughtAnswers = () =>
  api.get("/assistant/learning/answers").then((r) => r.data);
export const teachAnswer = (body) =>
  api.post("/assistant/learning/answers", body).then((r) => r.data);
export const updateTaughtAnswer = (id, body) =>
  api.patch(`/assistant/learning/answers/${id}`, body).then((r) => r.data);
export const deleteTaughtAnswer = (id) =>
  api.delete(`/assistant/learning/answers/${id}`).then((r) => r.data);
export const listLearnedPhrases = () =>
  api.get("/assistant/learning/phrases").then((r) => r.data);
export const setPhraseActive = (id, active) =>
  api
    .patch(`/assistant/learning/phrases/${id}`, { active })
    .then((r) => r.data);
export const ignoreQuestions = (keys) =>
  api.post("/assistant/learning/ignore", { keys }).then((r) => r.data);
