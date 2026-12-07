// @vitest-environment happy-dom
// SPDX-License-Identifier: MPL-2.0
// Shallow render tests for editor components.

import React from "react";
import DOMPurify from "dompurify";
import { describe, expect, it, vi } from "vitest";

// HugeRTE accesses window at module scope; stub it out for tests
vi.mock("./RichText.js", () => ({
  RichText: ({ value, onChange, placeholder }: { value: string; onChange: (h: string) => void; placeholder?: string }) =>
    React.createElement("textarea", {
      "data-testid": "rich-text",
      value,
      placeholder,
      onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => onChange(e.target.value),
    }),
}));

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach } from "vitest";
import { createLibrary, createQuestion } from "../model/factory.js";
import type { Question } from "../model/types.js";

afterEach(cleanup);
import { LibraryPreview } from "./Preview.js";
import { LibraryEditor } from "./LibraryEditor.js";
import { LibrarySummary } from "./Summary.js";
import { QuestionEditor } from "./QuestionEditor.js";

const lib = () => createLibrary("Test Library");

describe("LibraryPreview", () => {
  it("renders the library title", () => {
    render(
      <LibraryPreview library={lib()} enumeration="4" onEditQuestion={() => {}} onEditSection={() => {}} />,
    );
    expect(screen.getByRole("heading", { name: "Test Library" })).toBeTruthy();
  });

  it("shows question count per section", () => {
    const library = lib();
    const sec = library.sections[0]!;
    sec.questions.push(createQuestion("MC"), createQuestion("TF"));
    const { container } = render(
      <LibraryPreview library={library} enumeration="4" onEditQuestion={() => {}} onEditSection={() => {}} />,
    );
    const numbers = container.querySelectorAll(".q-number");
    expect(numbers).toHaveLength(2);
    expect(numbers[0]!.textContent).toBe("1.");
    expect(numbers[1]!.textContent).toBe("2.");
  });

  it("calls onEditQuestion when Edit is clicked", () => {
    const library = lib();
    const q = createQuestion("MC");
    library.sections[0]!.questions.push(q);
    const onEdit = vi.fn();
    render(
      <LibraryPreview library={library} enumeration="4" onEditQuestion={onEdit} onEditSection={() => {}} />,
    );
    screen.getByRole("button", { name: "Edit" }).click();
    expect(onEdit).toHaveBeenCalledWith(q.id);
  });

  it("calls onEditSection when the section Edit is clicked", () => {
    const library = lib();
    const sec = library.sections[0]!;
    sec.title = "Section A";
    const onEditSection = vi.fn();
    render(
      <LibraryPreview library={library} enumeration="4" onEditQuestion={() => {}} onEditSection={onEditSection} />,
    );
    screen.getByRole("button", { name: "Edit section" }).click();
    expect(onEditSection).toHaveBeenCalledWith(sec.id);
  });

  it("shows a section edit button even for an untitled single section", () => {
    const library = lib();
    library.sections[0]!.title = "";
    const onEditSection = vi.fn();
    render(
      <LibraryPreview library={library} enumeration="4" onEditQuestion={() => {}} onEditSection={onEditSection} />,
    );
    screen.getByRole("button", { name: "Edit section" }).click();
    expect(onEditSection).toHaveBeenCalledWith(library.sections[0]!.id);
  });

  it("renders qualified sections recursively inside the main section without invented headings", () => {
    const library = lib();
    library.sections = [
      "Module 1 Section",
      "Module 2 Section",
      "Module 2 Section / Module 2 subsection",
      "",
    ].map((title, i) => ({
      id: `section-${i}`,
      title,
      shuffle: false,
      questions: [createQuestion("WR")],
    }));
    const { container } = render(
      <LibraryPreview library={library} enumeration="4" onEditQuestion={() => {}} onEditSection={() => {}} />,
    );

    const root = container.querySelector(".preview-root")!;
    const module2 = root.querySelector('[data-section-title="Module 2 Section"]')!;
    expect(root.getAttribute("data-section-title")).toBe("Test Library");
    expect(module2.querySelector('[data-section-title="Module 2 subsection"]')).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Section 4" })).toBeNull();
    expect([...container.querySelectorAll(".q-number")].map((el) => el.textContent)).toEqual(["1.", "2.", "3.", "4."]);
    const rootChildren = root.querySelector(".preview-section-children")!;
    const looseRuns = [...rootChildren.children].filter((el) => el.classList.contains("preview-question-run"));
    expect(looseRuns).toHaveLength(1);
    expect(looseRuns[0]!.querySelector(".preview-section-edit")).toBeNull();
  });

  it("shows validation errors", () => {
    const library = lib();
    library.sections[0]!.questions.push(createQuestion("MC"));
    render(
      <LibraryPreview library={library} enumeration="4" onEditQuestion={() => {}} onEditSection={() => {}} />,
    );
    expect(screen.getByText(/error\(s\)/)).toBeTruthy();
  });
});

describe("LibraryEditor", () => {
  it("renders title input", () => {
    render(<LibraryEditor library={lib()} onChange={() => {}} />);
    expect(screen.getByDisplayValue("Test Library")).toBeTruthy();
  });

  it("shows validation summary", () => {
    const library = lib();
    library.sections[0]!.questions.push(createQuestion("MC"));
    const { container } = render(<LibraryEditor library={library} onChange={() => {}} />);
    expect(container.querySelector(".val-error")).toBeTruthy();
  });

  it("renders sections and add button", () => {
    render(<LibraryEditor library={lib()} onChange={() => {}} />);
    expect(screen.getByRole("button", { name: "+ Add section" })).toBeTruthy();
  });
});

describe("LibrarySummary", () => {
  it("shows the library title above the first table", () => {
    const library = lib();
    library.title = "NSER 7110 Final Exam 2022";
    render(<LibrarySummary library={library} />);
    const heading = screen.getByRole("heading", { name: "NSER 7110 Final Exam 2022" });
    expect(heading.className).toBe("summary-title");
    expect(heading.nextElementSibling?.className).toContain("summary-table");
  });

  it("counts embedded images in every HTML-bearing field", () => {
    const library = lib();
    const q = createQuestion("MC");
    q.text = "<p>Question</p>";
    if (q.kind !== "MC") throw new Error("expected MC");
    q.answers[0]!.html = '<p><img src="data:image/png;base64,AAAA"></p>';
    q.answers[0]!.feedback = '<p><img src="data:image/png;base64,BBBB"></p>';
    library.sections[0]!.questions.push(q);
    render(<LibrarySummary library={library} />);
    expect(screen.getByText("Image").closest("tr")?.textContent).toContain("2");
  });
});

describe("QuestionEditor", () => {
  it("renders kind badge", () => {
    const q = createQuestion("MC");
    render(
      <QuestionEditor question={q} onChange={() => {}} onRemove={() => {}} onMove={() => {}} />,
    );
    const badges = screen.getAllByText("Multiple Choice");
    expect(badges.length).toBeGreaterThan(0);
    expect(badges[0]!.className).toContain("kind-badge");
  });

  it("shows points input", () => {
    const q = createQuestion("MC");
    q.points = 5;
    render(
      <QuestionEditor question={q} onChange={() => {}} onRemove={() => {}} onMove={() => {}} />,
    );
    expect(screen.getByDisplayValue("5")).toBeTruthy();
  });

  it("keeps matching premise and response HTML in rich-text controls", () => {
    const q = createQuestion("MAT");
    if (q.kind !== "MAT") throw new Error("expected MAT");
    q.matches = [{ id: "mm1", html: "<p><em>Answer</em></p>" }];
    q.choices = [{ id: "mc1", html: "<p><strong>Term</strong></p>", correctMatchIds: ["mm1"] }];
    render(<QuestionEditor question={q} onChange={() => {}} />);
    expect(screen.getByDisplayValue("<p><strong>Term</strong></p>")).toBeTruthy();
    expect(screen.getByDisplayValue("<p><em>Answer</em></p>")).toBeTruthy();
  });

  it("edits Multiple Choice custom percentage weights directly", () => {
    const q = createQuestion("MC");
    const onChange = vi.fn();
    const { container } = render(<QuestionEditor question={q} onChange={onChange} />);
    const weightInput = container.querySelectorAll<HTMLInputElement>(".weight-field input")[1]!;
    fireEvent.change(weightInput, { target: { value: "50" } });
    const next = onChange.mock.calls[0]?.[0];
    if (next?.kind !== "MC") throw new Error("expected updated MC");
    expect(next.answers[1]!.weight).toBe(50);
  });

  it("keeps commas inside Fill in the Blanks accepted answers", () => {
    const q = createQuestion("FIB");
    const onChange = vi.fn();
    render(<QuestionEditor question={q} onChange={onChange} />);
    fireEvent.change(screen.getByPlaceholderText("Answer 1"), {
      target: { value: "yes, perhaps" },
    });
    const next = onChange.mock.calls[0]?.[0] as Question | undefined;
    if (next?.kind !== "FIB") throw new Error("expected updated FIB");
    const blank = next.parts.find((part) => part.part === "blank");
    if (!blank || blank.part !== "blank") throw new Error("expected blank");
    expect(blank.answers).toEqual(["yes, perhaps"]);
  });
});

describe("Preview sanitization", () => {
  it("keeps MathML, tables, and sup/sub from imported docx content", () => {
    const library = lib();
    const q = createQuestion("WR");
    q.text =
      `<p>E = mc<sup>2</sup>, H<sub>2</sub>O</p>` +
      `<table><tr><td>H1</td></tr><tr><td>a</td></tr></table>` +
      `<p><math xmlns="http://www.w3.org/1998/Math/MathML"><mfrac><mn>1</mn><mn>2</mn></mfrac></math></p>`;
    library.sections[0]!.questions.push(q);
    const { container } = render(
      <LibraryPreview library={library} enumeration="4" onEditQuestion={() => {}} onEditSection={() => {}} />,
    );
    const qText = container.querySelector(".q-text")!;
    expect(qText.querySelector("sup")).toBeTruthy();
    expect(qText.querySelector("sub")).toBeTruthy();
    expect(qText.querySelector("table td")).toBeTruthy();
    expect(qText.querySelector("math mfrac")).toBeTruthy();
  });

  it("renders answer feedback as sanitized HTML and highlights custom weights", () => {
    const library = lib();
    const q = createQuestion("MC");
    q.text = "<p>Weighted</p>";
    if (q.kind !== "MC") throw new Error("expected MC");
    q.answers = [
      { id: "a1", html: "<p>First</p>", weight: 50, feedback: "<p>Review <strong>chapter 2</strong></p>" },
      { id: "a2", html: "<p>Second</p>", weight: 50 },
    ];
    library.sections[0]!.questions.push(q);
    const { container } = render(
      <LibraryPreview library={library} enumeration="4" onEditQuestion={() => {}} onEditSection={() => {}} />,
    );
    expect(container.querySelectorAll("li.correct")).toHaveLength(2);
    expect(container.querySelector(".meta-line strong")?.textContent).toBe("chapter 2");
    expect(screen.queryByText(/<p>Review/)).toBeNull();
  });

  it("does not resanitize unchanged HTML, but updates changed content", () => {
    const library = lib();
    const q = createQuestion("WR");
    q.text = "<p>Original content</p>";
    library.sections[0]!.questions.push(q);
    const sanitize = vi.spyOn(DOMPurify, "sanitize");
    try {
      const { rerender } = render(
        <LibraryPreview library={library} enumeration="4" onEditQuestion={() => {}} onEditSection={() => {}} />,
      );
      const initialCalls = sanitize.mock.calls.length;
      expect(initialCalls).toBeGreaterThan(0);

      rerender(
        <LibraryPreview library={library} enumeration="5" onEditQuestion={() => {}} onEditSection={() => {}} />,
      );
      expect(sanitize).toHaveBeenCalledTimes(initialCalls);

      const changed = {
        ...library,
        sections: library.sections.map((section) => ({
          ...section,
          questions: section.questions.map((question) =>
            question.id === q.id ? { ...question, text: "<p>Changed content</p>" } : question,
          ),
        })),
      };
      rerender(
        <LibraryPreview library={changed} enumeration="5" onEditQuestion={() => {}} onEditSection={() => {}} />,
      );
      expect(screen.getByText("Changed content")).toBeTruthy();
      expect(sanitize.mock.calls.length).toBeGreaterThan(initialCalls);
    } finally {
      sanitize.mockRestore();
    }
  });
});
