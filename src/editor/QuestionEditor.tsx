// SPDX-License-Identifier: MPL-2.0
// Per-question structured editor. Dispatches kind-specific answer controls.
// Shared fields (title, points, text, hint, feedback) render for all kinds.

import { useState } from "react";
import type {
  FibQuestion,
  McQuestion,
  MsQuestion,
  Question,
  QuestionKind,
  TfQuestion,
} from "../model/types.js";
import { QUESTION_KIND_LABELS } from "../model/types.js";
import { newId } from "../model/factory.js";
import { conversionLosses, convertQuestion } from "../model/convert.js";
import { ENUM_OPTIONS } from "../app/options.js";
import { RichText } from "./RichText.js";

interface Props {
  question: Question;
  onChange: (q: Question) => void;
  /** omit to hide the delete button (e.g. modal mode has its own) */
  onRemove?: () => void;
  /** omit to hide the move up/down buttons */
  onMove?: (dir: -1 | 1) => void;
}

const KINDS = Object.keys(QUESTION_KIND_LABELS) as QuestionKind[];

/** Editor form for one question, dispatching to kind-specific fields. */
export function QuestionEditor({ question, onChange, onRemove, onMove }: Props) {
  const q = question;
  const set = (patch: Partial<Question>) => onChange({ ...q, ...patch } as Question);

  const [pendingKind, setPendingKind] = useState<QuestionKind | null>(null);

  const changeKind = (kind: QuestionKind) => {
    if (kind === q.kind) return;
    if (conversionLosses(q, kind).length === 0) {
      onChange(convertQuestion(q, kind));
    } else {
      setPendingKind(kind);
    }
  };

  return (
    <fieldset className="question">
      <legend>
        <span className="kind-badge">{QUESTION_KIND_LABELS[q.kind]}</span>
        {(onMove || onRemove) && (
          <span className="q-actions">
            {onMove && (
              <>
                <button type="button" onClick={() => onMove(-1)} title="Move up">↑</button>
                <button type="button" onClick={() => onMove(1)} title="Move down">↓</button>
              </>
            )}
            {onRemove && (
              <button type="button" className="danger" onClick={onRemove} title="Delete question">✕</button>
            )}
          </span>
        )}
      </legend>

      <div className="row">
        <label>
          Type{" "}
          <select value={q.kind} onChange={(e) => changeKind(e.target.value as QuestionKind)}>
            {KINDS.map((k) => (
              <option key={k} value={k}>{QUESTION_KIND_LABELS[k]}</option>
            ))}
          </select>
        </label>
        <label>
          Points{" "}
          <input
            type="number"
            min={0}
            step={0.5}
            value={q.points ?? 1}
            onChange={(e) => set({ points: parseFloat(e.target.value) || 0 })}
          />
        </label>
        <label className="grow">
          Title (optional){" "}
          <input value={q.title ?? ""} onChange={(e) => set({ title: e.target.value || undefined })} />
        </label>
      </div>

      {q.kind !== "FIB" && (
        <label className="block">
          Question Text
          <RichText value={q.text} onChange={(html) => set({ text: html })} />
        </label>
      )}

      <KindFields q={q} set={set} />


      <details className="extras">
        <summary>Hint &amp; general feedback</summary>
        <label className="block">
          Hint
          <RichText compact value={q.hint ?? ""} onChange={(html) => set({ hint: html || undefined })} />
        </label>
        <label className="block">
          Feedback
          <RichText compact value={q.feedback ?? ""} onChange={(html) => set({ feedback: html || undefined })} />
        </label>
      </details>

      <details className="extras">
        <summary>Advanced question settings</summary>
        <div className="row">
          <label>
            Difficulty{" "}
            <select
              value={q.difficulty ?? 1}
              onChange={(e) => {
                const value = Number(e.target.value);
                set({ difficulty: value === 1 ? undefined : value });
              }}
            >
              {[1, 2, 3, 4, 5].map((n) => (
                <option key={n} value={n}>{n}{n === 1 ? " (default)" : ""}</option>
              ))}
            </select>
          </label>
          <label>
            <input
              type="checkbox"
              checked={q.isBonus === true}
              onChange={(e) => set({ isBonus: e.target.checked ? true : undefined })}
            />{" "}
            Bonus question
          </label>
          <label>
            <input
              type="checkbox"
              checked={q.isMandatory === true}
              onChange={(e) => set({ isMandatory: e.target.checked ? true : undefined })}
            />{" "}
            Mandatory question
          </label>
        </div>
      </details>

      {pendingKind && (
        <div className="modal-backdrop">
          <div className="modal confirm-modal" role="alertdialog" aria-modal="true" aria-label="Confirm conversion">
            <h3>
              Convert to {QUESTION_KIND_LABELS[pendingKind]}?
            </h3>
            <p>The following content cannot be carried over and will be removed:</p>
            <ul>
              {conversionLosses(q, pendingKind).map((loss) => (
                <li key={loss}>{loss}</li>
              ))}
            </ul>
            <div className="modal-actions">
              <button
                type="button"
                className="danger"
                onClick={() => {
                  onChange(convertQuestion(q, pendingKind));
                  setPendingKind(null);
                }}
              >
                Convert and discard
              </button>
              <button type="button" onClick={() => setPendingKind(null)}>
                Keep {QUESTION_KIND_LABELS[q.kind]}
              </button>
            </div>
          </div>
        </div>
      )}
    </fieldset>
  );
}

const numericValue = (value: string): number => {
  const n = parseFloat(value);
  return Number.isFinite(n) ? n : 0;
};

const optionalNumericValue = (value: string): number | undefined => {
  if (value.trim() === "") return undefined;
  const n = parseFloat(value);
  return Number.isFinite(n) ? n : undefined;
};

type ChoiceQuestion = McQuestion | MsQuestion | TfQuestion;

function PresentationSettings({
  q,
  set,
  includeRandomize = false,
}: {
  q: ChoiceQuestion;
  set: (patch: Partial<Question>) => void;
  includeRandomize?: boolean;
}) {
  return (
    <div className="row option-row">
      {includeRandomize && (q.kind === "MC" || q.kind === "MS") && (
        <label>
          Randomize answer order{" "}
          <select
            value={q.randomize === undefined ? "inherit" : q.randomize ? "yes" : "no"}
            onChange={(e) =>
              set({
                randomize: e.target.value === "inherit" ? undefined : e.target.value === "yes",
              })
            }
          >
            <option value="inherit">Use library default</option>
            <option value="yes">Yes</option>
            <option value="no">No</option>
          </select>
        </label>
      )}
      <label>
        Enumeration{" "}
        <select
          value={q.enumeration ?? ""}
          onChange={(e) => set({ enumeration: e.target.value || undefined })}
        >
          <option value="">Use export default</option>
          {ENUM_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>{option.label}</option>
          ))}
        </select>
      </label>
      {q.displayStyle !== undefined && (
        <span
          className="hint-line"
          title="Legacy Brightspace display-style value. Modern Brightspace no longer exposes this setting; the imported value is preserved on QTI export."
        >
          Legacy display style preserved
        </span>
      )}
    </div>
  );
}

function GradingSelect({
  value,
  onChange,
  kind,
}: {
  value: number;
  onChange: (value: number) => void;
  kind: "MS" | "MAT" | "ORD";
}) {
  const options = kind === "MS"
    ? [
        [0, "All or Nothing"],
        [1, "Right Minus Wrong Selections"],
        [2, "Correct Selections"],
        [3, "Correct Answers, Limited Selections"],
      ]
    : [
        [0, "Equally weighted"],
        [1, "All or nothing"],
        [2, "Right minus wrong"],
      ];
  return (
    <label>
      {kind === "MS" ? "How are points assigned to blanks?" : "Grading"}{" "}
      <select value={value} onChange={(e) => onChange(Number(e.target.value))}>
        {options.map(([optionValue, label]) => (
          <option key={optionValue} value={optionValue}>{label}</option>
        ))}
      </select>
    </label>
  );
}

function FeedbackField({
  value,
  onChange,
}: {
  value: string | undefined;
  onChange: (html: string | undefined) => void;
}) {
  return (
    <div className="answer-feedback">
      <span>Feedback</span>
      <RichText
        compact
        placeholder="feedback (optional)"
        value={value ?? ""}
        onChange={(html) => onChange(html || undefined)}
      />
    </div>
  );
}

type FibBlank = Extract<FibQuestion["parts"][number], { part: "blank" }>;

function FibBlankEditor({
  blank,
  onChange,
  onRemove,
  onMove,
  canMoveUp,
  canMoveDown,
}: {
  blank: FibBlank;
  onChange: (blank: FibBlank) => void;
  onRemove: () => void;
  onMove: (dir: -1 | 1) => void;
  canMoveUp: boolean;
  canMoveDown: boolean;
}) {
  const setAnswers = (answers: string[]) => onChange({ ...blank, answers });
  return (
    <div className="fib-blank-editor">
      <div className="row">
        <button type="button" disabled={!canMoveUp} title="Move up" onClick={() => onMove(-1)}>↑</button>
        <button type="button" disabled={!canMoveDown} title="Move down" onClick={() => onMove(1)}>↓</button>
        <span className="kind-badge">blank</span>
        <label>
          Weight{" "}
          <input
            type="number"
            min={0}
            max={100}
            step={1}
            placeholder="equal"
            value={blank.weight ?? ""}
            onChange={(e) => onChange({ ...blank, weight: optionalNumericValue(e.target.value) })}
          />
          %
        </label>
        <label>
          <input
            type="checkbox"
            checked={blank.caseSensitive === true}
            onChange={(e) => onChange({ ...blank, caseSensitive: e.target.checked ? true : undefined })}
          />{" "}
          Case Sensitive
        </label>
        <label>
          Columns{" "}
          <input
            type="number"
            min={1}
            step={1}
            placeholder="30"
            value={blank.columns ?? ""}
            onChange={(e) => onChange({ ...blank, columns: optionalNumericValue(e.target.value) })}
          />
        </label>
        <label>
          Rows{" "}
          <input
            type="number"
            min={1}
            step={1}
            placeholder="1"
            value={blank.rows ?? ""}
            onChange={(e) => onChange({ ...blank, rows: optionalNumericValue(e.target.value) })}
          />
        </label>
        <button type="button" className="danger" onClick={onRemove}>✕</button>
      </div>
      {blank.answers.map((answer, i) => (
        <div key={i} className="row fib-answer-row">
          <input
            className="grow"
            placeholder={`Answer ${i + 1}`}
            value={answer}
            onChange={(e) =>
              setAnswers(blank.answers.map((x, j) => (j === i ? e.target.value : x)))
            }
          />
          <button
            type="button"
            className="danger"
            disabled={blank.answers.length <= 1}
            onClick={() => setAnswers(blank.answers.filter((_, j) => j !== i))}
          >✕</button>
        </div>
      ))}
      <button type="button" onClick={() => setAnswers([...blank.answers, ""])}>+ Add Answer</button>
    </div>
  );
}

function KindFields({
  q,
  set,
}: {
  q: Question;
  set: (patch: Partial<Question>) => void;
}) {
  switch (q.kind) {
    case "MC": {
      const customWeights = q.answers.some((a) => a.weight !== 0 && a.weight !== 100);
      return (
        <div className="answers">
          <PresentationSettings q={q} set={set} includeRandomize />
          <p className="hint-line">
            {customWeights
              ? "Enter each answer's percentage weight. The radio button is a shortcut for exactly one 100% answer."
              : "Mark exactly one answer correct, or enter custom percentage weights."}
          </p>
          {q.answers.map((a, i) => {
            const soleCorrect = a.weight === 100 && q.answers.every((x, j) => j === i || x.weight === 0);
            return (
              <div key={a.id}>
                <div className="answer-row">
                  <input
                    type="radio"
                    name={`mc-${q.id}`}
                    title="Make this the only correct answer"
                    checked={soleCorrect}
                    onChange={() =>
                      set({
                        answers: q.answers.map((x, j) => ({ ...x, weight: j === i ? 100 : 0 })),
                      })
                    }
                  />
                  <RichText compact value={a.html} onChange={(html) =>
                    set({ answers: q.answers.map((x, j) => (j === i ? { ...x, html } : x)) })
                  } />
                  <label className="weight-field">
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step={1}
                      aria-label={`Answer ${i + 1} weight`}
                      value={a.weight}
                      onChange={(e) =>
                        set({
                          answers: q.answers.map((x, j) =>
                            j === i ? { ...x, weight: numericValue(e.target.value) } : x,
                          ),
                        })
                      }
                    />
                    <span>%</span>
                  </label>
                  <button type="button" className="danger" disabled={q.answers.length <= 2}
                    onClick={() => set({ answers: q.answers.filter((_, j) => j !== i) })}>✕</button>
                </div>
                <FeedbackField
                  value={a.feedback}
                  onChange={(feedback) =>
                    set({
                      answers: q.answers.map((x, j) =>
                        j === i ? { ...x, feedback } : x,
                      ),
                    })
                  }
                />
              </div>
            );
          })}
          <button type="button" onClick={() =>
            set({ answers: [...q.answers, { id: newId("a"), html: "", weight: 0 }] })
          }>+ Add Answer</button>
        </div>
      );
    }

    case "MS":
      return (
        <div className="answers">
          <div className="row option-row">
            <GradingSelect
              kind="MS"
              value={q.gradingType ?? 2}
              onChange={(gradingType) => set({ gradingType: gradingType as 0 | 1 | 2 | 3 })}
            />
          </div>
          <PresentationSettings q={q} set={set} includeRandomize />
          <p className="hint-line">Mark all correct answers.</p>
          {q.answers.map((a, i) => (
            <div key={a.id}>
              <div className="answer-row">
                <input
                  type="checkbox"
                  checked={a.isCorrect}
                  onChange={(e) =>
                    set({
                      answers: q.answers.map((x, j) =>
                        j === i ? { ...x, isCorrect: e.target.checked } : x,
                      ),
                    })
                  }
                />
                <RichText compact value={a.html} onChange={(html) =>
                  set({ answers: q.answers.map((x, j) => (j === i ? { ...x, html } : x)) })
                } />
                <button type="button" className="danger" disabled={q.answers.length <= 2}
                  onClick={() => set({ answers: q.answers.filter((_, j) => j !== i) })}>✕</button>
              </div>
              <FeedbackField
                value={a.feedback}
                onChange={(feedback) =>
                  set({
                    answers: q.answers.map((x, j) =>
                      j === i ? { ...x, feedback } : x,
                    ),
                  })
                }
              />
            </div>
          ))}
          <button type="button" onClick={() =>
            set({ answers: [...q.answers, { id: newId("a"), html: "", isCorrect: false }] })
          }>+ Add Answer</button>
        </div>
      );

    case "TF":
      return (
        <div className="answers">
          <PresentationSettings q={q} set={set} />
          <p className="hint-line">Use the radio buttons for standard 100/0 scoring, or enter custom percentage weights.</p>
          {([
            { key: "true" as const, label: "True", weight: q.trueWeight, feedback: q.trueFeedback },
            { key: "false" as const, label: "False", weight: q.falseWeight, feedback: q.falseFeedback },
          ]).map((side) => {
            const soleCorrect = side.key === "true"
              ? q.trueWeight === 100 && q.falseWeight === 0
              : q.falseWeight === 100 && q.trueWeight === 0;
            const weightField = side.key === "true" ? "trueWeight" : "falseWeight";
            const feedbackField = side.key === "true" ? "trueFeedback" : "falseFeedback";
            return (
              <div key={side.key}>
                <div className="answer-row">
                  <label>
                    <input
                      type="radio"
                      name={`tf-${q.id}`}
                      checked={soleCorrect}
                      onChange={() => set({ trueWeight: side.key === "true" ? 100 : 0, falseWeight: side.key === "false" ? 100 : 0 })}
                    />{" "}
                    {side.label} is correct
                  </label>
                  <label className="weight-field">
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step={1}
                      aria-label={`${side.label} weight`}
                      value={side.weight}
                      onChange={(e) => set({ [weightField]: numericValue(e.target.value) } as Partial<Question>)}
                    />
                    <span>%</span>
                  </label>
                </div>
                <FeedbackField
                  value={side.feedback}
                  onChange={(feedback) => set({ [feedbackField]: feedback } as Partial<Question>)}
                />
              </div>
            );
          })}
        </div>
      );

    case "FIB": {
      const movePart = (from: number, delta: number) => {
        const to = from + delta;
        if (to < 0 || to >= q.parts.length) return;
        const parts = [...q.parts];
        const [part] = parts.splice(from, 1);
        if (!part) return;
        parts.splice(to, 0, part);
        set({ parts });
      };
      return (
        <div className="answers">
          <p className="hint-line">
            Fill-in-the-blank: text segments interleaved with blanks. Each blank accepts
            one or more correct answers.
          </p>
          {q.parts.map((p, i) =>
            p.part === "text" ? (
              <div key={p.id} className="answer-row">
                <button type="button" disabled={i === 0} title="Move up" onClick={() => movePart(i, -1)}>↑</button>
                <button type="button" disabled={i === q.parts.length - 1} title="Move down" onClick={() => movePart(i, 1)}>↓</button>
                <RichText
                  compact
                  value={p.html}
                  onChange={(html) =>
                    set({ parts: q.parts.map((x, j) => (j === i ? { ...x, html } : x)) })
                  }
                />
                <button type="button" className="danger" title="Delete text segment"
                  onClick={() => set({ parts: q.parts.filter((_, j) => j !== i) })}>✕</button>
              </div>
            ) : (
              <FibBlankEditor
                key={p.id}
                blank={p}
                onChange={(blank) =>
                  set({ parts: q.parts.map((x, j) => (j === i ? blank : x)) })
                }
                onRemove={() => set({ parts: q.parts.filter((_, j) => j !== i) })}
                onMove={(dir) => movePart(i, dir)}
                canMoveUp={i > 0}
                canMoveDown={i < q.parts.length - 1}
              />
            ),
          )}
          <div className="row">
            <button type="button" onClick={() =>
              set({
                parts: [
                  ...q.parts,
                  { id: newId("p"), part: "blank", answers: [""] },
                  { id: newId("p"), part: "text", html: "" },
                ],
              })
            }>+ Add Blank</button>
            <button type="button" onClick={() =>
              set({ parts: [...q.parts, { id: newId("p"), part: "text", html: "" }] })
            }>+ Add Text</button>
          </div>
        </div>
      );
    }

    case "MAT": {
      const removeMatch = (id: string) =>
        set({
          matches: q.matches.filter((m) => m.id !== id),
          choices: q.choices.map((c) => ({
            ...c,
            correctMatchIds: c.correctMatchIds.filter((mid) => mid !== id),
          })),
        });
      const toggleCorrect = (choiceId: string, matchId: string) =>
        set({
          choices: q.choices.map((c) => {
            if (c.id !== choiceId) return c;
            const has = c.correctMatchIds.includes(matchId);
            return {
              ...c,
              correctMatchIds: has
                ? c.correctMatchIds.filter((id) => id !== matchId)
                : [...c.correctMatchIds, matchId],
            };
          }),
        });
      return (
        <div className="answers">
          <div className="row option-row">
            <GradingSelect
              kind="MAT"
              value={q.gradingType}
              onChange={(gradingType) => set({ gradingType: gradingType as 0 | 1 | 2 })}
            />
          </div>
          <p className="hint-line">
            Matches can each be correct for one choice, several choices, or none at all.
          </p>
          <div className="mat-matches">
            <span className="mat-col-label">Matches</span>
            {q.matches.map((m, i) => (
              <div key={m.id} className="answer-row">
                <span className="ord-num">{i + 1}.</span>
                <RichText
                  compact
                  value={m.html}
                  onChange={(html) =>
                    set({ matches: q.matches.map((x, j) => (j === i ? { ...x, html } : x)) })
                  }
                />
                <button type="button" className="danger" disabled={q.matches.length <= 1}
                  onClick={() => removeMatch(m.id)}>✕</button>
              </div>
            ))}
            <button type="button" onClick={() =>
              set({ matches: [...q.matches, { id: newId("mm"), html: "" }] })
            }>+ Add Match</button>
          </div>
          <div className="mat-choices">
            <span className="mat-col-label">Choices</span>
            {q.choices.map((c, i) => (
              <div key={c.id} className="mat-choice">
                <div className="answer-row">
                  <RichText
                    compact
                    value={c.html}
                    onChange={(html) =>
                      set({ choices: q.choices.map((x, j) => (j === i ? { ...x, html } : x)) })
                    }
                  />
                  <button type="button" className="danger" disabled={q.choices.length <= 1}
                    onClick={() => set({ choices: q.choices.filter((_, j) => j !== i) })}>✕</button>
                </div>
                <div className="mat-correct-row">
                  <span className="mat-correct-label">Correct:</span>
                  {q.matches.map((m, mi) => {
                    const active = c.correctMatchIds.includes(m.id);
                    return (
                      <button
                        key={m.id}
                        type="button"
                        className={`mat-toggle${active ? " active" : ""}`}
                        aria-pressed={active}
                        title={`Match ${mi + 1}`}
                        onClick={() => toggleCorrect(c.id, m.id)}
                      >
                        {mi + 1}
                      </button>
                    );
                  })}
                  {c.correctMatchIds.length === 0 && (
                    <span className="mat-none">no correct match</span>
                  )}
                </div>
              </div>
            ))}
            <button type="button" onClick={() =>
              set({ choices: [...q.choices, { id: newId("mc"), html: "", correctMatchIds: [] }] })
            }>+ Add Choice</button>
          </div>
        </div>
      );
    }

    case "ORD": {
      const moveItem = (from: number, delta: number) => {
        const to = from + delta;
        if (to < 0 || to >= q.items.length) return;
        const items = [...q.items];
        const [item] = items.splice(from, 1);
        if (!item) return;
        items.splice(to, 0, item);
        set({ items });
      };
      return (
        <div className="answers">
          <div className="row option-row">
            <GradingSelect
              kind="ORD"
              value={q.gradingType ?? 0}
              onChange={(gradingType) => set({ gradingType: gradingType as 0 | 1 | 2 })}
            />
          </div>
          <p className="hint-line">Items are in correct order. The displayed order is shuffled during export.</p>
          {q.items.map((item, i) => (
            <div key={item.id}>
              <div className="answer-row">
                <span className="ord-num">{i + 1}.</span>
                <button type="button" disabled={i === 0} title="Move up" onClick={() => moveItem(i, -1)}>↑</button>
                <button type="button" disabled={i === q.items.length - 1} title="Move down" onClick={() => moveItem(i, 1)}>↓</button>
                <RichText compact value={item.html} onChange={(html) =>
                  set({ items: q.items.map((x, j) => (j === i ? { ...x, html } : x)) })
                } />
                <button type="button" className="danger" disabled={q.items.length <= 1}
                  onClick={() => set({ items: q.items.filter((_, j) => j !== i) })}>✕</button>
              </div>
              <FeedbackField
                value={item.feedback}
                onChange={(feedback) =>
                  set({
                    items: q.items.map((x, j) =>
                      j === i ? { ...x, feedback } : x,
                    ),
                  })
                }
              />
            </div>
          ))}
          <button type="button" onClick={() =>
            set({ items: [...q.items, { id: newId("o"), html: "" }] })
          }>+ Add item</button>
        </div>
      );
    }

    case "WR":
      return (
        <div className="answers">
          <label className="block">
            Answer Key (optional)
            <RichText
              compact
              value={q.answerKey ?? ""}
              onChange={(html) => set({ answerKey: html || undefined })}
            />
          </label>
          <label className="block">
            Initial Text (optional, exported as plain text)
            <RichText
              compact
              value={q.initialText ?? ""}
              onChange={(html) => set({ initialText: html || undefined })}
            />
          </label>
          <div className="row option-row">
            <label>
              Custom Response Box Size{" "}
              <select
                value={q.responseRows === undefined || q.responseRows === 15 ? "" : String(q.responseRows)}
                onChange={(e) =>
                  set({
                    responseRows:
                      e.target.value === "" ? undefined :
                      e.target.value === "5" ? 5 :
                      e.target.value === "30" ? 30 :
                      q.responseRows,
                  })
                }
              >
                <option value="">Default size, about a paragraph</option>
                <option value="5">A bit shorter, just a sentence</option>
                <option value="30">Much longer, expecting an essay</option>
                {q.responseRows !== undefined && q.responseRows !== 15 &&
                  q.responseRows !== 5 && q.responseRows !== 30 && (
                  <option value={String(q.responseRows)}>Legacy custom size ({q.responseRows} rows)</option>
                )}
              </select>
            </label>
          </div>
          <div className="row option-row">
            <label>
              <input
                type="checkbox"
                checked={q.hasHtmlEditor === true}
                onChange={(e) => set({ hasHtmlEditor: e.target.checked ? true : undefined })}
              />{" "}
              Enable HTML editor for learner responses
            </label>
            <label>
              <input
                type="checkbox"
                checked={q.hasFileUpload === true}
                onChange={(e) => set({ hasFileUpload: e.target.checked ? true : undefined })}
              />{" "}
              Enable inserted images and attachments
            </label>
            {(q.hasSignedComments === true || q.responseColumns !== undefined) && (
              <span
                className="hint-line"
                title="Legacy Brightspace response settings that are no longer exposed in the Brightspace editor. Imported values are preserved on QTI export."
              >
                Legacy response settings preserved
              </span>
            )}
          </div>
        </div>
      );
  }
}
