import type { IconName } from "~/components/icons";

/**
 * Mock library data from the design. This stands in for a real file-system
 * backend until one exists; route loaders read from here.
 */

export type Tone = "blue" | "orange" | "green" | "gray";

export type FileKind = "pdf" | "md" | "img" | "sheet" | "audio" | "video" | "code" | "zip";

export const KINDS: Record<FileKind, { label: string; icon: IconName; tone: Tone }> = {
  pdf: { label: "PDF document", icon: "file", tone: "blue" },
  md: { label: "Markdown", icon: "file", tone: "blue" },
  img: { label: "PNG image", icon: "image", tone: "orange" },
  sheet: { label: "CSV data", icon: "table", tone: "green" },
  audio: { label: "Audio", icon: "audio", tone: "orange" },
  video: { label: "MP4 video", icon: "video", tone: "blue" },
  code: { label: "Python", icon: "code", tone: "green" },
  zip: { label: "ZIP archive", icon: "zip", tone: "gray" },
};

export type LibraryFile = {
  id: string;
  name: string;
  kind: FileKind;
  size: string;
  modified: string;
  owner: string;
  summary: string;
};

export type Folder = { name: string; count: string; tone: Tone };

export type FolderView = {
  path: string[];
  title: string;
  folders: Folder[];
  files: LibraryFile[];
};

export const Q3_STUDY: FolderView = {
  path: ["My files", "Research", "Q3 Market Study"],
  title: "Q3 Market Study",
  folders: [
    { name: "Interviews", count: "12 files", tone: "orange" },
    { name: "Datasets", count: "7 files", tone: "green" },
    { name: "Drafts", count: "5 files", tone: "blue" },
    { name: "Archive", count: "31 files", tone: "gray" },
  ],
  files: [
    { id: "f1", name: "q3-market-report.pdf", kind: "pdf", size: "4.8 MB", modified: "Nov 24", owner: "You", summary: "Quarterly market report covering segment trends, pricing pressure and churn drivers. 24 pages, with tables the agent can query." },
    { id: "f2", name: "survey-responses.csv", kind: "sheet", size: "312 KB", modified: "Nov 23", owner: "Dana R.", summary: "Customer survey export with free-text answers. Columns detected: respondent, plan, satisfaction, reason_for_leaving, comment." },
    { id: "f3", name: "interview-03.m4a", kind: "audio", size: "41.2 MB", modified: "Nov 21", owner: "You", summary: "Customer interview recording, transcribed. Ask the agent for quotes or a topic breakdown." },
    { id: "f4", name: "competitor-landscape.png", kind: "img", size: "2.1 MB", modified: "Nov 20", owner: "Theo K.", summary: "Positioning chart of competitors on price vs. depth of features. Text in the image has been read." },
    { id: "f5", name: "churn-model.py", kind: "code", size: "9 KB", modified: "Nov 19", owner: "You", summary: "Script that loads survey-responses.csv and fits a churn classifier. References two other files in this folder." },
    { id: "f6", name: "product-demo.mp4", kind: "video", size: "186 MB", modified: "Nov 18", owner: "Dana R.", summary: "Recorded product walkthrough with chapters generated from the transcript." },
    { id: "f7", name: "raw-exports.zip", kind: "zip", size: "74.5 MB", modified: "Nov 15", owner: "You", summary: "Archive of raw CRM exports. Contents listed; unzip to let the agent read individual files." },
    { id: "f8", name: "brief.md", kind: "md", size: "6 KB", modified: "Nov 12", owner: "Theo K.", summary: "Project brief: goals, questions to answer and deadlines for the Q3 study." },
  ],
};

export const COLLECTIONS: { name: string; tone: Tone }[] = [
  { name: "Research", tone: "blue" },
  { name: "Design assets", tone: "orange" },
  { name: "Datasets", tone: "green" },
];

/** Folder tree shown in the agent's file navigator. */
export type TreeFile = { name: string; icon: IconName; tone: Tone; isNew?: boolean };
export type TreeFolder = { id: string; name: string; children: TreeNode[] };
export type TreeNode = TreeFile | TreeFolder;

export const isFolder = (n: TreeNode): n is TreeFolder => "children" in n;

export const TREE: TreeNode[] = [
  {
    id: "research",
    name: "Research",
    children: [
      {
        id: "q3",
        name: "Q3 Market Study",
        children: [
          {
            id: "interviews",
            name: "Interviews",
            children: [
              { name: "interview-01.m4a", icon: "audio", tone: "orange" },
              { name: "interview-03.m4a", icon: "audio", tone: "orange" },
            ],
          },
          { name: "brief.md", icon: "doc", tone: "blue" },
          { name: "churn-model.py", icon: "code", tone: "green" },
          { name: "churn-summary.md", icon: "doc", tone: "blue", isNew: true },
          { name: "competitor-landscape.png", icon: "image", tone: "orange" },
          { name: "q3-market-report.pdf", icon: "doc", tone: "blue" },
          { name: "survey-responses.csv", icon: "table", tone: "green" },
        ],
      },
      {
        id: "pricing",
        name: "Pricing 2026",
        children: [{ name: "pricing-notes.md", icon: "doc", tone: "blue" }],
      },
    ],
  },
  {
    id: "design",
    name: "Design assets",
    children: [
      { name: "hero-shot.jpg", icon: "image", tone: "orange" },
      { name: "logo-final.svg", icon: "image", tone: "orange" },
    ],
  },
  {
    id: "datasets",
    name: "Datasets",
    children: [
      { name: "crm-accounts.parquet", icon: "table", tone: "green" },
      { name: "survey-q2.csv", icon: "table", tone: "green" },
      { name: "survey-q3.csv", icon: "table", tone: "green" },
    ],
  },
];

/** Look up a file's tone anywhere in the tree (used for context chips). */
export function toneOf(name: string, nodes: TreeNode[] = TREE): Tone | undefined {
  for (const n of nodes) {
    if (isFolder(n)) {
      const t = toneOf(name, n.children);
      if (t) return t;
    } else if (n.name === name) {
      return n.tone;
    }
  }
  return undefined;
}
