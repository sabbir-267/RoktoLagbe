import { useCallback, useEffect, useState } from "react";
import toast from "react-hot-toast";
import {
  Brain,
  MessageCircleQuestion,
  ThumbsUp,
  ThumbsDown,
  GraduationCap,
  Sparkles,
  Trash2,
  Pencil,
  EyeOff,
} from "lucide-react";
import {
  getLearningOverview,
  listTaughtAnswers,
  listLearnedPhrases,
  teachAnswer,
  updateTaughtAnswer,
  deleteTaughtAnswer,
  setPhraseActive,
  ignoreQuestions,
} from "../../services/assistantLearning";
import { parseError } from "../../utils/errors";
import { formatDate } from "../../utils/donors";
import FormField from "../../components/FormField";
import Spinner from "../../components/Spinner";

const textarea =
  "mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm outline-none transition focus:border-brand-blue focus:ring-2 focus:ring-blue-200";

// Teach (or edit) an answer. initial: { title, examples[], answer: { en, bn } }
function TeachForm({ initial, keys = [], editId, onDone, onCancel }) {
  const [title, setTitle] = useState(initial.title || "");
  const [questions, setQuestions] = useState(
    (initial.examples || []).join("\n"),
  );
  const [en, setEn] = useState(initial.answer?.en || "");
  const [bn, setBn] = useState(initial.answer?.bn || "");
  const [saving, setSaving] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    const examples = questions
      .split("\n")
      .map((q) => q.trim())
      .filter(Boolean);
    if (title.trim().length < 2)
      return toast.error("Give the answer a short title");
    if (!examples.length) return toast.error("Add at least one question");
    if (!en.trim() && !bn.trim())
      return toast.error("Write the answer in English or Bangla");
    setSaving(true);
    try {
      const body = {
        title: title.trim(),
        examples,
        answer: { en: en.trim(), bn: bn.trim() },
      };
      if (editId) await updateTaughtAnswer(editId, body);
      else await teachAnswer({ ...body, keys });
      toast.success(
        editId
          ? "Answer updated, the assistant retrained"
          : "Taught! The assistant retrained and knows this now.",
      );
      onDone();
    } catch (err) {
      toast.error(parseError(err).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      onSubmit={submit}
      className="mt-3 space-y-3 rounded-xl border border-blue-100 bg-blue-50/50 p-4"
    >
      <FormField
        label="Title (for admins)"
        value={title}
        maxLength={120}
        onChange={(e) => setTitle(e.target.value)}
        placeholder="e.g. Donating after a tattoo"
      />
      <label className="block">
        <span className="text-sm font-medium text-gray-700">
          Questions people ask (one per line, any language)
        </span>
        <textarea
          rows={3}
          value={questions}
          onChange={(e) => setQuestions(e.target.value)}
          className={textarea}
        />
      </label>
      <div className="grid gap-3 md:grid-cols-2">
        <label className="block">
          <span className="text-sm font-medium text-gray-700">
            Answer in English
          </span>
          <textarea
            rows={4}
            maxLength={2000}
            value={en}
            onChange={(e) => setEn(e.target.value)}
            className={textarea}
          />
        </label>
        <label className="block">
          <span className="text-sm font-medium text-gray-700">
            Answer in Bangla
          </span>
          <textarea
            rows={4}
            maxLength={2000}
            value={bn}
            onChange={(e) => setBn(e.target.value)}
            className={textarea}
          />
        </label>
      </div>
      <p className="text-xs text-gray-500">
        Use **bold** and "- " bullet lines if you like. Medical answers should
        stay general: the blood bank's doctor decides.
      </p>
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={saving}
          className="btn-primary px-4 py-2 text-sm"
        >
          <GraduationCap size={16} />{" "}
          {saving ? "Saving…" : editId ? "Save changes" : "Teach the assistant"}
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="btn-secondary px-4 py-2 text-sm"
        >
          Cancel
        </button>
      </div>
    </form>
  );
}

function Stat({ label, value, tone = "text-brand-blue" }) {
  return (
    <div className="card p-4">
      <p className="text-xs font-medium text-gray-500">{label}</p>
      <p className={`mt-1 text-2xl font-bold ${tone}`}>{value ?? "–"}</p>
    </div>
  );
}

const SectionTitle = ({ icon: Icon, title, note }) => (
  <div className="mt-10">
    <h2 className="flex items-center gap-2 text-lg font-bold text-gray-900">
      <Icon size={20} className="text-brand-red" /> {title}
    </h2>
    {note && <p className="mt-1 text-sm text-gray-500">{note}</p>}
  </div>
);

// How the RoktoLagbe assistant learns from users, and teaching it what it doesn't know
export default function AdminAssistant() {
  const [data, setData] = useState(null);
  const [answers, setAnswers] = useState([]);
  const [phrases, setPhrases] = useState([]);
  const [error, setError] = useState(null);
  const [open, setOpen] = useState(null); // which form is open: "q:<key>", "l:<id>", "e:<id>"

  const fetchAll = () =>
    Promise.all([
      getLearningOverview(),
      listTaughtAnswers(),
      listLearnedPhrases(),
    ]);
  const apply = useCallback(([o, a, p]) => {
    setData(o);
    setAnswers(a.answers);
    setPhrases(p.phrases);
    setError(null);
  }, []);
  const fail = (err) => setError(parseError(err).message);
  const load = () => fetchAll().then(apply).catch(fail);
  useEffect(() => {
    let cancelled = false;
    fetchAll()
      .then((r) => !cancelled && apply(r))
      .catch((err) => !cancelled && fail(err));
    return () => {
      cancelled = true;
    };
  }, [apply]);

  const done = () => {
    setOpen(null);
    load();
  };
  const act = async (fn, msg) => {
    try {
      await fn();
      if (msg) toast.success(msg);
      load();
    } catch (err) {
      toast.error(parseError(err).message);
    }
  };

  if (error) return <p className="text-sm text-red-600">{error}</p>;
  if (!data) return <Spinner />;
  const s = data.stats;

  return (
    <section>
      <div className="rounded-xl border border-blue-100 bg-blue-50/60 p-4 text-sm text-gray-700">
        <p className="flex items-center gap-2 font-semibold text-brand-blue">
          <Brain size={18} /> How the assistant learns
        </p>
        <ul className="mt-2 list-disc space-y-1 pl-5">
          <li>
            <b>By itself:</b> when a logged-in user gives 👍 to an answer, it
            learns their way of asking and retrains at once. A 👎 on that answer
            makes it forget the wording again.
          </li>
          <li>
            <b>From you:</b> questions it didn't understand, and answers people
            disliked, appear below. Write an answer once and it knows it from
            then on, for both the free assistant and the AI.
          </li>
          <li>
            Users can never teach it facts directly, so nobody can make it say
            something wrong about blood donation.
          </li>
        </ul>
      </div>

      <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
        <Stat label="Chats (30 days)" value={s.chats} />
        <Stat
          label="Helpful rate"
          value={s.satisfaction === null ? "–" : `${s.satisfaction}%`}
          tone="text-green-700"
        />
        <Stat label="👍 Helpful" value={s.up} tone="text-green-700" />
        <Stat label="👎 Not helpful" value={s.down} tone="text-brand-red" />
        <Stat
          label="Didn't understand"
          value={s.notUnderstood}
          tone="text-amber-700"
        />
        <Stat label="Learned wordings" value={s.phrases} />
        <Stat label="Taught answers" value={s.answers} />
      </div>
      <p className="mt-2 text-xs text-gray-500">
        The free assistant now trains on {s.examples} example questions.
        {s.refreshedAt &&
          ` Last retrained ${new Date(s.refreshedAt).toLocaleString("en-GB")}.`}
      </p>

      {/* Questions to teach */}
      <SectionTitle
        icon={MessageCircleQuestion}
        title={`Questions to teach (${data.toTeach.length})`}
        note="Questions the assistant didn't understand, or whose answer got a 👎. Phone numbers and emails are hidden."
      />
      {data.toTeach.length === 0 ? (
        <p className="mt-3 rounded-xl bg-white p-4 text-sm text-gray-500 shadow-sm">
          Nothing waiting. 🎉
        </p>
      ) : (
        <ul className="mt-3 space-y-3">
          {data.toTeach.map((q) => (
            <li key={q.key} className="card p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-semibold text-gray-900">“{q.question}”</p>
                  <p className="mt-1 flex flex-wrap gap-2 text-xs text-gray-500">
                    <span>
                      Asked {q.times} time{q.times === 1 ? "" : "s"} · last{" "}
                      {formatDate(q.lastAsked)}
                    </span>
                    {q.dislikes > 0 ? (
                      <span className="rounded-full bg-red-50 px-2 font-semibold text-brand-red">
                        {q.dislikes} 👎
                      </span>
                    ) : (
                      <span className="rounded-full bg-amber-50 px-2 font-semibold text-amber-800">
                        Not understood
                      </span>
                    )}
                    <span className="rounded-full bg-gray-100 px-2">
                      {q.engine === "ai" ? "AI reply" : "Free assistant"}
                    </span>
                  </p>
                </div>
                {open !== `q:${q.key}` && (
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setOpen(`q:${q.key}`)}
                      className="btn-primary px-3 py-1.5 text-sm"
                    >
                      <GraduationCap size={15} /> Teach an answer
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        act(() => ignoreQuestions([q.key]), "Hidden")
                      }
                      className="btn-secondary px-3 py-1.5 text-sm"
                      title="Not worth an answer (spam, off-topic)"
                    >
                      <EyeOff size={15} /> Ignore
                    </button>
                  </div>
                )}
              </div>
              {q.reply && (
                <details className="mt-2 text-sm text-gray-600">
                  <summary className="cursor-pointer text-xs font-medium text-gray-500">
                    What it answered
                  </summary>
                  <p className="mt-1 whitespace-pre-wrap rounded-lg bg-gray-50 p-2">
                    {q.reply}
                  </p>
                </details>
              )}
              {open === `q:${q.key}` && (
                <TeachForm
                  initial={{ examples: [q.question] }}
                  keys={[q.key]}
                  onDone={done}
                  onCancel={() => setOpen(null)}
                />
              )}
            </li>
          ))}
        </ul>
      )}

      {/* Liked AI answers */}
      {data.liked.length > 0 && (
        <>
          <SectionTitle
            icon={Sparkles}
            title="AI answers people liked"
            note="Save a good AI answer so the free assistant can give it too, even when the AI is off."
          />
          <ul className="mt-3 space-y-3">
            {data.liked.map((l) => (
              <li key={l.id} className="card p-4">
                <p className="font-semibold text-gray-900">“{l.question}”</p>
                <p className="mt-1 line-clamp-3 whitespace-pre-wrap text-sm text-gray-600">
                  {l.reply}
                </p>
                {open === `l:${l.id}` ? (
                  <TeachForm
                    initial={{
                      examples: [l.question],
                      answer: { [l.lang]: l.reply },
                    }}
                    keys={[l.key]}
                    onDone={done}
                    onCancel={() => setOpen(null)}
                  />
                ) : (
                  <div className="mt-3 flex gap-2">
                    <button
                      type="button"
                      onClick={() => setOpen(`l:${l.id}`)}
                      className="btn-primary px-3 py-1.5 text-sm"
                    >
                      <GraduationCap size={15} /> Save as an answer
                    </button>
                    <button
                      type="button"
                      onClick={() => act(() => ignoreQuestions([l.key]))}
                      className="btn-secondary px-3 py-1.5 text-sm"
                    >
                      Dismiss
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </>
      )}

      {/* Taught answers */}
      <SectionTitle
        icon={GraduationCap}
        title={`Taught answers (${answers.length})`}
      />
      {open !== "new" ? (
        <button
          type="button"
          onClick={() => setOpen("new")}
          className="btn-secondary mt-3 px-3 py-1.5 text-sm"
        >
          <GraduationCap size={15} /> Teach something new
        </button>
      ) : (
        <TeachForm initial={{}} onDone={done} onCancel={() => setOpen(null)} />
      )}
      <ul className="mt-3 space-y-3">
        {answers.map((a) => (
          <li
            key={a._id}
            className={`card p-4 ${a.active ? "" : "opacity-60"}`}
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="font-semibold text-gray-900">{a.title}</p>
                <p className="text-xs text-gray-500">
                  Used {a.timesUsed} time{a.timesUsed === 1 ? "" : "s"} · taught{" "}
                  {formatDate(a.createdAt)}
                  {a.createdBy?.name && ` by ${a.createdBy.name}`}
                </p>
              </div>
              <div className="flex gap-1">
                <label className="flex items-center gap-1.5 rounded-lg px-2 text-sm text-gray-700">
                  <input
                    type="checkbox"
                    checked={a.active}
                    onChange={(e) =>
                      act(() =>
                        updateTaughtAnswer(a._id, { active: e.target.checked }),
                      )
                    }
                  />
                  On
                </label>
                <button
                  type="button"
                  onClick={() => setOpen(`e:${a._id}`)}
                  className="rounded-lg p-2 text-brand-blue hover:bg-blue-50"
                  title="Edit"
                >
                  <Pencil size={16} />
                </button>
                <button
                  type="button"
                  onClick={() =>
                    window.confirm(
                      `Delete "${a.title}"? The assistant will forget it.`,
                    ) && act(() => deleteTaughtAnswer(a._id), "Deleted")
                  }
                  className="rounded-lg p-2 text-brand-red hover:bg-red-50"
                  title="Delete"
                >
                  <Trash2 size={16} />
                </button>
              </div>
            </div>
            {open === `e:${a._id}` ? (
              <TeachForm
                initial={a}
                editId={a._id}
                onDone={done}
                onCancel={() => setOpen(null)}
              />
            ) : (
              <>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {a.examples.map((q) => (
                    <span
                      key={q}
                      className="rounded-full bg-gray-100 px-2.5 py-0.5 text-xs text-gray-700"
                    >
                      {q}
                    </span>
                  ))}
                </div>
                <div className="mt-2 grid gap-2 text-sm text-gray-700 md:grid-cols-2">
                  {a.answer.en && (
                    <p className="whitespace-pre-wrap rounded-lg bg-gray-50 p-2">
                      {a.answer.en}
                    </p>
                  )}
                  {a.answer.bn && (
                    <p className="whitespace-pre-wrap rounded-lg bg-gray-50 p-2">
                      {a.answer.bn}
                    </p>
                  )}
                </div>
              </>
            )}
          </li>
        ))}
      </ul>

      {/* Learned wordings */}
      <SectionTitle
        icon={Brain}
        title={`Wordings learned from users (${phrases.filter((p) => p.active).length} in use)`}
        note="New ways of asking, learned from 👍. Switch one off if it was matched to the wrong topic."
      />
      {phrases.length === 0 ? (
        <p className="mt-3 rounded-xl bg-white p-4 text-sm text-gray-500 shadow-sm">
          Nothing learned yet. It learns as people rate answers.
        </p>
      ) : (
        <div className="card mt-3 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-gray-100 text-xs uppercase text-gray-500">
              <tr>
                <th className="px-4 py-2">Wording</th>
                <th className="px-4 py-2">Understood as</th>
                <th className="px-4 py-2">Votes</th>
                <th className="px-4 py-2">In use</th>
              </tr>
            </thead>
            <tbody>
              {phrases.map((p) => (
                <tr
                  key={p._id}
                  className={`border-b border-gray-50 ${p.active ? "" : "text-gray-400"}`}
                >
                  <td className="px-4 py-2">{p.text}</td>
                  <td className="px-4 py-2 capitalize">{p.intentLabel}</td>
                  <td className="whitespace-nowrap px-4 py-2">
                    <ThumbsUp size={13} className="inline text-green-600" />{" "}
                    {p.votes}{" "}
                    <ThumbsDown
                      size={13}
                      className="ml-2 inline text-brand-red"
                    />{" "}
                    {p.downVotes}
                  </td>
                  <td className="px-4 py-2">
                    <input
                      type="checkbox"
                      aria-label="In use"
                      checked={p.active}
                      onChange={(e) =>
                        act(() => setPhraseActive(p._id, e.target.checked))
                      }
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
