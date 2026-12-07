// SPDX-License-Identifier: MPL-2.0
// Export helpers: apply app options to the library and trigger a browser download.

import type { Library } from "../model/types.js";
import { writeScormZip } from "../codecs/qti/zip.js";
import { writeDocx } from "../codecs/docx/writer.js";
import { docxExportLosses } from "../codecs/docx/losses.js";

/** User-selected export settings carried from the landing page through to export. */
export interface ExportOptions {
  enumeration: string;
  enumEnabled: boolean;
  customFolder: boolean;
  folderName: string;
}

/** apply the chosen enumeration to MC/MS/TF questions lacking an explicit one */
function withEnumeration(lib: Library, enumeration: string): Library {
  return {
    ...lib,
    sections: lib.sections.map((s) => ({
      ...s,
      questions: s.questions.map((q) =>
        (q.kind === "MC" || q.kind === "MS" || q.kind === "TF") && !q.enumeration
          ? { ...q, enumeration }
          : q,
      ),
    })),
  };
}

/** apply the library default to MC/MS questions lacking an explicit randomize setting */
function withRandomize(lib: Library): Library {
  return {
    ...lib,
    sections: lib.sections.map((s) => ({
      ...s,
      questions: s.questions.map((q) =>
        (q.kind === "MC" || q.kind === "MS") && q.randomize === undefined
          ? { ...q, randomize: true }
          : q,
      ),
    })),
  };
}

/** library title -> download filename, minus characters that are unsafe on disk */
const safeFilename = (title: string) =>
  title.replace(/[\\/:*?"<>|]/g, "_").trim() || "questions";

function download(bytes: Uint8Array, filename: string, mime: string) {
  const blob = new Blob([bytes as BlobPart], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/** Export the library as a Brightspace-importable SCORM zip, applying the enumeration and randomize defaults first. */
export async function exportScormZip(library: Library, opts: ExportOptions) {
  let out = library.randomizeAnswers ? withRandomize(library) : library;
  if (opts.enumEnabled) out = withEnumeration(out, opts.enumeration);
  download(
    await writeScormZip(out, {
      mediaFolder: opts.customFolder ? opts.folderName : undefined,
    }),
    `${safeFilename(library.title)}.zip`,
    "application/zip",
  );
}

/** Export the library as a Word document in the qcon authoring format, confirming non-representable features first. */
export async function exportDocxFile(library: Library) {
  const losses = docxExportLosses(library);
  const hasImportLosses = library.importWarnings?.some((w) => w.affectsDocxExport);
  const groups = ([
    ["Settings", losses.settings],
    ["Styling", losses.styling],
  ] as [string, string[]][]).filter(([, messages]) => messages.length > 0);
  if (
    (hasImportLosses || groups.length > 0) &&
    !window.confirm(
      "Some content or settings cannot be fully represented in Word and will not be applied. Continue?" +
      groups.map(([heading, messages]) =>
        `\n\n${heading}:\n${messages.map((loss) => `• ${loss}`).join("\n")}`
      ).join(""),
    )
  )
    return;
  download(
    await writeDocx(library),
    `${safeFilename(library.title)}.docx`,
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  );
}
