import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api/client';
import { useTranslationStore } from '../stores/translation';
import { useScanStore } from '../stores/scan';
import { useViewStore } from '../stores/view';
import type { TranslateEstimate } from '../types';
import { money } from './EstimateDialog';

const KEY = (docId: string) => `pdftr.missing.${docId}`;

function waved(docId: string, est: TranslateEstimate): boolean {
  try {
    return localStorage.getItem(KEY(docId)) === String(est.blocks);
  } catch {
    return false;
  }
}

/** 补译: only what has no translation, or one that no longer fits its text. */
export async function translateMissing(docId: string): Promise<void> {
  const body = { doc_id: docId, scope: 'doc' as const, only_missing: true };
  const tr = useTranslationStore.getState();
  const id = await tr.startTranslate(body);
  if (!id) return;
  tr.setFailedBlockIds([]);
  tr.setJob({ id, kind: 'translate', status: 'running', total: 0, done: 0, failed: 0, params: { ...body } });
}

/**
 * A translated document with holes in it (a paragraph the model left out, one that an update
 * reads differently now) says so, and what filling them costs. A document that is only
 * translated here and there is left alone: that is how its reader wants it.
 */
export function MissingBanner({ docId }: { docId: string }) {
  const job = useTranslationStore((s) => s.job);
  // while scanned pages are being read, their paragraphs come faster than anyone translates them
  const scanning = useScanStore((s) => s.docId === docId && !!s.status && ['running', 'stopping', 'offer'].includes(s.status.state));
  const [est, setEst] = useState<TranslateEstimate | null>(null);
  const [hidden, setHidden] = useState(false);
  const timer = useRef(0);

  const look = useCallback(async () => {
    try {
      const e = await api.translateEstimate(docId, 'doc', undefined, false, true);
      setEst(e);
      setHidden(waved(docId, e));
    } catch {
      setEst(null);
    }
  }, [docId]);

  const running = job?.status === 'running' || job?.status === 'pending';
  useEffect(() => {
    setEst(null);
    if (running) return;
    void look();
    const soon = () => {
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => void look(), 700);
    };
    window.addEventListener('pdftr:translations-changed', soon);
    return () => {
      window.clearTimeout(timer.current);
      window.removeEventListener('pdftr:translations-changed', soon);
    };
  }, [look, running]);

  if (!est || hidden || job || scanning || est.blocks === 0) return null;
  const gaps = est.blocks - est.stale;
  const have = (est.translated ?? 0) - est.stale;
  if ((have <= 0 || gaps > 0.4 * (gaps + have)) && !est.lost) return null;

  return (
    <div className="jobs-banner missing-banner" role="status">
      <div className="jobs-banner-inner">
        <span className="jobs-kind">补译</span>
        <span className="jobs-counts scan-said">
          {gaps > 0 && est.stale > 0
            ? `有 ${gaps} 段没有译文，另有 ${est.stale} 段的译文可能和原文对不上`
            : gaps > 0
              ? est.lost
                ? `更新后版面重新识别过，有 ${gaps} 段需要补上译文`
                : `有 ${gaps} 段没有译文，现在显示的是原文`
              : `有 ${est.stale} 段的译文可能和原文对不上（更新后版面重新识别过）`}
        </span>
        {est.cost != null && <span className="scan-hint">{`大约 ${money(est.cost, est.currency)}`}</span>}
        {!!est.first_page && (
          <button type="button" className="btn btn-sm" onClick={() => useViewStore.getState().jumpPage(est.first_page!)}>
            去看看
          </button>
        )}
        <button type="button" className="btn btn-sm btn-primary" onClick={() => void translateMissing(docId)}>
          补译这些
        </button>
        <button
          type="button"
          className="btn btn-sm"
          title="以后可以在「翻译全文」旁边的菜单里补译"
          onClick={() => {
            try {
              localStorage.setItem(KEY(docId), String(est.blocks));
            } catch {
              /* private window */
            }
            setHidden(true);
          }}
        >
          不用
        </button>
      </div>
    </div>
  );
}
