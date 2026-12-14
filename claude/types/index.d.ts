/** Where a task sits on the board. */
export type Group = 'now' | 'next' | 'waiting' | 'backlog' | 'chores'

/** One step of a task, ticked as it is done. */
export type Step = { text: string; done: boolean }

/** A task an agent keeps on the board. */
export type Task = {
  id: string
  title: string
  group: Group
  /** Short repository label, e.g. "shop". */
  repo?: string
  steps?: Step[]
  /** Who moves it next, e.g. "áno na commit" (when mine) or a colleague's name. */
  next?: string
  /** The next move is the owner's: shown under "Na mne" with the accent edge. */
  mine?: boolean
  /** A link to the PR or issue. */
  url?: string
}

/** One item of the day's TODO list. */
export type Todo = {
  id: string
  text: string
  done: boolean
  /** The day it was put on the list, YYYY-MM-DD in this machine's zone. */
  day: string
  /** Short repository label, e.g. "shop". */
  repo?: string
  /** The day it was ticked: an item carried over and ticked today stays until the day ends. */
  doneOn?: string
}

/** CI of a pull request's head. */
export type Ci = 'ok' | 'run' | 'fail' | 'none'

/** A reviewer's latest word on a pull request. */
export type Verdict = 'approved' | 'changes' | 'requested' | 'commented'

/** One open pull request, read from GitHub. */
export type PrRow = {
  repo: string
  number: number
  title: string
  url: string
  author: string
  isDraft: boolean
  ci: Ci
  reviewers: { login: string; verdict: Verdict }[]
  /** Who moves it next, in words. */
  next: string
  /** The next move is the owner's. */
  mine: boolean
  /** The owner wrote it or reviews it: shown under "Na mne". */
  involved: boolean
}

/** One open issue, read from GitHub. */
export type IssueRow = {
  repo: string
  number: number
  title: string
  url: string
  /** Milliseconds since the epoch. */
  updatedAt: number
  labels: string[]
  assignees: string[]
  milestone: string | null
  /** Assigned to the owner: shown under "Na mne". */
  mine: boolean
}

/** ~/.tasks/board.json: the board and the day's list. */
export type BoardFile = { tasks: Task[]; todos: Todo[] }

/** ~/.tasks/github.json: the last read of GitHub, written by the tasks server. */
export type Github = {
  prs: PrRow[]
  issues: IssueRow[]
  /** The login gh is signed in as. */
  me: string | null
  syncedAt: number
  error: string | null
}

/** What the pane takes from ~/.tasks/config.json, and where that folder is. */
export type PaneSettings = {
  home: string
  port: number
  repos: string[]
  repoAliases: Record<string, string>
  repoColors: Record<string, string>
  people: Record<string, { name: string; initials: string }>
  /** Workspaces, relative to the home folder, whose Codex plugin jobs the pane shows. */
  codexWorkspaces: { repo: string; dir: string }[]
  /** What is wrong with the files, in words. */
  problem: string | null
  /** When the owner last pressed sync. */
  syncAskedAt: number
}

/** What the pane shows: "me" keeps what involves the owner; open lists unfolded sections. */
export type View = { filter: 'me' | 'all'; open: string[] }

/** What Claude's helpers do now: subagents, running workflows and their latest agent. */
export type Agents = {
  subagents: { id: string; title: string; type: string; doing: string; startedAt: number }[]
  workflows: { id: string; name: string; title: string }[]
  runs: Record<string, { agents: number; latest: string; at: number }>
  /** Shell commands running in the background (a smoke, a build). */
  shells?: { id: string; title: string }[]
  /** Jobs an external agent (Codex, through the codex plugin) runs for one of the repositories. */
  external: {
    id: string
    agent: string
    repo: string
    title: string
    status: string
    phase: string
    elapsed: string
    doing: string
  }[]
}

declare module 'claude-code' {
  interface PluginState {
    tasks: {
      board: Shaped<BoardFile>
      github: Shaped<Github>
      settings: Shaped<PaneSettings>
      view: Shaped<View>
      agents: Shaped<Agents>
    }
  }
}
