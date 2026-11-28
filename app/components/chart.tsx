import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import type { ChartSpec, ValueFormat } from "~/data/chart";

/**
 * Inline chart for agent answers. Renders a validated ChartSpec as SVG:
 * one value axis, thin marks, hairline grid, legend for 2+ series, hover
 * tooltips, and a table view (also the accessible fallback).
 * Colors are the validated categorical palette, in fixed slot order.
 */

const H = 260;
const PAD = { top: 12, right: 16, bottom: 34, left: 52 };

function niceStep(range: number, count: number) {
  const raw = range / Math.max(1, count);
  const mag = 10 ** Math.floor(Math.log10(raw || 1));
  const n = raw / mag;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * mag;
}

function niceScale(min: number, max: number, count = 4) {
  if (min === max) max = min + 1;
  const step = niceStep(max - min, count);
  const lo = Math.floor(min / step) * step;
  const hi = Math.ceil(max / step) * step;
  const ticks: number[] = [];
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push(Number(v.toFixed(10)));
  return { lo, hi, ticks };
}

function compact(n: number) {
  const a = Math.abs(n);
  if (a >= 1e9) return `${+(n / 1e9).toFixed(1)}B`;
  if (a >= 1e6) return `${+(n / 1e6).toFixed(1)}M`;
  if (a >= 1e4) return `${+(n / 1e3).toFixed(1)}K`;
  return n.toLocaleString("en-US", { maximumFractionDigits: 2 });
}

export function formatValue(v: number | null, f: ValueFormat, axis = false) {
  if (v === null) return "—";
  const body = axis ? compact(v) : v.toLocaleString("en-US", { maximumFractionDigits: 2 });
  return f === "percent" ? `${body}%` : f === "currency" ? `$${body}` : body;
}

function toCsv(spec: ChartSpec) {
  const cell = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const head = [spec.xLabel ?? "Category", ...spec.series.map((s) => s.name)].map(cell).join(",");
  const rows = spec.categories.map((c, i) => [cell(c), ...spec.series.map((s) => (s.values[i] ?? "").toString())].join(","));
  return [head, ...rows].join("\n");
}

const sourceHref = (p: string) => {
  const [file, frag] = p.split("#");
  const [path, lines] = file.split(/:(?=\d)/);
  return `/files/view?path=${encodeURIComponent(path)}${lines ? `&lines=${lines}` : ""}${frag?.startsWith("page=") ? `&${frag}` : ""}`;
};

export function AgentChart({ spec }: { spec: ChartSpec }) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const [hover, setHover] = useState<number | null>(null);
  const [showTable, setShowTable] = useState(false);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(260, Math.floor(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const { chartType, categories, series, valueFormat } = spec;
  const horizontal = chartType === "horizontal_bar";
  const stacked = chartType === "stacked_bar";
  const isLine = chartType === "line" || chartType === "area";
  const n = categories.length;

  const height = horizontal ? Math.max(H, n * Math.max(22, series.length * 12) + PAD.top + PAD.bottom) : H;
  const padLeft = horizontal ? Math.min(160, 16 + Math.max(...categories.map((c) => c.length)) * 6.5) : PAD.left;
  const plotW = width - padLeft - PAD.right;
  const plotH = height - PAD.top - PAD.bottom;

  const scale = useMemo(() => {
    const vals: number[] = [];
    if (stacked) {
      categories.forEach((_, i) => vals.push(series.reduce((sum, s) => sum + (s.values[i] ?? 0), 0)));
    } else {
      for (const s of series) for (const v of s.values) if (v !== null) vals.push(v);
    }
    const min = Math.min(0, ...vals);
    const max = Math.max(0, ...vals);
    return niceScale(min, max);
  }, [spec]);

  const len = horizontal ? plotW : plotH;
  const pos = (v: number) => ((v - scale.lo) / (scale.hi - scale.lo)) * len; // distance from the low end
  const zero = pos(0);
  const band = (horizontal ? plotH : plotW) / n;
  const center = (i: number) => (isLine ? (n === 1 ? plotW / 2 : (i * plotW) / (n - 1)) : i * band + band / 2);

  // Bar geometry: grouped bars share the band; each bar at most 24px thick.
  const groups = stacked ? 1 : series.length;
  const barT = Math.max(2, Math.min(24, (band * 0.72 - (groups - 1) * 2) / groups));
  const groupW = groups * barT + (groups - 1) * 2;

  /** Bar path with a 4px rounded data end and a square baseline end. */
  function barPath(i: number, si: number, from: number, to: number) {
    const c = center(i) - groupW / 2 + (stacked ? 0 : si * (barT + 2));
    const a = Math.min(from, to);
    const b = Math.max(from, to);
    const r = Math.min(4, (b - a) / 2, barT / 2);
    const up = to >= from; // data end is at `to`
    if (horizontal) {
      const y0 = c;
      const y1 = c + barT;
      return up
        ? `M${a},${y0}H${b - r}Q${b},${y0} ${b},${y0 + r}V${y1 - r}Q${b},${y1} ${b - r},${y1}H${a}Z`
        : `M${b},${y0}H${a + r}Q${a},${y0} ${a},${y0 + r}V${y1 - r}Q${a},${y1} ${a + r},${y1}H${b}Z`;
    }
    const x0 = c;
    const x1 = c + barT;
    const Y = (d: number) => plotH - d;
    return up
      ? `M${x0},${Y(a)}V${Y(b) + r}Q${x0},${Y(b)} ${x0 + r},${Y(b)}H${x1 - r}Q${x1},${Y(b)} ${x1},${Y(b) + r}V${Y(a)}Z`
      : `M${x0},${Y(b)}V${Y(a) - r}Q${x0},${Y(a)} ${x0 + r},${Y(a)}H${x1 - r}Q${x1},${Y(a)} ${x1},${Y(a) - r}V${Y(b)}Z`;
  }

  const bars: { d: string; si: number; i: number }[] = [];
  if (!isLine) {
    categories.forEach((_, i) => {
      let acc = 0;
      series.forEach((s, si) => {
        const v = s.values[i];
        if (v === null) return;
        if (stacked) {
          // 2px surface gap between stacked segments.
          const from = pos(acc) + (acc > 0 ? 1 : 0);
          const to = pos(acc + v) - (si < series.length - 1 && v > 0 ? 1 : 0);
          acc += v;
          if (to > from) bars.push({ d: barPath(i, si, from, to), si, i });
        } else {
          bars.push({ d: barPath(i, si, zero, pos(v)), si, i });
        }
      });
    });
  }

  const linePts = (vals: (number | null)[]) =>
    vals.map((v, i) => (v === null ? null : ([center(i), plotH - pos(v)] as const)));
  const lineD = (pts: (readonly [number, number] | null)[]) => {
    let d = "";
    let pen = false;
    for (const p of pts) {
      if (!p) {
        pen = false;
        continue;
      }
      d += `${pen ? "L" : "M"}${p[0]},${p[1]}`;
      pen = true;
    }
    return d;
  };

  // Show at most ~8-10 category labels along x.
  const every = horizontal ? 1 : Math.max(1, Math.ceil(n / Math.max(2, Math.floor(plotW / 72))));
  const shorten = (c: string, max: number) => (c.length > max ? `${c.slice(0, max - 1)}…` : c);

  function onMove(e: React.PointerEvent<SVGRectElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    const t = horizontal ? e.clientY - r.top : e.clientX - r.left;
    const i = isLine ? Math.round((t / (horizontal ? r.height : r.width)) * (n - 1)) : Math.floor(t / ((horizontal ? r.height : r.width) / n));
    setHover(Math.max(0, Math.min(n - 1, i)));
  }

  const tipX = hover === null ? 0 : horizontal ? padLeft + plotW / 2 : padLeft + center(hover);
  const tipY = hover === null ? 0 : horizontal ? PAD.top + center(hover) : PAD.top;
  const describe = `${spec.title}. ${chartType.replace("_", " ")} chart of ${series.map((s) => s.name).join(", ")} across ${n} categories. Use “Show table” for the values.`;

  return (
    <figure className="viz-root card agent-chart">
      <figcaption className="chart-head">
        <span className="chart-title">{spec.title}</span>
        {spec.subtitle && <span className="small chart-sub">{spec.subtitle}</span>}
      </figcaption>

      {series.length > 1 && (
        <ul className="chart-legend small" aria-label="Legend">
          {series.map((s, si) => (
            <li key={si}>
              <span aria-hidden="true" className={isLine ? "key-line" : "key-rect"} style={{ background: `var(--series-${si + 1})` }} />
              {s.name}
            </li>
          ))}
        </ul>
      )}

      <div ref={wrapRef} className="chart-plot" hidden={showTable}>
        <svg width={width} height={height} role="img" aria-label={describe}>
          <g transform={`translate(${padLeft},${PAD.top})`}>
            {scale.ticks.map((t) => {
              const p = pos(t);
              return horizontal ? (
                <g key={t}>
                  <line x1={p} x2={p} y1={0} y2={plotH} className="chart-grid" />
                  <text x={p} y={plotH + 18} textAnchor="middle" className="chart-tick">
                    {formatValue(t, valueFormat, true)}
                  </text>
                </g>
              ) : (
                <g key={t}>
                  <line x1={0} x2={plotW} y1={plotH - p} y2={plotH - p} className={t === 0 ? "chart-axis" : "chart-grid"} />
                  <text x={-8} y={plotH - p + 4} textAnchor="end" className="chart-tick">
                    {formatValue(t, valueFormat, true)}
                  </text>
                </g>
              );
            })}
            {horizontal && <line x1={zero} x2={zero} y1={0} y2={plotH} className="chart-axis" />}

            {categories.map((c, i) =>
              horizontal ? (
                <text key={i} x={-8} y={center(i) + 4} textAnchor="end" className="chart-tick">
                  {shorten(c, 24)}
                </text>
              ) : i % every === 0 ? (
                <text key={i} x={center(i)} y={plotH + 18} textAnchor="middle" className="chart-tick">
                  {shorten(c, 14)}
                </text>
              ) : null,
            )}

            {hover !== null && !horizontal && isLine && <line x1={center(hover)} x2={center(hover)} y1={0} y2={plotH} className="chart-crosshair" />}
            {hover !== null && !isLine && (
              <rect
                className="chart-band"
                x={horizontal ? 0 : hover * band}
                y={horizontal ? hover * band : 0}
                width={horizontal ? plotW : band}
                height={horizontal ? band : plotH}
              />
            )}

            {bars.map((b, k) => (
              <path key={k} d={b.d} style={{ fill: `var(--series-${b.si + 1})` }} opacity={hover === null || hover === b.i ? 1 : 0.55} />
            ))}

            {isLine &&
              series.map((s, si) => {
                const pts = linePts(s.values);
                const d = lineD(pts);
                const first = pts.find(Boolean);
                const last = [...pts].reverse().find(Boolean);
                return (
                  <g key={si}>
                    {chartType === "area" && first && last && (
                      <path d={`${d}L${last[0]},${plotH - zero}L${first[0]},${plotH - zero}Z`} style={{ fill: `var(--series-${si + 1})` }} opacity={0.1} />
                    )}
                    <path d={d} fill="none" style={{ stroke: `var(--series-${si + 1})` }} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
                    {last && <circle cx={last[0]} cy={last[1]} r={4} style={{ fill: `var(--series-${si + 1})` }} className="chart-dot" />}
                    {hover !== null && pts[hover] && (
                      <circle cx={pts[hover]![0]} cy={pts[hover]![1]} r={4} style={{ fill: `var(--series-${si + 1})` }} className="chart-dot" />
                    )}
                  </g>
                );
              })}

            {/* One hit layer: the pointer only needs to be over the category, never on a 2px line. */}
            <rect
              x={0}
              y={0}
              width={plotW}
              height={plotH}
              fill="transparent"
              onPointerMove={onMove}
              onPointerLeave={() => setHover(null)}
            />
          </g>
          {spec.yLabel && !horizontal && (
            <text x={4} y={10} className="chart-tick chart-axis-title">
              {spec.yLabel}
            </text>
          )}
        </svg>
        {hover !== null && (
          <div
            className="chart-tooltip small"
            role="status"
            style={{
              left: Math.min(Math.max(tipX, 90), width - 90),
              top: tipY,
            }}
          >
            <span className="chart-tooltip-cat">{categories[hover]}</span>
            {series.map((s, si) => (
              <span key={si} className="chart-tooltip-row">
                <span aria-hidden="true" className="key-line" style={{ background: `var(--series-${si + 1})` }} />
                <strong>{formatValue(s.values[hover], valueFormat)}</strong>
                <span className="muted">{s.name}</span>
              </span>
            ))}
          </div>
        )}
        {spec.xLabel && !horizontal && <p className="chart-x-title small">{spec.xLabel}</p>}
      </div>

      {showTable && (
        <div className="table-scroll chart-table">
          <table>
            <thead>
              <tr>
                <th>{spec.xLabel ?? "Category"}</th>
                {series.map((s, si) => (
                  <th key={si}>{s.name}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {categories.map((c, i) => (
                <tr key={i}>
                  <td>{c}</td>
                  {series.map((s, si) => (
                    <td key={si} className="num">
                      {formatValue(s.values[i], valueFormat)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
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
          <a className="chip-btn" download={`${spec.title.replace(/[^\w-]+/g, "-").slice(0, 60) || "chart"}.csv`} href={`data:text/csv;charset=utf-8,${encodeURIComponent(toCsv(spec))}`}>
            Download CSV
          </a>
        </span>
      </div>
    </figure>
  );
}
