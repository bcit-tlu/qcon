// SPDX-License-Identifier: MPL-2.0
import { readFileSync } from "node:fs";
import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { createLibrary, createQuestion, newId } from "../../model/factory.js";
import { BrightspaceCoursePackage } from "./coursePackage.js";
import { readCourseResource } from "./courseImport.js";
import { combineImportedLibraries } from "./courseMerge.js";
import { writeManifest, writeQuestionDb } from "./writer.js";
import { readQuiz } from "./reader.js";

function blobFromBytes(bytes: Uint8Array): Blob {
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return new Blob([buffer], { type: "application/zip" });
}

function libraryWithImage(src = "media/pic.png") {
  const lib = createLibrary("Imported Library");
  const q = createQuestion("MC");
  if (q.kind === "MC") {
    q.text = `<p>Picture <img src="${src}" /></p>`;
    q.answers = [{ id: newId("a"), html: "<p>Answer</p>", weight: 100 }];
  }
  lib.sections[0]!.title = "Section A";
  lib.sections[0]!.questions.push(q);
  return lib;
}

async function openPackage(zip: JSZip): Promise<BrightspaceCoursePackage> {
  const bytes = await zip.generateAsync({ type: "uint8array" });
  return BrightspaceCoursePackage.open(blobFromBytes(bytes));
}

describe("readCourseResource", () => {
  it("extracts a question library and inlines only referenced images", async () => {
    const zip = new JSZip();
    zip.file("imsmanifest.xml", writeManifest());
    zip.file("questiondb.xml", writeQuestionDb(libraryWithImage()));
    zip.file("media/pic.png", new Uint8Array([1, 2, 3, 4]));
    zip.file("unrelated/video.mp4", new Uint8Array(1024));

    const pkg = await openPackage(zip);
    try {
      const resource = pkg.resources.find((r) => r.kind === "question-library")!;
      const lib = await readCourseResource(pkg, resource);
      const question = lib.sections[0]!.questions[0]!;
      expect(lib.title).toBe("Imported Library");
      expect(question.text).toContain('src="data:image/png;base64,AQIDBA=="');
      expect(question.text).not.toContain("media/pic.png");
      expect(question.source?.ident).toMatch(/^OBJ_/);
      expect(question.source?.label).toMatch(/^QUES_/);
      expect(lib.importWarnings ?? []).toEqual([]);
    } finally {
      await pkg.close();
    }
  });

  it("falls back to package-root-relative image paths and reports missing files", async () => {
    const manifest = writeManifest().replace('href="questiondb.xml"', 'href="nested/questiondb.xml"');
    const zip = new JSZip();
    zip.file("imsmanifest.xml", manifest);
    zip.file(
      "nested/questiondb.xml",
      writeQuestionDb(libraryWithImage("media/pic.png")).replace(
        "</p>",
        '<img src="missing.png" /></p>',
      ),
    );
    zip.file("media/pic.png", new Uint8Array([5, 6, 7]));

    const pkg = await openPackage(zip);
    try {
      const lib = await readCourseResource(pkg, pkg.resources[0]!);
      const question = lib.sections[0]!.questions[0]!;
      expect(question.text).toContain('src="data:image/png;base64,BQYH"');
      expect(question.text).toContain('src="missing.png"');
      expect(lib.importWarnings?.[0]?.details?.join("\n")).toContain("missing.png");
      expect(lib.importWarnings?.[0]?.details?.join("\n")).toContain("nested/missing.png");
    } finally {
      await pkg.close();
    }
  });


  it("imports the real D2LExport question library and its Windows-style matimage files", async () => {
    const zip = new JSZip();
    zip.file("imsmanifest.xml", readFileSync("D2LExport/imsmanifest.xml", "utf8"));
    zip.file("questiondb.xml", readFileSync("D2LExport/questiondb.xml", "utf8"));
    zip.file("quizzing/20250421_130323.jpg", readFileSync("D2LExport/quizzing/20250421_130323.jpg"));

    const pkg = await openPackage(zip);
    try {
      const resource = pkg.resources.find((r) => r.kind === "question-library")!;
      const lib = await readCourseResource(pkg, resource);
      const questions = lib.sections.flatMap((section) => section.questions);
      const serialized = JSON.stringify(questions);

      expect(questions).toHaveLength(38);
      expect(lib.importWarnings?.some((w) => w.html.includes("unsupported question types"))).toBe(false);
      expect(lib.importWarnings?.some((w) => w.html.includes("Some images could not be imported"))).toBe(false);
      expect(serialized).not.toContain("quizzing");
      expect((serialized.match(/data:image\/jpeg;base64/g) ?? []).length).toBeGreaterThanOrEqual(3);
    } finally {
      await pkg.close();
    }
  });

  it("skips and reports unsupported question types instead of misreading them", async () => {
    const xml = writeQuestionDb(libraryWithImage()).replace(
      "<fieldentry>Multiple Choice</fieldentry>",
      "<fieldentry>Arithmetic</fieldentry>",
    );
    const zip = new JSZip();
    zip.file("imsmanifest.xml", writeManifest());
    zip.file("questiondb.xml", xml);

    const pkg = await openPackage(zip);
    try {
      const lib = await readCourseResource(pkg, pkg.resources[0]!);
      expect(lib.sections[0]!.questions).toEqual([]);
      const unsupportedWarning = lib.importWarnings?.find((w) => w.html.includes("not supported"));
      expect(unsupportedWarning?.html).toContain("Arithmetic");
      expect(unsupportedWarning?.details?.join("\n")).toContain("Arithmetic");
      expect(lib.importWarnings?.some((w) => w.html.includes("quiz settings"))).toBe(false);
    } finally {
      await pkg.close();
    }
  });

  it("resolves exact quiz item references from an unselected question library", async () => {
    const questionDb = writeQuestionDb(libraryWithImage());
    const label = questionDb.match(/<item[^>]*\blabel="([^"]+)"/)?.[1];
    expect(label).toBeTruthy();
    const quizResource = '<resource identifier="res_quiz" type="webcontent" d2l_2p0:material_type="d2lquiz" href="quizzes/quiz.xml" title="Referenced Quiz"/>';
    const manifest = writeManifest()
      .replace('href="questiondb.xml"', 'href="banks/questiondb.xml"')
      .replace("</resources>", `${quizResource}</resources>`);
    const quizXml = `<questestinterop><assessment title="Referenced Quiz"><section ident="RAND_1" title="Random Pool"><selection_ordering><selection selection_number="1"/></selection_ordering><itemref linkrefid="${label}"/></section></assessment></questestinterop>`;
    const zip = new JSZip();
    zip.file("imsmanifest.xml", manifest);
    zip.file("banks/questiondb.xml", questionDb);
    zip.file("quizzes/quiz.xml", quizXml);
    zip.file("banks/media/pic.png", new Uint8Array([1, 2, 3, 4]));

    const pkg = await openPackage(zip);
    try {
      const quiz = pkg.resources.find((r) => r.kind === "quiz")!;
      const lib = await readCourseResource(pkg, quiz);
      expect(lib.sections.flatMap((s) => s.questions)).toHaveLength(1);
      expect(lib.sections[0]?.questions[0]?.source?.label).toBe(label);
      expect(lib.sections[0]?.questions[0]?.text).toContain("data:image/png;base64");
      const poolWarning = lib.importWarnings?.find((w) => w.html.includes("Randomized question-pool"));
      expect(poolWarning?.details?.join("\n")).toContain("1 of 1 available question imported");
      expect(lib.importWarnings?.some((w) => w.html.includes("could not be imported"))).toBe(false);
    } finally {
      await pkg.close();
    }
  });

  it("resolves item references that carry d2l child elements", async () => {
    // real Brightspace quiz exports wrap references as <itemref linkrefid="..."><d2l_2p0:file/><d2l_2p0:points/>...</itemref>, not bare self-closed tags
    const questionDb = writeQuestionDb(libraryWithImage());
    const label = questionDb.match(/<item[^>]*\blabel="([^"]+)"/)?.[1];
    expect(label).toBeTruthy();
    const quizResource = '<resource identifier="res_quiz" type="webcontent" d2l_2p0:material_type="d2lquiz" href="quizzes/quiz.xml" title="Referenced Quiz"/>';
    const manifest = writeManifest()
      .replace('href="questiondb.xml"', 'href="banks/questiondb.xml"')
      .replace("</resources>", `${quizResource}</resources>`);
    const quizXml = `<questestinterop><assessment title="Referenced Quiz"><section ident="S1" title="Section 1">` +
      `<itemref linkrefid="${label}" d2l_2p0:page="1"><d2l_2p0:file href="questiondb.xml" /><d2l_2p0:points>1.000000000</d2l_2p0:points><d2l_2p0:difficulty>1</d2l_2p0:difficulty><d2l_2p0:isbonus>no</d2l_2p0:isbonus><d2l_2p0:ismandatory>no</d2l_2p0:ismandatory></itemref>` +
      `</section></assessment></questestinterop>`;
    const zip = new JSZip();
    zip.file("imsmanifest.xml", manifest);
    zip.file("banks/questiondb.xml", questionDb);
    zip.file("quizzes/quiz.xml", quizXml);
    zip.file("banks/media/pic.png", new Uint8Array([1, 2, 3, 4]));

    const pkg = await openPackage(zip);
    try {
      const quiz = pkg.resources.find((r) => r.kind === "quiz")!;
      const lib = await readCourseResource(pkg, quiz);
      expect(lib.sections.flatMap((s) => s.questions)).toHaveLength(1);
      expect(lib.sections[0]?.questions[0]?.source?.label).toBe(label);
      expect(lib.importWarnings?.some((w) => w.html.includes("could not be imported"))).toBe(false);
    } finally {
      await pkg.close();
    }
  });

  it("uses quiz itemref points instead of question-library default weighting", async () => {
    const library = createLibrary("Question Defaults");
    for (const points of [6, 2]) {
      const q = createQuestion("MC");
      q.points = points;
      if (q.kind === "MC") q.answers = [{ id: newId("a"), html: "<p>Answer</p>", weight: 100 }];
      library.sections[0]!.questions.push(q);
    }
    const questionDb = writeQuestionDb(library);
    const labels = [...questionDb.matchAll(/<item[^>]*\blabel="([^"]+)"/g)].map((m) => m[1]!);
    expect(labels).toHaveLength(2);
    const quizResource = '<resource identifier="res_quiz" type="webcontent" d2l_2p0:material_type="d2lquiz" href="quiz.xml" title="Quiz Overrides"/>';
    const manifest = writeManifest().replace("</resources>", `${quizResource}</resources>`);
    const quizXml = `<questestinterop><assessment title="Quiz Overrides"><section ident="S1" title="Section 1">` +
      labels.map((label, i) =>
        `<itemref linkrefid="${label}"><d2l_2p0:points>${i === 0 ? 3 : 4}.000000000</d2l_2p0:points></itemref>`
      ).join("") +
      `</section></assessment></questestinterop>`;
    const zip = new JSZip();
    zip.file("imsmanifest.xml", manifest);
    zip.file("questiondb.xml", questionDb);
    zip.file("quiz.xml", quizXml);

    const pkg = await openPackage(zip);
    try {
      const lib = await readCourseResource(pkg, pkg.resources.find((r) => r.kind === "quiz")!);
      expect(lib.sections.flatMap((s) => s.questions).map((q) => q.points)).toEqual([3, 4]);
    } finally {
      await pkg.close();
    }
  });

  it("reports exact item references that cannot be resolved in the package", async () => {
    const quizResource = '<resource identifier="res_quiz" type="webcontent" d2l_2p0:material_type="d2lquiz" href="quiz.xml" title="Broken Quiz"/>';
    const manifest = writeManifest().replace("</resources>", `${quizResource}</resources>`);
    const zip = new JSZip();
    zip.file("imsmanifest.xml", manifest);
    zip.file("questiondb.xml", writeQuestionDb(libraryWithImage()));
    zip.file(
      "quiz.xml",
      '<questestinterop><assessment title="Broken Quiz"><section ident="RAND_BROKEN" title="Random Pool"><itemref linkrefid="QUES_MISSING"/></section></assessment></questestinterop>',
    );

    const pkg = await openPackage(zip);
    try {
      const quiz = pkg.resources.find((r) => r.kind === "quiz")!;
      const lib = await readCourseResource(pkg, quiz);
      const warning = lib.importWarnings?.find((w) => w.html.includes("question references"));
      expect(warning?.details?.join("\n")).toContain("1 item reference skipped");
      expect(warning?.details?.join("\n")).toContain("Unresolved: QUES_MISSING");
      const poolWarning = lib.importWarnings?.find((w) => w.html.includes("Randomized question-pool"));
      expect(poolWarning?.details?.join("\n")).toContain("0 of 1 available question imported");
    } finally {
      await pkg.close();
    }
  });

  it("converts QTI matimage elements to images and inlines their package files", async () => {
    const questionDb = writeQuestionDb(libraryWithImage());
    const itemXml = questionDb.match(/<item\b[\s\S]*?<\/item>/)?.[0] ?? "";
    const withMatImage = itemXml.replace(
      /<\/mattext>(\s*)<\/material>/,
      '</mattext>$1</material><material><matimage uri="media/pic.png" width="20" height="30"/></material>',
    );
    expect(withMatImage).toContain("matimage");
    const zip = new JSZip();
    zip.file("imsmanifest.xml", writeManifest());
    zip.file(
      "questiondb.xml",
      `<questestinterop><objectbank><section title="Library">${withMatImage}</section></objectbank></questestinterop>`,
    );
    zip.file("media/pic.png", new Uint8Array([1, 2, 3, 4]));

    const pkg = await openPackage(zip);
    try {
      const lib = await readCourseResource(pkg, pkg.resources[0]!);
      const html = lib.sections[0]?.questions[0]?.text ?? "";
      expect(html).toContain('src="data:image/png;base64,AQIDBA=="');
      expect(html).toContain('width="20"');
      expect(html).toContain('height="30"');
      expect(lib.importWarnings ?? []).toEqual([]);
    } finally {
      await pkg.close();
    }
  });

  it("resolves Windows-style matimage paths from real Brightspace exports", async () => {
    const questionDb = writeQuestionDb(libraryWithImage());
    const itemXml = questionDb.match(/<item\b[\s\S]*?<\/item>/)?.[0] ?? "";
    const withMatImage = itemXml.replace(
      "</mattext>",
      '</mattext><matimage d2l_2p0:is_hidden="true" uri="quizzing\\20250421_130323.jpg">20250421_130323.jpg</matimage>',
    );
    const zip = new JSZip();
    zip.file("imsmanifest.xml", writeManifest());
    zip.file(
      "questiondb.xml",
      `<questestinterop><objectbank><section title="Library">${withMatImage}</section></objectbank></questestinterop>`,
    );
    zip.file("quizzing/20250421_130323.jpg", new Uint8Array([1, 2, 3, 4]));
    zip.file("media/pic.png", new Uint8Array([1, 2, 3, 4]));

    const pkg = await openPackage(zip);
    try {
      const lib = await readCourseResource(pkg, pkg.resources[0]!);
      expect(lib.sections[0]?.questions[0]?.text).toContain('src="data:image/jpeg;base64,AQIDBA=="');
      expect(lib.importWarnings ?? []).toEqual([]);
    } finally {
      await pkg.close();
    }
  });

  it("enforces image size limits without extracting oversized files", async () => {
    const zip = new JSZip();
    zip.file("imsmanifest.xml", writeManifest());
    zip.file("questiondb.xml", writeQuestionDb(libraryWithImage()));
    zip.file("media/pic.png", new Uint8Array([1, 2, 3, 4]));

    const pkg = await openPackage(zip);
    try {
      const lib = await readCourseResource(pkg, pkg.resources[0]!, { maxMediaBytes: 3 });
      expect(lib.sections[0]?.questions[0]?.text).toContain('src="media/pic.png"');
      const warning = lib.importWarnings?.find((w) => w.html.includes("could not be imported"));
      expect(warning?.details?.join("\n")).toContain("per-file limit");
    } finally {
      await pkg.close();
    }
  });

  it("reports embedded non-image media without extracting it", async () => {
    const source = libraryWithImage();
    const question = source.sections[0]!.questions[0]!;
    if (question.kind === "MC") {
      question.text = '<p>Video <video src="unrelated/video.mp4" controls="controls"></video> <a href="files/instructions.pdf">Instructions</a></p>';
    }
    const zip = new JSZip();
    zip.file("imsmanifest.xml", writeManifest());
    zip.file("questiondb.xml", writeQuestionDb(source));
    zip.file("unrelated/video.mp4", new Uint8Array(16));
    zip.file("files/instructions.pdf", new Uint8Array(16));

    const pkg = await openPackage(zip);
    try {
      const lib = await readCourseResource(pkg, pkg.resources[0]!);
      const html = lib.sections[0]?.questions[0]?.text ?? "";
      expect(html).toContain('src="unrelated/video.mp4"');
      const warning = lib.importWarnings?.find((w) => w.html.includes("could not be imported"));
      expect(warning?.details?.join("\n")).toContain("unrelated/video.mp4");
      expect(warning?.details?.join("\n")).toContain("video media is not supported");
      expect(warning?.details?.join("\n")).toContain("files/instructions.pdf");
      expect(warning?.details?.join("\n")).toContain("linked files are not embedded");
    } finally {
      await pkg.close();
    }
  });

  it("extracts supported questions and sections from a quiz assessment", async () => {
    const questionDb = writeQuestionDb(libraryWithImage());
    const itemXml = questionDb.match(/<item\b[\s\S]*?<\/item>/)?.[0] ?? "";
    expect(itemXml).toContain("<item");
    const quizXml = `<questestinterop><assessment ident="quiz" title="Midterm Quiz"><section ident="root" title="Root"><section ident="s1" title="Section 1">${itemXml}</section></section></assessment></questestinterop>`;
    const manifest = writeManifest()
      .replace('d2l_2p0:material_type="d2lquestionlibrary"', 'd2l_2p0:material_type="d2lquiz"')
      .replace('href="questiondb.xml"', 'href="quiz.xml"');
    const zip = new JSZip();
    zip.file("imsmanifest.xml", manifest);
    zip.file("quiz.xml", quizXml);
    zip.file("media/pic.png", new Uint8Array([1, 2, 3, 4]));

    const pkg = await openPackage(zip);
    try {
      const lib = await readCourseResource(pkg, pkg.resources[0]!);
      expect(lib.title).toBe("Midterm Quiz");
      expect(lib.sections[0]?.title).toBe("Section 1");
      expect(lib.sections[0]?.questions).toHaveLength(1);
      expect(lib.sections[0]?.questions[0]?.text).toContain("data:image/png;base64");
      const quizWarning = lib.importWarnings?.find((w) => w.html.includes("quiz settings"));
      expect(quizWarning?.html).toContain("imported as a question library");
      expect(quizWarning!.affectsDocxExport).toBeUndefined();
      expect(lib.importWarnings?.some((w) => w.html.includes("not supported"))).toBe(false);
    } finally {
      await pkg.close();
    }
  });

  it("reports unsupported quiz question types separately from quiz settings", () => {
    const questionDb = writeQuestionDb(libraryWithImage());
    const itemXml = questionDb.match(/<item\b[\s\S]*?<\/item>/)?.[0] ?? "";
    const unsupportedItemXml = itemXml.replace(
      "<fieldentry>Multiple Choice</fieldentry>",
      "<fieldentry>Arithmetic</fieldentry>",
    );
    expect(unsupportedItemXml).toContain("Arithmetic");

    const lib = readQuiz(`<questestinterop><assessment title="Unsupported Quiz"><section title="Section 1">${unsupportedItemXml}</section></assessment></questestinterop>`);
    const quizWarning = lib.importWarnings?.find((w) => w.html.includes("quiz settings"));
    const unsupportedWarning = lib.importWarnings?.find((w) => w.html.includes("not supported"));
    expect(quizWarning?.html).toContain("imported as a question library");
    expect(unsupportedWarning?.html).toContain("Arithmetic");
    expect(unsupportedWarning?.details?.join("\n")).toContain("Arithmetic");
  });

  it("carries package-level warnings into single-resource imports", async () => {
    const missing = '<resource identifier="res_missing" type="webcontent" d2l_2p0:material_type="d2lquestionlibrary" href="missing.xml" title="Missing Library"/>';
    const manifest = writeManifest().replace("</resources>", `${missing}</resources>`);
    const zip = new JSZip();
    zip.file("imsmanifest.xml", manifest);
    zip.file("questiondb.xml", writeQuestionDb(libraryWithImage()));

    const pkg = await openPackage(zip);
    try {
      const lib = await readCourseResource(pkg, pkg.resources[0]!);
      const warning = lib.importWarnings?.find((w) => w.html.includes("course-package entries"));
      expect(warning?.details?.join("\n")).toContain("Missing Library");
      expect(warning?.details?.join("\n")).toContain("missing.xml");
    } finally {
      await pkg.close();
    }
  });
});

describe("quiz assessment document order", () => {
  const mcItem = (ident: string, body: string) =>
    `<item ident="${ident}" label="${ident}"><itemmetadata><qtimetadata><qti_metadatafield><fieldlabel>qmd_questiontype</fieldlabel><fieldentry>Multiple Choice</fieldentry></qti_metadatafield></qtimetadata></itemmetadata>` +
    `<presentation><flow><material><mattext texttype="text/html">${body}</mattext></material><response_lid ident="${ident}_LID"><render_choice><flow_label class="Block"><response_label ident="${ident}_A"><flow_mat><material><mattext texttype="text/html">a</mattext></material></flow_mat></response_label></flow_label></render_choice></response_lid></flow></presentation>` +
    `<resprocessing><respcondition><conditionvar><varequal respident="${ident}_LID">${ident}_A</varequal></conditionvar><setvar action="Set">100</setvar></respcondition></resprocessing></item>`;

  it("keeps questions and nested sections in exact document order", () => {
    // mirrors real Brightspace quizzes where loose questions interleave with case-study subsections
    const quizXml = `<questestinterop><assessment title="Exam"><section ident="CONTAINER_SECTION">` +
      `<section ident="S1" title="Module 1">${mcItem("Q1", "first")}</section>` +
      `<section ident="S2" title="Module 4">` +
        mcItem("Q2", "m4-intro") +
        `<section ident="S2A" title="Case A">${mcItem("Q3", "case-a")}</section>` +
        mcItem("Q4", "m4-middle") +
        `<section ident="S2B" title="Case B">${mcItem("Q5", "case-b")}</section>` +
        mcItem("Q6", "m4-end") +
      `</section>` +
      mcItem("Q7", "loose") +
      `<section ident="S3" title="Module 5">${mcItem("Q8", "last")}</section>` +
      `</section></assessment></questestinterop>`;

    const lib = readQuiz(quizXml);
    const flat = lib.sections.flatMap((s) =>
      s.questions.map((q) => `${s.title}:${q.text.replace(/<[^>]+>/g, "")}`),
    );
    expect(flat).toEqual([
      "Module 1:first",
      "Module 4:m4-intro",
      "Module 4 / Case A:case-a",
      "Module 4:m4-middle",
      "Module 4 / Case B:case-b",
      "Module 4:m4-end",
      ":loose",
      "Module 5:last",
    ]);
  });
});

describe("quiz random pools", () => {
  it("imports embedded pool questions and reports the original selection rule", () => {
    const questionDb = writeQuestionDb(libraryWithImage());
    const itemXml = questionDb.match(/<item\b[\s\S]*?<\/item>/)?.[0] ?? "";
    const quizXml = `<questestinterop><assessment title="Pool Quiz"><section ident="RAND_1" title="Random Pool"><selection_ordering><selection selection_number="1"/></selection_ordering>${itemXml}</section></assessment></questestinterop>`;

    const lib = readQuiz(quizXml);
    expect(lib.sections[0]?.title).toBe("Random Pool");
    expect(lib.sections[0]?.questions).toHaveLength(1);
    const warning = lib.importWarnings?.find((w) => w.html.includes("question-pool"));
    expect(warning?.details?.join("\n")).toContain("1 of 1 available question imported");
    expect(warning?.details?.join("\n")).toContain("randomly selected 1");
  });
});

describe("combineImportedLibraries", () => {
  it("reports exact source-identifier duplicates even when question content differs", () => {
    const first = libraryWithImage();
    const second = libraryWithImage();
    const firstQuestion = first.sections[0]!.questions[0]!;
    const secondQuestion = second.sections[0]!.questions[0]!;
    firstQuestion.source = { label: "QUES_SHARED" };
    secondQuestion.source = { label: "QUES_SHARED" };
    if (firstQuestion.kind === "MC") firstQuestion.text = "<p>First version</p>";
    if (secondQuestion.kind === "MC") secondQuestion.text = "<p>Second version</p>";

    const combined = combineImportedLibraries("Course", [
      {
        resource: { id: "a", title: "Library A", kind: "question-library", href: "a.xml", path: "a.xml", uncompressedSize: 1 },
        library: first,
      },
      {
        resource: { id: "b", title: "Library B", kind: "question-library", href: "b.xml", path: "b.xml", uncompressedSize: 1 },
        library: second,
      },
    ]);
    expect(combined.importWarnings?.some((w) => w.html.includes("duplicate questions"))).toBe(true);
  });

  it("does not confuse different same-length image payloads during exact duplicate detection", () => {
    const first = libraryWithImage();
    const second = libraryWithImage();
    const firstQuestion = first.sections[0]!.questions[0]!;
    const secondQuestion = second.sections[0]!.questions[0]!;
    firstQuestion.text = '<p><img src="data:image/png;base64,AAAA"></p>';
    secondQuestion.text = '<p><img src="data:image/png;base64,BBBB"></p>';

    const combined = combineImportedLibraries("Course", [
      {
        resource: { id: "a", title: "Library A", kind: "question-library", href: "a.xml", path: "a.xml", uncompressedSize: 1 },
        library: first,
      },
      {
        resource: { id: "b", title: "Library B", kind: "question-library", href: "b.xml", path: "b.xml", uncompressedSize: 1 },
        library: second,
      },
    ]);
    expect(combined.importWarnings?.some((w) => w.html.includes("duplicate questions"))).toBe(false);
  });

  it("qualifies section titles when several resources are merged", () => {
    const first = libraryWithImage();
    const second = libraryWithImage();
    second.title = "Other";
    const combined = combineImportedLibraries("Course", [
      {
        resource: { id: "a", title: "Library A", kind: "question-library", href: "a.xml", path: "a.xml", uncompressedSize: 1 },
        library: first,
      },
      {
        resource: { id: "b", title: "Library B", kind: "question-library", href: "b.xml", path: "b.xml", uncompressedSize: 1 },
        library: second,
      },
    ]);
    expect(combined.title).toBe("Course");
    expect(combined.sections.map((s) => s.title)).toEqual([
      "Library A / Section A",
      "Library B / Section A",
    ]);
    expect(combined.importWarnings?.some((w) => w.html.includes("duplicate questions"))).toBe(true);
  });
});
