import http from "node:http";
import { createServer as createViteServer } from "vite";
import { handleApi } from "./api.ts";

const PORT = Number(process.env.PORT ?? 5178);
const HOST = process.env.HOST ?? "127.0.0.1";

const vite = await createViteServer({
  server: { middlewareMode: true },
  appType: "spa",
});

const server = http.createServer(async (req, res) => {
  if (await handleApi(req, res)) return;
  vite.middlewares(req, res, () => {
    res.writeHead(404);
    res.end("not found");
  });
});

server.listen(PORT, HOST, () => {
  console.log(`Intelligent UI demo: http://${HOST}:${PORT}`);
});
