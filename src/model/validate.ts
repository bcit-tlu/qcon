// SPDX-License-Identifier: MPL-2.0
// Pure validation over the model.
// Error/warning messages reproduce the legacy qcon-api catalog (api/logging/ErrorTypes.py, WarningTypes.py) so users see identical feedback during import and while editing.

import type { Library, Question } from "./types.js";
import { hasHtmlContent } from "./html.js";

/** One validation finding tied to a question; errors block nothing but are highlighted in the UI. */
export interface QuestionIssue {
  questionId: string;
  severity: "error" | "warning";
  message: string;
}

/** Aggregated validation outcome for a library, with counts for the summary header. */
export interface ValidationResult {
  issues: QuestionIssue[];
  errorCount: number;
  warningCount: number;
}

/** Validate a single question, returning every issue found rather than stopping at the first. */
export function validateQuestion(q: Question): QuestionIssue[] {
  const issues: QuestionIssue[] = [];
  const error = (message: string) =>
    issues.push({ questionId: q.id, severity: "error", message });
  const warn = (message: string) =>
    issues.push({ questionId: q.id, severity: "warning", message });

  if (q.kind !== "FIB" && !hasHtmlContent(q.text)) {
    error("Question text is missing.");
  }

  switch (q.kind) {
    case "MC": {
      const weights = q.answers.map((a) => a.weight);
      if (q.answers.length < 2) error("Multiple Choice question needs at least two answers.");
      // Brightspace permits custom percentage weights. Those are valid QTI even when no answer is exactly 100%; the editor only resets them when the user chooses one.
      if (!weights.some((weight) => weight > 0))
        error("No correct answer selected in Multiple Choice question.");
      if (weights.filter((weight) => weight === 100).length > 1)
        warn("More than one correct answer selected in Multiple Choice question.");
      if (q.answers.some((a) => !hasHtmlContent(a.html)))
        warn("One or more answer choices are empty.");
      break;
    }
    case "MS": {
      if (q.answers.length < 2) error("Multi-Select question needs at least two answers.");
      if (!q.answers.some((a) => a.isCorrect))
        error("No correct answer selected in Multi-Select question.");
      if (q.answers.some((a) => !hasHtmlContent(a.html)))
        warn("One or more answer choices are empty.");
      break;
    }
    case "TF": {
      const weights = [q.trueWeight, q.falseWeight];
      if (!weights.some((weight) => weight > 0)) error("No answer selected in True/False question.");
      if (weights.filter((weight) => weight === 100).length > 1)
        warn("More than one answer selected in True/False question.");
      break;
    }
    case "FIB": {
      const blanks = q.parts.filter((p) => p.part === "blank");
      if (blanks.length === 0) error("Fill in the Blanks question has no blanks.");
      for (const b of blanks) {
        if (b.part === "blank" && b.answers.every((a) => a.trim() === ""))
          error("One or more blanks have no acceptable answers.");
      }
      break;
    }
    case "MAT": {
      if (q.choices.length < 2) error("Matching question needs at least two choices.");
      if (q.matches.length < 2) error("Matching question needs at least two matches.");
      if (q.choices.some((c) => !hasHtmlContent(c.html)))
        error("One or more matching choice is missing.");
      if (q.matches.some((m) => !hasHtmlContent(m.html)))
        error("One or more matches are empty.");
      const matchIds = new Set(q.matches.map((m) => m.id));
      if (q.choices.some((c) => c.correctMatchIds.some((id) => !matchIds.has(id))))
        error("One or more correct match assignments point at a removed match.");
      break;
    }
    case "ORD": {
      if (q.items.length < 2) error("Ordering question needs at least two items.");
      if (q.items.some((i) => !hasHtmlContent(i.html)))
        warn("One or more ordering items are empty.");
      break;
    }
    case "WR":
      break;
  }

  return issues;
}

/** Validate every question in the library and tally errors and warnings. */
export function validateLibrary(library: Library): ValidationResult {
  const issues = library.sections.flatMap((s) =>
    s.questions.flatMap(validateQuestion),
  );
  return {
    issues,
    errorCount: issues.filter((i) => i.severity === "error").length,
    warningCount: issues.filter((i) => i.severity === "warning").length,
  };
}
