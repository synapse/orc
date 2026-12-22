// Deterministic ACP agent used by tests: speaks JSON-RPC over stdio, scripted by the mode argument.
// Modes: normal | permission | slow | auth | version | crash | malformed | load | resume | startup | reuse-tool | tool-reemit | reuse-same-title | progress | progress-id
import fs from 'node:fs';

const mode = process.argv[2] ?? process.env.FAKE_ACP_MODE ?? 'normal';
const recordFile = process.env.FAKE_ACP_RECORD;
const record = (entry) => { if (recordFile) fs.appendFileSync(recordFile, JSON.stringify(entry) + '\n'); };

let buffer = '';
let nextServerId = 1000;
const pendingPrompts = new Map();
const permissionWaiters = new Map();

const write = (message) => process.stdout.write(JSON.stringify(message) + '\n');
const result = (id, value) => write({ jsonrpc: '2.0', id, result: value });
const failure = (id, code, message) => write({ jsonrpc: '2.0', id, error: { code, message } });
const notify = (method, params) => write({ jsonrpc: '2.0', method, params });
const update = (sessionId, payload) => notify('session/update', { sessionId, update: payload });
const chunk = (sessionId, text, messageId = 'msg_1') => update(sessionId, { sessionUpdate: 'agent_message_chunk', messageId, content: { type: 'text', text } });

process.stderr.write('fake-acp: started\n');

if (mode === 'malformed') process.stdout.write('this is not a protocol message\n');

// pi-acp style startup prelude: echoed by the agent and announced in the session/new result meta.
const STARTUP_INFO = 'pi v1.8.0\n---\n\n## Skills\n- /home/user/.agents/skills/example/SKILL.md\n';

function streamNormal(sessionId, promptId) {
  if (mode === 'reuse-tool') {
    // An agent that recycles toolCallIds: two distinct calls share id call_1.
    update(sessionId, { sessionUpdate: 'tool_call', toolCallId: 'call_1', title: 'Read a.ts', kind: 'read', status: 'pending' });
    update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId: 'call_1', status: 'completed', content: [{ type: 'content', content: { type: 'text', text: 'contents of a' } }] });
    update(sessionId, { sessionUpdate: 'tool_call', toolCallId: 'call_1', title: 'Read b.ts', kind: 'read', status: 'pending' });
    update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId: 'call_1', status: 'completed', content: [{ type: 'content', content: { type: 'text', text: 'contents of b' } }] });
    chunk(sessionId, 'done');
    result(promptId, { stopReason: 'end_turn' });
    return;
  }
  if (mode === 'tool-reemit') {
    // An agent that re-sends tool_call for the same in-flight call instead of only updates.
    update(sessionId, { sessionUpdate: 'tool_call', toolCallId: 'call_1', title: 'Read a.ts', kind: 'read', status: 'pending' });
    update(sessionId, { sessionUpdate: 'tool_call', toolCallId: 'call_1', title: 'Read a.ts', kind: 'read', status: 'in_progress', content: [{ type: 'content', content: { type: 'text', text: 'partial' } }] });
    update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId: 'call_1', status: 'completed', content: [{ type: 'content', content: { type: 'text', text: 'contents of a' } }] });
    chunk(sessionId, 'done');
    result(promptId, { stopReason: 'end_turn' });
    return;
  }
  if (mode === 'reuse-same-title') {
    // Same id and same title, but the first call finished: the second tool_call is a new call.
    update(sessionId, { sessionUpdate: 'tool_call', toolCallId: 'call_1', title: 'Read a.ts', kind: 'read', status: 'pending' });
    update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId: 'call_1', status: 'completed', content: [{ type: 'content', content: { type: 'text', text: 'first result' } }] });
    update(sessionId, { sessionUpdate: 'tool_call', toolCallId: 'call_1', title: 'Read a.ts', kind: 'read', status: 'pending' });
    update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId: 'call_1', status: 'completed', content: [{ type: 'content', content: { type: 'text', text: 'second result' } }] });
    chunk(sessionId, 'done');
    result(promptId, { stopReason: 'end_turn' });
    return;
  }
  if (mode === 'progress' || mode === 'progress-id') {
    // A review-style agent: progress notes between tool calls, then the final answer. Freehand omits
    // messageId (progress); other ACP agents name each message (progress-id). Both must yield only
    // the final message as the node output, while every message still streams to Live.
    const say = (value, messageId) => messageId === undefined
      ? update(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: value } })
      : chunk(sessionId, value, messageId);
    const tool = (id) => {
      update(sessionId, { sessionUpdate: 'tool_call', toolCallId: id, title: 'Read a.ts', kind: 'read', status: 'pending' });
      update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId: id, status: 'completed' });
    };
    say('I will inspect the repository. ', mode === 'progress-id' ? 'msg_a' : undefined);
    tool('call_a');
    say('Tests pass. Writing the review. ', mode === 'progress-id' ? 'msg_b' : undefined);
    tool('call_b');
    say('**Approve** ', mode === 'progress-id' ? 'msg_c' : undefined);
    say('— the review.', mode === 'progress-id' ? 'msg_c' : undefined);
    result(promptId, { stopReason: 'end_turn' });
    return;
  }
  if (mode === 'startup') chunk(sessionId, STARTUP_INFO, 'startup');
  chunk(sessionId, 'Hello ');
  chunk(sessionId, 'from ');
  chunk(sessionId, 'fake ACP.');
  update(sessionId, { sessionUpdate: 'agent_thought_chunk', messageId: 'thought_1', content: { type: 'text', text: 'checking the project' } });
  update(sessionId, { sessionUpdate: 'tool_call', toolCallId: 'call_1', title: 'Read package.json', kind: 'read', status: 'pending', rawInput: { path: 'package.json' } });
  update(sessionId, {
    sessionUpdate: 'tool_call_update', toolCallId: 'call_1', status: 'completed',
    content: [{ type: 'content', content: { type: 'text', text: '"name": "orc"' } }],
  });
  update(sessionId, {
    sessionUpdate: 'plan',
    entries: [
      { content: 'Read the project', priority: 'high', status: 'completed' },
      { content: 'Reply', priority: 'medium', status: 'in_progress' },
    ],
  });
  result(promptId, { stopReason: 'end_turn' });
}

function askPermission(sessionId, promptId) {
  chunk(sessionId, 'permission ');
  update(sessionId, { sessionUpdate: 'tool_call', toolCallId: 'call_perm', title: 'Run tests', kind: 'execute', status: 'pending' });
  const id = nextServerId++;
  permissionWaiters.set(id, (response) => {
    const outcome = response?.result?.outcome ?? { outcome: 'cancelled' };
    record({ permission: outcome });
    chunk(sessionId, `outcome:${outcome.outcome}:${outcome.optionId ?? ''}`, 'msg_2');
    result(promptId, { stopReason: 'end_turn' });
  });
  write({
    jsonrpc: '2.0', id, method: 'session/request_permission',
    params: {
      sessionId,
      toolCall: { toolCallId: 'call_perm', title: 'Run tests', kind: 'execute' },
      options: [
        { optionId: 'allow-once', name: 'Allow once', kind: 'allow_once' },
        { optionId: 'reject-once', name: 'Reject', kind: 'reject_once' },
      ],
    },
  });
}

function handlePrompt(message) {
  const sessionId = message.params?.sessionId;
  const promptId = message.id;
  record({ method: 'session/prompt', sessionId });
  if (mode === 'crash') process.exit(3);
  if (mode === 'slow') {
    chunk(sessionId, 'working…');
    pendingPrompts.set(promptId, sessionId);
    return;
  }
  if (mode === 'permission') return askPermission(sessionId, promptId);
  if (mode === 'load' || mode === 'resume') {
    chunk(sessionId, 'resumed reply');
    result(promptId, { stopReason: 'end_turn' });
    return;
  }
  streamNormal(sessionId, promptId);
}

function handle(message) {
  record(message.method ? { method: message.method, params: message.params } : { response: message });
  switch (message.method) {
    case 'initialize':
      result(message.id, {
        protocolVersion: mode === 'version' ? 2 : 1,
        agentCapabilities: {
          loadSession: mode === 'load',
          ...(mode === 'resume' ? { sessionCapabilities: { resume: {} } } : {}),
        },
        agentInfo: { name: 'fake-acp', version: '1.0.0' },
      });
      return;
    case 'session/new':
      if (mode === 'auth') return failure(message.id, -32000, 'Authentication required');
      result(message.id, {
        sessionId: mode === 'load' || mode === 'resume' ? 'ses_new' : 'ses_mock',
        models: {
          currentModelId: 'vendor/default',
          availableModels: [
            { modelId: 'vendor/default', name: 'Default' },
            { modelId: 'vendor/cheap', name: 'Cheap' },
            { modelId: 'vendor/strong', name: 'Strong' },
          ],
        },
        ...(mode === 'startup' ? { _meta: { piAcp: { startupInfo: STARTUP_INFO } } } : {}),
      });
      return;
    case 'session/load':
    case 'session/resume':
      result(message.id, { models: { currentModelId: 'vendor/default', availableModels: [{ modelId: 'vendor/default' }, { modelId: 'vendor/cheap' }, { modelId: 'vendor/strong' }] } });
      return;
    case 'session/set_model':
      result(message.id, {});
      return;
    case 'session/prompt':
      handlePrompt(message);
      return;
    case 'session/cancel': {
      const cancelled = [...pendingPrompts.entries()].find(([, sessionId]) => sessionId === message.params?.sessionId);
      if (cancelled) {
        pendingPrompts.delete(cancelled[0]);
        result(cancelled[0], { stopReason: 'cancelled' });
      }
      return;
    }
    default:
      if (message.id !== undefined) failure(message.id, -32601, 'Method not found');
  }
}

process.stdin.setEncoding('utf8');
process.stdin.on('data', (data) => {
  buffer += data;
  const lines = buffer.split('\n');
  buffer = lines.pop() ?? '';
  for (const line of lines) {
    if (!line.trim()) continue;
    let message;
    try { message = JSON.parse(line); } catch { continue; }
    // A response to our permission request.
    const waiter = message.id !== undefined ? permissionWaiters.get(message.id) : undefined;
    if (waiter) {
      permissionWaiters.delete(message.id);
      waiter(message);
      continue;
    }
    if (message.method) handle(message);
  }
});
process.stdin.on('end', () => process.exit(0));
