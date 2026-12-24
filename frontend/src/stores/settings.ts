/**
 * The settings kept on the server. There is no 保存 button: a change shows at once and is sent
 * a moment later (`change`), one field at a time, so nothing typed or picked can be lost by
 * closing the window. `saveState` is what the settings window says about it.
 */
import { create } from 'zustand';
import { api } from '../api/client';
import type { AppSettings, AssistantApiSettings, SettingsPatch, TestConnectionResult } from '../types';
import { useViewStore } from './view';

export const PROVIDER_PRESETS: { value: string; label: string; base: string; model: string }[] = [
  { value: 'deepseek', label: 'DeepSeek', base: 'https://api.deepseek.com', model: 'deepseek-flash' },
  { value: 'openai', label: 'OpenAI', base: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  { value: 'qwen', label: '通义千问', base: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus' },
  { value: 'kimi', label: 'Kimi', base: 'https://api.moonshot.cn/v1', model: 'moonshot-v1-8k' },
  { value: 'ollama', label: 'Ollama（本地）', base: 'http://127.0.0.1:11434/v1', model: '' },
  { value: 'lmstudio', label: 'LM Studio（本地）', base: 'http://127.0.0.1:1234/v1', model: '' },
  { value: 'custom', label: '自定义', base: '', model: '' },
];

/** providers that usually run without an API key */
export const KEYLESS_PROVIDERS = new Set(['ollama', 'lmstudio', 'custom']);

/** model names offered in the model fields (free text is still allowed) */
export const MODEL_SUGGESTIONS: Record<string, { id: string; note: string }[]> = {
  deepseek: [
    { id: 'deepseek-flash', note: '快、便宜，适合翻译' },
    { id: 'deepseek-v4-pro', note: '更强的推理，适合阅读助手' },
  ],
};

/** the two services that are set up: one translates, one answers questions */
export type Service = 'api' | 'assistant';

const DEFAULT_SETTINGS: AppSettings = {
  api: {
    provider: 'deepseek',
    base_url: 'https://api.deepseek.com',
    api_key_masked: null,
    model: 'deepseek-flash',
  },
  translation: { target_lang: 'zh', style: 'academic', thinking: 'off' },
  ui: {},
  assistant: {
    provider: 'deepseek',
    base_url: 'https://api.deepseek.com',
    model: '',
    api_key_masked: null,
    thinking: 'off',
    temperature: 0.3,
    max_tokens: 2048,
    context_chars: 12000,
    reply_lang: '',
  },
  pricing: { currency: '¥', models: {}, peak: { enabled: false } },
};

interface SettingsState {
  settings: AppSettings;
  loaded: boolean;
  /** '' : nothing changed since the window was opened */
  saveState: '' | 'saving' | 'saved' | 'error';
  saveError: string;
  testing: Service | null;
  /** how the last test went; gone as soon as something about that service changes */
  tests: Partial<Record<Service, TestConnectionResult>>;

  load: () => Promise<void>;
  /** shows at once, is sent after a moment */
  change: (patch: SettingsPatch) => void;
  /** …and is sent now; false when it could not be */
  save: (patch?: SettingsPatch) => Promise<boolean>;
  changeUi: (patch: Record<string, unknown>) => void;
  /** another service: it comes with its own address, model and key */
  chooseProvider: (which: Service, provider: string) => Promise<boolean>;
  setKey: (which: Service, key: string | null) => Promise<boolean>;
  test: (which: Service) => Promise<void>;
  /** one-off: copy the translation API (incl. key) into the assistant's own settings */
  copyAssistantFromTranslation: () => Promise<void>;
}

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** what has been changed but not sent yet */
let waiting: SettingsPatch = {};
let timer = 0;
let sending: Promise<boolean> | null = null;
let loading: Promise<void> | null = null;

const isEmpty = (p: SettingsPatch) => Object.keys(p).length === 0;

function joined(a: SettingsPatch, b: SettingsPatch): SettingsPatch {
  const out: SettingsPatch = { ...a, ...b };
  for (const k of ['api', 'translation', 'ui', 'assistant'] as const) {
    if (a[k] && b[k]) (out as Record<string, unknown>)[k] = { ...a[k], ...b[k] };
  }
  return out;
}

/** Orders to the server are not part of the settings (and a key is not kept in the page). */
function shown<T extends object>(p: T | undefined): Partial<T> {
  const out = { ...p } as Record<string, unknown>;
  for (const k of ['api_key', 'clear_api_key', 'copy_from_translation']) delete out[k];
  return out as Partial<T>;
}

function applied(s: AppSettings, p: SettingsPatch): AppSettings {
  return {
    ...s,
    api: { ...s.api, ...shown(p.api) },
    translation: { ...s.translation, ...p.translation },
    ui: { ...s.ui, ...p.ui },
    assistant: { ...(s.assistant as AssistantApiSettings), ...shown(p.assistant) },
    pricing: p.pricing ?? s.pricing,
  };
}

/** The interface settings are one object for the server: it gets all of it. */
const asSent = (p: SettingsPatch, s: AppSettings): SettingsPatch => (p.ui ? { ...p, ui: s.ui } : p);

export const useSettingsStore = create<SettingsState>((set, get) => {
  const send = async (): Promise<boolean> => {
    window.clearTimeout(timer);
    while (sending) await sending;
    if (isEmpty(waiting)) return true;
    const go = async (): Promise<boolean> => {
      if (!get().loaded) await get().load(); // never write over settings that were not read
      const patch = waiting;
      waiting = {};
      try {
        if (!get().loaded) throw new Error('没有连上后台服务');
        const saved = await api.putSettings(asSent(patch, get().settings));
        set({ settings: applied(saved, waiting), saveState: 'saved', saveError: '' });
        return true;
      } catch (e) {
        waiting = joined(patch, waiting);
        set({ saveState: 'error', saveError: errMsg(e) });
        if (!useViewStore.getState().settingsOpen) {
          useViewStore.getState().toast(`设置没有保存成功：${errMsg(e)}`, 'error', { label: '再试一次', run: () => void send() });
        }
        return false;
      }
    };
    set({ saveState: 'saving' });
    sending = go().finally(() => {
      sending = null;
    });
    return sending;
  };
  return {
    settings: DEFAULT_SETTINGS,
    loaded: false,
    saveState: '',
    saveError: '',
    testing: null,
    tests: {},

    async load() {
      if (get().loaded) return;
      loading ??= api
        .getSettings()
        .then((settings) => set({ settings: applied(settings, waiting), loaded: true }))
        .catch((e: unknown) => void useViewStore.getState().toast(`读取设置失败：${errMsg(e)}`, 'error'))
        .finally(() => {
          loading = null;
        });
      await loading;
    },

    change(patch) {
      waiting = joined(waiting, patch);
      const tests = { ...get().tests };
      if (patch.api) delete tests.api;
      if (patch.assistant) delete tests.assistant;
      set({ settings: applied(get().settings, patch), saveState: 'saving', tests });
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void send(), 450);
    },
    changeUi(patch) {
      get().change({ ui: patch });
    },
    async save(patch) {
      if (patch) get().change(patch);
      return send();
    },

    async chooseProvider(which, provider) {
      const cur = get().settings[which];
      if (!cur || cur.provider === provider) return true;
      const ok = await get().save(); // what was changed about the one being left belongs to it
      if (!ok) return false;
      const preset = PROVIDER_PRESETS.find((p) => p.value === provider);
      const next = { provider: provider as never };
      waiting = joined(waiting, { [which]: next });
      const tests = { ...get().tests };
      delete tests[which];
      set({
        tests,
        settings: applied(get().settings, {
          [which]: { ...next, base_url: preset?.base ?? '', model: preset?.model ?? '', api_key_masked: cur.keys?.[provider] ?? null },
        }),
      });
      return send();
    },
    async setKey(which, key) {
      const tests = { ...get().tests };
      delete tests[which];
      set({ tests });
      waiting = joined(waiting, { [which]: key ? { api_key: key } : { clear_api_key: true } });
      return send();
    },

    async test(which) {
      if (!(await get().save())) return;
      const { [which]: _old, ...others } = get().tests;
      set({ testing: which, tests: others });
      let result: TestConnectionResult;
      try {
        result = await (which === 'api' ? api.testConnection() : api.testAssistantConnection());
      } catch (e) {
        result = { ok: false, error: errMsg(e) };
      }
      set({ testing: null, tests: { ...get().tests, [which]: result } });
    },

    async copyAssistantFromTranslation() {
      const ok = await get().save({ assistant: { copy_from_translation: true } });
      // (in the settings themselves one sees it happen)
      if (ok && !useViewStore.getState().settingsOpen) useViewStore.getState().toast('阅读助手现在用和翻译一样的服务，之后可以单独改', 'success');
    },
  };
});

// closing the window within that moment must not lose the change
window.addEventListener('pagehide', () => {
  if (isEmpty(waiting) || !useSettingsStore.getState().loaded) return;
  void fetch('/api/settings', {
    method: 'PUT',
    keepalive: true,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(asSent(waiting, useSettingsStore.getState().settings)),
  }).catch(() => undefined);
  waiting = {};
});

/** 翻译 needs a service: true when there is one, otherwise says so with a way to it. */
export async function translationReady(): Promise<boolean> {
  const st = useSettingsStore.getState();
  await st.load();
  const { settings, loaded } = useSettingsStore.getState();
  if (!loaded || settings.api.configured !== false) return true;
  const view = useViewStore.getState();
  view.toast('翻译服务还没有设置：填一个 API Key 就能用', 'error', { label: '去设置', run: () => view.openSettings('translate') });
  return false;
}
