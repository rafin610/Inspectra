import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { getAdapter } from '../ai/adapters';
import {
  IconArrowLeft,
  IconArrowRight,
  IconCheck,
  IconGemini,
  IconOpenAI,
  IconOpenRouter,
  IconPlus,
  IconRefresh,
  IconShieldCheck,
  IconSliders,
} from '../sidepanel/components/Icons';
import type { AIAdapterFormat, AIProviderConfig, AIStore } from '../shared/types';
import {
  deleteProvider,
  getActiveProvider,
  loadAIStore,
  maskKey,
  newProviderId,
  saveProvider,
  setActiveProvider,
  setIncludeScreenshot,
} from './storage';

const inputCls = 'in-input';
const labelCls = 'in-label mb-1.5 block';

type ProviderChoice = 'gemini' | 'openai' | 'openrouter' | 'custom';

const PROVIDER_CHOICES: Array<{
  key: ProviderChoice;
  name: string;
  kind: string;
  summary: string;
  accent: string;
  bg: string;
  icon: (cls: string) => ReactNode;
}> = [
  {
    key: 'gemini',
    name: 'Google Gemini',
    kind: 'Gemini Native',
    summary: 'Works with Google’s standard API.',
    accent: 'var(--in-info)',
    bg: 'var(--in-info-wash)',
    icon: (cls) => <IconGemini className={cls} />,
  },
  {
    key: 'openai',
    name: 'OpenAI',
    kind: 'OpenAI Compatible',
    summary: 'Built for OpenAI-style models and proxies.',
    accent: 'var(--in-ok)',
    bg: 'var(--in-ok-wash)',
    icon: (cls) => <IconOpenAI className={cls} />,
  },
  {
    key: 'openrouter',
    name: 'OpenRouter',
    kind: 'OpenAI Compatible',
    summary: 'Great for multi-model routing.',
    accent: 'var(--in-accent)',
    bg: 'var(--in-accent-wash)',
    icon: (cls) => <IconOpenRouter className={cls} />,
  },
  {
    key: 'custom',
    name: 'Custom Provider',
    kind: 'Advanced',
    summary: 'Configure your own API endpoint.',
    accent: 'var(--in-violet)',
    bg: 'var(--in-violet-wash)',
    icon: (cls) => <IconSliders className={cls} />,
  },
];

export default function Settings({ onChanged }: { onChanged?: () => void }) {
  const [store, setStore] = useState<AIStore | null>(null);
  const [mode, setMode] = useState<'list' | 'choose' | 'form'>('list');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [choice, setChoice] = useState<ProviderChoice | null>(null);

  useEffect(() => {
    void loadAIStore().then(setStore);
  }, []);

  async function refresh() {
    const s = await loadAIStore();
    setStore(s);
    onChanged?.();
    return s;
  }

  if (!store) {
    return <p className="in-caption py-8 text-center text-xs">Loading providers…</p>;
  }

  if (mode === 'list') {
    return (
      <ProviderList
        store={store}
        onAdd={() => {
          setChoice(null);
          setEditingId(null);
          setMode('choose');
        }}
        onEdit={(id) => {
          setEditingId(id);
          setChoice(null);
          setMode('form');
        }}
        onChanged={refresh}
      />
    );
  }

  if (mode === 'choose') {
    return (
      <ProviderChoiceView
        onSelect={(provider) => {
          setChoice(provider);
          setMode('form');
        }}
        onCancel={() => setMode('list')}
      />
    );
  }

  const editing = editingId ? (store.providers.find((p) => p.id === editingId) ?? null) : null;
  return (
    <ProviderForm
      initial={editing}
      choice={choice ?? inferChoice(editing)}
      onCancel={() => {
        setChoice(null);
        setEditingId(null);
        setMode('list');
      }}
      onSaved={async () => {
        setChoice(null);
        setEditingId(null);
        setMode('list');
        await refresh();
      }}
    />
  );
}

function inferChoice(config: AIProviderConfig | null): ProviderChoice {
  if (!config) return 'gemini';
  if (config.format === 'gemini-native') return 'gemini';
  if (config.format === 'custom') return 'custom';
  if (config.name.toLowerCase().includes('openrouter')) return 'openrouter';
  if (config.name.toLowerCase().includes('openai')) return 'openai';
  return 'openai';
}

function ProviderChoiceView({
  onSelect,
  onCancel,
}: {
  onSelect: (value: ProviderChoice) => void;
  onCancel: () => void;
}) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2.5">
        <button
          onClick={onCancel}
          className="in-icon-btn shrink-0"
          aria-label="Back to providers"
          title="Back to providers"
        >
          <IconArrowLeft className="h-4 w-4" />
        </button>
        <div className="min-w-0">
          <h2 className="in-title text-sm font-bold leading-tight">Add AI Provider</h2>
          <p className="in-caption text-[11px]">Choose your AI provider</p>
        </div>
      </div>

      <div className="grid gap-2">
        {PROVIDER_CHOICES.map((provider) => (
          <button
            key={provider.key}
            type="button"
            onClick={() => onSelect(provider.key)}
            className="in-card in-card-hover group flex w-full items-center gap-3 rounded-2xl px-3.5 py-3 text-left"
          >
            <span
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[var(--in-border-subtle)]"
              style={{ background: provider.bg, color: provider.accent }}
            >
              {provider.icon('h-4.5 w-4.5')}
            </span>

            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="in-title text-[13px] font-semibold">{provider.name}</span>
                <span className="in-chip rounded-md px-1.5 py-0.5 text-[10px] font-medium">
                  {provider.kind}
                </span>
              </div>
              <p className="in-caption mt-0.5 truncate text-[11.5px]">{provider.summary}</p>
            </div>

            <IconArrowRight className="in-caption h-4 w-4 shrink-0 transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-[var(--in-accent)]" />
          </button>
        ))}
      </div>
    </div>
  );
}

function ProviderList({
  store,
  onAdd,
  onEdit,
  onChanged,
}: {
  store: AIStore;
  onAdd: () => void;
  onEdit: (id: string) => void;
  onChanged: () => Promise<AIStore>;
}) {
  const active = getActiveProvider(store);

  async function handleUse(id: string) {
    await setActiveProvider(id);
    await onChanged();
  }

  async function handleDelete(id: string, name: string) {
    if (!window.confirm(`Delete provider “${name}”? This removes it from this browser.`)) return;
    await deleteProvider(id);
    await onChanged();
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="in-title text-sm font-bold leading-tight">AI Providers</h2>
          <p className="in-caption text-[11px]">Optional API configuration for AI insights &amp; interaction agent</p>
        </div>
        <span className="in-chip in-tabular shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-semibold">
          {store.providers.length} saved
        </span>
      </div>

      <button
        onClick={onAdd}
        className="in-btn-dashed flex w-full items-center justify-center gap-1.5 px-4 py-2.5 text-xs font-semibold"
      >
        <IconPlus className="h-3.5 w-3.5" />
        Add AI Provider
      </button>

      {store.providers.length === 0 && (
        <div className="in-well rounded-2xl px-4 py-5 text-center">
          <p className="in-title text-[13px] font-semibold">No AI provider configured</p>
          <p className="in-caption mt-1 text-xs leading-relaxed">
            Standard Analysis still works locally. Add a provider anytime to enable optional AI features.
          </p>
        </div>
      )}

      {store.providers.map((provider) => {
        const isActive = provider.id === store.activeId;
        const label =
          provider.format === 'gemini-native'
            ? 'Gemini Native'
            : provider.format === 'custom'
              ? 'Custom'
              : 'OpenAI Compatible';

        return (
          <div
            key={provider.id}
            className={`in-card rounded-2xl p-3.5 ${isActive ? 'in-card-active' : ''}`}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <p className="in-title truncate text-[13px] font-bold">
                    {provider.name || 'Untitled provider'}
                  </p>
                  <span className="in-chip rounded-md px-1.5 py-0.5 text-[10px] font-medium">
                    {label}
                  </span>
                </div>
                <p className="in-body mt-1 truncate text-[11.5px]">
                  Model: <span className="in-title font-mono">{provider.model || 'not set'}</span>
                </p>
                <p className="in-caption mt-0.5 font-mono text-[11px]">
                  Key: {provider.apiKey ? maskKey(provider.apiKey) : 'not set'}
                </p>
              </div>
              {isActive ? (
                <span className="in-notice-ok inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-semibold text-[var(--in-ok)]">
                  <IconCheck className="h-3 w-3" /> Active
                </span>
              ) : (
                <span className="in-chip shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-medium">
                  Inactive
                </span>
              )}
            </div>
            <div className="mt-2.5 flex items-center gap-1.5 border-t in-divider pt-2.5">
              {!isActive && (
                <button
                  onClick={() => handleUse(provider.id)}
                  className="in-btn-primary px-3 py-1 text-[11px]"
                >
                  Use
                </button>
              )}
              <button
                onClick={() => onEdit(provider.id)}
                className="in-btn-ghost px-2.5 py-1 text-[11px] font-medium"
              >
                Edit
              </button>
              <button
                onClick={() => handleDelete(provider.id, provider.name || 'Untitled provider')}
                className="in-btn-danger-ghost ml-auto px-2.5 py-1 text-[11px] font-medium"
              >
                Remove
              </button>
            </div>
          </div>
        );
      })}

      <label className="in-well flex cursor-pointer items-center justify-between gap-3 rounded-2xl px-3.5 py-3">
        <span className="min-w-0">
          <span className="in-title block text-[12.5px] font-semibold">Include screenshot</span>
          <span className="in-caption mt-0.5 block text-[11px] leading-snug">
            Optional for AI requests. Inspect pages for private data before enabling.
          </span>
        </span>
        <input
          type="checkbox"
          checked={store.includeScreenshot}
          onChange={async (e) => {
            await setIncludeScreenshot(e.target.checked);
            await onChanged();
          }}
          className="in-switch"
        />
      </label>

      {active && (
        <div className="in-muted-box flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-[11.5px]">
          <span className="in-caption shrink-0">Active model</span>
          <span className="in-title truncate font-mono font-medium">
            {active.name} · {active.model || '(no model set)'}
          </span>
        </div>
      )}

      <div className="in-well flex items-start gap-2 rounded-xl px-3 py-2.5 text-[11px] leading-relaxed">
        <IconShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--in-ok)]" />
        <div>
          <p className="in-title font-semibold">Data handling</p>
          <p className="in-caption mt-0.5">
            API keys are stored locally in <span className="font-mono">chrome.storage.local</span> for this Chrome
            profile (unencrypted at rest). Local-rules scans send nothing externally; AI features send compact
            evidence only to your selected provider.
          </p>
        </div>
      </div>
    </div>
  );
}

function ProviderForm({
  initial,
  choice,
  onCancel,
  onSaved,
}: {
  initial: AIProviderConfig | null;
  choice: ProviderChoice;
  onCancel: () => void;
  onSaved: () => void | Promise<void>;
}) {
  const [name, setName] = useState(initial?.name ?? defaultName(choice));
  const [draftId] = useState(() => initial?.id ?? newProviderId());
  const [format, setFormat] = useState<AIAdapterFormat>(initial?.format ?? defaultFormat(choice));
  const [endpoint, setEndpoint] = useState(initial?.endpoint ?? '');
  const [keyInput, setKeyInput] = useState('');
  const [hasStoredKey, setHasStoredKey] = useState(Boolean(initial?.apiKey));
  const [replacingKey, setReplacingKey] = useState(!initial?.apiKey);
  const [model, setModel] = useState(initial?.model ?? '');
  const [fetchedModels, setFetchedModels] = useState<string[]>([]);
  const [fetchState, setFetchState] = useState<'idle' | 'loading' | 'error'>('idle');
  const [fetchMsg, setFetchMsg] = useState<string | null>(null);
  const [testState, setTestState] = useState<'idle' | 'loading' | 'ok' | 'fail'>('idle');
  const [testMsg, setTestMsg] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const showAdvancedEndpoint = choice === 'custom';
  const showProviderName = choice !== 'custom' || !initial;

  const draft = useMemo<AIProviderConfig>(() => ({
    id: draftId,
    name: name.trim() || defaultName(choice),
    format,
    endpoint: endpoint.trim() || defaultEndpointForChoice(choice),
    apiKey: keyInput ? keyInput : hasStoredKey ? (initial?.apiKey ?? '') : '',
    model: model.trim(),
  }), [choice, draftId, endpoint, format, hasStoredKey, initial, keyInput, model, name]);

  async function handleFetchModels() {
    setFetchState('loading');
    setFetchMsg(null);
    try {
      const models = await getAdapter(format).listModels(draft);
      setFetchedModels(models);
      setFetchState('idle');
      if (models.length > 0 && !model) setModel(models[0]);
    } catch (e) {
      setFetchState('error');
      setFetchMsg(
        e instanceof Error ? `${e.message} Couldn't load models. You can enter the model name manually.` : "Couldn't load models. You can enter the model name manually.",
      );
    }
  }

  async function handleTest() {
    setTestState('loading');
    setTestMsg(null);
    try {
      const result = await getAdapter(format).testConnection(draft);
      setTestState(result.ok ? 'ok' : 'fail');
      setTestMsg(result.ok ? 'Connection successful.' : result.message);
    } catch (e) {
      setTestState('fail');
      setTestMsg(e instanceof Error ? e.message : 'Connection failed.');
    }
  }

  async function handleSave() {
    setFormError(null);
    setSaving(true);
    try {
      const gaps = getAdapter(format).validate(draft);
      if (gaps.length > 0) {
        setFormError(gaps[0]);
        return;
      }
      await saveProvider(draft);
      await onSaved();
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Could not save provider settings.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex items-center gap-2.5">
        <button
          onClick={onCancel}
          className="in-icon-btn shrink-0"
          aria-label="Back to providers"
          title="Back to list"
        >
          <IconArrowLeft className="h-4 w-4" />
        </button>
        <h2 className="in-title text-sm font-bold">
          {initial ? 'Edit AI Provider' : defaultName(choice)}
        </h2>
      </div>

      {showProviderName && (
        <div>
          <label className={labelCls}>Provider Name</label>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={defaultName(choice)}
            autoComplete="off"
            spellCheck={false}
            className={inputCls}
          />
        </div>
      )}

      {showAdvancedEndpoint && (
        <div>
          <label className={labelCls}>API Format</label>
          <select
            value={format}
            onChange={(e) => setFormat(e.target.value as AIAdapterFormat)}
            className={inputCls}
          >
            <option value="openai-compatible">OpenAI Compatible</option>
            <option value="gemini-native">Gemini Native</option>
            <option value="custom">Custom (OpenAI Compatible)</option>
          </select>
        </div>
      )}

      {showAdvancedEndpoint && (
        <div>
          <label className={labelCls}>API Endpoint</label>
          <input
            value={endpoint}
            onChange={(e) => setEndpoint(e.target.value)}
            placeholder="https://..."
            autoComplete="off"
            spellCheck={false}
            className="in-input in-input-mono"
          />
        </div>
      )}

      <div>
        <label className={labelCls}>API Key</label>
        {hasStoredKey && !replacingKey ? (
          <div className="flex items-center gap-1.5">
            <input value={maskKey('x')} disabled className="in-input in-input-mono" aria-label="Saved API key (hidden)" />
            <button
              onClick={() => setReplacingKey(true)}
              className="in-btn-ghost shrink-0 px-2.5 py-2 text-[11px] font-medium"
            >
              Replace
            </button>
            <button
              onClick={() => {
                setHasStoredKey(false);
                setKeyInput('');
              }}
              className="in-btn-danger-ghost shrink-0 px-2.5 py-2 text-[11px] font-medium"
            >
              Clear
            </button>
          </div>
        ) : (
          <input
            type="password"
            value={keyInput}
            onChange={(e) => setKeyInput(e.target.value)}
            placeholder="Paste your API key"
            autoComplete="off"
            spellCheck={false}
            className={inputCls}
          />
        )}
      </div>

      <div>
        <label className={labelCls}>Model</label>
        <div className="flex gap-1.5">
          <input
            value={model}
            onChange={(e) => setModel(e.target.value)}
            placeholder="Select or type a model"
            autoComplete="off"
            spellCheck={false}
            className="in-input in-input-mono"
          />
          <button
            onClick={handleFetchModels}
            disabled={fetchState === 'loading'}
            className="in-btn-ghost inline-flex shrink-0 items-center gap-1.5 px-2.5 py-2 text-[11px] font-semibold disabled:opacity-50"
          >
            <IconRefresh className={`h-3.5 w-3.5 ${fetchState === 'loading' ? 'animate-spin' : ''}`} />
            {fetchState === 'loading' ? 'Loading…' : 'Refresh Models'}
          </button>
        </div>
        {fetchedModels.length > 0 && (
          <select value={fetchedModels.includes(model) ? model : ''} onChange={(e) => setModel(e.target.value)} className={`mt-2 ${inputCls}`}>
            <option value="">Select model</option>
            {fetchedModels.map((item) => (
              <option key={item} value={item}>{item}</option>
            ))}
          </select>
        )}
        {fetchMsg && <p className="in-caption mt-1.5 text-[11px] leading-relaxed">{fetchMsg}</p>}
      </div>

      <div className="flex flex-col gap-2">
        <button
          onClick={handleTest}
          disabled={testState === 'loading'}
          className="in-btn-accent-soft w-full px-4 py-2 text-xs font-semibold disabled:opacity-50"
        >
          {testState === 'loading' ? 'Testing connection…' : 'Test Connection'}
        </button>
        {testMsg && (
          <p
            className={`flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs leading-relaxed ${
              testState === 'ok' ? 'in-notice-ok text-[var(--in-ok)]' : 'in-notice-error text-[var(--in-danger)]'
            }`}
          >
            {testState === 'ok' && <IconCheck className="h-3.5 w-3.5 shrink-0" />}
            <span>{testMsg}</span>
          </p>
        )}
      </div>

      {formError && <p className="in-notice-error rounded-xl px-3 py-2 text-xs text-[var(--in-danger)]">{formError}</p>}

      <div className="flex gap-2 pt-1">
        <button
          onClick={handleSave}
          disabled={saving}
          className="in-btn-primary flex-1 px-4 py-2 text-xs font-semibold disabled:opacity-50"
        >
          {saving ? 'Saving…' : 'Save Provider'}
        </button>
        <button onClick={onCancel} className="in-btn-ghost px-4 py-2 text-xs font-medium">
          Cancel
        </button>
      </div>
    </div>
  );
}

function defaultName(choice: ProviderChoice): string {
  switch (choice) {
    case 'gemini':
      return 'Google Gemini';
    case 'openai':
      return 'OpenAI';
    case 'openrouter':
      return 'OpenRouter';
    default:
      return 'Custom Provider';
  }
}

function defaultFormat(choice: ProviderChoice): AIAdapterFormat {
  switch (choice) {
    case 'gemini':
      return 'gemini-native';
    case 'custom':
      return 'custom';
    default:
      return 'openai-compatible';
  }
}

function defaultEndpointForChoice(choice: ProviderChoice): string {
  switch (choice) {
    case 'gemini':
      return '';
    case 'openai':
      return 'https://api.openai.com/v1';
    case 'openrouter':
      return 'https://openrouter.ai/api/v1';
    default:
      return '';
  }
}
