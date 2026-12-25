import { useEffect } from 'react';
import { api } from '../api/client';
import { useDocStore } from '../stores/doc';
import { JOBS_CHANGED, jobRuns, useTranslationStore } from '../stores/translation';
import { useViewStore } from '../stores/view';
import type { JobInfo } from '../types';

const EVERY = 1500;

/**
 * A translation goes on when its document is left. Coming back to the document picks the job up
 * again (before, the page stood still at what had been translated when it was left, as if the
 * job had stopped); while one is away, the tab shows how far it is, and a word when it is done.
 */
export function useJobsElsewhere(): void {
  const activeId = useDocStore((s) => s.activeId);
  const jobId = useTranslationStore((s) => s.job?.id ?? null);
  const running = useTranslationStore((s) => jobRuns(s.job));

  useEffect(() => {
    let gone = false;
    let timer = 0;

    const ended = async (before: JobInfo, docId: string) => {
      const job = await api.getJob(before.id).catch(() => null);
      if (!job || job.status === 'cancelled') return;
      const title = useDocStore.getState().documents.find((d) => String(d.id) === docId)?.title ?? '';
      const toast = useViewStore.getState().toast;
      const open = { label: '打开', run: () => useDocStore.getState().setActive(docId) };
      if (job.status === 'error') toast(`「${title}」没有翻译成：${job.error ?? '未知错误'}`, 'error', open);
      else if (job.kind !== 'translate') toast(`「${title}」的任务完成了`, 'success', open);
      else if (job.failed > 0) toast(`「${title}」翻译完了，有 ${job.failed} 段没有成功`, 'info', open);
      else toast(`「${title}」翻译好了`, 'success', open);
    };

    const look = async () => {
      window.clearTimeout(timer);
      let jobs: JobInfo[];
      try {
        jobs = await api.activeJobs();
      } catch {
        if (!gone) timer = window.setTimeout(() => void look(), 4 * EVERY);
        return;
      }
      if (gone) return;
      const st = useTranslationStore.getState();
      const here = jobs.filter((j) => String(j.doc_id) === String(activeId));
      if (here.length && !jobRuns(st.job)) {
        // the longest one: a single paragraph done again on the side is over in a moment
        st.setJob(here.reduce((a, b) => (b.total > a.total ? b : a)));
      }
      const elsewhere: Record<string, JobInfo> = {};
      for (const j of jobs) if (j.doc_id != null && String(j.doc_id) !== String(activeId)) elsewhere[String(j.doc_id)] = j;
      for (const [docId, before] of Object.entries(st.elsewhere)) {
        if (docId !== String(activeId) && !jobs.some((j) => j.id === before.id)) void ended(before, docId);
      }
      useTranslationStore.setState({ elsewhere });
      if (Object.keys(elsewhere).length || here.length > 1) timer = window.setTimeout(() => void look(), EVERY);
    };

    const soon = () => void look();
    void look();
    window.addEventListener(JOBS_CHANGED, soon);
    return () => {
      gone = true;
      window.clearTimeout(timer);
      window.removeEventListener(JOBS_CHANGED, soon);
    };
  }, [activeId, jobId, running]);
}
