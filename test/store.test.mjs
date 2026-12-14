import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const root = await mkdtemp(join(tmpdir(), "tasks-store-"));
process.env.TASKS_HOME = join(root, "home");
const { changeBoard } = await import("../src/store.mjs");
const task = { id: "t", title: "T", group: "now" };

test("the folder is made private to the user", { skip: process.platform === "win32" }, async () => {
  await changeBoard({ action: "upsert", task });
  assert.equal((await stat(process.env.TASKS_HOME)).mode & 0o777, 0o700);
});

test("a lock left by a crashed process is taken over", async () => {
  const lock = join(process.env.TASKS_HOME, "board.lock");
  await mkdir(lock, { recursive: true });
  const old = new Date(Date.now() - 60_000);
  await utimes(lock, old, old);
  const result = await changeBoard({ action: "upsert", task: { ...task, id: "after-crash" } });
  assert.ok(result.board.some((t) => t.id === "after-crash"));
  await assert.rejects(stat(lock), { code: "ENOENT" });
});

test("a board of another shape is refused, not overwritten", async () => {
  const board = join(process.env.TASKS_HOME, "board.json");
  await writeFile(board, '[{"id":"kept"}]');
  await assert.rejects(changeBoard({ action: "upsert", task }), /no "tasks" list/);
  assert.equal(await readFile(board, "utf8"), '[{"id":"kept"}]');
});

test("a folder the user made by hand is made private too, and the board file with it", { skip: process.platform === "win32" }, async () => {
  const handMade = join(root, "hand-made");
  await mkdir(handMade, { mode: 0o755 });
  const before = process.env.TASKS_HOME;
  process.env.TASKS_HOME = handMade;
  try {
    await changeBoard({ action: "upsert", task });
    assert.equal((await stat(handMade)).mode & 0o777, 0o700);
    assert.equal((await stat(join(handMade, "board.json"))).mode & 0o777, 0o600);
  } finally {
    process.env.TASKS_HOME = before;
  }
});

test("the day list lives in todos.json, so writing the board leaves it alone", async () => {
  const home = join(root, "split");
  const before = process.env.TASKS_HOME;
  process.env.TASKS_HOME = home;
  try {
    await changeBoard({ action: "todo-add", text: "Call back" });
    // What an older tasks (0.1.0) does: write board.json as { tasks } alone.
    await writeFile(join(home, "board.json"), JSON.stringify({ tasks: [] }));
    await changeBoard({ action: "upsert", task });
    const { todos } = JSON.parse(await readFile(join(home, "todos.json"), "utf8"));
    assert.deepEqual(todos.map((t) => t.text), ["Call back"]);
    assert.equal(JSON.parse(await readFile(join(home, "board.json"), "utf8")).todos, undefined);
  } finally {
    process.env.TASKS_HOME = before;
  }
});

test("a broken todos.json stops only the day list; the board still changes", async () => {
  const home = join(root, "broken-todos");
  const before = process.env.TASKS_HOME;
  process.env.TASKS_HOME = home;
  try {
    await mkdir(home, { recursive: true });
    await writeFile(join(home, "todos.json"), "not json");
    const result = await changeBoard({ action: "upsert", task });
    assert.ok(result.board.some((t) => t.id === task.id));
    await assert.rejects(changeBoard({ action: "todo-add", text: "x" }), /todos\.json/);
  } finally {
    process.env.TASKS_HOME = before;
  }
});
