// SPDX-License-Identifier: MPL-2.0
// OOXML writer: canonical model -> .docx.
//
// Emits the authoring format described in the qcon guide so that output round-trips through interpret.ts and is editable in Word:
//   - Heading 1 library title
//   - questions = level-0 decimal list items
//   - answers  = level-1 lowerLetter items of the same list, "*" marks correct
//   - #section / /section markers around titled sections
//   - @feedback:, @hint:, Points: header lines as plain paragraphs

import JSZip from "jszip";
import { parseFragment, serializeOuter, type DefaultTreeAdapterMap } from "parse5";
import type { Library, Question, Section } from "../../model/types.js";
import { mathmlToOmml } from "./omml.js";

const escapeXml = (s: string) =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");


// Convert block-bearing field HTML to inline runs while preserving formatting, images, and visual line boundaries. Plain marker prefixes are added by callers.
const INLINE_FIELD_BLOCK_TAGS = new Set([
  "p", "div", "ul", "ol", "li", "blockquote", "h1", "h2", "h3", "h4", "h5", "h6", "table",
]);

const inlineFieldHtml = (html: string) => {
  const nodes = parseFragment(html).childNodes;
  let out = "";
  let previousBlock = false;
  let endsWithBreak = false;
  for (const node of nodes) {
    // Pretty-printed HTML uses newline-only text nodes as indentation; browsers collapse those outside inline flow.
    if (
      node.nodeName === "#text" &&
      (node as HtmlTextNode).value.trim() === "" &&
      (node as HtmlTextNode).value.includes("\n")
    ) {
      continue;
    }

    const isBlock = INLINE_FIELD_BLOCK_TAGS.has(node.nodeName);
    // A block boundary is a line break both before the block and after it. Top-level siblings otherwise concatenate in inline context.
    if (out !== "" && !endsWithBreak && (isBlock || previousBlock)) out += "<br>";
    out += node.nodeName === "p" ? innerHtml(node) : serializeOuter(node);
    previousBlock = isBlock;
    endsWithBreak = node.nodeName === "br";
  }
  return out;
};

const EXT_BY_MIME: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/svg+xml": "svg",
  "image/webp": "webp",
};

function hasElementDescendant(node: HtmlAstNode, name: string): boolean {
  return "childNodes" in node && node.childNodes.some(
    (child) => child.nodeName === name || hasElementDescendant(child, name),
  );
}

/** split html into paragraph-sized chunks (inner html, no <p> wrapper) */
function toParagraphs(html: string): string[] {
  const paragraphs: string[] = [];
  let inlineParts: string[] = [];
  const flushInline = (): void => {
    const value = inlineParts.join("");
    inlineParts = [];
    if (value.trim() !== "") paragraphs.push(value);
  };
  const visit = (node: HtmlAstNode): void => {
    if (node.nodeName === "p") {
      flushInline();
      const inner = innerHtml(node);
      if (inner.trim() !== "") paragraphs.push(inner);
      return;
    }
    if (hasElementDescendant(node, "p") && "childNodes" in node) {
      for (const child of node.childNodes) visit(child);
      return;
    }
    inlineParts.push(serializeOuter(node));
  };

  for (const node of parseFragment(html).childNodes) visit(node);
  flushInline();
  return paragraphs.length > 0 ? paragraphs : [""];
}

interface PendingImage {
  rid: string;
  filename: string;
  mime: string;
  base64: string;
}

interface ResolvedImage {
  rid: string;
  cx: number;
  cy: number;
}

// Per-export state: the array key keeps concurrent exports isolated without retaining payloads.
const imageCacheByExport = new WeakMap<PendingImage[], Map<string, ResolvedImage>>();
const drawingIdsByExport = new WeakMap<PendingImage[], number>();

function nextDrawingId(images: PendingImage[]): number {
  const id = (drawingIdsByExport.get(images) ?? 0) + 1;
  drawingIdsByExport.set(images, id);
  return id;
}

const BASE64_CHUNK_BYTES = 3072;
const BASE64_CHUNK_CHARS = (BASE64_CHUNK_BYTES / 3) * 4;

/** Incremental base64 access keeps dimension probing bounded for large images. */
class Base64Reader {
  readonly length: number;
  private readonly normalized: string;
  private chunkStart = -1;
  private chunk = "";

  constructor(value: string) {
    this.normalized = /\s/.test(value) ? value.replace(/\s+/g, "") : value;
    const padding = this.normalized.endsWith("==") ? 2 : this.normalized.endsWith("=") ? 1 : 0;
    this.length = Math.max(0, Math.floor((this.normalized.length * 3) / 4) - padding);
  }

  byteAt(index: number): number {
    if (index < 0 || index >= this.length) return Number.NaN;
    const start = Math.floor(index / BASE64_CHUNK_BYTES) * BASE64_CHUNK_BYTES;
    if (start !== this.chunkStart) {
      const charStart = (start / 3) * 4;
      this.chunk = atob(this.normalized.slice(charStart, charStart + BASE64_CHUNK_CHARS));
      this.chunkStart = start;
    }
    return this.chunk.charCodeAt(index - start);
  }
}

/** Decode image dimensions from base64-encoded PNG/JPEG/GIF data. */
function imageSize(base64: string, mime: string): { cx: number; cy: number } {
  const EMU_PER_PX = 914400 / 96; // 96 dpi
  const fallback = { cx: 2743200, cy: 1828800 }; // 3" x 2"
  try {
    const bin = new Base64Reader(base64);
    if (mime === "image/png") {
      const w = (bin.byteAt(16) << 24) | (bin.byteAt(17) << 16) | (bin.byteAt(18) << 8) | bin.byteAt(19);
      const h = (bin.byteAt(20) << 24) | (bin.byteAt(21) << 16) | (bin.byteAt(22) << 8) | bin.byteAt(23);
      return { cx: w * EMU_PER_PX, cy: h * EMU_PER_PX };
    }
    if (mime === "image/jpeg") {
      let i = 2;
      while (i < bin.length) {
        if (bin.byteAt(i) !== 0xff) { i++; continue; }
        const marker = bin.byteAt(i + 1);
        if (marker >= 0xc0 && marker <= 0xc2) {
          const h = (bin.byteAt(i + 5) << 8) | bin.byteAt(i + 6);
          const w = (bin.byteAt(i + 7) << 8) | bin.byteAt(i + 8);
          return { cx: w * EMU_PER_PX, cy: h * EMU_PER_PX };
        }
        i += 2 + ((bin.byteAt(i + 2) << 8) | bin.byteAt(i + 3));
      }
    }
    if (mime === "image/gif") {
      const w = bin.byteAt(6) | (bin.byteAt(7) << 8);
      const h = bin.byteAt(8) | (bin.byteAt(9) << 8);
      return { cx: w * EMU_PER_PX, cy: h * EMU_PER_PX };
    }
  } catch { /* fall through */ }
  return fallback;
}

function resolveImage(mime: string, base64: string, images: PendingImage[]): ResolvedImage {
  let cache = imageCacheByExport.get(images);
  if (!cache) {
    cache = new Map();
    imageCacheByExport.set(images, cache);
  }
  const key = `${mime}\0${base64}`;
  const existing = cache.get(key);
  if (existing) return existing;

  const ext = EXT_BY_MIME[mime] ?? "png";
  const rid = `rIdImg${images.length + 1}`;
  images.push({
    rid,
    filename: `media/image${images.length + 1}.${ext}`,
    mime,
    base64,
  });
  const { cx, cy } = imageSize(base64, mime);
  const resolved = { rid, cx, cy };
  cache.set(key, resolved);
  return resolved;
}

type HtmlAstNode = DefaultTreeAdapterMap["node"];
type HtmlTextNode = DefaultTreeAdapterMap["textNode"];

function attr(node: HtmlAstNode, name: string): string | undefined {
  return "attrs" in node ? node.attrs.find((a) => a.name === name)?.value : undefined;
}

function innerHtml(node: HtmlAstNode): string {
  return "childNodes" in node ? node.childNodes.map((child) => serializeOuter(child)).join("") : "";
}

/** Inline text formatting properties carried through the html walk, emitted in OOXML schema order. */
interface RunFormat {
  b?: boolean;
  i?: boolean;
  u?: boolean;
  strike?: boolean;
  sup?: boolean;
  sub?: boolean;
  /** Text color as RRGGBB. Only chromatic colors are kept; black and grays are the document default anyway. */
  color?: string;
}

/** True when a RRGGBB color is black, white, or a shade of gray (channels within a small tolerance). */
export function isGrayscale(hex: string): boolean {
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
  return Math.max(r, g, b) - Math.min(r, g, b) <= 16;
}

/** Parse a css color into RRGGBB; returns undefined for colors we cannot resolve. */
export function cssColorToHex(value: string): string | undefined {
  const v = value.trim().toLowerCase();
  const NAMED: Record<string, string> = {
    black: "000000", white: "FFFFFF", red: "FF0000", green: "008000", blue: "0000FF",
    yellow: "FFFF00", orange: "FFA500", purple: "800080", gray: "808080", grey: "808080",
    silver: "C0C0C0", maroon: "800000", navy: "000080", teal: "008080", aqua: "00FFFF",
    cyan: "00FFFF", magenta: "FF00FF", fuchsia: "FF00FF", lime: "00FF00", olive: "808000",
    lightgray: "D3D3D3", lightgrey: "D3D3D3", darkgray: "A9A9A9", darkgrey: "A9A9A9",
    pink: "FFC0CB", brown: "A52A2A", gold: "FFD700", beige: "F5F5DC", ivory: "FFFFF0",
  };
  if (NAMED[v]) return NAMED[v];
  const hex = v.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/);
  if (hex) {
    const h = hex[1]!;
    return (h.length === 3 ? h.split("").map((c) => c + c).join("") : h).toUpperCase();
  }
  const rgb = v.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
  if (rgb) {
    return rgb.slice(1, 4).map((n) => Math.min(255, Number(n)).toString(16).padStart(2, "0")).join("").toUpperCase();
  }
  return undefined;
}

/**
 * Render inline html to <w:r> runs; images become drawing refs, <math> becomes m:oMath.
 *
 * Formatting is tracked as a set of properties rather than concatenated XML because the order of elements inside <w:rPr> is fixed by the OOXML schema (bold before italic before strike before underline before vertAlign).
 * Concatenating in nesting order produces invalid sequences like underline-before-bold whenever the source html nests formatting the other way around, and Word silently drops properties from invalid run properties.
 * Style attributes are parsed as well, since pasted content often carries font-weight/ font-style/ text-decoration instead of semantic tags.
 * Block-level elements (p, div, li) are separated by line breaks in inline context, and list items gain bullets or numbers, because both would otherwise collapse into one continuous run of text.
 */
function htmlToRuns(html: string, images: PendingImage[], initialFmt: RunFormat = {}): string {
  const PROP_TAGS: Record<string, keyof RunFormat> = {
    strong: "b",
    b: "b",
    em: "i",
    i: "i",
    u: "u",
    ins: "u",
    s: "strike",
    strike: "strike",
    del: "strike",
    sup: "sup",
    sub: "sub",
    // headings render bold in browsers; approximate as bold runs in inline context
    h1: "b",
    h2: "b",
    h3: "b",
    h4: "b",
    h5: "b",
    h6: "b",
  };

  // Tags whose content is block-level: separated by line breaks when they appear in inline context.
  const BLOCK_TAGS = new Set([
    "p", "div", "ul", "ol", "blockquote", "h1", "h2", "h3", "h4", "h5", "h6", "table", "li",
  ]);

  const rprXml = (fmt: RunFormat): string => {
    // emission order is fixed by the OOXML schema; do not reorder
    let s = "";
    if (fmt.b) s += "<w:b/>";
    if (fmt.i) s += "<w:i/>";
    if (fmt.strike) s += "<w:strike/>";
    if (fmt.color) s += `<w:color w:val="${fmt.color}"/>`;
    if (fmt.u) s += `<w:u w:val="single"/>`;
    if (fmt.sup) s += `<w:vertAlign w:val="superscript"/>`;
    if (fmt.sub) s += `<w:vertAlign w:val="subscript"/>`;
    return s;
  };

  const fmtFromStyle = (style: string): Partial<RunFormat> => {
    const out: Partial<RunFormat> = {};
    if (/font-weight\s*:\s*(bold|bolder|[6-9]\d\d)/i.test(style)) out.b = true;
    if (/font-style\s*:\s*(italic|oblique)/i.test(style)) out.i = true;
    if (/text-decoration(-line)?\s*:\s*[^;]*underline/i.test(style)) out.u = true;
    if (/text-decoration(-line)?\s*:\s*[^;]*line-through/i.test(style)) out.strike = true;
    const color = style.match(/(?:^|;)\s*color\s*:\s*([^;]+)/i);
    if (color) {
      const hex = cssColorToHex(color[1]!);
      // skip black and shades of gray: they are the default text color, emitting them adds noise
      if (hex && !isGrayscale(hex)) out.color = hex;
    }
    return out;
  };

  const runOpen = (fmt: RunFormat): string => {
    const props = rprXml(fmt);
    return `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ""}`;
  };

  const textRun = (text: string, fmt: RunFormat): string =>
    text === "" ? "" : `${runOpen(fmt)}<w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r>`;

  const breakRun = (): string => `<w:r><w:br/></w:r>`;

  const imageRun = (mime: string, base64: string): string => {
    const { rid, cx, cy } = resolveImage(mime, base64, images);
    // wp:docPr is required by the OOXML schema; ids must be unique per drawing, not per image binary.
    const drawingId = nextDrawingId(images);
    return (
      `<w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">` +
      `<wp:extent cx="${Math.round(cx)}" cy="${Math.round(cy)}"/>` +
      `<wp:docPr id="${drawingId}" name="Picture ${drawingId}"/>` +
      `<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">` +
      `<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
      `<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
      `<pic:nvPicPr><pic:cNvPr id="0" name="image"/><pic:cNvPicPr/></pic:nvPicPr>` +
      `<pic:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
      `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${Math.round(cx)}" cy="${Math.round(cy)}"/></a:xfrm>` +
      `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>` +
      `</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`
    );
  };

  // Whitespace-only text is layout indentation noise when it sits outside paragraph-ish inline context and contains a newline; browsers collapse it away in block context just the same.
  const isNoiseWhitespace = (node: HtmlAstNode): boolean => {
    if (node.nodeName !== "#text") return false;
    const value = (node as HtmlTextNode).value;
    if (value.trim() !== "" || !value.includes("\n")) return false;
    const parent = (node as { parentNode?: HtmlAstNode }).parentNode;
    return !parent || (parent.nodeName !== "p" && parent.nodeName !== "li");
  };

  const hasVisibleContent = (node: HtmlAstNode): boolean => {
    if (node.nodeName === "#text") return (node as HtmlTextNode).value.trim() !== "";
    if (["img", "math", "br"].includes(node.nodeName)) return true;
    return "childNodes" in node && node.childNodes.some(hasVisibleContent);
  };

  const deriveFmt = (node: HtmlAstNode, fmt: RunFormat): RunFormat => {
    const prop = PROP_TAGS[node.nodeName];
    const style = attr(node, "style");
    const styled = style ? fmtFromStyle(style) : {};
    // legacy <font color> attribute; same grayscale filter as style-based colors
    const fontColor = attr(node, "color");
    const legacyColor = fontColor ? cssColorToHex(fontColor) : undefined;
    return {
      ...fmt,
      ...styled,
      ...(prop ? { [prop]: true } : {}),
      ...(legacyColor && !isGrayscale(legacyColor) ? { color: legacyColor } : {}),
    };
  };

  const walkChildren = (children: HtmlAstNode[], fmt: RunFormat, orderedList = false): string => {
    let out = "";
    let liIndex = 0;
    let previousBlock = false;
    for (const child of children) {
      const childBlock = BLOCK_TAGS.has(child.nodeName);
      // Both sides of a block boundary are visual line boundaries: before a block after inline content, and before inline content after a block.
      if (
        hasVisibleContent(child) &&
        child.nodeName !== "br" &&
        out !== "" &&
        !out.endsWith("<w:br/></w:r>") &&
        (childBlock || previousBlock)
      ) {
        out += breakRun();
      }

      let rendered: string;
      if (child.nodeName === "li") {
        liIndex += 1;
        const marker = orderedList ? `${liIndex}. ` : "\u2022 ";
        rendered = textRun(marker, fmt) + walk(child, fmt);
      } else {
        rendered = walk(child, fmt);
      }
      out += rendered;
      if (rendered !== "") previousBlock = childBlock;
    }
    return out;
  };

  const walk = (node: HtmlAstNode, fmt: RunFormat): string => {
    if (node.nodeName === "#text") {
      if (isNoiseWhitespace(node)) return "";
      return textRun((node as HtmlTextNode).value, fmt);
    }

    if (node.nodeName === "math") return mathmlToOmml(serializeOuter(node));
    if (node.nodeName === "br") return `${runOpen(fmt)}<w:br/></w:r>`;
    if (node.nodeName === "img") {
      const dataUri = attr(node, "src")?.match(/^data:([^;,]+);base64,([\s\S]+)$/i);
      return dataUri ? imageRun(dataUri[1]!, dataUri[2]!) : "";
    }

    const childFmt = deriveFmt(node, fmt);
    if (!("childNodes" in node)) return "";
    return walkChildren(node.childNodes, childFmt, node.nodeName === "ol");
  };

  return walkChildren(parseFragment(html).childNodes, { ...initialFmt });
}


/** Split html into inline segments and <table> segments, in document order. */
function splitBlocks(html: string): { type: "p" | "tbl"; html: string }[] {
  const segments: { type: "p" | "tbl"; html: string }[] = [];
  let inlineParts: string[] = [];
  const flushInline = (): void => {
    const value = inlineParts.join("");
    inlineParts = [];
    if (value !== "") segments.push({ type: "p", html: value });
  };
  const visit = (node: HtmlAstNode): void => {
    if (node.nodeName === "table") {
      flushInline();
      segments.push({ type: "tbl", html: serializeOuter(node) });
      return;
    }
    if (hasElementDescendant(node, "table") && "childNodes" in node) {
      for (const child of node.childNodes) visit(child);
      return;
    }
    inlineParts.push(serializeOuter(node));
  };

  for (const node of parseFragment(html).childNodes) visit(node);
  flushInline();
  return segments;
}

/** Render a <table> html fragment to w:tbl with simple single-line borders. */
function tblXml(html: string, images: PendingImage[]): string {
  const rows: HtmlAstNode[] = [];
  const collectRows = (node: HtmlAstNode, insideOuterTable = false): void => {
    if (insideOuterTable && node.nodeName === "table") return; // nested tables belong to their cell content
    if (node.nodeName === "tr") {
      rows.push(node);
      return;
    }
    const childInsideTable = insideOuterTable || node.nodeName === "table";
    if ("childNodes" in node) for (const child of node.childNodes) collectRows(child, childInsideTable);
  };
  collectRows(parseFragment(html));

  const body = rows
    .map((row) => {
      const tcs = ("childNodes" in row ? row.childNodes : [])
        .filter((cell) => cell.nodeName === "td" || cell.nodeName === "th")
        .map((cell) => `<w:tc><w:p>${htmlToRuns(inlineFieldHtml(innerHtml(cell)), images, cell.nodeName === "th" ? { b: true } : {})}</w:p></w:tc>`)
        .join("");
      return `<w:tr>${tcs}</w:tr>`;
    })
    .join("");
  return (
    `<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/>` +
    `<w:tblBorders><w:top w:val="single" w:sz="4"/><w:left w:val="single" w:sz="4"/>` +
    `<w:bottom w:val="single" w:sz="4"/><w:right w:val="single" w:sz="4"/>` +
    `<w:insideH w:val="single" w:sz="4"/><w:insideV w:val="single" w:sz="4"/></w:tblBorders>` +
    `</w:tblPr>${body}</w:tbl>`
  );
}

interface PProps {
  style?: string;
  ilvl?: number;
  numId?: number;
}

function para(html: string, images: PendingImage[], props: PProps = {}): string {
  let pPr = "";
  if (props.style || props.numId !== undefined) {
    pPr =
      "<w:pPr>" +
      (props.style ? `<w:pStyle w:val="${props.style}"/>` : "") +
      (props.numId !== undefined
        ? `<w:numPr><w:ilvl w:val="${props.ilvl ?? 0}"/><w:numId w:val="${props.numId}"/></w:numPr>`
        : "") +
      "</w:pPr>";
  }
  return `<w:p>${pPr}${htmlToRuns(html, images)}</w:p>`;
}

const NUM_ID = 1;

function writeQuestion(q: Question, images: PendingImage[]): string {
  let out = "";
  // header params precede the numbered item (guide format)
  if (q.title) out += para(`Title: ${escapeXml(q.title)}`, images);
  if (q.points !== undefined && q.points !== 1) out += para(`Points: ${q.points}`, images);
  if ((q.kind === "MC" || q.kind === "MS") && q.randomize !== undefined)
    out += para(`Randomize: ${q.randomize ? "yes" : "no"}`, images);
  // WR stems often contain A)/B) subparts; without a declaration reimport mistakes them for unmarked answer options.
  if (q.kind === "WR") out += para("Type: WR", images);
  if (q.kind === "MAT") {
    // bare choice lines (no correct match) break pair auto-detection, and the guide requires the explicit type for distractors — declare it when either is present
    const usedIds = new Set(q.choices.flatMap((c) => c.correctMatchIds));
    const needsDeclaredType =
      q.choices.some((c) => c.correctMatchIds.length === 0) ||
      q.matches.some((m) => !usedIds.has(m.id));
    if (needsDeclaredType) out += para("Type: MAT", images);
  }

  if (q.kind === "FIB") {
    // blanks are inline markers in the numbered question paragraph; text parts are mid-sentence fragments, so drop their <p> wrappers
    const joined = q.parts
      .map((p) =>
        p.part === "text"
          ? inlineFieldHtml(p.html)
          : `[${p.answers.join(", ")}]`,
      )
      .join("");
    out += para(joined, images, { numId: NUM_ID, ilvl: 0 });
  } else {
    // question text may interleave paragraphs and tables; only the first paragraph is numbered
    let numbered = false;
    for (const seg of splitBlocks(q.text)) {
      if (seg.type === "tbl") {
        out += tblXml(seg.html, images);
        continue;
      }
      for (const p of toParagraphs(seg.html)) {
        out += para(p, images, numbered ? {} : { numId: NUM_ID, ilvl: 0 });
        numbered = true;
      }
    }
    if (!numbered) out += para("", images, { numId: NUM_ID, ilvl: 0 });
  }

  if (q.hint) out += para(`@hint: ${inlineFieldHtml(q.hint)}`, images);
  if (q.feedback) out += para(`@feedback: ${inlineFieldHtml(q.feedback)}`, images);

  switch (q.kind) {
    case "MC":
      for (const a of q.answers) {
        out += para((a.weight === 100 ? "*" : "") + inlineFieldHtml(a.html), images, {
          numId: NUM_ID,
          ilvl: 1,
        });
        if (a.feedback) out += para(`@feedback: ${inlineFieldHtml(a.feedback)}`, images);
      }
      break;
    case "MS":
      for (const a of q.answers) {
        out += para((a.isCorrect ? "*" : "") + inlineFieldHtml(a.html), images, {
          numId: NUM_ID,
          ilvl: 1,
        });
        if (a.feedback) out += para(`@feedback: ${inlineFieldHtml(a.feedback)}`, images);
      }
      break;
    case "TF":
      out += para(q.trueWeight === 100 ? "*True" : "True", images, {
        numId: NUM_ID,
        ilvl: 1,
      });
      if (q.trueFeedback) out += para(`@feedback: ${inlineFieldHtml(q.trueFeedback)}`, images);
      out += para(q.falseWeight === 100 ? "*False" : "False", images, {
        numId: NUM_ID,
        ilvl: 1,
      });
      if (q.falseFeedback) out += para(`@feedback: ${inlineFieldHtml(q.falseFeedback)}`, images);
      break;
    case "FIB":
      // nothing more: the numbered paragraph already carries [blank] markers
      break;
    case "MAT": {
      for (const choice of q.choices) {
        const correct = choice.correctMatchIds
          .map((id) => q.matches.find((m) => m.id === id))
          .filter((m): m is NonNullable<typeof m> => m !== undefined);
        if (correct.length === 0) {
          // a choice with no correct match: bare line, no delimiter
          out += para(inlineFieldHtml(choice.html), images, { numId: NUM_ID, ilvl: 1 });
        }
        for (const match of correct) {
          out += para(`${inlineFieldHtml(choice.html)} = ${inlineFieldHtml(match.html)}`, images, {
            numId: NUM_ID,
            ilvl: 1,
          });
        }
      }
      // unused distractor matches: `match =` with empty right side (guide-extended form)
      const usedIds = new Set(q.choices.flatMap((c) => c.correctMatchIds));
      for (const match of q.matches.filter((m) => !usedIds.has(m.id))) {
        out += para(`${inlineFieldHtml(match.html)} =`, images, { numId: NUM_ID, ilvl: 1 });
      }
      break;
    }
    case "ORD":
      for (const item of q.items) {
        out += para(inlineFieldHtml(item.html), images, { numId: NUM_ID, ilvl: 1 });
        if (item.feedback) out += para(`@feedback: ${inlineFieldHtml(item.feedback)}`, images);
      }
      break;
    case "WR":
      if (q.initialText) out += para(`Initial Text: ${inlineFieldHtml(q.initialText)}`, images);
      if (q.answerKey) out += para(`Correct Answer: ${inlineFieldHtml(q.answerKey)}`, images);
      break;
  }
  return out;
}

function writeSection(section: Section, images: PendingImage[]): string {
  let out = "";
  const titled = section.title !== "";
  if (titled) out += para("#section", images) + para(section.title, images);
  if (section.text) {
    for (const seg of splitBlocks(section.text)) {
      if (seg.type === "tbl") out += tblXml(seg.html, images);
      else for (const p of toParagraphs(seg.html)) out += para(p, images);
    }
  }
  for (const q of section.questions) out += writeQuestion(q, images);
  if (titled) out += para("/section", images);
  return out;
}

function documentXml(library: Library, images: PendingImage[]): string {
  const body =
    para(escapeXml(library.title), images, { style: "Heading1" }) +
    library.sections.map((s) => writeSection(s, images)).join("");
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ` +
    `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ` +
    `xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math">` +
    `<w:body>${body}<w:sectPr/></w:body></w:document>`
  );
}

const NUMBERING_XML =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
  `<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
  `<w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/>` +
  `<w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/>` +
  `<w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl>` +
  `<w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="lowerLetter"/><w:lvlText w:val="%2."/>` +
  `<w:pPr><w:ind w:left="1440" w:hanging="360"/></w:pPr></w:lvl>` +
  `</w:abstractNum><w:num w:numId="${NUM_ID}"><w:abstractNumId w:val="0"/></w:num></w:numbering>`;

const STYLES_XML =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
  `<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
  `<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>` +
  `<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/>` +
  `<w:basedOn w:val="Normal"/><w:uiPriority w:val="9"/><w:qFormat/>` +
  `<w:pPr><w:outlineLvl w:val="0"/></w:pPr>` +
  `<w:rPr><w:b/><w:sz w:val="32"/><w:szCs w:val="32"/></w:rPr></w:style>` +
  `</w:styles>`;

function contentTypesXml(images: PendingImage[]): string {
  const exts = [...new Set(images.map((i) => i.filename.split(".").pop()!))];
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    exts
      .map((ext) => {
        const mime =
          Object.entries(EXT_BY_MIME).find(([, e]) => e === ext)?.[0] ?? "image/png";
        return `<Default Extension="${ext}" ContentType="${mime}"/>`;
      })
      .join("") +
    `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>` +
    `<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>` +
    `<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>` +
    `</Types>`
  );
}

const ROOT_RELS =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
  `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
  `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>` +
  `</Relationships>`;

function documentRelsXml(images: PendingImage[]): string {
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rIdNum" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>` +
    `<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
    images
      .map(
        (i) =>
          `<Relationship Id="${i.rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${i.filename}"/>`,
      )
      .join("") +
    `</Relationships>`
  );
}

/** Write the model to a .docx (Uint8Array; caller decides how to save it). */
export async function writeDocx(library: Library): Promise<Uint8Array> {
  const images: PendingImage[] = [];
  const body = documentXml(library, images);

  const zip = new JSZip();
  zip.file("[Content_Types].xml", contentTypesXml(images));
  zip.file("_rels/.rels", ROOT_RELS);
  zip.file("word/document.xml", body);
  zip.file("word/numbering.xml", NUMBERING_XML);
  zip.file("word/styles.xml", STYLES_XML);
  zip.file("word/_rels/document.xml.rels", documentRelsXml(images));
  for (const img of images) {
    zip.file(`word/${img.filename}`, img.base64, { base64: true });
  }
  return zip.generateAsync({ type: "uint8array" });
}
