import { createReadStream } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { data } from "react-router";
import type { Route } from "./+types/api.files.raw";
import { rawFile } from "~/.server/files";
import { LibraryError } from "~/.server/library";

const TYPES: Record<string, string> = {
  ".md": "text/markdown; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".csv": "text/csv; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".wav": "audio/wav",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
};

/** GET /api/files/raw?path=…[&download=1] — the file's bytes, for previews and downloads. */
export async function loader({ request }: Route.LoaderArgs) {
  const url = new URL(request.url);
  try {
    const f = await rawFile(url.searchParams.get("path") ?? "");
    const ext = path.extname(f.rel).toLowerCase();
    // SVG and HTML could run script in our origin, so they are always downloads.
    const inline = ext in TYPES && url.searchParams.get("download") !== "1";
    const name = encodeURIComponent(path.basename(f.rel));
    return new Response(Readable.toWeb(createReadStream(f.abs)) as ReadableStream, {
      headers: {
        "Content-Type": TYPES[ext] ?? "application/octet-stream",
        "Content-Length": String(f.size),
        "Content-Disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${name}`,
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'",
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    if (e instanceof LibraryError) throw data(e.message, { status: 404 });
    throw e;
  }
}
