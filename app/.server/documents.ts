import fs from "node:fs/promises";
import path from "node:path";
import JSZip from "jszip";
import mammoth from "mammoth";
import { formatSize, isTextFile, LibraryError, readFile, resolveExisting } from "./library";

/**
 * Reading non-text documents for the agent.
 *
 * Claude reads PDFs and images natively, so those go to the agent as
 * `document` / `image` blocks. Word, Excel and PowerPoint files are not
 * accepted by the API, so their text is extracted here first.
 */

export const IMAGE_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
};
const OFFICE_EXT = new Set([".docx", ".xlsx", ".pptx"]);

/** API limits: images up to 5 MB, PDFs well under the 32 MB request limit once base64-encoded. */
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_PDF_BYTES = 20 * 1024 * 1024;
const MAX_OFFICE_BYTES = 25 * 1024 * 1024;

export type DocKind = "text" | "pdf" | "image" | "office" | "other";

export function docKind(name: string): DocKind {
  const ext = path.extname(name).toLowerCase();
  if (isTextFile(name)) return "text";
  if (ext === ".pdf") return "pdf";
  if (ext in IMAGE_TYPES) return "image";
  if (OFFICE_EXT.has(ext)) return "office";
  return "other";
}

/** True for every file type the agent can read in some form. */
export const isAgentReadable = (name: string) => docKind(name) !== "other";

export const READABLE_TYPES = "text, Markdown, CSV, JSON and code; PDF; PNG, JPEG, GIF and WebP images; Word (.docx), Excel (.xlsx) and PowerPoint (.pptx)";

/* ---------- Office text extraction ---------- */

const decode = (s: string) =>
  s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, "&");

function csvCell(v: string) {
  return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

/** "B12" → column index 1. */
function colIndex(ref: string) {
  const letters = ref.match(/^[A-Z]+/)?.[0] ?? "A";
  let n = 0;
  for (const c of letters) n = n * 26 + (c.charCodeAt(0) - 64);
  return n - 1;
}

async function xlsxText(buf: Buffer) {
  const zip = await JSZip.loadAsync(buf);
  const shared: string[] = [];
  const ss = await zip.file("xl/sharedStrings.xml")?.async("string");
  if (ss) {
    for (const si of ss.match(/<si>[\s\S]*?<\/si>/g) ?? []) {
      shared.push(decode((si.match(/<t[^>]*>([\s\S]*?)<\/t>/g) ?? []).map((t) => t.replace(/<[^>]+>/g, "")).join("")));
    }
  }
  const wb = (await zip.file("xl/workbook.xml")?.async("string")) ?? "";
  const rels = (await zip.file("xl/_rels/workbook.xml.rels")?.async("string")) ?? "";
  // Map relationship ids to sheet files without building regexes from file content.
  const targets = new Map<string, string>();
  for (const rel of rels.match(/<Relationship [^>]*>/g) ?? []) {
    const id = rel.match(/Id="([^"]+)"/)?.[1];
    const t = rel.match(/Target="([^"]+)"/)?.[1];
    if (id && t) targets.set(id, t);
  }
  const target = (rid: string) => targets.get(rid);
  const out: string[] = [];
  for (const m of wb.matchAll(/<sheet [^>]*name="([^"]+)"[^>]*r:id="([^"]+)"/g)) {
    const t = target(m[2]);
    if (!t) continue;
    const xml = await zip.file(`xl/${t.replace(/^\/?xl\//, "")}`)?.async("string");
    if (!xml) continue;
    out.push(`## Sheet: ${decode(m[1])}`);
    for (const row of xml.match(/<row[^>]*>[\s\S]*?<\/row>/g) ?? []) {
      const cells: string[] = [];
      for (const c of row.match(/<c [^>]*?(?:\/>|>[\s\S]*?<\/c>)/g) ?? []) {
        const ref = c.match(/r="([A-Z]+\d+)"/)?.[1] ?? "A1";
        const type = c.match(/t="(\w+)"/)?.[1];
        const raw = c.match(/<v>([\s\S]*?)<\/v>/)?.[1] ?? c.match(/<t[^>]*>([\s\S]*?)<\/t>/)?.[1] ?? "";
        const v = type === "s" ? shared[Number(raw)] ?? "" : decode(raw);
        cells[colIndex(ref)] = csvCell(v);
      }
      out.push(Array.from(cells, (c) => c ?? "").join(","));
    }
  }
  return out.join("\n");
}

async function pptxText(buf: Buffer) {
  const zip = await JSZip.loadAsync(buf);
  const slides = Object.keys(zip.files)
    .filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))
    .sort((a, b) => Number(a.match(/\d+/g)!.pop()) - Number(b.match(/\d+/g)!.pop()));
  const out: string[] = [];
  for (const [i, name] of slides.entries()) {
    const xml = await zip.file(name)!.async("string");
    const paras = (xml.match(/<a:p>[\s\S]*?<\/a:p>/g) ?? [])
      .map((p) => decode((p.match(/<a:t>([\s\S]*?)<\/a:t>/g) ?? []).map((t) => t.replace(/<[^>]+>/g, "")).join("")))
      .filter(Boolean);
    out.push(`## Slide ${i + 1}`, ...paras, "");
  }
  return out.join("\n");
}

const cache = new Map<string, { mtimeMs: number; text: string }>();

/** Plain text of a .docx/.xlsx/.pptx file, cached by modification time. */
export async function officeText(abs: string): Promise<string> {
  const stat = await fs.stat(abs);
  if (stat.size > MAX_OFFICE_BYTES) throw new LibraryError(`${path.basename(abs)} is too large to read (${formatSize(stat.size)}).`);
  const hit = cache.get(abs);
  if (hit && hit.mtimeMs === stat.mtimeMs) return hit.text;
  const buf = await fs.readFile(abs);
  const ext = path.extname(abs).toLowerCase();
  let text: string;
  try {
    text =
      ext === ".docx"
        ? (await mammoth.extractRawText({ buffer: buf })).value
        : ext === ".xlsx"
          ? await xlsxText(buf)
          : await pptxText(buf);
  } catch {
    throw new LibraryError(`${path.basename(abs)} could not be opened. The file may be damaged or password-protected.`);
  }
  text = text.replace(/\n{3,}/g, "\n\n").trim();
  cache.set(abs, { mtimeMs: stat.mtimeMs, text });
  return text;
}

/* ---------- agent tool result ---------- */

export type ResultBlock =
  | { type: "text"; text: string }
  | { type: "image"; source: { type: "base64"; media_type: string; data: string } }
  | { type: "document"; source: { type: "base64"; media_type: "application/pdf"; data: string }; title?: string };

function numbered(rel: string, text: string, startLine?: number, endLine?: number) {
  const lines = text.split(/\r?\n/);
  const start = Math.max(1, startLine ?? 1);
  const end = Math.min(lines.length, endLine ?? start + 1999, start + 1999);
  if (start > lines.length) return `${rel} has ${lines.length} lines of extracted text; start_line ${start} is past the end.`;
  const body = lines
    .slice(start - 1, end)
    .map((l, i) => `${String(start + i).padStart(5)}  ${l}`)
    .join("\n");
  const more = end < lines.length ? `\n… ${lines.length - end} more lines (read with start_line=${end + 1}).` : "";
  return `${rel} (text extracted from the document, lines ${start}-${end} of ${lines.length}):\n${body}${more}`;
}

/** Content blocks for the read_file tool, for any file type the agent can read. */
export async function readForAgent(input: { path: string; start_line?: number; end_line?: number }): Promise<ResultBlock[]> {
  const { rel, abs } = await resolveExisting(input.path);
  const stat = await fs.stat(abs);
  if (stat.isDirectory()) throw new LibraryError(`${rel} is a folder; use list_dir.`);
  const kind = docKind(rel);
  switch (kind) {
    case "text":
      return [{ type: "text", text: await readFile(input) }];
    case "office":
      return [{ type: "text", text: numbered(rel, await officeText(abs), input.start_line, input.end_line) }];
    case "pdf":
      if (stat.size > MAX_PDF_BYTES) throw new LibraryError(`${rel} is too large to read (${formatSize(stat.size)}; limit 20 MB).`);
      return [
        { type: "text", text: `${rel} (PDF, ${formatSize(stat.size)}). Cite pages as [${rel}#page=N].` },
        { type: "document", source: { type: "base64", media_type: "application/pdf", data: (await fs.readFile(abs)).toString("base64") }, title: path.basename(rel) },
      ];
    case "image":
      if (stat.size > MAX_IMAGE_BYTES) throw new LibraryError(`${rel} is too large to view (${formatSize(stat.size)}; limit 5 MB).`);
      return [
        { type: "text", text: `${rel} (image, ${formatSize(stat.size)}):` },
        { type: "image", source: { type: "base64", media_type: IMAGE_TYPES[path.extname(rel).toLowerCase()], data: (await fs.readFile(abs)).toString("base64") } },
      ];
    default:
      throw new LibraryError(`${rel} is a ${path.extname(rel) || "binary"} file the agent can't read. Readable types: ${READABLE_TYPES}.`);
  }
}

/** Text of a file for search and previews (text and Office files only). */
export async function searchableText(abs: string, name: string): Promise<string | null> {
  const kind = docKind(name);
  if (kind === "text") {
    const s = await fs.stat(abs);
    return s.size > 2 * 1024 * 1024 ? null : fs.readFile(abs, "utf8");
  }
  if (kind === "office") {
    try {
      return await officeText(abs);
    } catch {
      return null;
    }
  }
  return null;
}
