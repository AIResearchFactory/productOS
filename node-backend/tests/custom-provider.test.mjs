import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

import {
  CustomCliProvider,
  parseCustomCommand,
  extractModelFromArgs,
  extractTextFromJsonLine,
  extractErrorFromJsonLine,
  isJsonStreamEvent,
  isIncompleteCandidateJsonObject,
  extractUsageMetadataFromJson,
  extractJsonTraceMessages,
} from '../lib/providers/custom.mjs';

let tempDir;

beforeEach(async () => {
  tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'productOS-custom-cli-'));
});

afterEach(async () => {
  await fs.rm(tempDir, { recursive: true, force: true });
});

test('parseCustomCommand splits multi-word CLI command into executable and inlineArgs', () => {
  assert.deepStrictEqual(parseCustomCommand('Bob run --trust --format stream-json'), {
    executable: 'Bob',
    inlineArgs: ['run', '--trust', '--format', 'stream-json'],
  });
});

test('parseCustomCommand handles quoted executables, spaces, and single/double quoted arguments', () => {
  assert.deepStrictEqual(
    parseCustomCommand('"/Applications/My App/bob" run --prompt "hello world" --tag=\'a b\''),
    {
      executable: '/Applications/My App/bob',
      inlineArgs: ['run', '--prompt', 'hello world', '--tag=a b'],
    }
  );
});

test('parseCustomCommand preserves Windows backslashes in quoted paths', () => {
  assert.deepStrictEqual(
    parseCustomCommand('"C:\\Program Files\\Bob\\bob.exe" run --trust', {
      platform: 'win32',
      pathExists: () => false,
    }),
    {
      executable: 'C:\\Program Files\\Bob\\bob.exe',
      inlineArgs: ['run', '--trust'],
    }
  );
});

test('parseCustomCommand treats unquoted existing file path with spaces as a single executable', () => {
  const pathWithSpaces = '/Applications/My App/bob-cli';
  assert.deepStrictEqual(
    parseCustomCommand(pathWithSpaces, { pathExists: (p) => p === pathWithSpaces }),
    {
      executable: pathWithSpaces,
      inlineArgs: [],
    }
  );
});

test('parseCustomCommand rejects empty commands, control characters, and unclosed quotes', () => {
  assert.throws(() => parseCustomCommand(''), /empty/);
  assert.throws(() => parseCustomCommand('   '), /empty/);
  assert.throws(() => parseCustomCommand(null), /empty/);
  assert.throws(() => parseCustomCommand('bob run\nrm -rf /'), /forbidden control characters/);
  assert.throws(() => parseCustomCommand('bob\0run'), /forbidden control characters/);
  assert.throws(() => parseCustomCommand('bob --prompt "unclosed'), /unclosed quote/);
});

test('CustomCliProvider.chat spawns multi-word command without shell and passes stdin prompt', async () => {
  const scriptPath = path.join(tempDir, 'mock-cli.mjs');
  await fs.writeFile(
    scriptPath,
    `
      import fs from 'node:fs';
      const stdinText = fs.readFileSync(0, 'utf8');
      console.log(JSON.stringify({ argv: process.argv.slice(2), stdin: stdinText }));
    `,
    'utf8'
  );

  const provider = new CustomCliProvider({
    id: 'bobshell-test',
    name: 'BobShell',
    command: `"${process.execPath}" "${scriptPath}" run --trust --format stream-json`,
  });

  const res = await provider.chat({
    messages: [{ role: 'user', content: 'Draft Q4 roadmap' }],
  });

  const parsed = JSON.parse(res.content);
  assert.deepStrictEqual(parsed.argv, ['run', '--trust', '--format', 'stream-json']);
  assert.strictEqual(parsed.stdin, 'Draft Q4 roadmap');
});

test('CustomCliProvider.chat passes inline {{input}} with shell metacharacters literally without shell execution or stdin write', async () => {
  const scriptPath = path.join(tempDir, 'mock-inline-input.mjs');
  const markerPath = path.join(tempDir, 'pwned.txt');
  await fs.writeFile(
    scriptPath,
    `
      import fs from 'node:fs';
      const stdinText = fs.readFileSync(0, 'utf8');
      console.log(JSON.stringify({ argv: process.argv.slice(2), stdinLength: stdinText.length }));
    `,
    'utf8'
  );

  const payload = `hello $(touch "${markerPath}"); rm -rf /`;
  const provider = new CustomCliProvider({
    id: 'bobshell-inline',
    name: 'BobShell',
    command: `"${process.execPath}" "${scriptPath}" run --prompt "{{input}}"`,
  });

  const res = await provider.chat({
    messages: [{ role: 'user', content: payload }],
  });

  const parsed = JSON.parse(res.content);
  assert.deepStrictEqual(parsed.argv, ['run', '--prompt', payload]);
  assert.strictEqual(parsed.stdinLength, 0, 'stdin must not receive prompt when {{input}} placeholder is used');
  const markerCreated = await fs.access(markerPath).then(() => true).catch(() => false);
  assert.strictEqual(markerCreated, false, 'shell metacharacters must never be executed by a shell');
});

test('CustomCliProvider.chat blocks dangerous apiKeyEnvVar overrides', async () => {
  for (const dangerousVar of ['NODE_OPTIONS', 'PATH', 'LD_PRELOAD']) {
    const provider = new CustomCliProvider(
      {
        id: 'unsafe-env-cli',
        name: 'UnsafeEnvCli',
        command: `${process.execPath} -e "process.exit(0)"`,
        apiKeySecretId: 'TEST_SECRET',
        apiKeyEnvVar: dangerousVar,
      },
      { TEST_SECRET: 'secret-value' }
    );

    await assert.rejects(
      () => provider.chat({ messages: [{ role: 'user', content: 'hi' }] }),
      { statusCode: 400, message: new RegExp(`Blocked unsafe apiKeyEnvVar name: ${dangerousVar}`) }
    );
  }
});

test('CustomCliProvider.resolveModel checks config.model, --model/-m flags, and provider fallbacks', async () => {
  assert.strictEqual(
    await new CustomCliProvider({ id: 'c1', name: 'BobShell', model: 'claude-sonnet-4-6', command: 'bob --model gpt-4o' }).resolveModel(),
    'claude-sonnet-4-6'
  );
  assert.strictEqual(
    await new CustomCliProvider({ id: 'c2', name: 'BobShell', command: 'bob run --model claude-opus-4-6' }).resolveModel(),
    'claude-opus-4-6'
  );
  assert.strictEqual(
    await new CustomCliProvider({ id: 'c3', name: 'BobShell', command: 'bob run', args: ['-m=gpt-4o'] }).resolveModel(),
    'gpt-4o'
  );
  assert.strictEqual(
    await new CustomCliProvider({ id: 'c4', name: 'BobShell', command: 'bob run' }).resolveModel(),
    'BobShell'
  );
  assert.strictEqual(
    await new CustomCliProvider({ id: '', name: '', command: 'bob', isCloud: true }).resolveModel(),
    'custom-cloud-model'
  );
  assert.strictEqual(
    await new CustomCliProvider({ id: '', name: '', command: 'ollama', isCloud: false }).resolveModel(),
    'custom-local-model'
  );
  assert.strictEqual(extractModelFromArgs(['run', '--model', 'gemini-2.5-pro']), 'gemini-2.5-pro');
  assert.strictEqual(extractModelFromArgs(['run', '--prompt', '{{input}}']), null);
});

test('CustomCliProvider.chat preserves first JSONL chunk text and extracts usage/cost metadata', async () => {
  const scriptPath = path.join(tempDir, 'mock-stream-json.mjs');
  await fs.writeFile(
    scriptPath,
    `
      process.stdout.write(JSON.stringify({ type: 'init', model: 'claude-sonnet-4-6' }) + '\\n');
      process.stdout.write(JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'Hello ' }] } }) + '\\n{"delta":');
      setTimeout(() => {
        process.stdout.write('"world!"}\\n');
        process.stdout.write(JSON.stringify({
          type: 'result',
          usage: { input_tokens: 1200, output_tokens: 340, cache_read_input_tokens: 500 },
          total_cost_usd: 0.0123
        }) + '\\n');
      }, 20);
    `,
    'utf8'
  );

  const provider = new CustomCliProvider({
    id: 'bob-stream',
    name: 'BobStream',
    command: `"${process.execPath}" "${scriptPath}"`,
  });

  const deltas = [];
  const res = await provider.chat({
    messages: [{ role: 'user', content: 'Say hello' }],
    onDelta: (chunk) => deltas.push(chunk),
  });

  assert.strictEqual(res.content, 'Hello world!');
  assert.strictEqual(deltas.join(''), 'Hello world!');
  assert.ok(res.metadata);
  assert.strictEqual(res.metadata.model_used, 'claude-sonnet-4-6');
  assert.strictEqual(res.metadata.tokens_in, 1200);
  assert.strictEqual(res.metadata.tokens_out, 340);
  assert.strictEqual(res.metadata.tokens_cache_read, 500);
  assert.strictEqual(res.metadata.cost_usd, 0.0123);
});

test('CustomCliProvider.chat extracts tokens/model from single-line JSONL without cost_usd', async () => {
  const scriptPath = path.join(tempDir, 'mock-single-jsonl.mjs');
  await fs.writeFile(
    scriptPath,
    `
      process.stdout.write(JSON.stringify({
        content: 'Single chunk reply',
        model: 'bob-v2',
        usage: { prompt_tokens: 2500, completion_tokens: 600 }
      }));
    `,
    'utf8'
  );

  const provider = new CustomCliProvider({
    id: 'bob-single',
    name: 'BobSingle',
    command: `"${process.execPath}" "${scriptPath}"`,
  });

  const res = await provider.chat({
    messages: [{ role: 'user', content: 'Hi' }],
  });

  assert.strictEqual(res.content, 'Single chunk reply');
  assert.ok(res.metadata);
  assert.strictEqual(res.metadata.model_used, 'bob-v2');
  assert.strictEqual(res.metadata.tokens_in, 2500);
  assert.strictEqual(res.metadata.tokens_out, 600);
  assert.strictEqual(res.metadata.cost_usd, 0);

  assert.strictEqual(extractTextFromJsonLine({ type: 'user', message: 'skip me' }), '');
  const acc = { model_used: '', tokens_in: 0, tokens_out: 0, tokens_cache_read: 0, tokens_cache_write: 0, tokens_reasoning: 0, cost_usd: 0, hasMetadata: false };
  extractUsageMetadataFromJson({ stats: { models: { 'gemini-2.5-pro': { tokens: { prompt: 100, candidates: 50, cached: 10, thoughts: 5 } } } } }, acc);
  assert.strictEqual(acc.model_used, 'gemini-2.5-pro');
  assert.strictEqual(acc.tokens_in, 100);
  assert.strictEqual(acc.tokens_out, 50);
  assert.strictEqual(acc.tokens_cache_read, 10);
  assert.strictEqual(acc.tokens_reasoning, 5);
});

test('extractTextFromJsonLine ignores echoed user/system/init/tool events while extracting assistant text', () => {
  assert.strictEqual(
    extractTextFromJsonLine({
      type: 'message',
      role: 'user',
      content: '[System]\nYou are a specialized AI product assistant...',
    }),
    ''
  );
  assert.strictEqual(extractTextFromJsonLine({ type: 'user', content: '[System]\n...' }), '');
  assert.strictEqual(extractTextFromJsonLine({ type: 'message', role: 'system', content: 'system prompt' }), '');
  assert.strictEqual(extractTextFromJsonLine({ type: 'message', message: { role: 'user', content: 'echoed user turn' } }), '');
  assert.strictEqual(extractTextFromJsonLine({ type: 'init', content: 'startup' }), '');
  assert.strictEqual(extractTextFromJsonLine({ type: 'tool_use', content: 'calling tool' }), '');
  assert.strictEqual(extractTextFromJsonLine({ type: 'tool_result', content: 'raw tool output' }), '');
  assert.strictEqual(extractTextFromJsonLine({ type: 'error', message: 'Authorization Bearer sk-secret failed' }), '');
  assert.strictEqual(extractTextFromJsonLine({ type: 'error', content: 'boom' }), '');
  assert.strictEqual(extractTextFromJsonLine({ type: 'assistant', message: 'hi' }), 'hi');
  assert.strictEqual(extractTextFromJsonLine({ type: 'message', role: 'assistant', content: 'Real reply', delta: true }), 'Real reply');

  assert.strictEqual(isJsonStreamEvent({ type: 'init', session_id: 's1' }), true);
  assert.strictEqual(isJsonStreamEvent({ type: 'message', role: 'user', content: '[System]\n...' }), true);
  assert.strictEqual(isJsonStreamEvent('plain text'), false);
});

test('CustomCliProvider.chat filters echoed large [System] user events in stream-json output', async () => {
  const scriptPath = path.join(tempDir, 'mock-bobshell-echo.mjs');
  const largeEchoedPrompt = `[System]\nYou are a specialized AI product assistant.\n${'Project context line.\n'.repeat(180)}\n[User]\nCompare with roadmap?`;

  await fs.writeFile(
    scriptPath,
    `
      const echoedPrompt = ${JSON.stringify(largeEchoedPrompt)};
      process.stdout.write(JSON.stringify({ type: 'init', session_id: 'bob-1', model: 'claude-sonnet-4-6' }) + '\\n');
      process.stdout.write(JSON.stringify({ type: 'message', role: 'user', content: echoedPrompt }) + '\\n');
      setTimeout(() => {
        process.stdout.write(JSON.stringify({ type: 'message', role: 'assistant', content: 'Yes, ', delta: true }) + '\\n');
        process.stdout.write(JSON.stringify({ type: 'message', role: 'assistant', content: 'the themes align with Q4.', delta: true }) + '\\n');
        process.stdout.write(JSON.stringify({
          type: 'result',
          status: 'success',
          stats: { input_tokens: 4100, output_tokens: 95 },
          total_cost_usd: 0.021
        }) + '\\n');
      }, 15);
    `,
    'utf8'
  );

  const provider = new CustomCliProvider({
    id: 'bobshell-echo',
    name: 'BobShell',
    command: `"${process.execPath}" "${scriptPath}"`,
  });

  const deltas = [];
  const res = await provider.chat({
    system_prompt: 'You are a specialized AI product assistant.',
    messages: [{ role: 'user', content: 'Compare with roadmap?' }],
    onDelta: (chunk) => deltas.push(chunk),
  });

  assert.strictEqual(res.content, 'Yes, the themes align with Q4.');
  assert.strictEqual(deltas.join(''), 'Yes, the themes align with Q4.');
  assert.ok(!res.content.includes('[System]'));
  assert.ok(!deltas.join('').includes('[System]'));
  assert.ok(res.metadata);
  assert.strictEqual(res.metadata.model_used, 'claude-sonnet-4-6');
  assert.strictEqual(res.metadata.tokens_in, 4100);
  assert.strictEqual(res.metadata.tokens_out, 95);
  assert.strictEqual(res.metadata.cost_usd, 0.021);
});

test('isJsonStreamEvent ignores arbitrary type fields while CustomCliProvider preserves plain text after arbitrary JSON', async () => {
  assert.strictEqual(isJsonStreamEvent({ type: 'startup' }), false);
  assert.strictEqual(isJsonStreamEvent({ type: 'banner', version: '1.0' }), false);
  assert.strictEqual(isJsonStreamEvent({ type: 'init', session_id: 's1' }), true);
  assert.strictEqual(isJsonStreamEvent({ role: 'assistant' }), true);
  assert.strictEqual(isJsonStreamEvent({ message: { role: 'user', content: 'hi' } }), true);
  assert.strictEqual(isJsonStreamEvent({ usage: { input_tokens: 10 } }), true);

  const scriptPath = path.join(tempDir, 'mock-startup-text.mjs');
  await fs.writeFile(
    scriptPath,
    `
      process.stdout.write(JSON.stringify({ type: 'startup', version: '1.0' }) + '\\n');
      process.stdout.write('Plain text answer from CLI');
    `,
    'utf8'
  );

  const provider = new CustomCliProvider({
    id: 'plain-after-json',
    name: 'PlainAfterJson',
    command: `"${process.execPath}" "${scriptPath}"`,
  });

  const res = await provider.chat({
    messages: [{ role: 'user', content: 'Hello?' }],
  });

  assert.ok(res.content.includes('Plain text answer from CLI'));
});

test('CustomCliProvider defers text fallback for oversized incomplete JSON init records across chunks while streaming plain text', async () => {
  assert.strictEqual(isIncompleteCandidateJsonObject('{"type":"init","tools":['), true);
  assert.strictEqual(isIncompleteCandidateJsonObject('{"type":"init"}\nPlain text'), false);
  assert.strictEqual(isIncompleteCandidateJsonObject('Plain text output'), false);

  const longInitRecord = JSON.stringify({
    type: 'init',
    session_id: 'long-init-1',
    tools: Array.from({ length: 120 }, (_, i) => ({
      name: `tool_${i}`,
      description: `Tool schema padding ${i}`,
    })),
  });
  assert.ok(longInitRecord.length > 2500);

  const scriptPath = path.join(tempDir, 'mock-long-init.mjs');
  await fs.writeFile(
    scriptPath,
    `
      const longInit = ${JSON.stringify(longInitRecord)};
      process.stdout.write(longInit);
      setTimeout(() => {
        process.stdout.write('\\n' + JSON.stringify({
          type: 'assistant',
          message: { role: 'assistant', content: [{ type: 'text', text: 'Clean JSONL answer' }] }
        }) + '\\n');
      }, 25);
    `,
    'utf8'
  );

  const provider = new CustomCliProvider({
    id: 'long-init-jsonl',
    name: 'LongInitJsonl',
    command: `"${process.execPath}" "${scriptPath}"`,
  });

  const deltas = [];
  const res = await provider.chat({
    messages: [{ role: 'user', content: 'Run check' }],
    onDelta: (chunk) => deltas.push(chunk),
  });

  assert.strictEqual(res.content, 'Clean JSONL answer');
  assert.strictEqual(deltas.join(''), 'Clean JSONL answer');
  assert.equal(deltas.join('').includes('tool_0'), false);

  // Confirmed plain text >2000 chars without JSON prefix still streams incrementally
  const plainScriptPath = path.join(tempDir, 'mock-long-plain.mjs');
  const longPlainChunk = 'A'.repeat(2500);
  await fs.writeFile(
    plainScriptPath,
    `
      process.stdout.write(${JSON.stringify(longPlainChunk)});
      setTimeout(() => {
        process.stdout.write('B');
      }, 25);
    `,
    'utf8'
  );

  const plainProvider = new CustomCliProvider({
    id: 'long-plain',
    name: 'LongPlain',
    command: `"${process.execPath}" "${plainScriptPath}"`,
  });

  const plainDeltas = [];
  const plainRes = await plainProvider.chat({
    messages: [{ role: 'user', content: 'Stream text' }],
    onDelta: (chunk) => plainDeltas.push(chunk),
  });

  assert.strictEqual(plainRes.content, `${longPlainChunk}B`);
  assert.ok(plainDeltas.length >= 2);
  assert.strictEqual(plainDeltas.join(''), `${longPlainChunk}B`);
});

test('CustomCliProvider.chat preserves multibyte UTF-8 characters split across stdout chunks', async () => {
  const euroBytes = Buffer.from('€', 'utf8');
  assert.strictEqual(euroBytes.length, 3);

  // Case A: JSONL streaming mode
  const jsonlScriptPath = path.join(tempDir, 'mock-split-utf8-jsonl.mjs');
  await fs.writeFile(
    jsonlScriptPath,
    `
      const euro = Buffer.from('€', 'utf8');
      process.stdout.write(JSON.stringify({ type: 'init', model: 'claude-sonnet-4-6' }) + '\\n');
      const prefix = Buffer.from('{"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":"Price: ', 'utf8');
      const suffix = Buffer.from('100"}]}}\\n', 'utf8');
      process.stdout.write(Buffer.concat([prefix, euro.subarray(0, 2)]));
      setTimeout(() => {
        process.stdout.write(Buffer.concat([euro.subarray(2), suffix]));
      }, 25);
    `,
    'utf8'
  );

  const jsonlProvider = new CustomCliProvider({
    id: 'split-utf8-jsonl',
    name: 'SplitUtf8Jsonl',
    command: `"${process.execPath}" "${jsonlScriptPath}"`,
  });

  const jsonlDeltas = [];
  const jsonlRes = await jsonlProvider.chat({
    messages: [{ role: 'user', content: 'Price?' }],
    onDelta: (chunk) => jsonlDeltas.push(chunk),
  });

  assert.strictEqual(jsonlDeltas.join(''), 'Price: €100');
  assert.strictEqual(jsonlRes.content, 'Price: €100');
  assert.strictEqual(jsonlDeltas.join('').includes('\uFFFD'), false);
  assert.strictEqual(jsonlRes.content.includes('\uFFFD'), false);

  // Case B: Plain-text streaming mode
  const plainScriptPath = path.join(tempDir, 'mock-split-utf8-plain.mjs');
  await fs.writeFile(
    plainScriptPath,
    `
      const euro = Buffer.from('€', 'utf8');
      const prefix = Buffer.from('────────── Assistant\\nPrice: ', 'utf8');
      const suffix = Buffer.from('100', 'utf8');
      process.stdout.write(Buffer.concat([prefix, euro.subarray(0, 2)]));
      setTimeout(() => {
        process.stdout.write(Buffer.concat([euro.subarray(2), suffix]));
      }, 25);
    `,
    'utf8'
  );

  const plainProvider = new CustomCliProvider({
    id: 'split-utf8-plain',
    name: 'SplitUtf8Plain',
    command: `"${process.execPath}" "${plainScriptPath}"`,
  });

  const plainDeltas = [];
  const plainRes = await plainProvider.chat({
    messages: [{ role: 'user', content: 'Price?' }],
    onDelta: (chunk) => plainDeltas.push(chunk),
  });

  assert.strictEqual(plainDeltas.join(''), 'Price: €100');
  assert.strictEqual(plainRes.content, 'Price: €100');
  assert.strictEqual(plainDeltas.join('').includes('\uFFFD'), false);
  assert.strictEqual(plainRes.content.includes('\uFFFD'), false);
});

test('CustomCliProvider.displayName returns trimmed name, falling back to id and Custom CLI', async () => {
  assert.strictEqual(
    await new CustomCliProvider({ id: 'uuid-1', name: '  BobShell  ' }).displayName(),
    'BobShell'
  );
  assert.strictEqual(
    await new CustomCliProvider({ id: 'uuid-2', name: '   ' }).displayName(),
    'uuid-2'
  );
  assert.strictEqual(
    await new CustomCliProvider({}).displayName(),
    'Custom CLI'
  );
});

test('extractJsonTraceMessages extracts sanitized progress events without leaking prompts or tool arguments', () => {
  const state = {};

  assert.deepStrictEqual(
    extractJsonTraceMessages({ type: 'init', model: 'claude-sonnet-4-6\n\x1b[31m' }, 'BobShell', state),
    ['BobShell: session initialized (claude-sonnet-4-6)']
  );
  // Subsequent init is ignored
  assert.deepStrictEqual(
    extractJsonTraceMessages({ type: 'init', model: 'other' }, 'BobShell', state),
    []
  );

  // User/system/input/prompt events never emit traces
  assert.deepStrictEqual(
    extractJsonTraceMessages({ type: 'message', role: 'user', content: 'SECRET_USER_PROMPT' }, 'BobShell', state),
    []
  );
  assert.deepStrictEqual(
    extractJsonTraceMessages({ type: 'system', content: 'SECRET_SYSTEM_PROMPT' }, 'BobShell', state),
    []
  );

  // Thinking deduplicates within a phase
  assert.deepStrictEqual(
    extractJsonTraceMessages({ type: 'thinking', content: 'SECRET_THOUGHT' }, 'BobShell', state),
    ['BobShell: reasoning...']
  );
  assert.deepStrictEqual(
    extractJsonTraceMessages({ type: 'reasoning', text: 'more thoughts' }, 'BobShell', state),
    []
  );

  // Tool calls across formats ignore input/arguments and reset thinking phase
  assert.deepStrictEqual(
    extractJsonTraceMessages(
      { type: 'tool_use', name: 'read_file', input: { path: '/secret/path.png', prompt: 'SECRET_ARG' } },
      'BobShell',
      state
    ),
    ['BobShell: running tool "read_file"...']
  );
  assert.deepStrictEqual(
    extractJsonTraceMessages(
      { type: 'content_block_start', content_block: { type: 'tool_use', name: 'inspect_image' } },
      'BobShell',
      state
    ),
    ['BobShell: running tool "inspect_image"...']
  );
  assert.deepStrictEqual(
    extractJsonTraceMessages(
      { type: 'item.started', item: { type: 'command_execution', command: 'ls -la /secret' } },
      'BobShell',
      state
    ),
    ['BobShell: running tool "command_execution"...']
  );

  // Tool results (success & error)
  assert.deepStrictEqual(
    extractJsonTraceMessages({ type: 'tool_result', tool_name: 'read_file', content: 'binary data' }, 'BobShell', state),
    ['BobShell: tool "read_file" completed']
  );
  assert.deepStrictEqual(
    extractJsonTraceMessages({ type: 'tool_result', name: 'inspect_image', is_error: true }, 'BobShell', state),
    ['BobShell: tool "inspect_image" failed']
  );

  // New thinking phase logs again after tool completion
  assert.deepStrictEqual(
    extractJsonTraceMessages({ type: 'thinking' }, 'BobShell', state),
    ['BobShell: reasoning...']
  );

  // Stream error emits fixed notice without leaking raw error text/credentials
  assert.deepStrictEqual(
    extractJsonTraceMessages(
      { type: 'error', error: { message: 'Authorization Bearer sk-secret-token failed\n' } },
      'BobShell',
      state
    ),
    ['BobShell: stream error']
  );
});

test('CustomCliProvider.chat emits onTrace lifecycle, stream-json tool progress, and heartbeat without leaking prompt', async () => {
  const scriptPath = path.join(tempDir, 'mock-trace-stream.mjs');
  await fs.writeFile(
    scriptPath,
    `
      process.stdin.resume();
      process.stdin.on('end', () => {
        process.stdout.write(JSON.stringify({ type: 'init', model: 'claude-sonnet-4-6' }) + '\\n');
        process.stdout.write(JSON.stringify({ type: 'thinking', text: 'HIDDEN_THOUGHT' }) + '\\n');
        process.stdout.write(JSON.stringify({
          type: 'tool_use',
          name: 'inspect_image',
          input: { filePath: '/tmp/secret-arg.png' }
        }) + '\\n');
        process.stdout.write(JSON.stringify({
          type: 'tool_result',
          tool_name: 'inspect_image',
          content: 'HIDDEN_TOOL_OUTPUT'
        }) + '\\n');
        setTimeout(() => {
          process.stdout.write(JSON.stringify({
            type: 'message',
            role: 'assistant',
            content: 'Analyzed image cleanly.'
          }) + '\\n');
          process.stdout.write(JSON.stringify({
            type: 'result',
            usage: { input_tokens: 100, output_tokens: 20 }
          }) + '\\n');
        }, 120);
      });
    `,
    'utf8'
  );

  const provider = new CustomCliProvider({
    id: 'e4541c84-cef1-4ae1-b848-8c233aa51788',
    name: 'BobShell',
    command: `"${process.execPath}" "${scriptPath}"`,
    traceHeartbeatMs: 35,
  });

  const traces = [];
  const deltas = [];
  const res = await provider.chat({
    messages: [{ role: 'user', content: 'Secret user prompt text' }],
    onDelta: (chunk) => deltas.push(chunk),
    onTrace: (msg) => traces.push(msg),
  });

  assert.strictEqual(res.content, 'Analyzed image cleanly.');
  assert.strictEqual(deltas.join(''), 'Analyzed image cleanly.');

  assert.ok(traces.includes('BobShell: CLI process started; waiting for output...'));
  assert.ok(traces.includes('BobShell: session initialized (claude-sonnet-4-6)'));
  assert.ok(traces.includes('BobShell: reasoning...'));
  assert.ok(traces.includes('BobShell: running tool "inspect_image"...'));
  assert.ok(traces.includes('BobShell: tool "inspect_image" completed'));
  assert.ok(traces.some((t) => /^BobShell: still working \(\d+s elapsed\)\.\.\.$/.test(t)), `Expected heartbeat trace, got: ${JSON.stringify(traces)}`);
  assert.ok(traces.includes('BobShell: receiving response...'));

  const joined = traces.join('\n');
  assert.strictEqual(joined.includes('Secret user prompt text'), false);
  assert.strictEqual(joined.includes('/tmp/secret-arg.png'), false);
  assert.strictEqual(joined.includes('HIDDEN_THOUGHT'), false);
  assert.strictEqual(joined.includes('HIDDEN_TOOL_OUTPUT'), false);
});

test('isJsonStreamEvent excludes usage-only terminal footers when allowFooterOnly is false', () => {
  assert.strictEqual(
    isJsonStreamEvent({ type: 'result', status: 'success', usage: { input_tokens: 100, output_tokens: 20 } }, { allowFooterOnly: false }),
    false
  );
  assert.strictEqual(
    isJsonStreamEvent({ type: 'done', stats: { input_tokens: 50, output_tokens: 10 } }, { allowFooterOnly: false }),
    false
  );
  assert.strictEqual(
    isJsonStreamEvent({ usage: { input_tokens: 10 } }, { allowFooterOnly: false }),
    false
  );
  assert.strictEqual(
    isJsonStreamEvent({ type: 'result', message: { usage: { input_tokens: 10 } } }, { allowFooterOnly: false }),
    false
  );

  // Actual stream events and result payloads carrying assistant text remain recognized
  assert.strictEqual(isJsonStreamEvent({ type: 'init', session_id: 's1' }, { allowFooterOnly: false }), true);
  assert.strictEqual(isJsonStreamEvent({ type: 'message', role: 'user', content: '[System]\n...' }, { allowFooterOnly: false }), true);
  assert.strictEqual(
    isJsonStreamEvent({ type: 'result', content: 'Final reply', usage: { input_tokens: 10, output_tokens: 5 } }, { allowFooterOnly: false }),
    true
  );
});

test('CustomCliProvider.chat preserves plain-text answer followed by usage-only JSON footers in auto mode', async () => {
  const trailingNewlineScript = path.join(tempDir, 'mock-plain-plus-result-newline.mjs');
  await fs.writeFile(
    trailingNewlineScript,
    `
      process.stdout.write('Plain answer from CLI.\\n');
      process.stdout.write(JSON.stringify({
        type: 'result',
        status: 'success',
        usage: { input_tokens: 100, output_tokens: 20 }
      }) + '\\n');
    `,
    'utf8'
  );

  const noNewlineScript = path.join(tempDir, 'mock-plain-plus-result-no-newline.mjs');
  await fs.writeFile(
    noNewlineScript,
    `
      process.stdout.write('Plain answer without trailing newline.\\n');
      process.stdout.write(JSON.stringify({
        type: 'result',
        usage: { input_tokens: 100, output_tokens: 20 }
      }));
    `,
    'utf8'
  );

  const bareUsageScript = path.join(tempDir, 'mock-plain-plus-bare-usage.mjs');
  await fs.writeFile(
    bareUsageScript,
    `
      process.stdout.write('Plain answer before bare usage.\\n');
      process.stdout.write(JSON.stringify({
        usage: { input_tokens: 100, output_tokens: 20 }
      }) + '\\n');
    `,
    'utf8'
  );

  const largePlainFlushScript = path.join(tempDir, 'mock-large-plain-plus-result.mjs');
  const longPlainAnswer = 'Long plain text segment. '.repeat(110);
  await fs.writeFile(
    largePlainFlushScript,
    `
      process.stdout.write(${JSON.stringify(longPlainAnswer)} + '\\n');
      setTimeout(() => {
        process.stdout.write(JSON.stringify({
          type: 'result',
          usage: { input_tokens: 100, output_tokens: 20 }
        }) + '\\n');
      }, 20);
    `,
    'utf8'
  );

  const resultWithTextScript = path.join(tempDir, 'mock-result-with-content.mjs');
  await fs.writeFile(
    resultWithTextScript,
    `
      process.stdout.write(JSON.stringify({
        type: 'result',
        content: 'Final JSON reply',
        usage: { input_tokens: 80, output_tokens: 12 }
      }));
    `,
    'utf8'
  );

  const resTrailing = await new CustomCliProvider({
    id: 'plain-result-newline',
    name: 'PlainResultNewline',
    command: `"${process.execPath}" "${trailingNewlineScript}"`,
  }).chat({ messages: [{ role: 'user', content: 'Hi' }] });
  assert.ok(resTrailing.content.includes('Plain answer from CLI.'));

  const resNoNewline = await new CustomCliProvider({
    id: 'plain-result-no-newline',
    name: 'PlainResultNoNewline',
    command: `"${process.execPath}" "${noNewlineScript}"`,
  }).chat({ messages: [{ role: 'user', content: 'Hi' }] });
  assert.ok(resNoNewline.content.includes('Plain answer without trailing newline.'));

  const resBareUsage = await new CustomCliProvider({
    id: 'plain-bare-usage',
    name: 'PlainBareUsage',
    command: `"${process.execPath}" "${bareUsageScript}"`,
  }).chat({ messages: [{ role: 'user', content: 'Hi' }] });
  assert.ok(resBareUsage.content.includes('Plain answer before bare usage.'));

  const resLarge = await new CustomCliProvider({
    id: 'large-plain-result',
    name: 'LargePlainResult',
    command: `"${process.execPath}" "${largePlainFlushScript}"`,
  }).chat({ messages: [{ role: 'user', content: 'Hi' }] });
  assert.ok(resLarge.content.includes(longPlainAnswer.trim()));

  const resJsonText = await new CustomCliProvider({
    id: 'result-with-content',
    name: 'ResultWithContent',
    command: `"${process.execPath}" "${resultWithTextScript}"`,
  }).chat({ messages: [{ role: 'user', content: 'Hi' }] });
  assert.strictEqual(resJsonText.content, 'Final JSON reply');
  assert.strictEqual(resJsonText.metadata?.tokens_in, 80);
  assert.strictEqual(resJsonText.metadata?.tokens_out, 12);
});

test('extractErrorFromJsonLine ignores non-error events and sanitizes error details', () => {
  assert.strictEqual(extractErrorFromJsonLine(null), null);
  assert.strictEqual(extractErrorFromJsonLine('error'), null);
  assert.strictEqual(extractErrorFromJsonLine({ type: 'init', model: 'claude-sonnet-4-6' }), null);
  assert.strictEqual(extractErrorFromJsonLine({ type: 'assistant', message: 'ok' }), null);
  assert.strictEqual(extractErrorFromJsonLine({ type: 'result', status: 'success' }), null);
  assert.strictEqual(extractErrorFromJsonLine({ type: 'tool_result', is_error: true, content: 'tool failed' }), null);

  const authErr = extractErrorFromJsonLine({
    type: 'error',
    error: { message: 'Authorization Bearer sk-secret-token failed\n\x1b[31m api_key=topsecret123456' },
  });
  assert.ok(authErr);
  assert.strictEqual(authErr.message.includes('sk-secret-token'), false);
  assert.strictEqual(authErr.message.includes('topsecret123456'), false);
  assert.strictEqual(authErr.message.includes('\x1b['), false);
  assert.strictEqual(authErr.message.includes('\n'), false);
  assert.match(authErr.message, /\[REDACTED\]/);

  const quotedAuthCases = [
    { input: 'Authorization: "Basic dXNlcjpwYXNz"', secret: 'dXNlcjpwYXNz' },
    { input: "Authorization: 'Token tok-secret-42'", secret: 'tok-secret-42' },
    { input: 'Authorization: "Bearer shorttok"', secret: 'shorttok' },
    { input: 'Proxy-Authorization="Token proxy-secret-99"', secret: 'proxy-secret-99' },
    { input: '{"Authorization": "Token json-tok-77"}', secret: 'json-tok-77' },
  ];
  for (const { input, secret } of quotedAuthCases) {
    const res = extractErrorFromJsonLine({ type: 'error', error: { message: input } });
    assert.ok(res);
    assert.strictEqual(res.message.includes(secret), false, `Secret leaked for input: ${input} -> ${res.message}`);
    assert.match(res.message, /\[REDACTED\]/);
  }

  const quotedKeyCases = [
    { input: '{"api_key":"quotedsecret123456","status":401}', secret: 'quotedsecret123456' },
    { input: '{"api_key": "spacedsecret123"}', secret: 'spacedsecret123' },
    { input: "{'access_token': 'singlesecret99'}", secret: 'singlesecret99' },
    { input: '\\"api_key\\":\\"escapedsecret77\\"', secret: 'escapedsecret77' },
  ];
  for (const { input, secret } of quotedKeyCases) {
    const res = extractErrorFromJsonLine({ type: 'error', error: { message: input } });
    assert.ok(res);
    assert.strictEqual(res.message.includes(secret), false, `Secret leaked for input: ${input} -> ${res.message}`);
    assert.match(res.message, /\[REDACTED\]/);
  }

  assert.deepStrictEqual(extractErrorFromJsonLine({ type: 'error' }), { message: '' });
});

test('CustomCliProvider.chat rejects with sanitized error when JSONL stream emits an error event on exit 0', async () => {
  const errScript = path.join(tempDir, 'mock-jsonl-error.mjs');
  await fs.writeFile(
    errScript,
    `
      process.stdout.write(JSON.stringify({ type: 'init', model: 'claude-sonnet-4-6' }) + '\\n');
      process.stdout.write(JSON.stringify({
        type: 'error',
        error: { message: 'Authorization Bearer sk-secret-token failed\\n\\x1b[31m' }
      }) + '\\n');
    `,
    'utf8'
  );

  const deltas = [];
  const traces = [];
  await assert.rejects(
    () =>
      new CustomCliProvider({
        id: 'jsonl-error',
        name: 'BobShell',
        command: `"${process.execPath}" "${errScript}"`,
      }).chat({
        messages: [{ role: 'user', content: 'Hi' }],
        onDelta: (chunk) => deltas.push(chunk),
        onTrace: (msg) => traces.push(msg),
      }),
    (err) => {
      assert.match(err.message, /Custom CLI BobShell stream error:/);
      assert.strictEqual(err.message.includes('sk-secret-token'), false);
      assert.strictEqual(err.message.includes('\x1b['), false);
      assert.match(err.message, /\[REDACTED\]/);
      return true;
    }
  );
  assert.deepStrictEqual(deltas, []);
  assert.ok(traces.includes('BobShell: stream error'));

  // Partial assistant text followed by an empty { type: 'error' } still rejects without detail
  const emptyErrScript = path.join(tempDir, 'mock-jsonl-empty-error.mjs');
  await fs.writeFile(
    emptyErrScript,
    `
      process.stdout.write(JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: 'Partial ' } }) + '\\n');
      process.stdout.write(JSON.stringify({ type: 'error' }) + '\\n');
    `,
    'utf8'
  );

  await assert.rejects(
    () =>
      new CustomCliProvider({
        id: 'jsonl-empty-error',
        name: 'BobShell',
        command: `"${process.execPath}" "${emptyErrScript}"`,
      }).chat({ messages: [{ role: 'user', content: 'Hi' }] }),
    (err) => {
      assert.strictEqual(err.message, 'Custom CLI BobShell stream error');
      return true;
    }
  );

  // Single-line error without trailing newline
  const singleLineErrScript = path.join(tempDir, 'mock-jsonl-single-error.mjs');
  await fs.writeFile(
    singleLineErrScript,
    `
      process.stdout.write(JSON.stringify({ type: 'error', message: 'Rate limit exceeded' }));
    `,
    'utf8'
  );

  const singleDeltas = [];
  await assert.rejects(
    () =>
      new CustomCliProvider({
        id: 'jsonl-single-error',
        name: 'BobShell',
        command: `"${process.execPath}" "${singleLineErrScript}"`,
      }).chat({
        messages: [{ role: 'user', content: 'Hi' }],
        onDelta: (chunk) => singleDeltas.push(chunk),
      }),
    (err) => {
      assert.strictEqual(err.message, 'Custom CLI BobShell stream error: Rate limit exceeded');
      return true;
    }
  );
  assert.deepStrictEqual(singleDeltas, []);

  // Normal JSONL run with tool_result is_error: true (non-fatal) still succeeds
  const toolErrRecoverScript = path.join(tempDir, 'mock-jsonl-tool-error-ok.mjs');
  await fs.writeFile(
    toolErrRecoverScript,
    `
      process.stdout.write(JSON.stringify({ type: 'init', model: 'claude-sonnet-4-6' }) + '\\n');
      process.stdout.write(JSON.stringify({ type: 'tool_result', tool_name: 'read_file', is_error: true, content: 'not found' }) + '\\n');
      process.stdout.write(JSON.stringify({ type: 'message', role: 'assistant', content: 'Recovered cleanly.' }) + '\\n');
    `,
    'utf8'
  );

  const okRes = await new CustomCliProvider({
    id: 'jsonl-tool-err-ok',
    name: 'BobShell',
    command: `"${process.execPath}" "${toolErrRecoverScript}"`,
  }).chat({ messages: [{ role: 'user', content: 'Hi' }] });
  assert.strictEqual(okRes.content, 'Recovered cleanly.');

  // Quoted credential key and quoted Authorization schemes in JSONL stream error do not leak
  const quotedErrScript = path.join(tempDir, 'mock-jsonl-quoted-error.mjs');
  await fs.writeFile(
    quotedErrScript,
    `
      process.stdout.write(JSON.stringify({
        type: 'error',
        error: {
          message: 'Request failed: {"api_key": "quoted-stream-secret-99"} Authorization: "Basic dXNlcjpwYXNz" Authorization: "Token stream-tok-77"'
        }
      }) + '\\n');
    `,
    'utf8'
  );

  const quotedDeltas = [];
  const quotedTraces = [];
  await assert.rejects(
    () =>
      new CustomCliProvider({
        id: 'jsonl-quoted-error',
        name: 'BobShell',
        command: `"${process.execPath}" "${quotedErrScript}"`,
      }).chat({
        messages: [{ role: 'user', content: 'Hi' }],
        onDelta: (chunk) => quotedDeltas.push(chunk),
        onTrace: (msg) => quotedTraces.push(msg),
      }),
    (err) => {
      assert.match(err.message, /Custom CLI BobShell stream error:/);
      assert.match(err.message, /\[REDACTED\]/);
      assert.strictEqual(err.message.includes('quoted-stream-secret-99'), false);
      assert.strictEqual(err.message.includes('dXNlcjpwYXNz'), false);
      assert.strictEqual(err.message.includes('stream-tok-77'), false);
      return true;
    }
  );
  assert.deepStrictEqual(quotedDeltas, []);
  const joinedQuotedTraces = quotedTraces.join('\n');
  assert.strictEqual(joinedQuotedTraces.includes('quoted-stream-secret-99'), false);
  assert.strictEqual(joinedQuotedTraces.includes('dXNlcjpwYXNz'), false);
  assert.strictEqual(joinedQuotedTraces.includes('stream-tok-77'), false);
});
