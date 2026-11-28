import { type RouteConfig, index, layout, route } from "@react-router/dev/routes";

export default [
  index("routes/home.tsx"),
  route("files", "routes/files.tsx"),
  route("api/agent", "routes/api.agent.ts"),
  layout("routes/agent-layout.tsx", [
    route("agent", "routes/agent-index.tsx"),
    route("agent/:chatId", "routes/agent-chat.tsx"),
  ]),
] satisfies RouteConfig;
