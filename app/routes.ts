import { type RouteConfig, index, layout, route } from "@react-router/dev/routes";

export default [
  index("routes/home.tsx"),
  route("files", "routes/files.tsx"),
  route("files/view", "routes/file-view.tsx"),
  route("settings", "routes/settings.tsx"),
  route("api/agent", "routes/api.agent.ts"),
  route("api/files", "routes/api.files.ts"),
  route("api/files/raw", "routes/api.files.raw.ts"),
  route("api/chats/:chatId", "routes/api.chats.ts"),
  layout("routes/agent-layout.tsx", [
    route("agent", "routes/agent-index.tsx"),
    route("agent/import", "routes/agent-import.tsx"),
    route("agent/:chatId", "routes/agent-chat.tsx"),
  ]),
] satisfies RouteConfig;
