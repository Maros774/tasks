import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

test("the MCP process, panel and all, ends when the agent closes stdin", { timeout: 15_000 }, async () => {
  const home = await mkdtemp(join(tmpdir(), "tasks-life-"));
  await writeFile(join(home, "config.json"), JSON.stringify({ port: 40000 + Math.floor(Math.random() * 20000), repos: [] }));
  const child = spawn(process.execPath, [new URL("../bin/tasks.mjs", import.meta.url).pathname, "mcp"], {
    env: { ...process.env, TASKS_HOME: home },
    stdio: ["pipe", "ignore", "pipe"],
  });
  await new Promise((resolve) => child.stderr.once("data", resolve));
  const exited = new Promise((resolve) => child.once("exit", (code) => resolve(code)));
  child.stdin.end();
  const code = await Promise.race([exited, new Promise((resolve) => setTimeout(() => resolve("still running"), 5000))]);
  if (code === "still running") child.kill();
  assert.equal(code, 0);
});

test("a tool call sent just before stdin closes still lands and answers", { timeout: 15_000 }, async () => {
  const home = await mkdtemp(join(tmpdir(), "tasks-drain-"));
  await writeFile(join(home, "config.json"), JSON.stringify({ port: 40000 + Math.floor(Math.random() * 20000), repos: [] }));
  const child = spawn(process.execPath, [new URL("../bin/tasks.mjs", import.meta.url).pathname, "mcp"], {
    env: { ...process.env, TASKS_HOME: home },
    stdio: ["pipe", "pipe", "ignore"],
  });
  let out = "";
  child.stdout.on("data", (chunk) => (out += chunk));
  const send = (message) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  send({ id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } });
  send({ method: "notifications/initialized" });
  send({ id: 2, method: "tools/call", params: { name: "tasks", arguments: { action: "upsert", task: { id: "late", title: "Late", group: "now" } } } });
  child.stdin.end();
  const code = await new Promise((resolve) => child.once("exit", resolve));
  assert.equal(code, 0);
  assert.match(out, /"id":2/);
  assert.match(await readFile(join(home, "board.json"), "utf8"), /"late"/);
});

test("a call waiting on a live lock is neither cut off by stdin closing nor steals the lock", { timeout: 15_000 }, async () => {
  const home = await mkdtemp(join(tmpdir(), "tasks-wait-"));
  await writeFile(join(home, "config.json"), JSON.stringify({ port: 40000 + Math.floor(Math.random() * 20000), repos: [] }));
  // Another session holds the lock for 4 s, longer than a lock takes to count as crashed,
  // touching it the way a live holder does.
  const lock = join(home, "board.lock");
  await mkdir(lock);
  await writeFile(join(lock, "owner"), "someone-else");
  const touch = setInterval(() => utimes(lock, new Date(), new Date()).catch(() => {}), 500);
  const release = setTimeout(() => { clearInterval(touch); rm(lock, { recursive: true, force: true }); }, 4_000);

  const started = Date.now();
  const child = spawn(process.execPath, [new URL("../bin/tasks.mjs", import.meta.url).pathname, "mcp"], {
    env: { ...process.env, TASKS_HOME: home },
    stdio: ["pipe", "pipe", "ignore"],
  });
  let out = "";
  child.stdout.on("data", (chunk) => (out += chunk));
  const send = (message) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  send({ id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } });
  send({ method: "notifications/initialized" });
  send({ id: 2, method: "tools/call", params: { name: "tasks", arguments: { action: "upsert", task: { id: "waited", title: "W", group: "now" } } } });
  child.stdin.end();
  const code = await new Promise((resolve) => child.once("exit", resolve));
  clearTimeout(release);
  clearInterval(touch);

  assert.equal(code, 0);
  assert.ok(Date.now() - started >= 3_900, "the call waited for the lock instead of taking it over");
  const answer = out.split("\n").filter(Boolean).map(JSON.parse).find((m) => m.id === 2);
  assert.ok(answer && !answer.result.isError, out);
  assert.match(await readFile(join(home, "board.json"), "utf8"), /"waited"/);
});
