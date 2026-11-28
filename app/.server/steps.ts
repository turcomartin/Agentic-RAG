/**
 * How a tool call is shown in the chat ("Read Research/brief.md").
 * Shared by the live turn loop and the import of platform sessions.
 * Pure module with relative imports so unit tests can run it with Node.
 */

const str = (v: unknown) => (typeof v === "string" ? v : undefined);

export function describeStep(name: string, input: Record<string, unknown>) {
  const p = str(input.path);
  switch (name) {
    case "list_dir":
      return { label: "Opened folder", target: p || "My files" };
    case "read_file":
      return { label: "Read", target: p ?? "" };
    case "search":
      return { label: "Searched for", target: `“${str(input.query) ?? ""}”${p ? ` in ${p}` : ""}` };
    case "file_info":
      return { label: "Checked", target: p ?? "" };
    case "write_file":
      return { label: "Created", target: p ?? "" };
    case "render_chart":
      return { label: "Charted", target: str(input.title) ?? "" };
    default:
      return { label: name, target: "" };
  }
}
