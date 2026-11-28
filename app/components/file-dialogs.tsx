import { useEffect, useRef, useState } from "react";
import { useFetcher } from "react-router";
import { Icon } from "./icons";
import type { FilesActionResult } from "~/routes/api.files";

/** Small modal dialog. Closes on Escape or a click on the backdrop. */
export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={title} className="modal card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2 className="display-sm">{title}</h2>
          <button type="button" aria-label="Close" className="icon-btn" onClick={onClose}>
            <Icon name="close" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function useFilesFetcher(onDone?: (r: Extract<FilesActionResult, { ok: true }>) => void) {
  const fetcher = useFetcher<FilesActionResult>();
  const doneRef = useRef(onDone);
  doneRef.current = onDone;
  const seen = useRef<FilesActionResult | undefined>(undefined);
  useEffect(() => {
    if (fetcher.state === "idle" && fetcher.data && fetcher.data !== seen.current) {
      seen.current = fetcher.data;
      if (fetcher.data.ok) doneRef.current?.(fetcher.data);
    }
  }, [fetcher.state, fetcher.data]);
  const error = fetcher.state === "idle" && fetcher.data && !fetcher.data.ok ? fetcher.data.error : undefined;
  return { fetcher, error, busy: fetcher.state !== "idle" };
}

/** New folder / new file / rename: one text field posted to /api/files. */
export function NameDialog({
  title,
  intent,
  label,
  submitLabel,
  initial = "",
  hidden,
  withContent,
  onClose,
  onDone,
}: {
  title: string;
  intent: "new-folder" | "new-file" | "rename";
  label: string;
  submitLabel: string;
  initial?: string;
  hidden: Record<string, string>;
  withContent?: boolean;
  onClose: () => void;
  onDone?: (path?: string) => void;
}) {
  const { fetcher, error, busy } = useFilesFetcher((r) => {
    onDone?.(r.path);
    onClose();
  });
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.focus();
    // Select the name without its extension, like a desktop file manager.
    const dot = initial.lastIndexOf(".");
    el.setSelectionRange(0, dot > 0 ? dot : initial.length);
  }, [initial]);
  return (
    <Modal title={title} onClose={onClose}>
      <fetcher.Form method="post" action="/api/files" className="modal-form">
        <input type="hidden" name="intent" value={intent} />
        {Object.entries(hidden).map(([k, v]) => (
          <input key={k} type="hidden" name={k} value={v} />
        ))}
        <label className="field">
          <span className="small muted">{label}</span>
          <input ref={inputRef} name="name" defaultValue={initial} required autoComplete="off" className="input mono" />
        </label>
        {withContent && (
          <label className="field">
            <span className="small muted">Content (optional)</span>
            <textarea name="content" rows={6} className="input mono" />
          </label>
        )}
        {error && (
          <p role="alert" className="agent-error small">
            {error}
          </p>
        )}
        <div className="modal-actions">
          <button type="button" className="btn btn-outline" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? "Saving…" : submitLabel}
          </button>
        </div>
      </fetcher.Form>
    </Modal>
  );
}

export function MoveDialog({
  path,
  folders,
  onClose,
  onDone,
}: {
  path: string;
  folders: string[];
  onClose: () => void;
  onDone?: (path?: string) => void;
}) {
  const { fetcher, error, busy } = useFilesFetcher((r) => {
    onDone?.(r.path);
    onClose();
  });
  const current = path.split("/").slice(0, -1).join("/");
  const options = folders.filter((f) => f !== path && !f.startsWith(`${path}/`));
  return (
    <Modal title={`Move “${path.split("/").pop()}”`} onClose={onClose}>
      <fetcher.Form method="post" action="/api/files" className="modal-form">
        <input type="hidden" name="intent" value="move" />
        <input type="hidden" name="path" value={path} />
        <label className="field">
          <span className="small muted">Move to folder</span>
          <select name="dest" defaultValue={current} className="input">
            {options.map((f) => (
              <option key={f} value={f}>
                {f ? `My files / ${f.split("/").join(" / ")}` : "My files"}
              </option>
            ))}
          </select>
        </label>
        {error && (
          <p role="alert" className="agent-error small">
            {error}
          </p>
        )}
        <div className="modal-actions">
          <button type="button" className="btn btn-outline" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? "Moving…" : "Move"}
          </button>
        </div>
      </fetcher.Form>
    </Modal>
  );
}

export function ConfirmDialog({
  title,
  body,
  confirmLabel,
  fields,
  onClose,
  onDone,
}: {
  title: string;
  body: React.ReactNode;
  confirmLabel: string;
  fields: Record<string, string>;
  onClose: () => void;
  onDone?: () => void;
}) {
  const { fetcher, error, busy } = useFilesFetcher(() => {
    onDone?.();
    onClose();
  });
  return (
    <Modal title={title} onClose={onClose}>
      <fetcher.Form method="post" action="/api/files" className="modal-form">
        {Object.entries(fields).map(([k, v]) => (
          <input key={k} type="hidden" name={k} value={v} />
        ))}
        <p className="muted">{body}</p>
        {error && (
          <p role="alert" className="agent-error small">
            {error}
          </p>
        )}
        <div className="modal-actions">
          <button type="button" className="btn btn-outline" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-danger" disabled={busy} autoFocus>
            {busy ? "Working…" : confirmLabel}
          </button>
        </div>
      </fetcher.Form>
    </Modal>
  );
}

/**
 * Upload files into a library folder. Returns a hidden <input type=file>,
 * a function to open the picker and one to upload dropped files.
 */
export function useUpload(parent: string, onDone?: (paths: string[]) => void) {
  const { fetcher, error, busy } = useFilesFetcher((r) => onDone?.(r.paths ?? []));
  const inputRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement>(null);
  const [lastCount, setLastCount] = useState(0);

  /** `relPaths` keeps folder structure for folder uploads. */
  const upload = (files: FileList | File[], target = parent, relPaths?: string[]) => {
    const list = Array.from(files);
    if (list.length === 0) return;
    const form = new FormData();
    form.set("intent", "upload");
    form.set("parent", target);
    list.forEach((f, i) => {
      form.append("files", f);
      form.append("relpaths", relPaths?.[i] ?? (f as File & { webkitRelativePath?: string }).webkitRelativePath ?? "");
    });
    setLastCount(list.length);
    fetcher.submit(form, { method: "post", action: "/api/files", encType: "multipart/form-data" });
  };

  const input = (
    <>
      <input
        ref={inputRef}
        type="file"
        multiple
        hidden
        data-testid="upload-input"
        onChange={(e) => {
          if (e.target.files) upload(e.target.files);
          e.target.value = "";
        }}
      />
      <input
        ref={folderRef}
        type="file"
        multiple
        hidden
        data-testid="upload-folder-input"
        // Non-standard but supported by every current browser.
        {...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
        onChange={(e) => {
          if (e.target.files) upload(e.target.files);
          e.target.value = "";
        }}
      />
    </>
  );
  const done = fetcher.state === "idle" && fetcher.data?.ok ? fetcher.data.paths ?? [] : [];

  return { input, open: () => inputRef.current?.click(), openFolder: () => folderRef.current?.click(), upload, busy, error, done, lastCount };
}

/* ---------- drag and drop between folders ---------- */

/** Drag data type for library items moved inside the app. */
export const DRAG_TYPE = "application/x-lupi-path";

/** Props that make an element draggable as a library item. */
export function dragSource(path: string) {
  return {
    draggable: true,
    onDragStart: (e: React.DragEvent) => {
      e.dataTransfer.setData(DRAG_TYPE, path);
      e.dataTransfer.setData("text/plain", path);
      e.dataTransfer.effectAllowed = "move";
    },
  };
}

/**
 * Drop target for a folder: library items dropped here move into it, files
 * dropped from the computer upload into it. `dest` null means Trash.
 */
export function useDropTarget(
  dest: string | null,
  onUploadFiles: (files: FileList, dest: string) => void,
  onDone?: (r: Extract<FilesActionResult, { ok: true }>) => void,
) {
  const { fetcher, error } = useFilesFetcher(onDone);
  const [over, setOver] = useState(false);
  const accepts = (e: React.DragEvent) =>
    e.dataTransfer.types.includes(DRAG_TYPE) || (dest !== null && e.dataTransfer.types.includes("Files"));
  const props = {
    "data-drop-over": over ? "true" : undefined,
    onDragOver: (e: React.DragEvent) => {
      if (!accepts(e)) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = e.dataTransfer.types.includes(DRAG_TYPE) ? "move" : "copy";
      setOver(true);
    },
    onDragLeave: () => setOver(false),
    onDrop: (e: React.DragEvent) => {
      setOver(false);
      if (!accepts(e)) return;
      e.preventDefault();
      e.stopPropagation();
      const src = e.dataTransfer.getData(DRAG_TYPE);
      if (src) {
        if (dest !== null && (src === dest || dest.startsWith(`${src}/`) || src.split("/").slice(0, -1).join("/") === dest)) return;
        const form = new FormData();
        if (dest === null) {
          form.set("intent", "trash");
          form.set("path", src);
        } else {
          form.set("intent", "move");
          form.set("path", src);
          form.set("dest", dest);
        }
        fetcher.submit(form, { method: "post", action: "/api/files" });
      } else if (dest !== null && e.dataTransfer.files.length) {
        onUploadFiles(e.dataTransfer.files, dest);
      }
    },
  };
  return { props, error, busy: fetcher.state !== "idle" };
}

/** Inline rename field: Enter saves, Escape or blur without change cancels. */
export function InlineRename({ path, onClose, onDone }: { path: string; onClose: () => void; onDone: (next: string) => void }) {
  const fetcher = useFetcher<FilesActionResult>();
  const name = path.split("/").pop() ?? path;
  const ref = useRef<HTMLInputElement>(null);
  const submitted = useRef(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    const dot = name.lastIndexOf(".");
    el.setSelectionRange(0, dot > 0 ? dot : name.length);
  }, [name]);
  useEffect(() => {
    if (fetcher.state !== "idle" || !fetcher.data) return;
    if (fetcher.data.ok && fetcher.data.path) onDone(fetcher.data.path);
    else submitted.current = false;
  }, [fetcher.state, fetcher.data]);
  const save = () => {
    const next = ref.current?.value.trim() ?? "";
    if (!next || next === name) return onClose();
    if (submitted.current) return;
    submitted.current = true;
    fetcher.submit({ intent: "rename", path, name: next }, { method: "post", action: "/api/files" });
  };
  const error = fetcher.state === "idle" && fetcher.data && !fetcher.data.ok ? fetcher.data.error : undefined;
  return (
    <span className="inline-rename" onClick={(e) => e.preventDefault()}>
      <input
        ref={ref}
        defaultValue={name}
        aria-label={`Rename ${name}`}
        aria-invalid={Boolean(error)}
        className="input mono inline-rename-input"
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") {
            e.preventDefault();
            save();
          } else if (e.key === "Escape") {
            e.preventDefault();
            onClose();
          }
        }}
        onBlur={() => !error && save()}
      />
      {error && (
        <span role="alert" className="small inline-rename-error">
          {error}
        </span>
      )}
    </span>
  );
}
