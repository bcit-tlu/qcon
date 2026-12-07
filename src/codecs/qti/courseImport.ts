// SPDX-License-Identifier: MPL-2.0
// Extraction of selected course-package resources into the canonical library model.

import type { Library, Question } from "../../model/types.js";
import { rewriteQuestionHtmlAsync } from "../htmlRewrite.js";
import type {
  BrightspaceCoursePackage,
  CoursePackageResource,
} from "./coursePackage.js";
import {
  createHtmlMediaInliner,
  mediaImportWarnings,
  type MediaImportOptions,
} from "./mediaInline.js";
import { resolveQuizItemReferences } from "./itemRefs.js";
import { readQuestionDb, readQuiz } from "./reader.js";

/** Import tuning options, currently just the media size guards. */
export type CourseResourceImportOptions = MediaImportOptions;

/**
 * Read a selected question-library resource, inlining only referenced image files.
 *
 * Quizzes are reference-resolved first so the reader sees a self-contained document. Media inlining then runs per question rather than per resource, because a question resolved out of a different resource (the copy-forward pattern) must have its media looked up relative to the resource it actually came from, not the quiz being imported. The question source keys recorded during parsing are matched against the resolution results to recover that per-question origin.
 */
export async function readCourseResource(
  pkg: BrightspaceCoursePackage,
  resource: CoursePackageResource,
  options: CourseResourceImportOptions = {},
): Promise<Library> {
  const xml = await pkg.readResourceXml(resource.id);
  let resolutionWarnings: string[] = [];
  let resolvedReferences: { reference: string; sourceResourceId: string }[] = [];
  let parsed: Library;
  if (resource.kind === "quiz") {
    const resolved = await resolveQuizItemReferences(pkg, resource, xml);
    resolutionWarnings = resolved.scanWarnings;
    resolvedReferences = resolved.resolved;
    parsed = readQuiz(resolved.xml);
  } else {
    parsed = readQuestionDb(xml);
  }
  const media = createHtmlMediaInliner(pkg, resource, options);
  const packageResources = new Map(pkg.listResources().map((r) => [r.id, r]));
  const questionResource = (question: Question): CoursePackageResource => {
    const sourceKeys = [
      question.source?.label,
      question.source?.ident,
      question.source?.d2lId,
    ].filter((key): key is string => Boolean(key));
    const reference = resolvedReferences.find((r) => sourceKeys.includes(r.reference));
    return (reference && packageResources.get(reference.sourceResourceId)) || resource;
  };

  const sections = [];
  for (const section of parsed.sections) {
    sections.push({
      ...section,
      text: section.text ? await media.rewrite(section.text) : undefined,
      questions: await Promise.all(
        section.questions.map((q) => {
          const baseResource = questionResource(q);
          return rewriteQuestionHtmlAsync(q, (html) => media.rewrite(html, baseResource));
        }),
      ),
    });
  }

  return {
    ...parsed,
    title: parsed.title.trim() || resource.title,
    sections,
    importWarnings: [
      // Package-level warnings (missing resources, manifest/ZIP issues) belong to the imported library too; showing them only in the picker loses them.
      ...(pkg.warnings.length
        ? [{ html: "Some course-package entries could not be imported completely.", details: [...pkg.warnings] }]
        : []),
      ...(parsed.importWarnings ?? []),
      ...(resolutionWarnings.length
        ? [{ html: "Some package resources could not be inspected while resolving exact quiz question references.", details: resolutionWarnings }]
        : []),
      ...mediaImportWarnings(media.getReport()),
    ],
  };
}
