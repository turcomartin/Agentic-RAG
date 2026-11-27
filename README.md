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

Early stage. This repository currently contains only this README. The stack and setup instructions will be added as the project takes shape.

## License

TBD
