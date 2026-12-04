#!/usr/bin/env node
// Minimal omp RPC stand-in for UI tests: no model calls, canned stream.
// Run omp-web with OMP_BIN=/abs/path/to/fake-omp.js.
'use strict';

const readline = require('readline');

const send = (v) => process.stdout.write(`${JSON.stringify(v)}\n`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const state = {
  type: 'response',
  command: 'get_state',
  success: true,
  data: {
    model: { name: 'Fake Model', provider: 'fake', id: 'fake-1' },
    thinkingLevel: 'high',
    thinkingLevels: ['off', 'low', 'high'],
    contextUsage: { tokens: 1200, contextWindow: 200000 },
    fastModeActive: false,
    fastModeEnabled: true,
    slowModeSupported: false,
    slowModeEnabled: false,
    autoCompactionEnabled: true,
    autoRetryEnabled: true,
    steeringMode: 'queue',
    followUpMode: 'queue',
    interruptMode: 'queue',
    todoPhases: [],
    queuedMessages: { steering: [], followUp: [], liveSteered: 0 },
    sessionFile: '',
  },
};

const modelPicker = {
  type: 'response',
  command: 'get_model_picker',
  success: true,
  data: {
    total: 1,
    rows: [
      {
        provider: 'fake',
        id: 'fake-1',
        name: 'Fake Model',
        contextWindow: 200000,
        input: ['text'],
        reasoning: true,
        cost: { input: 0, output: 0 },
        current: true,
      },
    ],
  },
};

const commands = {
  type: 'response',
  command: 'get_available_commands',
  success: true,
  data: {
    commands: [
      { name: 'demo', description: 'Run the canned UI test turn', source: 'builtin' },
    ],
  },
};

async function answerPrompt() {
  send({
    type: 'message_update',
    assistantMessageEvent: {
      type: 'thinking',
      content: 'Canned reasoning line one.\nCanned reasoning line two.',
    },
  });
  await sleep(350);
  send({ type: 'message_update', assistantMessageEvent: { type: 'thinking_end' } });

  state.data.todoPhases = [{
    name: 'Fake plan',
    tasks: [
      { content: 'Think about the task', status: 'completed' },
      { content: 'Run two tools in parallel', status: 'in_progress' },
      { content: 'Write the answer', status: 'pending' },
    ],
  }];
  send(state);
  await sleep(250);

  state.data.todoPhases = [{
    name: 'Plan revision',
    tasks: [{ content: 'Use the revised plan', status: 'in_progress' }],
  }];
  send(state);
  await sleep(200);

  send({ type: 'tool_execution_start', toolCallId: 'a', toolName: 'bash', args: { command: 'echo parallel-a' } });
  send({ type: 'tool_execution_start', toolCallId: 'b', toolName: 'read', args: { path: '/tmp/fake-b' } });
  await sleep(300);
  const shot = 'PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIzMjAiIGhlaWdodD0iMTIwIj48cmVjdCB3aWR0aD0iMzIwIiBoZWlnaHQ9IjEyMCIgcng9IjEyIiBmaWxsPSIjMWIyMjMzIi8+PHRleHQgeD0iMTYwIiB5PSI2NiIgZmlsbD0iI2IzYThmZiIgZm9udC1mYW1pbHk9InNhbnMtc2VyaWYiIGZvbnQtc2l6ZT0iMjAiIHRleHQtYW5jaG9yPSJtaWRkbGUiPmZha2Ugc2NyZWVuc2hvdDwvdGV4dD48L3N2Zz4=';
  send({ type: 'tool_execution_end', toolCallId: 'a', result: { content: [
    { type: 'text', text: 'parallel-a\n' },
    { type: 'image', data: shot, mimeType: 'image/svg+xml' },
  ] } });
  await sleep(300);
  send({ type: 'tool_execution_end', toolCallId: 'b', result: { content: [
    { type: 'text', text: 'fake-b\n' },
  ] } });
  // Deliberately leave this one without an end event: the turn must still
  // settle it when prompt_result arrives.
  send({ type: 'tool_execution_start', toolCallId: 'c', toolName: 'glob', args: { pattern: '**/*' } });
  await sleep(250);

  state.data.todoPhases[0].tasks[0].status = 'completed';
  send(state);

  const text = [
    'Fake response line one.\n',
    'Fake response line two with more words to grow the bubble.\n',
    'Fake response line three, staying completely offline.\n',
  ];
  for (const chunk of text) {
    send({ type: 'message_update', assistantMessageEvent: { type: 'text', delta: chunk } });
    await sleep(300);
  }
  send({ type: 'prompt_result' });
}

const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  let v;
  try {
    v = JSON.parse(line);
  } catch {
    return;
  }
  switch (v.type) {
    case 'get_state':
      send(state);
      break;
    case 'get_model_picker':
      send(modelPicker);
      break;
    case 'get_available_commands':
      send(commands);
      break;
    case 'prompt':
      send({ type: 'response', command: 'prompt', success: true, data: { agentInvoked: true } });
      answerPrompt().catch(() => {});
      break;
    case 'abort':
      send({ type: 'prompt_result' });
      break;
    default:
      if (v.id) send({ type: 'response', id: v.id, command: v.type, success: true, data: {} });
      break;
  }
});

send({ type: 'ready' });
const keep = setInterval(() => {}, 1 << 30);
process.on('SIGTERM', () => {
  clearInterval(keep);
  process.exit(0);
});
