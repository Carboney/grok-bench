# GrokBench

**Open-source xAI Grok API Workbench, SSE Reasoning Stream Inspector & Live SDK Exporter.**

GrokBench is a zero-build, zero-backend static web application designed to run directly on GitHub Pages. Connect your own xAI API key (`XAI_API_KEY`) for direct browser-to-xAI inference against `https://api.x.ai/v1/chat/completions`, or explore the full streaming workbench immediately in **Demo Sandbox** mode.

## Features

- **Direct xAI API Integration (BYOK)** — Calls `GET /v1/models` to verify credentials and discover live models, and streams `POST /v1/chat/completions` over SSE (`text/event-stream`) with `AbortController` cancellation.
- **Reasoning Trace Inspector** — Parses and streams `delta.reasoning_content` into collapsible native `<details>` traces alongside live TTFT, throughput (`tok/s`), and session token telemetry.
- **Live SDK & cURL Exporter** — Generates synchronized `cURL`, TypeScript (`openai` SDK), Python (`openai` + `httpx`), and xAI Deferred Completion (`GET /v1/chat/deferred-completion/{id}`) code matching your exact parameters and latest prompt.
- **Engineering Blueprints** — Curated presets for atomic code audits, SSE stream parsers, strict `json_object` telemetry extraction, and agentic tool schemas.
- **Zero-Server Key Hygiene** — API keys stay exclusively in your browser (`sessionStorage` by default, or optional `localStorage`) and are sent directly to your configured xAI Base URL.
- **Modern Web Platform Architecture** — Native `<dialog>` modals, `color-scheme` + `light-dark()` OKLCH themes, `field-sizing: content` auto-growing inputs, IME-safe `Enter` submission, Invoker Command (`--copy`) copy buttons with fallbacks, `popover="manual"` notifications, and XSS-safe DOM-based Markdown rendering.

## Local Development

No build step or Node.js runtime is required. Serve the repository root with any static HTTP server:

```bash
python3 -m http.server 8080
```

Then open `http://localhost:8080`.

## Deploying to GitHub Pages

This repository includes `.github/workflows/pages.yml`, which automatically publishes the static site via GitHub Actions whenever commits are pushed to `main`.

1. Push the repository to GitHub.
2. In **Settings → Pages**, set **Source** to **GitHub Actions** (or deploy directly from the `main` branch root).
