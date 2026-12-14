// The panel: a local web page that redraws whenever the board or the GitHub cache changes.
import { watch } from "node:fs";
import { chmod, mkdir, readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { syncGithub } from "./github.mjs";
import { changeBoard, home, PRIVATE_FOLDER, readBoard, readConfig, readGithub, readTodos } from "./store.mjs";

const root = dirname(fileURLToPath(import.meta.url));
const ASSETS = {
  "/": [join(root, "../web/index.html"), "text/html; charset=utf-8"],
  "/app.js": [join(root, "../web/app.js"), "text/javascript; charset=utf-8"],
  "/styles.css": [join(root, "../web/styles.css"), "text/css; charset=utf-8"],
  "/model.mjs": [join(root, "model.mjs"), "text/javascript; charset=utf-8"],
};

/** A request body, up to 1 MiB. */
async function readBody(request) {
  let body = "";
  for await (const chunk of request) {
    body += chunk;
    if (body.length > 1024 * 1024) throw new Error("request too large");
  }
  return body;
}

/** The panel answers only on loopback names, so another site cannot read it through DNS tricks. */
const allowedHost = (host, port) => [`127.0.0.1:${port}`, `localhost:${port}`].includes(host ?? "");
const allowedOrigin = (origin, port) => [`http://127.0.0.1:${port}`, `http://localhost:${port}`].includes(origin);

/**
 * Starts the panel on the configured port. Resolves to the server, or to null when another
 * Tasks process already serves it: that one shows this one's changes through the files.
 */
export async function startWeb({ log = (line) => process.stderr.write(`${line}\n`) } = {}) {
  const config = await readConfig();
  await mkdir(home(), PRIVATE_FOLDER);
  await chmod(home(), 0o700).catch(() => undefined);
  const clients = new Set();
  let syncing = null;
  // syncGithub never throws; the catch only guards against a bug ending the agent's process.
  const sync = () =>
    (syncing ??= syncGithub()
      .catch((error) => log(`Tasks sync failed: ${error instanceof Error ? error.message : error}`))
      .finally(() => (syncing = null)));

  const server = createServer(async (request, response) => {
    if (!allowedHost(request.headers.host, config.port)) {
      response.writeHead(403).end("forbidden");
      return;
    }
    const path = new URL(request.url ?? "/", "http://localhost").pathname;
    try {
      if (request.method === "GET" && ASSETS[path]) {
        const [asset, type] = ASSETS[path];
        const body = await readFile(asset);
        response.writeHead(200, { "content-type": type, "cache-control": "no-store" });
        response.end(body);
      } else if (request.method === "GET" && path === "/api/state") {
        const [tasks, github, fresh] = await Promise.all([readBoard(), readGithub(), readConfig()]);
        // A broken day list shows as a problem; the board still shows.
        const todos = await readTodos().catch((error) => ({ error: error.message }));
        response.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
        response.end(
          JSON.stringify({
            board: tasks,
            todos: Array.isArray(todos) ? todos : [],
            todosError: Array.isArray(todos) ? null : todos.error,
            github,
            people: fresh.people,
            repoColors: fresh.repoColors,
            syncing: syncing !== null,
          }),
        );
      } else if (request.method === "POST" && (path === "/api/sync" || path === "/api/action")) {
        // Only the panel's own page or a local client: a custom header a cross-site form
        // cannot send, and the panel's own origin when a browser sends one.
        const origin = request.headers.origin;
        if (request.headers["x-tasks"] !== "1" || (origin !== undefined && !allowedOrigin(origin, config.port))) {
          response.writeHead(403).end("forbidden");
          return;
        }
        if (path === "/api/sync") {
          void sync();
          response.writeHead(202).end();
          return;
        }
        // The same actions the tool offers, e.g. ticking a todo from the page or the Claude pane.
        const input = JSON.parse(await readBody(request));
        if (!input || typeof input.action !== "string") throw new Error("an action is needed");
        const result = await changeBoard(input);
        response.writeHead(result.error ? 400 : 200, { "content-type": "application/json" });
        response.end(JSON.stringify(result));
      } else if (request.method === "GET" && path === "/api/events") {
        response.writeHead(200, {
          "content-type": "text/event-stream",
          "cache-control": "no-store",
          connection: "keep-alive",
        });
        response.write("retry: 2000\n\n");
        clients.add(response);
        request.on("close", () => clients.delete(response));
      } else {
        response.writeHead(404).end("not found");
      }
    } catch (error) {
      if (response.headersSent) response.destroy();
      else response.writeHead(500, { "content-type": "text/plain" }).end(error instanceof Error ? error.message : "error");
    }
  });

  const listening = await new Promise((resolve, reject) => {
    server.once("error", (error) => (error.code === "EADDRINUSE" ? resolve(false) : reject(error)));
    server.listen(config.port, "127.0.0.1", () => resolve(true));
  });
  if (!listening) return null;

  // Any change under ~/.tasks (an agent's board edit, a GitHub read) tells the pages to reload.
  let pending;
  let watcher;
  try {
    watcher = watch(home(), () => {
      clearTimeout(pending);
      pending = setTimeout(() => {
        for (const client of clients) client.write("data: change\n\n");
      }, 50);
    });
  } catch (error) {
    // e.g. Linux out of file watchers: free the port, so another session can serve the panel.
    server.close();
    throw error;
  }
  // A later watch error (the folder deleted) must not end the agent's process.
  watcher.on("error", (error) => {
    log(`Tasks panel stopped live updates: ${error.message}`);
    watcher.close();
  });
  const ping = setInterval(() => {
    for (const client of clients) client.write(": ping\n\n");
  }, 25_000);
  void sync();
  const every = setInterval(() => void sync(), Math.max(1, config.syncMinutes) * 60_000);
  server.on("close", () => {
    watcher.close();
    clearInterval(ping);
    clearInterval(every);
    clearTimeout(pending);
    for (const client of clients) client.end();
  });
  log(`Tasks panel: http://127.0.0.1:${config.port}`);
  return server;
}
