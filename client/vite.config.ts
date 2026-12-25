import { defineConfig } from "vite";

/**
 * In development Vite serves the client on :5173 and forwards the API and the
 * WebSocket to the game server on :3001, so the browser sees one origin, as in
 * production (where the server serves the built client itself). No CORS needed.
 */
export default defineConfig({
  server: {
    port: 5173,
    // Expose on the local network for testing on phones.
    host: true,
    proxy: {
      "/api": "http://localhost:3001",
      "/health": "http://localhost:3001",
      "/socket.io": { target: "http://localhost:3001", ws: true },
    },
  },
});
