import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const BIN = new URL("../bin/tasks.mjs", import.meta.url).pathname;
const BOARD = '{"tasks":[{"id":"a"}]}';

/** A home folder with a board under the old ~/.tasky, and how to start `tasks` in it. */
async function oldUser(prefix) {
  const user = await mkdtemp(join(tmpdir(), prefix));
  await mkdir(join(user, ".tasky", "board.lock"), { recursive: true });
  await writeFile(join(user, ".tasky", "board.json"), BOARD);
  await writeFile(join(user, ".tasky", "github.json"), "{}");
  const env = { ...process.env, HOME: user, USERPROFILE: user };
  delete env.TASKS_HOME;
  return { user, env, run: () => spawnSync(process.execPath, [BIN, "help"], { env, encoding: "utf8" }) };
}

test("the old board is copied to ~/.tasks, the old one kept, lock and cache left behind", async () => {
  const { user, run } = await oldUser("tasks-migrate-");
  assert.equal(run().status, 0);
  assert.equal(await readFile(join(user, ".tasks", "board.json"), "utf8"), BOARD);
  assert.equal(await readFile(join(user, ".tasky", "board.json"), "utf8"), BOARD);
  assert.deepEqual(await readdir(join(user, ".tasks")), ["board.json"]);
});

test("a ~/.tasks that already exists without a board still gets the old one", async () => {
  const { user, run } = await oldUser("tasks-migrate-existing-");
  await mkdir(join(user, ".tasks"));
  await writeFile(join(user, ".tasks", "config.json"), '{"repos":[]}');
  run();
  assert.equal(await readFile(join(user, ".tasks", "board.json"), "utf8"), BOARD);
  assert.equal(await readFile(join(user, ".tasks", "config.json"), "utf8"), '{"repos":[]}');
});

test("a board already in ~/.tasks is never replaced by the old one", async () => {
  const { user, run } = await oldUser("tasks-migrate-newer-");
  await mkdir(join(user, ".tasks"));
  await writeFile(join(user, ".tasks", "board.json"), "[]");
  run();
  assert.equal(await readFile(join(user, ".tasks", "board.json"), "utf8"), "[]");
});

test("a copy that fails stops tasks and leaves no board, so the next start tries again", { skip: process.getuid?.() === 0 }, async () => {
  const { user, run } = await oldUser("tasks-migrate-fail-");
  await chmod(join(user, ".tasky", "board.json"), 0o000);
  const failed = run();
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /Could not copy ~\/\.tasky to ~\/\.tasks/);
  assert.deepEqual(await readdir(join(user, ".tasks")), []);

  await chmod(join(user, ".tasky", "board.json"), 0o644);
  assert.equal(run().status, 0);
  assert.equal(await readFile(join(user, ".tasks", "board.json"), "utf8"), BOARD);
});

test("sessions starting at the same time all start, and the board is copied whole", async () => {
  const { user, env } = await oldUser("tasks-migrate-race-");
  const codes = await Promise.all(Array.from({ length: 6 }, () => new Promise((resolve) =>
    spawn(process.execPath, [BIN, "help"], { env, stdio: "ignore" }).once("exit", resolve))));
  assert.deepEqual(codes, [0, 0, 0, 0, 0, 0]);
  assert.equal(await readFile(join(user, ".tasks", "board.json"), "utf8"), BOARD);
  assert.deepEqual(await readdir(join(user, ".tasks")), ["board.json"]);
});

test("an old folder that cannot be read stops tasks instead of opening an empty board", { skip: process.getuid?.() === 0 }, async () => {
  const { user, run } = await oldUser("tasks-migrate-locked-");
  await chmod(join(user, ".tasky"), 0o000);
  try {
    const failed = run();
    assert.equal(failed.status, 1);
    assert.match(failed.stderr, /EACCES/);
  } finally {
    await chmod(join(user, ".tasky"), 0o755);
  }
  assert.equal(run().status, 0);
  assert.equal(await readFile(join(user, ".tasks", "board.json"), "utf8"), BOARD);
});
