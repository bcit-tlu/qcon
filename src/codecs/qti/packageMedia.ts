// SPDX-License-Identifier: MPL-2.0
// Shared classification and path resolution for media referenced by course-package XML.

import { decodeHtmlAttributeEntities } from "../htmlEntities.js";
import {
  resolvePackagePath,
  type BrightspaceCoursePackage,
  type CoursePackageResource,
} from "./coursePackage.js";

/** Coarse media classification; only images are inlined on import, other kinds are reported but skipped. */
export type MediaKind = "image" | "video" | "audio" | "unknown";

/** How one media reference resolved against the package contents: the file found (if any) and the paths tried. */
export interface PackageMediaResolution {
  reference: string;
  normalized: string;
  kind: MediaKind;
  mediaType?: string;
  status: "inline" | "external" | "package-file" | "missing" | "invalid";
  path?: string;
  candidates: string[];
}

const MIME_BY_EXT: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  svg: "image/svg+xml",
  webp: "image/webp",
  bmp: "image/bmp",
  mp4: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  ogg: "audio/ogg",
  m4a: "audio/mp4",
};


/** Classify a MIME type into the coarse media kinds. */
export function mediaKind(mediaType: string | undefined): MediaKind {
  if (!mediaType) return "unknown";
  if (mediaType.startsWith("image/")) return "image";
  if (mediaType.startsWith("video/")) return "video";
  if (mediaType.startsWith("audio/")) return "audio";
  return "unknown";
}

/** True when the reference points outside the package (absolute URL, protocol-relative, or fragment). */
export function isExternalMediaRef(src: string): boolean {
  return /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(src);
}

function extensionOf(src: string): string {
  return src.split(/[?#]/, 1)[0]?.split(".").pop()?.toLowerCase() ?? "";
}

/** Guess the MIME type of a package media file from its extension. */
export function mediaTypeForReference(src: string): string | undefined {
  return MIME_BY_EXT[extensionOf(src)];
}

/** Ordered zip paths a media reference could resolve to, from most to least specific. Brightspace exports are inconsistent about whether media live beside the resource, in a shared folder, or at the package root. */
export function candidateMediaPaths(
  pkg: BrightspaceCoursePackage,
  resource: CoursePackageResource,
  src: string,
): string[] {
  const clean = decodeHtmlAttributeEntities(src.trim());
  const candidates = [
    resolvePackagePath(resource.path, clean),
    resolvePackagePath(pkg.manifestPath, clean),
  ];
  return [...new Set(candidates.filter((p): p is string => p !== null))];
}

/** Classify and resolve one reference without reading the referenced file. */
export function resolvePackageMedia(
  pkg: BrightspaceCoursePackage,
  resource: CoursePackageResource,
  reference: string,
): PackageMediaResolution {
  const normalized = decodeHtmlAttributeEntities(reference.trim());
  const mediaType = mediaTypeForReference(normalized);
  const kind = mediaKind(mediaType);
  const base = { reference, normalized, kind, mediaType, candidates: [] as string[] };

  if (!normalized) return { ...base, status: "invalid" };
  if (/^data:/i.test(normalized)) return { ...base, status: "inline" };
  if (isExternalMediaRef(normalized)) return { ...base, status: "external" };

  const candidates = candidateMediaPaths(pkg, resource, normalized);
  const path = candidates.find((candidate) => pkg.hasFile(candidate));
  return path
    ? { ...base, candidates, path, status: "package-file" }
    : { ...base, candidates, status: "missing" };
}
