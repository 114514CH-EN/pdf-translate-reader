import { useEffect, useMemo, useRef } from 'react';
import { needsSetup } from '../../lib/needsSetup';
import { goTo, useLibraryStore } from '../../stores/library';
import { useViewStore } from '../../stores/view';
import type { CourseSource, LibraryDocHits } from '../../types';
import { Icon } from '../Icon';
import { DocRefs, Markdown } from '../Markdown';
import './library.css';

const pagesLine = (d: LibraryDocHits) => {
  const shown = [...d.pages].sort((a, b) => a - b);
  return shown.length ? `第 ${shown.slice(0, 8).join('、')} 页${shown.length > 8 ? ' 等' : ''}` : '';
};

function Results() {
  const found = useLibraryStore((s) => s.found);
  const searching = useLibraryStore((s) => s.searching);
  const q = useLibraryStore((s) => s.q);
  const setTab = useLibraryStore((s) => s.setTab);
  const ask = useLibraryStore((s) => s.ask);
  if (!q.trim())
    return (
      <div className="lib-empty">
        <p>输入要找的词：原文、译文和你自己的笔记都会找。</p>
        <p>想问「这个概念在哪几讲出现过」，切到「提问」。</p>
      </div>
    );
  if (!found) return <div className="lib-empty">{searching ? '正在找…' : ''}</div>;
  const more = (
    <button
      type="button"
      className="link-btn"
      onClick={() => {
        setTab('ask');
        void ask(q);
      }}
    >
      让助手来回答
    </button>
  );
  if (!found.docs.length)
    return (
      <div className="lib-empty">
        <p>{`没有哪份文档里有「${found.q}」`}</p>
        <p>
          <span>换个说法再试，或者</span>
          {more}
        </p>
      </div>
    );
  return (
    <div className="lib-results">
      <div className="lib-sum">
        <span>{`${found.docs.length} 份文档，${found.total} 处`}</span>
        {found.how === 'words' && <span>没有完全一样的，下面是包含这几个词的段落</span>}
        {more}
      </div>
      {found.docs.map((d) => (
        <section key={d.doc_id}>
          <header>
            <button type="button" className="lib-doc" onClick={() => void goTo(d.doc_id, d.pages[0] ?? 1)}>
              <Icon name="page" size={14} />
              <span className="lib-doc-title">{d.title}</span>
            </button>
            <small>{[d.week ? `第 ${d.week} 周` : '', `${d.total} 处`, pagesLine(d)].filter(Boolean).join('，')}</small>
          </header>
          {d.hits.map((h, i) => (
            <button
              key={`${h.block_id}-${h.field}-${i}`}
              type="button"
              className="lib-hit"
              onClick={() => void goTo(d.doc_id, h.page_no ?? 1, { y: h.y, blockId: h.block_id, pane: h.field === 'tgt' ? 'tgt' : 'src' })}
            >
              <span className="lib-hit-where">{h.field === 'note' ? '笔记' : h.page_no ? `第 ${h.page_no} 页` : ''}</span>
              <span className="lib-hit-text">
                {h.pre}
                <mark>{h.match}</mark>
                {h.post}
              </span>
            </button>
          ))}
          {d.total > d.hits.length && <div className="lib-rest">{`这份文档里还有 ${d.total - d.hits.length} 处`}</div>}
        </section>
      ))}
    </div>
  );
}

function Sources({ sources }: { sources: CourseSource[] }) {
  if (!sources.length) return null;
  return (
    <div className="lib-sources">
      {sources.map((s) => (
        <div key={s.n}>
          <button type="button" className="lib-doc" onClick={() => void goTo(s.doc_id, s.pages[0] ?? 1)}>
            <Icon name="page" size={13} />
            <span className="lib-doc-title">{s.title}</span>
          </button>
          <span>
            {s.pages.slice(0, 10).map((p) => (
              <button key={p} type="button" className="page-ref" onClick={() => void goTo(s.doc_id, p)}>
                {`p${p}`}
              </button>
            ))}
          </span>
        </div>
      ))}
    </div>
  );
}

function Conversation() {
  const messages = useLibraryStore((s) => s.messages);
  const answering = useLibraryStore((s) => s.answering);
  const words = useLibraryStore((s) => s.words);
  const setTab = useLibraryStore((s) => s.setTab);
  const setQ = useLibraryStore((s) => s.setQ);
  const box = useRef<HTMLDivElement>(null);
  const length = messages.reduce((n, m) => n + m.content.length, 0);
  useEffect(() => {
    const el = box.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length, length]);
  if (!messages.length)
    return (
      <div className="lib-empty">
        <p>问整门课的问题，回答会写明在哪份讲义的第几页，点一下就过去。</p>
        <ul>
          {['这个概念在哪几讲出现过？', '把这几周的内容按主题串起来', '考前最该看哪几页，为什么？'].map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
        <p>每问一次调用两次阅读助手的模型：先想要找哪些词，再根据找到的段落回答。</p>
      </div>
    );
  return (
    <div className="lib-chat" ref={box}>
      {messages.map((m, i) => {
        const writing = answering && i === messages.length - 1;
        if (m.role === 'user')
          return (
            <h3 key={i} className="lib-question">
              {m.content}
            </h3>
          );
        const by = new Map((m.sources ?? []).map((s) => [s.n, s]));
        const cited = new Set([...m.content.matchAll(/\[(\d+)\s*p\d+/g)].map((x) => Number(x[1])));
        return (
          <div key={i} className={`lib-answer${m.error ? ' is-error' : ''}`}>
            {writing && !m.content && (
              <p className="lib-looking">{words.length ? `正在讲义里找：${words.slice(0, 6).join('、')}` : '正在想要找哪些词…'}</p>
            )}
            <DocRefs.Provider value={{ title: (n) => by.get(n)?.title, open: (n, p) => by.has(n) && void goTo(by.get(n)!.doc_id, p) }}>
              <Markdown text={m.content} />
            </DocRefs.Provider>
            {!writing && <Sources sources={(m.sources ?? []).filter((s) => cited.has(s.n))} />}
            {m.error && needsSetup(m.content) && (
              <button type="button" className="btn btn-sm" onClick={() => useViewStore.getState().openSettings('assistant')}>
                去设置
              </button>
            )}
          </div>
        );
      })}
      {!answering && (
        <button
          type="button"
          className="link-btn lib-back"
          onClick={() => {
            setQ('');
            setTab('search');
          }}
        >
          回到搜索
        </button>
      )}
    </div>
  );
}

/** Looking through a whole course (or every document): find words, or ask. */
export function LibraryWindow() {
  const open = useLibraryStore((s) => s.open);
  const tab = useLibraryStore((s) => s.tab);
  const q = useLibraryStore((s) => s.q);
  const scope = useLibraryStore((s) => s.scope);
  const courses = useLibraryStore((s) => s.courses);
  const answering = useLibraryStore((s) => s.answering);
  const hasTalk = useLibraryStore((s) => s.messages.length > 0);
  const { setTab, setQ, setScope, closeLibrary, ask, stopAnswer, clearChat } = useLibraryStore.getState();
  const input = useRef<HTMLInputElement>(null);
  const composing = useRef(false);
  const name = useMemo(() => courses.find((c) => c.id === scope)?.name, [courses, scope]);

  useEffect(() => {
    if (!open) return;
    window.setTimeout(() => input.current?.select(), 30);
    const onKey = (e: KeyboardEvent) => {
      if (useViewStore.getState().settingsOpen) return;
      if (e.key === 'Escape') {
        e.stopPropagation();
        closeLibrary();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, closeLibrary]);
  if (!open) return null;

  const send = () => {
    if (!q.trim() || answering) return;
    setTab('ask');
    void ask(q);
    setQ('');
  };
  return (
    <div className="modal-backdrop lib-backdrop" onMouseDown={(e) => e.target === e.currentTarget && closeLibrary()}>
      <div className="modal lib-window" role="dialog" aria-modal="true" aria-label="在全部文档里搜索或提问">
        <div className="lib-top">
          <Icon name={tab === 'ask' ? 'chat' : 'search'} size={18} />
          <input
            ref={input}
            value={q}
            spellCheck={false}
            autoComplete="off"
            placeholder={tab === 'ask' ? '问一个问题，Enter 发送' : '找一个词、一个公式里的符号、一句话'}
            aria-label={tab === 'ask' ? '向整门课提问' : '在全部文档里找'}
            onChange={(e) => setQ(e.target.value)}
            onCompositionStart={() => (composing.current = true)}
            onCompositionEnd={() => (composing.current = false)}
            onKeyDown={(e) => {
              // Enter while an IME (拼音) is composing only confirms the candidate
              if (e.key !== 'Enter' || composing.current || e.nativeEvent.isComposing || e.keyCode === 229) return;
              e.preventDefault();
              if (tab === 'ask' || e.ctrlKey || e.metaKey) send();
              else document.querySelector<HTMLButtonElement>('.lib-hit')?.focus();
            }}
          />
          {tab === 'ask' &&
            (answering ? (
              <button type="button" className="btn btn-sm" onClick={stopAnswer}>
                停止
              </button>
            ) : (
              <button type="button" className="btn btn-primary btn-sm" disabled={!q.trim()} onClick={send}>
                发送
              </button>
            ))}
          <button type="button" className="icon-btn" title="关闭（Esc）" aria-label="关闭" onClick={closeLibrary}>
            <Icon name="close" size={16} />
          </button>
        </div>
        <div className="lib-sub">
          <div className="seg seg-sm" role="tablist">
            <button type="button" role="tab" aria-selected={tab === 'search'} className={tab === 'search' ? 'active' : ''} onClick={() => setTab('search')}>
              搜索
            </button>
            <button type="button" role="tab" aria-selected={tab === 'ask'} className={tab === 'ask' ? 'active' : ''} onClick={() => setTab('ask')}>
              提问
            </button>
          </div>
          <select aria-label="范围" value={scope ?? 'all'} disabled={answering} onChange={(e) => setScope(e.target.value === 'all' ? null : Number(e.target.value))} title={name}>
            <option value="all">全部文档</option>
            {courses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          {tab === 'ask' && hasTalk && !answering && (
            <button type="button" className="link-btn lib-clear" onClick={() => void clearChat()}>
              清空对话
            </button>
          )}
        </div>
        <div className="lib-body">{tab === 'search' ? <Results /> : <Conversation />}</div>
      </div>
    </div>
  );
}
