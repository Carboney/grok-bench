/**
 * Curated Grok developer blueprints, starter prompts, and live xAI SDK exporters.
 */

export const DEFAULT_SYSTEM_PROMPT =
  'You are Grok, a concise, first-principles systems engineer. Prefer concrete code, explicit edge cases, and crisp markdown structure.';

export const STARTER_PROMPTS = {
  'rate-limiter': {
    prompt:
      'Audit a Redis token-bucket rate limiter that reads tokens with GET, computes refill in Node.js, and writes back with SET. Identify the race condition and provide an atomic Redis Lua script fix.',
    jsonMode: false,
  },
  'sse-parser': {
    prompt:
      'Write a zero-dependency TypeScript SSE stream parser for xAI Grok /v1/chat/completions that safely handles chunk boundaries and extracts both delta.reasoning_content and delta.content.',
    jsonMode: false,
  },
  'json-incident': {
    prompt:
      'Extract structured JSON telemetry (service, severity, root_cause, affected_endpoints, recommended_mitigation) from this log:\n2026-12-05T14:12:08Z ERROR edge-gateway upstream 504 timeout on POST /v1/chat/completions (p99=14.2s, pool_exhausted=true, region=us-west-2)',
    jsonMode: true,
  },
  'tool-schema': {
    prompt:
      'Design a strict OpenAI-compatible tool-calling schema for a Grok coding agent with two tools: search_codebase and apply_patch, including safety constraints.',
    jsonMode: false,
  },
};

export const BLUEPRINTS = [
  {
    id: 'code-patcher',
    tag: 'Systems & Code',
    title: 'Atomic Code Auditor & Patcher',
    description:
      'Low-temperature reasoning profile tuned for concurrency bugs, race conditions, and minimal production diffs.',
    model: 'grok-4',
    temperature: 0.2,
    maxTokens: 2048,
    jsonMode: false,
    systemPrompt:
      'You are Grok, a principal systems engineer. Identify the exact failure mode first, state invariant assumptions, and provide an atomic, drop-in fix.',
    starterPrompt: STARTER_PROMPTS['rate-limiter'].prompt,
  },
  {
    id: 'sse-sdk',
    tag: 'xAI Integration',
    title: 'Grok Streaming Client Architect',
    description:
      'Builds resilient TypeScript/Fetch streaming clients for api.x.ai/v1 with reasoning_content support and AbortController.',
    model: 'grok-4-fast',
    temperature: 0.3,
    maxTokens: 2048,
    jsonMode: false,
    systemPrompt:
      'You are an xAI SDK architect. Produce dependency-free, strictly typed TypeScript using Web Streams, AbortSignal, and explicit error handling.',
    starterPrompt: STARTER_PROMPTS['sse-parser'].prompt,
  },
  {
    id: 'json-extractor',
    tag: 'Structured Output',
    title: 'Incident Telemetry JSON Extractor',
    description:
      'Enforces response_format: { type: "json_object" } for deterministic observability & triage pipelines.',
    model: 'grok-3-mini',
    temperature: 0.0,
    maxTokens: 1024,
    jsonMode: true,
    systemPrompt:
      'You are a strict incident triage extractor. Always return valid JSON only with keys: service, severity, root_cause, affected_endpoints, recommended_mitigation.',
    starterPrompt: STARTER_PROMPTS['json-incident'].prompt,
  },
  {
    id: 'agent-tools',
    tag: 'Agentic Workflows',
    title: 'Multi-Tool Agent Schema Designer',
    description:
      'Crafts strict JSON Schema tool definitions for autonomous coding agents and sandboxed execution loops.',
    model: 'grok-4',
    temperature: 0.35,
    maxTokens: 2048,
    jsonMode: false,
    systemPrompt:
      'You design production agent tool schemas for Grok models. Enforce least-privilege arguments, explicit enums, and unambiguous parameter descriptions.',
    starterPrompt: STARTER_PROMPTS['tool-schema'].prompt,
  },
];

export function buildSdkSnippet({
  lang,
  baseUrl,
  model,
  systemPrompt,
  temperature,
  maxTokens,
  stream,
  jsonMode,
  userPrompt,
}) {
  const cleanBase = (baseUrl || 'https://api.x.ai/v1').replace(/\/+$/, '');
  const promptText =
    userPrompt || 'Explain how to stream reasoning_content from the xAI Grok API.';

  const payload = {
    model,
    temperature: Number(temperature),
    max_tokens: Number(maxTokens),
    stream: Boolean(stream),
    ...(jsonMode ? { response_format: { type: 'json_object' } } : {}),
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: promptText },
    ],
  };

  if (lang === 'curl') {
    return {
      filename: 'grok-request.sh',
      code: `curl ${cleanBase}/chat/completions \\\n  -H "Authorization: Bearer $XAI_API_KEY" \\\n  -H "Content-Type: application/json" \\\n  -d '${JSON.stringify(payload, null, 2).replace(/'/g, "'\\''")}'`,
    };
  }

  if (lang === 'typescript') {
    const respFmt = jsonMode
      ? `\n  response_format: { type: "json_object" },`
      : '';
    return {
      filename: 'grok-client.ts',
      code: `import OpenAI from "openai";

const client = new OpenAI({
  apiKey: process.env.XAI_API_KEY,
  baseURL: ${JSON.stringify(cleanBase)},
});

const stream = await client.chat.completions.create({
  model: ${JSON.stringify(model)},
  temperature: ${Number(temperature)},
  max_tokens: ${Number(maxTokens)},
  stream: ${Boolean(stream)},${respFmt}
  messages: [
    { role: "system", content: ${JSON.stringify(systemPrompt)} },
    { role: "user", content: ${JSON.stringify(promptText)} },
  ],
});

${
  stream
    ? `for await (const chunk of stream) {
  const delta = chunk.choices[0]?.delta as {
    content?: string;
    reasoning_content?: string;
  };
  if (delta?.reasoning_content) process.stderr.write(delta.reasoning_content);
  if (delta?.content) process.stdout.write(delta.content);
}`
    : `console.log(stream.choices[0]?.message?.content);`
}`,
    };
  }

  if (lang === 'python') {
    const respFmt = jsonMode
      ? `\n    response_format={"type": "json_object"},`
      : '';
    return {
      filename: 'grok_client.py',
      code: `import os
import httpx
from openai import OpenAI

client = OpenAI(
    api_key=os.environ["XAI_API_KEY"],
    base_url=${JSON.stringify(cleanBase)},
    timeout=httpx.Timeout(3600.0),
)

response = client.chat.completions.create(
    model=${JSON.stringify(model)},
    temperature=${Number(temperature)},
    max_tokens=${Number(maxTokens)},
    stream=${stream ? 'True' : 'False'},${respFmt}
    messages=[
        {"role": "system", "content": ${JSON.stringify(systemPrompt)}},
        {"role": "user", "content": ${JSON.stringify(promptText)}},
    ],
)

${
  stream
    ? `for chunk in response:
    delta = chunk.choices[0].delta
    if getattr(delta, "reasoning_content", None):
        print(delta.reasoning_content, end="", flush=True)
    if delta.content:
        print(delta.content, end="", flush=True)`
    : `print(response.choices[0].message.content)`
}`,
    };
  }

  // Deferred completion snippet
  return {
    filename: 'grok-deferred.sh',
    code: `# 1. Submit a deferred reasoning job to xAI
REQUEST_ID=$(curl -sS ${cleanBase}/chat/completions \\
  -H "Authorization: Bearer $XAI_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '${JSON.stringify(
    {
      model,
      deferred: true,
      temperature: Number(temperature),
      max_tokens: Number(maxTokens),
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: promptText },
      ],
    },
    null,
    2
  ).replace(/'/g, "'\\''")}' | jq -r '.request_id')

# 2. Poll asynchronously (retrievable for up to 24 hours)
curl -sS "${cleanBase}/chat/deferred-completion/$REQUEST_ID" \\
  -H "Authorization: Bearer $XAI_API_KEY"`,
  };
}
