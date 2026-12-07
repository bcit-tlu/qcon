// SPDX-License-Identifier: MPL-2.0
// QTI reader: questiondb.xml -> model.
// Symmetric with writer.ts - the round-trip invariant decode(encode(model)) == model is enforced by tests.

import { XMLParser } from "fast-xml-parser";
import { decodeEntityLayers, htmlToPlainText, normalizeNestedHtmlEntities } from "../htmlEntities.js";
import type { ImportWarning, Library, Question, QuestionSourceRef, Section } from "../../model/types.js";
import { newId } from "../../model/factory.js";

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  cdataPropName: "#cdata",
  parseTagValue: false,
  parseAttributeValue: false,
  // keep these as arrays even when only one child exists
  isArray: (tag) =>
    [
      "section",
      "item",
      "qti_metadatafield",
      "respcondition",
      "response_label",
      "flow_label",
      "material",
      "matimage",
      "setvar",
      "itemfeedback",
      "response_grp",
      "decvar",
    ].includes(tag),
});

type N = Record<string, any>;

const asArray = <T>(v: T | T[] | undefined): T[] =>
  v === undefined ? [] : Array.isArray(v) ? v : [v];

const text = (node: N | string | number | undefined): string => {
  if (node === undefined) return "";
  if (typeof node !== "object") return String(node);
  if ("#cdata" in node) return String(node["#cdata"]);
  if ("#text" in node) return String(node["#text"]);
  return "";
};

function escapeHtmlAttribute(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeHtmlText(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}


function optionalDimension(name: string, value: unknown): string {
  const textValue = value === undefined ? "" : String(value).trim();
  return /^\d+(?:\.\d+)?$/.test(textValue) ? ` ${name}="${textValue}"` : "";
}

function matimageHtml(image: N): string {
  const width = optionalDimension("width", image["@_width"]);
  const height = optionalDimension("height", image["@_height"]);
  const uri = image["@_uri"] === undefined ? "" : String(image["@_uri"]);
  if (uri) {
    return `<img src="${escapeHtmlAttribute(uri)}"${width}${height} />`;
  }
  if (!/^base64$/i.test(String(image["@_embedded"] ?? ""))) return "";
  const encoded = text(image).replace(/\s+/g, "");
  if (!encoded || !/^[A-Za-z0-9+/]*={0,2}$/.test(encoded)) return "";
  const mediaType = String(image["@_imagetype"] ?? image["@_imagtype"] ?? "image/png") || "image/png";
  return `<img src="data:${escapeHtmlAttribute(mediaType)};base64,${encoded}"${width}${height} />`;
}

const mattextHtml = (material: N | N[] | undefined): string =>
  asArray(material).map((m) => {
    // QTI permits repeated mattext nodes; retaining only the first drops content.
    const html = asArray(m?.mattext as N | N[]).map((mattext) => {
      const raw = text(mattext);
      return /^text\/plain$/i.test(String(mattext?.["@_texttype"] ?? ""))
        ? escapeHtmlText(decodeEntityLayers(raw)).replace(/\r?\n/g, "<br />")
        : normalizeNestedHtmlEntities(raw);
    }).join("");
    const images = asArray(m?.matimage as N[]).map(matimageHtml).join("");
    return html ? `${html}${images}` : images;
  }).join("");

function metaField(item: N, label: string): string | undefined {
  const fields = asArray(item.itemmetadata?.qtimetadata?.qti_metadatafield as N[]);
  const f = fields.find((x) => text(x.fieldlabel) === label);
  return f ? text(f.fieldentry) : undefined;
}

function questionText(flow: N): string {
  return mattextHtml(flow?.material as N | N[]);
}

function questionHint(item: N): string | undefined {
  const m = item.hint?.hintmaterial?.flow_mat?.material as N | undefined;
  const html = mattextHtml(m);
  return html || undefined;
}

function generalFeedback(item: N, qLabel: string): string | undefined {
  const fbs = asArray(item.itemfeedback as N[]);
  const fb = fbs.find((f) => f["@_ident"] === qLabel);
  if (!fb) return undefined;
  const html = mattextHtml(fb.material as N);
  return html || undefined;
}

function answerFeedbackMap(item: N): Map<string, string> {
  const map = new Map<string, string>();
  for (const fb of asArray(item.itemfeedback as N[])) {
    map.set(fb["@_ident"], mattextHtml(fb.material as N));
  }
  return map;
}

function numberedResponseFeedback(fbMap: Map<string, string>, responseIdent: string): string | undefined {
  const numbered = /^(.*)_[AO](\d+)$/.exec(responseIdent);
  return numbered ? fbMap.get(`${numbered[1]}_IF${numbered[2]}`) : undefined;
}

function feedbackForResponse(
  fbMap: Map<string, string>,
  responseIdent: string,
  cond: RespCondition | undefined,
  qIdent: string,
  index: number,
): string | undefined {
  const linked = cond?.feedbackRef ? fbMap.get(cond.feedbackRef) : undefined;
  if (linked) return linked;
  const numbered = numberedResponseFeedback(fbMap, responseIdent);
  if (numbered) return numbered;
  return fbMap.get(`${qIdent}_IF${index + 1}`) || undefined;
}

function responseExtensionText(item: N, name: string): string | undefined {
  const value = item.presentation?.flow?.response_extension?.[`d2l_2p0:${name}`];
  return value === undefined ? undefined : text(value).trim();
}

function responseExtensionNumber(item: N, name: string): number | undefined {
  const raw = responseExtensionText(item, name);
  if (raw === undefined || raw === "") return undefined;
  const value = Number(raw);
  return Number.isFinite(value) ? value : undefined;
}

function responseExtensionYes(item: N, name: string): boolean | undefined {
  const raw = responseExtensionText(item, name);
  return raw === undefined ? undefined : /^(?:yes|true|1)$/i.test(raw);
}

function integerAttribute(value: unknown): number | undefined {
  if (value === undefined) return undefined;
  const n = Number(String(value));
  return Number.isFinite(n) ? n : undefined;
}

function yesNoValue(value: unknown): boolean | undefined {
  if (value === undefined) return undefined;
  return /^(?:yes|true|1)$/i.test(text(value as N).trim());
}

interface RespCondition {
  title?: string;
  varequalRespident?: string;
  varequalText?: string;
  varequalCase?: string;
  feedbackRef?: string;
  positiveVarequalTexts: string[];
  setvars: { varname?: string; action?: string; text: string }[];
}

function findVarequal(node: unknown): N | undefined {
  if (!node || typeof node !== "object") return undefined;
  const record = node as N;
  if (record.varequal) {
    return Array.isArray(record.varequal) ? record.varequal[0] : record.varequal;
  }
  for (const value of Object.values(record)) {
    const nested = Array.isArray(value)
      ? value.map(findVarequal).find(Boolean)
      : findVarequal(value);
    if (nested) return nested;
  }
  return undefined;
}

function collectPositiveVarequals(node: unknown, negated = false, out: string[] = []): string[] {
  if (!node || typeof node !== "object") return out;
  if (Array.isArray(node)) {
    for (const value of node) collectPositiveVarequals(value, negated, out);
    return out;
  }
  for (const [key, value] of Object.entries(node as N)) {
    if (key === "varequal") {
      for (const ve of asArray(value as N[])) {
        if (!negated) out.push(text(ve));
      }
    } else if (key === "not") {
      collectPositiveVarequals(value, !negated, out);
    } else {
      collectPositiveVarequals(value, negated, out);
    }
  }
  return out;
}

function respconditions(item: N): RespCondition[] {
  return asArray(item.resprocessing?.respcondition as N[]).map((rc) => {
    const ve = findVarequal(rc.conditionvar);
    return {
      title: rc["@_title"] === undefined ? undefined : String(rc["@_title"]),
      varequalRespident: ve?.["@_respident"],
      varequalText: ve === undefined ? undefined : text(ve),
      varequalCase: ve?.["@_case"],
      feedbackRef: asArray(rc.displayfeedback as N[])[0]?.["@_linkrefid"],
      positiveVarequalTexts: collectPositiveVarequals(rc.conditionvar),
      setvars: asArray(rc.setvar as N[]).map((sv) => ({
        varname: sv["@_varname"],
        action: sv["@_action"],
        text: text(sv),
      })),
    };
  });
}

function flowLabels(item: N): { ident: string; html: string }[] {
  const lid = item.presentation?.flow?.response_lid;
  const labels: { ident: string; html: string }[] = [];
  for (const fl of asArray(lid?.render_choice?.flow_label as N[])) {
    for (const rl of asArray(fl.response_label as N[])) {
      labels.push({
        ident: rl["@_ident"],
        html: mattextHtml(rl.flow_mat?.material as N | N[]),
      });
    }
  }
  return labels;
}

function parseMcOrMs(item: N, kind: "MC" | "MS", base: Partial<Question>, ctx: ReaderCtx): Question {
  const labels = flowLabels(item);
  const conds = respconditions(item);
  const fbMap = answerFeedbackMap(item);
  const qIdent = item["@_label"] as string;
  const shuffle =
    item.presentation?.flow?.response_lid?.render_choice?.["@_shuffle"] === "yes";

  const conditions = labels.map((l) => conds.find((c) => c.varequalText === l.ident));
  const legacyCorrectIds = new Set(
    conds
      .filter((c) => /correct answers/i.test(c.title ?? "") && !/incorrect answers/i.test(c.title ?? ""))
      .flatMap((c) => c.positiveVarequalTexts),
  );
  const hasOutcomeCorrectness = conds.some((c) =>
    c.setvars.some((setvar) => setvar.varname === "D2L_Correct"),
  );

  const mcWeights = kind === "MC" ? conditions.map(responseScore) : undefined;

  const answers = labels.map((l, i) => {
    const cond = conditions[i];
    const feedback = feedbackForResponse(fbMap, l.ident, cond, qIdent, i);
    if (kind === "MC") {
      return {
        id: newId("a"),
        html: l.html,
        feedback,
        weight: mcWeights![i]!,
      };
    }
    return {
      id: newId("a"),
      html: l.html,
      feedback,
      isCorrect: cond?.setvars.some((setvar) => setvar.varname === "D2L_Correct") === true ||
        (!hasOutcomeCorrectness && legacyCorrectIds.has(l.ident)),
    };
  });

  const enumText = responseExtensionText(item, "enumeration");
  // "4" is the writer's default when the model carries no enumeration
  const enumeration = enumText === "4" ? undefined : enumText;
  const displayStyleText = responseExtensionText(item, "display_style");
  const displayStyle = displayStyleText === "2" ? undefined : displayStyleText;
  // "no" is the serializer default rather than an authored choice; only an explicit yes pins randomize
  const randomize = shuffle ? true : undefined;
  const gradingRaw = kind === "MS" ? responseExtensionNumber(item, "grading_type") : undefined;
  const gradingType = gradingRaw !== undefined && [0, 1, 3].includes(gradingRaw)
    ? gradingRaw as 0 | 1 | 3
    : undefined;

  return {
    ...base,
    kind,
    randomize,
    enumeration,
    displayStyle,
    ...(kind === "MS" ? { gradingType } : {}),
    answers,
  } as Question;
}

function responseScore(cond: RespCondition | undefined): number {
  if (!cond) return 0;
  let score = 0;
  for (const setvar of cond.setvars) {
    const numeric = parseFloat(setvar.text);
    if (Number.isFinite(numeric)) score = Math.max(score, numeric);
    if (
      setvar.varname === "D2L_Correct" &&
      /^(?:true|yes|1)$/i.test(setvar.text.trim())
    ) {
      score = Math.max(score, 100);
    }
  }
  return score;
}

function plainHtml(html: string): string {
  return htmlToPlainText(html).replace(/\s+/g, " ").trim().toLowerCase();
}

function parseTF(item: N, base: Partial<Question>, ctx: ReaderCtx): Question {
  const conds = respconditions(item);
  const fbMap = answerFeedbackMap(item);
  const qIdent = item["@_label"] as string;
  const labels = flowLabels(item);
  const trueLabel =
    labels.find((l) => /^true\b/.test(plainHtml(l.html))) ?? labels[0];
  const falseLabel =
    labels.find((l) => /^false\b/.test(plainHtml(l.html))) ?? labels[1];

  const conditionFor = (
    label: { ident: string; html: string } | undefined,
    legacySuffix: string,
  ) => {
    const labelText = label ? plainHtml(label.html) : "";
    return conds.find((c) =>
      (label?.ident && c.varequalText === label.ident) ||
      (labelText && plainHtml(c.varequalText ?? "") === labelText) ||
      c.varequalText === `${qIdent}_${legacySuffix}`,
    );
  };
  const trueCond = conditionFor(trueLabel, "A0");
  const falseCond = conditionFor(falseLabel, "A1");
  const feedbackFor = (
    cond: RespCondition | undefined,
    legacySuffix: string,
    label: { ident: string; html: string } | undefined,
  ) =>
    (cond?.feedbackRef ? fbMap.get(cond.feedbackRef) : undefined) ||
    (label ? numberedResponseFeedback(fbMap, label.ident) : undefined) ||
    fbMap.get(`${qIdent}_${legacySuffix}`) ||
    undefined;

  const trueWeight = responseScore(trueCond);
  const falseWeight = responseScore(falseCond);

  const enumText = responseExtensionText(item, "enumeration");
  const displayStyleText = responseExtensionText(item, "display_style");
  return {
    ...base,
    kind: "TF",
    enumeration: enumText === "4" ? undefined : enumText,
    displayStyle: displayStyleText === "2" ? undefined : displayStyleText,
    trueWeight,
    falseWeight,
    trueFeedback: feedbackFor(trueCond, "IF0", trueLabel),
    falseFeedback: feedbackFor(falseCond, "IF1", falseLabel),
  } as Question;
}

// preserveOrder parser used only for FIB, where the interleaved order of text segments and blanks inside <flow> is significant
const orderParser = new XMLParser({
  preserveOrder: true,
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  cdataPropName: "#cdata",
  parseTagValue: false,
});
// preserveOrder node shape: { tagname: [...children], ":@": { attrs } }
type OrderedNode = Record<string, unknown>;

const orderedKids = (node: OrderedNode | undefined, tag: string): OrderedNode[] =>
  (node?.[tag] as OrderedNode[] | undefined) ?? [];

function orderedNodeText(children: OrderedNode[]): string {
  const cd = children.find((n) => "#cdata" in n);
  if (cd) {
    const arr = orderedKids(cd, "#cdata");
    const t = arr[0]?.["#text"];
    return typeof t === "string" ? t : "";
  }
  const tx = children.find((n) => "#text" in n);
  return tx ? String(tx["#text"]) : "";
}


function orderedMattextHtml(node: OrderedNode): string {
  const raw = orderedNodeText(orderedKids(node, "mattext"));
  const attrs = node[":@"] as Record<string, string> | undefined;
  return /^text\/plain$/i.test(attrs?.["@_texttype"] ?? "")
    ? escapeHtmlText(decodeEntityLayers(raw)).replace(/\r?\n/g, "<br />")
    : normalizeNestedHtmlEntities(raw);
}

function orderedMatimageHtml(node: OrderedNode): string {
  const attrs = node[":@"] as Record<string, string> | undefined;
  const image: N = { "#text": orderedNodeText(orderedKids(node, "matimage")) };
  for (const [key, value] of Object.entries(attrs ?? {})) image[key] = value;
  return matimageHtml(image);
}

/** Preserve the actual child order inside FIB material, including interleaved images. */
function orderedMaterialHtml(children: OrderedNode[]): string {
  return children.map((node) => {
    if ("mattext" in node) return orderedMattextHtml(node);
    if ("matimage" in node) return orderedMatimageHtml(node);
    return "";
  }).join("");
}

interface ReaderCtx {
  /** item <item> children in document order (from a preserveOrder parse) */
  itemNodes: OrderedNode[][];
  index: number;
  unsupportedTypes: string[];
  unsupportedTypeNames: string[];
  poolNotices: string[];
  conversionNotices: string[];
}

/** Shared warning text keeps question-library and quiz imports consistent. */
function commonReaderWarnings(ctx: ReaderCtx): {
  conversion?: ImportWarning;
  unsupported?: ImportWarning;
} {
  return {
    conversion: ctx.conversionNotices.length > 0 ? {
      html: "Some Brightspace scoring or response settings were approximated because the question-library model cannot represent them exactly.",
      details: [...new Set(ctx.conversionNotices)],
    } : undefined,
    unsupported: ctx.unsupportedTypes.length > 0 ? (() => {
      const typeNames = [...new Set(ctx.unsupportedTypeNames)];
      const escapedNames = typeNames.map(escapeHtmlText).join(", ");
      return {
        html: `Some questions were skipped because their question type${typeNames.length === 1 ? " is" : "s are"} not supported: ${escapedNames}.`,
        details: ctx.unsupportedTypes,
      };
    })() : undefined,
  };
}

// itemNodes follow strict document order so order-sensitive parsing (FIB flows) aligns with the document-order section traversal
function collectItemNodes(sectionNode: OrderedNode, acc: OrderedNode[][]): void {
  for (const child of orderedKids(sectionNode, "section")) {
    if ("item" in child) acc.push(orderedKids(child, "item"));
    else if ("section" in child) collectItemNodes(child, acc);
  }
}

function collectOrderedItems(children: OrderedNode[], acc: OrderedNode[][]): void {
  for (const child of children) {
    if ("item" in child) acc.push(orderedKids(child, "item"));
    else if ("section" in child) collectItemNodes(child, acc);
  }
}

function parseFIB(item: N, base: Partial<Question>, itemIndex: number, ctx: ReaderCtx): Question {
  const conds = respconditions(item);
  const parts: Extract<Question, { kind: "FIB" }>["parts"] = [];

  const itemNode = ctx.itemNodes[itemIndex];
  const presentation = (itemNode ?? []).find((n) => "presentation" in n);
  const flow = orderedKids(presentation, "presentation").find((n) => "flow" in n);
  const sequence = orderedKids(flow, "flow");

  for (const node of sequence) {
    if ("material" in node) {
      const materialChildren = orderedKids(node, "material");
      const html = orderedMaterialHtml(materialChildren);
      const previous = parts[parts.length - 1];
      if (html) {
        if (previous?.part === "text") previous.html += html;
        else parts.push({ id: newId("p"), part: "text", html });
      }
    } else if ("response_str" in node) {
      const attrs = node[":@"] as Record<string, string> | undefined;
      const ansIdent = (attrs?.["@_ident"] ?? "").replace(/_STR$/, "_ANS");
      const blankConds = conds.filter((c) => c.varequalRespident === ansIdent);
      const answers = blankConds.map((c) => c.varequalText ?? "");
      const numericWeights = blankConds
        .flatMap((c) => c.setvars)
        .map((setvar) => parseFloat(setvar.text))
        .filter(Number.isFinite);
      const weight = numericWeights.length > 0 ? Math.max(...numericWeights) : undefined;
      const caseValues = blankConds.map((c) => c.varequalCase?.toLowerCase()).filter(Boolean);
      const hasCaseSensitive = caseValues.includes("yes");
      const hasCaseInsensitive = caseValues.includes("no");
      if (hasCaseSensitive && hasCaseInsensitive) {
        ctx.conversionNotices.push(
          `${base.title ?? base.source?.ident ?? "A Fill in the Blanks question"}: mixed answer case sensitivity was converted to a per-blank setting.`,
        );
      }
      const renderFib = orderedKids(node, "response_str").find((child) => "render_fib" in child);
      const renderAttrs = renderFib?.[":@"] as Record<string, string> | undefined;
      parts.push({
        id: newId("p"),
        part: "blank",
        answers,
        weight,
        caseSensitive: hasCaseSensitive ? true : hasCaseInsensitive ? false : undefined,
        columns: integerAttribute(renderAttrs?.["@_columns"]) === 30 ? undefined : integerAttribute(renderAttrs?.["@_columns"]),
        rows: integerAttribute(renderAttrs?.["@_rows"]) === 1 ? undefined : integerAttribute(renderAttrs?.["@_rows"]),
      });
    }
  }

  const blanks = parts.filter((part) => part.part === "blank");
  const equalWeight = 100 / (blanks.length || 1);
  for (const blank of blanks) {
    if (blank.part !== "blank") continue;
    if (blank.caseSensitive === false) blank.caseSensitive = undefined;
    if (blank.weight !== undefined && Math.abs(blank.weight - equalWeight) < 0.000001) {
      blank.weight = undefined;
    }
  }

  return { ...base, kind: "FIB", text: "", parts } as Question;
}

function grpLabels(grp: N): N[] {
  const direct = asArray(grp.render_choice?.flow_label?.[0]?.response_label as N[]);
  if (direct.length) return direct;
  return asArray(grp.render_choice?.flow_label as N[]).flatMap((fl) =>
    asArray(fl.response_label as N[]),
  );
}

/**
 * Parse a Brightspace matching item.
 *
 * The QTI structure is inverted compared to the canonical model: each choice is a response_grp that embeds its own copy of the full shared match list, so the matches are recovered by deduplicating labels across all groups on their stable idents. Correctness is not stored on the labels at all but in the respcondition matrix, where a condition whose varequal names the group and whose setvar is D2L_Correct marks that match as correct for that choice. A choice can therefore have several correct matches or none, and a match correct for no choice at all still round-trips as a distractor.
 */
function parseMAT(item: N, base: Partial<Question>): Question {
  const grps = asArray(item.presentation?.flow?.response_grp as N[]);
  const conds = respconditions(item);

  // Matches are a shared option set duplicated into every response_grp under stable idents; collect each ident once in first-appearance order. Matches unused by every choice are distractors and must be preserved.
  const matchIdByIdent = new Map<string, string>();
  const matches: Extract<Question, { kind: "MAT" }>["matches"] = [];
  for (const grp of grps) {
    for (const label of grpLabels(grp)) {
      const ident = label["@_ident"] as string | undefined;
      if (!ident || matchIdByIdent.has(ident)) continue;
      const id = newId("mm");
      matchIdByIdent.set(ident, id);
      matches.push({ id, html: mattextHtml(label.flow_mat?.material as N | N[]) });
    }
  }

  // Choices may carry several correct matches or none at all; both are valid LMS states.
  const choices = grps.map((grp) => {
    const grpIdent = grp["@_respident"] as string;
    const correctMatchIds = conds
      .filter(
        (c) => c.varequalRespident === grpIdent &&
          c.setvars.some((setvar) => setvar.varname === "D2L_Correct"),
      )
      .map((c) => (c.varequalText ?? "").trim())
      .map((ident) => matchIdByIdent.get(ident))
      .filter((id): id is string => id !== undefined);
    return {
      id: newId("mc"),
      html: mattextHtml(grp.material as N | N[]),
      correctMatchIds,
    };
  });

  const gradingRaw = responseExtensionNumber(item, "grading_type");
  const gradingType = gradingRaw === 1 || gradingRaw === 2 ? gradingRaw : 0;
  return { ...base, kind: "MAT", gradingType, choices, matches } as Question;
}

function parseORD(item: N, base: Partial<Question>): Question {
  const grp = asArray(item.presentation?.flow?.response_grp as N[])[0];
  const fbMap = answerFeedbackMap(item);
  const qIdent = item["@_label"] as string;
  const labels = asArray(grp?.render_choice?.flow_label as N[]).flatMap((fl) =>
    asArray(fl.response_label as N[]),
  );
  const conds = respconditions(item);
  const positions = new Map(
    labels.map((label) => {
      const ident = label["@_ident"] ?? "";
      const cond = conds.find((c) =>
        c.varequalRespident === ident &&
        c.setvars.some((setvar) => setvar.varname === "D2L_Correct") &&
        /^\d+$/.test(c.varequalText ?? ""),
      );
      return [ident, cond ? Number(cond.varequalText) : undefined] as const;
    }),
  );
  const orderedLabels = labels.every((label) => positions.get(label["@_ident"] ?? "") !== undefined)
    ? [...labels].sort((a, b) =>
        (positions.get(a["@_ident"] ?? "") ?? 0) - (positions.get(b["@_ident"] ?? "") ?? 0),
      )
    : labels;
  const items = orderedLabels.map((l, i) => ({
    id: newId("o"),
    html: mattextHtml(l.flow_mat?.material as N | N[]),
    feedback: feedbackForResponse(fbMap, l["@_ident"] ?? "", undefined, qIdent, i),
  }));
  const gradingRaw = responseExtensionNumber(item, "grading_type");
  const gradingType = gradingRaw === 1 || gradingRaw === 2 ? gradingRaw : undefined;
  return { ...base, kind: "ORD", gradingType, items } as Question;
}

function parseWR(item: N, base: Partial<Question>): Question {
  const key = item.answer_key?.answer_key_material?.flow_mat?.material as N | N[];
  const answerKey = mattextHtml(key) || undefined;
  const initial = item.initial_text?.initial_text_material?.flow_mat?.material as N | N[];
  const initialText = mattextHtml(initial) || undefined;
  const renderFib = item.presentation?.flow?.response_str?.render_fib;
  return {
    ...base,
    kind: "WR",
    answerKey,
    initialText,
    responseRows: integerAttribute(renderFib?.["@_rows"]) === 15 ? undefined : integerAttribute(renderFib?.["@_rows"]),
    responseColumns: integerAttribute(renderFib?.["@_columns"]) === 100 ? undefined : integerAttribute(renderFib?.["@_columns"]),
    hasHtmlEditor: responseExtensionYes(item, "has_htmleditor") === true ? true : undefined,
    hasFileUpload: responseExtensionYes(item, "has_fileupload") === true ? true : undefined,
    hasSignedComments: responseExtensionYes(item, "has_signed_comments") === true ? true : undefined,
  } as Question;
}

function questionSourceRef(item: N): QuestionSourceRef | undefined {
  let d2lId: string | undefined;
  for (const [key, value] of Object.entries(item)) {
    if ((key === "@_d2l_2p0:id" || key.endsWith(":id")) && value !== undefined) {
      d2lId = String(value);
      break;
    }
  }
  const source = {
    ident: item["@_ident"] === undefined ? undefined : String(item["@_ident"]),
    label: item["@_label"] === undefined ? undefined : String(item["@_label"]),
    d2lId,
  };
  return source.ident || source.label || source.d2lId ? source : undefined;
}

const LABEL_TO_KIND: Record<string, Question["kind"]> = {
  "Multiple Choice": "MC",
  "Multi-Select": "MS",
  "True/False": "TF",
  "Fill in the Blanks": "FIB",
  Matching: "MAT",
  Ordering: "ORD",
  "Long Answer": "WR",
};

function parseItem(item: N, ctx: ReaderCtx): Question | null {
  const itemIndex = ctx.index++;
  const typeLabel = metaField(item, "qmd_questiontype");
  const title = (item["@_title"] as string) || undefined;
  if (typeLabel && !(typeLabel in LABEL_TO_KIND)) {
    ctx.unsupportedTypes.push(title ? `${title} (${typeLabel})` : typeLabel);
    ctx.unsupportedTypeNames.push(typeLabel);
    return null;
  }
  const kind = typeLabel ? LABEL_TO_KIND[typeLabel]! : "MC";
  const pointsRaw = metaField(item, "qmd_weighting");
  const proc = item.itemproc_extension;
  const difficultyRaw = proc?.["d2l_2p0:difficulty"];
  const difficulty = difficultyRaw === undefined ? undefined : Number(text(difficultyRaw));

  const base: Partial<Question> = {
    id: newId("q"),
    title,
    source: questionSourceRef(item),
    text: questionText(item.presentation?.flow),
    points: pointsRaw !== undefined ? parseFloat(pointsRaw) : undefined,
    hint: questionHint(item),
    feedback: generalFeedback(item, item["@_label"] as string),
    difficulty: difficulty !== undefined && Number.isFinite(difficulty) && difficulty !== 1 ? difficulty : undefined,
    isBonus: yesNoValue(proc?.["d2l_2p0:isbonus"]) === true ? true : undefined,
    isMandatory: yesNoValue(proc?.["d2l_2p0:ismandatory"]) === true ? true : undefined,
  };

  switch (kind) {
    case "MC":
      return parseMcOrMs(item, "MC", base, ctx);
    case "MS":
      return parseMcOrMs(item, "MS", base, ctx);
    case "TF":
      return parseTF(item, base, ctx);
    case "FIB":
      return parseFIB(item, base, itemIndex, ctx);
    case "MAT":
      return parseMAT(item, base);
    case "ORD":
      return parseORD(item, base);
    case "WR":
      return parseWR(item, base);
  }
}

function parseItems(items: N | N[] | undefined, ctx: ReaderCtx): Question[] {
  return asArray(items)
    .map((it) => parseItem(it, ctx))
    .filter((q): q is Question => q !== null);
}

function poolSelectionRule(section: N): string | undefined {
  const selection = asArray(
    section.selection_ordering?.selection as N[] | undefined,
  )[0] ?? section.selection;
  if (!selection || typeof selection !== "object") return undefined;
  for (const key of ["@_selection_number", "@_number", "@_count"]) {
    if (selection[key] !== undefined) return String(selection[key]);
  }
  return undefined;
}

type SeqEntry =
  | { type: "run"; items: N[] }
  | { type: "section"; obj: N; ord?: OrderedNode };

// Zip object-model items/sections with the ordered parse tree so questions and nested sections are emitted in exact document order. fast-xml-parser groups same-named siblings, so the object model alone cannot represent a section whose questions interleave with its subsections. Falls back to items-then-sections when the two parses disagree (defensive; not expected for well-formed Brightspace exports).
function childSequence(ordNode: OrderedNode | undefined, obj: N, key: string): SeqEntry[] {
  const objItems = asArray(obj.item as N[]);
  const objNested = asArray(obj.section as N[]);
  const legacy = (): SeqEntry[] => [
    ...(objItems.length > 0 ? [{ type: "run" as const, items: objItems }] : []),
    ...objNested.map((child): SeqEntry => ({ type: "section", obj: child })),
  ];
  if (!ordNode) return legacy();
  const children = orderedKids(ordNode, key);
  if (children.length === 0) return legacy();
  const seq: SeqEntry[] = [];
  let itemPtr = 0;
  let sectionPtr = 0;
  let run: N[] = [];
  const flush = () => {
    if (run.length > 0) {
      seq.push({ type: "run", items: run });
      run = [];
    }
  };
  for (const child of children) {
    if ("item" in child) {
      if (itemPtr >= objItems.length) return legacy();
      run.push(objItems[itemPtr++]!);
    } else if ("section" in child) {
      if (sectionPtr >= objNested.length) return legacy();
      flush();
      seq.push({ type: "section", obj: objNested[sectionPtr]!, ord: child });
      sectionPtr++;
    }
  }
  flush();
  if (itemPtr !== objItems.length || sectionPtr !== objNested.length) return legacy();
  return seq;
}

function flattenSection(
  section: N,
  ctx: ReaderCtx,
  prefix: string,
  assessmentTitle: string,
  topLevel = false,
  ordNode?: OrderedNode,
): Section[] {
  const props = parseSectionProps(section);
  const nested = asArray(section.section as N[]);
  const ownTitle = props.title.trim();
  const qualifiedTitle = prefix
    ? ownTitle
      ? `${prefix} / ${ownTitle}`
      : prefix
    : ownTitle;
  const ident = section["@_ident"] === undefined ? "" : String(section["@_ident"]);
  const isPool = /^RAND_/i.test(ident);
  const totalItems = asArray(section.item as N[]).length;
  const isContainer = totalItems === 0 && !props.text && nested.length > 0;
  const isRootWrapper =
    topLevel &&
    isContainer &&
    (!ownTitle || ownTitle === assessmentTitle || ownTitle.toLowerCase() === "root");
  const childPrefix = isRootWrapper ? prefix : qualifiedTitle;

  const result: Section[] = [];
  let totalParsed = 0;
  // parse strictly in document order: this also keeps ctx.itemNodes aligned for FIB parsing
  for (const entry of childSequence(ordNode, section, "section")) {
    if (entry.type === "run") {
      const questions = parseItems(entry.items, ctx);
      totalParsed += questions.length;
      if (questions.length === 0) continue;
      // any section with its own questions is not a bare container, so runs always carry the section title; consecutive runs can repeat it when subsections interleave
      result.push({ ...props, id: newId("sec"), title: qualifiedTitle, questions });
    } else {
      result.push(...flattenSection(entry.obj, ctx, childPrefix, assessmentTitle, false, entry.ord));
    }
  }

  if (isPool) {
    const available = totalItems + asArray(section.itemref as N[]).length;
    const selection = poolSelectionRule(section);
    const label = ownTitle || ident;
    ctx.poolNotices.push(
      `${label}: ${totalParsed} of ${available} available question${available === 1 ? "" : "s"} imported` +
        (selection ? `; the original quiz randomly selected ${selection}.` : "."),
    );
  }
  return result;
}

function parseSectionProps(section: N): Omit<Section, "id" | "questions"> {
  const material =
    section.presentation_material?.flow_mat?.flow_mat?.material as N | N[];
  const textHtml = mattextHtml(material) || undefined;
  const shuffle = section.selection_ordering?.order?.["@_order_type"] === "Random";

  const proc = section.sectionproc_extension;
  const displayName = proc?.["d2l_2p0:display_section_name"];
  const displayLine = proc?.["d2l_2p0:display_section_line"];
  const displayType = proc?.["d2l_2p0:type_display_section"];
  const displayTypeText = displayType === undefined ? undefined : text(displayType).trim();
  return {
    title: (section["@_title"] as string) ?? "",
    text: textHtml,
    shuffle,
    displaySectionName: displayName !== undefined && text(displayName).trim().toLowerCase() === "no" ? false : undefined,
    displaySectionLine: displayLine !== undefined && /^(?:yes|true|1)$/i.test(text(displayLine).trim()) ? true : undefined,
    hideSectionText: displayTypeText === "0" ? true : undefined,
  };
}

/** Parse questiondb.xml content into the model. */
export function readQuestionDb(xml: string): Library {
  const doc = parser.parse(xml) as N;
  const objectbank = doc.questestinterop?.objectbank;
  if (!objectbank) throw new Error("Not a QTI questiondb document");

  // parallel document-order parse for order-sensitive content (FIB flows)
  const orderedDoc = orderParser.parse(xml) as OrderedNode[];
  const itemNodes: OrderedNode[][] = [];
  const qti = orderedDoc.find((n) => "questestinterop" in n);
  const ob = orderedKids(qti, "questestinterop").find((n) => "objectbank" in n);
  for (const node of orderedKids(ob, "objectbank")) {
    if ("section" in node) collectItemNodes(node, itemNodes);
  }
  const ctx: ReaderCtx = { itemNodes, index: 0, unsupportedTypes: [], unsupportedTypeNames: [], poolNotices: [], conversionNotices: [] };

  const sections: Section[] = [];
  const base = objectbank.section as N | N[];
  const baseSection = Array.isArray(base) ? base[0] : base;

  const library: Library = {
    id: newId("lib"),
    title: (baseSection?.["@_title"] as string) ?? "",
    randomizeAnswers: false,
    sections: [],
  };

  // questions directly under the base section become untitled main sections, in document order relative to nested sections
  const baseOrdSection = baseSection
    ? orderedKids(ob, "objectbank").find((n) => "section" in n)
    : undefined;
  if (baseSection) {
    for (const entry of childSequence(baseOrdSection, baseSection, "section")) {
      if (entry.type === "run") {
        const questions = parseItems(entry.items, ctx);
        if (questions.length > 0) {
          sections.push({ id: newId("sec"), title: "", shuffle: false, questions });
        }
      } else {
        sections.push(...flattenSection(entry.obj, ctx, "", library.title, true, entry.ord));
      }
    }
  }

  library.sections =
    sections.length > 0
      ? sections
      : [{ id: newId("sec"), title: "", shuffle: false, questions: [] }];
  const common = commonReaderWarnings(ctx);
  const importWarnings = [common.conversion, common.unsupported]
    .filter((warning): warning is ImportWarning => warning !== undefined);
  if (importWarnings.length > 0) library.importWarnings = importWarnings;
  return library;
}

/**
 * Parse a Brightspace quiz assessment into the library model, discarding quiz settings.
 *
 * The XML is parsed twice with different parsers. The standard parse produces the object model used to read question content, but it cannot represent ordering when items and nested sections interleave, because both land in separate arrays grouped by tag name. A second order-preserving parse records the exact document sequence, and section flattening walks that sequence so questions come out in the same order the quiz displays them. When a subsection interrupts a run of loose items, the parent section title repeats on the continuation run, since the flat library model cannot express interleaving any other way. The ordered parse also keeps Fill in the Blanks blank ordering correct, because blank numbering depends on knowing which item came first.
 */
export function readQuiz(xml: string): Library {
  const doc = parser.parse(xml) as N;
  const assessment = doc.questestinterop?.assessment;
  if (!assessment) throw new Error("Not a QTI quiz assessment document");

  const orderedDoc = orderParser.parse(xml) as OrderedNode[];
  const itemNodes: OrderedNode[][] = [];
  const qti = orderedDoc.find((n) => "questestinterop" in n);
  const assessmentNode = orderedKids(qti, "questestinterop").find((n) => "assessment" in n);
  collectOrderedItems(orderedKids(assessmentNode, "assessment"), itemNodes);
  const ctx: ReaderCtx = { itemNodes, index: 0, unsupportedTypes: [], unsupportedTypeNames: [], poolNotices: [], conversionNotices: [] };

  const title = (assessment["@_title"] as string) ?? "";
  const sections: Section[] = [];
  for (const entry of childSequence(assessmentNode, assessment, "assessment")) {
    if (entry.type === "run") {
      const questions = parseItems(entry.items, ctx);
      if (questions.length > 0) {
        sections.push({ id: newId("sec"), title: "", shuffle: false, questions });
      }
    } else {
      sections.push(...flattenSection(entry.obj, ctx, "", title, true, entry.ord));
    }
  }

  const common = commonReaderWarnings(ctx);
  const importWarnings: NonNullable<Library["importWarnings"]> = [{
    html: "This quiz was imported as a question library. Brightspace quiz settings were not preserved.",
  }];
  const remainingRefTags = [...xml.matchAll(/<\s*(?:[\w.-]+:)?itemref\b[^>]*>/gi)].map((match) => match[0]);
  const unresolvedRefs = remainingRefTags
    .map((tag) =>
      /\blinkrefid\s*=\s*(["'])([^"']+)\1/i.exec(tag)?.[2] ??
      /\bident\s*=\s*(["'])([^"']+)\1/i.exec(tag)?.[2],
    )
    .filter((v): v is string => Boolean(v));
  const itemrefCount = remainingRefTags.length;
  if (itemrefCount > 0) {
    importWarnings.push({
      html: "Some quiz question references or question-pool entries could not be imported.",
      details: [
        `${itemrefCount} item reference${itemrefCount === 1 ? "" : "s"} skipped`,
        ...unresolvedRefs.slice(0, 9).map((id) => `Unresolved: ${id}`),
        ...(unresolvedRefs.length < itemrefCount ? [`${itemrefCount - unresolvedRefs.length} reference${itemrefCount - unresolvedRefs.length === 1 ? "" : "s"} had no usable identifier`] : []),
      ],
    });
  }
  if (ctx.poolNotices.length > 0) {
    importWarnings.push({
      html: "Randomized question-pool selection rules are not represented in the question-library model. Pool questions were imported as ordinary library questions when embedded or exactly resolvable.",
      details: ctx.poolNotices,
    });
  } else if (/<\s*(?:[\w.-]+:)?selection\b/i.test(xml)) {
    importWarnings.push({
      html: "Randomized question-pool selection rules are not represented in the question-library model.",
    });
  }
  if (common.conversion) importWarnings.push(common.conversion);
  if (common.unsupported) importWarnings.push(common.unsupported);

  return {
    id: newId("lib"),
    title,
    randomizeAnswers: false,
    sections: sections.length > 0
      ? sections
      : [{ id: newId("sec"), title: "", shuffle: false, questions: [] }],
    importWarnings,
  };
}
