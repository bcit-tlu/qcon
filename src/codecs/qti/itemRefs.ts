// SPDX-License-Identifier: MPL-2.0
// Exact QTI itemref resolution using question XML fragments elsewhere in the course package.

import type {
  BrightspaceCoursePackage,
  CoursePackageResource,
} from "./coursePackage.js";
import { decodeXmlEntities } from "../htmlEntities.js";

/** Outcome of reference resolution: the rewritten quiz XML, which references resolved to which resource, and any warnings. */
export interface ItemRefResolutionResult {
  xml: string;
  resolved: { reference: string; sourceResourceId: string }[];
  scanWarnings: string[];
}

interface IndexedItem {
  xml: string;
  resourceId: string;
}

// matches the whole itemref element: self-closed, empty, or carrying d2l child elements (points/difficulty/etc.); lazy attr scan keeps "/>" matching correct
const ITEMREF_TAG = /<\s*(?:[\w.-]+:)?itemref\b[^>]*?(?:\/>|>[\s\S]*?<\s*\/\s*(?:[\w.-]+:)?itemref\s*>)/gi;
const ITEM_FRAGMENT = /<\s*(?:[\w.-]+:)?item\b[\s\S]*?<\s*\/\s*(?:[\w.-]+:)?item\s*>/gi;

function xmlAttributes(tag: string): Map<string, string> {
  const attrs = new Map<string, string>();
  for (const match of tag.matchAll(/([\w:.-]+)\s*=\s*(["'])([\s\S]*?)\2/g)) {
    attrs.set(match[1]!, decodeXmlEntities(match[3]!));
  }
  return attrs;
}

function itemRefKey(itemrefXml: string): string | undefined {
  const attrs = xmlAttributes(itemrefXml);
  return attrs.get("linkrefid") ?? attrs.get("ident");
}

/** Apply the quiz-specific point value instead of the question library's default qmd_weighting. */
function applyItemRefPoints(itemXml: string, itemrefXml: string): string {
  const pointsXml = itemrefXml.match(/<\s*(?:[\w.-]+:)?points\b[^>]*>([\s\S]*?)<\s*\/\s*(?:[\w.-]+:)?points\s*>/i)?.[1];
  const points = pointsXml === undefined ? undefined : Number(decodeXmlEntities(pointsXml).trim());
  if (points === undefined || !Number.isFinite(points)) return itemXml;
  return itemXml.replace(
    /(<\s*(?:[\w.-]+:)?qti_metadatafield\b[^>]*>[\s\S]*?<\s*(?:[\w.-]+:)?fieldlabel\b[^>]*>\s*qmd_weighting\s*<\s*\/\s*(?:[\w.-]+:)?fieldlabel\s*>[\s\S]*?<\s*(?:[\w.-]+:)?fieldentry\b[^>]*>)([\s\S]*?)(<\s*\/\s*(?:[\w.-]+:)?fieldentry\s*>[\s\S]*?<\s*\/\s*(?:[\w.-]+:)?qti_metadatafield\s*>)/i,
    (_, open: string, _oldValue: string, close: string) => `${open}${points}${close}`,
  );
}

function itemIdentityKeys(itemXml: string): string[] {
  const openTag = itemXml.match(/<\s*(?:[\w.-]+:)?item\b[^>]*>/i)?.[0] ?? "";
  const attrs = xmlAttributes(openTag);
  const keys = [attrs.get("ident"), attrs.get("label")].filter((v): v is string => Boolean(v));
  for (const [name, value] of attrs) {
    if (name !== "id" && name.endsWith(":id") && value) keys.push(value);
  }
  return [...new Set(keys)];
}

function indexMatchingItems(
  xml: string,
  resourceId: string,
  needed: ReadonlySet<string>,
  index: Map<string, IndexedItem>,
  ambiguous: Set<string>,
): void {
  for (const match of xml.matchAll(new RegExp(ITEM_FRAGMENT.source, "gi"))) {
    const itemXml = match[0];
    for (const key of itemIdentityKeys(itemXml)) {
      if (!needed.has(key)) continue;
      const existing = index.get(key);
      if (!existing) {
        index.set(key, { xml: itemXml, resourceId });
      } else if (existing.xml !== itemXml || existing.resourceId !== resourceId) {
        ambiguous.add(key);
      }
    }
  }
}

/**
 * Replace exact item references with the referenced item XML, preserving document order.
 *
 * The resolution works on raw XML strings rather than the parsed object model because referenced items must be spliced back into the quiz XML byte-for-byte for the normal reader to parse afterwards.
 * References are keyed by their linkrefid or ident attribute, and questions are indexed by every identity key they carry (ident, label, and the Brightspace d2l namespaced id), since real exports are inconsistent about which key a reference uses.
 * Brightspace stores quiz-specific scores on the item reference, so those override the referenced question's library-default qmd_weighting before parsing.
 *
 * Scanning happens lazily and in priority order: the quiz itself first (inline questions can satisfy references), then question libraries, then other quizzes, stopping as soon as every needed key is found.
 * Question libraries come before quizzes because copy-forward quizzes frequently reference questions that only exist inline in an earlier quiz, and the library is the more authoritative source when both match.
 * When two fragments match the same key the first exact match wins and a warning is recorded.
 * Only resources are read when the quiz contains references; matched fragments are the only question XML retained.
 */
export async function resolveQuizItemReferences(
  pkg: BrightspaceCoursePackage,
  quizResource: CoursePackageResource,
  quizXml: string,
): Promise<ItemRefResolutionResult> {
  const referenceTags = [...quizXml.matchAll(new RegExp(ITEMREF_TAG.source, "gi"))].map((m) => m[0]);
  const referenceKeys = referenceTags
    .map(itemRefKey)
    .filter((key): key is string => Boolean(key));
  const needed = new Set(referenceKeys);
  const scanWarnings: string[] = [];
  if (needed.size === 0) {
    return {
      xml: quizXml,
      resolved: [],
      scanWarnings: referenceTags.length > 0 ? ["Item references had no resolvable linkrefid or ident."] : [],
    };
  }

  const index = new Map<string, IndexedItem>();
  const ambiguous = new Set<string>();
  indexMatchingItems(quizXml, quizResource.id, needed, index, ambiguous);

  const resources = pkg.listResources();
  const scanOrder = [
    ...resources.filter((r) => r.id !== quizResource.id && r.kind === "question-library"),
    ...resources.filter((r) => r.id !== quizResource.id && r.kind === "quiz"),
  ];
  for (const resource of scanOrder) {
    if ([...needed].every((key) => index.has(key))) break;
    try {
      indexMatchingItems(
        await pkg.readResourceXml(resource.id),
        resource.id,
        needed,
        index,
        ambiguous,
      );
    } catch (error) {
      scanWarnings.push(
        `Could not inspect ${resource.title}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  const resolved: ItemRefResolutionResult["resolved"] = [];
  const xml = quizXml.replace(
    new RegExp(ITEMREF_TAG.source, "gi"),
    (tag) => {
      const key = itemRefKey(tag);
      const item = key ? index.get(key) : undefined;
      if (!key || !item) return tag;
      resolved.push({ reference: key, sourceResourceId: item.resourceId });
      return applyItemRefPoints(item.xml, tag);
    },
  );

  for (const key of ambiguous) {
    scanWarnings.push(`More than one question XML fragment matched identifier ${key}; the first exact match was used.`);
  }
  return { xml, resolved, scanWarnings };
}
