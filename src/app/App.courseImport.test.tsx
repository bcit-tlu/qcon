// @vitest-environment happy-dom
// SPDX-License-Identifier: MPL-2.0
import React from "react";
import JSZip from "jszip";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createLibrary, createQuestion, newId } from "../model/factory.js";
import { writeManifest, writeQuestionDb } from "../codecs/qti/writer.js";

vi.mock("../editor/RichText.js", () => ({
  RichText: ({ value, onChange }: { value: string; onChange: (h: string) => void }) =>
    React.createElement("textarea", {
      value,
      onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => onChange(e.target.value),
    }),
}));

import { App } from "./App.js";

afterEach(cleanup);

function library(title: string) {
  const lib = createLibrary(title);
  const q = createQuestion("MC");
  if (q.kind === "MC") {
    q.text = `<p>${title} question</p>`;
    q.answers = [{ id: newId("a"), html: "<p>Answer</p>", weight: 100 }];
  }
  lib.sections[0]!.title = "Section";
  lib.sections[0]!.questions.push(q);
  return lib;
}

function fileFromBytes(bytes: Uint8Array, name: string): File {
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return new File([buffer], name, { type: "application/zip" });
}

async function twoLibraryZip(): Promise<Uint8Array> {
  const secondResource = '<resource identifier="res_q2" type="webcontent" d2l_2p0:material_type="d2lquestionlibrary" href="two/questiondb.xml" title="Library Two"/>';
  const manifest = writeManifest()
    .replace('href="questiondb.xml"', 'href="one/questiondb.xml"')
    .replace('title="Question Library"', 'title="Library One"')
    .replace("</resources>", `${secondResource}</resources>`);
  const zip = new JSZip();
  zip.file("imsmanifest.xml", manifest);
  zip.file("one/questiondb.xml", writeQuestionDb(library("Library One")));
  zip.file("two/questiondb.xml", writeQuestionDb(library("Library Two")));
  zip.file("unrelated.bin", new Uint8Array(1024 * 1024));
  return zip.generateAsync({ type: "uint8array" });
}

async function oneLibraryZip(title: string): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file("imsmanifest.xml", writeManifest());
  zip.file("questiondb.xml", writeQuestionDb(library(title)));
  return zip.generateAsync({ type: "uint8array" });
}

describe("course package import flow", () => {
  it("shows discovered libraries, imports multiple selections, and merges sections", async () => {
    const file = fileFromBytes(await twoLibraryZip(), "course.zip");
    const fullRead = vi.spyOn(file, "arrayBuffer");
    const { container } = render(<App />);
    const input = container.querySelector('input[type="file"]');
    expect(input).toBeTruthy();

    fireEvent.change(input!, { target: { files: [file] } });
    fireEvent.click(screen.getByRole("button", { name: "Import File" }));

    expect(await screen.findByRole("heading", { name: "Choose course content to import" })).toBeTruthy();
    expect((await screen.findAllByText(/^1 question$/)).length).toBe(2);
    fireEvent.click(screen.getByLabelText(/Library One/));
    fireEvent.click(screen.getByLabelText(/Library Two/));
    fireEvent.click(screen.getByRole("button", { name: "Import selected" }));

    expect(await screen.findByRole("heading", { name: "course", level: 2 })).toBeTruthy();
    expect(screen.getAllByText("Library One / Section").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Library Two / Section").length).toBeGreaterThan(0);
    expect(fullRead).not.toHaveBeenCalled();
  });

  it("starts a fresh undo session when another file is imported", async () => {
    const { container } = render(<App />);
    const importFromLanding = async (title: string) => {
      const file = fileFromBytes(await oneLibraryZip(title), `${title}.zip`);
      fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [file] } });
      fireEvent.click(screen.getByRole("button", { name: "Import File" }));
      expect(await screen.findByRole("heading", { name: title, level: 2 })).toBeTruthy();
    };

    await importFromLanding("First");
    fireEvent.click(screen.getByRole("button", { name: "Edit all" }));
    fireEvent.change(screen.getByDisplayValue("First"), { target: { value: "First edited" } });
    expect((screen.getByTitle("Undo (Ctrl+Z)") as HTMLButtonElement).disabled).toBe(false);

    const second = fileFromBytes(await oneLibraryZip("Second"), "Second.zip");
    fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [second] } });
    expect(await screen.findByRole("heading", { name: "Second", level: 2 })).toBeTruthy();
    expect((screen.getByTitle("Undo (Ctrl+Z)") as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTitle("Redo (Ctrl+Y)") as HTMLButtonElement).disabled).toBe(true);
  });
});
