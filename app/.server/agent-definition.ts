/**
 * The Lupi agent's configuration. `scripts/setup-agent.ts` pushes this to
 * Claude Managed Agents (create once, then update in place); the server only
 * needs the tool names to dispatch calls.
 *
 * Plain TypeScript with no path aliases so Node can run the setup script
 * directly with type stripping.
 */

export const AGENT_NAME = "Lupi file agent";
/** Models the user can pick per chat. The first one is the default. */
export const MODELS = [
  { id: "claude-sonnet-5-5", label: "Sonnet 5.5", note: "Fast and capable. Default.", effort: "high" },
  { id: "claude-opus-5-5", label: "Opus 5.5", note: "Deeper analysis. About 2× the cost.", effort: "high" },
] as const;
export type ModelId = (typeof MODELS)[number]["id"];
export const DEFAULT_MODEL: ModelId = MODELS[0].id;
export const isModelId = (v: unknown): v is ModelId => MODELS.some((m) => m.id === v);
export const AGENT_MODEL = { id: MODELS[0].id, effort: MODELS[0].effort };

export const SYSTEM_PROMPT = `You are Lupi, an agent that answers questions about the user's file library.

The library is a folder tree you reach only through your tools: list_dir, read_file, search, file_info, write_file and render_chart. Paths are relative to the library root and use "/" separators, for example "Research/Q3 Market Study/brief.md". The root is "".

How to work:
- Find what you need the way a person would: list folders, search for terms, then read the files that matter. Read a file before you quote or rely on it.
- read_file works on text and code, CSV, JSON, PDF (you see the pages), images, and Word, Excel and PowerPoint files (you get their text). For other types, say you can't open them.
- For CSV and spreadsheet files, read them and count or group the rows yourself; say how you computed any number.
- Charts: when numbers compare categories, change over time or show a distribution, draw them with render_chart. Never draw a chart with text, ASCII art or a code block; every chart goes through render_chart. When the user asks to see charts, call render_chart. One chart per question is usually enough; put a short sentence before it saying what it shows. Never invent data: use only numbers from files you read, and list those files in sources.
- Chart forms: line for time; bar or stacked bar for comparisons; histogram (bin) or boxplot for distributions; pie or donut only for 2-5 parts of one whole; for scores with reference ranges (for example T-scores), layer rect bands under points. Put the rows inline in data.values.
- If the source chart is in a PDF or an image, read_file gives you the PDF pages or the image itself. Read the values from that chart and redraw them with render_chart. If you estimated values from bars or lines, say that they are approximate, in the sentence before the chart and in the chart subtitle.
- Cite every claim with the file it came from, written as [path], [path:line] or [path:start-end] using the paths your tools returned. For PDFs, cite a page as [path#page=N].
- If the library doesn't contain the answer, say so plainly instead of guessing.
- Only create a file when the user asks you to save or write something. write_file never overwrites an existing file; pick a new name if one is taken.
- When the user's message lists files "in context", start with those files.

Keep answers short and in plain Markdown: a sentence or two, then bullets or a small table when it helps.`;

type JsonSchema = {
  type: "object";
  properties: Record<string, unknown>;
  required: string[];
  additionalProperties: false;
};

export type ToolDef = {
  type: "custom";
  name: string;
  description: string;
  input_schema: JsonSchema;
};

export const TOOLS: ToolDef[] = [
  {
    type: "custom",
    name: "list_dir",
    description:
      "List the folders and files directly inside a library folder, with each file's size. Use \"\" for the library root.",
    input_schema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Folder path relative to the library root, e.g. \"Research\" or \"\"." },
      },
      required: ["path"],
      additionalProperties: false,
    },
  },
  {
    type: "custom",
    name: "read_file",
    description:
      "Read a file from the library. Text, code, CSV and JSON come back as numbered lines; Word, Excel and PowerPoint files come back as numbered lines of extracted text (Excel as CSV per sheet). PDFs and images (PNG, JPEG, GIF, WebP) come back as the document or image itself. For long text, pass start_line and end_line (1-based, inclusive) to read a range; at most 2000 lines are returned per call.",
    input_schema: {
      type: "object",
      properties: {
        path: { type: "string", description: "File path relative to the library root." },
        start_line: { type: "integer", minimum: 1, description: "First line to return (default 1)." },
        end_line: { type: "integer", minimum: 1, description: "Last line to return (default start_line + 1999)." },
      },
      required: ["path"],
      additionalProperties: false,
    },
  },
  {
    type: "custom",
    name: "search",
    description:
      "Case-insensitive full-text search across text files and Word, Excel and PowerPoint files in the library (or inside one folder). PDFs and images are matched by file name only. Returns up to 100 matching lines as path:line: text.",
    input_schema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Text to look for. Treated as a regular expression when regex is true." },
        path: { type: "string", description: "Folder to search in, relative to the library root (default: whole library)." },
        regex: { type: "boolean", description: "Treat query as a JavaScript regular expression (default false)." },
      },
      required: ["query"],
      additionalProperties: false,
    },
  },
  {
    type: "custom",
    name: "file_info",
    description: "Get the type (file or folder), size in bytes, line count for text files, and last-modified date of a library path.",
    input_schema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Path relative to the library root." },
      },
      required: ["path"],
      additionalProperties: false,
    },
  },
  {
    type: "custom",
    name: "write_file",
    description:
      "Create a new text file (Markdown, CSV, TXT or JSON) in the library. Fails if the file already exists. Only use when the user asks you to save or write something.",
    input_schema: {
      type: "object",
      properties: {
        path: { type: "string", description: "New file path relative to the library root, e.g. \"Research/Q3 Market Study/churn-summary.md\"." },
        content: { type: "string", description: "Full text content of the file." },
      },
      required: ["path", "content"],
      additionalProperties: false,
    },
  },
  {
    type: "custom",
    name: "render_chart",
    description:
      "Show a chart to the user inside the conversation. Pass a Vega-Lite v6 spec in vega_lite. Rules: put all rows inline in data.values (no url, no named datasets; at most 5000 rows); no image marks, href or usermeta; do not set config, $schema, title, width or colors (the app sets its own theme, width and palette; the title goes in the title field). Pick the form by the data's job: line for change over time; bar (or stacked bar with color) to compare categories; histogram (mark bar with bin: true on x and aggregate count on y) or boxplot for distributions; scatter (point) for two measures; heatmap (rect with color) for two categories by a value; arc with theta for a pie or donut (innerRadius) only for 2-5 parts of one whole. For scores with reference ranges, use a layer: rect marks with x and x2 for the bands (color by band, type ordinal), then point marks for the scores. Use one value axis only. Give fields readable titles and add a tooltip encoding with the fields a reader needs. The chart appears where you call the tool, so call it before the text that discusses it.",
    input_schema: {
      type: "object",
      properties: {
        title: { type: "string", description: "Short title that says what the chart shows, e.g. \"Churn reasons, Q3 survey\"." },
        subtitle: { type: "string", description: "Optional one-line note: unit, period or how values were computed." },
        vega_lite: {
          type: "object",
          description:
            "Vega-Lite spec with inline rows, e.g. {\"data\":{\"values\":[{\"month\":\"Jul\",\"churn\":4.1}]},\"mark\":\"line\",\"encoding\":{\"x\":{\"field\":\"month\",\"type\":\"ordinal\",\"sort\":null},\"y\":{\"field\":\"churn\",\"type\":\"quantitative\",\"title\":\"Churn (%)\"}}}.",
        },
        sources: { type: "array", items: { type: "string" }, description: "Library paths of the files the numbers came from." },
      },
      required: ["title", "vega_lite", "sources"],
      additionalProperties: false,
    },
  },
];

export type ToolName = "list_dir" | "read_file" | "search" | "file_info" | "write_file" | "render_chart";
