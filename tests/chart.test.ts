// Unit checks for the chart validator and the old-spec converter.
// Run: npm run test:charts
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseChart, chartTable, chartCsv, MAX_ROWS } from "../app/data/chart.ts";

const ok = (input: unknown) => {
  const r = parseChart(input);
  assert.ok("spec" in r, "error" in r ? r.error : "");
  return r.spec;
};
const bad = (input: unknown, re: RegExp) => {
  const r = parseChart(input);
  assert.ok("error" in r, "expected an error");
  assert.match(r.error, re);
};
const chart = (vega_lite: unknown) => ({ title: "T", vega_lite, sources: ["a.csv"] });
const rows = [{ m: "Jan", v: 1 }, { m: "Feb", v: 2 }];

test("rejects url data, named data and datasets", () => {
  bad(chart({ data: { url: "https://evil.example/x.json" }, mark: "bar" }), /url/);
  bad(chart({ data: { name: "table" }, mark: "bar" }), /inline/);
  bad(chart({ datasets: { a: rows }, data: { values: rows }, mark: "bar" }), /datasets/);
  bad(chart({ data: { values: rows }, layer: [{ data: { url: "x.csv" }, mark: "bar" }] }), /url/);
  bad(chart({ data: { values: rows }, mark: "bar", transform: [{ lookup: "m", from: { data: { url: "x" }, key: "m" } }] }), /url/);
  bad(chart({ data: { sequence: { start: 0, stop: 10 } }, mark: "bar" }), /inline/);
});

test("rejects oversize specs and too many rows", () => {
  const many = Array.from({ length: MAX_ROWS + 1 }, (_, i) => ({ i }));
  bad(chart({ data: { values: many }, mark: "point" }), /rows/);
  const big = Array.from({ length: 2000 }, (_, i) => ({ label: "x".repeat(150), i }));
  bad(chart({ data: { values: big }, mark: "point" }), /KB/);
});

test("rejects external images, href, usermeta and input bindings", () => {
  bad(chart({ data: { values: [{ u: "https://evil.example/a.png" }] }, mark: "image", encoding: { url: { field: "u" } } }), /url|Image/);
  bad(chart({ data: { values: rows }, mark: { type: "image" } }), /Image/);
  bad(chart({ data: { values: rows }, mark: "bar", encoding: { href: { field: "m" } } }), /href/);
  bad(chart({ data: { values: rows }, mark: "bar", usermeta: { embedOptions: { loader: {} } } }), /usermeta/);
  bad(chart({ data: { values: rows }, mark: "bar", params: [{ name: "p", bind: { input: "range" } }] }), /bind/);
  bad(chart({ data: { values: [{ a: { nested: 1 } }] }, mark: "bar" }), /must be a string/);
});

test("drops theme keys the model must not set", () => {
  const s = ok(chart({ $schema: "https://vega.github.io/schema/vega-lite/v6.json", config: { background: "red" }, title: "x", data: { values: rows }, mark: "line" }));
  assert.equal(s.vegaLite.config, undefined);
  assert.equal(s.vegaLite.$schema, undefined);
  assert.equal(s.vegaLite.title, undefined);
});

test("accepts a line chart (also as a JSON string)", () => {
  const spec = { data: { values: rows }, mark: "line", encoding: { x: { field: "m", type: "ordinal" }, y: { field: "v", type: "quantitative" } } };
  ok(chart(spec));
  ok(chart(JSON.stringify(spec)));
});

test("accepts a histogram, a boxplot and a pie", () => {
  const vals = Array.from({ length: 50 }, (_, i) => ({ score: 30 + ((i * 7) % 50), group: i % 2 ? "A" : "B" }));
  ok(chart({ data: { values: vals }, mark: "bar", encoding: { x: { field: "score", bin: true, type: "quantitative" }, y: { aggregate: "count", type: "quantitative" } } }));
  ok(chart({ data: { values: vals }, mark: "boxplot", encoding: { x: { field: "group", type: "nominal" }, y: { field: "score", type: "quantitative" } } }));
  ok(chart({ data: { values: rows }, mark: { type: "arc", innerRadius: 50 }, encoding: { theta: { field: "v", type: "quantitative" }, color: { field: "m", type: "nominal" } } }));
});

test("accepts a layered band chart (T-score profile)", () => {
  const s = ok(
    chart({
      layer: [
        { data: { values: [{ from: 40, to: 59, band: "Average" }, { from: 60, to: 69, band: "At-Risk" }, { from: 70, to: 100, band: "Clinically Significant" }] }, mark: "rect", encoding: { x: { field: "from", type: "quantitative" }, x2: { field: "to" }, color: { field: "band", type: "ordinal" } } },
        { data: { values: [{ scale: "Anxiety", t: 72 }, { scale: "Depression", t: 64 }, { scale: "Somatization", t: 55 }, { scale: "Atypicality", t: 48 }] }, mark: "point", encoding: { y: { field: "scale", type: "nominal" }, x: { field: "t", type: "quantitative", title: "T-score" } } },
      ],
    }),
  );
  const t = chartTable(s);
  assert.deepEqual(t.columns.map((c) => c.title), ["scale", "T-score"]);
  assert.equal(t.rows.length, 4);
});

test("converts old saved charts to Vega-Lite", () => {
  for (const chartType of ["bar", "horizontal_bar", "stacked_bar", "line", "area"]) {
    const s = ok({
      chartType,
      title: "Old",
      categories: ["Jul", "Aug"],
      series: [{ name: "Starter", values: [4.1, 4.9] }, { name: "Team", values: [3.2, null] }],
      valueFormat: "percent",
      sources: ["x.xlsx"],
    });
    const values = (s.vegaLite.data as { values: { category: string; series: string; value: number | null }[] }).values;
    assert.equal(values.length, 4, chartType);
    assert.deepEqual(values[1], { category: "Jul", series: "Team", value: 3.2, ...(chartType === "stacked_bar" ? { stack_order: 1 } : {}) });
    assert.ok(s.vegaLite.mark || s.vegaLite.layer, chartType);
    // The converted spec passes the same validator.
    ok({ title: "again", vega_lite: s.vegaLite, sources: [] });
  }
  bad({ chartType: "pie", title: "x", categories: ["a"], series: [] }, /chart_type/);
});

test("table and CSV come from the encoded fields; CSV guards formulas", () => {
  const s = ok(chart({ data: { values: [{ name: "=HYPERLINK(1)", n: 3, extra: "x" }] }, mark: "bar", encoding: { x: { field: "name", type: "nominal", title: "Name" }, y: { field: "n", type: "quantitative" } } }));
  assert.equal(chartCsv(s), "Name,n\n'=HYPERLINK(1),3");
});
