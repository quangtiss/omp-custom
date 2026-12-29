// Keep the omp-web Plan card moving while a turn runs.
//
// Engine todoPhases only change when the model calls the `todo` tool. Models
// often mark several tasks at once with an array or JSON-string `task`, append
// a new phase, or resume a session with an old unfinished plan. Tracking only
// the input arguments got those calls wrong, so this extension reads the todo
// tool result (the engine's full plan listing with `Overall: X/Y done`) as the
// source of truth, with the input parser kept as a fallback.
//
// It also nudges a session that runs many tools without ever creating a plan:
// prompt rules alone did not make every model call `todo init`.
// No model call, no blocking, no extra session rows (display: false).
//
// Kept plain JS-compatible TypeScript so tests/todo-progress.test.mjs can load
// the exact source under plain Node without a TypeScript dependency.
import { readFile } from "node:fs/promises";

const REMIND_AFTER = 3;
const NO_PLAN_AFTER = 6;
const MAX_NEXT_TASK = 140;

function norm(value) {
  return String(value ?? "").trim().toLowerCase().replace(/\s+/g, " ");
}

function taskStrings(value) {
  if (Array.isArray(value)) return value.flatMap(taskStrings);
  if (typeof value === "string") {
    const s = value.trim();
    if (!s) return [];
    if (s.startsWith("[") && s.endsWith("]")) {
      try {
        const arr = JSON.parse(s);
        if (Array.isArray(arr)) return arr.flatMap(taskStrings);
      } catch {}
    }
    return [s];
  }
  if (value && typeof value === "object" && "content" in value) return taskStrings(value.content);
  return [];
}

function itemsOf(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const phase of list) {
    if (typeof phase === "string") {
      out.push({ content: phase });
      continue;
    }
    if (!phase || typeof phase !== "object") continue;
    const bucket = Array.isArray(phase.items) ? phase.items : (Array.isArray(phase.tasks) ? phase.tasks : null);
    if (!bucket) continue;
    for (const item of bucket) {
      if (typeof item === "string") {
        out.push({ content: item });
        continue;
      }
      if (!item || typeof item !== "object") continue;
      out.push({ content: item.content, status: item.status });
    }
  }
  return out;
}

function itemsFromAppend(input) {
  const out = [];
  if (Array.isArray(input.items)) out.push(...itemsOf([{ items: input.items }]));
  if (Array.isArray(input.tasks)) out.push(...itemsOf([{ items: input.tasks }]));
  if (Array.isArray(input.list)) out.push(...itemsOf(input.list));
  return out;
}

function partText(part) {
  if (typeof part === "string") return part;
  if (!part || typeof part !== "object") return "";
  return typeof part.text === "string" ? part.text : "";
}

function resultText(result) {
  if (typeof result === "string") return result;
  if (!result || typeof result !== "object") return "";
  if (Array.isArray(result)) return result.map(partText).join("\n");
  if (Array.isArray(result.content)) return result.content.map(partText).join("\n");
  if (typeof result.text === "string") return result.text;
  if (typeof result.output === "string") return result.output;
  if (typeof result.result === "string") return result.result;
  if (result.result) return resultText(result.result);
  return "";
}

function parseOverall(text) {
  const m = /Overall:\s*(\d+)\s*\/\s*(\d+)\s+done,\s*(\d+)\s+open/i.exec(text || "");
  if (!m) return null;
  return { done: Number(m[1]), total: Number(m[2]), open: Number(m[3]) };
}

function phaseItems(text) {
  const out = [];
  for (const raw of String(text || "").split("\n")) {
    const m = /^\s{2,}-\s+\[([ xX])\]\s+(.+?)\s*$/.exec(raw);
    if (!m) continue;
    const content = m[2].replace(/\s*\(in progress\)\s*$/i, "").trim();
    if (content) out.push({ content, done: m[1].trim().toLowerCase() === "x" });
  }
  return out;
}

function nextOpenTask(text) {
  const lines = String(text || "").split("\n");
  for (const raw of lines) {
    const m = /^\s{2,}-\s+\[([ xX])\]\s+(.+?)\s*$/.exec(raw);
    if (!m || m[1].trim().toLowerCase() === "x") continue;
    const content = m[2].replace(/\s*\(in progress\)\s*$/i, "").trim();
    if (content) return content;
  }
  for (const raw of lines) {
    const m = /^\s*-\s+(.+?)\s+\[(pending|in_progress|abandoned)\]\s+\([^)]*\)\s*$/.exec(raw);
    if (m) return m[1].trim();
  }
  return "";
}

function shortTask(text) {
  const s = String(text || "").trim();
  return s.length > MAX_NEXT_TASK ? `${s.slice(0, MAX_NEXT_TASK - 3)}...` : s;
}

export default function todoProgress(pi) {
  let tasks = [];
  let completed = new Set();
  let authoritative = null;
  let turnHadPlan = false;
  let stale = 0;
  let steering = false;
  let endNudged = false;
  let sessionInitTried = false;

  function planActive() {
    if (authoritative) return authoritative.total > 0 && authoritative.open > 0;
    return tasks.length > 0 && completed.size < tasks.length;
  }

  function leftCount() {
    if (authoritative) return `${authoritative.done}/${authoritative.total}`;
    return `${completed.size}/${tasks.length}`;
  }

  function nextOpen() {
    if (authoritative && authoritative.next) return authoritative.next;
    for (let i = 0; i < tasks.length; i += 1) {
      if (!completed.has(i)) return tasks[i];
    }
    return "";
  }

  function reset() {
    tasks = [];
    completed = new Set();
    authoritative = null;
    turnHadPlan = false;
    stale = 0;
    steering = false;
    endNudged = false;
    sessionInitTried = false;
  }

  function applyInput(input) {
    const op = String(input.op || "");
    if (op === "init") {
      const items = itemsOf(input.list);
      tasks = items.map((item) => String(item.content ?? "").trim());
      completed = new Set(
        items
          .map((item, index) => (String(item.status || "").toLowerCase() === "completed" ? index : -1))
          .filter((index) => index >= 0),
      );
      authoritative = null;
      endNudged = false;
      if (tasks.length) turnHadPlan = true;
    } else if (op === "append") {
      const items = itemsFromAppend(input);
      if (items.length) {
        const base = tasks.length;
        for (const [index, item] of items.entries()) {
          tasks.push(String(item.content ?? "").trim());
          if (String(item.status || "").toLowerCase() === "completed") completed.add(base + index);
        }
        authoritative = null;
        turnHadPlan = true;
      }
    } else if (op === "done") {
      for (const raw of taskStrings(input.task ?? input.tasks)) {
        const needle = norm(raw);
        if (!needle) continue;
        let index = tasks.map(norm).indexOf(needle);
        if (index < 0) {
          index = tasks.findIndex((task) => {
            const value = norm(task);
            return value && (value.includes(needle) || needle.includes(value));
          });
        }
        if (index >= 0) completed.add(index);
      }
      authoritative = null;
    } else if (op === "rm") {
      const remove = new Set();
      for (const raw of taskStrings(input.task ?? input.tasks)) {
        const needle = norm(raw);
        if (!needle) continue;
        for (let i = 0; i < tasks.length; i += 1) {
          const task = norm(tasks[i]);
          if (!task) continue;
          if (task === needle || task.includes(needle) || needle.includes(task)) remove.add(i);
        }
      }
      if (remove.size) {
        const nextTasks = [];
        const oldToNew = new Map();
        let at = 0;
        for (let i = 0; i < tasks.length; i += 1) {
          if (remove.has(i)) continue;
          oldToNew.set(i, at);
          at += 1;
          nextTasks.push(tasks[i]);
        }
        completed = new Set([...completed].filter((i) => oldToNew.has(i)).map((i) => oldToNew.get(i)));
        tasks = nextTasks;
        authoritative = null;
      }
    } else if (op === "drop") {
      tasks = [];
      completed = new Set();
      authoritative = null;
      turnHadPlan = true;
    }
  }

  function applyResult(text) {
    const parsed = parseOverall(text);
    if (!parsed) return false;
    const items = phaseItems(text);
    if (items.length) {
      tasks = items.map((item) => String(item.content ?? "").trim());
      completed = new Set(items.map((item, index) => (item.done ? index : -1)).filter((index) => index >= 0));
    }
    authoritative = { ...parsed, next: nextOpenTask(text) };
    if (parsed.total > 0) turnHadPlan = true;
    if (parsed.open === 0 || parsed.total === 0) endNudged = false;
    return true;
  }

  async function loadSessionPlan(ctx) {
    if (sessionInitTried) return;
    sessionInitTried = true;
    let file = "";
    try {
      file = ctx?.sessionManager?.getSessionFile?.() || "";
      if (!file) return;
      const raw = await readFile(file, "utf8");
      const lines = raw.split("\n");
      for (let i = lines.length - 1; i >= 0; i -= 1) {
        const line = lines[i];
        if (!line || (!line.includes('"toolName":"todo"') && !line.includes('"toolName": "todo"'))) continue;
        let row;
        try { row = JSON.parse(line); } catch { continue; }
        const message = row?.message || row;
        if (!message || message.role !== "toolResult" || message.toolName !== "todo") continue;
        if (applyResult(resultText(message.content))) return;
      }
    } catch {}
  }

  pi.on("session_start", async (_event, ctx) => {
    reset();
    await loadSessionPlan(ctx);
  });
  pi.on("session_switch", async (_event, ctx) => {
    reset();
    await loadSessionPlan(ctx);
  });
  pi.on("agent_start", async (_event, ctx) => {
    await loadSessionPlan(ctx);
    turnHadPlan = false;
    stale = 0;
  });

  pi.on("tool_call", (raw) => {
    if (!raw || typeof raw !== "object") return;
    const toolName = "toolName" in raw ? String(raw.toolName || "") : "";
    if (toolName !== "todo") {
      // `ask` waits on the user; it is not work progress to nudge about.
      if (toolName !== "ask") stale += 1;
      return;
    }
    stale = 0;
    const input = "input" in raw && raw.input && typeof raw.input === "object" ? raw.input : {};
    applyInput(input);
  });

  // A run can end with the plan still open: the model wrote the final answer but
  // skipped the last todo updates (or a reminder fell between tool calls). Give it
  // one steered correction per plan so the Plan card matches what was actually done.
  pi.on("agent_end", async (event) => {
    if (endNudged || steering || stale <= 0 || !planActive()) return;
    const messages = Array.isArray(event?.messages) ? event.messages : [];
    const last = [...messages].reverse().find((m) => m && m.role === "assistant");
    if (!last || last.stopReason !== "stop") return;
    endNudged = true;
    const calls = stale;
    stale = 0;
    const next = nextOpen();
    const nextLine = next ? ` Next open task: "${shortTask(next)}".` : "";
    const text =
      `[omp-web plan] You are ending the turn but the plan is still at ${leftCount()} tasks done.${nextLine} ` +
      `Before the final answer, call the todo tool: mark every finished task with \`todo done\`, start the next one with \`todo start\`, ` +
      `or call \`todo drop\` if the plan is abandoned, so the omp-web Plan card matches what was actually done.`;
    let sent = false;
    try {
      await pi.sendMessage(
        {
          customType: "todo-progress-reminder",
          display: false,
          content: [{ type: "text", text }],
        },
        { deliverAs: "steer", triggerTurn: true },
      );
      sent = true;
    } catch {}
    if (!sent) {
      endNudged = false;
      stale = calls;
    }
  });

  pi.on("tool_execution_end", async (raw) => {
    if (!raw || typeof raw !== "object") return;
    const toolName = "toolName" in raw ? String(raw.toolName || "") : "";
    if (toolName === "todo") {
      stale = 0;
      applyResult(resultText(raw.result));
      return;
    }
    if (toolName === "ask" || steering) return;
    const calls = stale;
    let text = "";
    if (!planActive()) {
      // A plan finished or was dropped in this turn: do not nag until the next
      // user turn. If this turn never had one, nudge a multi-step run to init.
      if (turnHadPlan) return;
      if (calls < NO_PLAN_AFTER) return;
      text =
        `[omp-web plan] You have run ${calls} tool calls without a todo plan. ` +
        `If this work has 3+ steps, call \`todo init\` now with the remaining steps, ` +
        `then mark each step with \`todo start\` / \`todo done\` so the Plan card in omp-web follows progress. ` +
        `If it is a small task, continue.`;
    } else {
      if (calls < REMIND_AFTER) return;
      const next = nextOpen();
      const nextLine = next ? ` Next open task: "${shortTask(next)}".` : "";
      text =
        `[omp-web plan] You have run ${REMIND_AFTER} tool calls since the last todo update, and the plan is still at ${leftCount()} tasks done.${nextLine} ` +
        `Call the todo tool now: \`todo done <finished task>\`, then \`todo start <next task>\` (match the task text in the plan), ` +
        `so the Plan card in omp-web moves to the current step. Then continue the work.`;
    }
    steering = true;
    let sent = false;
    try {
      await pi.sendMessage(
        {
          customType: "todo-progress-reminder",
          display: false,
          content: [{ type: "text", text }],
        },
        { deliverAs: "steer", triggerTurn: false },
      );
      sent = true;
    } catch {}
    steering = false;
    stale = sent ? 0 : calls;
  });
}
