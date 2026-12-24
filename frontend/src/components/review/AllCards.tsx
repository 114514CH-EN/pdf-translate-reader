import { useEffect, useMemo, useState } from 'react';
import { api } from '../../api/client';
import { studyDay, useReviewStore } from '../../stores/review';
import { useViewStore } from '../../stores/view';
import type { CardKind, ReviewCard } from '../../types';
import { Icon } from '../Icon';
import { InlineMarkdown } from '../Markdown';
import { Back, Front, KIND_NAME } from './CardFace';
import { goToSource } from './Deck';
import { FormulaForm } from './FormulaForm';

const titleOf = (c: ReviewCard) => (c.kind === 'formula' ? c.name : c.kind === 'quiz' ? c.q : c.front) ?? '';

export function when(c: ReviewCard, today = studyDay()): string {
  if (c.state === 'off') return '不再问';
  if (c.state === 'kept') return '答对过';
  if (c.state === 'new' || !c.due_on) return '还没问过';
  const n = Math.round((Date.parse(c.due_on) - Date.parse(today)) / 86_400_000);
  return n <= 0 ? '今天' : n === 1 ? '明天' : `${n} 天后`;
}

/** Every card there is: find one, look at it, stop asking it, put a formula card right. */
export function AllCards() {
  const [cards, setCards] = useState<ReviewCard[] | null>(null);
  const [error, setError] = useState('');
  const [kind, setKind] = useState<CardKind | 'all'>('all');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<number | null>(null);
  const [editing, setEditing] = useState(false);
  const prefs = useReviewStore((s) => s.today?.prefs);
  const refresh = useReviewStore((s) => s.refresh);
  const toast = useViewStore((s) => s.toast);
  useEffect(() => {
    api
      .reviewCards()
      .then(setCards)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
    if (!useReviewStore.getState().today) void refresh();
  }, [refresh]);

  const kinds = useMemo(() => {
    const n: Record<string, number> = {};
    for (const c of cards ?? []) n[c.kind] = (n[c.kind] ?? 0) + 1;
    return n;
  }, [cards]);
  const needle = q.trim().toLowerCase();
  const list = (cards ?? []).filter(
    (c) => (kind === 'all' || c.kind === kind) && (!needle || [titleOf(c), c.back, c.context, c.doc_title, c.why, c.how].some((t) => String(t ?? '').toLowerCase().includes(needle))),
  );
  const put = (c: ReviewCard) => setCards((all) => (all ?? []).map((x) => (x.id === c.id ? c : x)));
  const fail = (e: unknown) => toast(e instanceof Error ? e.message : String(e), 'error');
  const setPrefs = (p: { per_day?: number; new_per_day?: number }) => void api.reviewPrefs(p).then(() => refresh()).catch(fail);

  if (error) return <div className="rv-all"><div className="rv-note">{error}</div></div>;
  if (!cards) return <div className="rv-all"><div className="rv-note">正在读卡片…</div></div>;
  return (
    <div className="rv-all">
      <div className="rv-all-bar">
        <div className="rv-kinds" role="group" aria-label="种类">
          <button type="button" aria-pressed={kind === 'all'} onClick={() => setKind('all')}>
            {`全部 ${cards.length}`}
          </button>
          {(['term', 'formula', 'highlight', 'quiz'] as CardKind[])
            .filter((k) => kinds[k])
            .map((k) => (
              <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)}>
                {`${KIND_NAME[k]} ${kinds[k]}`}
              </button>
            ))}
        </div>
        <label className="home-search">
          <Icon name="search" size={13} />
          <input placeholder="在卡片里找…" aria-label="在卡片里找" spellCheck={false} value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
      </div>
      {!cards.length && <div className="rv-note">还没有卡片。去「今天」开始第一轮，术语会自己排进来。</div>}
      {!!cards.length && !list.length && <div className="rv-note">没有找到</div>}
      <ul className="rv-list">
        {list.slice(0, 400).map((c) => {
          const on = open === c.id;
          return (
            <li key={c.id} className={`${on ? 'is-open' : ''}${c.state === 'off' ? ' is-off' : ''}`}>
              <button
                type="button"
                className="rv-row"
                aria-expanded={on}
                onClick={() => {
                  setOpen(on ? null : c.id);
                  setEditing(false);
                }}
              >
                <span className="rv-row-kind">{KIND_NAME[c.kind]}</span>
                <span className="rv-row-title rv-content">
                  <InlineMarkdown text={titleOf(c)} />
                </span>
                <span className="rv-row-doc">{c.doc_title}</span>
                <span className="rv-row-when">{when(c)}</span>
              </button>
              {on && (
                <div className="rv-row-body">
                  {editing ? (
                    <FormulaForm
                      card={c}
                      onCancel={() => setEditing(false)}
                      onSaved={(x) => {
                        put(x);
                        setEditing(false);
                      }}
                    />
                  ) : (
                    <>
                      <div className="rv-content">
                        {c.kind !== 'formula' && c.kind !== 'quiz' && <Front card={c} shown />}
                        {c.kind === 'quiz' && !!c.options?.length && <p className="rv-answer">{<InlineMarkdown text={c.options[c.answer as number]} />}</p>}
                        <Back card={c} />
                      </div>
                      <div className="rv-row-do">
                        {c.page_no && c.doc_id && (
                          <button type="button" className="btn btn-xs" onClick={() => goToSource(c)}>
                            {`看原文第 ${c.page_no} 页`}
                          </button>
                        )}
                        {c.kind === 'formula' && (
                          <button type="button" className="btn btn-xs" onClick={() => setEditing(true)}>
                            改内容
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn btn-xs"
                          onClick={() => void api.updateCard(c.id, { state: c.state === 'off' ? 'on' : 'off', day: studyDay() }).then(put).catch(fail)}
                        >
                          {c.state === 'off' ? '重新开始问' : '不再问这张'}
                        </button>
                        {(c.kind === 'formula' || c.kind === 'quiz') && (
                          <button
                            type="button"
                            className="btn btn-xs danger"
                            onClick={() =>
                              void api
                                .deleteCard(c.id)
                                .then(() => {
                                  setCards((all) => (all ?? []).filter((x) => x.id !== c.id));
                                  setOpen(null);
                                })
                                .catch(fail)
                            }
                          >
                            删除
                          </button>
                        )}
                      </div>
                    </>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {prefs && (
        <div className="rv-prefs">
          <label>
            每天最多
            <select value={prefs.per_day} onChange={(e) => setPrefs({ per_day: Number(e.target.value) })}>
              {[...new Set([10, 20, 30, 50, prefs.per_day])].sort((a, b) => a - b).map((n) => (
                <option key={n} value={n}>
                  {`${n} 张`}
                </option>
              ))}
            </select>
          </label>
          <label>
            其中新卡片
            <select value={prefs.new_per_day} onChange={(e) => setPrefs({ new_per_day: Number(e.target.value) })}>
              {[...new Set([0, 3, 6, 10, 15, prefs.new_per_day])].sort((a, b) => a - b).map((n) => (
                <option key={n} value={n}>
                  {`${n} 张`}
                </option>
              ))}
            </select>
          </label>
          <span>术语和划线会从最近三周读过的文档里自己排进来</span>
        </div>
      )}
    </div>
  );
}
