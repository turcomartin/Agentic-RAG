import { Form, Link, NavLink, useSearchParams } from "react-router";
import type { Route } from "./+types/files";
import { Icon } from "~/components/icons";
import { LupiMark } from "~/components/logo";
import { ThemeToggle } from "~/components/theme-toggle";
import { COLLECTIONS, KINDS, Q3_STUDY } from "~/data/library";

export function meta({}: Route.MetaArgs) {
  return [
    { title: "Lupi — Files" },
    { name: "description", content: "Your files, ready for the agent to read." },
  ];
}

export function loader({ request }: Route.LoaderArgs) {
  const url = new URL(request.url);
  const q = (url.searchParams.get("q") ?? "").trim().toLowerCase();
  const view = url.searchParams.get("view") === "grid" ? "grid" : "list";
  const folder = Q3_STUDY;
  const files = q ? folder.files.filter((f) => f.name.toLowerCase().includes(q)) : folder.files;
  const selectedId = url.searchParams.get("file") ?? folder.files[0].id;
  const selected = folder.files.find((f) => f.id === selectedId) ?? folder.files[0];
  return { folder, files, selected, view, q } as const;
}

export default function Files({ loaderData }: Route.ComponentProps) {
  const { folder, files, selected, view, q } = loaderData;
  const [params] = useSearchParams();

  const withParams = (patch: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) next.set(k, v);
    return `?${next.toString()}`;
  };

  const sel = KINDS[selected.kind];

  return (
    <div className="app files-app">
      <nav aria-label="Main" className="sidebar">
        <Link to="/files" className="brand">
          <LupiMark size={34} />
          <span className="brand-name">Lupi</span>
        </Link>
        <button type="button" className="btn btn-primary btn-block">
          <Icon name="plus" />
          New
        </button>
        <div className="side-links">
          <NavLink to="/files" end className="side-link">
            <Icon name="folder" />
            My files
          </NavLink>
          <NavLink to="/agent" className="side-link">
            <Icon name="sparkle" className="tone-orange-icon" />
            Agent
            <span className="pill pill-orange side-link-badge">AI</span>
          </NavLink>
          <a href="#recent" className="side-link">
            <Icon name="clock" />
            Recent
          </a>
          <a href="#starred" className="side-link">
            <Icon name="star" />
            Starred
          </a>
          <a href="#shared" className="side-link">
            <Icon name="people" />
            Shared with me
          </a>
          <a href="#trash" className="side-link">
            <Icon name="trash" />
            Trash
          </a>
        </div>
        <div className="collections">
          <span className="eyebrow">Collections</span>
          {COLLECTIONS.map((c) => (
            <a key={c.name} href="#" className="collection-link">
              <span aria-hidden="true" className={`dot-swatch swatch-${c.tone}`} />
              {c.name}
            </a>
          ))}
        </div>
        <div className="storage">
          <div className="storage-head">
            <span>Storage</span>
            <span className="muted">38.2 of 100 GB</span>
          </div>
          <div aria-hidden="true" className="storage-bar">
            <span className="swatch-blue" style={{ width: "18%" }} />
            <span className="swatch-orange" style={{ width: "12%" }} />
            <span className="swatch-green" style={{ width: "8%" }} />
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
          <Form method="get" role="search" className="search">
            <Icon name="search" className="muted" />
            <label className="sr" htmlFor="file-search">
              Search files
            </label>
            <input
              id="file-search"
              type="search"
              name="q"
              defaultValue={q}
              placeholder="Search files, folders and contents"
            />
            {view === "grid" && <input type="hidden" name="view" value="grid" />}
            <kbd>⌘K</kbd>
          </Form>
          <div className="topbar-actions">
            <Link to="/agent" className="btn btn-accent">
              <Icon name="sparkle" size={16} />
              Ask the agent
            </Link>
            <button type="button" className="btn btn-outline">
              <Icon name="upload" size={16} />
              Upload
            </button>
            <ThemeToggle className="btn btn-outline btn-square" />
            <span aria-label="Your account" role="img" className="avatar">
              MR
            </span>
          </div>
        </header>

        <div className="files-body">
          <section aria-label="Folder contents" className="folder">
            <div className="folder-head">
              <div className="folder-title">
                <ol aria-label="Breadcrumb" className="breadcrumb">
                  {folder.path.map((p, i) =>
                    i < folder.path.length - 1 ? (
                      <li key={p}>
                        <a href="#">{p}</a>
                        <span aria-hidden="true">/</span>
                      </li>
                    ) : (
                      <li key={p} aria-current="page">
                        {p}
                      </li>
                    ),
                  )}
                </ol>
                <h1 className="display">{folder.title}</h1>
              </div>
              <div role="group" aria-label="View" className="segmented">
                <Link
                  to={withParams({ view: "list" })}
                  replace
                  preventScrollReset
                  aria-label="List view"
                  aria-pressed={view === "list"}
                  className="seg-btn seg-icon"
                >
                  <Icon name="list" />
                </Link>
                <Link
                  to={withParams({ view: "grid" })}
                  replace
                  preventScrollReset
                  aria-label="Grid view"
                  aria-pressed={view === "grid"}
                  className="seg-btn seg-icon"
                >
                  <Icon name="grid" />
                </Link>
              </div>
            </div>

            <div className="subfolders">
              {folder.folders.map((f) => (
                <a key={f.name} href="#" className="card subfolder">
                  <span aria-hidden="true" className={`tile tile-lg tone-${f.tone}`}>
                    <Icon name="folder" size={20} />
                  </span>
                  <span className="stack-2">
                    <span className="strong">{f.name}</span>
                    <span className="small muted">{f.count}</span>
                  </span>
                </a>
              ))}
            </div>

            {files.length === 0 ? (
              <p className="empty">No files match “{q}”.</p>
            ) : view === "list" ? (
              <div className="file-table card">
                <div className="file-table-inner">
                  <div className="file-row file-row-head">
                    <span>Name</span>
                    <span>Kind</span>
                    <span>Size</span>
                    <span>Modified</span>
                    <span>Owner</span>
                  </div>
                  {files.map((f) => {
                    const k = KINDS[f.kind];
                    const on = f.id === selected.id;
                    return (
                      <Link
                        key={f.id}
                        to={withParams({ file: f.id })}
                        replace
                        preventScrollReset
                        aria-current={on ? "true" : undefined}
                        className="file-row"
                      >
                        <span className="file-name">
                          <span aria-hidden="true" className={`tile tile-sm tone-${k.tone}`}>
                            <Icon name={k.icon} />
                          </span>
                          <span className="mono truncate">{f.name}</span>
                        </span>
                        <span className="muted">{k.label}</span>
                        <span className="muted">{f.size}</span>
                        <span className="muted">{f.modified}</span>
                        <span className="muted">{f.owner}</span>
                      </Link>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="file-grid">
                {files.map((f) => {
                  const k = KINDS[f.kind];
                  const on = f.id === selected.id;
                  return (
                    <Link
                      key={f.id}
                      to={withParams({ file: f.id })}
                      replace
                      preventScrollReset
                      aria-current={on ? "true" : undefined}
                      className="file-card"
                    >
                      <span aria-hidden="true" className={`file-thumb tone-${k.tone}`}>
                        <Icon name={k.icon} size={40} strokeWidth={1.6} />
                      </span>
                      <span className="mono truncate file-card-name">{f.name}</span>
                      <span className="small muted file-card-meta">
                        {f.size} · {f.modified}
                      </span>
                    </Link>
                  );
                })}
              </div>
            )}

            <div className="dropzone">
              <Icon name="upload" size={20} className="primary-icon" />
              <span>
                Drop anything here — documents, images, audio, video, code, archives. The agent
                indexes it automatically.
              </span>
            </div>
          </section>

          <aside aria-label="File details" className="details">
            <div aria-hidden="true" className={`details-preview tone-${sel.tone}`}>
              <Icon name={sel.icon} size={56} strokeWidth={1.4} />
            </div>
            <div className="stack-8">
              <h2 className="details-name mono">{selected.name}</h2>
              <div className="pill-row">
                <span className={`pill pill-${sel.tone}`}>{sel.label}</span>
                <span className="pill pill-green">Indexed for agent</span>
              </div>
            </div>
            <dl className="meta-list">
              <dt>Size</dt>
              <dd>{selected.size}</dd>
              <dt>Modified</dt>
              <dd>{selected.modified}</dd>
              <dt>Owner</dt>
              <dd>{selected.owner}</dd>
              <dt>Location</dt>
              <dd>{folder.path.slice(1).join(" / ")}</dd>
            </dl>
            <div className="agent-summary">
              <div className="agent-summary-head">
                <Icon name="sparkle" size={16} />
                Agent summary
              </div>
              <p>{selected.summary}</p>
            </div>
            <div className="details-actions">
              <Link to="/agent" className="btn btn-accent grow">
                Ask about this file
              </Link>
              <button type="button" className="btn btn-outline grow-sm">
                Open
              </button>
              <button type="button" aria-label="Share" className="btn btn-outline btn-square">
                <Icon name="share" />
              </button>
            </div>
          </aside>
        </div>
      </main>
    </div>
  );
}
