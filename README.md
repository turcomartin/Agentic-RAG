<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/lupi-wordmark-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="docs/brand/lupi-wordmark.svg">
    <img alt="Lupi" src="docs/brand/lupi-wordmark.svg" width="220">
  </picture>
</p>

<h3 align="center">Agentic RAG: a file library you explore by chat</h3>

**Lupi** is a file library that you can talk to. You keep folders and files in it. Then you ask questions in a chat. A Claude agent on [Claude Managed Agents](https://platform.claude.com/docs/en/managed-agents/overview) finds and reads the files, and answers with citations.

There is no vector store. The agent uses the file system like a person: it lists folders, opens files, searches, and follows references.

<p align="center">
  <img src="docs/images/files.png" alt="Files screen" width="32%">
  <img src="docs/images/chat-citations.png" alt="Chat with tool steps and citations" width="32%">
  <img src="docs/images/chat-chart.png" alt="Chat answer with a chart" width="32%">
</p>

## Features

**File library**
- Browse folders in a tree, list or grid view.
- Search file names and file contents.
- Create folders and text files. Upload files and whole folders.
- Drag and drop between folders and to Trash.
- Rename inline (double-click or F2). Sort. Copy. Star.
- Recent, Starred and Trash sections. Restore from Trash.

**File viewer**
- Markdown, CSV tables, source code with line numbers (cited lines are highlighted), PDF pages, images.
- Extracted text of Word, Excel and PowerPoint files.

**Chat**
- Streaming answers with visible tool steps (each folder listed, each file read).
- Citations open the file at the cited lines or PDF page.
- `@` mentions add files to the context. Each file goes to the agent only once per session.
- Model choice per chat: Sonnet 5.5 (default) or Opus 5.5.
- Vega-Lite charts in answers, with a table view and CSV download.
- Saved chat history. Reopen a chat and continue it.
- Import sessions from the Claude Platform.
- After an agent update, an old chat moves to a new session automatically (the chat shows a short note).

**Document types the agent reads**
- Text, code, CSV and JSON.
- PDF and images (sent to Claude as document and image blocks).
- Word (.docx), Excel (.xlsx) and PowerPoint (.pptx). The server extracts their text.

## How it works

```
┌──────────────┐     message      ┌──────────────┐    tool calls    ┌──────────────┐
│   Chat UI    │ ───────────────▶ │    Agent     │ ───────────────▶ │ File library │
│  (browser)   │ ◀─────────────── │   (Claude)   │ ◀─────────────── │  (library/)  │
└──────────────┘  answer + cites  └──────────────┘   file contents  └──────────────┘
```

Anthropic runs the agent loop. The tools are custom tools. They run on this server, on the local library folder. Files leave your machine only when the agent reads them.

| Tool           | Purpose                                                                 |
| -------------- | ----------------------------------------------------------------------- |
| `list_dir`     | List the contents of a folder                                           |
| `read_file`    | Read a file or a line range (text, PDF, image, Office)                 |
| `search`       | Full-text or pattern search across files                                |
| `file_info`    | Size, type and modified date of a path                                  |
| `write_file`   | Create a new `.md`, `.csv`, `.txt` or `.json` file (never overwrites)   |
| `render_chart` | Show a Vega-Lite chart in the answer                                    |

Move, rename and delete are only in the UI. The agent cannot see hidden files or files outside the library.

## Getting started

Requires Node 22.18+.

```bash
npm install
cp .env.example .env   # then add your ANTHROPIC_API_KEY
npm run agent:setup    # creates the agent + environment, writes their IDs to .env
npm run dev            # http://localhost:5173
```

> [!IMPORTANT]
> Run `npm run agent:setup` again after each change to `app/.server/agent-definition.ts`, then restart the server.
> **Existing installs must run it once after this update** to get the current tools and the Sonnet 5.5 default. Settings shows a warning when the deployed agent does not match `agent-definition.ts`.

Production build:

```bash
npm run build && npm start
```

## Configuration

Set these in `.env` (see `.env.example`). `.env` is git-ignored and read only on the server. The key never goes to the browser.

| Variable                    | Default        | Purpose                                                         |
| --------------------------- | -------------- | --------------------------------------------------------------- |
| `ANTHROPIC_API_KEY`         | —              | Anthropic API key (required)                                    |
| `LUPI_AGENT_ID`             | —              | Managed Agents agent. Written by `npm run agent:setup`          |
| `LUPI_ENVIRONMENT_ID`       | —              | Managed Agents environment. Written by `npm run agent:setup`    |
| `LUPI_SESSION_BUDGET_CENTS` | `200` ($2)     | Spending cap per chat session, in US cents                      |
| `LUPI_LIBRARY_DIR`          | `library`      | Folder the agent reads and writes                               |
| `LUPI_DATA_DIR`             | `.lupi-data`   | App state (saved chats, trash, stars). Outside the library      |

A Managed Agents session keeps one model. If you change the model in a chat, a new session starts and gets the earlier turns as text.

## Security

> [!WARNING]
> The app has **no login**. Anyone who can open it can read, change and delete your files, and spend your API credit. Run it only on `localhost` or behind your own authentication.

## Routes

| Path                        | Screen                                                                                                   |
| --------------------------- | -------------------------------------------------------------------------------------------------------- |
| `/`                         | Redirects to `/files`                                                                                    |
| `/files`                    | File browser. `?path=` opens a folder, `?file=` selects a file, `?view=grid`, `?q=` searches, `?section=recent\|starred\|trash` |
| `/files/view?path=`         | File viewer. `&lines=10-12` highlights cited lines                                                       |
| `/settings`                 | Agent and storage configuration (read only), agent version check                                         |
| `/agent`                    | Redirects to the latest chat                                                                             |
| `/agent/new`                | New chat. `?context=` adds files to the context                                                          |
| `/agent/:chatId`            | A saved chat (or an example chat)                                                                        |
| `/agent/import`             | Import sessions from the Claude Platform                                                                 |
| `POST /api/agent`           | Runs one agent turn. Streams NDJSON events (steps, text, charts, created files)                           |
| `POST /api/files`           | File operations (`intent`: new-folder, new-file, upload, rename, copy, move, trash, restore, purge, empty-trash, star) |
| `GET /api/files/raw`        | A file's bytes for previews and downloads                                                                |
| `PUT/DELETE /api/chats/:id` | Save or delete a chat                                                                                    |

## Layout

```
app/
  root.tsx              # document shell, fonts, theme bootstrap
  routes.ts             # route config
  app.css               # design tokens (light + dark) and styles
  .server/              # server only: agent definition and version, session loop,
                        #   library tools, document extraction, chats, platform import
  routes/               # files, file viewer, settings, agent layout + chat, import, API routes
  components/           # icons, logo, theme toggle, file navigator, dialogs, transcripts, live agent, chart
  data/                 # example chats, mock library data, chart spec checks
docs/brand/             # logo SVG files
library/                # sample files the agent works on
scripts/                # agent setup, Playwright evidence scripts, mock Anthropic API
tests/                  # node:test unit tests and fixtures
```

## Scripts and tests

```bash
npm test             # unit tests (node:test)
npm run typecheck    # route types + tsc
```

Playwright evidence scripts in `scripts/`. They run against a dev server and **stub the agent** (no API key needed). See the header of each file for the exact commands.

- `e2e-evidence.cjs`: files, viewer, chat, citations, history.
- `e2e-evidence-2.cjs`: drag and drop, inline rename, sort, copy, folder upload, Office files, model choice, charts.
- `e2e-evidence-3.cjs`: agent version check and new session after an agent update. Uses the real server with `mock-anthropic.mjs` in place of the Anthropic API.
- `e2e-evidence-import.cjs`: import of Claude Platform sessions, from a recorded fixture.
- `e2e-charts.cjs`: Vega-Lite charts in answers.
- `e2e-context-once.cjs`: files in context go to the agent once per session.

## License

TBD
