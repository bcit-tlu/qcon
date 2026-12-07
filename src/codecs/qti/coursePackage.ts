// SPDX-License-Identifier: MPL-2.0
// Lazy, random-access reader for Brightspace course-export packages.

import {
  BlobReader,
  TextWriter,
  Uint8ArrayWriter,
  ZipReader,
  type FileEntry,
} from "@zip.js/zip.js";
import {
  parseCourseManifest,
  type CourseResource,
} from "./courseManifest.js";

const DEFAULT_MAX_XML_BYTES = 256 * 1024 * 1024;

/** A manifest resource located inside the zip, with its XML path normalized for lookup. */
export interface CoursePackageResource extends CourseResource {
  /** normalized path of the resource XML inside the zip */
  path: string;
  uncompressedSize: number;
}

/** Size guards for reading package XML; oversized entries are rejected as corrupt or hostile. */
export interface BrightspaceCoursePackageOptions {
  /** maximum decompressed size accepted for one XML resource */
  maxXmlBytes?: number;
}

function normalizeEntryPath(filename: string): string {
  return filename.replace(/\\/g, "/").replace(/^\.\//, "");
}

function directoryOf(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash === -1 ? "" : path.slice(0, slash);
}

/** Resolve an IMS href against the manifest location without allowing archive escape. */
export function resolvePackagePath(
  manifestPath: string,
  href: string,
): string | null {
  const withoutSuffix = href.trim().split(/[?#]/, 1)[0];
  if (!withoutSuffix) return null;

  let decoded: string;
  try {
    decoded = decodeURIComponent(withoutSuffix).replace(/\\/g, "/");
  } catch {
    return null;
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(decoded) || decoded.startsWith("//")) {
    return null;
  }

  const parts = decoded.startsWith("/")
    ? []
    : directoryOf(manifestPath).split("/").filter(Boolean);
  for (const segment of decoded.split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === "..") {
      if (parts.length === 0) return null;
      parts.pop();
    } else {
      parts.push(segment);
    }
  }
  return parts.length > 0 ? parts.join("/") : null;
}

function depth(path: string): number {
  return path.split("/").length - 1;
}

function findManifestEntry(files: FileEntry[]): FileEntry {
  const exact = files.find(
    (entry) => normalizeEntryPath(entry.filename).toLowerCase() === "imsmanifest.xml",
  );
  if (exact) return exact;

  const candidates = files.filter((entry) => {
    const path = normalizeEntryPath(entry.filename).toLowerCase();
    return path.endsWith("/imsmanifest.xml");
  });
  if (candidates.length === 0) {
    throw new Error("Not a Brightspace course package: imsmanifest.xml missing");
  }

  const shallowest = Math.min(
    ...candidates.map((entry) => depth(normalizeEntryPath(entry.filename))),
  );
  const matches = candidates.filter(
    (entry) => depth(normalizeEntryPath(entry.filename)) === shallowest,
  );
  if (matches.length > 1) {
    throw new Error("Ambiguous course package: multiple imsmanifest.xml files found");
  }
  return matches[0]!;
}

function checkEntrySize(entry: FileEntry, maxBytes: number, label: string): void {
  if (
    !Number.isSafeInteger(entry.uncompressedSize) ||
    entry.uncompressedSize < 0
  ) {
    throw new Error(`${label} has an invalid decompressed size`);
  }
  if (entry.uncompressedSize > maxBytes) {
    throw new Error(
      `${label} is too large to parse safely (${entry.uncompressedSize} bytes)`,
    );
  }
}

/** Opened course package. Instances must be closed when import is finished or cancelled. */
export class BrightspaceCoursePackage {
  private closed = false;

  private constructor(
    private readonly reader: ZipReader<Blob>,
    private readonly entriesByPath: ReadonlyMap<string, FileEntry>,
    readonly manifestPath: string,
    readonly resources: readonly CoursePackageResource[],
    readonly warnings: readonly string[],
    private readonly configuredMaxXmlBytes: number,
  ) {}

  static async open(
    file: Blob,
    options: BrightspaceCoursePackageOptions = {},
  ): Promise<BrightspaceCoursePackage> {
    const maxXmlBytes = options.maxXmlBytes ?? DEFAULT_MAX_XML_BYTES;
    const reader = new ZipReader(new BlobReader(file));
    try {
      const entries = await reader.getEntries();
      const files = entries.filter((entry): entry is FileEntry => !entry.directory);
      const entriesByPath = new Map<string, FileEntry>();
      for (const entry of files) {
        const path = normalizeEntryPath(entry.filename);
        if (!entriesByPath.has(path)) entriesByPath.set(path, entry);
      }

      const manifestEntry = findManifestEntry(files);
      const manifestPath = normalizeEntryPath(manifestEntry.filename);
      checkEntrySize(manifestEntry, maxXmlBytes, "imsmanifest.xml");
      const manifestXml = await manifestEntry.getData(new TextWriter());
      const parsed = parseCourseManifest(manifestXml);

      const warnings = [...parsed.warnings];
      if ((reader.warnings?.length ?? 0) > 0) {
        warnings.push(
          ...reader.warnings!.map(
            (warning) => `ZIP warning (${warning.reason})${warning.filename ? `: ${warning.filename}` : ""}`,
          ),
        );
      }

      const resources: CoursePackageResource[] = [];
      for (const resource of parsed.resources) {
        const path = resolvePackagePath(manifestPath, resource.href);
        if (!path) {
          warnings.push(`Skipped ${resource.title}: invalid resource path.`);
          continue;
        }
        const entry = entriesByPath.get(path);
        if (!entry) {
          warnings.push(`Skipped ${resource.title}: ${path} is missing from the package.`);
          continue;
        }
        resources.push({
          ...resource,
          path,
          uncompressedSize: entry.uncompressedSize,
        });
      }

      return new BrightspaceCoursePackage(
        reader,
        entriesByPath,
        manifestPath,
        Object.freeze(resources),
        Object.freeze(warnings),
        maxXmlBytes,
      );
    } catch (error) {
      await reader.close();
      throw error;
    }
  }

  listResources(): CoursePackageResource[] {
    return this.resources.map((resource) => ({ ...resource }));
  }

  /** Read one discovered XML resource; unrelated package entries are not decompressed. */
  async readResourceXml(
    resourceId: string,
    maxXmlBytes = this.configuredMaxXmlBytes,
  ): Promise<string> {
    if (this.closed) throw new Error("Course package is closed");
    const resource = this.resources.find((r) => r.id === resourceId);
    if (!resource) throw new Error(`Unknown course package resource: ${resourceId}`);
    const entry = this.entriesByPath.get(resource.path);
    if (!entry) throw new Error(`${resource.path} is missing from the package`);
    checkEntrySize(entry, maxXmlBytes, resource.title);
    return entry.getData(new TextWriter());
  }

  /** Read one binary package entry by its normalized path. */
  async readFileBytes(path: string, maxBytes: number): Promise<Uint8Array> {
    if (this.closed) throw new Error("Course package is closed");
    const entry = this.entriesByPath.get(path);
    if (!entry) throw new Error(`${path} is missing from the package`);
    checkEntrySize(entry, maxBytes, path);
    return entry.getData(new Uint8ArrayWriter());
  }

  hasFile(path: string): boolean {
    return this.entriesByPath.has(path);
  }

  fileSize(path: string): number | undefined {
    return this.entriesByPath.get(path)?.uncompressedSize;
  }

  async close(): Promise<void> {
    if (!this.closed) {
      this.closed = true;
      await this.reader.close();
    }
  }
}
