// SPDX-License-Identifier: MPL-2.0
// Round-trip invariant for the docx codec: decode(encode(model)) preserves content, modulo html markup the Word authoring format cannot express (inline tags other than bold/italic are stripped on export).
// Strings are therefore compared tag-stripped; ids regenerate on import.

import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import { createLibrary, createQuestion, newId } from "../../model/factory.js";
import type { Library, Question } from "../../model/types.js";
import { readDocx } from "./interpret.js";
import { writeDocx } from "./writer.js";

function fullLibrary(): Library {
  const lib = createLibrary("Docx Round Trip");
  const main = lib.sections[0]!;

  const mc = createQuestion("MC");
  if (mc.kind === "MC") {
    mc.title = "MC title";
    mc.text = "<p>Pick one</p>";
    mc.points = 2.5;
    mc.randomize = true;
    mc.hint = "<p>mc hint</p>";
    mc.feedback = "<p>mc general feedback</p>";
    mc.answers = [
      { id: newId("a"), html: "<p>wrong</p>", weight: 0, feedback: "<p>nope</p>" },
      { id: newId("a"), html: "<p>right</p>", weight: 100 },
    ];
  }

  const ms = createQuestion("MS");
  if (ms.kind === "MS") {
    ms.text = "<p>Pick many</p>";
    ms.answers = [
      { id: newId("a"), html: "<p>a</p>", isCorrect: true },
      { id: newId("a"), html: "<p>b</p>", isCorrect: true },
      { id: newId("a"), html: "<p>c</p>", isCorrect: false },
    ];
  }

  const tf = createQuestion("TF");
  if (tf.kind === "TF") {
    tf.text = "<p>Yes or no</p>";
    tf.trueWeight = 0;
    tf.falseWeight = 100;
    tf.falseFeedback = "<p>indeed false</p>";
  }

  const fib = createQuestion("FIB");
  if (fib.kind === "FIB") {
    fib.parts = [
      { id: newId("p"), part: "text", html: "<p>The capital of France is </p>" },
      { id: newId("p"), part: "blank", answers: ["Paris", "paris"] },
      { id: newId("p"), part: "text", html: "<p>.</p>" },
    ];
  }

  const mat = createQuestion("MAT");
  if (mat.kind === "MAT") {
    mat.text = "<p>Match them</p>";
    mat.matches = [
      { id: "mm1", html: "<p>1</p>" },
      { id: "mm2", html: "<p>2</p>" },
    ];
    mat.choices = [
      { id: newId("mc"), html: "<p>A</p>", correctMatchIds: ["mm1"] },
      { id: newId("mc"), html: "<p>B</p>", correctMatchIds: ["mm2"] },
    ];
  }

  const ord = createQuestion("ORD");
  if (ord.kind === "ORD") {
    ord.text = "<p>Order them</p>";
    ord.items = [
      { id: newId("o"), html: "<p>first</p>" },
      { id: newId("o"), html: "<p>second</p>" },
    ];
  }

  const wr = createQuestion("WR");
  if (wr.kind === "WR") {
    wr.text = "<p>Discuss.</p>";
    wr.answerKey = "<p>key points</p>";
  }

  main.questions.push(mc, ms, tf, fib, mat, ord, wr);
  return lib;
}

/** Rewrite MAT correctMatchIds into match positions so regenerated ids compare equal. */
function canonicalizeQuestion(q: Question): unknown {
  if (q.kind !== "MAT") return q;
  return {
    ...q,
    choices: q.choices.map((c) => ({
      ...c,
      correctMatchIds: c.correctMatchIds
        .map((id) => q.matches.findIndex((m) => m.id === id))
        .sort((a, b) => a - b),
    })),
  };
}

/** Strip volatile ids and html tags for lossy-format comparison. */
function normalize(value: unknown): unknown {
  if (typeof value === "string") {
    return value
      .replace(/<\/p>\s*<p[^>]*>/gi, "\n")
      .replace(/<[^>]+>/g, "")
      .trim();
  }
  if (Array.isArray(value)) return value.map(normalize);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(
          ([k, v]) =>
            v !== undefined &&
            k !== "id" &&
            k !== "randomizeAnswers" &&
            k !== "shuffle" && // not expressible in docx
            k !== "enumeration" && // not emitted by the docx writer
            k !== "gradingType", // not expressible in docx
        )
        .map(([k, v]) => [k, normalize(v)]),
    );
  }
  return value;
}

describe("docx round trip", () => {
  it("preserves matching distractors, multi-correct, and zero-correct choices", async () => {
    const lib = createLibrary("MAT structures");
    const q = createQuestion("MAT");
    if (q.kind !== "MAT") throw new Error("expected MAT");
    q.text = "<p>Match the conditions to the patients.</p>";
    q.matches = [
      { id: "mm-david", html: "<p>David</p>" },
      { id: "mm-takashi", html: "<p>Takashi</p>" },
      { id: "mm-distractor", html: "<p>Nazeem</p>" },
    ];
    q.choices = [
      { id: "mc-cva", html: "<p>Ischemic CVA</p>", correctMatchIds: ["mm-david", "mm-takashi"] },
      { id: "mc-none", html: "<p>Psychosis</p>", correctMatchIds: [] },
    ];
    lib.sections[0]!.questions.push(q);

    const decoded = await readDocx(await writeDocx(lib));
    const out = decoded.sections[0]!.questions[0]!;
    if (out.kind !== "MAT") throw new Error("expected MAT");
    expect(normalize(canonicalizeQuestion(out))).toEqual(normalize(canonicalizeQuestion(q)));
  });


  it("decode(encode(model)) preserves all seven question types", async () => {
    const original = fullLibrary();
    const decoded = await readDocx(await writeDocx(original));

    expect(decoded.title).toBe(original.title);
    const origQ = original.sections[0]!.questions;
    const decQ = decoded.sections[0]!.questions;
    expect(decQ).toHaveLength(origQ.length);
    expect(decQ.map((q) => q.kind)).toEqual(origQ.map((q) => q.kind));

    for (let i = 0; i < origQ.length; i++) {
      expect(normalize(canonicalizeQuestion(decQ[i]!))).toEqual(normalize(canonicalizeQuestion(origQ[i]!)));
    }
  });

  it("preserves titled sections and their intro text", async () => {
    const lib = fullLibrary();
    lib.sections.push({
      id: newId("sec"),
      title: "Chapter 2",
      text: "<p>intro</p>",
      shuffle: false,
      questions: [createQuestion("TF")],
    });
    const decoded = await readDocx(await writeDocx(lib));
    const sub = decoded.sections.find((s) => s.title === "Chapter 2");
    expect(sub?.text).toBe("<p>intro</p>");
    expect(sub?.questions).toHaveLength(1);
  });

  it("keeps an unsectioned question after a titled section in document order", async () => {
    const lib = createLibrary("Section order");
    const titled = createQuestion("WR");
    titled.text = "<p>Inside titled section</p>";
    const trailing = createQuestion("WR");
    trailing.text = "<p>Trailing unsectioned question</p>";
    lib.sections[0]!.questions = [];
    lib.sections.push(
      { id: newId("sec"), title: "Chapter 2", shuffle: false, questions: [titled] },
      { id: newId("sec"), title: "", shuffle: false, questions: [trailing] },
    );

    const decoded = await readDocx(await writeDocx(lib));
    const questions = decoded.sections.flatMap((s) => s.questions);
    expect(questions.map((q) => q.text)).toEqual([
      "<p>Inside titled section</p>",
      "<p>Trailing unsectioned question</p>",
    ]);
  });

  it("keeps typed lettered subparts inside Written Response stems", async () => {
    const lib = createLibrary("WR subparts");
    const q = createQuestion("WR");
    if (q.kind !== "WR") throw new Error("expected WR");
    q.text =
      "<p>Case information.</p>" +
      "<p>A) Name one hypothesis.</p>" +
      "<p>B) Explain the marks formula (1 mark = 1 point).</p>";
    q.answerKey = "<p>sample answer</p>";
    lib.sections[0]!.questions.push(q);

    const decoded = await readDocx(await writeDocx(lib));
    const out = decoded.sections.flatMap((s) => s.questions)[0]!;
    expect(out.kind).toBe("WR");
    expect(out.text).toContain("A) Name one hypothesis.");
    expect(out.text).toContain("B) Explain the marks formula (1 mark = 1 point).");
  });

  it("keeps line boundaries when a Written Response answer key mixes paragraphs and lists", async () => {
    const lib = createLibrary("WR list key");
    const q = createQuestion("WR");
    if (q.kind !== "WR") throw new Error("expected WR");
    q.text = "<p>Outline the findings.</p>";
    q.answerKey =
      "<p>0.5 marks per appropriate answer</p>" +
      "<ul><li>speaking clearly</li><li>no abnormal sounds</li></ul>" +
      "<p>Final note</p>";
    lib.sections[0]!.questions.push(q);

    const zip = await JSZip.loadAsync(await writeDocx(lib));
    const documentXml = await zip.file("word/document.xml")!.async("string");
    expect(documentXml).toMatch(/appropriate answer<\/w:t><\/w:r><w:r><w:br\/><\/w:r><w:r><w:t xml:space="preserve">• <\/w:t>/);
    expect(documentXml).toMatch(/no abnormal sounds<\/w:t><\/w:r><w:r><w:br\/><\/w:r><w:r><w:t xml:space="preserve">Final note<\/w:t>/);

    const decoded = await readDocx(await writeDocx(lib));
    const out = decoded.sections.flatMap((s) => s.questions)[0]!;
    if (out.kind !== "WR") throw new Error("expected WR");
    expect(out.answerKey).toContain("appropriate answer<br>• speaking clearly");
    expect(out.answerKey).toContain("no abnormal sounds<br>Final note");
  });

  it("preserves line boundaries around mixed inline and block content", async () => {
    const lib = createLibrary("Mixed blocks");
    const q = createQuestion("WR");
    if (q.kind !== "WR") throw new Error("expected WR");
    q.text = "Intro<ul><li>first</li><li>second</li></ul>After<ol><li>ordered</li></ol>";
    q.answerKey = "<div><p>Block line</p>tail line</div>";
    lib.sections[0]!.questions.push(q);

    const zip = await JSZip.loadAsync(await writeDocx(lib));
    const documentXml = await zip.file("word/document.xml")!.async("string");

    expect(documentXml).toMatch(/Intro<\/w:t><\/w:r><w:r><w:br\/><\/w:r>/);
    expect(documentXml).toMatch(/second<\/w:t><\/w:r><w:r><w:br\/><\/w:r><w:r><w:t xml:space="preserve">After<\/w:t>/);
    expect(documentXml).toMatch(/After<\/w:t><\/w:r><w:r><w:br\/><\/w:r><w:r><w:t xml:space="preserve">1\. <\/w:t>/);
    expect(documentXml).toMatch(/Block line<\/w:t><\/w:r><w:r><w:br\/><\/w:r><w:r><w:t xml:space="preserve">tail line<\/w:t>/);
  });

  it("embeds images and restores them as data URIs", async () => {
    const lib = createLibrary("Images");
    const q = createQuestion("WR");
    // 1x1 png
    const png =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    q.text = `<p>look <img src="data:image/png;base64,${png}"> here</p>`;
    lib.sections[0]!.questions.push(q);

    const decoded = await readDocx(await writeDocx(lib));
    const out = decoded.sections[0]!.questions[0]!;
    expect(out.text).toContain(`data:image/png;base64,${png}`);
  });

  it("shares repeated image binaries without removing or moving drawing occurrences", async () => {
    const png =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    const gif = "R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==";
    const lib = createLibrary("Repeated images");
    const q = createQuestion("WR");
    q.text =
      `<p>before <img src="data:image/png;base64,${png}"> middle ` +
      `<img src="data:image/png;base64,${png}"> after</p>` +
      `<p>again <img src="data:image/png;base64,${png}"> ` +
      `<img src="data:image/gif;base64,${gif}"></p>`;
    lib.sections[0]!.questions.push(q);

    const zip = await JSZip.loadAsync(await writeDocx(lib));
    const documentXml = await zip.file("word/document.xml")!.async("string");
    const media = Object.keys(zip.files).filter((name) => name.startsWith("word/media/") && !name.endsWith("/"));
    expect(media).toHaveLength(2);

    const embeds = [...documentXml.matchAll(/<a:blip r:embed="([^"]+)"\/>/g)].map((m) => m[1]!);
    expect(embeds).toHaveLength(4);
    expect(embeds[0]).toBe(embeds[1]);
    expect(embeds[1]).toBe(embeds[2]);
    expect(embeds[3]).not.toBe(embeds[0]);
    const drawingIds = [...documentXml.matchAll(/<wp:extent\b[^>]*\/><wp:docPr id="(\d+)" name="Picture \1"\/>/g)]
      .map((m) => m[1]!);
    expect(drawingIds).toEqual(["1", "2", "3", "4"]);
    expect(documentXml.indexOf("before")).toBeLessThan(documentXml.indexOf("middle"));
    expect(documentXml.indexOf("middle")).toBeLessThan(documentXml.indexOf("after"));

    const rels = await zip.file("word/_rels/document.xml.rels")!.async("string");
    expect(rels.match(/relationships\/image"/g)).toHaveLength(2);
  });

  it("reads PNG/GIF dimensions and scans JPEG markers beyond the first decoding chunk", async () => {
    const png = Buffer.alloc(24);
    png.writeUInt32BE(2, 16);
    png.writeUInt32BE(3, 20);
    const gif = Buffer.alloc(10);
    gif.writeUInt16LE(4, 6);
    gif.writeUInt16LE(5, 8);
    const jpeg = Buffer.alloc(7000);
    jpeg[0] = 0xff;
    jpeg[1] = 0xd8;
    const sof = 6000;
    jpeg[sof] = 0xff;
    jpeg[sof + 1] = 0xc0;
    jpeg.writeUInt16BE(7, sof + 5);
    jpeg.writeUInt16BE(6, sof + 7);

    const lib = createLibrary("Image dimensions");
    const q = createQuestion("WR");
    q.text =
      `<p><img src="data:image/png;base64,${png.toString("base64")}">` +
      `<img src="data:image/gif;base64,${gif.toString("base64")}">` +
      `<img src="data:image/jpeg;base64,${jpeg.toString("base64")}"></p>`;
    lib.sections[0]!.questions.push(q);

    const zip = await JSZip.loadAsync(await writeDocx(lib));
    const documentXml = await zip.file("word/document.xml")!.async("string");
    const dimensions = [...documentXml.matchAll(/<wp:extent cx="(\d+)" cy="(\d+)"\/>/g)]
      .map((match) => [Number(match[1]), Number(match[2])]);
    expect(dimensions).toEqual([
      [2 * 9525, 3 * 9525],
      [4 * 9525, 5 * 9525],
      [6 * 9525, 7 * 9525],
    ]);
  });
});

describe("docx round trip - fidelity additions", () => {
  it("preserves tables as w:tbl and back to <table>", async () => {
    const lib = createLibrary("Tables");
    const q = createQuestion("WR");
    q.text =
      "<p>Before</p><table><tr><td>H1</td><td>H2</td></tr><tr><td>a</td><td>b</td></tr></table><p>After</p>";
    lib.sections[0]!.questions.push(q);
    const decoded = await readDocx(await writeDocx(lib));
    const out = decoded.sections[0]!.questions[0]!;
    expect(out.text).toContain("<table");
    expect(out.text).toMatch(/<td[^>]*>H1<\/td>/);
    expect(out.text).toMatch(/<td[^>]*>b<\/td>/);
    expect(out.text).toContain("After");
  });

  it("parses tables with omitted closing tags before exporting them", async () => {
    const lib = createLibrary("Malformed table");
    const q = createQuestion("WR");
    q.text = "<p>Before</p><table><tr><td>One<td>Two<tr><td>Three<td>Four</table><p>After</p>";
    lib.sections[0]!.questions.push(q);

    const zip = await JSZip.loadAsync(await writeDocx(lib));
    const documentXml = await zip.file("word/document.xml")!.async("string");
    expect(documentXml.match(/<w:tr>/g)).toHaveLength(2);
    expect(documentXml.match(/<w:tc>/g)).toHaveLength(4);
  });

  it("decodes HTML entities instead of writing them literally", async () => {
    const lib = createLibrary("Entities");
    const q = createQuestion("MC");
    if (q.kind !== "MC") throw new Error("expected MC");
    q.text = "<p>What are &quot;red flags&quot; in assessment?</p>";
    q.answers = [
      { id: newId("a"), html: "<p>Suspected&nbsp;hypotheses &#8212; first</p>", weight: 100 },
      { id: newId("a"), html: "<p>Other</p>", weight: 0 },
    ];
    lib.sections[0]!.questions.push(q);

    const decoded = await readDocx(await writeDocx(lib));
    const out = decoded.sections[0]!.questions[0]!;
    expect(out.text).toContain('"red flags"');
    expect(out.text).not.toContain("&quot;");
    if (out.kind === "MC") {
      expect(out.answers[0]!.html).toContain(`Suspected hypotheses — first`);
      expect(out.answers[0]!.html).not.toContain("&nbsp;");
    }
  });

  it("preserves rich answer/feedback HTML and flexible image attribute syntax", async () => {
    const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    const lib = createLibrary("Rich answers");
    const q = createQuestion("MC");
    if (q.kind !== "MC") throw new Error("expected MC");
    q.text = "<p>Choose</p>";
    q.hint = "<p>Hint <em>here</em></p>";
    q.answers = [
      {
        id: newId("a"),
        html: `<p><strong>Right</strong> <img src='data:image/png;base64,${png}'></p>`,
        weight: 100,
        feedback: `<p>See <img src = "data:image/png;base64,${png}"></p>`,
      },
      { id: newId("a"), html: "<p>Wrong</p>", weight: 0 },
    ];
    lib.sections[0]!.questions.push(q);

    const decoded = await readDocx(await writeDocx(lib));
    const out = decoded.sections[0]!.questions[0]!;
    expect(out.hint).toContain("<em>here</em>");
    if (out.kind !== "MC") throw new Error("expected decoded MC");
    expect(out.answers[0]!.html).toContain("<strong>Right</strong>");
    expect(out.answers[0]!.html).toContain(`data:image/png;base64,${png}`);
    expect(out.answers[0]!.feedback).toContain(`data:image/png;base64,${png}`);
  });

  it("handles attributed and nested formatting tags through the HTML parser", async () => {
    const lib = createLibrary("Nested formatting");
    const q = createQuestion("WR");
    q.text = `<p><strong class="x">bold <em data-x="y">italic</em></strong> plain</p>`;
    lib.sections[0]!.questions.push(q);

    const zip = await JSZip.loadAsync(await writeDocx(lib));
    const documentXml = await zip.file("word/document.xml")!.async("string");
    expect(documentXml).toContain(
      `<w:rPr><w:b/><w:i/></w:rPr><w:t xml:space="preserve">italic</w:t>`,
    );
  });

  it("round-trips Written Response initial text and rich answer keys", async () => {
    const lib = createLibrary("WR fields");
    const q = createQuestion("WR");
    if (q.kind !== "WR") throw new Error("expected WR");
    q.text = "<p>Discuss</p>";
    q.initialText = "<p>Start <strong>here</strong></p>";
    q.answerKey = "<p>Key <em>points</em></p>";
    lib.sections[0]!.questions.push(q);

    const decoded = await readDocx(await writeDocx(lib));
    const out = decoded.sections[0]!.questions[0]!;
    if (out.kind !== "WR") throw new Error("expected WR");
    expect(out.initialText).toContain("Start <strong>here</strong>");
    expect(out.answerKey).toContain("Key <em>points</em>");
  });

  it("keeps matching delimiters out of image payloads and attributes", async () => {
    const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    const lib = createLibrary("Rich matching");
    const q = createQuestion("MAT");
    q.text = "<p>Match</p>";
    if (q.kind !== "MAT") throw new Error("expected MAT");
    q.matches = [
      { id: "mm1", html: "<p><em>Label</em></p>" },
      { id: "mm2", html: "<p>Pair</p>" },
    ];
    q.choices = [{
      id: newId("mc"),
      html: `<p><strong>Diagram</strong> <img src="data:image/png;base64,${png}"></p>`,
      correctMatchIds: ["mm1"],
    }, {
      id: newId("mc"),
      html: "<p>Second</p>",
      correctMatchIds: ["mm2"],
    }];
    lib.sections[0]!.questions.push(q);

    const decoded = await readDocx(await writeDocx(lib));
    const out = decoded.sections[0]!.questions[0]!;
    if (out.kind !== "MAT") throw new Error("expected MAT");
    expect(out.choices[0]!.html).toContain("<strong>Diagram</strong>");
    expect(out.choices[0]!.html).toContain(`data:image/png;base64,${png}`);
    const matchHtml = out.matches.find((m) => m.id === out.choices[0]!.correctMatchIds[0])?.html;
    expect(matchHtml).toBe("<em>Label</em>");
  });

  it("preserves sup/sub and MathML through OMML", async () => {
    const lib = createLibrary("Math");
    const q = createQuestion("WR");
    q.text =
      `<p>E = mc<sup>2</sup>, H<sub>2</sub>O, and ` +
      `<math xmlns="http://www.w3.org/1998/Math/MathML"><mfrac><mn>1</mn><mn>2</mn></mfrac></math></p>`;
    lib.sections[0]!.questions.push(q);
    const decoded = await readDocx(await writeDocx(lib));
    const out = decoded.sections[0]!.questions[0]!;
    expect(out.text).toContain("<sup>2</sup>");
    expect(out.text).toContain("<sub>2</sub>");
    expect(out.text).toContain("<math");
    expect(out.text).toContain("<mfrac>");
  });
  it("emits schema-ordered run properties and preserves inline formatting in tables", async () => {
    const lib = createLibrary("Formatting");
    const q = createQuestion("WR");
    q.text =
      "<p><u><strong>bold inside underline</strong></u></p>" +
      "<table><tr><th>Header</th></tr><tr><td><s>struck</s></td><td><h3>Heading cell</h3></td></tr></table>" +
      "<ul><li>first</li><li>second</li></ul>" +
      '<p><span style="font-weight:bold">styled bold</span></p>' +
      '<p><span style="color: red">red text</span><span style="color: #333333">gray text</span></p>';
    lib.sections[0]!.questions.push(q);

    const zip = await JSZip.loadAsync(await writeDocx(lib));
    const documentXml = await zip.file("word/document.xml")!.async("string");

    // OOXML fixes the order of w:rPr children; an invalid sequence is silently dropped by Word.
    expect(documentXml).toContain('<w:rPr><w:b/><w:u w:val="single"/></w:rPr>');
    // th renders bold by default in browsers, so export does the same
    expect(documentXml).toMatch(/<w:b\/><\/w:rPr><w:t xml:space="preserve">Header<\/w:t>/);
    // strikethrough survives
    expect(documentXml).toMatch(/<w:strike\/><\/w:rPr><w:t xml:space="preserve">struck<\/w:t>/);
    // list items gain bullet markers and stay on separate lines
    expect(documentXml).toMatch(/• <\/w:t><\/w:r><w:r><w:t xml:space="preserve">first<\/w:t>/);
    expect(documentXml).toMatch(/first<\/w:t><\/w:r><w:r><w:br\/><\/w:r>/);
    // font-weight in style attributes counts as bold
    expect(documentXml).toMatch(/<w:b\/><\/w:rPr><w:t xml:space="preserve">styled bold<\/w:t>/);
    // headings render bold in browsers, so h3/h4 inside cells keep their bold in export
    expect(documentXml).toMatch(/<w:b\/><\/w:rPr><w:t xml:space="preserve">Heading cell<\/w:t>/);
    // chromatic text colors transfer, black and grays stay the document default
    expect(documentXml).toMatch(/<w:color w:val="FF0000"\/><\/w:rPr><w:t xml:space="preserve">red text<\/w:t>/);
    expect(documentXml).not.toContain("gray text</w:t></w:r><w:r><w:rPr>");
    expect(documentXml).toMatch(/<w:r><w:t xml:space="preserve">gray text<\/w:t>/);
  });
});
