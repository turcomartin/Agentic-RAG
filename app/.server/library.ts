import fs from "node:fs/promises";
import path from "node:path";
import type { IconName } from "~/components/icons";
import type { Tone, TreeNode } from "~/data/library";

/**
 * The file library the agent works on: a plain folder on this server.
 * Every path from the agent is untrusted, so each one is resolved and checked
 * to stay inside the library root (symlinks included) before it is touched.
 */

export const LIBRARY_ROOT = path.resolve(process.env.LUPI_LIBRARY_DIR ?? "library");

/** Files created after the server started are flagged "new" in the navigator. */
const SERVER_START = Date.now();

const MAX_READ_LINES = 2000;
const MAX_READ_BYTES = 2 * 1024 * 1024;
const MAX_WRITE_BYTES = 200 * 1024;
const MAX_SEARCH_HITS = 100;
const WRITABLE_EXT = new Set([".md", ".csv", ".txt", ".json"]);
const TEXT_EXT = new Set([".md", ".markdown", ".txt", ".csv", ".tsv", ".json", ".py", ".ts", ".js", ".yaml", ".yml", ".html", ".xml", ".sql"]);

export class LibraryError extends Error {}

// Imported lazily: documents.ts imports this module.
async function searchableText(abs: string, name: string) {
  return (await import("./documents")).searchableText(abs, name);
}

function isHidden(rel: string) {
  return rel.split("/").some((part) => part.startsWith("."));
}

/** Normalise an agent-supplied path to a library-relative POSIX path. */
export function toRel(input: string): string {
  const cleaned = input.trim().replace(/\\/g, "/").replace(/^\/+/, "");
  const rel = path.posix.normalize(cleaned === "" ? "." : cleaned);
  if (rel === ".." || rel.startsWith("../")) throw new LibraryError(`Path is outside the library: ${input}`);
  if (rel !== "." && isHidden(rel)) throw new LibraryError(`Hidden paths are not available: ${input}`);
  return rel === "." ? "" : rel;
}

export async function realRoot() {
  return fs.realpath(LIBRARY_ROOT);
}

function inside(root: string, target: string) {
  const r = path.relative(root, target);
  return r === "" || (!r.startsWith("..") && !path.isAbsolute(r));
}

/** Resolve an existing library path, following symlinks, and confirm it stays inside the root. */
export async function resolveExisting(input: string) {
  const rel = toRel(input);
  const root = await realRoot();
  let real: string;
  try {
    real = await fs.realpath(path.join(root, rel));
  } catch {
    throw new LibraryError(`No such file or folder: ${rel || "/"}`);
  }
  if (!inside(root, real)) throw new LibraryError(`Path is outside the library: ${input}`);
  return { rel, abs: real, root };
}

export function isTextFile(name: string) {
  return TEXT_EXT.has(path.extname(name).toLowerCase());
}

export function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export async function visibleEntries(abs: string) {
  const entries = await fs.readdir(abs, { withFileTypes: true });
  return entries
    .filter((e) => !e.name.startsWith("."))
    .sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name));
}

/* ---------- tools ---------- */

export async function listDir(input: { path: string }) {
  const { rel, abs } = await resolveExisting(input.path);
  const stat = await fs.stat(abs);
  if (!stat.isDirectory()) throw new LibraryError(`Not a folder: ${rel}`);
  const entries = await visibleEntries(abs);
  if (entries.length === 0) return `${rel || "/"} is empty.`;
  const lines = await Promise.all(
    entries.map(async (e) => {
      if (e.isDirectory()) return `[dir]  ${e.name}/`;
      const s = await fs.stat(path.join(abs, e.name));
      return `[file] ${e.name} (${formatSize(s.size)})`;
    }),
  );
  return `Contents of ${rel || "/"}:\n${lines.join("\n")}`;
}

export async function readFile(input: { path: string; start_line?: number; end_line?: number }) {
  const { rel, abs } = await resolveExisting(input.path);
  const stat = await fs.stat(abs);
  if (stat.isDirectory()) throw new LibraryError(`${rel} is a folder; use list_dir.`);
  if (!isTextFile(rel)) throw new LibraryError(`${rel} is not a text file this tool can read.`);
  if (stat.size > MAX_READ_BYTES) throw new LibraryError(`${rel} is too large to read (${formatSize(stat.size)}).`);
  const lines = (await fs.readFile(abs, "utf8")).split(/\r?\n/);
  if (lines.at(-1) === "") lines.pop();
  const start = Math.max(1, input.start_line ?? 1);
  const end = Math.min(lines.length, input.end_line ?? start + MAX_READ_LINES - 1, start + MAX_READ_LINES - 1);
  if (start > lines.length) return `${rel} has ${lines.length} lines; start_line ${start} is past the end.`;
  const body = lines
    .slice(start - 1, end)
    .map((l, i) => `${String(start + i).padStart(5)}  ${l}`)
    .join("\n");
  const more = end < lines.length ? `\n… ${lines.length - end} more lines (read with start_line=${end + 1}).` : "";
  return `${rel} (lines ${start}-${end} of ${lines.length}):\n${body}${more}`;
}

export async function search(input: { query: string; path?: string; regex?: boolean }) {
  if (!input.query) throw new LibraryError("query must not be empty.");
  let pattern: RegExp;
  try {
    pattern = input.regex
      ? new RegExp(input.query, "i")
      : new RegExp(input.query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
  } catch (e) {
    throw new LibraryError(`Invalid regular expression: ${(e as Error).message}`);
  }
  const { rel, abs, root } = await resolveExisting(input.path ?? "");
  const hits: string[] = [];
  let total = 0;

  async function walk(dir: string) {
    for (const e of await visibleEntries(dir)) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        await walk(full);
      } else if (e.isFile()) {
        const fileRel = path.relative(root, full).split(path.sep).join("/");
        if (pattern.test(e.name)) {
          total++;
          if (hits.length < MAX_SEARCH_HITS) hits.push(`${fileRel}: (file name matches)`);
        }
        // Text files and the extracted text of Word/Excel/PowerPoint files.
        const text = await searchableText(full, e.name);
        if (text === null) continue;
        const lines = text.split(/\r?\n/);
        lines.forEach((line, i) => {
          if (pattern.test(line)) {
            total++;
            if (hits.length < MAX_SEARCH_HITS) hits.push(`${fileRel}:${i + 1}: ${line.slice(0, 300)}`);
          }
        });
      }
    }
  }

  const stat = await fs.stat(abs);
  if (stat.isDirectory()) await walk(abs);
  else throw new LibraryError(`${rel} is a file; search takes a folder. Use read_file instead.`);

  if (total === 0) return `No matches for "${input.query}" in ${rel || "the library"}.`;
  const more = total > hits.length ? `\n… ${total - hits.length} more matches not shown; narrow the query or path.` : "";
  return `${total} match${total === 1 ? "" : "es"} for "${input.query}":\n${hits.join("\n")}${more}`;
}

export async function fileInfo(input: { path: string }) {
  const { rel, abs } = await resolveExisting(input.path);
  const s = await fs.stat(abs);
  const info: Record<string, unknown> = {
    path: rel || "/",
    type: s.isDirectory() ? "folder" : "file",
    size_bytes: s.size,
    modified: s.mtime.toISOString(),
  };
  if (s.isFile() && isTextFile(rel) && s.size <= MAX_READ_BYTES) {
    info.lines = (await fs.readFile(abs, "utf8")).split(/\r?\n/).filter((l, i, a) => i < a.length - 1 || l !== "").length;
  }
  return JSON.stringify(info, null, 2);
}

export async function writeFile(input: { path: string; content: string }) {
  const rel = toRel(input.path);
  if (!rel) throw new LibraryError("A file name is required.");
  const ext = path.extname(rel).toLowerCase();
  if (!WRITABLE_EXT.has(ext)) throw new LibraryError(`Only ${[...WRITABLE_EXT].join(", ")} files can be created.`);
  if (Buffer.byteLength(input.content, "utf8") > MAX_WRITE_BYTES) throw new LibraryError("Content is too large (limit 200 KB).");

  // The parent folder must already exist inside the library.
  const parent = await resolveExisting(path.posix.dirname(rel) === "." ? "" : path.posix.dirname(rel));
  if (!(await fs.stat(parent.abs)).isDirectory()) throw new LibraryError(`Not a folder: ${parent.rel}`);
  const target = path.join(parent.abs, path.posix.basename(rel));
  try {
    await fs.writeFile(target, input.content, { encoding: "utf8", flag: "wx" }); // wx: fail if it exists
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "EEXIST") throw new LibraryError(`${rel} already exists; choose another name.`);
    throw e;
  }
  return `Created ${rel} (${formatSize(Buffer.byteLength(input.content, "utf8"))}).`;
}

/* ---------- navigator tree ---------- */

export function describe(name: string): { icon: IconName; tone: Tone } {
  switch (path.extname(name).toLowerCase()) {
    case ".csv":
    case ".tsv":
    case ".parquet":
      return { icon: "table", tone: "green" };
    case ".py":
    case ".ts":
    case ".js":
    case ".sql":
      return { icon: "code", tone: "green" };
    case ".png":
    case ".jpg":
    case ".jpeg":
    case ".svg":
      return { icon: "image", tone: "orange" };
    case ".pdf":
      return { icon: "file", tone: "blue" };
    case ".mp4":
    case ".mov":
    case ".webm":
      return { icon: "video", tone: "blue" };
    case ".zip":
    case ".gz":
    case ".tar":
      return { icon: "zip", tone: "gray" };
    case ".gif":
    case ".webp":
      return { icon: "image", tone: "orange" };
    case ".m4a":
    case ".mp3":
    case ".wav":
      return { icon: "audio", tone: "orange" };
    default:
      return { icon: "doc", tone: "blue" };
  }
}

/** The library as a tree for the chat's file navigator. File names carry library-relative paths. */
export async function libraryTree(): Promise<TreeNode[]> {
  const root = await realRoot();

  async function walk(abs: string, rel: string): Promise<TreeNode[]> {
    const nodes: TreeNode[] = [];
    for (const e of await visibleEntries(abs)) {
      const childRel = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        nodes.push({ id: childRel, name: e.name, children: await walk(path.join(abs, e.name), childRel) });
      } else if (e.isFile()) {
        const s = await fs.stat(path.join(abs, e.name));
        nodes.push({ name: e.name, path: childRel, ...describe(e.name), isNew: s.birthtimeMs > SERVER_START });
      }
    }
    return nodes;
  }

  return walk(root, "");
}
