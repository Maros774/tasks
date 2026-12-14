// Files under ~/.tasks (or $TASKS_HOME): the board, the GitHub cache and the config.
import { constants, copyFileSync, linkSync, mkdirSync, rmSync, statSync } from "node:fs";
import { chmod, mkdir, readFile, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import { applyAction, applyTodoAction, rollTodos, today } from "./model.mjs";

export const home = () => process.env.TASKS_HOME ?? join(homedir(), ".tasks");
const file = (name) => join(home(), name);
/** The board and the GitHub cache (titles from private repositories) are the user's alone. */
export const PRIVATE_FOLDER = { recursive: true, mode: 0o700 };

/**
 * Before the rename the folder was ~/.tasky: carry its board and config over to ~/.tasks,
 * each file only while ~/.tasks lacks it (the GitHub cache is rebuilt on the next sync).
 * Copied, not moved, as an old Tasky process may still be using them. Decided per file,
 * not per folder, so a ~/.tasks that already exists for another reason still gets the board.
 */
const NO_HARD_LINKS = new Set(["EPERM", "ENOTSUP", "ENOSYS", "EXDEV"]);

/** Whether a file is there; unlike existsSync, an unreadable folder throws instead of saying no. */
function present(path) {
  try {
    statSync(path);
    return true;
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return false;
    throw error;
  }
}

export function adoptOldHome() {
  if (process.env.TASKS_HOME) return;
  const old = join(homedir(), ".tasky");
  for (const name of ["board.json", "config.json"]) {
    const from = join(old, name);
    const to = file(name);
    if (present(to) || !present(from)) continue;
    mkdirSync(home(), PRIVATE_FOLDER);
    const staging = `${to}.${process.pid}.migrating`;
    try {
      copyFileSync(from, staging);
      // A link appears whole and never replaces a file: a cut-short copy is never mistaken for
      // the board, and a session that copied (and maybe already changed) it first wins.
      try {
        linkSync(staging, to);
      } catch (error) {
        if (!NO_HARD_LINKS.has(error.code)) throw error;
        // shortcut: exFAT and some network folders have no hard links; this copy still never
        // overwrites, but a crash in the middle could leave half a board. Fine for a one-off move.
        copyFileSync(staging, to, constants.COPYFILE_EXCL);
      }
    } catch (error) {
      if (!present(to)) throw error;
    } finally {
      rmSync(staging, { force: true });
    }
  }
}

export const DEFAULT_CONFIG = {
  port: 4777,
  /** owner/name of the repositories whose PRs and issues the panel lists. */
  repos: [],
  /** Short repository labels, e.g. { "acme/platform-monorepo": "platform" }. */
  repoAliases: {},
  /** Names and initials for GitHub logins, e.g. { "octocat": { "name": "Mona", "initials": "MO" } }. */
  people: {},
  /** Colours of the repository chips by label, e.g. { "platform": "#2dd4bf" }. */
  repoColors: {},
  /** How often GitHub is read, in minutes. */
  syncMinutes: 3,
};

async function readJson(name, fallback) {
  try {
    return JSON.parse(await readFile(file(name), "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return fallback;
    throw new Error(`~/.tasks/${name} is not valid JSON: ${error.message}`);
  }
}

/** Best effort: a folder the user made by hand gets the same privacy as one made here. */
async function makeHome() {
  await mkdir(home(), PRIVATE_FOLDER);
  await chmod(home(), 0o700).catch(() => undefined);
}

/**
 * Written to a temporary file first and renamed, so a reader never sees half a file. The
 * temporary file sits in `folder` (the home folder unless given) and is private to the user.
 */
async function writeJson(name, value, folder = home()) {
  await makeHome();
  const temporary = join(folder, `${name}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`);
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  await rename(temporary, file(name));
}

const COLOR = /^#[0-9a-f]{6}$/iu;

export async function readConfig() {
  const config = { ...DEFAULT_CONFIG, ...(await readJson("config.json", {})) };
  if (!Number.isInteger(config.port) || config.port < 1 || config.port > 65535) {
    throw new Error("config.json: port must be an integer from 1 to 65535");
  }
  if (!Array.isArray(config.repos) || config.repos.some((r) => typeof r !== "string" || !/^[\w.-]+\/[\w.-]+$/u.test(r))) {
    throw new Error('config.json: repos must be a list like ["owner/name"]');
  }
  if (typeof config.syncMinutes !== "number" || !Number.isFinite(config.syncMinutes) || config.syncMinutes < 1 || config.syncMinutes > 1440) {
    throw new Error("config.json: syncMinutes must be a number from 1 to 1440");
  }
  for (const key of ["people", "repoAliases", "repoColors"]) {
    if (typeof config[key] !== "object" || config[key] === null || Array.isArray(config[key])) {
      throw new Error(`config.json: ${key} must be an object`);
    }
  }
  if (Object.values(config.repoColors).some((color) => typeof color !== "string" || !COLOR.test(color))) {
    throw new Error('config.json: repoColors must map labels to colours like "#2dd4bf"');
  }
  return config;
}

export const writeConfig = (config) => writeJson("config.json", config);
/**
 * The tasks (board.json) and the day's TODO list (todos.json, rolled to today). The day list
 * has its own file, so an older tasks (0.1.0), which writes board.json as { tasks } alone,
 * cannot wipe it. Refuses files of another shape, so the next change cannot overwrite them.
 */
export async function readBoard() {
  const board = await readJson("board.json", { tasks: [] });
  if (!Array.isArray(board?.tasks)) throw new Error('~/.tasks/board.json has no "tasks" list; fix or move it away');
  return board.tasks;
}
/**
 * The stored day list, finished items of earlier days included. Read on its own: a broken
 * todos.json stops only the day list, never the board.
 */
async function readStoredTodos() {
  const file = await readJson("todos.json", { todos: [] });
  if (!Array.isArray(file?.todos)) throw new Error('~/.tasks/todos.json has no "todos" list; fix or move it away');
  return { todos: file.todos, imported: Array.isArray(file.imported) ? file.imported : [] };
}
/** Today's list, as the panel shows it. */
export const readTodos = async () => rollTodos((await readStoredTodos()).todos, today());
export const readGithub = () => readJson("github.json", { prs: [], issues: [], me: null, syncedAt: 0, error: null });
export const writeGithub = (value) => writeJson("github.json", value);

/** A holder that crashed leaves its lock behind; a live one touches it every second. */
const STALE_LOCK_MS = 3_000;
const LOCK_HEARTBEAT_MS = 1_000;
/** What renaming onto a lock that is there says: POSIX, and Windows (EPERM). */
const LOCK_TAKEN = new Set(["ENOTEMPTY", "EEXIST", "EPERM", "EACCES"]);

/**
 * Runs `fn(write)` while holding ~/.tasks/board.lock, so two agents changing the board at
 * once cannot lose each other's change. A lock left by a crashed holder is taken over once it
 * has not been touched for STALE_LOCK_MS; a live holder touches it every second.
 *
 * The lock folder holds a folder named after the holder's token, and `write` stages the new
 * board inside it before renaming it into place. Taking a lock over moves the whole lock folder
 * away, so a holder that lost its lock (however that happened) cannot save: its staged file is
 * gone or its folder is missing, and its rename fails instead of overwriting a newer board.
 */
async function withBoardLock(fn) {
  await makeHome();
  const lock = file("board.lock");
  const token = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const mine = join(lock, token);
  // The lock appears in one rename, already holding our folder. Made in two steps (mkdir the
  // lock, then our folder), a takeover could slip an old lock back in between, and two
  // processes would each find their folder in it. A lock is never empty, so the rename
  // cannot replace one (renaming onto an empty folder would succeed).
  const fresh = file(`board.lock.new.${token}`);
  await mkdir(join(fresh, token), { recursive: true });
  for (let attempt = 0; ; attempt += 1) {
    // Fresh as of now, not as of when we started waiting: a lock that appears with an old
    // time would look crashed and be taken straight from us. Outside the try below, so a
    // failure here is reported as itself, not mistaken for a busy lock.
    const now = new Date();
    await utimes(fresh, now, now).catch(async (error) => {
      await rm(fresh, { recursive: true, force: true });
      throw error;
    });
    try {
      await rename(fresh, lock);
      break;
    } catch (error) {
      if (!LOCK_TAKEN.has(error.code)) {
        await rm(fresh, { recursive: true, force: true });
        throw error;
      }
      const seen = await stat(lock).catch(() => null);
      if (seen && Date.now() - seen.mtimeMs > STALE_LOCK_MS) {
        const stale = file(`board.lock.stale.${token}`);
        if (await rename(lock, stale).then(() => true, () => false)) {
          // Another process may have put a live lock there between the look and the rename
          // (same inode numbers can come back on ext4): only a still-untouched one is removed.
          const moved = await stat(stale).catch(() => null);
          if (moved && Date.now() - moved.mtimeMs > STALE_LOCK_MS) await rm(stale, { recursive: true, force: true });
          else await rename(stale, lock).catch(() => rm(stale, { recursive: true, force: true }));
        }
      } else if (attempt > 400) {
        await rm(fresh, { recursive: true, force: true });
        throw new Error("the board is locked by another process");
      } else {
        await delay(25);
      }
    }
  }
  const heartbeat = setInterval(() => {
    const now = new Date();
    utimes(lock, now, now).catch(() => undefined);
  }, LOCK_HEARTBEAT_MS);
  const write = (name, value) => writeJson(name, value, mine);
  try {
    return await fn(write);
  } finally {
    clearInterval(heartbeat);
    // Only our own lock: it still has our folder in it.
    // A failed clean-up must not turn a saved change into a reported failure.
    if (await stat(mine).then(() => true, () => false)) await rm(lock, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** Applies one tool action to the board on disk. */
export function changeBoard(input) {
  return withBoardLock(async (write) => {
    const isTodo = String(input.action).startsWith("todo-");
    // Each kind of change reads only its own file.
    const stored = isTodo ? await readStoredTodos() : null;
    const before = isTodo ? stored.todos : await readBoard();
    const result = isTodo ? applyTodoAction(before, input, today(), Date.now(), stored.imported) : applyAction(before, input);
    if (result.error) return result;
    const changed = isTodo ? result.todos !== before : result.board !== before;
    if (changed) {
      try {
        await (isTodo
          ? write("todos.json", { todos: result.todos, imported: result.imported ?? stored.imported })
          : write("board.json", { tasks: result.board }));
      } catch (error) {
        // Our lock was taken over: nothing was saved, so the change must not be reported as done.
        if (error.code === "ENOENT") return { error: "another session took the board over while saving; try again" };
        throw error;
      }
    }
    return result;
  });
}
