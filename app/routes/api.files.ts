import { data } from "react-router";
import type { Route } from "./+types/api.files";
import {
  copyItem,
  createFolder,
  createTextFile,
  emptyTrash,
  moveItem,
  purgeItem,
  renameItem,
  restoreItem,
  toggleStar,
  trashItem,
  uploadFiles,
} from "~/.server/files";
import { LibraryError } from "~/.server/library";

export type FilesActionResult = { ok: true; intent: string; path?: string; paths?: string[] } | { ok: false; intent: string; error: string };

/**
 * POST /api/files — every change to the library made from the UI.
 * Form field `intent` picks the operation.
 */
export async function action({ request }: Route.ActionArgs) {
  if (request.method !== "POST") throw data("Method not allowed", { status: 405 });
  const form = await request.formData();
  const intent = String(form.get("intent") ?? "");
  const field = (k: string) => {
    const v = form.get(k);
    return typeof v === "string" ? v : "";
  };
  try {
    switch (intent) {
      case "new-folder":
        return { ok: true, intent, path: await createFolder(field("parent"), field("name")) } satisfies FilesActionResult;
      case "new-file":
        return { ok: true, intent, path: await createTextFile(field("parent"), field("name"), field("content")) } satisfies FilesActionResult;
      case "upload": {
        const files = form.getAll("files").filter((f): f is File => typeof f === "object" && f !== null && "arrayBuffer" in f && f.size >= 0 && f.name !== "");
        if (files.length === 0) throw new LibraryError("Choose at least one file.");
        const relPaths = form.getAll("relpaths").map((v) => (typeof v === "string" ? v : ""));
        return { ok: true, intent, paths: await uploadFiles(field("parent"), files, relPaths) } satisfies FilesActionResult;
      }
      case "rename":
        return { ok: true, intent, path: await renameItem(field("path"), field("name")) } satisfies FilesActionResult;
      case "copy":
        return { ok: true, intent, path: await copyItem(field("path")) } satisfies FilesActionResult;
      case "move":
        return { ok: true, intent, path: await moveItem(field("path"), field("dest")) } satisfies FilesActionResult;
      case "trash":
        await trashItem(field("path"));
        return { ok: true, intent } satisfies FilesActionResult;
      case "restore":
        return { ok: true, intent, path: await restoreItem(field("id")) } satisfies FilesActionResult;
      case "purge":
        await purgeItem(field("id"));
        return { ok: true, intent } satisfies FilesActionResult;
      case "empty-trash":
        await emptyTrash();
        return { ok: true, intent } satisfies FilesActionResult;
      case "star":
        await toggleStar(field("path"));
        return { ok: true, intent } satisfies FilesActionResult;
      default:
        return data({ ok: false, intent, error: "Unknown action." } satisfies FilesActionResult, { status: 400 });
    }
  } catch (e) {
    if (e instanceof LibraryError) return data({ ok: false, intent, error: e.message } satisfies FilesActionResult, { status: 400 });
    console.error(`[files] ${intent} failed`, e);
    return data({ ok: false, intent, error: "That didn't work. Try again." } satisfies FilesActionResult, { status: 500 });
  }
}
