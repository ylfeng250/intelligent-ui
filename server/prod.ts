import { createReadStream, existsSync } from "node:fs";
import { stat } from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { handleApi } from "./api.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = existsSync(path.resolve(__dirname, "../dist"))
  ? path.resolve(__dirname, "../dist")
  : path.resolve(__dirname, "../../dist");
const PORT = Number(process.env.PORT ?? 3000);
const HOST = process.env.HOST ?? "0.0.0.0";

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".wav": "audio/wav",
  ".mp3": "audio/mpeg",
  ".mp4": "video/mp4",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".map": "application/json; charset=utf-8",
};

// Zero `unsafe-eval`: AST safe-expr interpreter runs without eval/Function!
const MAIN_CSP =
  "default-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; object-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; media-src 'self'; worker-src 'self'; manifest-src 'self'; frame-src 'self'";

// Dedicated isolated opaque-origin sandbox CSP for `<AppBlock>` frames
const SANDBOX_CSP =
  "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'self'";

const server = http.createServer(async (req, res) => {
  if (await handleApi(req, res)) return;
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("method not allowed");
    return;
  }
  const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "127.0.0.1"}`);
  const requested = path.resolve(distDir, `.${decodeURIComponent(url.pathname)}`);
  if (requested !== distDir && !requested.startsWith(distDir + path.sep)) {
    res.writeHead(404);
    res.end("not found");
    return;
  }
  const file = await resolveFile(requested);
  if (!file) {
    res.writeHead(404);
    res.end("not found");
    return;
  }
  const ext = path.extname(file);
  const isAppBlockSandbox =
    url.pathname === "/iui-sandbox.html" || /\/appblock-sandbox[^/]*\.html$/i.test(url.pathname);
  const headers: Record<string, string> = {
    "Content-Type": MIME[ext] ?? "application/octet-stream",
    "Cache-Control": ext === ".html" ? "no-cache" : "public, max-age=31536000, immutable",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "X-Frame-Options": isAppBlockSandbox ? "SAMEORIGIN" : "DENY",
    "Content-Security-Policy": isAppBlockSandbox ? SANDBOX_CSP : MAIN_CSP,
  };
  res.writeHead(200, headers);
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  createReadStream(file).pipe(res);
});

server.listen(PORT, HOST, () => {
  console.log(`Intelligent UI production: http://${HOST}:${PORT}`);
});

async function resolveFile(requested: string): Promise<string | null> {
  try {
    const info = await stat(requested);
    if (info.isFile()) return requested;
  } catch {
    // fall through to SPA index
  }
  if (!path.extname(requested)) {
    const index = path.join(distDir, "index.html");
    try {
      await stat(index);
      return index;
    } catch {
      return null;
    }
  }
  return null;
}
