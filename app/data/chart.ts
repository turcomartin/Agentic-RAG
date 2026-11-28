/**
 * Chart specs: what the agent's render_chart tool sends and the chat renders.
 * Plain data, validated on the server before it reaches the browser, so the
 * model never runs code in the page (same idea as a Vega-Lite spec).
 */

export type ChartType = "bar" | "horizontal_bar" | "stacked_bar" | "line" | "area";
export type ValueFormat = "number" | "percent" | "currency";

export type ChartSpec = {
  chartType: ChartType;
  title: string;
  subtitle?: string;
  categories: string[];
  series: { name: string; values: (number | null)[] }[];
  valueFormat: ValueFormat;
  xLabel?: string;
  yLabel?: string;
  sources: string[];
};

const TYPES: ChartType[] = ["bar", "horizontal_bar", "stacked_bar", "line", "area"];
const FORMATS: ValueFormat[] = ["number", "percent", "currency"];
export const MAX_SERIES = 8;
export const MAX_CATEGORIES = 60;

const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

/** Validate untrusted input (tool input or saved JSON). Returns the spec or an error message. */
export function parseChart(input: unknown): { spec: ChartSpec } | { error: string } {
  const o = (input ?? {}) as Record<string, unknown>;
  const chartType = (o.chart_type ?? o.chartType) as ChartType;
  if (!TYPES.includes(chartType)) return { error: `chart_type must be one of ${TYPES.join(", ")}.` };
  const title = str(o.title, 140);
  if (!title) return { error: "title is required." };
  if (!Array.isArray(o.categories) || o.categories.length === 0) return { error: "categories must be a non-empty array." };
  if (o.categories.length > MAX_CATEGORIES) return { error: `Use at most ${MAX_CATEGORIES} categories; group the rest.` };
  const categories = o.categories.map((c) => str(String(c ?? ""), 80));
  if (!Array.isArray(o.series) || o.series.length === 0) return { error: "series must be a non-empty array." };
  if (o.series.length > MAX_SERIES) return { error: `Use at most ${MAX_SERIES} series; fold the rest into "Other".` };
  const series: ChartSpec["series"] = [];
  for (const raw of o.series) {
    const s = (raw ?? {}) as Record<string, unknown>;
    const name = str(s.name, 80) || `Series ${series.length + 1}`;
    if (!Array.isArray(s.values) || s.values.length !== categories.length) {
      return { error: `Series "${name}" needs exactly ${categories.length} values, one per category.` };
    }
    const values = s.values.map((v) => (typeof v === "number" && Number.isFinite(v) ? v : null));
    series.push({ name, values });
  }
  if ((chartType === "line" || chartType === "area") && categories.length < 2) return { error: "A line or area chart needs at least 2 categories." };
  if (chartType === "stacked_bar" && series.some((s) => s.values.some((v) => v !== null && v < 0))) {
    return { error: "stacked_bar values must not be negative." };
  }
  const valueFormat = FORMATS.includes(o.value_format as ValueFormat)
    ? (o.value_format as ValueFormat)
    : FORMATS.includes(o.valueFormat as ValueFormat)
      ? (o.valueFormat as ValueFormat)
      : "number";
  const sources = Array.isArray(o.sources) ? o.sources.filter((x): x is string => typeof x === "string").map((x) => x.slice(0, 1024)).slice(0, 10) : [];
  return {
    spec: {
      chartType,
      title,
      subtitle: str(o.subtitle, 200) || undefined,
      categories,
      series,
      valueFormat,
      xLabel: str(o.x_label ?? o.xLabel, 60) || undefined,
      yLabel: str(o.y_label ?? o.yLabel, 60) || undefined,
      sources,
    },
  };
}
