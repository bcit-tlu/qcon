// SPDX-License-Identifier: MPL-2.0
// Read-only preview of a library, rendered roughly as it would appear in the LMS.
// Correct answers are highlighted (instructor view).
// Each question has an Edit button for single-question editing.

import { memo, useMemo } from "react";
import DOMPurify from "dompurify";
import type { Library, Question, Section } from "../model/types.js";
import { QUESTION_KIND_LABELS } from "../model/types.js";
import { validateLibrary, type QuestionIssue, type ValidationResult } from "../model/validate.js";

interface PreviewProps {
  library: Library;
  /** D2L enumeration code ("1"-"6"); default "4" = lower-alpha */
  enumeration: string;
  onEditQuestion: (questionId: string) => void;
  onEditSection: (sectionId: string) => void;
  /** supplied by App so Summary and Preview share one validation pass */
  validation?: ValidationResult;
}

// legacy qcon enumeration codes -> CSS list-style-type
const ENUM_STYLES: Record<string, string> = {
  "1": "decimal",
  "2": "lower-roman",
  "3": "upper-roman",
  "4": "lower-alpha",
  "5": "upper-alpha",
  "6": "none",
};

/** strip one wrapping <p>…</p> so the html can sit inline without a block break */
const unwrapP = (html: string) => {
  const m = html.match(/^\s*<p[^>]*>([\s\S]*)<\/p>\s*$/i);
  return m ? m[1]! : html;
};

/** strip ALL <p>/<\p> tags - for inline fragments like FIB text parts */
const stripP = (html: string) => html.replace(/<\/?p[^>]*>/gi, "");

// Block rendering by default: a <span> around <p> content gets torn apart by the browser's parser, producing phantom gaps.
// Use inline only where the caller unwraps the paragraph first.
const sanitize = (html: string) => DOMPurify.sanitize(html);

const Html = memo(function Html({ html, inline }: { html: string; inline?: boolean }) {
  const sanitized = useMemo(
    () => sanitize(inline ? unwrapP(html) : html),
    [html, inline],
  );
  return inline ? (
    <span className="html" dangerouslySetInnerHTML={{ __html: sanitized }} />
  ) : (
    <div className="html" dangerouslySetInnerHTML={{ __html: sanitized }} />
  );
});

const FibText = memo(function FibText({ html }: { html: string }) {
  const sanitized = useMemo(() => sanitize(stripP(html)), [html]);
  return <span className="html" dangerouslySetInnerHTML={{ __html: sanitized }} />;
});

/** Read-only preview of the whole library, rendered roughly as it would appear in the LMS. */
export function LibraryPreview({ library, enumeration, onEditQuestion, onEditSection, validation: providedValidation }: PreviewProps) {
  const validation = useMemo(
    () => providedValidation ?? validateLibrary(library),
    [library, providedValidation],
  );
  const issueMap = useMemo(() => {
    const map = new Map<string, QuestionIssue[]>();
    for (const issue of validation.issues) {
      const list = map.get(issue.questionId) ?? [];
      list.push(issue);
      map.set(issue.questionId, list);
    }
    return map;
  }, [validation]);
  // Continuous numbering follows the flat model order; recursive rendering keeps that exact order.
  const starts = useMemo(() => {
    let n = 0;
    return library.sections.map((s) => {
      const start = n;
      n += s.questions.length;
      return start;
    });
  }, [library.sections]);
  const root = useMemo(() => {
    const root = newPreviewNode(library.title || "Untitled");
    library.sections.forEach((section, index) => {
      const path = section.title.split(" / ").map((part) => part.trim()).filter(Boolean);
      let parent = root;
      for (const title of path) {
        let child = parent.nested.get(title);
        if (!child) {
          child = newPreviewNode(title);
          parent.nested.set(title, child);
          parent.children.push({ type: "section", node: child });
        }
        parent = child;
      }
      if (path.length > 0 && !parent.section) parent.section = section;
      parent.children.push({ type: "questions", section, startIndex: starts[index] ?? 0 });
    });
    return root;
  }, [library.title, library.sections, starts]);
  const contentProps = {
    enumeration,
    onEditQuestion,
    onEditSection,
    issueMap,
    // Keep main-section editing available for a wholly unsectioned library only; mixed hierarchies render loose questions without section chrome.
    showUntitledEdit: library.sections.length === 1 && library.sections[0]?.title === "",
  };
  return (
    <div className="preview">
      {validation.errorCount + validation.warningCount > 0 && (
        <p className={validation.errorCount > 0 ? "val-error" : "val-warn"}>
          {validation.errorCount} error(s), {validation.warningCount} warning(s).
          Open edit mode to fix them.
        </p>
      )}
      <section className="preview-section grouped preview-root" data-section-title={root.title}>
        <header className="preview-section-head">
          <h2 className="preview-title">{root.title}</h2>
          <span className="section-count">
            {previewQuestionCount(root)} question{previewQuestionCount(root) === 1 ? "" : "s"}
          </span>
        </header>
        <SectionChildren node={root} {...contentProps} />
      </section>
    </div>
  );
}

type PreviewChild =
  | { type: "section"; node: PreviewSectionNode }
  | { type: "questions"; section: Section; startIndex: number };

interface PreviewSectionNode {
  title: string;
  section?: Section;
  children: PreviewChild[];
  nested: Map<string, PreviewSectionNode>;
}

function newPreviewNode(title: string): PreviewSectionNode {
  return { title, children: [], nested: new Map() };
}

function previewQuestionCount(node: PreviewSectionNode): number {
  return node.children.reduce((total, child) =>
    total + (child.type === "questions" ? child.section.questions.length : previewQuestionCount(child.node)), 0);
}

interface PreviewContentProps {
  enumeration: string;
  onEditQuestion: (id: string) => void;
  onEditSection: (id: string) => void;
  issueMap: Map<string, QuestionIssue[]>;
  showUntitledEdit: boolean;
}

function SectionChildren({ node, ...props }: PreviewContentProps & { node: PreviewSectionNode }) {
  return (
    <div className="preview-section-children">
      {node.children.map((child) => child.type === "section" ? (
        <SectionPreview key={`section-${child.node.title}`} node={child.node} {...props} />
      ) : (
        <QuestionRun key={`questions-${child.section.id}`} run={child} {...props} />
      ))}
    </div>
  );
}

function SectionPreview({ node, ...props }: PreviewContentProps & { node: PreviewSectionNode }) {
  const sanitizedText = useMemo(
    () => node.section?.text ? sanitize(node.section.text) : undefined,
    [node.section?.text],
  );
  const count = previewQuestionCount(node);
  return (
    <section className="preview-section grouped" data-section-title={node.title}>
      <header className="preview-section-head">
        <h3>{node.title}</h3>
        <span className="section-head-actions">
          <span className="section-count">{count} question{count === 1 ? "" : "s"}</span>
          {node.section && (
            <button type="button" className="edit-one" onClick={() => props.onEditSection(node.section!.id)}>
              Edit section
            </button>
          )}
        </span>
      </header>
      {sanitizedText && <div className="section-text" dangerouslySetInnerHTML={{ __html: sanitizedText }} />}
      <SectionChildren node={node} {...props} />
    </section>
  );
}

function QuestionRun({ run, ...props }: PreviewContentProps & { run: Extract<PreviewChild, { type: "questions" }> }) {
  const { section, startIndex } = run;
  return (
    <div className="preview-question-run">
      {!section.title && props.showUntitledEdit && (
        <div className="preview-section-edit">
          <button type="button" className="edit-one" onClick={() => props.onEditSection(section.id)}>
            Edit section
          </button>
        </div>
      )}
      {section.questions.map((q, i) => (
        <QuestionPreview
          key={q.id}
          question={q}
          number={startIndex + i + 1}
          enumeration={props.enumeration}
          onEdit={() => props.onEditQuestion(q.id)}
          issues={props.issueMap.get(q.id)}
        />
      ))}
    </div>
  );
}

function QuestionPreview({
  question,
  number,
  enumeration,
  onEdit,
  issues,
}: {
  question: Question;
  number: number;
  enumeration: string;
  onEdit: () => void;
  issues?: QuestionIssue[];
}) {
  const q = question;
  const hasError = issues?.some((i) => i.severity === "error");
  const hasWarning = !hasError && issues?.some((i) => i.severity === "warning");
  const issueClass = hasError ? "has-error" : hasWarning ? "has-warning" : "";
  return (
    <article className={`preview-question ${issueClass}`}>
      <header className="preview-q-head">
        <span className="q-number">{number}.</span>
        <span className="kind-badge">{QUESTION_KIND_LABELS[q.kind]}</span>
        <span className="q-points">{q.points ?? 1} pts</span>
        {q.title && <span className="q-title">{q.title}</span>}
        {issues && issues.length > 0 && (
          <span className={`issue-badge ${hasError ? "error" : "warning"}`} title={issues.map((i) => i.message).join("\n")}>
            {hasError ? "!" : "?"}
          </span>
        )}
        <button type="button" className="edit-one" onClick={onEdit}>
          Edit
        </button>
      </header>

      <div className="preview-q-body">
        {q.kind !== "FIB" && <div className="q-text"><Html html={q.text} /></div>}
        <KindPreview q={q} enumeration={enumeration} />
        {q.hint && <p className="meta-line">Hint: <Html inline html={q.hint} /></p>}
        {q.feedback && <p className="meta-line">Feedback: <Html inline html={q.feedback} /></p>}
      </div>
    </article>
  );
}

function KindPreview({ q, enumeration }: { q: Question; enumeration: string }) {
  // per-question override wins (set from docx Enumeration or QTI import); otherwise the user's global selection
  const perQuestion =
    (q.kind === "MC" || q.kind === "MS" || q.kind === "TF") && q.enumeration
      ? q.enumeration
      : enumeration;
  const listStyle = { listStyleType: ENUM_STYLES[perQuestion] ?? "lower-alpha" };

  switch (q.kind) {
    case "MC":
      return (
        <ul className="preview-answers" style={listStyle}>
          {q.answers.map((a) => (
            <li key={a.id} className={a.weight > 0 ? "correct" : ""}>
              <Html html={a.html} />
              {a.feedback && <div className="meta-line"><Html inline html={a.feedback} /></div>}
            </li>
          ))}
        </ul>
      );
    case "MS":
      return (
        <ul className="preview-answers" style={listStyle}>
          {q.answers.map((a) => (
            <li key={a.id} className={a.isCorrect ? "correct" : ""}>
              <Html html={a.html} />
              {a.feedback && <div className="meta-line"><Html inline html={a.feedback} /></div>}
            </li>
          ))}
        </ul>
      );
    case "TF":
      return (
        <ul className="preview-answers" style={listStyle}>
          <li className={q.trueWeight > 0 ? "correct" : ""}>True</li>
          <li className={q.falseWeight > 0 ? "correct" : ""}>False</li>
        </ul>
      );
    case "FIB":
      return (
        <p className="fib-text">
          {q.parts.map((p) =>
            p.part === "text" ? (
              <FibText key={p.id} html={p.html} />
            ) : (
              <span key={p.id} className="fib-blank correct" title={p.answers.join(", ")}>
                {p.answers[0] || "____"}
              </span>
            ),
          )}
        </p>
      );
    case "MAT": {
      const matchById = new Map(q.matches.map((m) => [m.id, m]));
      const usedIds = new Set(q.choices.flatMap((c) => c.correctMatchIds));
      const unused = q.matches.filter((m) => !usedIds.has(m.id));
      return (
        <>
          <table className="preview-mat">
            <tbody>
              {q.choices.map((c) => (
                <tr key={c.id}>
                  <td><Html html={c.html} /></td>
                  <td>
                    {c.correctMatchIds.length === 0
                      ? <span className="meta-line">—</span>
                      : c.correctMatchIds.map((id) => {
                          const match = matchById.get(id);
                          return match ? <Html key={id} html={match.html} /> : null;
                        })}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {unused.length > 0 && (
            <p className="meta-line">
              Unused matches:{" "}
              {unused.map((m, i) => (
                <span key={m.id}>{i > 0 && ", "}<Html inline html={m.html} /></span>
              ))}
            </p>
          )}
        </>
      );
    }
    case "ORD":
      return (
        <ol className="preview-answers">
          {q.items.map((item) => (
            <li key={item.id} className="correct"><Html html={item.html} /></li>
          ))}
        </ol>
      );
    case "WR":
      return q.answerKey ? (
        <div className="meta-line correct">
          Answer key:
          <Html html={q.answerKey} />
        </div>
      ) : null;
  }
}
