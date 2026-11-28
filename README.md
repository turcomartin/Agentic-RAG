# Agentic RAG

A file system you can talk to. Agentic RAG lets you manage a collection of folders and files and explore them through a chat interface modeled on Claude.

Instead of embedding everything into a vector store and hoping the right chunks come back, an agent navigates the file system the way a person would: it lists folders, opens files, searches, follows references, and then answers with citations to the files it read.

## Goals

- **Manage a file system.** Create, upload, rename, move, and delete folders and files from the UI.
- **Explore it by chatting.** Ask questions in a Claude-style conversation, and the agent uses tools to find and read what it needs.
- **Show the work.** Every answer shows which files the agent opened and links back to the source.
- **Stay simple.** The file system is the index. No mandatory embedding pipeline.

## How it works

```
┌──────────────┐     message      ┌──────────────┐    tool calls    ┌──────────────┐
│   Chat UI    │ ───────────────▶ │    Agent     │ ───────────────▶ │ File system  │
│ (Claude-like)│ ◀─────────────── │   (Claude)   │ ◀─────────────── │   (folders   │
└──────────────┘  answer + cites  └──────────────┘   file contents  │  and files)  │
                                                                    └──────────────┘
```

The agent runs a tool-use loop with a small set of file-system tools:

| Tool          | Purpose                                     |
| ------------- | ------------------------------------------- |
| `list_dir`    | List the contents of a folder               |
| `read_file`   | Read a file, or a line range within it      |
| `search`      | Full-text or pattern search across files    |
| `file_info`   | Size, type, and modified date for a path    |
| `render_chart`| Show a Vega-Lite chart (line, bar, histogram, box plot, pie, scatter, heatmap, layered) inside the answer |

`read_file` reads text, code, CSV and JSON; PDFs and images (sent to Claude as document and image blocks); and Word, Excel and PowerPoint files (their text is extracted on the server, because the API does not accept those formats).

Write operations (create, move, delete) are available from the UI and can optionally be exposed to the agent behind a confirmation step.

Writing is limited to `write_file`, which only creates new `.md`, `.csv`, `.txt` or `.json` files (it never overwrites). Move and delete stay in the UI.

## Planned features

- [x] File browser sidebar with folder tree
- [x] Upload files (text, Markdown, PDF, code, images), create folders and text files, rename, move, star, delete to Trash and restore
- [x] Claude-style chat with streaming responses
- [x] Visible tool calls: see each folder listed and file read
- [x] Citations that open the referenced file at the cited lines
- [x] Conversation history (saved on the server, reopen and continue a chat)
- [x] `@` mentions in the composer to add files to the context
- [x] Drag and drop files and folders between folders (and onto Trash); inline rename (double-click or F2); sort; copy; folder upload
- [x] Read PDFs, images, Word, Excel and PowerPoint files in chat
- [x] Model choice per chat: Sonnet 5.5 (default) or Opus 5.5
- [x] Charts inside answers, with a table view and CSV download
- [ ] Optional semantic search for large collections

## Status

A React Router (framework mode) app implementing the **Lupi** design — a Files screen and an Agent chat screen, light and dark themes, phone layout for the chat.

The chat is backed by a **Claude agent on [Claude Managed Agents](https://platform.claude.com/docs/en/managed-agents/overview)** (beta). Anthropic runs the agent loop; the file tools above are custom tools that run on this server against the local `library/` folder, so files never leave your machine except for what the agent reads. The Files screen works on the same `library/` folder. App state (saved chats, trash, stars) is kept in `LUPI_DATA_DIR` (default `.lupi-data/`), outside the library, so the agent never sees it.

## Getting started

Requires Node 22.18+.

```bash
npm install
cp .env.example .env   # then add your ANTHROPIC_API_KEY
npm run agent:setup    # creates the agent + environment, writes their IDs to .env
npm run dev            # http://localhost:5173
```

`.env` is git-ignored and only read on the server; the key never reaches the browser. Re-run `npm run agent:setup` after changing `app/.server/agent-definition.ts` to publish a new agent version. **Existing installs must re-run it once** to get the `render_chart` tool, the new `read_file` description and the Sonnet 5.5 default. Then restart the server. Saved chats on an older agent version move to a new session on their next message (the chat shows a short note), and Settings warns when the deployed agent doesn't match `agent-definition.ts`.

Each chat runs on Sonnet 5.5 unless you pick Opus 5.5 in the chat header. A Managed Agents session keeps one model, so switching model mid-chat starts a new session that receives the earlier turns as text.

Each conversation is one agent session with a spending cap (`LUPI_SESSION_BUDGET_CENTS`, default 200 = $2). Point `LUPI_LIBRARY_DIR` at another folder to chat with your own files. The agent can't read hidden files or anything outside that folder.

```bash
npm run typecheck
npm run build && npm start
```

### Routes

| Path                     | Screen                                                       |
| ------------------------ | ------------------------------------------------------------ |
| `/files`                 | File browser. `?path=` opens a folder, `?file=` selects a file, `?view=grid` switches view, `?q=` searches names and contents, `?section=recent\|starred\|trash` |
| `/files/view?path=`      | File viewer (Markdown, CSV table, source with line numbers, images, PDF). `&lines=10-12` highlights cited lines |
| `/settings`              | Agent and storage configuration (read only)                  |
| `/agent`                 | Redirects to the latest conversation                         |
| `/agent/churn-findings`  | Example chat with visible tool steps; new messages go to the live agent |
| `/agent/survey-q2-vs-q3` | Chat with an inline comparison table                         |
| `/agent/new`             | Empty conversation                                           |
| `POST /api/agent`        | Runs one agent turn; streams NDJSON events (steps, text, created files) |
| `POST /api/files`        | File operations from the UI (`intent`: new-folder, new-file, upload, rename, move, trash, restore, purge, empty-trash, star) |
| `GET /api/files/raw`     | A file's bytes for previews and downloads                    |
| `PUT/DELETE /api/chats/:id` | Save or delete a conversation                             |

### Layout

```
app/
  root.tsx            # document shell, fonts, theme bootstrap
  routes.ts           # route config
  .server/            # agent definition, Managed Agents session loop, library tools (server only)
  routes/             # files, agent layout (nav rail), agent chat, api.agent
  components/         # icons, logo, theme toggle, file navigator, transcripts, live agent
  data/               # mock Files data and example conversations
library/              # sample files the agent works on
scripts/setup-agent.ts  # creates/updates the agent and environment
  app.css             # design tokens (light + dark) and styles
```

## License

TBD
