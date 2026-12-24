/** 用量与费用: what has been used, and the prices it is worked out with. */
import { useCallback, useEffect, useState } from 'react';
import { api as client } from '../../api/client';
import { useSettingsStore } from '../../stores/settings';
import type { ModelPrice, PricingSettings, UsageSummary } from '../../types';
import { Row, Section, Select, Switch, TextField } from './parts';

const PURPOSE: Record<string, string> = {
  translate: '翻译',
  assistant: '阅读助手问答',
  summary: '文档总结',
  lookup: '划词查询',
  glossary: '术语抽取',
  polish: '一致性润色',
  study: '公式卡和自测题',
  test: '连接测试',
  other: '其他',
};

function tokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 10_000) return `${(n / 1000).toFixed(1)}k`;
  return n.toLocaleString();
}
function money(v: number | null | undefined, cur: string): string {
  if (v == null) return '—';
  return `${cur}${v < 0.01 && v > 0 ? v.toFixed(4) : v.toFixed(2)}`;
}
/** Peak hours (given in the provider's own time) on this computer's clock: "1:00–4:00、6:00–10:00". */
function localPeak(peak: PricingSettings['peak']): string {
  const off = peak?.utc_offset ?? 8;
  const at = (h: number) => {
    const d = new Date();
    d.setUTCHours(Math.floor(h - off), Math.round((h % 1) * 60), 0, 0);
    return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  };
  return (peak?.ranges ?? []).map(([a, b]) => `${at(a)}–${at(b)}`).join('、');
}

type Price = 'in' | 'in_hit' | 'out' | 'peak_mult';
const COLS: [Price, string, string][] = [
  ['in', '输入', '输入单价（缓存未命中）'],
  ['in_hit', '输入（命中缓存）', '输入单价（缓存命中）'],
  ['out', '输出', '输出单价'],
  ['peak_mult', '高峰倍率', '高峰倍率'],
];

export function UsagePage() {
  const settings = useSettingsStore((s) => s.settings);
  const save = useSettingsStore((s) => s.save);
  const pricing: PricingSettings = settings.pricing ?? { currency: '¥', models: {} };
  const preset = settings.pricing_presets?.deepseek;
  const [days, setDays] = useState(30);
  const [data, setData] = useState<UsageSummary | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(() => !Object.keys(pricing.models).length);
  const load = useCallback(
    () =>
      client
        .getUsage(days)
        .then((d) => {
          setData(d);
          setError('');
        })
        .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e))),
    [days],
  );
  useEffect(() => void load(), [load]);

  const put = (next: PricingSettings) => void save({ pricing: next }).then((ok) => (ok ? load() : undefined));
  const models = [...new Set([settings.api.model, settings.assistant?.model, ...Object.keys(pricing.models), ...(data?.groups.map((g) => g.model) ?? [])].filter((m): m is string => !!m))];
  const setPrice = (model: string, key: Price, text: string) => {
    const v = text === '' ? undefined : Math.max(0, Number(text) || 0);
    const next = { ...(pricing.models[model] ?? { in: 0, out: 0 }), [key]: v } as ModelPrice;
    put({ ...pricing, models: { ...pricing.models, [model]: next } });
  };
  /** the official prices, also for the look-alike names that relay services use */
  const fill = () => {
    if (!preset) return;
    const next = { ...pricing.models, ...preset.models };
    for (const m of models) {
      const low = m.toLowerCase();
      if (!low.includes('deepseek') || next[m]) continue;
      if (low.includes('flash')) next[m] = { ...preset.models['deepseek-flash'] };
      else if (low.includes('pro')) next[m] = { ...preset.models['deepseek-v4-pro'] };
    }
    put({ ...pricing, currency: '¥', models: next, peak: { ...preset.peak, enabled: true } });
  };
  const cur = data?.currency ?? pricing.currency;
  const most = Math.max(1, ...(data?.by_day.map((d) => d.tokens) ?? [1]));

  return (
    <>
      <Section>
        <div className="usage-head" data-row="usage">
          <div>
            <div className="usage-big">{data ? tokens(data.total_tokens) : '…'}</div>
            <div className="usage-sub">token</div>
          </div>
          <div>
            <div className="usage-big">{data ? money(data.total_cost, cur) : '…'}</div>
            <div className="usage-sub">{data?.total_cost == null ? '填写单价后显示费用' : '估算费用'}</div>
          </div>
          <select value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="统计范围">
            <option value={1}>今天</option>
            <option value={7}>最近 7 天</option>
            <option value={30}>最近 30 天</option>
            <option value={365}>最近一年</option>
          </select>
        </div>
        {error && <p className="set-result is-bad">{error}</p>}
        {data && data.by_day.length > 1 && (
          <div className="usage-bars" aria-label="每日用量">
            {data.by_day.map((d) => (
              <div key={d.date} className="usage-bar" title={`${d.date}：${tokens(d.tokens)} token`}>
                <span style={{ height: `${Math.max(4, (d.tokens / most) * 100)}%` }} />
              </div>
            ))}
          </div>
        )}
      </Section>
      {data && !data.groups.length && <p className="set-lead">这段时间还没有调用记录。</p>}
      {data && data.groups.length > 0 && (
        <Section title="花在哪">
          <table className="usage-table">
            <thead>
              <tr>
                <th>用途</th>
                <th>模型</th>
                <th>调用</th>
                <th>输入</th>
                <th>命中缓存</th>
                <th>输出</th>
                <th>费用</th>
              </tr>
            </thead>
            <tbody>
              {data.groups.map((g) => (
                <tr key={`${g.purpose}-${g.model}`}>
                  <td>{PURPOSE[g.purpose] ?? g.purpose}</td>
                  <td>{g.model ?? '—'}</td>
                  <td>{g.calls}</td>
                  <td title={g.estimated ? '服务商未返回用量，按字数估算' : undefined}>
                    {tokens(g.prompt_tokens)}
                    {g.estimated ? '*' : ''}
                  </td>
                  <td>{g.cache_hit_tokens ? tokens(g.cache_hit_tokens) : '—'}</td>
                  <td>{tokens(g.completion_tokens)}</td>
                  <td title={g.peak_calls ? `${g.peak_calls} 次在高峰时段` : undefined}>{money(g.cost, cur)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {data.groups.some((g) => g.estimated) && <p className="set-foot">* 服务商没有返回用量，按字数估算。</p>}
        </Section>
      )}
      {data && data.by_doc.length > 0 && (
        <Section title="哪些文档">
          <div className="usage-docs">
            {[...data.by_doc.filter((d) => d.doc_id).slice(0, 6), ...data.by_doc.filter((d) => !d.doc_id)].map((d) => (
              <div key={d.doc_id} className={`usage-doc-row${d.doc_id ? '' : ' is-gone'}`}>
                {d.doc_id ? <span className="usage-doc-name">{d.title}</span> : <span>已经删除的文档</span>}
                <span>{tokens(d.tokens)}</span>
                <span>{money(d.cost, cur)}</span>
              </div>
            ))}
          </div>
        </Section>
      )}
      <Section title="单价" note="每 100 万 token 的价格。经常调整，请按服务商官网填；用中转服务就按中转商的价格填。">
        <Row id="currency" label="货币">
          <Select id="currency" value={pricing.currency} options={[['¥', '人民币 ¥'], ['$', '美元 $'], ['£', '英镑 £']]} onChange={(currency) => put({ ...pricing, currency })} />
        </Row>
        {preset && (
          <Row act id="preset" label="DeepSeek 官方价格" note={`${preset.as_of ?? ''} 的价格，含缓存命中价和高峰倍率`}>
            <button id="set-preset" type="button" className="btn btn-sm" onClick={fill}>
              填入
            </button>
          </Row>
        )}
        {models.length > 0 && (
          <Row act id="prices" label="每个模型的单价" note={open ? undefined : `${models.length} 个模型`}>
            <button id="set-prices" type="button" className="btn btn-sm" aria-expanded={open} onClick={() => setOpen(!open)}>
              {open ? '收起' : '查看和修改'}
            </button>
          </Row>
        )}
        {open && models.length > 0 && (
          <table className="usage-table price-table">
            <thead>
              <tr>
                <th>模型</th>
                {COLS.map(([k, head]) => (
                  <th key={k}>{head}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {models.map((m) => (
                <tr key={m}>
                  <td>{m}</td>
                  {COLS.map(([k, , label]) => (
                    <td key={k}>
                      <TextField
                        id={`price-${m}-${k}`}
                        type="number"
                        min={k === 'peak_mult' ? 1 : 0}
                        step="any"
                        aria-label={`${m} ${label}`}
                        placeholder={k === 'in_hit' ? '同左' : k === 'peak_mult' ? '1' : ''}
                        value={String(pricing.models[m]?.[k] ?? '')}
                        onDone={(v) => setPrice(m, k, v)}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <Row
          id="peak"
          label="按 DeepSeek 峰谷时段计价"
          note={
            pricing.peak?.enabled
              ? `现在是${data?.peak_now ? '高峰' : '空闲'}时段。换算成你电脑的时间，高峰是 ${localPeak(pricing.peak)}（周一至周五，法定节假日认不出来）`
              : '北京时间周一至周五 9:00–12:00、14:00–18:00 价格乘以高峰倍率'
          }
        >
          <Switch id="peak" on={!!pricing.peak?.enabled} onChange={(enabled) => put({ ...pricing, peak: { ...(preset?.peak ?? {}), ...pricing.peak, enabled } })} />
        </Row>
      </Section>
    </>
  );
}
