// Keep the omp-web Plan card moving while a turn runs.
//
// Engine todoPhases only change when the model calls the `todo` tool. A model
// that calls `todo init` and then works for 100 tools without calling
// start/done leaves the Plan card stuck on step 1 forever (see STATE.md
// "plan đứng ở bước 1", 2026-12-09 and 2026-12-16). Prompt rules alone are not
// enough. This watches tool activity and steers one short reminder into the
// running turn after a few tool calls without a todo update. No model call,
// no blocking, no extra session rows (display: false).
const REMIND_AFTER = 3;

type TaskItem = { content?: unknown; status?: unknown };
type TodoInput = { op?: unknown; task?: unknown; list?: unknown };
type PiApi = {
  on(event: string, handler: (event: unknown) => unknown): void;
  sendMessage(message: unknown, options: { deliverAs: string; triggerTurn?: boolean }): Promise<unknown>;
};

function norm(value: unknown): string {
  return String(value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function itemsOf(list: unknown): TaskItem[] {
  if (!Array.isArray(list)) return [];
  const out: TaskItem[] = [];
  for (const phase of list) {
    if (!phase || typeof phase !== 'object' || !('items' in phase) || !Array.isArray(phase.items)) continue;
    for (const item of phase.items) {
      if (typeof item === 'string') {
        out.push({ content: item });
        continue;
      }
      if (!item || typeof item !== 'object') continue;
      const task: TaskItem = {};
      if ('content' in item) task.content = item.content;
      if ('status' in item) task.status = item.status;
      out.push(task);
    }
  }
  return out;
}

function todoInput(value: unknown): TodoInput {
  if (!value || typeof value !== 'object') return {};
  const input: TodoInput = {};
  if ('op' in value) input.op = value.op;
  if ('task' in value) input.task = value.task;
  if ('list' in value) input.list = value.list;
  return input;
}

export default function todoProgress(pi: PiApi) {
  let plan = false;
  let tasks: string[] = [];
  let completed = new Set<number>();
  let stale = 0;
  let steering = false;

  const refreshPlan = () => {
    plan = tasks.length > 0 && completed.size < tasks.length;
  };

  const reset = () => {
    plan = false;
    tasks = [];
    completed = new Set();
    stale = 0;
    steering = false;
  };

  pi.on('session_start', reset);
  pi.on('session_switch', reset);

  pi.on('tool_call', (raw) => {
    if (!raw || typeof raw !== 'object') return;
    const toolName = 'toolName' in raw ? String(raw.toolName || '') : '';
    if (toolName !== 'todo') {
      // `ask` waits on the user; it is not work progress to nudge about.
      if (plan && toolName !== 'ask') stale += 1;
      return;
    }
    stale = 0;
    const input = 'input' in raw ? todoInput(raw.input) : {};
    const op = String(input.op || '');
    if (op === 'init') {
      const items = itemsOf(input.list);
      tasks = items.map((item) => norm(item.content ?? item));
      completed = new Set(
        items
          .map((item, index) => (String(item.status || '') === 'completed' ? index : -1))
          .filter((index) => index >= 0),
      );
      refreshPlan();
    } else if (op === 'done') {
      const needle = norm(input.task);
      if (needle) {
        const exact = tasks.indexOf(needle);
        const index = exact >= 0
          ? exact
          : tasks.findIndex((task) => task && (task.includes(needle) || needle.includes(task)));
        if (index >= 0) completed.add(index);
      }
      refreshPlan();
    } else if (op === 'drop') {
      reset();
    } else if (op === 'rm') {
      const needle = norm(input.task);
      if (needle) {
        const index = tasks.findIndex((task) => task === needle || (task && (task.includes(needle) || needle.includes(task))));
        if (index >= 0) {
          tasks.splice(index, 1);
          completed = new Set([...completed].map((i) => (i > index ? i - 1 : i)).filter((i) => i !== index));
        }
      }
      refreshPlan();
    }
  });

  pi.on('tool_execution_end', async (raw) => {
    if (!raw || typeof raw !== 'object') return;
    const toolName = 'toolName' in raw ? String(raw.toolName || '') : '';
    if (!plan || steering || stale < REMIND_AFTER) return;
    if (toolName === 'todo') return;
    steering = true;
    stale = 0;
    const left = `${completed.size}/${tasks.length}`;
    try {
      await pi.sendMessage(
        {
          customType: 'todo-progress-reminder',
          display: false,
          content: [{
            type: 'text',
            text:
              `[omp-web plan] You have run ${REMIND_AFTER} tool calls since the last todo update, and the plan is still at ${left} tasks done. ` +
              `Call the todo tool now: \`todo done <finished task>\`, then \`todo start <next task>\` (match the task text in the plan), ` +
              `so the Plan card in omp-web moves to the current step. Then continue the work.`,
          }],
        },
        { deliverAs: 'steer', triggerTurn: false },
      );
    } catch {}
    steering = false;
  });
}
