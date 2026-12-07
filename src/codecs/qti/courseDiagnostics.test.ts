// SPDX-License-Identifier: MPL-2.0
import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { BrightspaceCoursePackage } from "./coursePackage.js";
import { diagnoseCoursePackage, diagnoseCourseResource, scanCourseResourceDiagnostics } from "./courseDiagnostics.js";
import { writeManifest } from "./writer.js";

function blobFromBytes(bytes: Uint8Array): Blob {
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return new Blob([buffer], { type: "application/zip" });
}

const QUIZ_XML = `<questestinterop>
  <assessment ident="A1" title="Diagnostic Quiz">
    <section ident="root" title="Root">
      <section ident="RAND_123" title="Random Pool">
        <selection_ordering><selection selection_number="3"/></selection_ordering>
        <item d2l_2p0:id="42" ident="OBJ_42" label="QUES_42">
          <itemmetadata><qtimetadata><qti_metadatafield>
            <fieldlabel>qmd_questiontype</fieldlabel><fieldentry>Multiple Choice</fieldentry>
          </qti_metadatafield></qtimetadata></itemmetadata>
          <presentation><flow><material><mattext><![CDATA[<p><img src="media/pic.png?x=1" /></p>]]></mattext>
            <matimage uri="media/diagram.jpg" imagtype="image/jpeg"/></material></flow></presentation>
        </item>
        <itemref linkrefid="QUES_99"/>
      </section>
    </section>
  </assessment>
</questestinterop>`;

describe("course package diagnostics", () => {
  it("reports random pools, item identities, itemrefs, and media resolution", async () => {
    const manifest = writeManifest()
      .replace('d2l_2p0:material_type="d2lquestionlibrary"', 'd2l_2p0:material_type="d2lquiz"')
      .replace('href="questiondb.xml"', 'href="quiz.xml"');
    const zip = new JSZip();
    zip.file("imsmanifest.xml", manifest);
    zip.file("quiz.xml", QUIZ_XML);
    zip.file("media/pic.png", new Uint8Array([1]));
    zip.file("media/diagram.jpg", new Uint8Array([2]));

    const bytes = await zip.generateAsync({ type: "uint8array" });
    const pkg = await BrightspaceCoursePackage.open(blobFromBytes(bytes));
    try {
      const diagnostic = await diagnoseCourseResource(pkg, pkg.resources[0]!);
      expect(diagnostic.rootType).toBe("assessment");
      expect(diagnostic.totals.randomPools).toBe(1);
      expect(diagnostic.sections[1]).toMatchObject({
        ident: "RAND_123",
        depth: 1,
        isRandomPool: true,
        directItems: 1,
        directItemRefs: 1,
        selectionRule: "3",
      });
      expect(diagnostic.items[0]).toMatchObject({
        ident: "OBJ_42",
        label: "QUES_42",
        d2lId: "42",
        type: "Multiple Choice",
      });
      expect(diagnostic.itemRefs[0]?.linkrefid).toBe("QUES_99");
      expect(diagnostic.totals.packageMedia).toBe(2);
      expect(diagnostic.media.find((m) => m.reference.startsWith("media/pic.png"))).toMatchObject({
        tag: "img",
        status: "package-file",
        resolvedPath: "media/pic.png",
      });
      expect(diagnostic.media.find((m) => m.tag === "matimage")).toMatchObject({
        status: "package-file",
        resolvedPath: "media/diagram.jpg",
      });
    } finally {
      await pkg.close();
    }
  });

  it("parses escaped, CDATA, malformed, and raw XML media markup", async () => {
    const manifest = writeManifest()
      .replace('d2l_2p0:material_type="d2lquestionlibrary"', 'd2l_2p0:material_type="d2lquiz"')
      .replace('href="questiondb.xml"', 'href="quiz.xml"');
    const xml = `<questestinterop><objectbank><section><item><presentation><flow><material>
      <mattext texttype="text/html"><![CDATA[
        <p><img src=media/unquoted.png></p>
        <p><img src="media/gt.png?caption=a>b"></p>
        <video src="media/video.mp4"><source src="media/clip.webm"></video>
        <object data="media/object.bin"></object>
      ]]></mattext>
      <mattext texttype="text/html">&lt;p&gt;&lt;img src=&quot;media/escaped.png&quot;/&gt;&lt;/p&gt;</mattext>
      <mattext texttype="text/html"><p><img src="media/raw.png" /></p></mattext>
    </material></flow></presentation></item></section></objectbank></questestinterop>`;
    const zip = new JSZip();
    zip.file("imsmanifest.xml", manifest);
    zip.file("quiz.xml", xml);
    for (const path of [
      "media/unquoted.png",
      "media/gt.png",
      "media/video.mp4",
      "media/clip.webm",
      "media/object.bin",
      "media/escaped.png",
      "media/raw.png",
    ]) {
      zip.file(path, new Uint8Array([1]));
    }

    const bytes = await zip.generateAsync({ type: "uint8array" });
    const pkg = await BrightspaceCoursePackage.open(blobFromBytes(bytes));
    try {
      const diagnostic = scanCourseResourceDiagnostics(pkg, pkg.resources[0]!, xml);
      const references = diagnostic.media.map((m) => m.reference);
      expect(references).toEqual(expect.arrayContaining([
        "media/unquoted.png",
        "media/gt.png?caption=a>b",
        "media/video.mp4",
        "media/clip.webm",
        "media/object.bin",
        "media/escaped.png",
        "media/raw.png",
      ]));
      expect(diagnostic.totals.packageMedia).toBe(7);
      expect(diagnostic.media.find((m) => m.tag === "video")?.kind).toBe("video");
    } finally {
      await pkg.close();
    }
  });

  it("resolves random pool questions to library section paths and counts embedded questions", async () => {
    const libraryXml = `<questestinterop><objectbank>
      <section ident="SECT_root" title="Bank">
        <section ident="SECT_mod" title="Module 4">
          <item ident="OBJ_1" label="QUES_1"><itemmetadata><qtimetadata><qti_metadatafield>
            <fieldlabel>qmd_questiontype</fieldlabel><fieldentry>Multiple Choice</fieldentry>
          </qti_metadatafield></qtimetadata></itemmetadata></item>
        </section>
      </section>
    </objectbank></questestinterop>`;
    const quizXml = `<questestinterop><assessment ident="A1" title="Pool Quiz">
      <section ident="root" title="Root">
        <section ident="RAND_1" title="Random 1">
          <qtimetadata><qti_metadatafield>
            <fieldlabel>qmd_numberofitems</fieldlabel><fieldentry>1</fieldentry>
          </qti_metadatafield></qtimetadata>
          <item ident="OBJ_1" label="QUES_1" />
          <item ident="OBJ_9" label="QUES_9" />
        </section>
      </section>
    </assessment></questestinterop>`;
    const quizResource = '<resource identifier="res_quiz" type="webcontent" d2l_2p0:material_type="d2lquiz" href="quiz.xml" title="Pool Quiz"/>';
    const manifest = writeManifest().replace("</resources>", `${quizResource}</resources>`);
    const zip = new JSZip();
    zip.file("imsmanifest.xml", manifest);
    zip.file("questiondb.xml", libraryXml);
    zip.file("quiz.xml", quizXml);

    const bytes = await zip.generateAsync({ type: "uint8array" });
    const pkg = await BrightspaceCoursePackage.open(blobFromBytes(bytes));
    try {
      const diagnostics = await diagnoseCoursePackage(pkg);
      const quizDiag = diagnostics.find((d) => d.kind === "quiz")!;
      const pool = quizDiag.sections.find((s) => s.isRandomPool)!;
      expect(pool.selectionRule).toBe("1");
      expect(pool.poolQuestionsEmbedded).toBe(1);
      expect(pool.poolQuestionSources).toEqual([
        {
          sectionPath: "Bank → Module 4",
          resourceTitle: "Question Library",
          resourceKind: "question-library",
          count: 1,
        },
      ]);
    } finally {
      await pkg.close();
    }
  });
});

