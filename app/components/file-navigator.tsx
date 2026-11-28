import { useState } from "react";
import { Icon, type IconName } from "./icons";
import { fileKey, isFolder, type Tone, type TreeNode } from "~/data/library";

type Props = {
  tree: TreeNode[];
  open: Set<string>;
  onToggleFolder: (id: string) => void;
  /** Keys (library paths) of files in the chat's context. */
  context: string[];
  /** Files the agent already received in this chat; clicking them does nothing. */
  locked?: string[];
  onToggleFile: (key: string) => void;
  /** Keys of files the agent is reading right now, highlighted live. */
  readingFiles?: string[];
  idPrefix?: string;
};

type Row =
  | { kind: "folder"; id: string; name: string; depth: number; expanded: boolean }
  | { kind: "file"; key: string; name: string; icon: IconName; tone: Tone; isNew?: boolean; depth: number };

function flatten(nodes: TreeNode[], open: Set<string>, filter: string, depth = 0): Row[] {
  const rows: Row[] = [];
  for (const n of nodes) {
    if (isFolder(n)) {
      const children = flatten(n.children, open, filter, depth + 1);
      if (filter && children.length === 0) continue;
      const expanded = filter ? true : open.has(n.id);
      rows.push({ kind: "folder", id: n.id, name: n.name, depth, expanded });
      if (expanded) rows.push(...children);
    } else if (!filter || n.name.toLowerCase().includes(filter)) {
      rows.push({ kind: "file", key: fileKey(n), name: n.name, icon: n.icon, tone: n.tone, isNew: n.isNew, depth });
    }
  }
  return rows;
}

/** Folder tree; clicking a file adds it to (or removes it from) the chat's context. */
export function FileNavigator({ tree, open, onToggleFolder, context, locked = [], onToggleFile, readingFiles = [], idPrefix = "nav" }: Props) {
  const [filter, setFilter] = useState("");
  const rows = flatten(tree, open, filter.trim().toLowerCase());

  return (
    <>
      <label className="search search-sm">
        <Icon name="search" size={16} className="muted" />
        <span className="sr">Filter files</span>
        <input
          id={`${idPrefix}-filter`}
          type="search"
          placeholder="Filter files"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      </label>
      <p className="nav-hint">
        Click a file to add it to the conversation. The agent can also browse here on its own.
      </p>
      <ul role="tree" aria-label="My files" className="tree">
        {rows.map((row) => {
          const pad = { paddingLeft: 8 + row.depth * 18 };
          if (row.kind === "folder") {
            return (
              <li role="none" key={`d-${row.id}`}>
                <button
                  type="button"
                  role="treeitem"
                  aria-expanded={row.expanded}
                  className="tree-row tree-folder"
                  style={pad}
                  onClick={() => onToggleFolder(row.id)}
                >
                  <span aria-hidden="true" className={row.expanded ? "chev chev-open" : "chev"}>
                    <Icon name="chevronRight" size={14} strokeWidth={2.4} />
                  </span>
                  <Icon name="folder" size={16} className="muted" />
                  <span className="truncate">{row.name}</span>
                </button>
              </li>
            );
          }
          const inCtx = context.includes(row.key);
          const isLocked = locked.includes(row.key);
          const here = readingFiles.includes(row.key);
          const state = here ? "reading" : inCtx ? "in-context" : undefined;
          return (
            <li role="none" key={`f-${row.key}`}>
              <button
                type="button"
                role="treeitem"
                aria-selected={inCtx}
                data-state={state}
                className="tree-row tree-file"
                style={pad}
                title={isLocked ? `${row.key} — already in this chat` : row.key}
                aria-disabled={isLocked || undefined}
                onClick={() => onToggleFile(row.key)}
              >
                <span aria-hidden="true" className="chev chev-hidden" />
                <Icon name={row.icon} size={16} className={`tone-${row.tone}-icon`} />
                <span className="mono truncate">{row.name}</span>
                {here ? (
                  <span className="tree-tag tree-reading">
                    <span className="pulse" aria-hidden="true" />
                    reading
                  </span>
                ) : row.isNew ? (
                  <span className="tree-tag pill pill-green pill-xs">new</span>
                ) : inCtx ? (
                  <span className="tree-tag tree-check">
                    <Icon name="check" size={16} strokeWidth={2.4} />
                  </span>
                ) : null}
              </button>
            </li>
          );
        })}
        {rows.length === 0 && <li className="small muted nav-hint">No files match.</li>}
      </ul>
    </>
  );
}
