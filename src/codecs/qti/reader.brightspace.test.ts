// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from "vitest";
import { readQuestionDb } from "./reader.js";

const D2L_NS = "http://desire2learn.com/xsd/d2lcp_v2p0";

function questionDb(items: string): string {
  return `<questestinterop><objectbank xmlns:d2l_2p0="${D2L_NS}" ident="QLIB_TEST"><section ident="SECT_TEST" title="Brightspace variations">${items}</section></objectbank></questestinterop>`;
}

function itemShell(ident: string, label: string, type: string, body: string, attrs = ""): string {
  return `<item d2l_2p0:id="${ident}" ident="OBJ_${ident}" label="${label}" ${attrs}><itemmetadata><qtimetadata><qti_metadatafield><fieldlabel>qmd_questiontype</fieldlabel><fieldentry>${type}</fieldentry></qti_metadatafield><qti_metadatafield><fieldlabel>qmd_weighting</fieldlabel><fieldentry>1.000000000</fieldentry></qti_metadatafield></qtimetadata></itemmetadata><itemproc_extension><d2l_2p0:difficulty>1</d2l_2p0:difficulty><d2l_2p0:isbonus>no</d2l_2p0:isbonus><d2l_2p0:ismandatory>no</d2l_2p0:ismandatory></itemproc_extension>${body}</item>`;
}

function htmlMaterial(html: string): string {
  return `<material><mattext texttype="text/html">${html.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</mattext></material>`;
}

function responseLabel(ident: string, html: string): string {
  return `<response_label ident="${ident}"><flow_mat>${htmlMaterial(html)}</flow_mat></response_label>`;
}

function feedback(ident: string, html: string): string {
  return `<itemfeedback ident="${ident}">${htmlMaterial(html)}</itemfeedback>`;
}

describe("Brightspace real-export QTI variants", () => {
  it("imports Brightspace MC answer feedback and partial weights", () => {
    const label = "QUES_3813090_4950641";
    const a1 = `${label}_A18878936`;
    const a2 = `${label}_A18878937`;
    const xml = questionDb(itemShell("9", label, "Multiple Choice", `
      <presentation><flow>${htmlMaterial("<p>MC text</p>")}<response_extension><d2l_2p0:display_style>1</d2l_2p0:display_style><d2l_2p0:enumeration>2</d2l_2p0:enumeration><d2l_2p0:grading_type>0</d2l_2p0:grading_type></response_extension><response_lid ident="${label}_LID" rcardinality="Single"><render_choice shuffle="yes"><flow_label class="Block">${responseLabel(a1, "<p>A</p>")}${responseLabel(a2, "<p>B</p>")}</flow_label></render_choice></response_lid></flow></presentation>
      <resprocessing><outcomes><decvar vartype="Integer" defaultval="0" varname="SCORE" minvalue="0" maxvalue="100" /></outcomes>
        <respcondition title="Response Condition1" continue="Yes"><conditionvar><varequal respident="${label}_LID">${a1}</varequal></conditionvar><setvar action="Set">100</setvar><displayfeedback feedbacktype="Response" linkrefid="${label}_IF18878936" /></respcondition>
        <respcondition title="Response Condition2" continue="Yes"><conditionvar><varequal respident="${label}_LID">${a2}</varequal></conditionvar><setvar action="Set">50</setvar><displayfeedback feedbacktype="Response" linkrefid="${label}_IF18878937" /></respcondition>
      </resprocessing>
      ${feedback(label, "<p>general</p>")}${feedback(`${label}_IF18878936`, "<p>Feedback A</p>")}${feedback(`${label}_IF18878937`, "<p>Feedback B</p>")}
    `));

    const q = readQuestionDb(xml).sections[0]!.questions[0]!;
    expect(q.kind).toBe("MC");
    if (q.kind !== "MC") return;
    expect(q.displayStyle).toBe("1");
    expect(q.answers.map((a) => a.feedback)).toEqual(["<p>Feedback A</p>", "<p>Feedback B</p>"]);
    expect(q.answers.map((a) => a.weight)).toEqual([100, 50]);
    const lib = readQuestionDb(xml);
    expect(lib.importWarnings?.some((w) => w.details?.some((d) => d.includes("custom answer weights"))) ?? false).toBe(false);
  });

  it("infers correctness and answer feedback from Brightspace all-or-nothing Multi-Select scoring", () => {
    const label = "QUES_3813107_4950671";
    const a1 = `${label}_A18879037`;
    const a2 = `${label}_A18879038`;
    const a3 = `${label}_A18879039`;
    const xml = questionDb(itemShell("1", label, "Multi-Select", `
      <presentation><flow>${htmlMaterial("<p>MS text</p>")}<response_extension><d2l_2p0:display_style>2</d2l_2p0:display_style><d2l_2p0:enumeration>4</d2l_2p0:enumeration><d2l_2p0:grading_type>0</d2l_2p0:grading_type></response_extension><response_lid ident="${label}_LID" rcardinality="Multiple"><render_choice shuffle="yes"><flow_label class="Block">${responseLabel(a1, "<p>1</p>")}${responseLabel(a2, "<p>2</p>")}${responseLabel(a3, "<p>3</p>")}</flow_label></render_choice></response_lid></flow></presentation>
      <resprocessing><outcomes><decvar vartype="Integer" defaultval="0" /></outcomes>
        <respcondition title="Scoring for the correct answers" continue="yes"><conditionvar><varequal respident="${label}_LID">${a1}</varequal><not><varequal respident="${label}_LID">${a2}</varequal><varequal respident="${label}_LID">${a3}</varequal></not></conditionvar><setvar action="Add">1</setvar></respcondition>
        <respcondition title="Scoring for the incorrect answers" continue="no"><conditionvar><and><not><varequal respident="${label}_LID">${a1}</varequal><not><varequal respident="${label}_LID">${a2}</varequal><varequal respident="${label}_LID">${a3}</varequal></not></not></and></conditionvar><setvar action="Add">0</setvar></respcondition>
      </resprocessing>
      ${feedback(`${label}_IF18879037`, "<p>feedback 1</p>")}${feedback(`${label}_IF18879038`, "<p>feedback 2</p>")}${feedback(`${label}_IF18879039`, "<p>feedback 3</p>")}
    `));

    const q = readQuestionDb(xml).sections[0]!.questions[0]!;
    expect(q.kind).toBe("MS");
    if (q.kind !== "MS") return;
    expect(q.gradingType).toBe(0);
    expect(q.answers.map((a) => a.isCorrect)).toEqual([true, false, false]);
    expect(q.answers.map((a) => a.feedback)).toEqual(["<p>feedback 1</p>", "<p>feedback 2</p>", "<p>feedback 3</p>"]);
  });

  it("preserves Matching and Ordering grading types and numeric-suffix ordering feedback", () => {
    const matLabel = "QUES_MAT";
    const ordLabel = "QUES_ORD";
    const mat = itemShell("m", matLabel, "Matching", `
      <presentation><flow>${htmlMaterial("<p>mat</p>")}<response_extension><d2l_2p0:grading_type>1</d2l_2p0:grading_type></response_extension><response_grp respident="${matLabel}_C1" rcardinality="Single">${htmlMaterial("<p>choice</p>")}<render_choice shuffle="yes"><flow_label class="Block">${responseLabel(`${matLabel}_M1`, "<p>match</p>")}</flow_label></render_choice></response_grp></flow></presentation>
      <resprocessing><respcondition><conditionvar><varequal respident="${matLabel}_C1">${matLabel}_M1</varequal></conditionvar><setvar varname="D2L_Correct" action="Add">1</setvar></respcondition></resprocessing>
    `);
    const ord = itemShell("o", ordLabel, "Ordering", `
      <presentation><flow>${htmlMaterial("<p>ord</p>")}<response_extension><d2l_2p0:grading_type>1</d2l_2p0:grading_type></response_extension><response_grp respident="${ordLabel}_O" rcardinality="Ordered"><render_choice shuffle="yes"><flow_label class="Block">${responseLabel(`${ordLabel}_O18879487`, "<p>first</p>")}${responseLabel(`${ordLabel}_O18879488`, "<p>second</p>")}</flow_label></render_choice></response_grp></flow></presentation>
      <resprocessing /><response_noise />
      ${feedback(`${ordLabel}_IF18879487`, "<p>first feedback</p>")}${feedback(`${ordLabel}_IF18879488`, "<p>second feedback</p>")}
    `);
    const qs = readQuestionDb(questionDb(mat + ord)).sections[0]!.questions;
    expect(qs[0]?.kind).toBe("MAT");
    if (qs[0]?.kind === "MAT") expect(qs[0].gradingType).toBe(1);
    expect(qs[1]?.kind).toBe("ORD");
    if (qs[1]?.kind === "ORD") {
      expect(qs[1].gradingType).toBe(1);
      expect(qs[1].items.map((i) => i.feedback)).toEqual(["<p>first feedback</p>", "<p>second feedback</p>"]);
    }
  });

  it("preserves fill-in-the-blank weights, case sensitivity, and input sizes", () => {
    const label = "QUES_3813171_4950780";
    const blank1 = `${label}_A18879500`;
    const blank2 = `${label}_A18879502`;
    const xml = questionDb(itemShell("f", label, "Fill in the Blanks", `
      <presentation><flow>${htmlMaterial("<p>before</p>")}<response_str ident="${blank1}_STR" rcardinality="Single"><render_fib rows="1" columns="32" prompt="Box" fibtype="String"><response_label ident="${blank1}_ANS" /></render_fib></response_str>${htmlMaterial("<p>middle</p>")}<response_str ident="${blank2}_STR" rcardinality="Single"><render_fib rows="1" columns="10" prompt="Box" fibtype="String"><response_label ident="${blank2}_ANS" /></render_fib></response_str></flow></presentation>
      <resprocessing><outcomes><decvar vartype="Integer" defaultval="0" /></outcomes>
        <respcondition><conditionvar><varequal case="no" respident="${blank1}_ANS">answer one</varequal></conditionvar><setvar action="Set">25.000000000</setvar></respcondition>
        <respcondition><conditionvar><varequal case="yes" respident="${blank2}_ANS">answer two</varequal></conditionvar><setvar action="Set">75.000000000</setvar></respcondition>
      </resprocessing>
    `));

    const q = readQuestionDb(xml).sections[0]!.questions[0]!;
    expect(q.kind).toBe("FIB");
    if (q.kind !== "FIB") return;
    const blanks = q.parts.filter((p) => p.part === "blank");
    expect(blanks.map((b) => b.part === "blank" ? b.weight : undefined)).toEqual([25, 75]);
    expect(blanks.map((b) => b.part === "blank" ? b.caseSensitive : undefined)).toEqual([undefined, true]);
    expect(blanks.map((b) => b.part === "blank" ? b.columns : undefined)).toEqual([32, 10]);
  });

  it("preserves long-answer response settings and initial text", () => {
    const label = "QUES_WR";
    const xml = questionDb(itemShell("w", label, "Long Answer", `
      <presentation><flow>${htmlMaterial("<p>write</p>")}<response_extension><d2l_2p0:has_signed_comments>yes</d2l_2p0:has_signed_comments><d2l_2p0:has_htmleditor>yes</d2l_2p0:has_htmleditor><d2l_2p0:has_fileupload>yes</d2l_2p0:has_fileupload></response_extension><response_str rcardinality="Multiple" ident="${label}_STR"><render_fib fibtype="String" prompt="Box" columns="90" rows="30"><response_label ident="${label}_LA" /></render_fib></response_str></flow></presentation>
      <initial_text><initial_text_material><flow_mat><material><mattext texttype="text/plain">initial response &lt;demo&gt;</mattext></material></flow_mat></initial_text_material></initial_text>
      <answer_key><answer_key_material><flow_mat>${htmlMaterial("<p>key</p>")}</flow_mat></answer_key_material></answer_key>
    `));

    const q = readQuestionDb(xml).sections[0]!.questions[0]!;
    expect(q.kind).toBe("WR");
    if (q.kind !== "WR") return;
    expect(q.initialText).toBe("initial response &lt;demo&gt;");
    expect(q.responseColumns).toBe(90);
    expect(q.responseRows).toBe(30);
    expect(q.hasHtmlEditor).toBe(true);
    expect(q.hasFileUpload).toBe(true);
    expect(q.hasSignedComments).toBe(true);
  });

  it("uses Ordering scoring positions rather than response-label display order", () => {
    const label = "QUES_ORD_SHUFFLED";
    const first = `${label}_O100`;
    const second = `${label}_O200`;
    const third = `${label}_O300`;
    const xml = questionDb(itemShell("os", label, "Ordering", `
      <presentation><flow>${htmlMaterial("<p>ord</p>")}<response_extension><d2l_2p0:grading_type>1</d2l_2p0:grading_type></response_extension><response_grp respident="${label}_O" rcardinality="Ordered"><render_choice shuffle="yes"><flow_label class="Block">${responseLabel(second, "<p>second</p>")}${responseLabel(third, "<p>third</p>")}${responseLabel(first, "<p>first</p>")}</flow_label></render_choice></response_grp></flow></presentation>
      <resprocessing>
        <respcondition title="Correct Condition"><conditionvar><varequal respident="${first}">1</varequal></conditionvar><setvar varname="D2L_Correct" action="Add">1</setvar></respcondition>
        <respcondition title="Correct Condition"><conditionvar><varequal respident="${second}">2</varequal></conditionvar><setvar varname="D2L_Correct" action="Add">1</setvar></respcondition>
        <respcondition title="Correct Condition"><conditionvar><varequal respident="${third}">3</varequal></conditionvar><setvar varname="D2L_Correct" action="Add">1</setvar></respcondition>
      </resprocessing>
    `));

    const q = readQuestionDb(xml).sections[0]!.questions[0]!;
    expect(q.kind).toBe("ORD");
    if (q.kind !== "ORD") return;
    expect(q.items.map((item) => item.html)).toEqual(["<p>first</p>", "<p>second</p>", "<p>third</p>"]);
  });


  it("normalizes nested HTML entities in Brightspace answer content", () => {
    const label = "QUES_ENTITY_REPAIR";
    const a1 = `${label}_A1`;
    const a2 = `${label}_A2`;
    const xml = questionDb(itemShell("entities", label, "Multiple Choice", `
      <presentation><flow>${htmlMaterial("<p>Question</p>")}<response_lid ident="${label}_LID" rcardinality="Single"><render_choice><flow_label class="Block">${responseLabel(a1, "<p>Denies history of fever&amp;nbsp;</p>")}${responseLabel(a2, "<p>Other&amp;mdash;choice</p>")}</flow_label></render_choice></response_lid></flow></presentation>
      <resprocessing><respcondition><conditionvar><varequal respident="${label}_LID">${a1}</varequal></conditionvar><setvar action="Set">100</setvar></respcondition><respcondition><conditionvar><varequal respident="${label}_LID">${a2}</varequal></conditionvar><setvar action="Set">0</setvar></respcondition></resprocessing>
    `));

    const q = readQuestionDb(xml).sections[0]!.questions[0]!;
    if (q.kind !== "MC") throw new Error("expected MC");
    expect(q.answers[0]?.html).toBe("<p>Denies history of fever&nbsp;</p>");
    expect(q.answers[1]?.html).toBe("<p>Other—choice</p>");
  });

  it("decodes entities in Brightspace plain-text answer content", () => {
    const label = "QUES_PLAIN_ENTITY";
    const a1 = `${label}_A1`;
    const a2 = `${label}_A2`;
    const plainLabel = (ident: string, value: string) =>
      `<response_label ident="${ident}"><flow_mat><material><mattext texttype="text/plain">${value}</mattext></material></flow_mat></response_label>`;
    const xml = questionDb(itemShell("plain-entities", label, "Multiple Choice", `
      <presentation><flow>${htmlMaterial("<p>Question</p>")}<response_lid ident="${label}_LID" rcardinality="Single"><render_choice><flow_label class="Block">${plainLabel(a1, "Denies history of fever&amp;nbsp;")}${plainLabel(a2, "Other")}</flow_label></render_choice></response_lid></flow></presentation>
      <resprocessing><respcondition><conditionvar><varequal respident="${label}_LID">${a1}</varequal></conditionvar><setvar action="Set">100</setvar></respcondition><respcondition><conditionvar><varequal respident="${label}_LID">${a2}</varequal></conditionvar><setvar action="Set">0</setvar></respcondition></resprocessing>
    `));

    const q = readQuestionDb(xml).sections[0]!.questions[0]!;
    if (q.kind !== "MC") throw new Error("expected MC");
    expect(q.answers[0]?.html).toBe("Denies history of fever\u00a0");
  });

  it("does not turn correctly encoded literal tags into markup", () => {
    const label = "QUES_LITERAL_TAGS";
    const a1 = `${label}_A1`;
    const xml = questionDb(itemShell("literal-tags", label, "Multiple Choice", `
      <presentation><flow>${htmlMaterial("<p>Use &lt;strong&gt; tags&nbsp;</p>")}<response_lid ident="${label}_LID" rcardinality="Single"><render_choice><flow_label class="Block">${responseLabel(a1, "<p>Answer</p>")}</flow_label></render_choice></response_lid></flow></presentation>
      <resprocessing><respcondition><conditionvar><varequal respident="${label}_LID">${a1}</varequal></conditionvar><setvar action="Set">100</setvar></respcondition></resprocessing>
    `));

    const q = readQuestionDb(xml).sections[0]!.questions[0]!;
    expect(q.text).toBe("<p>Use &lt;strong&gt; tags&nbsp;</p>");
  });

  it("flattens nested question-library sections with qualified titles", () => {
    const label = "QUES_NESTED";
    const a1 = `${label}_A1`;
    const a2 = `${label}_A2`;
    const mc = itemShell("n", label, "Multiple Choice", `
      <presentation><flow>${htmlMaterial("<p>nested</p>")}<response_lid ident="${label}_LID" rcardinality="Single"><render_choice><flow_label class="Block">${responseLabel(a1, "yes")}${responseLabel(a2, "no")}</flow_label></render_choice></response_lid></flow></presentation>
      <resprocessing><respcondition><conditionvar><varequal respident="${label}_LID">${a1}</varequal></conditionvar><setvar action="Set">100</setvar></respcondition><respcondition><conditionvar><varequal respident="${label}_LID">${a2}</varequal></conditionvar><setvar action="Set">0</setvar></respcondition></resprocessing>
    `);
    const xml = `<questestinterop><objectbank xmlns:d2l_2p0="${D2L_NS}"><section title="Library"><section title="Parent"><section title="Child">${mc}</section></section></section></objectbank></questestinterop>`;
    const lib = readQuestionDb(xml);
    expect(lib.sections.map((section) => section.title)).toEqual(["Parent / Child"]);
    expect(lib.sections[0]?.questions).toHaveLength(1);
  });
  it("retains every mattext node in one material", () => {
    const item = itemShell("multi-text", "QUES_MULTI_TEXT", "Long Answer", `
      <presentation><flow><material>
        <mattext texttype="text/html">&lt;p&gt;First&lt;/p&gt;</mattext>
        <mattext texttype="text/html">&lt;p&gt;Second&lt;/p&gt;</mattext>
      </material></flow></presentation>
    `);
    const q = readQuestionDb(questionDb(item)).sections[0]!.questions[0]!;
    expect(q.text).toBe("<p>First</p><p>Second</p>");
  });

  it("preserves FIB text/image order within material", () => {
    const item = itemShell("fib-order", "QUES_FIB_ORDER", "Fill in the Blanks", `
      <presentation><flow>
        <material>
          <mattext texttype="text/html"><![CDATA[Before ]]></mattext>
          <matimage uri="media/before.png" />
          <mattext texttype="text/html"><![CDATA[ After]]></mattext>
        </material>
        <response_str ident="QUES_FIB_ORDER_STR" rcardinality="Single"><render_fib fibtype="String"><response_label ident="QUES_FIB_ORDER_ANS" /></render_fib></response_str>
        <material><mattext texttype="text/html"><![CDATA[ End]]></mattext></material>
      </flow></presentation>
      <resprocessing><respcondition><conditionvar><varequal respident="QUES_FIB_ORDER_ANS">answer</varequal></conditionvar><setvar action="Set">100</setvar></respcondition></resprocessing>
    `);
    const q = readQuestionDb(questionDb(item)).sections[0]!.questions[0]!;
    if (q.kind !== "FIB") throw new Error("expected FIB");
    expect(q.parts.map((part) => part.part)).toEqual(["text", "blank", "text"]);
    expect(q.parts[0]).toMatchObject({ html: 'Before <img src="media/before.png" /> After' });
    expect(q.parts[2]).toMatchObject({ html: " End" });
  });

});
