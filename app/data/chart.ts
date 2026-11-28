/**
 * Chart specs: what the agent's render_chart tool sends and the chat renders.
 *
 * A chart is a Vega-Lite spec plus a title, an optional subtitle and the
 * source files. The spec is untrusted (it comes from the model, or from a
 * saved chat file), so it is checked here on the server before it is streamed
 * or saved, and checked again in the browser when a saved chat loads:
 * - data only as inline `data.values` (no URLs, no named datasets),
 * - at most MAX_ROWS rows and MAX_SPEC_BYTES of JSON,
 * - no `usermeta`, no `href`, no image marks, no input bindings.
 * The browser renders it with the Vega expression interpreter (no eval).
 *
 * Older saved chats hold the previous ChartSpec shape (chartType, categories,
 * series). `parseChart` converts those to Vega-Lite, so old chats still render.
 */

export type VegaLiteSpec = Record<string, unknown>;

export type ChartSpec = {
  title: string;
  subtitle?: string;
  vegaLite: VegaLiteSpec;
  sources: string[];
};

/** The previous chart shape. Kept only to convert old saved chats. */
export type LegacyChartType = "bar" | "horizontal_bar" | "stacked_bar" | "line" | "area";
export type ValueFormat = "number" | "percent" | "currency";

export const MAX_ROWS = 5000;
export const MAX_SPEC_BYTES = 200_000;
const MAX_DEPTH = 24;
const LEGACY_TYPES: LegacyChartType[] = ["bar", "horizontal_bar", "stacked_bar", "line", "area"];
const LEGACY_MAX_SERIES = 8;
const LEGACY_MAX_CATEGORIES = 60;

const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Keys that are never allowed anywhere in a spec. */
const BANNED_KEYS = new Set(["url", "datasets", "usermeta", "href", "loader", "__proto__", "constructor", "prototype"]);
/** Top-level keys we drop: our own theme and title replace them. */
const DROPPED_TOP_KEYS = ["$schema", "config", "background", "title", "padding"];

type Check = { rows: number; error?: string };

function checkData(data: unknown, at: string, c: Check) {
  if (!isObj(data)) return (c.error = `${at} must be an object with inline "values".`);
  const keys = Object.keys(data);
  if (keys.some((k) => k !== "values" && k !== "format")) {
    return (c.error = `${at} may only hold inline "values" (no url, name or generators).`);
  }
  if (data.format !== undefined) {
    const f = data.format;
    if (!isObj(f) || Object.keys(f).some((k) => k !== "parse")) return (c.error = `${at}.format may only hold "parse".`);
  }
  if (!Array.isArray(data.values)) return (c.error = `${at}.values must be an array of rows.`);
  c.rows += data.values.length;
  if (c.rows > MAX_ROWS) return (c.error = `Use at most ${MAX_ROWS} data rows in total; aggregate first.`);
  for (const row of data.values) {
    if (row === null || ["string", "number", "boolean"].includes(typeof row)) continue;
    if (!isObj(row)) return (c.error = `${at}.values rows must be flat objects.`);
    for (const [k, v] of Object.entries(row)) {
      if (k.length > 200) return (c.error = "Field names must be at most 200 characters.");
      if (v !== null && !["string", "number", "boolean"].includes(typeof v)) {
        return (c.error = `${at}.values: field "${k.slice(0, 40)}" must be a string, number, boolean or null.`);
      }
    }
  }
}

/** Walk the whole spec and record the first problem in `c.error`. */
function walk(node: unknown, at: string, depth: number, c: Check) {
  if (c.error) return;
  if (depth > MAX_DEPTH) return (c.error = "The spec is nested too deeply.");
  if (Array.isArray(node)) {
    node.forEach((v, i) => walk(v, `${at}[${i}]`, depth + 1, c));
    return;
  }
  if (!isObj(node)) return;
  for (const [k, v] of Object.entries(node)) {
    if (c.error) return;
    const here = `${at}.${k}`;
    if (BANNED_KEYS.has(k)) return (c.error = `"${k}" is not allowed (${here}).`);
    if (k === "data") {
      // `data: null` means "no data" in a layer; anything else must be inline values.
      if (v !== null) checkData(v, here, c);
      continue; // rows were checked; do not walk into the values
    }
    if (k === "mark" && (v === "image" || (isObj(v) && v.type === "image"))) return (c.error = "Image marks are not allowed.");
    if (k === "bind" && v !== "legend" && v !== "scales") return (c.error = 'Only bind: "legend" or "scales" is allowed.');
    walk(v, here, depth + 1, c);
  }
}

/**
 * Validate a Vega-Lite spec. Returns a cleaned copy (our theme keys removed)
 * or an error message the model can act on.
 */
export function checkVegaLite(input: unknown): { spec: VegaLiteSpec } | { error: string } {
  let raw = input;
  if (typeof raw === "string") {
    if (raw.length > MAX_SPEC_BYTES) return { error: `vega_lite is larger than ${MAX_SPEC_BYTES / 1000} KB; aggregate the data first.` };
    try {
      raw = JSON.parse(raw);
    } catch {
      return { error: "vega_lite must be a JSON object." };
    }
  }
  if (!isObj(raw)) return { error: "vega_lite must be a Vega-Lite spec object." };
  let json: string;
  try {
    json = JSON.stringify(raw);
  } catch {
    return { error: "vega_lite must be plain JSON." };
  }
  if (json.length > MAX_SPEC_BYTES) return { error: `vega_lite is larger than ${MAX_SPEC_BYTES / 1000} KB; aggregate the data first.` };
  const spec = JSON.parse(json) as VegaLiteSpec; // deep copy, plain JSON only
  for (const k of DROPPED_TOP_KEYS) delete spec[k];
  const c: Check = { rows: 0 };
  walk(spec, "vega_lite", 0, c);
  if (c.error) return { error: c.error };
  if (c.rows === 0) return { error: 'Put the numbers in vega_lite.data.values (inline rows).' };
  const composite = ["layer", "hconcat", "vconcat", "concat", "facet", "repeat", "spec"].some((k) => k in spec);
  if (!composite && spec.mark === undefined) return { error: "vega_lite needs a mark (or a layer)." };
  return { spec };
}

/** Validate untrusted input (tool input or saved JSON). Returns the spec or an error message. */
export function parseChart(input: unknown): { spec: ChartSpec } | { error: string } {
  const o = (input ?? {}) as Record<string, unknown>;
  if (o.vega_lite === undefined && o.vegaLite === undefined && (o.chart_type !== undefined || o.chartType !== undefined)) {
    return parseLegacy(o);
  }
  const title = str(o.title, 140);
  if (!title) return { error: "title is required." };
  const checked = checkVegaLite(o.vega_lite ?? o.vegaLite);
  if ("error" in checked) return checked;
  return {
    spec: {
      title,
      subtitle: str(o.subtitle, 200) || undefined,
      vegaLite: checked.spec,
      sources: sourcesOf(o.sources),
    },
  };
}

const sourcesOf = (v: unknown) =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").map((x) => x.slice(0, 1024)).slice(0, 10) : [];

/* ---------- Old saved charts → Vega-Lite ---------- */

function parseLegacy(o: Record<string, unknown>): { spec: ChartSpec } | { error: string } {
  const chartType = (o.chart_type ?? o.chartType) as LegacyChartType;
  if (!LEGACY_TYPES.includes(chartType)) return { error: `chart_type must be one of ${LEGACY_TYPES.join(", ")}.` };
  const title = str(o.title, 140);
  if (!title) return { error: "title is required." };
  if (!Array.isArray(o.categories) || o.categories.length === 0) return { error: "categories must be a non-empty array." };
  if (o.categories.length > LEGACY_MAX_CATEGORIES) return { error: `Use at most ${LEGACY_MAX_CATEGORIES} categories.` };
  const categories = o.categories.map((c) => str(String(c ?? ""), 80));
  if (!Array.isArray(o.series) || o.series.length === 0) return { error: "series must be a non-empty array." };
  if (o.series.length > LEGACY_MAX_SERIES) return { error: `Use at most ${LEGACY_MAX_SERIES} series.` };
  const series: { name: string; values: (number | null)[] }[] = [];
  for (const raw of o.series) {
    const s = (raw ?? {}) as Record<string, unknown>;
    const name = str(s.name, 80) || `Series ${series.length + 1}`;
    if (!Array.isArray(s.values) || s.values.length !== categories.length) {
      return { error: `Series "${name}" needs exactly ${categories.length} values, one per category.` };
    }
    series.push({ name, values: s.values.map((v) => (typeof v === "number" && Number.isFinite(v) ? v : null)) });
  }
  const fmt = [o.value_format, o.valueFormat].find((f): f is ValueFormat => f === "number" || f === "percent" || f === "currency") ?? "number";
  const vegaLite = legacyToVegaLite({
    chartType,
    categories,
    series,
    valueFormat: fmt,
    xLabel: str(o.x_label ?? o.xLabel, 60) || undefined,
    yLabel: str(o.y_label ?? o.yLabel, 60) || undefined,
  });
  return { spec: { title, subtitle: str(o.subtitle, 200) || undefined, vegaLite, sources: sourcesOf(o.sources) } };
}

/** Convert the previous chart shape to an equivalent Vega-Lite spec (long-format rows). */
export function legacyToVegaLite(l: {
  chartType: LegacyChartType;
  categories: string[];
  series: { name: string; values: (number | null)[] }[];
  valueFormat: ValueFormat;
  xLabel?: string;
  yLabel?: string;
}): VegaLiteSpec {
  const values = l.categories.flatMap((category, i) =>
    l.series.map((s, si) => ({ category, series: s.name, value: s.values[i], ...(l.chartType === "stacked_bar" ? { stack_order: si } : {}) })),
  );
  const numFormat = l.valueFormat === "currency" ? "$,.2~f" : ",.2~f";
  const valueTitle = (l.yLabel ?? "Value") + (l.valueFormat === "percent" ? " (%)" : "");
  const multi = l.series.length > 1;
  const cat = { field: "category", type: "nominal", sort: null, title: l.xLabel ?? "Category" };
  const val: Record<string, unknown> = {
    field: "value",
    type: "quantitative",
    title: valueTitle,
    axis: l.valueFormat === "percent" ? { labelExpr: "format(datum.value, ',.2~f') + '%'" } : { format: numFormat },
  };
  const color = multi
    ? { color: { field: "series", type: "nominal", title: null, scale: { domain: l.series.map((s) => s.name) }, sort: null } }
    : {};
  const tooltip = [
    { field: "category", type: "nominal", title: l.xLabel ?? "Category" },
    ...(multi ? [{ field: "series", type: "nominal", title: "Series" }] : []),
    { field: "value", type: "quantitative", title: valueTitle, format: numFormat },
  ];
  const data = { values };
  switch (l.chartType) {
    case "bar":
      return { data, mark: "bar", encoding: { x: cat, y: val, ...color, ...(multi ? { xOffset: { field: "series", sort: null } } : {}), tooltip } };
    case "horizontal_bar":
      return { data, mark: "bar", encoding: { y: cat, x: val, ...color, ...(multi ? { yOffset: { field: "series", sort: null } } : {}), tooltip } };
    case "stacked_bar":
      return { data, mark: "bar", encoding: { x: cat, y: { ...val, stack: "zero" }, ...color, order: { field: "stack_order" }, tooltip } };
    case "line":
      return { data, mark: { type: "line", point: { opacity: 0, size: 200 } }, encoding: { x: { ...cat, type: "ordinal" }, y: val, ...color, tooltip } };
    case "area":
      return {
        data,
        encoding: { x: { ...cat, type: "ordinal" }, y: val, ...color },
        layer: [
          { mark: { type: "area", opacity: 0.1 } },
          { mark: { type: "line", point: { opacity: 0, size: 200 } }, encoding: { tooltip } },
        ],
      };
  }
}

/* ---------- Table view and CSV, derived from the spec ---------- */

type Row = Record<string, string | number | boolean | null>;

/** Collect `field` names (and their titles) used in any encoding, in order. */
function encodedFields(node: unknown, out: Map<string, string>, depth = 0) {
  if (depth > MAX_DEPTH || node === null || typeof node !== "object") return;
  if (Array.isArray(node)) return node.forEach((n) => encodedFields(n, out, depth + 1));
  const o = node as Record<string, unknown>;
  if (isObj(o.encoding)) {
    for (const [name, ch] of Object.entries(o.encoding)) {
      if (name === "order") continue;
      for (const def of Array.isArray(ch) ? ch : [ch]) {
        if (!isObj(def) || typeof def.field !== "string") continue;
        const title = typeof def.title === "string" && def.title ? def.title : null;
        // First use sets the column order; a later readable title (e.g. in tooltip) fills a missing one.
        if (!out.has(def.field)) out.set(def.field, title ?? def.field);
        else if (title && out.get(def.field) === def.field) out.set(def.field, title);
      }
    }
  }
  for (const [k, v] of Object.entries(o)) if (k !== "data" && k !== "encoding") encodedFields(v, out, depth + 1);
}

/** The rows of the largest inline dataset (in a layered band chart, the scores rather than the bands). */
function mainValues(spec: VegaLiteSpec): unknown[] {
  let best: unknown[] = [];
  const visit = (n: unknown, depth: number) => {
    if (depth > MAX_DEPTH || n === null || typeof n !== "object") return;
    if (Array.isArray(n)) return n.forEach((c) => visit(c, depth + 1));
    const o = n as Record<string, unknown>;
    if (isObj(o.data) && Array.isArray(o.data.values) && o.data.values.length > best.length) best = o.data.values;
    for (const [k, v] of Object.entries(o)) if (k !== "data") visit(v, depth + 1);
  };
  visit(spec, 0);
  return best;
}

/** Columns = fields used in encodings that exist in the rows (all keys if none match). */
export function chartTable(spec: ChartSpec): { columns: { field: string; title: string }[]; rows: Row[] } {
  const raw = mainValues(spec.vegaLite);
  const rows: Row[] = raw.map((r) => (isObj(r) ? (r as Row) : { value: r as Row[string] }));
  const keys: string[] = [];
  for (const r of rows) for (const k of Object.keys(r)) if (!keys.includes(k)) keys.push(k);
  const enc = new Map<string, string>();
  encodedFields(spec.vegaLite, enc);
  let columns = [...enc].filter(([f]) => keys.includes(f)).map(([field, title]) => ({ field, title }));
  if (columns.length === 0) columns = keys.map((k) => ({ field: k, title: k }));
  return { columns, rows };
}

export function chartCsv(spec: ChartSpec) {
  const { columns, rows } = chartTable(spec);
  const cell = (v: unknown) => {
    const s = v === null || v === undefined ? "" : String(v);
    // Quote, and neutralise spreadsheet formulas (CSV injection).
    const safe = /^[=+\-@\t\r]/.test(s) && !/^-?\d/.test(s) ? `'${s}` : s;
    return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  return [columns.map((c) => cell(c.title)).join(","), ...rows.map((r) => columns.map((c) => cell(r[c.field])).join(","))].join("\n");
}
