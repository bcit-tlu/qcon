// SPDX-License-Identifier: MPL-2.0
// Canonical question-library model - the pivot between all codecs (docx, QTI) and the editor.
// Every entity carries a stable `id` for selection, undo/redo, and React keys.
// Validation issues are computed by src/model/validate.ts, never stored here.

/** The seven question types qcon models, keyed by their DOCX authoring codes. */
export type QuestionKind = "MC" | "MS" | "TF" | "FIB" | "MAT" | "ORD" | "WR";

/** A question library: the document qcon imports, edits, and exports. */
export interface Library {
  id: string;
  title: string;
  /** library-wide "randomize answers" default (Randomize: yes/no on import) */
  randomizeAnswers: boolean;
  sections: Section[];
  /** import-time notices produced by the codecs, e.g. unresolved tracked changes */
  importWarnings?: ImportWarning[];
}

/** A non-fatal notice produced during import, surfaced on the warnings panel. */
export interface ImportWarning {
  /** message text (html, codec-authored) */
  html: string;
  /** plain-text list of each detected change/comment shown under the message */
  details?: string[];
  /** whether the warning represents source content that cannot be written back to .docx */
  affectsDocxExport?: boolean;
}

/** A titled group of questions, mapping to sections in both QTI packages and the DOCX authoring format. */
export interface Section {
  id: string;
  title: string;
  /** optional intro text (html) shown before the questions */
  text?: string;
  shuffle: boolean;
  /** Brightspace section display settings, preserved when importing/exporting QTI */
  displaySectionName?: boolean;
  /** true when the section text is hidden from learners (type_display_section=0) */
  hideSectionText?: boolean;
  /** legacy display_section_line value; no modern Brightspace equivalent, round-trip only */
  displaySectionLine?: boolean;
  questions: Question[];
}

/** Provenance identifiers from the original QTI package, used to resolve question references back to their source resource. */
export interface QuestionSourceRef {
  /** original QTI item ident, when present */
  ident?: string;
  /** original QTI item label, often Brightspace's QUES identifier */
  label?: string;
  /** Brightspace d2l_2p0:id value, when present */
  d2lId?: string;
}

interface QuestionBase {
  id: string;
  title?: string;
  /** import provenance; not used as the editor's internal identity */
  source?: QuestionSourceRef;
  /** question body, html */
  text: string;
  points?: number;
  hint?: string; // html
  feedback?: string; // html
  /** Brightspace difficulty level, preserved when importing/exporting QTI */
  difficulty?: number;
  isBonus?: boolean;
  isMandatory?: boolean;
}

/** One answer option of a Multiple Choice question. */
export interface McAnswer {
  id: string;
  html: string;
  feedback?: string;
  /** 100 for the correct answer, 0 otherwise */
  weight: number;
}

/** Multiple Choice: the learner picks exactly one option. */
export interface McQuestion extends QuestionBase {
  kind: "MC";
  /** explicit per-question setting wins; undefined = use the library-level default */
  randomize?: boolean;
  enumeration?: string;
  displayStyle?: string;
  answers: McAnswer[];
}

/** One answer option of a Multi-Select question. */
export interface MsAnswer {
  id: string;
  html: string;
  feedback?: string;
  isCorrect: boolean;
}

/** Multi-Select: the learner picks any number of options, scored by the grading rule. */
export interface MsQuestion extends QuestionBase {
  kind: "MS";
  /** explicit per-question setting wins; undefined = use the library-level default */
  randomize?: boolean;
  enumeration?: string;
  displayStyle?: string;
  /** Brightspace rule: 0 all-or-nothing, 1 right-minus-wrong, 2 correct answers, 3 correct answers limited selections */
  gradingType?: 0 | 1 | 2 | 3;
  answers: MsAnswer[];
}

/** True/False: weights are normally 100/0 but any split is preserved. */
export interface TfQuestion extends QuestionBase {
  kind: "TF";
  enumeration?: string;
  displayStyle?: string;
  trueWeight: number;
  trueFeedback?: string;
  falseWeight: number;
  falseFeedback?: string;
}

/** One segment of a Fill in the Blanks question: either a text run or a blank with its accepted answers. */
export type FibPart =
  | { id: string; part: "text"; html: string }
  | {
      id: string;
      part: "blank";
      answers: string[];
      /** blank's percentage weight within the question; undefined = equally distributed */
      weight?: number;
      caseSensitive?: boolean;
      columns?: number;
      rows?: number;
    };

/** Fill in the Blanks: free-text blanks embedded in the question text. */
export interface FibQuestion extends QuestionBase {
  kind: "FIB";
  /** interleaved text segments and blanks, in display order */
  parts: FibPart[];
}

/** One choice (left side) of a Matching question, with the ids of its correct matches. */
export interface MatChoice {
  id: string;
  html: string;
  /** ids of correct matches. Empty is valid: the LMS permits choices without a correct
   *  match, and a match may be correct for several choices or none at all. */
  correctMatchIds: string[];
}

/** One match option (right side) of a Matching question. May be correct for several choices, one, or none (a distractor). */
export interface MatMatch {
  id: string;
  html: string;
}

/** Matching: choices on the left matched against a shared pool of match options. */
export interface MatQuestion extends QuestionBase {
  kind: "MAT";
  /** 0 = equally weighted, 1 = all or nothing, 2 = right minus wrong */
  gradingType: 0 | 1 | 2;
  choices: MatChoice[];
  matches: MatMatch[];
}

/** One item of an Ordering question. */
export interface OrdItem {
  id: string;
  html: string;
  feedback?: string;
}

/** Ordering: items the learner must arrange into the correct sequence. */
export interface OrdQuestion extends QuestionBase {
  kind: "ORD";
  /** 0 = equally weighted, 1 = all or nothing, 2 = right minus wrong */
  gradingType?: 0 | 1 | 2;
  /** items in correct order */
  items: OrdItem[];
}

/** Written Response (Long Answer): free-form text answer, manually graded. */
export interface WrQuestion extends QuestionBase {
  kind: "WR";
  /** answer key (html), shown to graders */
  answerKey?: string;
  /** initial response text (html or plain text preserved as html) */
  initialText?: string;
  responseRows?: number;
  responseColumns?: number;
  hasHtmlEditor?: boolean;
  hasFileUpload?: boolean;
  hasSignedComments?: boolean;
}

/** Discriminated union over all question types; use `kind` to narrow. */
export type Question =
  | McQuestion
  | MsQuestion
  | TfQuestion
  | FibQuestion
  | MatQuestion
  | OrdQuestion
  | WrQuestion;

/** Human-readable names for each question type, shown in the editor and preview. */
export const QUESTION_KIND_LABELS: Record<QuestionKind, string> = {
  MC: "Multiple Choice",
  MS: "Multi-Select",
  TF: "True/False",
  FIB: "Fill in the Blanks",
  MAT: "Matching",
  ORD: "Ordering",
  WR: "Long Answer",
};
