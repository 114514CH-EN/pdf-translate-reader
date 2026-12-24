/** The service behind something: who runs it, its address, key and model. Translation and the assistant each have one. */
import { useEffect, useRef, useState } from 'react';
import { api as client } from '../../api/client';
import { KEYLESS_PROVIDERS, MODEL_SUGGESTIONS, PROVIDER_PRESETS, useSettingsStore, type Service } from '../../stores/settings';
import type { ThinkingLevel } from '../../types';
import { Icon } from '../Icon';
import { Row, SureButton, TextField } from './parts';

export const LANGS = [
  ['zh', '中文'],
  ['en', 'English'],
  ['ja', '日本語'],
  ['ko', '한국어'],
] as const;

export const THINKING: readonly (readonly [ThinkingLevel, string])[] = [
  ['off', '不开'],
  ['low', '低强度'],
  ['high', '高强度'],
  ['max', '最大强度'],
];

/** 思考模式 is something only DeepSeek's models are asked about. */
export const canThink = (s: { provider: string; base_url: string } | undefined) => !!s && (s.provider === 'deepseek' || s.base_url.includes('deepseek.com'));

function KeyRow({ which }: { which: Service }) {
  const id = `${which}-key`;
  const { provider, api_key_masked: masked } = useSettingsStore((s) => s.settings[which])!;
  const setKey = useSettingsStore((s) => s.setKey);
  const [changing, setChanging] = useState(false);
  const calledOff = useRef(false);
  const swap = (on: boolean) => {
    calledOff.current = !on; // leaving the field would otherwise hand in what was typed
    setChanging(on);
  };
  useEffect(() => setChanging(false), [provider, masked]);
  const local = KEYLESS_PROVIDERS.has(provider);
  const name = PROVIDER_PRESETS.find((p) => p.value === provider)?.label ?? '';
  return (
    <Row
      id={id}
      label="API Key"
      note={
        masked && !changing
          ? '加密保存在这台电脑上，只发给这个服务商'
          : local
            ? '本地 AI 一般不需要，可以留空'
            : provider === 'deepseek' || provider === 'openai' || provider === 'qwen' || provider === 'kimi'
              ? `在 ${name} 的开放平台里创建，复制到这里`
              : undefined
      }
    >
      {masked && !changing ? (
        <span className="set-key">
          <code>{masked}</code>
          <button type="button" className="btn btn-sm" onClick={() => swap(true)}>
            更换
          </button>
          <SureButton text="移除" sure="确认移除" onClick={() => void setKey(which, null)} />
        </span>
      ) : (
        <>
        <TextField
          key={provider}
          id={id}
          type="password"
          autoComplete="off"
          spellCheck={false}
          autoFocus={changing}
          placeholder={local ? '可以留空' : '粘贴 API Key'}
          value=""
          onDone={(v) => {
            if (!(changing && calledOff.current)) void setKey(which, v).then((ok) => ok && setChanging(false));
          }}
        />
        {changing && (
          <button type="button" className="btn btn-sm" onMouseDown={(e) => e.preventDefault()} onClick={() => swap(false)}>
            不换了
          </button>
        )}
        </>
      )}
    </Row>
  );
}

function ModelRow({ which }: { which: Service }) {
  const id = `${which}-model`;
  const cfg = useSettingsStore((s) => s.settings[which])!;
  const change = useSettingsStore((s) => s.change);
  const save = useSettingsStore((s) => s.save);
  const [models, setModels] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('');
  // another service, another address or another key: another list
  useEffect(() => {
    setModels(null);
    setError('');
  }, [cfg.provider, cfg.base_url, cfg.api_key_masked]);
  const known = MODEL_SUGGESTIONS[cfg.provider] ?? [];
  const usual = PROVIDER_PRESETS.find((p) => p.value === cfg.provider)?.model;
  const pick = (m: string) => {
    change({ [which]: { model: m } });
    setModels(null);
  };
  const ask = async () => {
    setBusy(true);
    setError('');
    try {
      await save();
      const r = await client.fetchModels({ target: which === 'api' ? 'translation' : 'assistant' });
      setFilter('');
      setModels(r.models.length ? r.models : null);
      if (!r.models.length) setError(r.error || '没有拉取到模型');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const q = filter.trim().toLowerCase();
  const shown = (models ?? []).filter((m) => m.toLowerCase().includes(q));
  return (
    <>
      <Row id={id} label="模型" note={!cfg.model && !usual ? '点「看看有哪些」，从这个服务提供的模型里选一个' : known.find((m) => m.id === cfg.model)?.note}>
        <TextField key={cfg.provider} id={id} value={cfg.model ?? ''} list={`${id}-known`} spellCheck={false} placeholder={usual ? `不填就用 ${usual}` : '模型名'} onDone={(m) => change({ [which]: { model: m } })} />
        <datalist id={`${id}-known`}>
          {known.map((m) => (
            <option key={m.id} value={m.id}>
              {m.note}
            </option>
          ))}
        </datalist>
        <button type="button" className="btn btn-sm" disabled={busy} title="向这个服务要一份它提供的模型名" onClick={() => (models ? setModels(null) : void ask())}>
          {busy ? '正在问…' : models ? '收起' : '看看有哪些'}
        </button>
      </Row>
      {error && <p className="set-result is-bad">{`没有拿到模型列表：${error}`}</p>}
      {models && (
        <div className="set-models">
          {models.length > 8 && <input type="search" className="set-input" autoFocus placeholder={`筛选 ${models.length} 个模型…`} aria-label="筛选模型" value={filter} onChange={(e) => setFilter(e.target.value)} />}
          <div role="listbox" aria-label="可用模型">
            {shown.map((m) => (
              <button key={m} type="button" role="option" aria-selected={m === cfg.model} onClick={() => pick(m)}>
                <code>{m}</code>
                {known.find((x) => x.id === m) && <small>{known.find((x) => x.id === m)!.note}</small>}
              </button>
            ))}
            {!shown.length && <p>{`没有匹配「${filter}」的模型`}</p>}
          </div>
        </div>
      )}
    </>
  );
}

export function ServiceRows({ which }: { which: Service }) {
  const cfg = useSettingsStore((s) => s.settings[which])!;
  const change = useSettingsStore((s) => s.change);
  const chooseProvider = useSettingsStore((s) => s.chooseProvider);
  const test = useSettingsStore((s) => s.test);
  const testing = useSettingsStore((s) => s.testing);
  const result = useSettingsStore((s) => s.tests[which]);
  const usual = PROVIDER_PRESETS.find((p) => p.value === cfg.provider)?.base ?? '';
  const address = cfg.base_url || usual;
  return (
    <>
      <Row id={`${which}-provider`} label="服务商" note="每家的地址、Key 和模型分开记着，换来换去不用重填">
        <select id={`set-${which}-provider`} value={cfg.provider} onChange={(e) => void chooseProvider(which, e.target.value)}>
          {PROVIDER_PRESETS.map((p) => (
            <option key={p.value} value={p.value}>
              {cfg.keys?.[p.value] ? `${p.label}（已存 Key）` : p.label}
            </option>
          ))}
        </select>
      </Row>
      <KeyRow which={which} />
      <ModelRow which={which} />
      <Row id={`${which}-url`} label="接口地址" note={usual && address !== usual ? '用的不是官方地址（中转服务）' : '用中转服务时才需要改，一般以 /v1 结尾'}>
        <TextField key={cfg.provider} id={`${which}-url`} value={address} spellCheck={false} placeholder="https://…/v1" onDone={(v) => change({ [which]: { base_url: v || usual } })} />
        {usual && address !== usual && (
          <button type="button" className="btn btn-sm" onClick={() => change({ [which]: { base_url: usual } })}>
            恢复默认
          </button>
        )}
      </Row>
      <div className="set-test">
        <button type="button" className="btn" disabled={!!testing} onClick={() => void test(which)}>
          {testing === which ? '测试中…' : '测试连接'}
        </button>
        {result ? (
          <p className={`set-result ${result.ok ? 'is-ok' : 'is-bad'}`} role="status">
            <Icon name={result.ok ? 'check' : 'alert'} size={14} />
            <span>{result.ok ? `连上了${result.latency_ms != null ? `，用了 ${result.latency_ms} 毫秒` : ''}` : `没有连上：${result.error ?? ''}`}</span>
          </p>
        ) : (
          cfg.configured === false && <p className="set-result">{which === 'api' ? '还没有填 Key，现在不能翻译' : '还没有设置好，现在不能提问和总结'}</p>
        )}
      </div>
    </>
  );
}
