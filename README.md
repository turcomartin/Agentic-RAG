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

Write operations (create, move, delete) are available from the UI and can optionally be exposed to the agent behind a confirmation step.

## Planned features

- [ ] File browser sidebar with folder tree
- [ ] Upload files and folders (text, Markdown, PDF, code)
- [ ] Claude-style chat with streaming responses
- [ ] Visible tool calls: see each folder listed and file read
- [ ] Citations that open the referenced file at the cited lines
- [ ] Conversation history
- [ ] Optional semantic search for large collections

## Status

The UI shell is in place: a React Router (framework mode) app that implements the **Lupi** design — a Files screen and an Agent chat screen, in light and dark themes, with a phone layout for the chat. Data is mocked in `app/data/`; there is no file-system backend or agent yet.

## Getting started

Requires Node 20+.

```bash
npm install
npm run dev        # http://localhost:5173
npm run typecheck
npm run build && npm start
```

### Routes

| Path                     | Screen                                                       |
| ------------------------ | ------------------------------------------------------------ |
| `/files`                 | File browser. `?file=` selects a file, `?view=grid` switches view, `?q=` searches |
| `/agent`                 | Redirects to the latest conversation                         |
| `/agent/churn-findings`  | Chat with visible tool steps and a live (simulated) agent run |
| `/agent/survey-q2-vs-q3` | Chat with an inline comparison table                         |
| `/agent/new`             | Empty conversation                                           |

### Layout

```
app/
  root.tsx            # document shell, fonts, theme bootstrap
  routes.ts           # route config
  routes/             # files, agent layout (nav rail), agent chat
  components/         # icons, logo, theme toggle, file navigator, transcripts
  data/               # mock library and conversations
  app.css             # design tokens (light + dark) and styles
```

## License

TBD
