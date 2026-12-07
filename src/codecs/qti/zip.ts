// SPDX-License-Identifier: MPL-2.0
// SCORM packaging: questiondb.xml + imsmanifest.xml + image assets, zipped.
// Data-URI images embedded in question/section HTML are extracted into zip files and their src attributes rewritten to the packaged filename.

import JSZip from "jszip";
import type { Library } from "../../model/types.js";
import { rewriteSectionsHtml } from "../htmlRewrite.js";
import { writeManifest, writeQuestionDb, type WriterOptions } from "./writer.js";

// Matches <img> tags with a data-URI src. Both quote styles and whitespace around '=' are valid in imported HTML.
const DATA_URI_IMG = new RegExp(
  String.raw`<img\b[^>]*?\bsrc\s*=\s*(?:["'])data:([^;,]+);base64,([^"']+)(?:["'])[^>]*>`,
  "gi",
);

const EXT_BY_MIME: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/svg+xml": "svg",
  "image/webp": "webp",
};

interface ExtractedImage {
  path: string;
  base64: string;
}

/** Legacy qcon folder slug: lowercase, non-alphanumerics collapsed to hyphens. */
function slugify(title: string): string {
  const slug = title
    .trim()
    .toLowerCase()
    .replace(/[\W_]+/g, " ")
    .trim()
    .replace(/ /g, "-");
  return slug || "questions";
}

/**
 * Replace data-URI <img> sources with packaged asset paths; collect payloads.
 * Mirrors legacy qcon: images become image_N.ext under the media folder, and the whole tag is rewritten with alt + max-width style.
 */
function extractDataUriImages(
  library: Library,
  mediaFolder: string,
): {
  library: Library;
  images: ExtractedImage[];
} {
  const images: ExtractedImage[] = [];
  const pathsByData = new Map<string, { path: string; filename: string }>();
  const rewrite = (html: string): string =>
    html.replace(DATA_URI_IMG, (_m, mime: string, base64: string) => {
      const key = `${mime}\0${base64}`;
      let image = pathsByData.get(key);
      if (!image) {
        const ext = EXT_BY_MIME[mime] ?? "png";
        const filename = `image_${images.length + 1}.${ext}`;
        image = { path: `${mediaFolder}/${filename}`, filename };
        pathsByData.set(key, image);
        images.push({ path: image.path, base64 });
      }
      return `<img src="${image.path}" alt="${image.filename}" style="max-width:100%;">`;
    });

  return { library: { ...library, sections: rewriteSectionsHtml(library, rewrite) }, images };
}

/** Tunables for SCORM zip packaging. */
export interface ZipOptions extends WriterOptions {
  /**
   * Folder inside the zip for extracted images. Defaults to a unique `assessment-assets/{title-slug}-{timestamp}` layout.
   */
  mediaFolder?: string;
}

/**
 * Build the SCORM zip as a Uint8Array (caller decides how to save it).
 *
 * The zip contains the question database XML, the imsmanifest.xml that Brightspace uses to discover it, and every image that was embedded as a data URI in question or section HTML. Data URIs are extracted into real files because the LMS expects media as package files, and their src attributes are rewritten to the packaged path. Identical images shared across questions are extracted only once, since extraction is keyed by the image content rather than by occurrence.
 */
export async function writeScormZip(
  library: Library,
  opts: ZipOptions = {},
): Promise<Uint8Array> {
  const timestamp = opts.timestamp ?? Date.now();
  const writerOpts = { ...opts, timestamp };
  const mediaFolder = (
    opts.mediaFolder ?? `assessment-assets/${slugify(library.title)}-${timestamp.toString(36)}`
  ).replace(/^\/+|\/+$/g, "");
  const { library: rewritten, images } = extractDataUriImages(library, mediaFolder);

  const zip = new JSZip();
  zip.file("questiondb.xml", writeQuestionDb(rewritten, writerOpts));
  zip.file("imsmanifest.xml", writeManifest());
  for (const img of images) {
    zip.file(img.path, img.base64, { base64: true });
  }
  return zip.generateAsync({ type: "uint8array" });
}
