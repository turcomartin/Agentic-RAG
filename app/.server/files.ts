import fs from "node:fs/promises";
import path from "node:path";
import type { IconName } from "~/components/icons";
import type { Tone } from "~/data/library";
import { docKind, isAgentReadable, officeText, searchableText } from "./documents";
import {
  describe,
  formatSize,
  isTextFile,
  LibraryError,
  realRoot,
  resolveExisting,
  toRel,
  visibleEntries,
} from "./library";

/**
 * File management for the Files screen: browse, search, create, upload,
 * rename, move, trash and star. All paths go through the same checks as the
 * agent's tools (see library.ts), so nothing outside the library is touched.
 *
 * App state that is not part of the library (trash, stars, saved chats) lives
 * in LUPI_DATA_DIR, outside the library, so the agent never sees it.
 */

export const DATA_DIR = path.resolve(process.env.LUPI_DATA_DIR ?? ".lupi-data");
const TRASH_DIR = path.join(DATA_DIR, "trash");
const STARS_FILE = path.join(DATA_DIR, "starred.json");

export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
const PREVIEW_LINES = 14;

export type Kind = { label: string; icon: IconName; tone: Tone };

const LABELS: Record<string, string> = {
  ".md": "Markdown",
  ".markdown": "Markdown",
  ".txt": "Text",
  ".csv": "CSV data",
  ".tsv": "TSV data",
  ".json": "JSON",
  ".py": "Python",
  ".ts": "TypeScript",
  ".js": "JavaScript",
  ".sql": "SQL",
  ".yaml": "YAML",
  ".yml": "YAML",
  ".html": "HTML",
  ".xml": "XML",
  ".pdf": "PDF document",
  ".png": "PNG image",
  ".jpg": "JPEG image",
  ".jpeg": "JPEG image",
  ".gif": "GIF image",
  ".webp": "WebP image",
  ".svg": "SVG image",
  ".mp3": "Audio",
  ".m4a": "Audio",
  ".wav": "Audio",
  ".mp4": "Video",
  ".mov": "Video",
  ".webm": "Video",
  ".zip": "ZIP archive",
  ".docx": "Word document",
  ".xlsx": "Excel workbook",
  ".pptx": "PowerPoint deck",
  ".doc": "Word 97 document",
  ".xls": "Excel 97 workbook",
  ".ppt": "PowerPoint 97 deck",
};

export function kindOf(name: string): Kind {
  const ext = path.extname(name).toLowerCase();
  return { label: LABELS[ext] ?? (ext ? `${ext.slice(1).toUpperCase()} file` : "File"), ...describe(name) };
}

export type FileEntry = {
  name: string;
  path: string;
  folder: string;
  kind: Kind;
  size: string;
  bytes: number;
  modified: string;
  mtimeMs: number;
  readable: boolean;
};

export type FolderEntry = { name: string; path: string; count: number };

function fmtDate(d: Date) {
  const now = new Date();
  const sameYear = d.getFullYear() === now.getFullYear();
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) });
}

function relOf(root: string, abs: string) {
  return path.relative(root, abs).split(path.sep).join("/");
}

function fileEntry(rel: string, stat: { size: number; mtime: Date; mtimeMs: number }): FileEntry {
  const name = path.posix.basename(rel);
  const folder = path.posix.dirname(rel);
  return {
    name,
    path: rel,
    folder: folder === "." ? "" : folder,
    kind: kindOf(name),
    size: formatSize(stat.size),
    bytes: stat.size,
    modified: fmtDate(stat.mtime),
    mtimeMs: stat.mtimeMs,
    readable: isAgentReadable(name),
  };
}

/** Validate a single file or folder name typed by the user. */
export function checkName(raw: string): string {
  const name = raw.trim();
  if (!name) throw new LibraryError("A name is required.");
  if (name.length > 200) throw new LibraryError("That name is too long.");
  if (/[/\\\0]/.test(name)) throw new LibraryError("Names can't contain / or \\.");
  if (name.startsWith(".")) throw new LibraryError("Names can't start with a dot.");
  if (name === "..") throw new LibraryError("That name isn't allowed.");
  return name;
}

async function exists(abs: string) {
  try {
    await fs.lstat(abs);
    return true;
  } catch {
    return false;
  }
}

async function folderAbs(rel: string) {
  const r = await resolveExisting(rel);
  if (!(await fs.stat(r.abs)).isDirectory()) throw new LibraryError(`Not a folder: ${r.rel}`);
  return r;
}

/* ---------- reading ---------- */

export async function folderView(input: string) {
  const { rel, abs } = await folderAbs(input);
  const folders: FolderEntry[] = [];
  const files: FileEntry[] = [];
  for (const e of await visibleEntries(abs)) {
    const childRel = rel ? `${rel}/${e.name}` : e.name;
    const full = path.join(abs, e.name);
    if (e.isDirectory()) {
      folders.push({ name: e.name, path: childRel, count: (await visibleEntries(full)).length });
    } else if (e.isFile()) {
      files.push(fileEntry(childRel, await fs.stat(full)));
    }
  }
  return { path: rel, name: rel ? path.posix.basename(rel) : "My files", folders, files };
}

/** Every visible file in the library (or below `start`). */
async function allFiles(start = ""): Promise<FileEntry[]> {
  const root = await realRoot();
  const { abs } = await folderAbs(start);
  const out: FileEntry[] = [];
  async function walk(dir: string) {
    for (const e of await visibleEntries(dir)) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) await walk(full);
      else if (e.isFile()) out.push(fileEntry(relOf(root, full), await fs.stat(full)));
    }
  }
  await walk(abs);
  return out;
}

export async function allFolders(): Promise<string[]> {
  const root = await realRoot();
  const out: string[] = [""];
  async function walk(dir: string) {
    for (const e of await visibleEntries(dir)) {
      if (!e.isDirectory()) continue;
      const full = path.join(dir, e.name);
      out.push(relOf(root, full));
      await walk(full);
    }
  }
  await walk(root);
  return out;
}

export type SearchHit = FileEntry & { snippet?: string; line?: number };

/** Search file names and the contents of text files. */
export async function searchFiles(query: string, limit = 100): Promise<SearchHit[]> {
  const q = query.toLowerCase();
  const root = await realRoot();
  const hits: SearchHit[] = [];
  for (const f of await allFiles()) {
    if (hits.length >= limit) break;
    if (f.name.toLowerCase().includes(q)) {
      hits.push(f);
      continue;
    }
    const text = await searchableText(path.join(root, f.path), f.name);
    if (text === null) continue;
    const lines = text.split(/\r?\n/);
    const i = lines.findIndex((l) => l.toLowerCase().includes(q));
    if (i >= 0) hits.push({ ...f, line: i + 1, snippet: lines[i].trim().slice(0, 160) });
  }
  return hits;
}

export async function recentFiles(limit = 20) {
  return (await allFiles()).sort((a, b) => b.mtimeMs - a.mtimeMs).slice(0, limit);
}

export async function storageSummary() {
  const files = await allFiles();
  const groups = { docs: 0, media: 0, data: 0 };
  let total = 0;
  for (const f of files) {
    total += f.bytes;
    if (f.kind.tone === "green") groups.data += f.bytes;
    else if (f.kind.tone === "orange" || f.kind.icon === "video") groups.media += f.bytes;
    else groups.docs += f.bytes;
  }
  const pct = (n: number) => (total ? Math.max(n ? 2 : 0, Math.round((n / total) * 100)) : 0);
  return {
    total: formatSize(total),
    count: files.length,
    docs: pct(groups.docs),
    media: pct(groups.media),
    data: pct(groups.data),
  };
}

export async function fileDetails(input: string) {
  const { rel, abs } = await resolveExisting(input);
  const stat = await fs.stat(abs);
  if (stat.isDirectory()) throw new LibraryError(`${rel} is a folder.`);
  const entry = fileEntry(rel, stat);
  let preview: string | undefined;
  let lines: number | undefined;
  const kind = docKind(rel);
  if ((kind === "text" && stat.size <= 2 * 1024 * 1024) || kind === "office") {
    let raw: string;
    try {
      raw = kind === "text" ? await fs.readFile(abs, "utf8") : await officeText(abs);
    } catch {
      raw = "";
    }
    const all = raw.split(/\r?\n/);
    if (all.at(-1) === "") all.pop();
    lines = all.length;
    preview = all.slice(0, PREVIEW_LINES).join("\n");
  }
  return { ...entry, lines, preview, extracted: kind === "office", created: fmtDate(stat.birthtime) };
}

/** Full text for the viewer. */
export async function fileText(input: string) {
  const d = await fileDetails(input);
  const { abs } = await resolveExisting(input);
  const kind = docKind(d.path);
  if (kind === "office") {
    try {
      return { ...d, text: (await officeText(abs)) as string | undefined };
    } catch {
      return { ...d, text: undefined };
    }
  }
  if (kind !== "text" || d.bytes > 2 * 1024 * 1024) return { ...d, text: undefined as string | undefined };
  return { ...d, text: await fs.readFile(abs, "utf8") };
}

/* ---------- writing ---------- */

export async function createFolder(parent: string, rawName: string) {
  const p = await folderAbs(parent);
  const name = checkName(rawName);
  const target = path.join(p.abs, name);
  if (await exists(target)) throw new LibraryError(`“${name}” already exists here.`);
  await fs.mkdir(target);
  return p.rel ? `${p.rel}/${name}` : name;
}

export async function createTextFile(parent: string, rawName: string, content = "") {
  const p = await folderAbs(parent);
  let name = checkName(rawName);
  if (!path.extname(name)) name += ".md";
  if (!isTextFile(name)) throw new LibraryError("New files must be text: .md, .txt, .csv, .json and similar.");
  const target = path.join(p.abs, name);
  try {
    await fs.writeFile(target, content, { encoding: "utf8", flag: "wx" });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "EEXIST") throw new LibraryError(`“${name}” already exists here.`);
    throw e;
  }
  return p.rel ? `${p.rel}/${name}` : name;
}

/** Pick "name (2).ext" when "name.ext" is taken. */
async function freeName(dir: string, name: string) {
  if (!(await exists(path.join(dir, name)))) return name;
  const ext = path.extname(name);
  const stem = name.slice(0, name.length - ext.length);
  for (let i = 2; i < 1000; i++) {
    const candidate = `${stem} (${i})${ext}`;
    if (!(await exists(path.join(dir, candidate)))) return candidate;
  }
  throw new LibraryError(`Too many copies of ${name}.`);
}

/**
 * Upload files into a folder. `relPaths[i]`, when given, is the file's path
 * inside an uploaded folder ("Reports/2026/q1.pdf"); its folders are created.
 */
export async function uploadFiles(parent: string, files: File[], relPaths: string[] = []) {
  const p = await folderAbs(parent);
  const saved: string[] = [];
  const total = files.reduce((n, f) => n + f.size, 0);
  if (files.length > 500) throw new LibraryError("Upload at most 500 files at a time.");
  if (total > 200 * 1024 * 1024) throw new LibraryError("Upload at most 200 MB at a time.");
  const topFolders = new Map<string, string>(); // uploaded top folder → name used (no clobbering)
  for (const [i, file] of files.entries()) {
    if (file.size > MAX_UPLOAD_BYTES) throw new LibraryError(`${file.name} is larger than 25 MB.`);
    const parts = (relPaths[i] || file.name).replace(/\\/g, "/").split("/").filter(Boolean);
    const fileName = checkName(parts.pop() ?? file.name);
    // Skip hidden files and system junk inside folders (.DS_Store, Thumbs.db).
    if (parts.some((d) => d.startsWith(".")) || fileName === "Thumbs.db") continue;
    let dir = p.abs;
    let dirRel = p.rel;
    for (const [depth, raw] of parts.entries()) {
      let d = checkName(raw);
      if (depth === 0) {
        if (!topFolders.has(d)) topFolders.set(d, await freeName(p.abs, d));
        d = topFolders.get(d)!;
      }
      dir = path.join(dir, d);
      dirRel = dirRel ? `${dirRel}/${d}` : d;
      await fs.mkdir(dir, { recursive: true });
    }
    const name = await freeName(dir, fileName);
    await fs.writeFile(path.join(dir, name), Buffer.from(await file.arrayBuffer()), { flag: "wx" });
    saved.push(dirRel ? `${dirRel}/${name}` : name);
  }
  return saved;
}

/** Copy a file or folder next to itself as "name (copy).ext". */
export async function copyItem(input: string) {
  const src = await resolveExisting(input);
  if (!src.rel) throw new LibraryError("The library root can't be copied.");
  const ext = path.extname(src.abs);
  const isDir = (await fs.stat(src.abs)).isDirectory();
  const stem = path.basename(src.abs, isDir ? "" : ext);
  const name = await freeName(path.dirname(src.abs), `${stem} copy${isDir ? "" : ext}`);
  await fs.cp(src.abs, path.join(path.dirname(src.abs), name), { recursive: true, errorOnExist: true, force: false });
  const parentRel = path.posix.dirname(src.rel);
  return parentRel === "." ? name : `${parentRel}/${name}`;
}

export async function renameItem(input: string, rawName: string) {
  const src = await resolveExisting(input);
  if (!src.rel) throw new LibraryError("The library root can't be renamed.");
  const name = checkName(rawName);
  const dir = path.dirname(src.abs);
  const target = path.join(dir, name);
  if (target === src.abs) return src.rel;
  if (await exists(target)) throw new LibraryError(`“${name}” already exists here.`);
  await fs.rename(src.abs, target);
  const parentRel = path.posix.dirname(src.rel);
  const next = parentRel === "." ? name : `${parentRel}/${name}`;
  await renameStars(src.rel, next);
  return next;
}

export async function moveItem(input: string, destFolder: string) {
  // Paths sent by drag and drop are untrusted like any other input.
  const src = await resolveExisting(input);
  if (!src.rel) throw new LibraryError("The library root can't be moved.");
  const dest = await folderAbs(destFolder);
  if (dest.rel === src.rel || dest.rel.startsWith(`${src.rel}/`)) throw new LibraryError("A folder can't move into itself.");
  const name = path.basename(src.abs);
  const target = path.join(dest.abs, name);
  if (target === src.abs) return src.rel;
  if (await exists(target)) throw new LibraryError(`“${name}” already exists in ${dest.rel || "My files"}.`);
  await fs.rename(src.abs, target);
  const next = dest.rel ? `${dest.rel}/${name}` : name;
  await renameStars(src.rel, next);
  return next;
}

/* ---------- trash ---------- */

export type TrashItem = { id: string; name: string; originalPath: string; deleted: string; isFolder: boolean };

async function moveAcross(from: string, to: string) {
  try {
    await fs.rename(from, to);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EXDEV") throw e;
    await fs.cp(from, to, { recursive: true });
    await fs.rm(from, { recursive: true, force: true });
  }
}

export async function trashItem(input: string) {
  const src = await resolveExisting(input);
  if (!src.rel) throw new LibraryError("The library root can't be deleted.");
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const dir = path.join(TRASH_DIR, id);
  await fs.mkdir(dir, { recursive: true });
  const isFolder = (await fs.stat(src.abs)).isDirectory();
  await moveAcross(src.abs, path.join(dir, "item"));
  await fs.writeFile(
    path.join(dir, "meta.json"),
    JSON.stringify({ originalPath: src.rel, deletedAt: new Date().toISOString(), isFolder }),
  );
  await renameStars(src.rel, null);
  return id;
}

export async function listTrash(): Promise<TrashItem[]> {
  let ids: string[];
  try {
    ids = await fs.readdir(TRASH_DIR);
  } catch {
    return [];
  }
  const items: TrashItem[] = [];
  for (const id of ids) {
    try {
      const meta = JSON.parse(await fs.readFile(path.join(TRASH_DIR, id, "meta.json"), "utf8"));
      items.push({
        id,
        name: path.posix.basename(meta.originalPath),
        originalPath: meta.originalPath,
        deleted: fmtDate(new Date(meta.deletedAt)),
        isFolder: Boolean(meta.isFolder),
      });
    } catch {
      // skip broken entries
    }
  }
  return items.sort((a, b) => b.id.localeCompare(a.id));
}

function trashDir(id: string) {
  if (!/^[0-9]+-[a-z0-9]+$/.test(id)) throw new LibraryError("Unknown trash item.");
  return path.join(TRASH_DIR, id);
}

export async function restoreItem(id: string) {
  const dir = trashDir(id);
  const meta = JSON.parse(await fs.readFile(path.join(dir, "meta.json"), "utf8"));
  const rel = toRel(meta.originalPath);
  const parentRel = path.posix.dirname(rel) === "." ? "" : path.posix.dirname(rel);
  // Restore into the original folder when it still exists, else the library root.
  let parent: { rel: string; abs: string };
  try {
    parent = await folderAbs(parentRel);
  } catch {
    parent = await folderAbs("");
  }
  const name = await freeName(parent.abs, path.posix.basename(rel));
  await moveAcross(path.join(dir, "item"), path.join(parent.abs, name));
  await fs.rm(dir, { recursive: true, force: true });
  return parent.rel ? `${parent.rel}/${name}` : name;
}

export async function purgeItem(id: string) {
  await fs.rm(trashDir(id), { recursive: true, force: true });
}

export async function emptyTrash() {
  await fs.rm(TRASH_DIR, { recursive: true, force: true });
}

/* ---------- stars ---------- */

export async function getStars(): Promise<string[]> {
  try {
    const v = JSON.parse(await fs.readFile(STARS_FILE, "utf8"));
    return Array.isArray(v) ? v.filter((s) => typeof s === "string") : [];
  } catch {
    return [];
  }
}

async function saveStars(stars: string[]) {
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.writeFile(STARS_FILE, JSON.stringify([...new Set(stars)], null, 2));
}

export async function toggleStar(input: string) {
  const { rel } = await resolveExisting(input);
  const stars = await getStars();
  const on = !stars.includes(rel);
  await saveStars(on ? [...stars, rel] : stars.filter((s) => s !== rel));
  return on;
}

/** Keep stars pointing at the right paths after rename/move; `next` null drops them. */
async function renameStars(from: string, next: string | null) {
  const stars = await getStars();
  if (!stars.some((s) => s === from || s.startsWith(`${from}/`))) return;
  const out: string[] = [];
  for (const s of stars) {
    if (s === from) {
      if (next) out.push(next);
    } else if (s.startsWith(`${from}/`)) {
      if (next) out.push(next + s.slice(from.length));
    } else out.push(s);
  }
  await saveStars(out);
}

export async function starredFiles(): Promise<FileEntry[]> {
  const out: FileEntry[] = [];
  for (const s of await getStars()) {
    try {
      const { rel, abs } = await resolveExisting(s);
      const st = await fs.stat(abs);
      if (st.isFile()) out.push(fileEntry(rel, st));
    } catch {
      // gone
    }
  }
  return out;
}

/** Stream a file for the viewer and downloads. */
export async function rawFile(input: string) {
  const { rel, abs } = await resolveExisting(input);
  const stat = await fs.stat(abs);
  if (!stat.isFile()) throw new LibraryError(`${rel} is not a file.`);
  return { rel, abs, size: stat.size };
}
