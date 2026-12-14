// The MCP server an agent (Codex, Claude Code, any MCP client) starts over stdio.
// stdout carries the protocol: everything else goes to stderr.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

import { changeBoard, readBoard } from "./store.mjs";

const DESCRIPTION = [
  "Keeps the user's task board (the Tasks panel; `tasks open` shows it) up to date.",
  "Use it whenever work starts, a step is done, something waits on someone, or a task finishes.",
  'Actions: "list" (current tasks), "upsert" (task: add or replace by id), "add" (task: add unless its id is there),',
  '"step" (id, step index, done),',
  '"remove" (id), "replace" (tasks: the whole board).',
  "Task: { id, title, group: now|next|waiting|backlog|chores, repo?, steps?: [{ text, done }], next?, mine?, url? }.",
  'Set mine: true when the next move is the user\'s, with next saying what it is (e.g. "áno na commit").',
  'While you work on a task yourself, start next with "agent:" (e.g. "agent: tests").',
  "Pull requests and issues are read from GitHub by the panel itself; do not add them as tasks.",
  'The day\'s TODO list ("Dnes" in the panel): "todo-list", "todo-add" (text, repo?), "todo-done" (id, done),',
  '"todo-remove" (id), "todo-replace" (todos: [{ text, repo?, done? }], today\'s whole list).',
  "Undone items carry over to the next day by themselves; the user can also tick them in the panel.",
  "Write titles, steps and todos in the user's language, short.",
].join(" ");

const step = z.object({ text: z.string(), done: z.boolean() });
const task = z.object({
  id: z.string(),
  title: z.string(),
  group: z.enum(["now", "next", "waiting", "backlog", "chores"]),
  repo: z.string().optional(),
  steps: z.array(step).optional(),
  next: z.string().optional(),
  mine: z.boolean().optional(),
  url: z.string().optional(),
});

export function createTasksMcpServer() {
  const server = new McpServer({ name: "tasks", version: "0.2.0" });
  server.registerTool(
    "tasks",
    {
      title: "Tasks board",
      description: DESCRIPTION,
      inputSchema: {
        action: z.enum(["list", "upsert", "add", "step", "remove", "replace", "todo-list", "todo-add", "todo-done", "todo-remove", "todo-replace"]),
        text: z.string().optional(),
        repo: z.string().optional(),
        todos: z.array(z.object({ text: z.string(), repo: z.string().optional(), done: z.boolean().optional() })).optional(),
        task: task.optional(),
        tasks: z.array(task).optional(),
        id: z.string().optional(),
        step: z.number().int().min(0).optional(),
        done: z.boolean().optional(),
      },
    },
    async (input) => {
      running += 1;
      try {
        return await answer(input);
      } finally {
        running -= 1;
      }
    },
  );
  return server;
}

let running = 0;
/** Whether no tool call is in progress, so the process can end without cutting one off. */
export const idle = () => running === 0;

async function answer(input) {
  const result = input.action === "list" ? { text: "", board: await readBoard() } : await changeBoard(input);
  if (result.error) {
    return { isError: true, content: [{ type: "text", text: result.error }] };
  }
  const shown = result.shown ?? result.todos ?? result.board;
  return { content: [{ type: "text", text: `${result.text}\n${JSON.stringify(shown)}`.trim() }] };
}

export async function runMcp() {
  await createTasksMcpServer().connect(new StdioServerTransport());
}
