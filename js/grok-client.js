/**
 * Real xAI Grok API client (OpenAI-compatible /v1/chat/completions + /v1/models)
 * with SSE streaming (including delta.reasoning_content) and Sandbox Mode fallback.
 */

export async function testXaiConnection({ apiKey, baseUrl }) {
  const cleanBase = (baseUrl || 'https://api.x.ai/v1').replace(/\/+$/, '');
  if (!apiKey || !apiKey.trim()) {
    throw new Error('Enter an xAI API key before testing the connection.');
  }

  let response;
  try {
    response = await fetch(`${cleanBase}/models`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${apiKey.trim()}`,
      },
    });
  } catch (err) {
    throw new Error(
      `Network or CORS error reaching ${cleanBase}/models. If your browser blocks direct cross-origin requests, point Base URL at a lightweight proxy.`
    );
  }

  if (!response.ok) {
    const bodyText = await response.text().catch(() => '');
    let detail = response.statusText || `HTTP ${response.status}`;
    try {
      const parsed = JSON.parse(bodyText);
      detail = parsed?.error?.message || parsed?.error || detail;
    } catch {
      if (bodyText) detail = bodyText.slice(0, 140);
    }
    throw new Error(`xAI API returned ${response.status}: ${detail}`);
  }

  const data = await response.json();
  const models = Array.isArray(data?.data)
    ? data.data.map((m) => m.id).filter(Boolean).sort()
    : [];

  return {
    ok: true,
    models,
    endpoint: cleanBase,
  };
}

export async function streamGrokCompletion({
  apiKey,
  baseUrl,
  model,
  messages,
  temperature,
  maxTokens,
  stream,
  jsonMode,
  showReasoning,
  signal,
  onReasoningDelta,
  onContentDelta,
}) {
  const startTime = performance.now();

  if (apiKey && apiKey.trim()) {
    return runLiveXaiRequest({
      apiKey: apiKey.trim(),
      baseUrl,
      model,
      messages,
      temperature,
      maxTokens,
      stream,
      jsonMode,
      signal,
      startTime,
      onReasoningDelta,
      onContentDelta,
    });
  }

  return runSandboxStream({
    model,
    messages,
    jsonMode,
    showReasoning,
    stream,
    signal,
    startTime,
    onReasoningDelta,
    onContentDelta,
  });
}

async function runLiveXaiRequest({
  apiKey,
  baseUrl,
  model,
  messages,
  temperature,
  maxTokens,
  stream,
  jsonMode,
  signal,
  startTime,
  onReasoningDelta,
  onContentDelta,
}) {
  const cleanBase = (baseUrl || 'https://api.x.ai/v1').replace(/\/+$/, '');
  const body = {
    model,
    messages,
    temperature: Number(temperature),
    max_tokens: Number(maxTokens),
    stream: Boolean(stream),
  };

  if (jsonMode) {
    body.response_format = { type: 'json_object' };
  }

  let response;
  try {
    response = await fetch(`${cleanBase}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal,
    });
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    throw new Error(
      `Failed to connect to ${cleanBase}/chat/completions (${err.message}). Verify network connectivity or CORS gateway settings.`
    );
  }

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    let msg = `HTTP ${response.status}`;
    try {
      const parsed = JSON.parse(errText);
      msg = parsed?.error?.message || parsed?.error || msg;
    } catch {
      if (errText) msg = errText.slice(0, 180);
    }
    throw new Error(`xAI API error: ${msg}`);
  }

  let ttftMs = null;
  let fullContent = '';
  let fullReasoning = '';
  let usage = null;

  if (!stream) {
    const data = await response.json();
    ttftMs = Math.round(performance.now() - startTime);
    const msg = data?.choices?.[0]?.message || {};
    fullReasoning = msg.reasoning_content || '';
    fullContent = msg.content || '';
    usage = data?.usage || null;
    if (fullReasoning) onReasoningDelta?.(fullReasoning);
    if (fullContent) onContentDelta?.(fullContent);
  } else {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line || !line.startsWith('data:')) continue;
        const dataStr = line.slice(5).trim();
        if (dataStr === '[DONE]') continue;

        let parsed;
        try {
          parsed = JSON.parse(dataStr);
        } catch {
          continue;
        }

        if (parsed.usage) usage = parsed.usage;

        const delta = parsed?.choices?.[0]?.delta;
        if (!delta) continue;

        if (delta.reasoning_content) {
          if (ttftMs === null) ttftMs = Math.round(performance.now() - startTime);
          fullReasoning += delta.reasoning_content;
          onReasoningDelta?.(delta.reasoning_content);
        }
        if (delta.content) {
          if (ttftMs === null) ttftMs = Math.round(performance.now() - startTime);
          fullContent += delta.content;
          onContentDelta?.(delta.content);
        }
      }
    }
  }

  const totalMs = Math.max(1, performance.now() - startTime);
  const completionTokens =
    usage?.completion_tokens ?? Math.max(1, Math.round((fullContent.length + fullReasoning.length) / 4));
  const promptTokens =
    usage?.prompt_tokens ??
    Math.round(messages.reduce((sum, m) => sum + (m.content?.length || 0), 0) / 4);

  return {
    mode: 'live',
    model,
    content: fullContent,
    reasoning: fullReasoning,
    ttftMs: ttftMs ?? Math.round(totalMs),
    totalMs: Math.round(totalMs),
    tps: Number(((completionTokens / totalMs) * 1000).toFixed(1)),
    tokens: {
      prompt: promptTokens,
      completion: completionTokens,
      total: usage?.total_tokens ?? promptTokens + completionTokens,
    },
  };
}

/* ==========================================================================
   Deterministic Interactive Sandbox Engine (clearly badged as SANDBOX mode)
   ========================================================================== */

function pickSandboxResponse(userText, { jsonMode, model }) {
  const lower = userText.toLowerCase();

  if (jsonMode || lower.includes('incident telemetry') || lower.includes('504 timeout')) {
    return {
      reasoning:
        '1. Constraint check: response_format is json_object — output must be strictly parseable JSON.\n2. Parsing log tokens: timestamp=2026-12-05T14:12:08Z, level=ERROR, service=edge-gateway, status=504, route=POST /v1/chat/completions, p99=14.2s, pool_exhausted=true.\n3. Classifying severity as SEV-2 (upstream pool exhaustion causing user-visible 504s in us-west-2).',
      content: `\`\`\`json
{
  "service": "edge-gateway",
  "severity": "SEV-2",
  "region": "us-west-2",
  "root_cause": "Upstream connection pool exhaustion causing 504 gateway timeouts (p99=14.2s)",
  "affected_endpoints": [
    "POST /v1/chat/completions"
  ],
  "recommended_mitigation": [
    "Increase upstream keep-alive connection pool limit and enable adaptive circuit breaking",
    "Route excess /v1/chat/completions traffic to secondary healthy region",
    "Emit queue-depth alerts before pool saturation reaches 85%"
  ]
}
\`\`\``,
    };
  }

  if (lower.includes('redis') || lower.includes('token-bucket') || lower.includes('rate limiter')) {
    return {
      reasoning:
        '1. Inspecting GET -> compute -> SET flow across concurrent Node.js workers.\n2. Race condition: classic check-then-act lost update. Two simultaneous requests read tokens=1, both decrement to 0, and both allow traffic past the burst cap.\n3. Solution: move refill + decrement + TTL into a single Redis Lua script (EVALSHA) executed atomically on the Redis event loop using server TIME.',
      content: `## Race Condition Diagnosis

A split \`GET\` → compute → \`SET\` sequence in Node.js creates a **check-then-act lost update**: two concurrent requests can observe the same token count (e.g. \`1\`), both pass the check, and overwrite each other's state—exceeding your rate limit under bursts.

## Atomic Redis Lua Fix

Execute refill and token consumption inside one atomic Lua script using Redis server time:

\`\`\`lua
-- KEYS[1] = bucket key
-- ARGV[1] = capacity, ARGV[2] = refill_per_sec, ARGV[3] = cost
local capacity = tonumber(ARGV[1])
local rate = tonumber(ARGV[2])
local cost = tonumber(ARGV[3])

local now_parts = redis.call("TIME")
local now = tonumber(now_parts[1]) + (tonumber(now_parts[2]) / 1000000)

local state = redis.call("HMGET", KEYS[1], "tokens", "ts")
local tokens = tonumber(state[1]) or capacity
local last_ts = tonumber(state[2]) or now

local elapsed = math.max(0, now - last_ts)
tokens = math.min(capacity, tokens + elapsed * rate)

if tokens < cost then
  return {0, tokens}
end

tokens = tokens - cost
redis.call("HMSET", KEYS[1], "tokens", tokens, "ts", now)
redis.call("EXPIRE", KEYS[1], math.ceil(capacity / rate) * 2)
return {1, tokens}
\`\`\`

### Production Notes
- Preload with \`SCRIPT LOAD\` and call via \`EVALSHA\` to avoid sending script text on every request.
- Use \`redis.call("TIME")\` instead of client clocks to prevent cross-host clock skew.`,
    };
  }

  if (lower.includes('sse') || lower.includes('stream parser') || lower.includes('reasoning_content')) {
    return {
      reasoning:
        '1. HTTP chunks from fetch().body rarely align with SSE newline boundaries.\n2. Maintain a persistent UTF-8 TextDecoder({ stream: true }) and carry incomplete trailing lines across reads.\n3. Parse data: frames, stop cleanly on [DONE], and surface both delta.reasoning_content and delta.content.',
      content: `## Zero-Dependency xAI Grok SSE Stream Parser

Handles split TCP frames, CRLF/LF delimiters, and both \`reasoning_content\` and \`content\` deltas:

\`\`\`typescript
export interface GrokDelta {
  content?: string;
  reasoning_content?: string;
}

export async function* parseGrokSSE(
  stream: ReadableStream<Uint8Array>
): AsyncGenerator<GrokDelta> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\\r?\\n/);
      buffer = lines.pop() ?? "";

      for (const raw of lines) {
        const line = raw.trim();
        if (!line.startsWith("data:")) continue;

        const payload = line.slice(5).trim();
        if (payload === "[DONE]") return;

        const chunk = JSON.parse(payload);
        const delta = chunk.choices?.[0]?.delta as GrokDelta | undefined;
        if (delta?.reasoning_content || delta?.content) {
          yield delta;
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}
\`\`\`

- Pass an \`AbortController.signal\` into \`fetch()\` so users can cancel mid-stream without leaking sockets.`,
    };
  }

  if (lower.includes('tool') || lower.includes('schema') || lower.includes('apply_patch')) {
    return {
      reasoning:
        '1. Designing least-privilege JSON Schemas for search_codebase and apply_patch.\n2. Enforce additionalProperties: false, explicit required arrays, and bounded regex/line limits so Grok tool calls stay deterministic and auditable.',
      content: `## Strict Grok Agent Tool Definitions

\`\`\`json
[
  {
    "type": "function",
    "function": {
      "name": "search_codebase",
      "description": "Search workspace source files using a literal or regex pattern.",
      "parameters": {
        "type": "object",
        "additionalProperties": false,
        "required": ["query"],
        "properties": {
          "query": { "type": "string", "minLength": 1, "maxLength": 200 },
          "glob": { "type": "string", "description": "Optional file filter, e.g. src/**/*.ts" },
          "max_results": { "type": "integer", "minimum": 1, "maximum": 50, "default": 20 }
        }
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "apply_patch",
      "description": "Apply a verified unified diff patch to a single workspace file.",
      "parameters": {
        "type": "object",
        "additionalProperties": false,
        "required": ["path", "unified_diff", "dry_run"],
        "properties": {
          "path": { "type": "string", "description": "Workspace-relative path without '..' segments" },
          "unified_diff": { "type": "string", "minLength": 10 },
          "dry_run": { "type": "boolean", "description": "Validate patch cleanly before writing" }
        }
      }
    }
  }
]
\`\`\`

### Guardrails
- Always validate \`path\` resolves inside the repository root before applying diffs.
- Run \`dry_run: true\` first on automated retries to prevent partial file corruption.`,
    };
  }

  return {
    reasoning: `1. Active mode: Sandbox Preview (no XAI_API_KEY configured yet).\n2. Target profile: model=${model}, endpoint=https://api.x.ai/v1/chat/completions.\n3. Generating structured preview response and updating live SDK & cURL exporter with your prompt.`,
    content: `### Sandbox Preview (\`${model}\`)

Your prompt is ready for **xAI Grok** inference:

> ${userText.slice(0, 220)}${userText.length > 220 ? '…' : ''}

To execute this prompt against live **xAI** servers:
1. Click **API Key** in the top bar and paste your \`xai-...\` key from \`console.x.ai\`.
2. Hit **Test Connection** to verify \`GET /v1/models\` and load your account's live model list.
3. Or open the **SDK & cURL** tab above to copy the exact \`curl\`, TypeScript, or Python code pre-filled with this prompt.

\`\`\`ts
// Direct browser fetch used by GrokBench in Live Mode
const res = await fetch("https://api.x.ai/v1/chat/completions", {
  method: "POST",
  headers: {
    "Authorization": \`Bearer \${apiKey}\`,
    "Content-Type": "application/json"
  },
  body: JSON.stringify({ model: "${model}", stream: true, messages })
});
\`\`\``,
  };
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const id = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(id);
        reject(new DOMException('Aborted', 'AbortError'));
      },
      { once: true }
    );
  });
}

async function runSandboxStream({
  model,
  messages,
  jsonMode,
  showReasoning,
  stream,
  signal,
  startTime,
  onReasoningDelta,
  onContentDelta,
}) {
  const lastUser = [...messages].reverse().find((m) => m.role === 'user')?.content || '';
  const sample = pickSandboxResponse(lastUser, { jsonMode, model });

  await sleep(140, signal);
  const ttftMs = Math.round(performance.now() - startTime);

  if (!stream) {
    if (showReasoning && sample.reasoning) onReasoningDelta?.(sample.reasoning);
    onContentDelta?.(sample.content);
  } else {
    if (showReasoning && sample.reasoning) {
      const rChunks = sample.reasoning.match(/.{1,18}/gs) || [];
      for (const chunk of rChunks) {
        onReasoningDelta?.(chunk);
        await sleep(16, signal);
      }
    }

    const cChunks = sample.content.match(/.{1,16}/gs) || [];
    for (const chunk of cChunks) {
      onContentDelta?.(chunk);
      await sleep(14, signal);
    }
  }

  const totalMs = Math.max(1, performance.now() - startTime);
  const completionTokens = Math.max(
    1,
    Math.round((sample.content.length + (showReasoning ? sample.reasoning.length : 0)) / 4)
  );
  const promptTokens = Math.max(
    1,
    Math.round(messages.reduce((sum, m) => sum + (m.content?.length || 0), 0) / 4)
  );

  return {
    mode: 'sandbox',
    model,
    content: sample.content,
    reasoning: showReasoning ? sample.reasoning : '',
    ttftMs,
    totalMs: Math.round(totalMs),
    tps: Number(((completionTokens / totalMs) * 1000).toFixed(1)),
    tokens: {
      prompt: promptTokens,
      completion: completionTokens,
      total: promptTokens + completionTokens,
    },
  };
}
