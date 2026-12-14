#!/usr/bin/env node
import { spawn } from "node:child_process";

import { idle, runMcp } from "../src/mcp.mjs";
import { adoptOldHome, readConfig } from "../src/store.mjs";
import { startWeb } from "../src/web.mjs";

const HELP = `tasks — a task board and GitHub status panel an agent keeps up to date

  tasks mcp     MCP server over stdio (what Codex or Claude Code starts); also serves the panel
  tasks serve   only the panel, http://127.0.0.1:4777
  tasks open    open the panel in the browser

Settings: ~/.tasks/config.json (repos, repoAliases, repoColors, people, port, syncMinutes)`;

const command = process.argv[2] ?? "mcp";

try {
  adoptOldHome();
} catch (error) {
  // Stop rather than start on an empty ~/.tasks (which would hide the old board) or keep
  // writing to ~/.tasky while another session moves it; the next start tries again.
  process.stderr.write(`Could not copy ~/.tasky to ~/.tasks: ${error.message}\n`);
  process.exit(1);
}

if (command === "mcp") {
  // The panel is a bonus here: if it cannot start, the agent still gets its tool. When
  // another session serves it, this one takes over once that session ends.
  let panel = null;
  // A busy port means another session serves the panel: retry, to take over when it ends.
  // Any other failure (bad config, no file watchers left) would only repeat, so stop trying.
  let broken = false;
  const claimPanel = () =>
    startWeb()
      .then((server) => (panel = server))
      .catch((error) => {
        broken = true;
        process.stderr.write(`Tasks panel not started: ${error.message}\n`);
      });
  await claimPanel();
  const retry = setInterval(() => {
    if (!panel && !broken) void claimPanel();
  }, 20_000);
  // The session ends when the agent closes stdin: the panel must not outlive it.
  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    clearInterval(retry);
    panel?.close();
    // The process ends by itself once the last tool call has answered. This only ends one
    // that something else keeps alive (a hung gh, an open page), and never mid-call.
    setInterval(() => {
      if (idle()) process.stdout.write("", () => process.exit(0));
    }, 2_000).unref();
  };
  process.stdin.on("end", stop);
  process.stdin.on("close", stop);
  await runMcp();
} else if (command === "serve") {
  const server = await startWeb({ log: (line) => console.log(line) });
  if (!server) {
    const { port } = await readConfig();
    console.log(`Port ${port} is in use: a Tasks panel already runs at http://127.0.0.1:${port}, or another program (an old Tasky?) holds it.`);
  }
} else if (command === "open") {
  const { port } = await readConfig();
  const url = `http://127.0.0.1:${port}`;
  const opener = process.platform === "darwin" ? "open" : process.platform === "win32" ? "explorer" : "xdg-open";
  spawn(opener, [url], { stdio: "ignore", detached: true })
    .on("error", () => console.error("Could not open a browser; open the address above yourself."))
    .unref();
  console.log(url);
} else {
  console.log(HELP);
  process.exitCode = command === "help" || command === "--help" ? 0 : 1;
}
