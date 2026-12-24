/**
 * 设置. One page for each thing one would look for, the same rows everywhere, and no 保存:
 * a change counts as soon as it is made (stores/settings.ts), the head of the window says so.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { en, getLang } from '../../lib/i18n';
import { SHORTCUT_GROUPS, SHORTCUT_LABELS } from '../../lib/shortcuts';
import { isPetMode } from '../../pet/mode';
import { useSettingsStore } from '../../stores/settings';
import { useViewStore, type SettingsTab } from '../../stores/view';
import { Icon } from '../Icon';
import { KeysPage } from './Keys';
import { AssistantPage, LookPage, PetPage, ReadingPage, ReviewPage, TranslatePage } from './pages';
import { AboutPage, DataPage } from './Program';
import { canThink } from './Service';
import { UsagePage } from './Usage';
import './settings.css';

interface PageInfo {
  id: SettingsTab;
  label: string;
  icon: string;
  page: () => ReactNode;
  /** begins another group in the list */
  gap?: boolean;
  /** nothing on it is a setting to be saved */
  quiet?: boolean;
}

const PAGES: PageInfo[] = [
  { id: 'look', label: '外观', icon: 'palette', page: LookPage },
  { id: 'reading', label: '阅读', icon: 'book', page: ReadingPage },
  { id: 'review', label: '复习', icon: 'cards', page: ReviewPage },
  { id: 'pet', label: '小页', icon: 'sparkle', page: PetPage },
  { id: 'keys', label: '快捷键', icon: 'keyboard', page: KeysPage },
  { id: 'translate', label: '翻译', icon: 'translate', page: TranslatePage, gap: true },
  { id: 'assistant', label: '阅读助手', icon: 'chat', page: AssistantPage },
  { id: 'usage', label: '用量与费用', icon: 'coin', page: UsagePage },
  { id: 'data', label: '数据与备份', icon: 'library', page: DataPage, gap: true, quiet: true },
  { id: 'about', label: '关于与更新', icon: 'help', page: AboutPage, quiet: true },
];

/** What can be looked for: page, row, its name there, and other words one might use for it. */
export const FINDABLE: [SettingsTab, string, string, string?][] = [
  ['look', 'theme', '主题', '皮肤 颜色 暗色 深色 夜间 电子墨水 护眼 背景 水墨 蓝图 书房 像素 手帐 theme dark'],
  ['look', 'follow', '跟随系统', '主题 自动 亮色 暗色'],
  ['look', 'paper', '文档的纸面', '页面颜色 夜间 反色 灰度 原色 黑白 白纸'],
  ['look', 'lang', '界面语言', '英文 中文 English language'],
  ['reading', 'start', '打开软件时', '启动 首页 上次'],
  ['reading', 'turn', '翻页动画', '仿真 书页'],
  ['reading', 'leading', '行距', '电子书 排版'],
  ['reading', 'face', '字体', '宋体 黑体 电子书 排版 font'],
  ['reading', 'cols', '宽屏时', '两栏 分栏 电子书'],
  ['review', 'per-day', '每天最多', '复习 卡片 数量'],
  ['review', 'new-per-day', '其中新卡片', '复习 数量'],
  ['review', 'all-cards', '全部卡片', '复习 停用 修改'],
  ['pet', 'presence', '小页在哪', '桌宠 宠物 隐藏 安静 关闭 pet'],
  ['pet', 'tips', '主动提示', '桌宠 别再提示 打扰'],
  ['pet', 'goal', '每天读几页', '目标'],
  ['pet', 'dress', '样子', '换装 头饰 大小 图片 皮肤'],
  ['pet', 'climbs', '爬到书页上', '桌宠'],
  ['pet', 'bounce', '弹跳', '桌宠 物理'],
  ['pet', 'inertia', '惯性', '桌宠 物理'],
  ['pet', 'poke', '能被鼠标撞开', '桌宠 物理'],
  ['pet', 'gravity', '重力', '桌宠 物理 月球 羽毛'],
  ['translate', 'api-provider', '服务商', '翻译 DeepSeek OpenAI 通义 Kimi Ollama 本地'],
  ['translate', 'api-key', 'API Key', '翻译 密钥 key'],
  ['translate', 'api-model', '模型', '翻译 model'],
  ['translate', 'api-url', '接口地址', '翻译 Base URL 中转'],
  ['translate', 'target', '新文档翻译成', '目标语言 日语 英语 韩语'],
  ['translate', 'style', '译文风格', '学术 通用'],
  ['translate', 'thinking', '思考模式', '翻译 推理'],
  ['translate', 'estimate', '翻译全文前先看估算', '费用 token 不再显示'],
  ['translate', 'images', '翻译图片里的文字', '图表 截图'],
  ['assistant', 'assistant-provider', '服务商', '阅读助手 DeepSeek OpenAI 通义 Kimi Ollama 本地'],
  ['assistant', 'assistant-key', 'API Key', '阅读助手 密钥 key'],
  ['assistant', 'assistant-model', '模型', '阅读助手 model'],
  ['assistant', 'reply-lang', '回答语言', '阅读助手'],
  ['assistant', 'length', '回答长度', '阅读助手 token'],
  ['assistant', 'context', '参考多少原文', '阅读助手 上下文'],
  ['assistant', 'asst-thinking', '思考模式', '阅读助手 推理'],
  ['assistant', 'temperature', '创造性', '温度 严谨 发散'],
  ['usage', 'usage', '用量', 'token 费用 花了多少钱'],
  ['usage', 'prices', '每个模型的单价', '价格 费用'],
  ['usage', 'currency', '货币', '人民币 美元 英镑'],
  ['usage', 'peak', '按 DeepSeek 峰谷时段计价', '高峰 空闲'],
  ['data', 'backup', '现在备份一次', '备份'],
  ['data', 'restore', '恢复到某一次', '备份 还原 找回'],
  ['data', 'folder', '备份文件夹', '位置 路径'],
  ['about', 'update', '软件更新', '版本 升级 新版本'],
  ['about', 'quit', '退出程序', '关闭'],
  ...SHORTCUT_GROUPS.flatMap((g) => g.items.map((a): [SettingsTab, string, string, string] => ['keys', `key-${a}`, SHORTCUT_LABELS[a], '快捷键 键盘'])),
];

const english = (text: string) => (getLang() === 'en' ? (en(text) ?? text) : text);

function SaveState() {
  const state = useSettingsStore((s) => s.saveState);
  const error = useSettingsStore((s) => s.saveError);
  const save = useSettingsStore((s) => s.save);
  if (state === 'error') {
    return (
      <span className="set-state is-bad" role="alert" title={error}>
        没有保存成功
        <button type="button" className="link-btn" onClick={() => void save()}>
          再试一次
        </button>
      </span>
    );
  }
  return (
    <span className="set-state" role="status">
      {state === 'saving' ? '正在保存…' : state === 'saved' ? '已保存' : '改了就会保存'}
    </span>
  );
}

export function SettingsWindow() {
  const tab = useViewStore((s) => s.settingsTab);
  const openSettings = useViewStore((s) => s.openSettings);
  const setOpen = useViewStore((s) => s.setSettingsOpen);
  const newVersion = useViewStore((s) => s.newVersion);
  const load = useSettingsStore((s) => s.load);
  const save = useSettingsStore((s) => s.save);
  const loaded = useSettingsStore((s) => s.loaded);
  const settings = useSettingsStore((s) => s.settings);
  const [query, setQuery] = useState('');
  const body = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const pages = useMemo(() => PAGES.filter((p) => p.id !== 'pet' || isPetMode()), []);
  const at = pages.find((p) => p.id === tab) ?? pages[0];

  useEffect(() => {
    void load();
    useSettingsStore.setState((s) => (s.saveState === 'error' ? s : { saveState: '' }));
    const before = document.activeElement as HTMLElement | null;
    frame.current?.focus({ preventScroll: true });
    return () => {
      void save(); // what is still waiting goes now
      before?.focus?.({ preventScroll: true });
    };
  }, [load, save]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [setOpen]);
  useEffect(() => {
    if (!useViewStore.getState().settingsRow) body.current?.scrollTo({ top: 0 });
  }, [tab]);

  const q = query.trim().toLowerCase();
  const found = useMemo(() => {
    if (!q) return [];
    const words = q.split(/\s+/);
    return FINDABLE.filter(([t, row, name, also]) => {
      if ((row === 'thinking' && !canThink(settings.api)) || (row === 'asst-thinking' && !canThink(settings.assistant))) return false; // not there now
      const page = pages.find((p) => p.id === t);
      if (!page) return false;
      const text = [name, also ?? '', page.label, english(name), english(page.label)].join(' ').toLowerCase();
      return words.every((w) => text.includes(w));
    }).slice(0, 12);
  }, [q, pages, settings.api, settings.assistant]);
  const go = (t: SettingsTab, row: string) => {
    setQuery('');
    openSettings(t, row);
  };
  /** what still has to be set up, and what is new */
  const dot = (id: SettingsTab) =>
    (id === 'translate' && settings.api.configured === false && '还没有设置') ||
    (id === 'assistant' && settings.assistant?.configured === false && '还没有设置') ||
    (id === 'about' && newVersion && `有新版本 v${newVersion}`) ||
    '';

  return (
    <div className="modal-backdrop set-backdrop" onMouseDown={(e) => e.target === e.currentTarget && setOpen(false)}>
      <div ref={frame} className="modal set-window" role="dialog" aria-modal="true" aria-label="设置" tabIndex={-1}>
        <nav className="set-nav" aria-label="设置分类">
          <h2>设置</h2>
          <label className="set-find">
            <Icon name="search" size={13} />
            <input
              type="search"
              placeholder="找设置…"
              aria-label="找设置"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && found[0]) go(found[0][0], found[0][1]);
                if (e.key === 'Escape' && query) {
                  e.stopPropagation();
                  setQuery('');
                }
              }}
            />
          </label>
          <div className="set-pages">
            {pages.map((p) => (
              <button key={p.id} type="button" className={`settings-nav-btn${p.gap ? ' is-gap' : ''}${!q && at.id === p.id ? ' active' : ''}`} aria-current={!q && at.id === p.id ? 'page' : undefined} onClick={() => go(p.id, '')}>
                <Icon name={p.icon} size={15} />
                <span>{p.label}</span>
                {dot(p.id) && <i className="nav-dot" title={dot(p.id)} />}
              </button>
            ))}
          </div>
        </nav>
        <div className="set-main">
          <header className="set-head">
            <h3>{q ? '找到的设置' : at.label}</h3>
            {!at.quiet && !q && <SaveState />}
            <button type="button" className="btn btn-icon" aria-label="关闭" title="关闭（Esc）" onClick={() => setOpen(false)}>
              <Icon name="close" size={14} />
            </button>
          </header>
          <div ref={body} className="set-body">
            {q ? (
              <div className="set-found">
                {found.map(([t, row, name]) => (
                  <button key={`${t}-${row}`} type="button" onClick={() => go(t, row)}>
                    <span>{name}</span>
                    <small>{pages.find((p) => p.id === t)!.label}</small>
                  </button>
                ))}
                {!found.length && <p className="set-lead">没有叫这个的设置，换个词试试。</p>}
              </div>
            ) : (
              loaded && <at.page key={at.id} />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
