// SPDX-License-Identifier: MPL-2.0
// Detect Brightspace settings and visual styling that the DOCX authoring format cannot represent.
// Export uses this to ask for confirmation instead of silently changing behavior.

import type { Library } from "../../model/types.js";

export interface DocxExportLosses {
  settings: string[];
  styling: string[];
}

class LossAccumulator {
  private readonly questionsByMessage = new Map<string, number[]>();

  add(message: string, questionNumber?: number): void {
    const questions = this.questionsByMessage.get(message) ?? [];
    if (questionNumber !== undefined) questions.push(questionNumber);
    this.questionsByMessage.set(message, questions);
  }

  list(): string[] {
    return [...this.questionsByMessage].map(([message, questions]) => {
      if (questions.length === 0) return message;
      const suffix = questions.length === 1
        ? `Question #${questions[0]}`
        : `Questions ${questions.map((n) => `#${n}`).join(", ")}`;
      return `${message}:\n   ${suffix}`;
    });
  }
}

const nonBinary = (weights: number[]): boolean =>
  weights.some((weight) => weight !== 0 && weight !== 100) ||
  weights.filter((weight) => weight === 100).length > 1;

/** List non-representable settings and styling, with continuous preview question numbers where applicable. */
export function docxExportLosses(library: Library): DocxExportLosses {
  const settings = new LossAccumulator();
  const styling = new LossAccumulator();
  if (library.randomizeAnswers) settings.add("library-wide answer randomization");

  let questionNumber = 0;
  for (const section of library.sections) {
    if (section.shuffle || section.displaySectionName !== undefined ||
        section.displaySectionLine !== undefined || section.hideSectionText) {
      settings.add("section shuffle/display settings");
    }
    for (const message of inlineStylingLosses(section.text)) styling.add(message);
    for (const q of section.questions) {
      questionNumber += 1;
      if (q.difficulty !== undefined || q.isBonus || q.isMandatory) {
        settings.add("question difficulty/bonus/mandatory settings", questionNumber);
      }
      if (("enumeration" in q && q.enumeration) || ("displayStyle" in q && q.displayStyle)) {
        settings.add("question enumeration/display settings", questionNumber);
      }
      switch (q.kind) {
        case "MC":
          if (nonBinary(q.answers.map((a) => a.weight))) settings.add("custom Multiple Choice answer weights", questionNumber);
          break;
        case "MS":
          if (q.gradingType !== undefined && q.gradingType !== 2) settings.add("Multi-Select grading type", questionNumber);
          break;
        case "TF":
          if (nonBinary([q.trueWeight, q.falseWeight])) settings.add("custom True/False answer weights", questionNumber);
          break;
        case "FIB":
          if (q.parts.some((part) => part.part === "blank" &&
              (part.weight !== undefined || part.caseSensitive !== undefined ||
               part.columns !== undefined || part.rows !== undefined))) {
            settings.add("Fill in the Blanks weight/case/input settings", questionNumber);
          }
          if (q.parts.some((part) => part.part === "blank" && part.answers.some((answer) => answer.includes(",")))) {
            settings.add("Fill in the Blanks accepted answers containing commas", questionNumber);
          }
          break;
        case "MAT":
          if (q.gradingType !== 0) settings.add("Matching grading type", questionNumber);
          break;
        case "ORD":
          if (q.gradingType !== undefined && q.gradingType !== 0) settings.add("Ordering grading type", questionNumber);
          break;
        case "WR":
          if (q.responseRows !== undefined || q.responseColumns !== undefined ||
              q.hasHtmlEditor || q.hasFileUpload || q.hasSignedComments) {
            settings.add("Written Response input/editor settings", questionNumber);
          }
          break;
      }
      for (const message of inlineStylingLosses(q)) styling.add(message, questionNumber);
    }
  }

  return { settings: settings.list(), styling: styling.list() };
}

/**
 * Find visual styling the DOCX export flattens.
 *
 * Every string in a question is scanned, covering all html fields without depending on the question type layout.
 * The patterns are html-specific so plain strings like titles never match.
 */
function inlineStylingLosses(value: unknown, losses = new Set<string>()): Set<string> {
  if (typeof value === "string") {
    if (/<h[1-6][\s>]/i.test(value)) losses.add("heading sizes (headings export as bold text)");
    if (/font-size\s*:/i.test(value)) losses.add("custom font sizes");
    if (/text-align\s*:/i.test(value)) losses.add("text alignment");
    if (/vertical-align\s*:/i.test(value)) losses.add("cell vertical alignment");
    if (/font-family\s*:/i.test(value)) losses.add("custom font families");
    if (/(?:^|[;"'])\s*background(?:-color)?\s*:\s*(?!transparent|none)/i.test(value)) {
      losses.add("background colors/shading");
    }
    return losses;
  }
  if (Array.isArray(value)) {
    for (const item of value) inlineStylingLosses(item, losses);
    return losses;
  }
  if (value && typeof value === "object") {
    for (const item of Object.values(value)) inlineStylingLosses(item, losses);
  }
  return losses;
}
