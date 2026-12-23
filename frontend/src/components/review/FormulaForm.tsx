import { useState } from 'react';
import { api } from '../../api/client';
import type { FormulaPart, ReviewCard } from '../../types';
import { Icon } from '../Icon';
import { TeX } from '../Markdown';

/** Putting a formula card right by hand: the model may have misread the page. */
export function FormulaForm({ card, onSaved, onCancel }: { card: ReviewCard; onSaved: (c: ReviewCard) => void; onCancel: () => void }) {
  const [d, setD] = useState({
    name: card.name ?? '',
    tex: card.tex ?? '',
    why: card.why ?? '',
    how: card.how ?? '',
    when: card.when ?? '',
    slip: card.slip ?? '',
    parts: (card.parts ?? []).map((p) => ({ ...p })) as FormulaPart[],
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const part = (i: number, change: Partial<FormulaPart>) => setD({ ...d, parts: d.parts.map((p, k) => (k === i ? { ...p, ...change } : p)) });
  const save = async () => {
    setBusy(true);
    setError('');
    try {
      onSaved(await api.updateCard(card.id, { data: { ...d, parts: d.parts.filter((p) => p.sym.trim() && p.means.trim()) } }));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };
  const area = (label: string, key: 'why' | 'how' | 'when' | 'slip', rows = 2) => (
    <label>
      <span>{label}</span>
      <textarea rows={rows} value={d[key]} onChange={(e) => setD({ ...d, [key]: e.target.value })} />
    </label>
  );
  return (
    <form
      className="rv-form"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <label>
        <span>名称</span>
        <input autoFocus value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} />
      </label>
      <label>
        <span>公式（LaTeX）</span>
        <textarea rows={2} className="rv-code" spellCheck={false} value={d.tex} onChange={(e) => setD({ ...d, tex: e.target.value })} />
      </label>
      <div className="rv-tex">{d.tex.trim() ? <TeX src={d.tex} display /> : null}</div>
      <fieldset>
        <legend>每个量是什么</legend>
        {d.parts.map((p, i) => (
          <div className="rv-form-part" key={i}>
            <input className="rv-code" aria-label="符号" placeholder="符号" value={p.sym} onChange={(e) => part(i, { sym: e.target.value })} />
            <input aria-label="名称" placeholder="名称" value={p.name} onChange={(e) => part(i, { name: e.target.value })} />
            <input aria-label="意思" placeholder="意思" value={p.means} onChange={(e) => part(i, { means: e.target.value })} />
            <input aria-label="单位" placeholder="单位" value={p.unit} onChange={(e) => part(i, { unit: e.target.value })} />
            <button type="button" className="icon-btn" title="去掉这个量" aria-label="去掉这个量" onClick={() => setD({ ...d, parts: d.parts.filter((_, k) => k !== i) })}>
              <Icon name="close" size={13} />
            </button>
          </div>
        ))}
        <button type="button" className="btn btn-xs" onClick={() => setD({ ...d, parts: [...d.parts, { sym: '', name: '', means: '', unit: '' }] })}>
          加一个量
        </button>
      </fieldset>
      {area('为什么需要它', 'why')}
      {area('为什么是这个样子', 'how', 3)}
      {area('什么时候用', 'when')}
      {area('容易错在', 'slip')}
      {error && <p className="rv-error">{error}</p>}
      <div className="rv-form-do">
        <button type="button" className="btn" onClick={onCancel}>
          取消
        </button>
        <button type="submit" className="btn btn-primary" disabled={busy}>
          保存
        </button>
      </div>
    </form>
  );
}
