// SPDX-License-Identifier: MPL-2.0
// Shared content check for model fields and editor placeholders.

import { parseFragment, type DefaultTreeAdapterMap } from "parse5";

type HtmlAstNode = DefaultTreeAdapterMap["node"];
type HtmlTextNode = DefaultTreeAdapterMap["textNode"];

function nodeHasContent(node: HtmlAstNode): boolean {
  if (node.nodeName === "#text") return (node as HtmlTextNode).value.trim().length > 0;
  if (node.nodeName === "img") return true;
  return "childNodes" in node && node.childNodes.some(nodeHasContent);
}

/** True when HTML contains visible text or an image; markup alone is not content. */
export function hasHtmlContent(html: string | undefined): boolean {
  return !!html && parseFragment(html).childNodes.some(nodeHasContent);
}
