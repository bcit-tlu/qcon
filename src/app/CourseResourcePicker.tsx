// SPDX-License-Identifier: MPL-2.0
// Selection step shown after inspecting a Brightspace course package.

import { useState } from "react";
import type { CoursePackageResource } from "../codecs/qti/coursePackage.js";
import type { CourseResourceDiagnostics } from "../codecs/qti/courseDiagnostics.js";

interface Props {
  fileName: string;
  resources: readonly CoursePackageResource[];
  warnings: readonly string[];
  busy: boolean;
  onImport(selectedIds: string[]): void;
  onCancel(): void;
  diagnostics: CourseResourceDiagnostics[] | null;
}

const KIND_LABELS = {
  "question-library": "Question library",
  quiz: "Quiz",
} as const;

interface MediaIssueGroup {
  label: string;
  files: string[];
}

/** Group media problems by category so each can render as a proper file list. */
function mediaIssueGroups(diagnostics: CourseResourceDiagnostics): MediaIssueGroup[] {
  const groups = new Map<string, string[]>();
  for (const m of diagnostics.media) {
    if (m.status === "package-file" && m.kind === "image") continue;
    const label =
      m.status === "missing" ? "Missing media files" :
      m.status === "external" ? "External media (not in package)" :
      m.status === "package-file" ? `Package files not imported (${m.kind})` :
      `Media references (${m.status})`;
    const files = groups.get(label) ?? [];
    files.push(m.reference);
    groups.set(label, files);
  }
  return [...groups.entries()].map(([label, files]) => ({ label, files }));
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

/** Question-centric summary line; zero-valued stats are omitted. */
function structuralSummary(d: CourseResourceDiagnostics): string {
  const parts: string[] = [];
  const total = d.totals.items + d.totals.itemRefs;
  if (d.totals.itemRefs > 0) {
    parts.push(`${plural(total, "question")} (${d.totals.items} inline, ${d.totals.itemRefs} referenced)`);
  } else {
    parts.push(plural(d.totals.items, "question"));
  }
  if (d.totals.randomPools > 0) parts.push(plural(d.totals.randomPools, "random pool"));
  if (d.totals.packageMedia > 0) {
    let media = plural(d.totals.packageMedia, "media file");
    const issues = [
      d.totals.missingMedia > 0 ? `${d.totals.missingMedia} missing` : "",
      d.totals.externalMedia > 0 ? `${d.totals.externalMedia} external` : "",
      d.totals.nonImagePackageMedia > 0 ? `${d.totals.nonImagePackageMedia} non-image` : "",
    ].filter(Boolean);
    if (issues.length > 0) media += ` (${issues.join(", ")})`;
    parts.push(media);
  }
  return parts.join(", ");
}

/**
 * Aggregate item references by source resource, then by the section path within it.
 * One line per source: most references resolve to the question library, but copy-forward quizzes can pull inline questions from other quizzes, which is important to surface.
 */
function referenceSourceLines(d: CourseResourceDiagnostics): string[] {
  if (d.itemRefs.length === 0) return [];
  const byResource = new Map<string, { kind?: string; paths: Map<string, number> }>();
  let unresolved = 0;
  for (const ref of d.itemRefs) {
    if (!ref.sourceSectionTitle) {
      unresolved += 1;
      continue;
    }
    const resourceTitle = ref.sourceResourceTitle ?? "(unknown resource)";
    let group = byResource.get(resourceTitle);
    if (!group) {
      group = { kind: ref.sourceResourceKind, paths: new Map() };
      byResource.set(resourceTitle, group);
    }
    group.paths.set(
      ref.sourceSectionTitle,
      (group.paths.get(ref.sourceSectionTitle) ?? 0) + 1,
    );
  }
  const lines: string[] = [];
  for (const [resourceTitle, group] of byResource) {
    const entries = [...group.paths.entries()];
    const parts = entries.slice(0, 6).map(([path, n]) => `${path} (${n})`);
    if (entries.length > 6) parts.push(`…${entries.length - 6} more sections`);
    const origin = group.kind === "question-library"
      ? "the question library"
      : `${group.kind ?? "resource"} "${resourceTitle}"`;
    lines.push(`Referenced from ${origin}: ${parts.join(", ")}`);
  }
  if (unresolved > 0) lines.push(`Unresolved references: ${unresolved}`);
  return lines;
}

/** Chooser for which question libraries and quizzes of a course package to import, with per-resource diagnostics. */
export function CourseResourcePicker({
  fileName,
  resources,
  warnings,
  busy,
  onImport,
  onCancel,
  diagnostics,
}: Props) {
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const selectedCount = resources.filter((r) => selected.has(r.id)).length;
  const diagnosticsById = new Map(diagnostics?.map((d) => [d.resourceId, d]) ?? []);

  const toggle = (id: string) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <section className="resource-picker" aria-labelledby="resource-picker-title">
      <h2 id="resource-picker-title">Choose course content to import</h2>
      <p>
        <strong>{fileName}</strong> contains {resources.length} question
        resource{resources.length === 1 ? "" : "s"}. Select one or more;
        selected resources are combined into one editable question library.
        Quiz settings are not imported.
      </p>

      <ul className="resource-list">
        {resources.map((resource) => {
          const d = diagnosticsById.get(resource.id);
          return (
            <li key={resource.id}>
              <label>
                <input
                  type="checkbox"
                  checked={selected.has(resource.id)}
                  disabled={busy}
                  onChange={() => toggle(resource.id)}
                />
                <span className="resource-title">{resource.title}</span>
                <span className="resource-kind">{KIND_LABELS[resource.kind]}</span>
              </label>
              {d && (
                <div className="resource-diagnostics">
                  <div className="diagnostic-detail">
                    {structuralSummary(d)}
                  </div>
                  {referenceSourceLines(d).map((line) => (
                    <div className="diagnostic-detail" key={line}>
                      {line}
                    </div>
                  ))}
                  {mediaIssueGroups(d).map((group) => (
                    <div className="diagnostic-detail" key={group.label}>
                      {group.label} ({group.files.length}):
                      <ul className="diagnostic-list">
                        {group.files.slice(0, 8).map((file) => <li key={file}>{file}</li>)}
                        {group.files.length > 8 && <li>…{group.files.length - 8} more</li>}
                      </ul>
                    </div>
                  ))}
                  {d.sections.filter((s) => s.isRandomPool).map((pool) => {
                    const total = pool.directItems + pool.directItemRefs;
                    const base = pool.selectionRule
                      ? `selects ${pool.selectionRule} of ${plural(total, "question")}`
                      : plural(total, "question");
                    const sources = pool.poolQuestionSources ?? [];
                    const embedded = pool.poolQuestionsEmbedded ?? 0;
                    const byResource = new Map<string, { kind?: string; parts: string[] }>();
                    for (const src of sources) {
                      let group = byResource.get(src.resourceTitle);
                      if (!group) {
                        group = { kind: src.resourceKind, parts: [] };
                        byResource.set(src.resourceTitle, group);
                      }
                      group.parts.push(`${src.sectionPath} (${src.count})`);
                    }
                    const sourceText = [...byResource.entries()].map(([title, group]) => {
                      const origin = group.kind === "question-library"
                        ? "the question library"
                        : `quiz "${title}"`;
                      return `${origin}: ${group.parts.join(", ")}`;
                    }).join("; ");
                    const note = sources.length > 0
                      ? ` — from ${sourceText}${embedded > 0 ? `; ${embedded} embedded in this quiz` : ""}`
                      : embedded > 0 ? " — embedded in this quiz" : "";
                    return (
                      <div className="diagnostic-detail" key={pool.ident}>
                        Random pool: {base}{note}
                      </div>
                    );
                  })}
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {warnings.length > 0 && (
        <details className="resource-warnings">
          <summary>Package inspection warnings</summary>
          <ul>
            {warnings.map((warning) => <li key={warning}>{warning}</li>)}
          </ul>
        </details>
      )}

      <div className="buttons-group">
        <button type="button" onClick={onCancel} disabled={busy}>Cancel</button>
        <button
          type="button"
          className="primary"
          disabled={busy || selectedCount === 0}
          onClick={() => onImport([...selected])}
        >
          Import selected
        </button>
      </div>
    </section>
  );
}
