import { renderMarkdownToElement } from './markdown.js';
import {
  BLUEPRINTS,
  DEFAULT_SYSTEM_PROMPT,
  STARTER_PROMPTS,
  buildSdkSnippet,
} from './templates.js';
import { streamGrokCompletion, testXaiConnection } from './grok-client.js';

const STORAGE_KEYS = {
  theme: 'grokbench.theme',
  apiKey: 'grokbench.apiKey',
  baseUrl: 'grokbench.baseUrl',
  storageMode: 'grokbench.storageMode',
};

const state = {
  apiKey: '',
  baseUrl: 'https://api.x.ai/v1',
  storageMode: 'session',
  sdkLang: 'curl',
  messages: [], // { role: 'user'|'assistant', content: string, reasoning?: string }
  isStreaming: false,
  abortController: null,
  sessionTokens: 0,
  requestCount: 0,
};

const dom = {
  html: document.documentElement,
  themeMeta: document.querySelector('meta[name="theme-color"]'),
  themeToggleBtn: document.getElementById('theme-toggle-btn'),
  railToggleBtn: document.getElementById('rail-toggle-btn'),
  configRail: document.getElementById('config-rail'),

  // Tabs
  tabButtons: Array.from(document.querySelectorAll('[role="tab"]')),
  tabPanels: Array.from(document.querySelectorAll('[role="tabpanel"]')),

  // Connection & Modal
  statusDot: document.querySelector('#connection-status-btn .status-dot'),
  statusLabel: document.getElementById('connection-status-label'),
  telemetryModeBadge: document.getElementById('telemetry-mode-badge'),
  composerModeHint: document.getElementById('composer-mode-hint'),
  apiModal: document.getElementById('api-modal'),
  apiConfigForm: document.getElementById('api-config-form'),
  apiKeyInput: document.getElementById('api-key-input'),
  apiBaseUrlInput: document.getElementById('api-base-url'),
  toggleKeyVisibilityBtn: document.getElementById('toggle-key-visibility'),
  testConnectionBtn: document.getElementById('test-connection-btn'),
  clearKeyBtn: document.getElementById('clear-key-btn'),
  verifyBanner: document.getElementById('verify-banner'),

  // Controls
  modelSelect: document.getElementById('model-select'),
  customModelGroup: document.getElementById('custom-model-group'),
  customModelInput: document.getElementById('custom-model-input'),
  systemPrompt: document.getElementById('system-prompt'),
  resetSystemBtn: document.getElementById('reset-system-btn'),
  temperatureRange: document.getElementById('temperature-range'),
  temperatureValue: document.getElementById('temperature-value'),
  maxTokensRange: document.getElementById('max-tokens-range'),
  maxTokensValue: document.getElementById('max-tokens-value'),
  streamToggle: document.getElementById('stream-toggle'),
  reasoningToggle: document.getElementById('reasoning-toggle'),
  jsonToggle: document.getElementById('json-toggle'),

  // Telemetry
  metricTtft: document.getElementById('metric-ttft'),
  metricTps: document.getElementById('metric-tps'),
  metricTokens: document.getElementById('metric-tokens'),
  metricRequests: document.getElementById('metric-requests'),

  // Workbench
  threadScroll: document.getElementById('thread-scroll'),
  emptyHero: document.getElementById('empty-hero'),
  messageList: document.getElementById('message-list'),
  chatForm: document.getElementById('chat-form'),
  chatInput: document.getElementById('chat-input'),
  sendBtn: document.getElementById('send-btn'),
  stopStreamBtn: document.getElementById('stop-stream-btn'),
  clearThreadBtn: document.getElementById('clear-thread-btn'),

  // SDK & Templates
  sdkLangButtons: Array.from(document.querySelectorAll('[data-sdk-lang]')),
  sdkFilename: document.getElementById('sdk-filename'),
  sdkCodeOutput: document.getElementById('sdk-code-output'),
  templateGrid: document.getElementById('template-grid'),
  toastRegion: document.getElementById('toast-region'),
};

/* ==========================================================================
   Initialization
   ========================================================================== */

function init() {
  loadPersistedConfig();
  initTheme();
  initInvokerCommandsAndFallbacks();
  initTabs();
  initParameterControls();
  initComposer();
  initApiModal();
  renderTemplates();
  refreshSdkSnippet();
  syncConnectionUI();
  initFieldSizingFallback();
}

function loadPersistedConfig() {
  const savedMode = localStorage.getItem(STORAGE_KEYS.storageMode) || 'session';
  state.storageMode = savedMode;
  state.baseUrl = localStorage.getItem(STORAGE_KEYS.baseUrl) || 'https://api.x.ai/v1';

  const keyFromSession = sessionStorage.getItem(STORAGE_KEYS.apiKey) || '';
  const keyFromLocal = localStorage.getItem(STORAGE_KEYS.apiKey) || '';
  state.apiKey = keyFromSession || keyFromLocal;

  dom.apiKeyInput.value = state.apiKey;
  dom.apiBaseUrlInput.value = state.baseUrl;
  const radio = dom.apiConfigForm.querySelector(
    `input[name="key-storage"][value="${state.storageMode}"]`
  );
  if (radio) radio.checked = true;
}

/* ==========================================================================
   Theme Management (color-scheme + light-dark)
   ========================================================================== */

function initTheme() {
  const stored = localStorage.getItem(STORAGE_KEYS.theme);
  const initial = stored || 'dark';
  applyTheme(initial);

  dom.themeToggleBtn.addEventListener('click', () => {
    const next = dom.html.dataset.theme === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    localStorage.setItem(STORAGE_KEYS.theme, next);
  });
}

function applyTheme(theme) {
  dom.html.dataset.theme = theme;
  dom.themeToggleBtn.setAttribute(
    'aria-label',
    theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'
  );
  if (dom.themeMeta) {
    dom.themeMeta.setAttribute('content', theme === 'dark' ? '#0b0d10' : '#f8fafc');
  }
}

/* ==========================================================================
   Modern Web Guidance: Invoker Commands (Copy + Dialog) with Fallback
   ========================================================================== */

async function executeCopyCommand(button, target) {
  if (!target) return;
  const text = target.matches('input, textarea')
    ? target.value
    : target.innerText.trim();
  if (!text) return;

  const tip = button.parentElement?.querySelector('.copy-tip');
  try {
    await navigator.clipboard.writeText(text);
    if (tip) {
      tip.dataset.state = 'ok';
      tip.textContent = 'Copied';
      clearTimeout(Number(tip.dataset.timerId));
      tip.dataset.timerId = String(
        setTimeout(() => {
          tip.textContent = '';
        }, 1800)
      );
    }
  } catch {
    if (tip) {
      tip.dataset.state = 'error';
      tip.textContent = 'Copy blocked';
    }
  }
}

function initInvokerCommandsAndFallbacks() {
  // Capture-phase listener for native Invoker Commands (--copy)
  document.addEventListener(
    'command',
    (event) => {
      if (event.command === '--copy') {
        executeCopyCommand(event.source, event.target);
      }
    },
    { capture: true }
  );

  // Progressive fallback for browsers without Invoker Commands API
  const supportsCommand = 'commandForElement' in HTMLButtonElement.prototype;
  if (!supportsCommand) {
    document.addEventListener('click', (event) => {
      const btn = event.target.closest('button[command][commandfor]');
      if (!btn) return;
      const cmd = btn.getAttribute('command');
      const targetId = btn.getAttribute('commandfor');
      const target = document.getElementById(targetId);
      if (!target) return;

      if (cmd === 'show-modal' && target instanceof HTMLDialogElement) {
        if (!target.open) target.showModal();
      } else if (cmd === '--copy') {
        executeCopyCommand(btn, target);
      }
    });
  }

  // Light-dismiss backdrop click on modal dialog (without interfering with inner card)
  dom.apiModal.addEventListener('click', (event) => {
    if (event.target === dom.apiModal) {
      dom.apiModal.close('cancel');
    }
  });
}

/* ==========================================================================
   Accessible Tabs & Mobile Sidebar Drawer
   ========================================================================== */

function initTabs() {
  dom.tabButtons.forEach((btn, idx) => {
    btn.addEventListener('click', () => activateTab(btn.dataset.tab));
    btn.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
        event.preventDefault();
        const dir = event.key === 'ArrowRight' ? 1 : -1;
        const nextBtn =
          dom.tabButtons[(idx + dir + dom.tabButtons.length) % dom.tabButtons.length];
        nextBtn.focus();
        activateTab(nextBtn.dataset.tab);
      }
    });
  });

  dom.railToggleBtn.addEventListener('click', () => {
    const isOpen = dom.configRail.classList.toggle('is-open');
    dom.railToggleBtn.setAttribute('aria-expanded', String(isOpen));
  });
}

function activateTab(tabName) {
  dom.tabButtons.forEach((btn) => {
    const selected = btn.dataset.tab === tabName;
    btn.setAttribute('aria-selected', String(selected));
    btn.tabIndex = selected ? 0 : -1;
  });

  dom.tabPanels.forEach((panel) => {
    panel.hidden = panel.id !== `panel-${tabName}`;
  });

  if (tabName === 'sdk') {
    refreshSdkSnippet();
  }
}

/* ==========================================================================
   Parameter Rail & SDK Sync
   ========================================================================== */

function getActiveModel() {
  if (dom.modelSelect.value === 'custom') {
    return dom.customModelInput.value.trim() || 'grok-4';
  }
  return dom.modelSelect.value;
}

function initParameterControls() {
  dom.modelSelect.addEventListener('change', () => {
    const isCustom = dom.modelSelect.value === 'custom';
    dom.customModelGroup.hidden = !isCustom;
    if (isCustom) dom.customModelInput.focus();
    refreshSdkSnippet();
  });

  dom.customModelInput.addEventListener('input', refreshSdkSnippet);
  dom.systemPrompt.addEventListener('input', refreshSdkSnippet);

  dom.resetSystemBtn.addEventListener('click', () => {
    dom.systemPrompt.value = DEFAULT_SYSTEM_PROMPT;
    refreshSdkSnippet();
    showToast('System prompt reset to default.');
  });

  dom.temperatureRange.addEventListener('input', () => {
    dom.temperatureValue.textContent = Number(dom.temperatureRange.value).toFixed(2);
    refreshSdkSnippet();
  });

  dom.maxTokensRange.addEventListener('input', () => {
    dom.maxTokensValue.textContent = dom.maxTokensRange.value;
    refreshSdkSnippet();
  });

  dom.streamToggle.addEventListener('change', refreshSdkSnippet);
  dom.jsonToggle.addEventListener('change', refreshSdkSnippet);

  dom.sdkLangButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      state.sdkLang = btn.dataset.sdkLang;
      dom.sdkLangButtons.forEach((b) => b.classList.toggle('active', b === btn));
      refreshSdkSnippet();
    });
  });
}

function refreshSdkSnippet() {
  const lastUserMsg =
    [...state.messages].reverse().find((m) => m.role === 'user')?.content ||
    dom.chatInput.value.trim();

  const { filename, code } = buildSdkSnippet({
    lang: state.sdkLang,
    baseUrl: state.baseUrl,
    model: getActiveModel(),
    systemPrompt: dom.systemPrompt.value.trim() || DEFAULT_SYSTEM_PROMPT,
    temperature: dom.temperatureRange.value,
    maxTokens: dom.maxTokensRange.value,
    stream: dom.streamToggle.checked,
    jsonMode: dom.jsonToggle.checked,
    userPrompt: lastUserMsg,
  });

  dom.sdkFilename.textContent = filename;
  dom.sdkCodeOutput.textContent = code;
}

/* ==========================================================================
   API Key Configuration Modal
   ========================================================================== */

function initApiModal() {
  dom.toggleKeyVisibilityBtn.addEventListener('click', () => {
    const isPassword = dom.apiKeyInput.type === 'password';
    dom.apiKeyInput.type = isPassword ? 'text' : 'password';
    dom.toggleKeyVisibilityBtn.textContent = isPassword ? 'Hide' : 'Show';
    dom.toggleKeyVisibilityBtn.setAttribute(
      'aria-label',
      isPassword ? 'Hide API key' : 'Show API key'
    );
  });

  dom.testConnectionBtn.addEventListener('click', async () => {
    const apiKey = dom.apiKeyInput.value.trim();
    const baseUrl = dom.apiBaseUrlInput.value.trim() || 'https://api.x.ai/v1';

    setVerifyBanner('Testing GET /models against xAI…', 'neutral');
    dom.testConnectionBtn.disabled = true;

    try {
      const result = await testXaiConnection({ apiKey, baseUrl });
      populateLiveModels(result.models);
      setVerifyBanner(
        `Connected to ${result.endpoint} — ${result.models.length} live model(s) discovered.`,
        'success'
      );
    } catch (err) {
      setVerifyBanner(err.message, 'error');
    } finally {
      dom.testConnectionBtn.disabled = false;
    }
  });

  dom.clearKeyBtn.addEventListener('click', () => {
    state.apiKey = '';
    dom.apiKeyInput.value = '';
    sessionStorage.removeItem(STORAGE_KEYS.apiKey);
    localStorage.removeItem(STORAGE_KEYS.apiKey);
    dom.verifyBanner.hidden = true;
    syncConnectionUI();
    dom.apiModal.close('demo');
    showToast('Switched to Demo Sandbox mode.');
  });

  dom.apiConfigForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const apiKey = dom.apiKeyInput.value.trim();
    const baseUrl = dom.apiBaseUrlInput.value.trim() || 'https://api.x.ai/v1';
    const selectedStorage =
      dom.apiConfigForm.querySelector('input[name="key-storage"]:checked')?.value || 'session';

    state.apiKey = apiKey;
    state.baseUrl = baseUrl;
    state.storageMode = selectedStorage;

    localStorage.setItem(STORAGE_KEYS.baseUrl, baseUrl);
    localStorage.setItem(STORAGE_KEYS.storageMode, selectedStorage);

    sessionStorage.removeItem(STORAGE_KEYS.apiKey);
    localStorage.removeItem(STORAGE_KEYS.apiKey);
    if (apiKey) {
      if (selectedStorage === 'local') {
        localStorage.setItem(STORAGE_KEYS.apiKey, apiKey);
      } else {
        sessionStorage.setItem(STORAGE_KEYS.apiKey, apiKey);
      }
    }

    syncConnectionUI();
    refreshSdkSnippet();
    dom.apiModal.close('save');
    showToast(apiKey ? 'Live xAI API key saved locally.' : 'Running in Demo Sandbox mode.');
  });
}

function setVerifyBanner(text, stateName) {
  dom.verifyBanner.hidden = false;
  dom.verifyBanner.dataset.state = stateName;
  dom.verifyBanner.textContent = text;
}

function populateLiveModels(models) {
  if (!models || !models.length) return;
  const existingValues = new Set(Array.from(dom.modelSelect.options).map((o) => o.value));
  const customOpt = dom.modelSelect.querySelector('option[value="custom"]');

  models.forEach((modelId) => {
    if (!existingValues.has(modelId)) {
      const opt = document.createElement('option');
      opt.value = modelId;
      opt.textContent = `${modelId} (Live)`;
      dom.modelSelect.insertBefore(opt, customOpt);
    }
  });
}

function syncConnectionUI() {
  const isLive = Boolean(state.apiKey);
  const mode = isLive ? 'live' : 'demo';

  dom.statusDot.dataset.mode = mode;
  dom.statusLabel.textContent = isLive ? 'Live xAI API' : 'Demo Mode';
  dom.telemetryModeBadge.dataset.mode = mode;
  dom.telemetryModeBadge.textContent = isLive ? 'LIVE BYOK' : 'SANDBOX';

  dom.composerModeHint.replaceChildren();
  if (isLive) {
    dom.composerModeHint.append(
      document.createTextNode(`Connected directly to ${state.baseUrl} · keys never leave browser`)
    );
  } else {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'inline-link';
    btn.setAttribute('command', 'show-modal');
    btn.setAttribute('commandfor', 'api-modal');
    btn.textContent = 'Connect xAI key';
    dom.composerModeHint.append(
      document.createTextNode('Sandbox stream active · '),
      btn,
      document.createTextNode(' for live inference')
    );
  }
}

/* ==========================================================================
   Workbench Chat Composer & Streaming Engine (IME-safe Enter per MWG)
   ========================================================================== */

function initComposer() {
  // Starter prompt buttons
  document.querySelectorAll('.starter-card[data-starter]').forEach((card) => {
    card.addEventListener('click', () => {
      const preset = STARTER_PROMPTS[card.dataset.starter];
      if (!preset) return;
      dom.jsonToggle.checked = Boolean(preset.jsonMode);
      dom.chatInput.value = preset.prompt;
      dom.chatForm.requestSubmit();
    });
  });

  // IME-safe Enter-to-Submit (Modern Web Guidance)
  dom.chatInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      if (event.isComposing) return;
      dom.chatForm.requestSubmit();
    }
  });

  dom.chatInput.addEventListener('input', refreshSdkSnippet);

  dom.chatForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (state.isStreaming) return;
    const text = dom.chatInput.value.trim();
    if (!text) return;

    dom.chatInput.value = '';
    if (!CSS.supports('field-sizing', 'content')) {
      dom.chatInput.style.height = 'auto';
    }
    await submitUserMessage(text);
  });

  dom.stopStreamBtn.addEventListener('click', () => {
    state.abortController?.abort();
  });

  dom.clearThreadBtn.addEventListener('click', () => {
    if (state.isStreaming) state.abortController?.abort();
    state.messages = [];
    dom.messageList.replaceChildren();
    dom.messageList.hidden = true;
    dom.emptyHero.hidden = false;
    dom.clearThreadBtn.hidden = true;
    refreshSdkSnippet();
    showToast('Conversation cleared.');
  });
}

async function submitUserMessage(text) {
  dom.emptyHero.hidden = true;
  dom.messageList.hidden = false;
  dom.clearThreadBtn.hidden = false;

  state.messages.push({ role: 'user', content: text });
  appendUserBubble(text);
  refreshSdkSnippet();

  const model = getActiveModel();
  const assistantEls = createAssistantCard(model);
  scrollToBottom();

  state.isStreaming = true;
  state.abortController = new AbortController();
  dom.sendBtn.disabled = true;
  dom.stopStreamBtn.hidden = false;

  const requestMessages = [
    { role: 'system', content: dom.systemPrompt.value.trim() || DEFAULT_SYSTEM_PROMPT },
    ...state.messages.map((m) => ({ role: m.role, content: m.content })),
  ];

  let reasoningText = '';
  let contentText = '';

  try {
    const result = await streamGrokCompletion({
      apiKey: state.apiKey,
      baseUrl: state.baseUrl,
      model,
      messages: requestMessages,
      temperature: dom.temperatureRange.value,
      maxTokens: dom.maxTokensRange.value,
      stream: dom.streamToggle.checked,
      jsonMode: dom.jsonToggle.checked,
      showReasoning: dom.reasoningToggle.checked,
      signal: state.abortController.signal,
      onReasoningDelta: (delta) => {
        reasoningText += delta;
        assistantEls.reasoningDetails.hidden = false;
        assistantEls.reasoningBody.textContent = reasoningText;
        scrollToBottom();
      },
      onContentDelta: (delta) => {
        contentText += delta;
        renderMarkdownToElement(contentText, assistantEls.contentEl, { isStreaming: true });
        scrollToBottom();
      },
    });

    renderMarkdownToElement(result.content || '_Empty response._', assistantEls.contentEl, {
      isStreaming: false,
    });
    if (result.reasoning) {
      assistantEls.reasoningDetails.hidden = false;
      assistantEls.reasoningSummaryLabel.textContent = `Reasoning trace (${Math.max(1, Math.round(result.reasoning.length / 4))} tok)`;
      assistantEls.reasoningBody.textContent = result.reasoning;
    }

    state.messages.push({ role: 'assistant', content: result.content, reasoning: result.reasoning });
    state.sessionTokens += result.tokens.total;
    state.requestCount += 1;

    updateTelemetryUI(result);
    finalizeAssistantFooter(assistantEls, result);
  } catch (err) {
    if (err.name === 'AbortError') {
      renderMarkdownToElement(contentText || '_Generation stopped._', assistantEls.contentEl, {
        isStreaming: false,
      });
      assistantEls.metricsEl.textContent = 'Stopped by user';
    } else {
      renderMarkdownToElement(
        `**Request failed:** ${err.message}\n\nCheck your API key, model ID, or Base URL in **API Key** settings, or switch back to Demo Mode.`,
        assistantEls.contentEl,
        { isStreaming: false }
      );
      assistantEls.metricsEl.textContent = 'Error';
      showToast('Request failed — see message details.');
    }
  } finally {
    state.isStreaming = false;
    state.abortController = null;
    dom.sendBtn.disabled = false;
    dom.stopStreamBtn.hidden = true;
    scrollToBottom();
  }
}

function appendUserBubble(text) {
  const card = document.createElement('article');
  card.className = 'msg-card';
  card.dataset.role = 'user';

  const header = document.createElement('div');
  header.className = 'msg-header';

  const roleGroup = document.createElement('div');
  roleGroup.className = 'msg-role-group';

  const avatar = document.createElement('span');
  avatar.className = 'msg-avatar';
  avatar.textContent = 'U';
  avatar.setAttribute('aria-hidden', 'true');

  const label = document.createElement('span');
  label.className = 'msg-role-label';
  label.textContent = 'You';

  roleGroup.append(avatar, label);
  header.append(roleGroup);

  const content = document.createElement('div');
  content.className = 'msg-content';
  const p = document.createElement('p');
  p.style.whiteSpace = 'pre-wrap';
  p.textContent = text;
  content.appendChild(p);

  card.append(header, content);
  dom.messageList.appendChild(card);
}

let msgCounter = 0;

function createAssistantCard(model) {
  msgCounter += 1;
  const contentId = `assistant-msg-${msgCounter}`;

  const card = document.createElement('article');
  card.className = 'msg-card';
  card.dataset.role = 'assistant';

  const header = document.createElement('div');
  header.className = 'msg-header';

  const roleGroup = document.createElement('div');
  roleGroup.className = 'msg-role-group';

  const avatar = document.createElement('span');
  avatar.className = 'msg-avatar';
  avatar.textContent = 'G';
  avatar.setAttribute('aria-hidden', 'true');

  const label = document.createElement('span');
  label.className = 'msg-role-label';
  label.textContent = 'Grok';

  const modelPill = document.createElement('span');
  modelPill.className = 'msg-model-pill';
  modelPill.textContent = model;

  roleGroup.append(avatar, label, modelPill);
  header.append(roleGroup);

  // Native <details> reasoning trace accordion (no headings inside <summary>)
  const reasoningDetails = document.createElement('details');
  reasoningDetails.className = 'reasoning-details';
  reasoningDetails.hidden = true;

  const summary = document.createElement('summary');
  summary.innerHTML = `<svg class="reasoning-chevron" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M7.5 5l5 5-5 5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  const reasoningSummaryLabel = document.createElement('span');
  reasoningSummaryLabel.textContent = 'Reasoning trace';
  summary.appendChild(reasoningSummaryLabel);

  const reasoningBody = document.createElement('div');
  reasoningBody.className = 'reasoning-body';

  reasoningDetails.append(summary, reasoningBody);

  const contentEl = document.createElement('div');
  contentEl.className = 'msg-content';
  contentEl.id = contentId;
  const caret = document.createElement('span');
  caret.className = 'streaming-caret';
  caret.setAttribute('aria-hidden', 'true');
  contentEl.appendChild(caret);

  const footer = document.createElement('div');
  footer.className = 'msg-footer';

  const metricsEl = document.createElement('div');
  metricsEl.className = 'msg-metrics';
  metricsEl.textContent = 'Streaming…';

  const copyWrap = document.createElement('span');
  copyWrap.className = 'copy-wrap';

  const copyBtn = document.createElement('button');
  copyBtn.type = 'button';
  copyBtn.className = 'copy-btn';
  copyBtn.setAttribute('command', '--copy');
  copyBtn.setAttribute('commandfor', contentId);
  copyBtn.setAttribute('aria-label', 'Copy Grok response');
  copyBtn.textContent = 'Copy';

  const copyTip = document.createElement('span');
  copyTip.className = 'copy-tip';
  copyTip.setAttribute('role', 'status');

  copyWrap.append(copyBtn, copyTip);
  footer.append(metricsEl, copyWrap);

  card.append(header, reasoningDetails, contentEl, footer);
  dom.messageList.appendChild(card);

  return {
    card,
    reasoningDetails,
    reasoningSummaryLabel,
    reasoningBody,
    contentEl,
    metricsEl,
  };
}

function finalizeAssistantFooter(els, result) {
  const modeLabel = result.mode === 'live' ? 'LIVE xAI' : 'SANDBOX';
  els.metricsEl.textContent = `${modeLabel} · TTFT ${result.ttftMs}ms · ${result.tps} tok/s · ${result.tokens.total} tok`;
}

function updateTelemetryUI(result) {
  dom.metricTtft.textContent = `${result.ttftMs} ms`;
  dom.metricTps.textContent = `${result.tps} tok/s`;
  dom.metricTokens.textContent = state.sessionTokens.toLocaleString();
  dom.metricRequests.textContent = String(state.requestCount);
}

function scrollToBottom() {
  dom.threadScroll.scrollTop = dom.threadScroll.scrollHeight;
}

/* ==========================================================================
   Blueprints / Templates View
   ========================================================================== */

function renderTemplates() {
  const frag = document.createDocumentFragment();
  BLUEPRINTS.forEach((bp) => {
    const card = document.createElement('article');
    card.className = 'template-card';

    const top = document.createElement('div');

    const head = document.createElement('div');
    head.className = 'template-card-head';
    const tag = document.createElement('span');
    tag.className = 'starter-tag';
    tag.textContent = bp.tag;
    const modelBadge = document.createElement('span');
    modelBadge.className = 'mono-badge';
    modelBadge.textContent = bp.model;
    head.append(tag, modelBadge);

    const h2 = document.createElement('h2');
    h2.textContent = bp.title;

    const p = document.createElement('p');
    p.textContent = bp.description;

    const meta = document.createElement('div');
    meta.className = 'template-meta';
    const chips = [
      `temp ${bp.temperature.toFixed(2)}`,
      `max ${bp.maxTokens}`,
      bp.jsonMode ? 'json_object' : 'markdown',
    ];
    chips.forEach((c) => {
      const span = document.createElement('span');
      span.className = 'meta-chip';
      span.textContent = c;
      meta.appendChild(span);
    });

    top.append(head, h2, p, meta);

    const actions = document.createElement('div');
    const loadBtn = document.createElement('button');
    loadBtn.type = 'button';
    loadBtn.className = 'btn-secondary btn-sm';
    loadBtn.textContent = 'Load in Workbench';
    loadBtn.addEventListener('click', () => {
      dom.modelSelect.value = bp.model;
      dom.customModelGroup.hidden = true;
      dom.systemPrompt.value = bp.systemPrompt;
      dom.temperatureRange.value = String(bp.temperature);
      dom.temperatureValue.textContent = bp.temperature.toFixed(2);
      dom.maxTokensRange.value = String(bp.maxTokens);
      dom.maxTokensValue.textContent = String(bp.maxTokens);
      dom.jsonToggle.checked = bp.jsonMode;
      dom.chatInput.value = bp.starterPrompt;
      refreshSdkSnippet();
      activateTab('workbench');
      dom.chatInput.focus();
      showToast(`Loaded "${bp.title}" preset.`);
    });
    actions.appendChild(loadBtn);

    card.append(top, actions);
    frag.appendChild(card);
  });

  dom.templateGrid.replaceChildren(frag);
}

/* ==========================================================================
   Manual Popover Toast Notifications (Modern Web Guidance)
   ========================================================================== */

function showToast(message) {
  const toast = document.createElement('div');
  toast.className = 'toast-item';
  toast.setAttribute('popover', 'manual');

  const text = document.createElement('span');
  text.textContent = message;

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'toast-dismiss';
  closeBtn.setAttribute('aria-label', 'Dismiss notification');
  closeBtn.textContent = '×';

  let timerId = null;
  const dismiss = () => {
    clearTimeout(timerId);
    if (toast.matches(':popover-open')) toast.hidePopover();
    toast.remove();
  };

  closeBtn.addEventListener('click', dismiss);
  toast.append(text, closeBtn);
  dom.toastRegion.appendChild(toast);

  if (typeof toast.showPopover === 'function') {
    toast.showPopover();
  }

  if (typeof document.ariaNotify === 'function') {
    document.ariaNotify(message);
  }

  const startTimer = () => {
    timerId = setTimeout(() => {
      if (!toast.contains(document.activeElement)) dismiss();
    }, 3600);
  };
  toast.addEventListener('focusin', () => clearTimeout(timerId));
  toast.addEventListener('focusout', startTimer);
  startTimer();
}

/* ==========================================================================
   Lightweight field-sizing fallback for older browsers
   ========================================================================== */

function initFieldSizingFallback() {
  if (CSS.supports('field-sizing', 'content')) return;
  const autosize = (el) => {
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  };
  [dom.chatInput, dom.systemPrompt].forEach((el) => {
    el.addEventListener('input', () => autosize(el));
    autosize(el);
  });
}

init();
