import { useEffect, useMemo } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { data, Link, useSearchParams } from "react-router";
import type { Route } from "./+types/file-view";
import { Icon } from "~/components/icons";
import { LupiMark } from "~/components/logo";
import { ThemeToggle } from "~/components/theme-toggle";
import { fileText } from "~/.server/files";
import { LibraryError } from "~/.server/library";

export async function loader({ request }: Route.LoaderArgs) {
  const url = new URL(request.url);
  try {
    return { file: await fileText(url.searchParams.get("path") ?? "") };
  } catch (e) {
    if (e instanceof LibraryError) throw data("File not found", { status: 404 });
    throw e;
  }
}

export function meta({ loaderData }: Route.MetaArgs) {
  return [{ title: `Lupi — ${loaderData?.file.name ?? "File"}` }];
}

/** "12" or "12-18" → [12, 18]. */
function parseLines(v: string | null): [number, number] | null {
  const m = v?.match(/^(\d+)(?:-(\d+))?$/);
  if (!m) return null;
  const a = Number(m[1]);
  const b = m[2] ? Number(m[2]) : a;
  return [Math.min(a, b), Math.max(a, b)];
}

function parseCsv(text: string) {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') (cell += '"'), i++;
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") row.push(cell), (cell = "");
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (cell || row.length) row.push(cell), rows.push(row);
  return rows;
}

export default function FileView({ loaderData }: Route.ComponentProps) {
  const { file } = loaderData;
  const [params, setParams] = useSearchParams();
  const lines = parseLines(params.get("lines"));
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  const canPreview = ext === "md" || ext === "markdown" || ext === "csv";
  const mode = params.get("mode") === "source" || lines || !canPreview ? "source" : "preview";
  const raw = `/api/files/raw?path=${encodeURIComponent(file.path)}`;
  const crumbs = file.folder ? file.folder.split("/") : [];

  const textLines = useMemo(() => {
    if (file.text === undefined) return [];
    const l = file.text.split(/\r?\n/);
    if (l.at(-1) === "") l.pop();
    return l;
  }, [file.text]);

  useEffect(() => {
    if (lines) document.getElementById(`L${lines[0]}`)?.scrollIntoView({ block: "center" });
  }, [lines?.[0]]);

  const setMode = (m: "preview" | "source") => {
    const next = new URLSearchParams(params);
    next.delete("lines");
    m === "source" ? next.set("mode", "source") : next.delete("mode");
    setParams(next, { replace: true, preventScrollReset: true });
  };

  return (
    <div className="viewer-app">
      <header className="viewer-bar">
        <Link to={`/files${file.folder ? `?path=${encodeURIComponent(file.folder)}&` : "?"}file=${encodeURIComponent(file.path)}`} aria-label="Back to files" className="icon-btn">
          <Icon name="back" size={20} strokeWidth={2.2} />
        </Link>
        <Link to="/files" aria-label="Lupi home">
          <LupiMark size={30} />
        </Link>
        <div className="viewer-title">
          <ol aria-label="Breadcrumb" className="breadcrumb">
            <li>
              <Link to="/files">My files</Link>
              <span aria-hidden="true">/</span>
            </li>
            {crumbs.map((c, i) => {
              const p = crumbs.slice(0, i + 1).join("/");
              return (
                <li key={p}>
                  <Link to={`/files?path=${encodeURIComponent(p)}`}>{c}</Link>
                  <span aria-hidden="true">/</span>
                </li>
              );
            })}
          </ol>
          <h1 className="display-sm mono">{file.name}</h1>
        </div>
        <div className="viewer-actions">
          {canPreview && file.text !== undefined && (
            <div role="group" aria-label="Display" className="segmented segmented-sm">
              <button type="button" className="seg-btn" aria-pressed={mode === "preview"} onClick={() => setMode("preview")}>
                Preview
              </button>
              <button type="button" className="seg-btn" aria-pressed={mode === "source"} onClick={() => setMode("source")}>
                Source
              </button>
            </div>
          )}
          <Link to={`/agent/new?context=${encodeURIComponent(file.path)}`} className="btn btn-accent btn-sm">
            <Icon name="sparkle" size={16} />
            Ask about this file
          </Link>
          <a href={`${raw}&download=1`} className="btn btn-outline btn-sm">
            Download
          </a>
          <ThemeToggle className="btn btn-outline btn-square btn-sm" />
        </div>
      </header>

      <main className="viewer-body">
        <p className="small muted viewer-meta">
          {file.kind.label} · {file.size}
          {file.lines !== undefined && ` · ${file.lines} lines`} · modified {file.modified}
          {file.extracted && " · showing the text the agent reads (extracted from the document)"}
          {params.get("page") && (
            <>
              {" · "}
              <span className="pill pill-orange pill-xs">Cited page {params.get("page")}</span>
            </>
          )}
          {lines && (
            <>
              {" · "}
              <span className="pill pill-orange pill-xs">
                Cited lines {lines[0]}
                {lines[1] !== lines[0] && `–${lines[1]}`}
              </span>
            </>
          )}
        </p>
        {file.text === undefined ? (
          file.kind.icon === "image" && ext !== "svg" ? (
            <img src={raw} alt={file.name} className="viewer-media card" />
          ) : ext === "pdf" ? (
            <iframe src={`${raw}${params.get("page") ? `#page=${params.get("page")}` : ""}`} title={file.name} className="viewer-pdf card" />
          ) : file.kind.icon === "audio" ? (
            <audio src={raw} controls className="viewer-audio" />
          ) : file.kind.icon === "video" ? (
            <video src={raw} controls className="viewer-media card" />
          ) : (
            <p className="empty">
              No preview for this file type. <a href={`${raw}&download=1`}>Download it</a> to open it.
            </p>
          )
        ) : mode === "preview" && (ext === "md" || ext === "markdown") ? (
          <article className="card viewer-doc prose markdown">
            <ReactMarkdown remarkPlugins={[remarkGfm]}>{file.text}</ReactMarkdown>
          </article>
        ) : mode === "preview" && ext === "csv" ? (
          <CsvTable text={file.text} />
        ) : (
          <div className="card viewer-code" role="region" aria-label="File contents">
            <table>
              <tbody>
                {textLines.map((l, i) => {
                  const n = i + 1;
                  const hit = lines && n >= lines[0] && n <= lines[1];
                  return (
                    <tr key={n} id={`L${n}`} className={hit ? "line-hit" : undefined}>
                      <td className="line-no mono">{n}</td>
                      <td className="line-text mono">{l || " "}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </main>
    </div>
  );
}

function CsvTable({ text }: { text: string }) {
  const rows = useMemo(() => parseCsv(text).filter((r) => r.some(Boolean)), [text]);
  const [head, ...body] = rows;
  const shown = body.slice(0, 500);
  return (
    <div className="card viewer-csv table-scroll">
      <table>
        <thead>
          <tr>
            {head?.map((h, i) => (
              <th key={i}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {shown.map((r, i) => (
            <tr key={i}>
              {r.map((c, j) => (
                <td key={j}>{c}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {body.length > shown.length && <p className="small muted">Showing 500 of {body.length} rows.</p>}
    </div>
  );
}
