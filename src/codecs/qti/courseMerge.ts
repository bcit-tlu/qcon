// SPDX-License-Identifier: MPL-2.0
// Merging several imported course resources into one library.
//
// Split from courseImport.ts on purpose: that module reads and media-inlines ONE package resource; this module combines MANY already-imported libraries.
// They evolve independently - e.g. Valence imports will reuse the merge and duplicate-warning logic without touching the per-resource reader.

import type { Library, Question } from "../../model/types.js";
import { htmlToPlainText } from "../htmlEntities.js";
import type { CoursePackageResource } from "./coursePackage.js";

function mergeImportWarnings(warnings: NonNullable<Library["importWarnings"]>): NonNullable<Library["importWarnings"]> {
  const merged = new Map<string, NonNullable<Library["importWarnings"]>[number]>();
  for (const warning of warnings) {
    const existing = merged.get(warning.html);
    if (!existing) {
      merged.set(warning.html, { ...warning, details: warning.details ? [...warning.details] : undefined });
      continue;
    }
    if (warning.details) {
      const details = existing.details ?? [];
      for (const detail of warning.details) {
        if (!details.includes(detail)) details.push(detail);
      }
      existing.details = details;
    }
    existing.affectsDocxExport = existing.affectsDocxExport || warning.affectsDocxExport;
  }
  return [...merged.values()];
}

/**
 * Combine multiple imported resources into one flat library, qualifying section names.
 *
 * Duplicates are only REPORTED, never removed: overlapping course resources are common (e.g. a quiz and a question library covering the same items), and silently dropping questions would lose content the user selected.
 */
/**
 * Merge several imported resources into one library.
 *
 * When more than one resource is imported, each section is prefixed with its resource title so sections that share a name in different resources stay distinguishable. Duplicate detection then runs over the merged questions in two tiers: a cheap length-based bucket signature avoids fully serializing every image-heavy question, and exact serialization within a bucket decides equality, because a hash alone could produce false duplicate warnings. Duplicates surface as import warnings rather than being removed, since the same question legitimately appears in several resources of copy-forward course packages.
 * A single-resource import returns the library untouched.
 */
export function combineImportedLibraries(
  title: string,
  imports: { resource: CoursePackageResource; library: Library }[],
): Library {
  if (imports.length === 1) return imports[0]!.library;

  // Prefix each section with its resource title so sections from different resources stay distinguishable when they share a name.
  const sections = imports.flatMap(({ resource, library }) =>
    library.sections.map((section) => ({
      ...section,
      title: section.title
        ? `${resource.title} / ${section.title}`
        : resource.title,
    })),
  );

  // Duplicate detection runs in two tiers so image-heavy questions stay cheap:
  //  1. A bucket signature replaces long strings (HTML, base64) with their length, so unrelated questions never collide into the same bucket and we avoid serializing every question in full up front.
  //  2. Within a bucket, the ORIGINAL full serialization decides equality.
  //     Length-only signatures can collide (same-length different images), so equality must stay exact - a hash or fingerprint alone could produce false duplicate warnings.
  const seenSources = new Set<string>();
  const contentBuckets = new Map<string, Question[]>();
  const exactKeys = new WeakMap<Question, string>();
  const exactContentKey = (question: Question): string => {
    let key = exactKeys.get(question);
    if (key === undefined) {
      key = JSON.stringify(question, (key, value) =>
        key === "id" || key === "source" ? undefined : value,
      );
      exactKeys.set(question, key);
    }
    return key;
  };
  const duplicateDetails: string[] = [];
  let duplicateCount = 0;
  for (const section of sections) {
    for (const question of section.questions) {
      const sourceKeys = question.source
        ? [
            question.source.d2lId ? `d2l:${question.source.d2lId}` : "",
            question.source.label ? `label:${question.source.label}` : "",
            question.source.ident ? `ident:${question.source.ident}` : "",
          ].filter(Boolean)
        : [];
      const signature = JSON.stringify(question, (key, value) => {
        if (key === "id" || key === "source") return undefined;
        if (typeof value === "string" && value.length > 128) return `length:${value.length}`;
        return value;
      });
      const candidates = contentBuckets.get(signature);
      let sameContent = false;
      if (candidates) {
        const exactKey = exactContentKey(question);
        sameContent = candidates.some((candidate) => exactContentKey(candidate) === exactKey);
        if (!sameContent) candidates.push(question);
      } else {
        contentBuckets.set(signature, [question]);
      }
      const duplicate =
        sourceKeys.some((key) => seenSources.has(key)) || sameContent;
      for (const key of sourceKeys) seenSources.add(key);
      if (duplicate) {
        duplicateCount++;
        if (duplicateDetails.length < 10) {
          const label = question.title || htmlToPlainText(question.text).trim() || question.kind;
          duplicateDetails.push(label.slice(0, 100));
        }
      }
    }
  }
  const importWarnings = mergeImportWarnings(imports.flatMap(({ library }) => library.importWarnings ?? []));
  if (duplicateCount > 0) {
    importWarnings.push({
      html: "Possible duplicate questions were imported because the selected resources overlap. They were not removed automatically.",
      details: duplicateDetails,
    });
  }

  return {
    id: imports[0]!.library.id,
    title,
    randomizeAnswers: false,
    sections,
    importWarnings,
  };
}
