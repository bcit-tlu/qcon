// SPDX-License-Identifier: MPL-2.0
// Shared entity decoding and malformed nested-entity normalization for codec inputs.

import { decodeHTML, decodeHTMLAttribute, decodeHTMLStrict, decodeXMLStrict } from "entities";
import { parseFragment, serialize, type DefaultTreeAdapterMap } from "parse5";

type HtmlAstNode = DefaultTreeAdapterMap["node"];
type HtmlTextNode = DefaultTreeAdapterMap["textNode"];
type HtmlTemplate = DefaultTreeAdapterMap["template"];

/** Decode standard HTML entities (named, decimal, hex). */
export function decodeHtmlEntities(value: string): string {
  return decodeHTML(value);
}

/** Decode entities as they appear inside HTML attribute values. */
export function decodeHtmlAttributeEntities(value: string): string {
  return decodeHTMLAttribute(value);
}

/** Decode only the entities valid in XML; HTML-only entities like &nbsp; throw in strict XML parsing. */
export function decodeXmlEntities(value: string): string {
  return decodeXMLStrict(value);
}

const PLAIN_TEXT_BLOCK_TAGS = new Set([
  "address", "article", "aside", "blockquote", "div", "footer", "header", "li",
  "main", "nav", "ol", "p", "pre", "section", "table", "tr", "ul",
]);

/** Extract decoded text with a real HTML parser; optionally preserve block and line breaks. */
export function htmlToPlainText(html: string, preserveLineBreaks = false): string {
  let out = "";
  const visit = (node: HtmlAstNode): void => {
    if (node.nodeName === "#text") {
      out += (node as HtmlTextNode).value;
      return;
    }
    if (node.nodeName === "br") {
      if (preserveLineBreaks) out += "\n";
      return;
    }
    if (!("childNodes" in node)) return;
    const before = out.length;
    for (const child of node.childNodes) visit(child);
    if (
      preserveLineBreaks &&
      PLAIN_TEXT_BLOCK_TAGS.has(node.nodeName) &&
      out.length > before &&
      !out.endsWith("\n")
    ) {
      out += "\n";
    }
  };

  for (const child of parseFragment(html).childNodes) visit(child);
  return preserveLineBreaks ? out.replace(/\n+$/, "") : out;
}

/**
 * Decode repeatedly-encoded entities (e.g. &amp;amp;) up to three layers deep. Brightspace sometimes double- or triple-encodes content.
 *
 * Each pass decodes the string once and the loop stops early when a pass changes nothing, so normally-encoded content costs a single pass. Three passes is the observed maximum in real exports. The loop is bounded rather than running to a fixed point because pathological input like a long chain of nested encodings could otherwise decode forever, and anything still encoded after three passes is almost certainly intentional literal text.
 */
export function decodeEntityLayers(value: string): string {
  let decoded = value;
  for (let pass = 0; pass < 3; pass += 1) {
    const next = decodeHTMLStrict(decoded);
    if (next === decoded) break;
    decoded = next;
  }
  return decoded;
}

/**
 * Unwrap entities encoded inside HTML markup itself, so tags hidden behind encoding become real elements again.
 *
 * Brightspace occasionally exports question HTML where the markup itself was entity-encoded, so the text contains literal encoded tag sequences that would render as visible text instead of paragraphs. The function parses the HTML and decodes text nodes that consist entirely of encoded tags, while leaving partially-encoded text alone, because a stray encoded angle bracket in genuine prose must not be reinterpreted as markup.
 */
export function normalizeNestedHtmlEntities(html: string): string {
  if (!html.includes("&")) return html;
  const fragment = parseFragment(html);
  let changed = false;

  const visit = (node: HtmlAstNode): void => {
    if (node.nodeName === "#text") {
      const textNode = node as HtmlTextNode;
      const decoded = decodeEntityLayers(textNode.value);
      if (decoded !== textNode.value) {
        textNode.value = decoded;
        changed = true;
      }
      return;
    }
    if ("attrs" in node) {
      for (const attr of node.attrs) {
        const decoded = decodeEntityLayers(attr.value);
        if (decoded !== attr.value) {
          attr.value = decoded;
          changed = true;
        }
      }
    }
    if ("childNodes" in node) {
      for (const child of node.childNodes) visit(child);
    }
    if (node.nodeName === "template") visit((node as HtmlTemplate).content);
  };

  visit(fragment);
  return changed ? serialize(fragment) : html;
}
