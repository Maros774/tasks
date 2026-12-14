import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

let home;
let port;
let client;

before(async () => {
  home = await mkdtemp(join(tmpdir(), "tasks-test-"));
  port = 20000 + Math.floor(Math.random() * 20000);
  await writeFile(join(home, "config.json"), JSON.stringify({ port, repos: [] }));
  client = new Client({ name: "test", version: "0" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [new URL("../bin/tasks.mjs", import.meta.url).pathname, "mcp"],
      env: { ...process.env, TASKS_HOME: home },
      stderr: "ignore",
    }),
  );
});

after(async () => {
  await client?.close();
});

const get = (path, host = `127.0.0.1:${port}`, method = "GET", headers = {}) =>
  new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path, method, headers: { host, ...headers } }, (res) => {
      let body = "";
      res.on("data", (chunk) => (body += chunk));
      res.on("end", () => resolve({ status: res.statusCode, body }));
    });
    req.on("error", reject);
    req.end();
  });

test("the agent gets one tasks tool", async () => {
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((t) => t.name), ["tasks"]);
});

test("a task the agent saves lands on disk and in the panel", async () => {
  const saved = await client.callTool({
    name: "tasks",
    arguments: { action: "upsert", task: { id: "t1", title: "Review the PR", group: "now", mine: true, next: "áno na commit" } },
  });
  assert.equal(saved.isError, undefined);
  const board = JSON.parse(await readFile(join(home, "board.json"), "utf8"));
  assert.equal(board.tasks[0].title, "Review the PR");
  const state = JSON.parse((await get("/api/state")).body);
  assert.equal(state.board[0].id, "t1");
});

test("an invalid task is refused as a tool error", async () => {
  const refused = await client.callTool({ name: "tasks", arguments: { action: "step", id: "nope", step: 0 } });
  assert.equal(refused.isError, true);
});

test("the panel serves its page and shared model, and only on loopback names", async () => {
  assert.equal((await get("/")).status, 200);
  assert.match((await get("/model.mjs")).body, /applyAction/);
  assert.equal((await get("/", "evil.example")).status, 403);
});

test("only the panel's own page may start a GitHub read", async () => {
  assert.equal((await get("/api/sync", undefined, "POST")).status, 403);
  assert.equal((await get("/api/sync", undefined, "POST", { "x-tasks": "1", origin: "https://evil.example" })).status, 403);
  assert.equal((await get("/api/sync", undefined, "POST", { "x-tasks": "1", origin: `http://127.0.0.1:${port}` })).status, 202);
});

test("a broken GitHub cache neither stops the panel nor the agent's tool", async () => {
  await writeFile(join(home, "github.json"), "{bad");
  assert.equal((await get("/api/sync", undefined, "POST", { "x-tasks": "1" })).status, 202);
  await new Promise((resolve) => setTimeout(resolve, 300));
  const listed = await client.callTool({ name: "tasks", arguments: { action: "list" } });
  assert.equal(listed.isError, undefined);
  const github = JSON.parse(await readFile(join(home, "github.json"), "utf8"));
  assert.deepEqual(github.prs, []);
});

test("the page ticks a todo through the action endpoint; foreign origins cannot", async () => {
  const added = await client.callTool({ name: "tasks", arguments: { action: "todo-add", text: "Call back" } });
  const id = JSON.parse(added.content[0].text.split("\n")[1])[0].id;
  const body = JSON.stringify({ action: "todo-done", id, done: true });
  const evil = await fetch(`http://127.0.0.1:${port}/api/action`, { method: "POST", headers: { "x-tasks": "1", origin: "https://evil.example" }, body });
  assert.equal(evil.status, 403);
  const plain = await fetch(`http://127.0.0.1:${port}/api/action`, { method: "POST", body });
  assert.equal(plain.status, 403);
  const ok = await fetch(`http://127.0.0.1:${port}/api/action`, { method: "POST", headers: { "x-tasks": "1" }, body });
  assert.equal(ok.status, 200);
  const state = await (await fetch(`http://127.0.0.1:${port}/api/state`)).json();
  assert.deepEqual(state.todos.map((t) => [t.text, t.done]), [["Call back", true]]);
});
