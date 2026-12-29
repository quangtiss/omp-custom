// Regression tests for extensions/todo-progress.ts, loaded as plain Node JS.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const source = fs.readFileSync(path.join(root, "extensions/todo-progress.ts"), "utf8");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "todo-progress-"));
const modulePath = path.join(tmp, "todo-progress.mjs");
fs.writeFileSync(modulePath, source);
const { default: todoProgress } = await import(pathToFileURL(modulePath).href);
fs.rmSync(tmp, { recursive: true, force: true });

function harness(options = {}) {
  const handlers = new Map();
  const messages = [];
  const pi = {
    on(name, handler) {
      if (!handlers.has(name)) handlers.set(name, []);
      handlers.get(name).push(handler);
    },
    async sendMessage(message, sendOptions) {
      if (options.failSend) throw new Error("send failed");
      messages.push({ message, options: sendOptions });
    },
  };
  todoProgress(pi);
  return {
    messages,
    async emit(name, event, ctx = {}) {
      for (const handler of handlers.get(name) || []) await handler(event, ctx);
    },
  };
}

function exactOutput(tasks, done, options = {}) {
  const phase = options.phase || "Plan";
  const lines = [
    `Overall: ${done}/${tasks.length} done, ${tasks.length - done} open.`,
    `Active phase 1/1 "${phase}" (${done}/${tasks.length}).`,
    `  ${phase}:`,
  ];
  tasks.forEach((task, index) => {
    lines.push(`    - [${index < done ? "X" : " "}] ${task}${index === done ? " (in progress)" : ""}`);
  });
  return lines.join("\n");
}

function reminderText(messages, index) {
  return messages[index]?.message?.content?.[0]?.text || "";
}

async function work(h, toolName = "bash") {
  await h.emit("tool_call", { toolName, input: {} });
  await h.emit("tool_execution_end", {
    toolName,
    result: { content: [{ type: "text", text: "ok" }] },
    isError: false,
  });
}

async function todo(h, input, output, isError = false) {
  await h.emit("tool_call", { toolName: "todo", input });
  await h.emit("tool_execution_end", {
    toolName: "todo",
    result: { content: [{ type: "text", text: output }] },
    isError,
  });
}

{
  const h = harness();
  await h.emit("session_start", {}, { sessionManager: { getSessionFile: () => "" } });
  await todo(h, { op: "init", list: [{ phase: "Plan", items: ["Alpha", "Beta", "Gamma", "Delta"] }] }, exactOutput(["Alpha", "Beta", "Gamma", "Delta"], 0));
  assert.equal(h.messages.length, 0, "init alone must not nudge");

  await work(h);
  await work(h);
  assert.equal(h.messages.length, 0, "two tool calls stay under the nudge threshold");
  await work(h);
  assert.equal(h.messages.length, 1);
  assert.match(reminderText(h.messages, 0), /0\/4 tasks done/);
  assert.match(reminderText(h.messages, 0), /Next open task: "Alpha"/);
  assert.equal(h.messages[0].options.deliverAs, "steer");

  // Real sessions send arrays and JSON-string arrays to `todo done`; both must
  // move the plan count, not leave the reminder stuck at zero.
  await todo(h, { op: "done", task: ["Alpha", "Beta"] }, exactOutput(["Alpha", "Beta", "Gamma", "Delta"], 2));
  await work(h);
  await work(h);
  await work(h);
  assert.equal(h.messages.length, 2);
  assert.match(reminderText(h.messages, 1), /2\/4 tasks done/);
  assert.match(reminderText(h.messages, 1), /Next open task: "Gamma"/);

  await todo(h, { op: "done", task: JSON.stringify(["Gamma", "Delta"]) }, exactOutput(["Alpha", "Beta", "Gamma", "Delta"], 4));
  for (let i = 0; i < 5; i += 1) await work(h);
  assert.equal(h.messages.length, 2, "completed plans do not keep nudging");
}

{
  // Resuming a session with an unfinished plan must work before any new todo call.
  const h = harness();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "todo-progress-session-"));
  const file = path.join(dir, "session.jsonl");
  const output = exactOutput(["One", "Two", "Three"], 1, { phase: "Resume" });
  fs.writeFileSync(file, [
    JSON.stringify({ type: "message", message: { role: "user", content: "hi" } }),
    JSON.stringify({ type: "message", message: { role: "toolResult", toolName: "todo", content: [{ type: "text", text: output }] } }),
  ].join("\n") + "\n");
  await h.emit("session_start", {}, { sessionManager: { getSessionFile: () => file } });
  for (let i = 0; i < 3; i += 1) await work(h);
  assert.equal(h.messages.length, 1);
  assert.match(reminderText(h.messages, 0), /1\/3 tasks done/);
  assert.match(reminderText(h.messages, 0), /Next open task: "Two"/);
  fs.rmSync(dir, { recursive: true, force: true });
}

{
  // append + done inputs still track correctly when the tool result is missing.
  const h = harness();
  await h.emit("session_start", {}, { sessionManager: { getSessionFile: () => "" } });
  await todo(h, { op: "init", list: [{ phase: "P", items: ["A", "B"] }] }, exactOutput(["A", "B"], 0));
  await todo(h, { op: "append", phase: "Next", items: ["C"] }, "");
  await todo(h, { op: "done", task: ["A", "B"] }, "");
  for (let i = 0; i < 3; i += 1) await work(h);
  assert.equal(h.messages.length, 1);
  assert.match(reminderText(h.messages, 0), /2\/3 tasks done/);
  assert.match(reminderText(h.messages, 0), /Next open task: "C"/);
}

{
  // A session that never creates a plan still gets one init nudge after 6 tools.
  const h = harness();
  await h.emit("session_start", {}, { sessionManager: { getSessionFile: () => "" } });
  for (let i = 0; i < 5; i += 1) await work(h);
  assert.equal(h.messages.length, 0);
  await work(h);
  assert.equal(h.messages.length, 1);
  assert.match(reminderText(h.messages, 0), /todo init/);
  assert.equal(h.messages[0].options.deliverAs, "steer");
}

{
  // Ending a turn while the plan is still open gets one steered correction,
  // never a loop, and the next plan is eligible again after completion.
  const h = harness();
  await h.emit("session_start", {}, { sessionManager: { getSessionFile: () => "" } });
  await todo(h, { op: "init", list: [{ phase: "P", items: ["Finish A", "Finish B"] }] }, exactOutput(["Finish A", "Finish B"], 0));
  await work(h);
  await h.emit("agent_end", { messages: [{ role: "assistant", stopReason: "stop", content: [] }] });
  assert.equal(h.messages.length, 1);
  assert.match(reminderText(h.messages, 0), /still at 0\/2 tasks done/);
  assert.match(reminderText(h.messages, 0), /Next open task: "Finish A"/);
  assert.equal(h.messages[0].options.triggerTurn, true);
  await work(h);
  await h.emit("agent_end", { messages: [{ role: "assistant", stopReason: "stop", content: [] }] });
  assert.equal(h.messages.length, 1, "one end-of-turn correction per plan");
  await todo(h, { op: "done", task: ["Finish A", "Finish B"] }, exactOutput(["Finish A", "Finish B"], 2));
  await todo(h, { op: "init", list: [{ phase: "P2", items: ["Next thing"] }] }, exactOutput(["Next thing"], 0));
  await work(h);
  await h.emit("agent_end", { messages: [{ role: "assistant", stopReason: "stop", content: [] }] });
  assert.equal(h.messages.length, 2);
  assert.match(reminderText(h.messages, 1), /0\/1 tasks done/);
}

{
  // A failed send must not swallow the reminder window permanently.
  const h = harness({ failSend: true });
  await h.emit("session_start", {}, { sessionManager: { getSessionFile: () => "" } });
  await todo(h, { op: "init", list: [{ phase: "P", items: ["A", "B"] }] }, exactOutput(["A", "B"], 0));
  for (let i = 0; i < 3; i += 1) await work(h);
  assert.equal(h.messages.length, 0);
}

console.log("ok   todo-progress: arrays/JSON tasks, append fallback, resume, no-plan nudge, end-of-turn correction");
