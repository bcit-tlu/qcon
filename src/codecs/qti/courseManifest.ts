// SPDX-License-Identifier: MPL-2.0
// IMS manifest discovery for Brightspace course packages.

import { XMLParser } from "fast-xml-parser";

/** The two importable resource kinds in a Brightspace course package. */
export type CourseResourceKind = "question-library" | "quiz";

/** One question library or quiz discovered in the course manifest. */
export interface CourseResource {
  id: string;
  title: string;
  kind: CourseResourceKind;
  /** resource href exactly as declared in imsmanifest.xml */
  href: string;
}

/** Resources discovered in imsmanifest.xml plus any non-fatal parse warnings. */
export interface CourseManifestParseResult {
  resources: CourseResource[];
  warnings: string[];
}

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  removeNSPrefix: true,
  parseTagValue: false,
  parseAttributeValue: false,
  isArray: (tag) => tag === "resource" || tag === "file",
});

type N = Record<string, any>;

const asArray = <T>(v: T | T[] | undefined): T[] =>
  v === undefined ? [] : Array.isArray(v) ? v : [v];

function attr(node: N | undefined, localName: string): string | undefined {
  if (!node) return undefined;
  const direct = node[`@_${localName}`];
  if (direct !== undefined) return String(direct);
  const key = Object.keys(node).find((k) => k.endsWith(`:${localName}`));
  return key === undefined ? undefined : String(node[key]);
}

const KIND_BY_MATERIAL_TYPE: Record<string, CourseResourceKind> = {
  d2lquestionlibrary: "question-library",
  d2lquiz: "quiz",
};

/** Extract quiz and question-library resources from imsmanifest.xml content. */
export function parseCourseManifest(xml: string): CourseManifestParseResult {
  const doc = parser.parse(xml) as N;
  const manifest = doc.manifest;
  if (!manifest) throw new Error("imsmanifest.xml does not contain an IMS manifest");

  const warnings: string[] = [];
  const resources: CourseResource[] = [];
  const seenIds = new Set<string>();

  for (const [index, node] of asArray(manifest.resources?.resource as N[]).entries()) {
    const kind = KIND_BY_MATERIAL_TYPE[attr(node, "material_type") ?? ""];
    if (!kind) continue;

    const href =
      attr(node, "href") ?? attr(asArray(node.file as N[])[0], "href");
    const title = attr(node, "title") || href || `Resource ${index + 1}`;
    if (!href) {
      warnings.push(`Skipped ${title}: the manifest resource has no href.`);
      continue;
    }
    const id = attr(node, "identifier") || href;
    if (seenIds.has(id)) {
      throw new Error(`Duplicate resource identifier in imsmanifest.xml: ${id}`);
    }
    seenIds.add(id);
    resources.push({ id, title, kind, href });
  }

  return { resources, warnings };
}
