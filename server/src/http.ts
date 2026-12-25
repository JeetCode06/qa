import { createReadStream, existsSync, statSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, join, normalize, sep } from "node:path";
import {
  LEADERBOARD_DEFAULT_LIMIT,
  LEADERBOARD_MAX_LIMIT,
  RECENT_GAMES_LIMIT,
  type LeaderboardResponse,
  type RecentGamesResponse,
} from "@quiz/shared";
import type { Leaderboard } from "./leaderboard";

export interface HttpDeps {
  clientOrigins: readonly string[];
  leaderboard: Leaderboard;
  stats: () => Record<string, unknown>;
  /** Folder with the built client (client/dist). When it exists, the server also serves the app. */
  clientDir: string;
}

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".json": "application/json; charset=utf-8",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};

/**
 * Security headers for the app's pages. The CSP lets the page load only its
 * own scripts, styles and fonts, connect only back to this server (HTTP and
 * WebSocket), and show question images from any https site.
 */
const SECURITY_HEADERS: Record<string, string> = {
  "Content-Security-Policy":
    "default-src 'self'; img-src 'self' https: data:; connect-src 'self' ws: wss:; style-src 'self'; font-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
};

/**
 * Plain HTTP routes next to Socket.IO:
 *   GET /health                liveness check for the host
 *   GET /api/leaderboard       all-time top players (?limit=1..50)
 *   GET /api/games/recent      latest finished games
 *   anything else              the built client, with index.html for app routes
 */
export function createHttpHandler(deps: HttpDeps) {
  const serveClient = existsSync(join(deps.clientDir, "index.html"));

  return (req: IncomingMessage, res: ServerResponse): void => {
    const url = new URL(req.url ?? "/", "http://localhost");
    allowCors(req, res, deps.clientOrigins);

    if (req.method === "OPTIONS") {
      res.writeHead(204, { "Access-Control-Allow-Methods": "GET", "Access-Control-Max-Age": "86400" });
      res.end();
      return;
    }
    if (req.method !== "GET" && req.method !== "HEAD") return sendJson(res, 405, { error: "Method not allowed." });

    if (url.pathname === "/health") return sendJson(res, 200, { ok: true, uptime: process.uptime(), ...deps.stats() });

    if (url.pathname === "/api/leaderboard") {
      const limit = parseLimit(url.searchParams.get("limit"));
      return respond(res, deps.leaderboard.top(limit).then((entries): LeaderboardResponse => ({ entries })));
    }
    if (url.pathname === "/api/games/recent") {
      return respond(res, deps.leaderboard.recent(RECENT_GAMES_LIMIT).then((games): RecentGamesResponse => ({ games })));
    }
    if (url.pathname.startsWith("/api/")) return sendJson(res, 404, { error: "Not found." });

    if (serveClient) return sendStatic(res, deps.clientDir, url.pathname);
    sendJson(res, 404, { error: "Not found." });
  };
}

function respond(res: ServerResponse, body: Promise<unknown>): void {
  body
    .then((data) => sendJson(res, 200, data, { "Cache-Control": "no-cache" }))
    .catch((err: unknown) => {
      console.error("[http] request failed:", err);
      sendJson(res, 503, { error: "This is unavailable right now." });
    });
}

/**
 * Serves a file from the client build. Paths are normalised and must stay
 * inside the build folder, so "/../server/.env" can never escape it. Unknown
 * paths get index.html, so a refreshed room link still loads the app.
 */
function sendStatic(res: ServerResponse, root: string, pathname: string): void {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return sendJson(res, 400, { error: "Bad path." });
  }
  const file = normalize(join(root, decoded));
  const inside = file === root || file.startsWith(root.endsWith(sep) ? root : root + sep);
  const isFile = inside && existsSync(file) && statSync(file).isFile();
  const target = isFile ? file : join(root, "index.html");
  // Vite gives built assets content hashes in their names, so they can be cached for a year.
  const cache = isFile && decoded.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache";
  res.writeHead(200, {
    "Content-Type": TYPES[extname(target)] ?? "application/octet-stream",
    "Cache-Control": cache,
    ...SECURITY_HEADERS,
  });
  createReadStream(target).pipe(res);
}

/** Echoes the Origin header back only when it is one of the allowed client origins. */
function allowCors(req: IncomingMessage, res: ServerResponse, origins: readonly string[]): void {
  const origin = req.headers.origin;
  if (origin && origins.includes(origin)) res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Vary", "Origin");
}

function parseLimit(raw: string | null): number {
  const n = Number(raw ?? LEADERBOARD_DEFAULT_LIMIT);
  if (!Number.isInteger(n)) return LEADERBOARD_DEFAULT_LIMIT;
  return Math.min(LEADERBOARD_MAX_LIMIT, Math.max(1, n));
}

function sendJson(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "X-Content-Type-Options": "nosniff", ...headers });
  res.end(JSON.stringify(body));
}
