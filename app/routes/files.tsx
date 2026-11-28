import { useEffect, useRef, useState } from "react";
import { data, Form, Link, NavLink, useFetcher, useNavigate, useSearchParams } from "react-router";
import type { Route } from "./+types/files";
import { ConfirmDialog, MoveDialog, NameDialog, useUpload } from "~/components/file-dialogs";
import { Icon } from "~/components/icons";
import { LupiMark } from "~/components/logo";
import { ThemeToggle } from "~/components/theme-toggle";
import {
  allFolders,
  fileDetails,
  folderView,
  getStars,
  listTrash,
  recentFiles,
  searchFiles,
  starredFiles,
  storageSummary,
  type FileEntry,
  type SearchHit,
} from "~/.server/files";
import { LibraryError } from "~/.server/library";

export function meta({}: Route.MetaArgs) {
  return [
    { title: "Lupi — Files" },
    { name: "description", content: "Your files, ready for the agent to read." },
  ];
}

type Section = "files" | "recent" | "starred" | "trash";

export async function loader({ request }: Route.LoaderArgs) {
  const url = new URL(request.url);
  const q = (url.searchParams.get("q") ?? "").trim();
  const view = url.searchParams.get("view") === "grid" ? "grid" : "list";
  const s = url.searchParams.get("section");
  const section: Section = s === "recent" || s === "starred" || s === "trash" ? s : "files";
  const dir = url.searchParams.get("path") ?? "";

  let folder;
  try {
    folder = await folderView(section === "files" ? dir : "");
  } catch (e) {
    if (e instanceof LibraryError) throw data("Folder not found", { status: 404 });
    throw e;
  }

  let files: SearchHit[] = folder.files;
  let folders = folder.folders;
  if (q) {
    files = await searchFiles(q);
    folders = [];
  } else if (section === "recent") {
    files = await recentFiles();
    folders = [];
  } else if (section === "starred") {
    files = await starredFiles();
    folders = [];
  } else if (section === "trash") {
    files = [];
    folders = [];
  }

  const wanted = url.searchParams.get("file");
  const pick = files.find((f) => f.path === wanted) ?? files[0];
  let selected = null;
  if (pick) {
    try {
      selected = await fileDetails(pick.path);
    } catch {
      selected = null;
    }
  }

  const root = section === "files" && !folder.path ? folder : await folderView("");
  return {
    section,
    q,
    view,
    folder: { path: folder.path, name: folder.name },
    folders,
    files,
    selected,
    stars: await getStars(),
    collections: root.folders.map((f) => f.path),
    storage: await storageSummary(),
    allFolders: await allFolders(),
    trash: section === "trash" ? await listTrash() : [],
  };
}

const TITLES: Record<Section, string> = { files: "", recent: "Recent", starred: "Starred", trash: "Trash" };
const TONES = ["blue", "orange", "green", "gray"] as const;

type Dialog =
  | { kind: "new-folder" }
  | { kind: "new-file" }
  | { kind: "rename"; path: string }
  | { kind: "move"; path: string }
  | { kind: "trash"; path: string; isFolder: boolean }
  | { kind: "purge"; id: string; name: string }
  | { kind: "empty-trash" };

export default function Files({ loaderData }: Route.ComponentProps) {
  const { section, q, view, folder, folders, files, selected, stars, collections, storage, trash } = loaderData;
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const starFetcher = useFetcher();
  const trashFetcher = useFetcher();

  const uploadTarget = section === "files" ? folder.path : "";
  const upload = useUpload(uploadTarget, (paths) => {
    setNotice(`Uploaded ${paths.length} file${paths.length === 1 ? "" : "s"} to ${uploadTarget || "My files"}.`);
    if (paths[0] && section === "files") navigate(withParams({ file: paths[0] }), { replace: true, preventScrollReset: true });
  });

  // ⌘K / Ctrl+K focuses search.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(t);
  }, [notice]);

  function withParams(patch: Record<string, string | null>) {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) (v === null ? next.delete(k) : next.set(k, v));
    return `?${next.toString()}`;
  }
  const folderHref = (p: string) => (p ? `/files?path=${encodeURIComponent(p)}` : "/files");
  const sectionHref = (s: Section) => `/files?section=${s}`;

  const crumbs = folder.path ? folder.path.split("/") : [];
  const title = q ? `Results for “${q}”` : section === "files" ? folder.name : TITLES[section];
  const starred = selected ? stars.includes(selected.path) : false;
  const showFolderCol = Boolean(q) || section !== "files";

  async function share() {
    if (!selected) return;
    const href = `${location.origin}/files/view?path=${encodeURIComponent(selected.path)}`;
    try {
      await navigator.clipboard.writeText(href);
      setNotice("Link copied to the clipboard.");
    } catch {
      setNotice(href);
    }
  }

  const done = (msg: string, patch?: Record<string, string | null>) => (p?: string) => {
    setNotice(msg.replace("{p}", p ?? ""));
    if (patch) navigate(withParams(patch), { replace: true, preventScrollReset: true });
  };

  return (
    <div className="app files-app">
      <nav aria-label="Main" className="sidebar">
        <Link to="/files" className="brand">
          <LupiMark size={34} />
          <span className="brand-name">Lupi</span>
        </Link>
        <div className="new-menu">
          <button
            type="button"
            className="btn btn-primary btn-block"
            aria-expanded={newOpen}
            aria-haspopup="menu"
            onClick={() => setNewOpen((o) => !o)}
          >
            <Icon name="plus" />
            New
          </button>
          {newOpen && (
            <div role="menu" className="menu card" onMouseLeave={() => setNewOpen(false)}>
              <button type="button" role="menuitem" className="menu-item" onClick={() => (setNewOpen(false), setDialog({ kind: "new-folder" }))}>
                <Icon name="folder" size={16} /> New folder
              </button>
              <button type="button" role="menuitem" className="menu-item" onClick={() => (setNewOpen(false), setDialog({ kind: "new-file" }))}>
                <Icon name="doc" size={16} /> New text file
              </button>
              <button type="button" role="menuitem" className="menu-item" onClick={() => (setNewOpen(false), upload.open())}>
                <Icon name="upload" size={16} /> Upload files
              </button>
            </div>
          )}
        </div>
        <div className="side-links">
          <Link to="/files" aria-current={section === "files" && !q && !folder.path ? "page" : undefined} className="side-link">
            <Icon name="folder" />
            My files
          </Link>
          <NavLink to="/agent" className="side-link">
            <Icon name="sparkle" className="tone-orange-icon" />
            Agent
            <span className="pill pill-orange side-link-badge">AI</span>
          </NavLink>
          <Link to={sectionHref("recent")} aria-current={section === "recent" ? "page" : undefined} className="side-link">
            <Icon name="clock" />
            Recent
          </Link>
          <Link to={sectionHref("starred")} aria-current={section === "starred" ? "page" : undefined} className="side-link">
            <Icon name="star" />
            Starred
            {stars.length > 0 && <span className="side-link-badge small muted">{stars.length}</span>}
          </Link>
          <Link to={sectionHref("trash")} aria-current={section === "trash" ? "page" : undefined} className="side-link">
            <Icon name="trash" />
            Trash
          </Link>
          <Link to="/settings" className="side-link">
            <Icon name="settings" />
            Settings
          </Link>
        </div>
        <div className="collections">
          <span className="eyebrow">Collections</span>
          {collections.map((c, i) => (
            <Link key={c} to={folderHref(c)} className="collection-link" aria-current={folder.path === c && section === "files" ? "page" : undefined}>
              <span aria-hidden="true" className={`dot-swatch swatch-${TONES[i % 3]}`} />
              {c}
            </Link>
          ))}
        </div>
        <div className="storage">
          <div className="storage-head">
            <span>Storage</span>
            <span className="muted">
              {storage.total} · {storage.count} files
            </span>
          </div>
          <div aria-hidden="true" className="storage-bar">
            <span className="swatch-blue" style={{ width: `${storage.docs}%` }} />
            <span className="swatch-orange" style={{ width: `${storage.media}%` }} />
            <span className="swatch-green" style={{ width: `${storage.data}%` }} />
          </div>
          <div className="storage-legend muted">
            <span>Docs</span>
            <span>Media</span>
            <span>Data</span>
          </div>
        </div>
      </nav>

      <main className="files-main">
        <header className="topbar">
          <Form method="get" action="/files" role="search" className="search">
            <Icon name="search" className="muted" />
            <label className="sr" htmlFor="file-search">
              Search files
            </label>
            <input
              id="file-search"
              ref={searchRef}
              type="search"
              name="q"
              key={q}
              defaultValue={q}
              placeholder="Search files, folders and contents"
            />
            {view === "grid" && <input type="hidden" name="view" value="grid" />}
            <kbd>⌘K</kbd>
          </Form>
          <div className="topbar-actions">
            <Link to="/agent/new" className="btn btn-accent">
              <Icon name="sparkle" size={16} />
              Ask the agent
            </Link>
            <button type="button" className="btn btn-outline" onClick={upload.open} disabled={upload.busy}>
              <Icon name="upload" size={16} />
              {upload.busy ? "Uploading…" : "Upload"}
            </button>
            {upload.input}
            <ThemeToggle className="btn btn-outline btn-square" />
            <Link to="/settings" aria-label="Settings" className="avatar">
              MR
            </Link>
          </div>
        </header>

        {(notice || upload.error) && (
          <p role="status" className={upload.error ? "toast toast-error" : "toast"}>
            {upload.error ?? notice}
          </p>
        )}

        <div className="files-body">
          <section
            aria-label="Folder contents"
            className={dragging ? "folder dragging" : "folder"}
            onDragOver={(e) => {
              if (section === "trash" || !e.dataTransfer.types.includes("Files")) return;
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false);
            }}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              if (section !== "trash") upload.upload(e.dataTransfer.files);
            }}
          >
            <div className="folder-head">
              <div className="folder-title">
                <ol aria-label="Breadcrumb" className="breadcrumb">
                  {section === "files" && !q ? (
                    <>
                      <li aria-current={crumbs.length === 0 ? "page" : undefined}>
                        {crumbs.length === 0 ? "My files" : <Link to="/files">My files</Link>}
                        {crumbs.length > 0 && <span aria-hidden="true">/</span>}
                      </li>
                      {crumbs.map((c, i) => {
                        const p = crumbs.slice(0, i + 1).join("/");
                        return i < crumbs.length - 1 ? (
                          <li key={p}>
                            <Link to={folderHref(p)}>{c}</Link>
                            <span aria-hidden="true">/</span>
                          </li>
                        ) : (
                          <li key={p} aria-current="page">
                            {c}
                          </li>
                        );
                      })}
                    </>
                  ) : (
                    <li>
                      <Link to="/files">My files</Link>
                    </li>
                  )}
                </ol>
                <h1 className="display">{title}</h1>
              </div>
              <div className="folder-tools">
                {section === "files" && !q && folder.path && (
                  <>
                    <button type="button" className="btn btn-outline btn-sm" onClick={() => setDialog({ kind: "rename", path: folder.path })}>
                      Rename
                    </button>
                    <button type="button" className="btn btn-outline btn-sm" onClick={() => setDialog({ kind: "move", path: folder.path })}>
                      Move
                    </button>
                    <button type="button" className="btn btn-outline btn-sm" onClick={() => setDialog({ kind: "trash", path: folder.path, isFolder: true })}>
                      Delete
                    </button>
                  </>
                )}
                {section === "trash" && trash.length > 0 && (
                  <button type="button" className="btn btn-outline btn-sm" onClick={() => setDialog({ kind: "empty-trash" })}>
                    Empty trash
                  </button>
                )}
                {section !== "trash" && (
                  <div role="group" aria-label="View" className="segmented">
                    <Link to={withParams({ view: "list" })} replace preventScrollReset aria-label="List view" aria-pressed={view === "list"} className="seg-btn seg-icon">
                      <Icon name="list" />
                    </Link>
                    <Link to={withParams({ view: "grid" })} replace preventScrollReset aria-label="Grid view" aria-pressed={view === "grid"} className="seg-btn seg-icon">
                      <Icon name="grid" />
                    </Link>
                  </div>
                )}
              </div>
            </div>

            {folders.length > 0 && (
              <div className="subfolders">
                {folders.map((f, i) => (
                  <Link key={f.path} to={folderHref(f.path)} className="card subfolder">
                    <span aria-hidden="true" className={`tile tile-lg tone-${TONES[i % TONES.length]}`}>
                      <Icon name="folder" size={20} />
                    </span>
                    <span className="stack-2">
                      <span className="strong">{f.name}</span>
                      <span className="small muted">
                        {f.count} item{f.count === 1 ? "" : "s"}
                      </span>
                    </span>
                  </Link>
                ))}
              </div>
            )}

            {section === "trash" ? (
              trash.length === 0 ? (
                <p className="empty">Trash is empty. Deleted files and folders wait here until you restore them or delete them forever.</p>
              ) : (
                <div className="file-table card">
                  <div className="file-table-inner">
                    <div className="file-row file-row-head">
                      <span>Name</span>
                      <span>Was in</span>
                      <span>Deleted</span>
                      <span />
                      <span />
                    </div>
                    {trash.map((t) => (
                      <div key={t.id} className="file-row">
                        <span className="file-name">
                          <span aria-hidden="true" className="tile tile-sm tone-gray">
                            <Icon name={t.isFolder ? "folder" : "doc"} />
                          </span>
                          <span className="mono truncate">{t.name}</span>
                        </span>
                        <span className="muted truncate">{t.originalPath.split("/").slice(0, -1).join(" / ") || "My files"}</span>
                        <span className="muted">{t.deleted}</span>
                        <trashFetcher.Form method="post" action="/api/files">
                          <input type="hidden" name="intent" value="restore" />
                          <input type="hidden" name="id" value={t.id} />
                          <button type="submit" className="btn btn-outline btn-sm">
                            Restore
                          </button>
                        </trashFetcher.Form>
                        <button type="button" className="btn btn-outline btn-sm" onClick={() => setDialog({ kind: "purge", id: t.id, name: t.name })}>
                          Delete forever
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )
            ) : files.length === 0 ? (
              <p className="empty">
                {q
                  ? `No files match “${q}”.`
                  : section === "starred"
                    ? "No starred files yet. Open a file and press the star to keep it here."
                    : section === "recent"
                      ? "No files yet."
                      : "This folder has no files yet. Drop files here or use Upload."}
              </p>
            ) : view === "list" ? (
              <div className="file-table card">
                <div className="file-table-inner">
                  <div className="file-row file-row-head">
                    <span>Name</span>
                    <span>Kind</span>
                    <span>Size</span>
                    <span>Modified</span>
                    <span>{showFolderCol ? "Folder" : "Agent"}</span>
                  </div>
                  {files.map((f) => (
                    <FileRow key={f.path} f={f} on={f.path === selected?.path} href={withParams({ file: f.path })} showFolder={showFolderCol} starred={stars.includes(f.path)} />
                  ))}
                </div>
              </div>
            ) : (
              <div className="file-grid">
                {files.map((f) => (
                  <Link
                    key={f.path}
                    to={withParams({ file: f.path })}
                    replace
                    preventScrollReset
                    aria-current={f.path === selected?.path ? "true" : undefined}
                    className="file-card"
                  >
                    <span aria-hidden="true" className={`file-thumb tone-${f.kind.tone}`}>
                      <Icon name={f.kind.icon} size={40} strokeWidth={1.6} />
                    </span>
                    <span className="mono truncate file-card-name">{f.name}</span>
                    <span className="small muted file-card-meta">
                      {f.size} · {f.modified}
                    </span>
                  </Link>
                ))}
              </div>
            )}

            {section !== "trash" && (
              <button type="button" className={dragging ? "dropzone dropzone-active" : "dropzone"} onClick={upload.open}>
                <Icon name="upload" size={20} className="primary-icon" />
                <span>
                  {upload.busy
                    ? `Uploading ${upload.lastCount} file${upload.lastCount === 1 ? "" : "s"}…`
                    : `Drop files here or click to upload to ${uploadTarget || "My files"}. Text files (Markdown, CSV, code) are readable by the agent right away.`}
                </span>
              </button>
            )}
          </section>

          {selected && section !== "trash" && (
            <aside aria-label="File details" className="details">
              <div aria-hidden="true" className={`details-preview tone-${selected.kind.tone}`}>
                <Icon name={selected.kind.icon} size={56} strokeWidth={1.4} />
              </div>
              <div className="stack-8">
                <div className="details-title">
                  <h2 className="details-name mono">{selected.name}</h2>
                  <starFetcher.Form method="post" action="/api/files">
                    <input type="hidden" name="intent" value="star" />
                    <input type="hidden" name="path" value={selected.path} />
                    <button type="submit" aria-label={starred ? "Unstar" : "Star"} aria-pressed={starred} className={starred ? "icon-btn star-btn starred" : "icon-btn star-btn"}>
                      <Icon name="star" />
                    </button>
                  </starFetcher.Form>
                </div>
                <div className="pill-row">
                  <span className={`pill pill-${selected.kind.tone}`}>{selected.kind.label}</span>
                  {selected.readable ? (
                    <span className="pill pill-green">Readable by agent</span>
                  ) : (
                    <span className="pill pill-gray">Agent can't read this type</span>
                  )}
                </div>
              </div>
              <dl className="meta-list">
                <dt>Size</dt>
                <dd>{selected.size}</dd>
                {selected.lines !== undefined && (
                  <>
                    <dt>Lines</dt>
                    <dd>{selected.lines}</dd>
                  </>
                )}
                <dt>Modified</dt>
                <dd>{selected.modified}</dd>
                <dt>Location</dt>
                <dd>
                  <Link to={folderHref(selected.folder)}>{selected.folder ? selected.folder.split("/").join(" / ") : "My files"}</Link>
                </dd>
              </dl>
              {selected.preview !== undefined && (
                <div className="agent-summary">
                  <div className="agent-summary-head">
                    <Icon name="doc" size={16} />
                    Preview
                  </div>
                  <pre className="file-preview mono small">{selected.preview || "(empty file)"}</pre>
                </div>
              )}
              <div className="details-actions">
                <Link to={`/agent/new?context=${encodeURIComponent(selected.path)}`} className="btn btn-accent grow">
                  Ask about this file
                </Link>
                <Link to={`/files/view?path=${encodeURIComponent(selected.path)}`} className="btn btn-outline grow-sm">
                  Open
                </Link>
                <button type="button" aria-label="Copy link" title="Copy link" className="btn btn-outline btn-square" onClick={share}>
                  <Icon name="share" />
                </button>
              </div>
              <div className="details-actions">
                <button type="button" className="btn btn-outline btn-sm grow-sm" onClick={() => setDialog({ kind: "rename", path: selected.path })}>
                  Rename
                </button>
                <button type="button" className="btn btn-outline btn-sm grow-sm" onClick={() => setDialog({ kind: "move", path: selected.path })}>
                  Move
                </button>
                <a href={`/api/files/raw?path=${encodeURIComponent(selected.path)}&download=1`} className="btn btn-outline btn-sm grow-sm">
                  Download
                </a>
                <button type="button" className="btn btn-outline btn-sm grow-sm" onClick={() => setDialog({ kind: "trash", path: selected.path, isFolder: false })}>
                  Delete
                </button>
              </div>
            </aside>
          )}
        </div>
      </main>

      {dialog?.kind === "new-folder" && (
        <NameDialog
          title="New folder"
          intent="new-folder"
          label={`Folder name, in ${uploadTarget || "My files"}`}
          submitLabel="Create folder"
          hidden={{ parent: uploadTarget }}
          onClose={() => setDialog(null)}
          onDone={(p) => p && navigate(folderHref(p))}
        />
      )}
      {dialog?.kind === "new-file" && (
        <NameDialog
          title="New text file"
          intent="new-file"
          label={`File name, in ${uploadTarget || "My files"} (.md is added if you leave out the extension)`}
          submitLabel="Create file"
          initial="notes.md"
          withContent
          hidden={{ parent: uploadTarget }}
          onClose={() => setDialog(null)}
          onDone={(p) => p && navigate(`${folderHref(uploadTarget)}${uploadTarget ? "&" : "?"}file=${encodeURIComponent(p)}`)}
        />
      )}
      {dialog?.kind === "rename" && (
        <NameDialog
          title="Rename"
          intent="rename"
          label="New name"
          submitLabel="Rename"
          initial={dialog.path.split("/").pop()}
          hidden={{ path: dialog.path }}
          onClose={() => setDialog(null)}
          onDone={(p) => {
            if (!p) return;
            setNotice(`Renamed to ${p.split("/").pop()}.`);
            if (dialog.path === folder.path) navigate(folderHref(p), { replace: true });
            else navigate(withParams({ file: p }), { replace: true, preventScrollReset: true });
          }}
        />
      )}
      {dialog?.kind === "move" && (
        <MoveDialog
          path={dialog.path}
          folders={loaderData.allFolders}
          onClose={() => setDialog(null)}
          onDone={(p) => {
            if (!p) return;
            setNotice(`Moved to ${p.split("/").slice(0, -1).join(" / ") || "My files"}.`);
            if (dialog.path === folder.path) navigate(folderHref(p), { replace: true });
            else navigate(withParams({ file: null }), { replace: true, preventScrollReset: true });
          }}
        />
      )}
      {dialog?.kind === "trash" && (
        <ConfirmDialog
          title={`Delete “${dialog.path.split("/").pop()}”?`}
          body={`It moves to Trash${dialog.isFolder ? " with everything inside it" : ""}. You can restore it from there.`}
          confirmLabel="Move to Trash"
          fields={{ intent: "trash", path: dialog.path }}
          onClose={() => setDialog(null)}
          onDone={() => {
            setNotice("Moved to Trash.");
            if (dialog.path === folder.path) navigate(folderHref(folder.path.split("/").slice(0, -1).join("/")), { replace: true });
            else navigate(withParams({ file: null }), { replace: true, preventScrollReset: true });
          }}
        />
      )}
      {dialog?.kind === "purge" && (
        <ConfirmDialog
          title={`Delete “${dialog.name}” forever?`}
          body="This can't be undone."
          confirmLabel="Delete forever"
          fields={{ intent: "purge", id: dialog.id }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === "empty-trash" && (
        <ConfirmDialog
          title="Empty trash?"
          body="Everything in Trash is deleted forever. This can't be undone."
          confirmLabel="Empty trash"
          fields={{ intent: "empty-trash" }}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
}

function FileRow({ f, on, href, showFolder, starred }: { f: SearchHit; on: boolean; href: string; showFolder: boolean; starred: boolean }) {
  return (
    <Link to={href} replace preventScrollReset aria-current={on ? "true" : undefined} className="file-row">
      <span className="file-name">
        <span aria-hidden="true" className={`tile tile-sm tone-${f.kind.tone}`}>
          <Icon name={f.kind.icon} />
        </span>
        <span className="stack-2 truncate">
          <span className="mono truncate">
            {f.name}
            {starred && <Icon name="star" size={12} className="inline-star" aria-label="Starred" />}
          </span>
          {f.snippet && (
            <span className="small muted truncate">
              line {f.line}: {f.snippet}
            </span>
          )}
        </span>
      </span>
      <span className="muted">{f.kind.label}</span>
      <span className="muted">{f.size}</span>
      <span className="muted">{f.modified}</span>
      <span className="muted truncate">{showFolder ? f.folder || "My files" : f.readable ? "Readable" : "—"}</span>
    </Link>
  );
}

export type { FileEntry };
