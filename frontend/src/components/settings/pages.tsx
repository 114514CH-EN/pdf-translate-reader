/** 外观, 阅读, 复习, 小页, 翻译, 阅读助手. The rest: Keys.tsx, Usage.tsx, Program.tsx. */
import { useEffect, useState } from 'react';
import { api as client } from '../../api/client';
import { getLang, setLang } from '../../lib/i18n';
import { resolveTheme, THEME_GROUPS, THEMES, type ThemeMode } from '../../lib/theme';
import { GOAL_CHOICES } from '../../pet/companion';
import { loadPetOptions, PET_CHANGED_EVENT, PET_DRESS_EVENT, setPetOptions, type PetOptions } from '../../pet/options';
import { loadPhysics, savePhysics, type PhysicsSettings } from '../../pet/physics';
import { useReviewStore } from '../../stores/review';
import { useSettingsStore } from '../../stores/settings';
import { useViewStore } from '../../stores/view';
import type { AssistantApiSettings } from '../../types';
import { setSkipEstimate, skipEstimate } from '../EstimateDialog';
import { Icon } from '../Icon';
import { ThemeCard } from '../ThemeCard';
import { Choice, Row, Section, Select, Switch } from './parts';
import { canThink, LANGS, ServiceRows, THINKING } from './Service';

/** the settings come back after the page has been loaded again (another language) */
export const REOPEN_KEY = 'pdftr.settings.reopen';

export function LookPage() {
  const ui = useSettingsStore((s) => s.settings.ui);
  const changeUi = useSettingsStore((s) => s.changeUi);
  const save = useSettingsStore((s) => s.save);
  const theme = (ui?.theme as ThemeMode | undefined) ?? 'system';
  const now = resolveTheme(theme);
  const dark = !!THEMES.find((t) => t.id === now)?.dark;
  return (
    <>
      <Section title="主题" note="整个软件一起换，复习时的地方也跟着变。">
        <Row id="follow" label="跟随系统" note="白天用默认亮色，电脑换成深色时用默认暗色">
          <Switch id="follow" on={theme === 'system'} onChange={(on) => changeUi({ theme: on ? 'system' : now })} />
        </Row>
        <div role="radiogroup" aria-label="主题" data-row="theme" id="set-theme">
          {THEME_GROUPS.map((g) => (
            <div key={g.title} role="group" aria-label={g.title}>
              <h4 className="set-theme-group">{g.title}</h4>
              <div className="set-themes">
                {g.items.map((t) => (
                  <ThemeCard key={t.id} theme={t} role="radio" on={t.id === theme} onPick={() => changeUi({ theme: t.id })} />
                ))}
              </div>
            </div>
          ))}
        </div>
      </Section>
      <Section title="文档的纸面" note="只改屏幕上的样子，导出的 PDF 不受影响。">
        {dark ? (
          <Row id="paper" label="暗色主题里的页面" note={{ soft: '把白纸调暗一点，不刺眼', night: '页面也变成深色底、浅色字', paper: '保持白纸' }[(ui?.pageTone as string) ?? 'soft']}>
            <Choice id="paper" label="暗色主题里的页面" value={((ui?.pageTone as string) ?? 'soft') as 'soft' | 'night' | 'paper'} options={[['soft', '柔和'], ['night', '夜间'], ['paper', '原样']]} onChange={(v) => changeUi({ pageTone: v })} />
          </Row>
        ) : now === 'eink' ? (
          <Row id="paper" label="电子墨水主题里的页面" note={(ui?.einkPages as string) === 'color' ? '白纸和原来的颜色' : '纸色、黑白，和界面融为一体'}>
            <Choice id="paper" label="电子墨水主题里的页面" value={(ui?.einkPages as string) === 'color' ? 'color' : 'gray'} options={[['gray', '灰度'], ['color', '原色']]} onChange={(v) => changeUi({ einkPages: v })} />
          </Row>
        ) : (
          <Row id="paper" label="页面颜色" note="这个主题里没有可调的。换成暗色或电子墨水主题，这里就能选页面是调暗、反色还是黑白" />
        )}
      </Section>
      <Section title="语言">
        <Row id="lang" label="界面语言" note="只换按钮和菜单上的文字，页面会重新载入">
          <Choice
            id="lang"
            label="界面语言"
            className="lang-switch"
            value={getLang()}
            options={[['zh', '中文'], ['en', 'English']]}
            onChange={(v) =>
              void save().then(() => {
                try {
                  sessionStorage.setItem(REOPEN_KEY, 'look');
                } catch {
                  /* it just stays closed */
                }
                setLang(v);
              })
            }
          />
        </Row>
      </Section>
    </>
  );
}

export function ReadingPage() {
  const startWith = useViewStore((s) => s.startWith);
  const setStartWith = useViewStore((s) => s.setStartWith);
  const turn = useViewStore((s) => s.turnStyle);
  const setTurn = useViewStore((s) => s.setTurnStyle);
  const book = useViewStore((s) => s.book);
  const setBook = useViewStore((s) => s.setBook);
  return (
    <>
      <Section>
        <Row id="start" label="打开软件时" note={startWith === 'home' ? '先看到全部文档和今天的复习' : '直接回到上次读的那一页'}>
          <Choice id="start" label="打开软件时" value={startWith} options={[['last', '接着上次读'], ['home', '显示首页']]} onChange={setStartWith} />
        </Row>
      </Section>
      <Section title="翻页" note="在工具栏点「翻页」打开后，一次一页，不用滚动。">
        <Row id="turn" label="翻页动画">
          <Choice id="turn" label="翻页动画" value={turn} options={[['slide', '轻快'], ['paper', '仿真书页'], ['none', '不要']]} onChange={setTurn} />
        </Row>
      </Section>
      <Section title="电子书排版" note="在「逐句对照」里只看「译文」，再打开翻页，就是电子书。字号用工具栏的 − 和 + 调。">
        <Row id="leading" label="行距">
          <Choice id="leading" label="行距" value={book.leading} options={[['tight', '紧'], ['normal', '适中'], ['loose', '松']]} onChange={(leading) => setBook({ leading })} />
        </Row>
        <Row id="face" label="字体">
          <Choice id="face" label="字体" value={book.face} options={[['sans', '黑体'], ['serif', '宋体']]} onChange={(face) => setBook({ face })} />
        </Row>
        <Row id="cols" label="宽屏时">
          <Choice id="cols" label="宽屏时" value={book.cols} options={[['auto', '两栏'], ['one', '一栏']]} onChange={(cols) => setBook({ cols })} />
        </Row>
      </Section>
    </>
  );
}

const counts = (usual: number[], now: number) => [...new Set([...usual, now])].sort((a, b) => a - b).map((n) => [n, n ? `${n} 张` : '不学新的'] as const);

export function ReviewPage() {
  const prefs = useReviewStore((s) => s.today?.prefs);
  const refresh = useReviewStore((s) => s.refresh);
  const openAll = useReviewStore((s) => s.openAll);
  const setOpen = useViewStore((s) => s.setSettingsOpen);
  const toast = useViewStore((s) => s.toast);
  useEffect(() => {
    if (!prefs) void refresh();
  }, [prefs, refresh]);
  const set = (p: { per_day?: number; new_per_day?: number }) =>
    client
      .reviewPrefs(p)
      .then(() => refresh())
      .catch((e: unknown) => toast(`没有保存成功：${e instanceof Error ? e.message : String(e)}`, 'error'));
  return (
    <>
      <Section title="每天的量" note="术语和划线会从最近三周读过的文档里自己排进来。">
        <Row id="per-day" label="每天最多" note={prefs ? `大约 ${Math.max(1, Math.round((prefs.per_day * 12) / 60))} 分钟` : undefined}>
          <Select id="per-day" value={prefs?.per_day ?? 30} disabled={!prefs} options={counts([10, 20, 30, 50], prefs?.per_day ?? 30)} onChange={(v) => void set({ per_day: v })} />
        </Row>
        <Row id="new-per-day" label="其中新卡片" note="快考试了只想复习旧的，就选「不学新的」">
          <Select id="new-per-day" value={prefs?.new_per_day ?? 6} disabled={!prefs} options={counts([0, 3, 6, 10, 15], prefs?.new_per_day ?? 6)} onChange={(v) => void set({ new_per_day: v })} />
        </Row>
      </Section>
      <Section title="卡片">
        <Row act id="all-cards" label="全部卡片" note="按文档看所有卡片，改内容，停用不想要的">
          <button
            id="set-all-cards"
            type="button"
            className="btn btn-sm"
            onClick={() => {
              setOpen(false);
              openAll();
            }}
          >
            打开
          </button>
        </Row>
      </Section>
    </>
  );
}

export function PetPage() {
  const [pet, setPet] = useState<PetOptions>(loadPetOptions);
  const [ph, setPh] = useState<PhysicsSettings>(loadPhysics);
  const setOpen = useViewStore((s) => s.setSettingsOpen);
  useEffect(() => {
    const on = () => setPet(loadPetOptions());
    window.addEventListener(PET_CHANGED_EVENT, on);
    return () => window.removeEventListener(PET_CHANGED_EVENT, on);
  }, []);
  const set = (patch: Partial<PetOptions>) => {
    setPet({ ...pet, ...patch });
    setPetOptions(patch);
  };
  const move = (patch: Partial<PhysicsSettings>) => {
    const next = { ...ph, ...patch };
    setPh(next);
    savePhysics(next);
  };
  return (
    <>
      <Section title="陪读">
        <Row id="presence" label="小页在哪" note={{ normal: '到处走动，会搭话', quiet: '待着不动，不搭话', hidden: '缩到角落，划词时出来' }[pet.presence]}>
          <Choice id="presence" label="小页在哪" value={pet.presence} options={[['normal', '自由'], ['quiet', '安静'], ['hidden', '藏起来']]} onChange={(presence) => set({ presence })} />
        </Row>
        <Row id="tips" label="主动提示" note="看到公式、表格或大段文字时，问你要不要讲讲" off={pet.presence !== 'normal'}>
          <Switch id="tips" on={pet.tips} disabled={pet.presence !== 'normal'} onChange={(tips) => set({ tips })} />
        </Row>
        <Row id="goal" label="每天读几页" note="读够了它会高兴，右键菜单里的圆环就是进度">
          <Select id="goal" value={pet.goal} options={[...new Set<number>([...GOAL_CHOICES, pet.goal])].sort((a, b) => a - b).map((n) => [n, `${n} 页`] as const)} onChange={(goal) => set({ goal })} />
        </Row>
        <Row act id="dress" label="样子" note="大小、颜色、头饰，或者换成自己的图片">
          <button
            id="set-dress"
            type="button"
            className="btn btn-sm"
            onClick={() => {
              setOpen(false);
              window.dispatchEvent(new Event(PET_DRESS_EVENT));
            }}
          >
            换装
          </button>
        </Row>
      </Section>
      <Section title="动作">
        <Row id="climbs" label="爬到书页上" note="自己找不挡字的地方站；你扔到哪它就站哪">
          <Switch id="climbs" on={pet.climbs} onChange={(climbs) => set({ climbs })} />
        </Row>
        <Row id="bounce" label="弹跳" note="从高处松手会掉下来弹几下，撞得越重压得越扁">
          <Switch id="bounce" on={ph.bounce} onChange={(bounce) => move({ bounce })} />
        </Row>
        <Row id="inertia" label="惯性" note="甩出去会顺着方向飞，拎着时像钟摆一样晃">
          <Switch id="inertia" on={ph.inertia} onChange={(inertia) => move({ inertia })} />
        </Row>
        <Row id="poke" label="能被鼠标撞开" note="鼠标很快划过时撞飞；慢慢来回蹭还是摸头" off={!ph.bounce}>
          <Switch id="poke" on={ph.poke} disabled={!ph.bounce} onChange={(poke) => move({ poke })} />
        </Row>
        <Row id="gravity" label="重力" note={{ earth: '正常', moon: '跳得高，落得慢', feather: '左右飘着落下来' }[ph.gravity]} off={!ph.bounce}>
          <Choice id="gravity" label="重力" disabled={!ph.bounce} value={ph.gravity} options={[['earth', '地球'], ['moon', '月球'], ['feather', '羽毛']]} onChange={(gravity) => move({ gravity })} />
        </Row>
      </Section>
    </>
  );
}

export function TranslatePage() {
  const { api, translation: tr, ui } = useSettingsStore((s) => s.settings);
  const change = useSettingsStore((s) => s.change);
  const changeUi = useSettingsStore((s) => s.changeUi);
  const [ask, setAsk] = useState(() => !skipEstimate());
  return (
    <>
      <Section title="翻译用的服务" note="全文翻译、术语抽取、润色和划词查询都用它。">
        <ServiceRows which="api" />
      </Section>
      <Section title="怎么翻译">
        <Row id="target" label="新文档翻译成" note="已经在库里的文档不变，要改可以在首页点它的「⋯」">
          <Select id="target" value={tr.target_lang} options={LANGS} onChange={(v) => change({ translation: { target_lang: v } })} />
        </Row>
        <Row id="style" label="译文风格" note={tr.style === 'general' ? '自然、好读' : '用词严谨，适合论文和讲义'}>
          <Choice id="style" label="译文风格" value={tr.style} options={[['academic', '学术'], ['general', '通用']]} onChange={(v) => change({ translation: { style: v } })} />
        </Row>
        {canThink(api) && (
          <Row id="thinking" label="思考模式" note="建议关闭：打开后翻得更慢，也多花不少 token">
            <Select id="thinking" value={tr.thinking ?? 'off'} options={THINKING} onChange={(v) => change({ translation: { thinking: v } })} />
          </Row>
        )}
        <Row id="estimate" label="翻译全文前先看估算" note="多少段、多少 token、大约多少钱和多久">
          <Switch
            id="estimate"
            on={ask}
            onChange={(on) => {
              setAsk(on);
              setSkipEstimate(!on);
            }}
          />
        </Row>
        <Row id="images" label="翻译图片里的文字" note="打开后，在译文页指着一张图会出现「翻译图片文字」，翻哪张由你决定。识别在本机完成，只发出认出来的文字">
          <Switch id="images" on={ui?.imageTranslate === true} onChange={(on) => changeUi({ imageTranslate: on })} />
        </Row>
      </Section>
    </>
  );
}

export function AssistantPage() {
  const asst = useSettingsStore((s) => s.settings.assistant) as AssistantApiSettings;
  const translateReady = useSettingsStore((s) => s.settings.api.configured);
  const change = useSettingsStore((s) => s.change);
  const copy = useSettingsStore((s) => s.copyAssistantFromTranslation);
  const set = (p: Partial<AssistantApiSettings>) => change({ assistant: p });
  const warmth = asst.temperature ?? 0.3;
  return (
    <>
      <Section title="阅读助手用的服务" note="提问、总结、讲解和自测题用它，和翻译分开，可以配一个更会推理的模型。">
        {!asst.configured && translateReady && (
          <div className="set-offer">
            <span>翻译已经设置好了，可以先用同一个服务。</span>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => void copy()}>
              和翻译用一样的
            </button>
          </div>
        )}
        <ServiceRows which="assistant" />
      </Section>
      <Section title="怎么回答">
        <Row id="reply-lang" label="回答语言">
          <Select id="reply-lang" value={asst.reply_lang ?? ''} options={[['', '和文档的译文一样'], ...LANGS]} onChange={(v) => set({ reply_lang: v })} />
        </Row>
        <Row id="length" label="回答长度">
          <Select id="length" value={asst.max_tokens ?? 2048} options={[[1024, '简短（约 1k token）'], [2048, '适中（约 2k token）'], [4096, '详细（约 4k token）'], [8192, '很长（约 8k token）']]} onChange={(v) => set({ max_tokens: v })} />
        </Row>
        <Row id="context" label="参考多少原文" note="越多回答越全面，也越花 token">
          <Select id="context" value={asst.context_chars ?? 12000} options={[[6000, '少（约 6 千字）'], [12000, '适中（约 1.2 万字）'], [24000, '多（约 2.4 万字）']]} onChange={(v) => set({ context_chars: v })} />
        </Row>
        {canThink(asst) && (
          <Row id="asst-thinking" label="思考模式" note="先想再答，讲推导更可靠，但更慢、更花 token">
            <Select id="asst-thinking" value={asst.thinking ?? 'off'} options={THINKING} onChange={(v) => set({ thinking: v })} />
          </Row>
        )}
        <Row id="temperature" label="创造性" off={canThink(asst) && (asst.thinking ?? 'off') !== 'off'} note={canThink(asst) && (asst.thinking ?? 'off') !== 'off' ? '打开思考模式时不起作用' : warmth <= 0.3 ? '严谨，按原文说' : warmth <= 0.6 ? '会多举些例子' : '发散，适合找思路'}>
          <span className="set-range">
            <input id="set-temperature" type="range" min={0} max={1} step={0.1} value={warmth} disabled={canThink(asst) && (asst.thinking ?? 'off') !== 'off'} onChange={(e) => set({ temperature: Number(e.target.value) })} />
            <output>{warmth.toFixed(1)}</output>
          </span>
        </Row>
      </Section>
    </>
  );
}

export function PageIcon({ name }: { name: string }) {
  return <Icon name={name} size={16} />;
}
