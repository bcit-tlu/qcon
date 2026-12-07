// SPDX-License-Identifier: MPL-2.0
// Read-only structural diagnostics for Brightspace quiz/question-library resources.

import { XMLParser } from "fast-xml-parser";
import { parseFragment, type DefaultTreeAdapterMap } from "parse5";
import type {
  BrightspaceCoursePackage,
  CoursePackageResource,
} from "./coursePackage.js";
import { resolvePackageMedia, type MediaKind } from "./packageMedia.js";

type N = Record<string, any>;

const asArray = <T>(v: T | T[] | undefined): T[] =>
  v === undefined ? [] : Array.isArray(v) ? v : [v];

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  parseTagValue: false,
  parseAttributeValue: false,
  isArray: (tag) => ["section", "item", "itemref"].includes(tag),
});

/** Identity keys of one inline question item discovered in a resource, used for display and cross-resource reference resolution. */
export interface DiagnosticItemIdentity {
  ident?: string;
  label?: string;
  d2lId?: string;
  type?: string;
  sectionIdent?: string;
}

/** One question reference (itemref) discovered in a quiz, annotated with where it resolves within the package. */
export interface DiagnosticItemRef {
  linkrefid?: string;
  ident?: string;
  sectionIdent?: string;
  /** Full section path of the referenced question within its source resource (cross-resource annotation). */
  sourceSectionTitle?: string;
  /** Title and kind of the resource the reference resolves to — usually the question library, but copy-forward
   *  quizzes often reference inline questions inside other quizzes. */
  sourceResourceTitle?: string;
  sourceResourceKind?: CoursePackageResource["kind"];
  unresolved?: boolean;
}

/** Aggregation of random-pool questions that also exist elsewhere, grouped by their source section path. */
export interface PoolQuestionSource {
  sectionPath: string;
  resourceTitle: string;
  resourceKind: CoursePackageResource["kind"];
  count: number;
}

/** One section discovered in a resource, with question/reference counts and random-pool composition. */
export interface DiagnosticSection {
  ident?: string;
  title?: string;
  parentIdent?: string;
  depth: number;
  isRandomPool: boolean;
  directItems: number;
  directItemRefs: number;
  selectionRule?: string;
  /** Random pools: where inline pool questions also exist, aggregated by source section path
   *  (cross-resource annotation; self-matches within the same quiz excluded). */
  poolQuestionSources?: PoolQuestionSource[];
  /** Random pools: inline pool questions found in no other resource of the package. */
  poolQuestionsEmbedded?: number;
}

/** One media reference found in question or section HTML, classified by whether and where the file exists in the package. */
export interface DiagnosticMediaReference {
  tag: string;
  attribute: string;
  reference: string;
  kind: MediaKind;
  mediaType?: string;
  status: "inline" | "external" | "package-file" | "missing" | "invalid";
  resolvedPath?: string;
  candidates: string[];
}

/** Full diagnostic scan of one resource: sections, inline questions, references, media, and headline totals. */
export interface CourseResourceDiagnostics {
  resourceId: string;
  title: string;
  kind: CoursePackageResource["kind"];
  path: string;
  rootType?: "objectbank" | "assessment";
  sections: DiagnosticSection[];
  items: DiagnosticItemIdentity[];
  itemRefs: DiagnosticItemRef[];
  media: DiagnosticMediaReference[];
  totals: {
    sections: number;
    randomPools: number;
    items: number;
    itemRefs: number;
    mediaReferences: number;
    packageMedia: number;
    missingMedia: number;
    externalMedia: number;
    inlineMedia: number;
    nonImagePackageMedia: number;
  };
}

function attr(node: N | undefined, name: string): string | undefined {
  const value = node?.[`@_${name}`];
  return value === undefined ? undefined : String(value);
}

function d2lId(node: N): string | undefined {
  for (const [key, value] of Object.entries(node)) {
    if ((key === "@_d2l_2p0:id" || key.endsWith(":id")) && value !== undefined) {
      return String(value);
    }
  }
  return undefined;
}

function metaField(item: N, label: string): string | undefined {
  const fields = asArray(item.itemmetadata?.qtimetadata?.qti_metadatafield as N[]);
  const field = fields.find((f) => String(f.fieldlabel ?? "") === label);
  return field?.fieldentry === undefined ? undefined : String(field.fieldentry);
}

function selectionRule(section: N): string | undefined {
  const selection = asArray(
    section.selection_ordering?.selection as N[] | undefined,
  )[0] ?? section.selection;
  if (selection && typeof selection === "object") {
    const count = attr(selection, "selection_number") ??
      attr(selection, "number") ??
      attr(selection, "count") ??
      undefined;
    if (count) return count;
  }
  // Brightspace random pools usually carry the pick count in section metadata instead
  const fields = asArray(section.qtimetadata?.qti_metadatafield as N[] | undefined);
  const field = fields.find((f) => String(f.fieldlabel ?? "") === "qmd_numberofitems");
  return field?.fieldentry === undefined ? undefined : String(field.fieldentry);
}

function scanSections(
  section: N,
  depth: number,
  sections: DiagnosticSection[],
  items: DiagnosticItemIdentity[],
  itemRefs: DiagnosticItemRef[],
  parentIdent?: string,
): void {
  const ident = attr(section, "ident");
  const directItems = asArray(section.item as N[]);
  const directItemRefs = asArray(section.itemref as N[]);
  sections.push({
    ident,
    title: attr(section, "title"),
    parentIdent,
    depth,
    isRandomPool: ident !== undefined && /^RAND_/i.test(ident),
    directItems: directItems.length,
    directItemRefs: directItemRefs.length,
    selectionRule: selectionRule(section),
  });
  for (const item of directItems) {
    items.push({
      ident: attr(item, "ident"),
      label: attr(item, "label"),
      d2lId: d2lId(item),
      type: metaField(item, "qmd_questiontype"),
      sectionIdent: ident,
    });
  }
  for (const itemref of directItemRefs) {
    itemRefs.push({
      linkrefid: attr(itemref, "linkrefid"),
      ident: attr(itemref, "ident"),
      sectionIdent: ident,
    });
  }
  for (const child of asArray(section.section as N[])) {
    scanSections(child, depth + 1, sections, items, itemRefs, ident);
  }
}

type HtmlAstNode = DefaultTreeAdapterMap["node"];
type HtmlTemplate = DefaultTreeAdapterMap["template"];

interface MediaTagScanner {
  tag: string;
  attribute: string;
  kind: MediaKind;
}

const MEDIA_TAG_SCANNERS = new Map<string, MediaTagScanner>([
  ["img", { tag: "img", attribute: "src", kind: "image" }],
  ["matimage", { tag: "matimage", attribute: "uri", kind: "image" }],
  ["source", { tag: "source", attribute: "src", kind: "unknown" }],
  ["embed", { tag: "embed", attribute: "src", kind: "unknown" }],
  ["object", { tag: "object", attribute: "data", kind: "unknown" }],
  ["video", { tag: "video", attribute: "src", kind: "video" }],
  ["audio", { tag: "audio", attribute: "src", kind: "audio" }],
]);

function localTagName(key: string): string {
  return key.slice(key.lastIndexOf(":") + 1).toLowerCase();
}

function xmlAttr(node: N, name: string): string | undefined {
  const exact = node[`@_${name}`];
  if (exact !== undefined) return String(exact);
  const lowerName = `@_${name}`.toLowerCase();
  for (const [key, value] of Object.entries(node)) {
    if (key.toLowerCase() === lowerName && value !== undefined) return String(value);
  }
  return undefined;
}

function scanHtmlMedia(html: string, add: (scanner: MediaTagScanner, reference: string) => void): void {
  const visit = (node: HtmlAstNode): void => {
    const scanner = MEDIA_TAG_SCANNERS.get(node.nodeName.toLowerCase());
    if (scanner && "attrs" in node) {
      const attribute = node.attrs.find((a) => a.name.toLowerCase() === scanner.attribute);
      if (attribute?.value) add(scanner, attribute.value);
    }
    if ("childNodes" in node) {
      for (const child of node.childNodes) visit(child);
    }
    if (node.nodeName === "template") visit((node as HtmlTemplate).content);
  };

  for (const child of parseFragment(html).childNodes) visit(child);
}

function mattextValues(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (!value || typeof value !== "object" || Array.isArray(value)) return [];
  const text = (value as N)["#text"];
  if (typeof text === "string") return [text];
  return Array.isArray(text) ? text.filter((part): part is string => typeof part === "string") : [];
}

function scanMattextHtml(
  value: unknown,
  add: (scanner: MediaTagScanner, reference: string) => void,
): void {
  if (Array.isArray(value)) {
    for (const child of value) scanMattextHtml(child, add);
    return;
  }
  if (!value || typeof value !== "object") return;

  for (const [key, child] of Object.entries(value as N)) {
    if (key.startsWith("@_") || key === "#text") continue;
    if (localTagName(key) === "mattext") {
      for (const mattext of asArray(child as unknown)) {
        for (const html of mattextValues(mattext)) scanHtmlMedia(html, add);
      }
    }
    scanMattextHtml(child, add);
  }
}

function scanXmlMediaElements(
  value: unknown,
  add: (scanner: MediaTagScanner, reference: string) => void,
): void {
  if (Array.isArray(value)) {
    for (const child of value) scanXmlMediaElements(child, add);
    return;
  }
  if (!value || typeof value !== "object") return;

  for (const [key, child] of Object.entries(value as N)) {
    if (key.startsWith("@_") || key === "#text") continue;
    const scanner = MEDIA_TAG_SCANNERS.get(localTagName(key));
    if (scanner) {
      for (const element of asArray(child as unknown)) {
        if (!element || typeof element !== "object" || Array.isArray(element)) continue;
        const reference = xmlAttr(element as N, scanner.attribute);
        if (reference) add(scanner, reference);
      }
    }
    scanXmlMediaElements(child, add);
  }
}

function scanMedia(
  pkg: BrightspaceCoursePackage,
  resource: CoursePackageResource,
  doc: N,
): DiagnosticMediaReference[] {
  const results: DiagnosticMediaReference[] = [];
  const seen = new Set<string>();
  const add = (scanner: MediaTagScanner, reference: string): void => {
    const key = `${scanner.tag}\0${scanner.attribute}\0${reference}`;
    if (seen.has(key)) return;
    seen.add(key);
    const resolution = resolvePackageMedia(pkg, resource, reference);
    results.push({
      tag: scanner.tag,
      attribute: scanner.attribute,
      reference,
      kind: resolution.kind === "unknown" ? scanner.kind : resolution.kind,
      mediaType: resolution.mediaType,
      status: resolution.status,
      resolvedPath: resolution.path,
      candidates: resolution.candidates,
    });
  };

  scanMattextHtml(doc, add);
  scanXmlMediaElements(doc, add);
  return results;
}

/**
 * Scan one already-lazy resource XML without reading referenced media bytes.
 *
 * This is a structural scan rather than a full import: it walks sections recursively recording their parent chain (so reference targets can later be displayed as recursive paths), counts inline items and item references, classifies random pools, and collects every media reference in question HTML.
 * Media files are located in the zip by path only, never decompressed, which keeps the scan fast enough to run for every resource during package inspection before the picker renders.
 */
export function scanCourseResourceDiagnostics(
  pkg: BrightspaceCoursePackage,
  resource: CoursePackageResource,
  xml: string,
): CourseResourceDiagnostics {
  const doc = parser.parse(xml) as N;
  const objectbank = doc.questestinterop?.objectbank;
  const assessment = doc.questestinterop?.assessment;
  const rootType = objectbank ? "objectbank" as const : assessment ? "assessment" as const : undefined;

  const sections: DiagnosticSection[] = [];
  const items: DiagnosticItemIdentity[] = [];
  const itemRefs: DiagnosticItemRef[] = [];
  const root = objectbank ?? assessment;
  for (const section of asArray(root?.section as N[])) {
    scanSections(section, 0, sections, items, itemRefs);
  }

  // Items or references directly under the assessment/objectbank root are unusual but still counted.
  for (const item of asArray(root?.item as N[])) {
    items.push({
      ident: attr(item, "ident"),
      label: attr(item, "label"),
      d2lId: d2lId(item),
      type: metaField(item, "qmd_questiontype"),
    });
  }
  for (const itemref of asArray(root?.itemref as N[])) {
    itemRefs.push({ linkrefid: attr(itemref, "linkrefid"), ident: attr(itemref, "ident") });
  }

  const media = scanMedia(pkg, resource, doc);
  const randomPools = sections.filter((s) => s.isRandomPool).length;
  const packageMedia = media.filter((m) => m.status === "package-file").length;
  const nonImagePackageMedia = media.filter(
    (m) => m.status === "package-file" && m.kind !== "image",
  ).length;
  return {
    resourceId: resource.id,
    title: resource.title,
    kind: resource.kind,
    path: resource.path,
    rootType,
    sections,
    items,
    itemRefs,
    media,
    totals: {
      sections: sections.length,
      randomPools,
      items: items.length,
      itemRefs: itemRefs.length,
      mediaReferences: media.length,
      packageMedia,
      missingMedia: media.filter((m) => m.status === "missing").length,
      externalMedia: media.filter((m) => m.status === "external").length,
      inlineMedia: media.filter((m) => m.status === "inline").length,
      nonImagePackageMedia,
    },
  };
}

/** Read and scan one resource. Referenced media entries are inspected by path only, not decompressed. */
export async function diagnoseCourseResource(
  pkg: BrightspaceCoursePackage,
  resource: CoursePackageResource,
): Promise<CourseResourceDiagnostics> {
  return scanCourseResourceDiagnostics(pkg, resource, await pkg.readResourceXml(resource.id));
}

/**
 * Annotate item references with the title of the section containing the referenced question. Question libraries are indexed first so they win identifier ties, mirroring the resolution order used for import.
 */
function annotateItemRefSources(diagnostics: CourseResourceDiagnostics[]): void {
  const ordered = [
    ...diagnostics.filter((d) => d.kind === "question-library"),
    ...diagnostics.filter((d) => d.kind !== "question-library"),
  ];
  interface Source {
    sectionPath: string;
    resourceId: string;
    resourceTitle: string;
    resourceKind: CoursePackageResource["kind"];
  }
  const index = new Map<string, Source>();
  for (const d of ordered) {
    const byIdent = new Map(
      d.sections.filter((s) => s.ident !== undefined).map((s) => [s.ident!, s]),
    );
    const pathCache = new Map<string, string>();
    const sectionPath = (ident: string): string => {
      const cached = pathCache.get(ident);
      if (cached !== undefined) return cached;
      const parts: string[] = [];
      const seen = new Set<string>();
      let current = byIdent.get(ident);
      while (current?.ident !== undefined && !seen.has(current.ident)) {
        seen.add(current.ident);
        if (current.title) parts.unshift(current.title);
        current = current.parentIdent !== undefined ? byIdent.get(current.parentIdent) : undefined;
      }
      const path = parts.join(" → ");
      pathCache.set(ident, path);
      return path;
    };
    for (const item of d.items) {
      const sectionPathForItem =
        (item.sectionIdent !== undefined ? sectionPath(item.sectionIdent) : "") || d.title;
      for (const key of [item.ident, item.label, item.d2lId]) {
        if (key && !index.has(key)) {
          index.set(key, {
            sectionPath: sectionPathForItem,
            resourceId: d.resourceId,
            resourceTitle: d.title,
            resourceKind: d.kind,
          });
        }
      }
    }
  }
  for (const d of diagnostics) {
    for (const ref of d.itemRefs) {
      const key = ref.linkrefid ?? ref.ident;
      if (!key) continue;
      const source = index.get(key);
      if (source) {
        ref.sourceSectionTitle = source.sectionPath;
        ref.sourceResourceTitle = source.resourceTitle;
        ref.sourceResourceKind = source.resourceKind;
      } else {
        ref.unresolved = true;
      }
    }

    // Random pools: resolve inline pool questions against other resources. A match means the question also exists there (typically the question library); self-matches are excluded.
    const pools = d.sections.filter((s) => s.isRandomPool && s.ident !== undefined);
    for (const pool of pools) {
      const poolItems = d.items.filter((item) => item.sectionIdent === pool.ident);
      if (poolItems.length === 0) continue;
      const sources = new Map<string, PoolQuestionSource>();
      let embedded = 0;
      for (const item of poolItems) {
        const keys = [item.ident, item.label, item.d2lId].filter((k): k is string => Boolean(k));
        const source = keys
          .map((key) => index.get(key))
          .find((candidate) => candidate !== undefined && candidate.resourceId !== d.resourceId);
        if (!source) {
          embedded += 1;
          continue;
        }
        const mapKey = `${source.resourceId} ${source.sectionPath}`;
        const existing = sources.get(mapKey);
        if (existing) existing.count += 1;
        else {
          sources.set(mapKey, {
            sectionPath: source.sectionPath,
            resourceTitle: source.resourceTitle,
            resourceKind: source.resourceKind,
            count: 1,
          });
        }
      }
      pool.poolQuestionSources = [...sources.values()];
      pool.poolQuestionsEmbedded = embedded;
    }
  }
}

/**
 * Sequentially scan all discovered resources without decompressing unrelated package entries.
 *
 * Resources are scanned one at a time rather than in parallel because each scan holds that resource's XML in memory, and course packages can contain many large quizzes. After the individual scans, a cross-resource annotation pass resolves every item reference and random-pool question against the scanned inventory of the whole package, which is what lets the picker display where referenced questions actually live, including the copy-forward case where a quiz references inline questions inside another quiz.
 */
export async function diagnoseCoursePackage(
  pkg: BrightspaceCoursePackage,
): Promise<CourseResourceDiagnostics[]> {
  const diagnostics: CourseResourceDiagnostics[] = [];
  for (const resource of pkg.listResources()) {
    diagnostics.push(await diagnoseCourseResource(pkg, resource));
  }
  annotateItemRefSources(diagnostics);
  return diagnostics;
}
