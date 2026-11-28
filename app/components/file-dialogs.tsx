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
  const [lastCount, setLastCount] = useState(0);

  const upload = (files: FileList | File[]) => {
    const list = Array.from(files);
    if (list.length === 0) return;
    const form = new FormData();
    form.set("intent", "upload");
    form.set("parent", parent);
    for (const f of list) form.append("files", f);
    setLastCount(list.length);
    fetcher.submit(form, { method: "post", action: "/api/files", encType: "multipart/form-data" });
  };

  const input = (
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
  );
  const done = fetcher.state === "idle" && fetcher.data?.ok ? fetcher.data.paths ?? [] : [];

  return { input, open: () => inputRef.current?.click(), upload, busy, error, done, lastCount };
}
