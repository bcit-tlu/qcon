// SPDX-License-Identifier: MPL-2.0
import JSZip from "jszip";
import { BlobWriter, TextReader, ZipWriter } from "@zip.js/zip.js";
import { describe, expect, it, vi } from "vitest";
import {
  BrightspaceCoursePackage,
  resolvePackagePath,
} from "./coursePackage.js";
import { parseCourseManifest } from "./courseManifest.js";

const MANIFEST = `<?xml version="1.0" encoding="UTF-8"?>
<manifest identifier="D2L_TEST" xmlns:d2l_2p0="http://desire2learn.com/xsd/d2lcp_v2p0" xmlns="http://www.imsglobal.org/xsd/imscp_v1p1">
  <resources>
    <resource identifier="res_question_library" type="webcontent" d2l_2p0:material_type="d2lquestionlibrary" href="questiondb.xml" title="Question Library"/>
    <resource identifier="res_quiz_123" type="webcontent" d2l_2p0:material_type="d2lquiz" href="quizzes/quiz_d2l_123.xml" title="Midterm"/>
    <resource identifier="res_content" type="webcontent" d2l_2p0:material_type="content" href="content.xml" title="Content"/>
  </resources>
</manifest>`;

describe("parseCourseManifest", () => {
  it("discovers question libraries and quizzes while ignoring other resources", () => {
    const result = parseCourseManifest(MANIFEST);
    expect(result.warnings).toEqual([]);
    expect(result.resources).toEqual([
      {
        id: "res_question_library",
        title: "Question Library",
        kind: "question-library",
        href: "questiondb.xml",
      },
      {
        id: "res_quiz_123",
        title: "Midterm",
        kind: "quiz",
        href: "quizzes/quiz_d2l_123.xml",
      },
    ]);
  });

  it("uses a child file href when the resource href is absent", () => {
    const result = parseCourseManifest(`<manifest xmlns:d2l="x" xmlns="y">
      <resources>
        <resource identifier="quiz" d2l:material_type="d2lquiz" title="Quiz">
          <file href="quiz_d2l_1.xml"/>
        </resource>
      </resources>
    </manifest>`);
    expect(result.resources[0]?.href).toBe("quiz_d2l_1.xml");
  });

  it("rejects duplicate resource identifiers", () => {
    expect(() =>
      parseCourseManifest(`<manifest xmlns:d2l="x" xmlns="y"><resources>
        <resource identifier="same" d2l:material_type="d2lquiz" href="a.xml"/>
        <resource identifier="same" d2l:material_type="d2lquestionlibrary" href="b.xml"/>
      </resources></manifest>`),
    ).toThrow("Duplicate resource identifier");
  });
});

describe("resolvePackagePath", () => {
  it("resolves relative, encoded, and root-relative paths", () => {
    expect(resolvePackagePath("D2LExport/imsmanifest.xml", "questiondb.xml")).toBe(
      "D2LExport/questiondb.xml",
    );
    expect(resolvePackagePath("D2LExport/imsmanifest.xml", "media/my%20image.png")).toBe(
      "D2LExport/media/my image.png",
    );
    expect(resolvePackagePath("D2LExport/imsmanifest.xml", "/questiondb.xml")).toBe(
      "questiondb.xml",
    );
    expect(resolvePackagePath("D2LExport/imsmanifest.xml", "../shared.xml")).toBe(
      "shared.xml",
    );
  });

  it("rejects external paths and archive escapes", () => {
    expect(resolvePackagePath("D2LExport/imsmanifest.xml", "https://x/q.xml")).toBeNull();
    expect(resolvePackagePath("D2LExport/imsmanifest.xml", "//host/q.xml")).toBeNull();
    expect(resolvePackagePath("D2LExport/imsmanifest.xml", "../../q.xml")).toBeNull();
    expect(resolvePackagePath("D2LExport/imsmanifest.xml", "%zz.xml")).toBeNull();
  });
});

function blobFromBytes(bytes: Uint8Array): Blob {
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return new Blob([buffer], { type: "application/zip" });
}

async function makeCoursePackage(): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file("D2LExport/padding.bin", new Uint8Array(1024 * 1024), {
    compression: "STORE",
  });
  zip.file("D2LExport/imsmanifest.xml", MANIFEST, { compression: "STORE" });
  zip.file("D2LExport/questiondb.xml", "<questestinterop><objectbank/></questestinterop>", {
    compression: "STORE",
  });
  zip.file("D2LExport/quizzes/quiz_d2l_123.xml", "<questestinterop><assessment/></questestinterop>", {
    compression: "STORE",
  });
  return zip.generateAsync({ type: "uint8array", compression: "STORE" });
}

describe("BrightspaceCoursePackage", () => {
  it("inspects a wrapped package without reading the whole blob", async () => {
    const bytes = await makeCoursePackage();
    const blob = blobFromBytes(bytes);
    const fullRead = vi.spyOn(blob, "arrayBuffer");
    const ranges: [number, number][] = [];
    const originalSlice = blob.slice.bind(blob);
    vi.spyOn(blob, "slice").mockImplementation((start, end, contentType) => {
      ranges.push([start ?? 0, end ?? blob.size]);
      return originalSlice(start, end, contentType);
    });

    const pkg = await BrightspaceCoursePackage.open(blob);
    try {
      expect(pkg.manifestPath).toBe("D2LExport/imsmanifest.xml");
      expect(pkg.listResources().map((r) => [r.kind, r.title, r.path])).toEqual([
        ["question-library", "Question Library", "D2LExport/questiondb.xml"],
        ["quiz", "Midterm", "D2LExport/quizzes/quiz_d2l_123.xml"],
      ]);

      const bytesRead = ranges.reduce((total, [start, end]) => total + end - start, 0);
      expect(fullRead).not.toHaveBeenCalled();
      expect(bytesRead).toBeGreaterThan(0);
      expect(bytesRead).toBeLessThan(blob.size / 2);

      const readBefore = bytesRead;
      await expect(pkg.readResourceXml("res_quiz_123")).resolves.toContain("<assessment/>");
      const bytesAfterQuiz = ranges.reduce(
        (total, [start, end]) => total + end - start,
        0,
      );
      expect(bytesAfterQuiz - readBefore).toBeLessThan(64 * 1024);
    } finally {
      await pkg.close();
      await pkg.close();
    }
    await expect(pkg.readResourceXml("res_quiz_123")).rejects.toThrow("closed");
  });

  it("reads ZIP64 structures without requiring a huge fixture", async () => {
    const writer = new ZipWriter(new BlobWriter("application/zip"), {
      useWebWorkers: false,
    });
    await writer.add("imsmanifest.xml", new TextReader(MANIFEST), { zip64: true });
    await writer.add("questiondb.xml", new TextReader("<questestinterop><objectbank/></questestinterop>"), {
      zip64: true,
    });
    await writer.add("quizzes/quiz_d2l_123.xml", new TextReader("<questestinterop><assessment/></questestinterop>"), {
      zip64: true,
    });
    const blob = await writer.close(undefined, { zip64: true });

    const pkg = await BrightspaceCoursePackage.open(blob);
    try {
      expect(pkg.resources).toHaveLength(2);
      await expect(pkg.readResourceXml("res_quiz_123")).resolves.toContain("<assessment/>");
    } finally {
      await pkg.close();
    }
  });

  it("warns when a manifest resource is missing from the archive", async () => {
    const zip = new JSZip();
    zip.file("imsmanifest.xml", MANIFEST);
    const blob = blobFromBytes(await zip.generateAsync({ type: "uint8array" }));
    const pkg = await BrightspaceCoursePackage.open(blob);
    try {
      expect(pkg.resources).toEqual([]);
      expect(pkg.warnings.join("\n")).toContain("missing from the package");
    } finally {
      await pkg.close();
    }
  });

  it("rejects archives without a manifest", async () => {
    const zip = new JSZip();
    zip.file("questiondb.xml", "<questestinterop/>");
    const blob = blobFromBytes(await zip.generateAsync({ type: "uint8array" }));
    await expect(BrightspaceCoursePackage.open(blob)).rejects.toThrow(
      "imsmanifest.xml missing",
    );
  });
});
