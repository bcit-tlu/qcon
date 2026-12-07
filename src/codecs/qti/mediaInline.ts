// SPDX-License-Identifier: MPL-2.0
// Targeted extraction and data-URI inlining of images referenced from question HTML.

import type { ImportWarning } from "../../model/types.js";
import type {
  BrightspaceCoursePackage,
  CoursePackageResource,
} from "./coursePackage.js";
import { resolvePackageMedia } from "./packageMedia.js";

const DEFAULT_MAX_MEDIA_BYTES = 32 * 1024 * 1024;
const DEFAULT_MAX_TOTAL_MEDIA_BYTES = 256 * 1024 * 1024;
const IMG_SRC = /(<img\b[^>]*?\bsrc\s*=\s*)(["'])([^"']+)(\2[^>]*>)/gi;
const NON_IMAGE_MEDIA_SCANNERS: { tag: string; attribute: string; pattern: RegExp }[] = [
  { tag: "video", attribute: "src", pattern: /<video\b[^>]*>/gi },
  { tag: "audio", attribute: "src", pattern: /<audio\b[^>]*>/gi },
  { tag: "source", attribute: "src", pattern: /<source\b[^>]*>/gi },
  { tag: "embed", attribute: "src", pattern: /<embed\b[^>]*>/gi },
  { tag: "object", attribute: "data", pattern: /<object\b[^>]*>/gi },
];
const LINK_SCANNER = { tag: "a", attribute: "href", pattern: /<a\b[^>]*>/gi };

function tagAttribute(tagXml: string, name: string): string | undefined {
  return new RegExp(`\\b${name}\\s*=\\s*(["'])([^"']*)\\1`, "i").exec(tagXml)?.[2];
}

/** Size guards for media inlining; oversized files are skipped and reported rather than inlined. */
export interface MediaImportOptions {
  maxMediaBytes?: number;
  maxTotalMediaBytes?: number;
}

/** Per-file outcome of media inlining: imported, missing, skipped, or external. */
export interface MediaImportReport {
  imported: { reference: string; path: string; bytes: number }[];
  missing: { reference: string; candidates: string[] }[];
  external: string[];
  skipped: { reference: string; reason: string; path?: string; bytes?: number }[];
  totalBytes: number;
}

/** Rewrites package media references in HTML into embedded data URIs, collecting a report as it goes. */
export interface HtmlMediaInliner {
  rewrite(html: string, resourceOverride?: CoursePackageResource): Promise<string>;
  getReport(): MediaImportReport;
}

function emptyReport(): MediaImportReport {
  return { imported: [], missing: [], external: [], skipped: [], totalBytes: 0 };
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}

// Report lists stay small, but dedupe via a per-list key set keeps pushOnce O(1) instead of rescanning every entry on each insert.
const seenKeysByList = new WeakMap<object, Set<string>>();

function pushOnce<T>(list: T[], value: T, key: (v: T) => string): void {
  let seen = seenKeysByList.get(list);
  if (!seen) {
    seen = new Set();
    seenKeysByList.set(list, seen);
  }
  const k = key(value);
  if (seen.has(k)) return;
  seen.add(k);
  list.push(value);
}

/** Create a sequential HTML rewriter. Extraction is lazy, cached, and limited to image files. */
/**
 * Create the media inliner used during course import.
 *
 * The inliner rewrites HTML in two logically separate passes over the same scan. Image references that resolve to package files are read from the zip and inlined as base64 data URIs, so the imported library is self-contained and preview rendering needs no package access. Non-image media (video, audio, linked files) cannot be usefully embedded in questions, so they are only recorded in the report, as are missing and external references. Resolution results are cached per path so a media file referenced by many questions is decompressed once, and cumulative size guards stop inlining before the library balloons past what the browser can comfortably hold.
 */
export function createHtmlMediaInliner(
  pkg: BrightspaceCoursePackage,
  resource: CoursePackageResource,
  options: MediaImportOptions = {},
): HtmlMediaInliner {
  const maxMediaBytes = options.maxMediaBytes ?? DEFAULT_MAX_MEDIA_BYTES;
  const maxTotalMediaBytes = options.maxTotalMediaBytes ?? DEFAULT_MAX_TOTAL_MEDIA_BYTES;
  const report = emptyReport();
  const cache = new Map<string, Promise<string | undefined>>();

  const recordOnly = (
    rawRef: string,
    context: string,
    baseResource: CoursePackageResource,
    reportExternal = true,
  ): void => {
    const resolution = resolvePackageMedia(pkg, baseResource, rawRef);
    const reference = resolution.normalized || rawRef;
    if (resolution.status === "inline") return;
    if (resolution.status === "external") {
      if (reportExternal) pushOnce(report.external, reference, (v) => v);
    } else if (resolution.status === "invalid") {
      pushOnce(report.skipped, { reference: rawRef, reason: "empty or invalid reference" }, (v) => `${v.reference}\0${v.reason}`);
    } else if (resolution.status === "missing") {
      pushOnce(report.missing, { reference, candidates: resolution.candidates }, (v) => v.reference);
    } else {
      pushOnce(report.skipped, {
        reference,
        path: resolution.path,
        reason: context === "linked file"
          ? "linked files are not embedded in imported questions"
          : `${context} media is not supported`,
      }, (v) => `${v.reference}\0${v.reason}`);
    }
  };

  const scanUnsupportedMedia = (html: string, baseResource: CoursePackageResource): void => {
    for (const scanner of NON_IMAGE_MEDIA_SCANNERS) {
      for (const match of html.matchAll(new RegExp(scanner.pattern.source, "gi"))) {
        const reference = tagAttribute(match[0], scanner.attribute);
        if (reference) recordOnly(reference, scanner.tag, baseResource);
      }
    }
    for (const match of html.matchAll(new RegExp(LINK_SCANNER.pattern.source, "gi"))) {
      const reference = tagAttribute(match[0], LINK_SCANNER.attribute);
      if (reference) recordOnly(reference, "linked file", baseResource, false);
    }
  };

  const load = (rawSrc: string, baseResource: CoursePackageResource): Promise<string | undefined> => {
    const cacheKey = `${baseResource.id}\0${rawSrc}`;
    const cached = cache.get(cacheKey);
    if (cached) return cached;
    const promise = (async () => {
      const resolution = resolvePackageMedia(pkg, baseResource, rawSrc);
      const reference = resolution.normalized || rawSrc;
      if (resolution.status === "inline") return undefined;
      if (resolution.status === "external") {
        pushOnce(report.external, reference, (v) => v);
        return undefined;
      }
      if (resolution.status === "invalid") {
        pushOnce(report.skipped, { reference: rawSrc, reason: "empty or invalid reference" }, (v) => `${v.reference}\0${v.reason}`);
        return undefined;
      }
      if (resolution.status === "missing") {
        pushOnce(report.missing, {
          reference,
          candidates: resolution.candidates,
        }, (v) => v.reference);
        return undefined;
      }

      const path = resolution.path!;
      if (resolution.kind !== "image") {
        pushOnce(report.skipped, {
          reference,
          path,
          reason: `${resolution.kind === "unknown" ? "unrecognized" : resolution.kind} media is not supported`,
        }, (v) => `${v.reference}\0${v.reason}`);
        return undefined;
      }

      const size = pkg.fileSize(path);
      if (size !== undefined && size > maxMediaBytes) {
        pushOnce(report.skipped, {
          reference,
          path,
          bytes: size,
          reason: `image exceeds the per-file limit of ${maxMediaBytes} bytes`,
        }, (v) => `${v.reference}\0${v.reason}`);
        return undefined;
      }

      try {
        const bytes = await pkg.readFileBytes(path, maxMediaBytes);
        if (report.totalBytes + bytes.length > maxTotalMediaBytes) {
          pushOnce(report.skipped, {
            reference,
            path,
            bytes: bytes.length,
            reason: `selected images exceed the total limit of ${maxTotalMediaBytes} bytes`,
          }, (v) => `${v.reference}\0${v.reason}`);
          return undefined;
        }
        report.totalBytes += bytes.length;
        pushOnce(report.imported, { reference, path, bytes: bytes.length }, (v) => v.path);
        return `data:${resolution.mediaType};base64,${bytesToBase64(bytes)}`;
      } catch (error) {
        pushOnce(report.skipped, {
          reference,
          path,
          bytes: size,
          reason: error instanceof Error ? error.message : String(error),
        }, (v) => `${v.reference}\0${v.reason}`);
        return undefined;
      }
    })();
    cache.set(cacheKey, promise);
    return promise;
  };

  let queue: Promise<unknown> = Promise.resolve();
  const rewriteOne = async (
    html: string,
    baseResource: CoursePackageResource,
  ): Promise<string> => {
    scanUnsupportedMedia(html, baseResource);
    const pattern = new RegExp(IMG_SRC.source, "gi");
    const matches = [...html.matchAll(pattern)];
    const replacements = new Map<string, string | undefined>();
    for (const match of matches) {
      const src = match[3]!;
      if (!replacements.has(src)) replacements.set(src, await load(src, baseResource));
    }
    return html.replace(
      new RegExp(IMG_SRC.source, "gi"),
      (whole, prefix: string, quote: string, src: string, suffix: string) => {
        const replacement = replacements.get(src);
        return replacement ? `${prefix}${quote}${replacement}${suffix}` : whole;
      },
    );
  };

  return {
    rewrite(html: string, resourceOverride?: CoursePackageResource): Promise<string> {
      const baseResource = resourceOverride ?? resource;
      const task = queue.then(() => rewriteOne(html, baseResource));
      queue = task.catch(() => undefined);
      return task;
    },
    getReport() {
      return {
        imported: [...report.imported],
        missing: [...report.missing],
        external: [...report.external],
        skipped: [...report.skipped],
        totalBytes: report.totalBytes,
      };
    },
  };
}

/** Convert a structured media report into user-facing import notices. */
export function mediaImportWarnings(report: MediaImportReport): ImportWarning[] {
  const warnings: ImportWarning[] = [];
  const failedDetails = [
    ...report.missing.map((m) =>
      `Missing: ${m.reference}` +
      (m.candidates.length > 0 ? ` (looked for: ${m.candidates.join(", ")})` : ""),
    ),
    ...report.skipped.map((s) => `Skipped: ${s.reference} — ${s.reason}`),
  ];
  if (failedDetails.length > 0) {
    warnings.push({
      html: "Some course-package media or linked files could not be imported.",
      details: failedDetails,
    });
  }
  if (report.external.length > 0) {
    warnings.push({
      html: "External media references were left unchanged. They are not embedded in the imported questions.",
      details: report.external.map((reference) => `External: ${reference}`),
    });
  }
  return warnings;
}
