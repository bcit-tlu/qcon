// SPDX-License-Identifier: MPL-2.0
// Shared traversal for HTML-bearing question fields. Cloning and field coverage stay identical between synchronous exporters and asynchronous package-media importers.

import type { Library, Question, Section } from "../model/types.js";

/** Synchronous HTML transformation applied across every HTML-bearing field of the model. */
export type HtmlRewriter = (html: string) => string;
/** Async variant of HtmlRewriter, needed when rewriting requires reading package files. */
export type AsyncHtmlRewriter = (html: string) => Promise<string>;

interface HtmlField {
  get: () => string;
  set: (html: string) => void;
}

// Owners are model sub-objects (question, answer, item, pair, part); key is always one of their string-valued HTML fields. The record cast localizes the dynamic access.
function requiredField<T extends object>(owner: T, key: keyof T & string): HtmlField {
  const record = owner as Record<string, unknown>;
  return {
    get: () => String(record[key] ?? ""),
    set: (html) => { record[key] = html; },
  };
}

function addOptionalField<T extends object>(fields: HtmlField[], owner: T, key: keyof T & string): void {
  if ((owner as Record<string, unknown>)[key]) fields.push(requiredField(owner, key));
}

/** Clone every object whose HTML can change, leaving all other fields shared. */
function cloneWithHtmlFields(question: Question): { question: Question; fields: HtmlField[] } {
  const out = { ...question } as Question;
  const fields = [requiredField(out, "text")];
  addOptionalField(fields, out, "hint");
  addOptionalField(fields, out, "feedback");

  switch (out.kind) {
    case "MC":
      out.answers = out.answers.map((answer) => ({ ...answer }));
      for (const answer of out.answers) {
        fields.push(requiredField(answer, "html"));
        addOptionalField(fields, answer, "feedback");
      }
      break;
    case "MS":
      out.answers = out.answers.map((answer) => ({ ...answer }));
      for (const answer of out.answers) {
        fields.push(requiredField(answer, "html"));
        addOptionalField(fields, answer, "feedback");
      }
      break;
    case "TF":
      addOptionalField(fields, out, "trueFeedback");
      addOptionalField(fields, out, "falseFeedback");
      break;
    case "ORD":
      out.items = out.items.map((item) => ({ ...item }));
      for (const item of out.items) {
        fields.push(requiredField(item, "html"));
        addOptionalField(fields, item, "feedback");
      }
      break;
    case "MAT":
      out.choices = out.choices.map((choice) => ({ ...choice }));
      out.matches = out.matches.map((match) => ({ ...match }));
      for (const choice of out.choices) {
        fields.push(requiredField(choice, "html"));
      }
      for (const match of out.matches) {
        fields.push(requiredField(match, "html"));
      }
      break;
    case "FIB":
      out.parts = out.parts.map((part) => ({ ...part }));
      for (const part of out.parts) {
        if (part.part === "text") fields.push(requiredField(part, "html"));
      }
      break;
    case "WR":
      addOptionalField(fields, out, "answerKey");
      addOptionalField(fields, out, "initialText");
      break;
  }
  return { question: out, fields };
}

/** Apply a rewriter to every HTML-bearing field of a question, whatever its kind. */
export function rewriteQuestionHtml(question: Question, rewrite: HtmlRewriter): Question {
  const { question: out, fields } = cloneWithHtmlFields(question);
  for (const field of fields) field.set(rewrite(field.get()));
  return out;
}

/** Async variant of rewriteQuestionHtml. */
export async function rewriteQuestionHtmlAsync(
  question: Question,
  rewrite: AsyncHtmlRewriter,
): Promise<Question> {
  const { question: out, fields } = cloneWithHtmlFields(question);
  for (const field of fields) field.set(await rewrite(field.get()));
  return out;
}

/** Apply a rewriter to every question and section text in the library, returning updated sections. */
export function rewriteSectionsHtml(library: Library, rewrite: HtmlRewriter): Section[] {
  return library.sections.map((section) => ({
    ...section,
    text: section.text ? rewrite(section.text) : undefined,
    questions: section.questions.map((question) => rewriteQuestionHtml(question, rewrite)),
  }));
}
