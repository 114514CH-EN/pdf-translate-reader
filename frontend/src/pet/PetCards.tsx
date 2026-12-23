/** Two small cards over the pet: text that was handed to it, and the controls while it reads aloud. */
import type { CSSProperties } from 'react';
import { Icon } from '../components/Icon';
import { LANGUAGE, RATES, voicesFor, type VoicePrefs, type Which } from './voice';

export interface Caught {
  text: string;
  page: number;
}

export function CatchCard({
  caught,
  style,
  canAsk,
  onExplain,
  onTranslate,
  onRead,
  onNote,
  onClose,
}: {
  caught: Caught;
  style: CSSProperties;
  canAsk: boolean;
  onExplain: () => void;
  onTranslate: () => void;
  onRead: () => void;
  onNote: () => void;
  onClose: () => void;
}) {
  return (
    <div className="pet-tip pet-catch pet-follow" role="dialog" aria-label="接住的文字" style={style}>
      <button type="button" className="pet-play-close" onClick={onClose} aria-label="关闭" title="关闭">
        <Icon name="close" size={12} />
      </button>
      <blockquote>{caught.text.length > 140 ? `${caught.text.slice(0, 139)}…` : caught.text}</blockquote>
      <div className="pet-catch-do">
        <button type="button" className="pet-chip-btn primary" disabled={!canAsk} title={canAsk ? undefined : '阅读助手还没有配置 API'} onClick={onExplain}>
          解释
        </button>
        <button type="button" className="pet-chip-btn" disabled={!canAsk} title={canAsk ? undefined : '阅读助手还没有配置 API'} onClick={onTranslate}>
          翻译
        </button>
        <button type="button" className="pet-chip-btn" onClick={onRead}>
          读出来
        </button>
        <button type="button" className="pet-chip-btn" onClick={onNote}>
          记成笔记
        </button>
      </div>
    </div>
  );
}

export interface Aloud {
  state: 'reading' | 'paused';
  /** from the page, or a passage that was handed over */
  from: 'page' | 'text';
  page: number;
  lang: string;
}

export function VoiceBar({
  aloud,
  style,
  prefs,
  voices,
  setup,
  onSetup,
  onPrefs,
  onPause,
  onSkip,
  onStop,
}: {
  aloud: Aloud;
  style: CSSProperties;
  prefs: VoicePrefs;
  voices: SpeechSynthesisVoice[];
  setup: boolean;
  onSetup: (open: boolean) => void;
  onPrefs: (p: VoicePrefs) => void;
  onPause: () => void;
  onSkip: () => void;
  onStop: () => void;
}) {
  const fit = voicesFor(voices, aloud.lang).filter((v) => v.localService || prefs.online);
  const hasOnline = voicesFor(voices, aloud.lang).some((v) => !v.localService);
  const paused = aloud.state === 'paused';
  return (
    <div className="pet-tip pet-voice pet-follow" role="group" aria-label="朗读" style={style}>
      <div className="pet-voice-bar">
        <button type="button" className="icon-btn" title={paused ? '接着读' : '暂停'} aria-label={paused ? '接着读' : '暂停'} onClick={onPause}>
          <Icon name={paused ? 'play' : 'pause'} size={15} />
        </button>
        <button type="button" className="icon-btn" title="下一段" aria-label="下一段" onClick={onSkip}>
          <Icon name="skip" size={15} />
        </button>
        <span className="pet-voice-where">{aloud.from === 'page' ? `第 ${aloud.page} 页` : '你给的这段'}</span>
        <button
          type="button"
          className="pet-voice-rate"
          title="语速"
          onClick={() => onPrefs({ ...prefs, rate: RATES[(RATES.indexOf(prefs.rate as (typeof RATES)[number]) + 1) % RATES.length] })}
        >
          {prefs.rate}×
        </button>
        <button type="button" className={`icon-btn${setup ? ' active' : ''}`} title="声音" aria-label="声音" aria-expanded={setup} onClick={() => onSetup(!setup)}>
          <Icon name="sliders" size={14} />
        </button>
        <button type="button" className="icon-btn" title="停" aria-label="停止朗读" onClick={onStop}>
          <Icon name="close" size={14} />
        </button>
      </div>
      {setup && (
        <div className="pet-voice-setup">
          {aloud.from === 'page' && (
            <div className="pet-seg" role="radiogroup" aria-label="读哪一边">
              {(
                [
                  ['src', '读原文'],
                  ['tgt', '读译文'],
                ] as [Which, string][]
              ).map(([w, text]) => (
                <button key={w} type="button" role="radio" aria-checked={prefs.which === w} onClick={() => onPrefs({ ...prefs, which: w })}>
                  {text}
                </button>
              ))}
            </div>
          )}
          <label>
            <span>{LANGUAGE[aloud.lang] ?? aloud.lang}的声音</span>
            <select
              value={fit.some((v) => v.voiceURI === prefs.voices[aloud.lang]) ? prefs.voices[aloud.lang] : (fit.find((v) => v.localService) ?? fit[0])?.voiceURI}
              onChange={(e) => onPrefs({ ...prefs, voices: { ...prefs.voices, [aloud.lang]: e.target.value } })}
            >
              {fit.map((v) => (
                <option key={v.voiceURI} value={v.voiceURI}>
                  {v.name.replace(/^Microsoft /, '').replace(/ - .*$/, '')}
                  {v.localService ? '' : '（在线）'}
                </option>
              ))}
            </select>
          </label>
          {hasOnline && (
            <label className="pet-dress">
              <input type="checkbox" checked={prefs.online} onChange={(e) => onPrefs({ ...prefs, online: e.target.checked })} />
              也用在线语音：更自然，但读的文字会发给浏览器厂商
            </label>
          )}
        </div>
      )}
    </div>
  );
}
