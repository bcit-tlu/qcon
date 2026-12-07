// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from "vitest";
import { createLibrary, createQuestion, newId } from "../../model/factory.js";
import { validateLibrary } from "../../model/validate.js";
import { writeQuestionDb, writeManifest } from "./writer.js";
import { readQuestionDb } from "./reader.js";
import { writeScormZip } from "./zip.js";
import JSZip from "jszip";

const OPTS = { timestamp: 1755565200000, random: () => 0.5 };

function sampleLibrary() {
  const lib = createLibrary("Midterm Exam");
  const section = lib.sections[0]!;

  const mc = createQuestion("MC");
  if (mc.kind === "MC") {
    mc.title = "Addition";
    mc.text = "<p>What is 2 + 2?</p>";
    mc.points = 2;
    mc.answers = [
      { id: newId("a"), html: "<p>3</p>", weight: 0 },
      { id: newId("a"), html: "<p>4</p>", weight: 100 },
      { id: newId("a"), html: "<p>5</p>", weight: 0 },
    ];
  }
  const tf = createQuestion("TF");
  if (tf.kind === "TF") {
    tf.text = "<p>The sky is blue.</p>";
    tf.trueWeight = 100;
    tf.falseWeight = 0;
  }
  section.questions.push(mc, tf);
  return lib;
}

describe("QTI writer", () => {
  it("emits objectbank with the library title as base section", () => {
    const xml = writeQuestionDb(sampleLibrary(), OPTS);
    expect(xml).toContain("<questestinterop>");
    expect(xml).toContain('ident="QLIB_');
    expect(xml).toContain('title="Midterm Exam"');
  });

  it("marks the correct MC answer with weight 100", () => {
    const xml = writeQuestionDb(sampleLibrary(), OPTS);
    const conditions = xml.match(/<respcondition[^>]*title="Response Condition \d"/g);
    expect(conditions).toHaveLength(5); // 3 MC + 2 TF
    expect(xml).toMatch(/<response_lid[^>]*rcardinality="Single"[^>]*>/);
    expect((xml.match(/<itemfeedback/g) ?? [])).toHaveLength(5);
    expect(xml).toContain(">100<");
  });

  it("writes qmd metadata with question type and points", () => {
    const xml = writeQuestionDb(sampleLibrary(), OPTS);
    expect(xml).toContain("<fieldlabel>qmd_questiontype</fieldlabel>");
    expect(xml).toContain("<fieldentry>Multiple Choice</fieldentry>");
    expect(xml).toContain("<fieldentry>2.0000</fieldentry>");
  });


  it("writes explicit increments for Multi-Select correctness outcomes", () => {
    const lib = createLibrary("Multi");
    const ms = createQuestion("MS");
    if (ms.kind !== "MS") throw new Error("expected MS");
    ms.answers = [
      { id: newId("a"), html: "right", isCorrect: true },
      { id: newId("a"), html: "wrong", isCorrect: false },
    ];
    lib.sections[0]!.questions.push(ms);

    const xml = writeQuestionDb(lib, OPTS);
    expect(xml).toContain('varname="D2L_Correct" action="Add">1<');
    expect(xml).toContain('varname="D2L_Incorrect" action="Add">1<');
  });


  it("writes Brightspace legacy scoring for all-or-nothing Multi-Select", () => {
    const lib = createLibrary("Multi");
    const ms = createQuestion("MS");
    if (ms.kind !== "MS") throw new Error("expected MS");
    ms.gradingType = 0;
    ms.answers = [
      { id: newId("a"), html: "right", isCorrect: true },
      { id: newId("a"), html: "wrong", isCorrect: false },
    ];
    lib.sections[0]!.questions.push(ms);

    const xml = writeQuestionDb(lib, OPTS);
    expect(xml).toContain('title="Scoring for the correct answers"');
    expect(xml).toContain('title="Scoring for the incorrect answers"');
    expect(xml).toContain('<setvar action="Add">1</setvar>');
    expect(xml).not.toContain('varname="D2L_Correct"');
  });

  it("emits a manifest with the question-library resource", () => {
    const manifest = writeManifest();
    expect(manifest).toContain('identifier="MANIFEST_1"');
    expect(manifest).toContain('d2l_2p0:material_type="d2lquestionlibrary"');
    expect(manifest).toContain('href="questiondb.xml"');
  });

  it("packages a valid zip with questiondb + manifest", async () => {
    const bytes = await writeScormZip(sampleLibrary(), OPTS);
    const zip = await JSZip.loadAsync(bytes);
    expect(zip.file("questiondb.xml")).toBeTruthy();
    expect(zip.file("imsmanifest.xml")).toBeTruthy();
  });

  it("extracts data-URI images into a unique assessment-assets folder", async () => {
    const lib = sampleLibrary();
    const q = lib.sections[0]!.questions[0]!;
    q.text = '<p>Pic <img src="data:image/png;base64,iVBORw0KGgo=" /></p>';
    if (q.kind === "MC") q.answers[0]!.feedback = '<p><img src="data:image/png;base64,iVBORw0KGgo=" /></p>';
    const bytes = await writeScormZip(lib, OPTS);
    const zip = await JSZip.loadAsync(bytes);
    const folder = "assessment-assets/midterm-exam-mehu6xs0";
    const path = `${folder}/image_1.png`;
    expect(zip.file(path)).toBeTruthy();
    expect(zip.file(`${folder}/image_2.png`)).toBeNull();
    expect(zip.file("assessment-assets/midterm-exam/image_1.png")).toBeNull();
    const db = await zip.file("questiondb.xml")!.async("string");
    expect(db).toContain(`src="${path}"`);
    expect(db).not.toContain("data:image/png");
  });

  it("extracts data-URI images from answer feedback and long-answer fields", async () => {
    const lib = sampleLibrary();
    const mc = lib.sections[0]!.questions[0]!;
    if (mc.kind !== "MC") throw new Error("expected MC");
    mc.answers[0]!.feedback = '<p><img src="data:image/png;base64,iVBORw0KGgo=" /></p>';
    const wr = createQuestion("WR");
    if (wr.kind !== "WR") throw new Error("expected WR");
    wr.text = "write";
    wr.initialText = '<p><img src="data:image/png;base64,aVBORw0KGgo=" /></p>';
    lib.sections[0]!.questions.push(wr);

    const bytes = await writeScormZip(lib, OPTS);
    const zip = await JSZip.loadAsync(bytes);
    expect(zip.file("assessment-assets/midterm-exam-mehu6xs0/image_1.png")).toBeTruthy();
    expect(zip.file("assessment-assets/midterm-exam-mehu6xs0/image_2.png")).toBeTruthy();
    const db = await zip.file("questiondb.xml")!.async("string");
    expect(db).not.toContain("data:image/png");
  });

  it("writes long-answer initial text as Brightspace plain text", () => {
    const lib = createLibrary("Written");
    const wr = createQuestion("WR");
    if (wr.kind !== "WR") throw new Error("expected WR");
    wr.text = "<p>write</p>";
    wr.initialText = "initial response &lt;demo&gt;<br />next line";
    lib.sections[0]!.questions.push(wr);

    const xml = writeQuestionDb(lib, OPTS);
    expect(xml).toContain('<mattext texttype="text/plain">');
    const roundTripped = readQuestionDb(xml).sections.flatMap((section) => section.questions)[0]!;
    expect(roundTripped.kind).toBe("WR");
    if (roundTripped.kind === "WR") expect(roundTripped.initialText).toBe(wr.initialText);
  });

  it("strips rich markup from plain initial text while retaining line breaks", () => {
    const lib = createLibrary("Written");
    const wr = createQuestion("WR");
    if (wr.kind !== "WR") throw new Error("expected WR");
    wr.text = "<p>write</p>";
    wr.initialText = "<p>Start <strong>here</strong></p><p>Next line</p>";
    lib.sections[0]!.questions.push(wr);

    const xml = writeQuestionDb(lib, OPTS);
    expect(xml).toContain("Start here\nNext line");
    expect(xml).not.toContain("<strong>");
    const decoded = readQuestionDb(xml).sections.flatMap((section) => section.questions)[0]!;
    if (decoded.kind !== "WR") throw new Error("expected decoded WR");
    expect(decoded.initialText).toBe("Start here<br />Next line");
  });

  it("honours a custom media folder", async () => {
    const lib = sampleLibrary();
    const q = lib.sections[0]!.questions[0]!;
    q.text = '<p>Pic <img src="data:image/png;base64,iVBORw0KGgo=" /></p>';
    const bytes = await writeScormZip(lib, { ...OPTS, mediaFolder: "assets/m3" });
    const zip = await JSZip.loadAsync(bytes);
    expect(zip.file("assets/m3/image_1.png")).toBeTruthy();
    const db = await zip.file("questiondb.xml")!.async("string");
    expect(db).toContain('src="assets/m3/image_1.png"');
  });
});

describe("validation", () => {
  it("passes a well-formed library", () => {
    const result = validateLibrary(sampleLibrary());
    expect(result.errorCount).toBe(0);
  });

  it("flags an MC question without a correct answer", () => {
    const lib = sampleLibrary();
    const mc = lib.sections[0]!.questions[0]!;
    if (mc.kind === "MC") mc.answers.forEach((a) => (a.weight = 0));
    const result = validateLibrary(lib);
    expect(result.errorCount).toBeGreaterThan(0);
    expect(result.issues[0]?.message).toContain("No correct answer");
  });
});
