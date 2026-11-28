import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import { chartCsv, chartTable, type ChartSpec, type VegaLiteSpec } from "~/data/chart";

/**
 * Inline chart for agent answers. The plot is a validated Vega-Lite spec,
 * drawn by vega-embed as SVG. The card around it (title, subtitle, table
 * view, CSV download, source links) is ours.
 *
 * Vega is loaded only in the browser, on first chart, with a dynamic import,
 * so it is not in the server render or the initial bundle. Expressions run
 * through vega-interpreter (no eval, CSP-safe) and the loader refuses every
 * fetch, so a spec can only use its inline rows.
 *
 * The look comes from one Vega config built from the CSS variables of the
 * card (validated palette in fixed slot order, text inks, grid, body font).
 * It is rebuilt when the theme changes.
 */

type Vega = {
  embed: typeof import("vega-embed").default;
  vega: typeof import("vega-embed").vega;
  expr: typeof import("vega-interpreter").expressionInterpreter;
};
let vegaPromise: Promise<Vega> | null = null;
function loadVega() {
  vegaPromise ??= Promise.all([import("vega-embed"), import("vega-interpreter")]).then(([e, i]) => ({
    embed: e.default,
    vega: e.vega,
    expr: i.expressionInterpreter,
  }));
  return vegaPromise;
}

const sourceHref = (p: string) => {
  const [file, frag] = p.split("#");
  const [path, lines] = file.split(/:(?=\d)/);
  return `/files/view?path=${encodeURIComponent(path)}${lines ? `&lines=${lines}` : ""}${frag?.startsWith("page=") ? `&${frag}` : ""}`;
};

const formatCell = (v: unknown) =>
  v === null || v === undefined ? "—" : typeof v === "number" ? v.toLocaleString("en-US", { maximumFractionDigits: 2 }) : String(v);

/** Read the theme from CSS variables on the chart card. */
function themeConfig(el: HTMLElement) {
  const cs = getComputedStyle(el);
  const v = (name: string, fallback: string) => cs.getPropertyValue(name).trim() || fallback;
  const series = Array.from({ length: 8 }, (_, i) => v(`--series-${i + 1}`, "#257de0"));
  const text = v("--text", "#17191e");
  const ink2 = v("--viz-ink-2", "#666666");
  const grid = v("--viz-grid", "#e7e7e7");
  const axis = v("--viz-axis", "#c2c2c2");
  const surface = v("--surface", "#ffffff");
  const font = v("--font-body", "system-ui, sans-serif");
  const seq = [v("--viz-seq-0", "#e3eefb"), series[0]];
  const bands = [v("--viz-band-1", "#f0f0ec"), v("--viz-band-2", "#e2e2dc"), v("--viz-band-3", "#d0d0c8")];
  const label = { labelFont: font, labelFontSize: 11, labelColor: ink2, titleFont: font, titleFontSize: 11, titleColor: ink2, titleFontWeight: 500 };
  return {
    background: "transparent",
    font,
    padding: { top: 4, right: 8, bottom: 4, left: 4 },
    autosize: { type: "fit-x", contains: "padding" },
    view: { stroke: null, continuousHeight: 240, discreteHeight: { step: 28 } },
    axis: { ...label, domainColor: axis, tickColor: axis, gridColor: grid, gridWidth: 1, labelPadding: 6, titlePadding: 8, labelLimit: 160 },
    axisBand: { grid: false, ticks: false },
    axisX: { labelAngle: 0, labelOverlap: "greedy", labelLimit: 100 },
    axisY: { domain: false, ticks: false },
    legend: { ...label, labelColor: ink2, orient: "top", direction: "horizontal", symbolSize: 80, symbolStrokeWidth: 2, columnPadding: 16, labelLimit: 200 },
    header: { labelFont: font, labelColor: ink2, titleFont: font, titleColor: ink2 },
    title: { font, color: text, subtitleColor: ink2, anchor: "start" },
    text: { font, color: ink2, fontSize: 11 },
    range: { category: series, ramp: seq, heatmap: seq, ordinal: bands, diverging: [series[0], grid, series[1]] },
    mark: { color: series[0], tooltip: true },
    bar: { cornerRadiusEnd: 4, binSpacing: 2, discreteBandSize: { band: 0.7 }, stroke: surface, strokeWidth: 1 }, // 2px surface gap between stacked segments
    scale: { bandPaddingInner: 0.3, bandPaddingOuter: 0.15, barBandPaddingInner: 0.3 },
    line: { strokeWidth: 2, strokeCap: "round", strokeJoin: "round", point: { opacity: 0, size: 200 } },
    point: { size: 64, filled: true, stroke: surface, strokeWidth: 2, strokeOpacity: 1 },
    circle: { size: 64, stroke: surface, strokeWidth: 2 },
    arc: { stroke: surface, strokeWidth: 2 },
    rect: { stroke: null },
    tick: { thickness: 2 },
    rule: { color: axis },
    boxplot: { size: 20, box: { cornerRadius: 2 }, median: { color: surface, strokeWidth: 2 }, rule: { color: ink2 }, outliers: { size: 30, stroke: ink2, fill: null } },
  };
}

const UNIT_KEYS = ["layer", "hconcat", "vconcat", "concat", "facet", "repeat"];

/** Our spec for one render: responsive width, bar thickness capped at 24px. */
function prepare(spec: VegaLiteSpec, containerWidth: number, description: string): VegaLiteSpec {
  const s: VegaLiteSpec = structuredClone(spec);
  s.description = description;
  const isConcat = ["hconcat", "vconcat", "concat", "facet", "repeat"].some((k) => k in s);
  if (!isConcat) s.width = "container";
  // Vertical bars on a discrete x get a pixel width so they stay thin on wide screens.
  const capBars = (unit: Record<string, unknown>, inherited?: Record<string, unknown>) => {
    const enc = { ...(inherited ?? {}), ...((unit.encoding as Record<string, unknown>) ?? {}) };
    const markType = typeof unit.mark === "string" ? unit.mark : (unit.mark as { type?: string } | undefined)?.type;
    if (markType !== "bar") return;
    const x = enc.x as { type?: string; field?: string; bin?: unknown } | undefined;
    if (!x || (x.type !== "nominal" && x.type !== "ordinal") || x.bin || enc.xOffset) return;
    const rows = (((unit.data ?? s.data) as { values?: Record<string, unknown>[] }) ?? {}).values ?? [];
    const n = new Set(rows.map((r) => (r && typeof r === "object" ? r[x.field ?? ""] : r))).size || 1;
    const band = (containerWidth - 60) / n;
    const px = Math.max(2, Math.min(24, band * 0.7));
    unit.mark = typeof unit.mark === "string" ? { type: "bar", width: px } : { ...(unit.mark as object), width: (unit.mark as { width?: unknown }).width ?? px };
  };
  if (Array.isArray(s.layer)) for (const l of s.layer) capBars(l as Record<string, unknown>, s.encoding as Record<string, unknown>);
  else if (!UNIT_KEYS.some((k) => k in s)) capBars(s);
  return s;
}

export function AgentChart({ spec }: { spec: ChartSpec }) {
  const cardRef = useRef<HTMLElement>(null);
  const plotRef = useRef<HTMLDivElement>(null);
  const [showTable, setShowTable] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [theme, setTheme] = useState(0);
  const [width, setWidth] = useState(0);

  const table = useMemo(() => chartTable(spec), [spec]);
  const csv = useMemo(() => chartCsv(spec), [spec]);
  const describe = `${spec.title}. Chart with ${table.rows.length} data rows. Use “Show table” for the values.`;

  // Re-render when the theme changes (the toggle sets data-theme on <html>).
  useEffect(() => {
    const mo = new MutationObserver(() => setTheme((t) => t + 1));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "class"] });
    return () => mo.disconnect();
  }, []);

  // Track width in steps, so bar caps follow the layout without re-rendering on every pixel.
  useEffect(() => {
    const el = plotRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => {
      const w = Math.round(e.contentRect.width / 40) * 40;
      if (w > 0) setWidth((old) => (old === w ? old : w));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const el = plotRef.current;
    const card = cardRef.current;
    if (!el || !card || width === 0) return;
    let cancelled = false;
    let finalize: (() => void) | undefined;
    loadVega()
      .then(async ({ embed, vega, expr }) => {
        if (cancelled) return;
        const loader = vega.loader();
        const blocked = () => Promise.reject(new Error("External data is not allowed in charts."));
        loader.load = blocked;
        loader.sanitize = blocked;
        loader.http = blocked;
        loader.file = blocked;
        const result = await embed(el, prepare(spec.vegaLite, width, describe) as never, {
          mode: "vega-lite",
          renderer: "svg",
          actions: false,
          ast: true,
          expr,
          loader,
          config: themeConfig(card) as never,
          tooltip: { theme: "lupi", offsetX: 12, offsetY: 12 },
        });
        if (cancelled) result.finalize();
        else {
          finalize = () => result.finalize();
          setError(null);
        }
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      cancelled = true;
      finalize?.();
    };
  }, [spec, theme, width]);

  return (
    <figure className="viz-root card agent-chart" ref={cardRef}>
      <figcaption className="chart-head">
        <span className="chart-title">{spec.title}</span>
        {spec.subtitle && <span className="small chart-sub">{spec.subtitle}</span>}
      </figcaption>

      <div className="chart-plot" hidden={showTable}>
        <div ref={plotRef} className="chart-vega" role="img" aria-label={describe} />
        {error && (
          <p className="small chart-error" role="status">
            The chart could not be drawn ({error.slice(0, 160)}). Use “Show table” for the values.
          </p>
        )}
      </div>

      {showTable && (
        <div className="table-scroll chart-table">
          <table>
            <thead>
              <tr>
                {table.columns.map((c) => (
                  <th key={c.field}>{c.title}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {table.rows.slice(0, 500).map((r, i) => (
                <tr key={i}>
                  {table.columns.map((c) => (
                    <td key={c.field} className={typeof r[c.field] === "number" ? "num" : undefined}>
                      {formatCell(r[c.field])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {table.rows.length > 500 && <p className="small muted">Showing 500 of {table.rows.length} rows. Download the CSV for all rows.</p>}
        </div>
      )}

      <div className="chart-foot small">
        {spec.sources.length > 0 && (
          <span className="chart-sources muted">
            Source:{" "}
            {spec.sources.map((p, i) => (
              <span key={p}>
                {i > 0 && ", "}
                <Link to={sourceHref(p)} className="mono">
                  {p.split("/").pop()}
                </Link>
              </span>
            ))}
          </span>
        )}
        <span className="chart-actions">
          <button type="button" className="chip-btn" aria-pressed={showTable} onClick={() => setShowTable((t) => !t)}>
            {showTable ? "Show chart" : "Show table"}
          </button>
          <a className="chip-btn" download={`${spec.title.replace(/[^\w-]+/g, "-").slice(0, 60) || "chart"}.csv`} href={`data:text/csv;charset=utf-8,${encodeURIComponent(csv)}`}>
            Download CSV
          </a>
        </span>
      </div>
    </figure>
  );
}
