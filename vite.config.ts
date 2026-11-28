import { reactRouter } from "@react-router/dev/vite";
import { defineConfig } from "vite";

// Load server secrets (ANTHROPIC_API_KEY, LUPI_*) from .env into process.env
// for the dev server. They are read only by server code under app/.server.
try {
  process.loadEnvFile();
} catch {
  // No .env file; the agent route will explain what to set up.
}

export default defineConfig({
  plugins: [reactRouter()],
  resolve: {
    tsconfigPaths: true,
  },
});
