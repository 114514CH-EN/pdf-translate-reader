import { useScanStore } from '../stores/scan';
import { TOOLBAR_EVENT } from '../lib/shortcuts';

function howLong(sec: number): string {
  if (sec < 50) return '不到 1 分钟';
  const min = Math.round(sec / 60);
  return min < 60 ? `大约 ${Math.max(1, min)} 分钟` : `大约 ${Math.floor(min / 60)} 小时 ${min % 60} 分钟`;
}

/** 扫描版 PDF: offers to read its pages, shows how far that has got. */
export function ScanBanner({ docId }: { docId: string }) {
  const { status: st, finished, asked, docId: watched, start, stop, close } = useScanStore();
  if (!st || watched !== docId) return null;

  if (st.state === 'running' || st.state === 'stopping') {
    const left = st.total - st.done;
    return (
      <div className="jobs-banner scan-banner" role="status">
        <div className="jobs-banner-inner">
          <span className="jobs-kind">识别扫描页</span>
          <div className="jobs-progress" aria-label="进度">
            <div className="jobs-progress-fill" style={{ width: `${Math.round((st.done / Math.max(1, st.total)) * 100)}%` }} />
          </div>
          <span className="jobs-counts">
            {st.done}/{st.total}
            {st.state === 'stopping' ? (
              <span> · 正在停止…</span>
            ) : st.queued ? (
              <span> · 前面还有别的文档在识别</span>
            ) : st.seconds && left > 0 ? (
              <span> · {howLong(left * st.seconds)}</span>
            ) : null}
          </span>
          {st.shown > 0 && st.state === 'running' && <span className="scan-hint">认完的页已经可以翻译、划词</span>}
          {st.state === 'running' && (
            <button type="button" className="btn btn-sm" title="停在这里，已经识别的页会留下" onClick={() => void stop()}>
              停止
            </button>
          )}
        </div>
      </div>
    );
  }
  if (st.state === 'offer' || (st.state === 'declined' && asked)) {
    return (
      <div className="jobs-banner scan-banner" role="status">
        <div className="jobs-banner-inner">
          <span className="jobs-kind">扫描页</span>
          <span className="jobs-counts scan-said">
            {st.error
              ? `识别中断了：${st.error}`
              : st.done > 0
                ? `已经识别 ${st.done}/${st.total} 页，其余还是图片`
                : `这份文档有 ${st.total} 页是扫描的图片。在这台电脑上识别成文字后，就能翻译、划词和搜索；不会上传。`}
          </span>
          <button type="button" className="btn btn-sm btn-primary" onClick={() => void start()}>
            {st.done > 0 ? '继续识别' : '开始识别'}
          </button>
          <button type="button" className="btn btn-sm" title="以后可以在「翻译」旁边的菜单里再打开" onClick={() => void stop()}>
            不用
          </button>
        </div>
      </div>
    );
  }
  if (st.state === 'done' && finished) {
    const lost = st.unread ?? [];
    return (
      <div className="jobs-banner scan-banner" role="status">
        <div className="jobs-banner-inner">
          <span className="jobs-kind">识别好了</span>
          <span className="jobs-counts scan-said">
            {lost.length === 0
              ? `${st.total} 页扫描页都变成了文字`
              : lost.length === st.total
                ? '没认出印刷的文字（可能是手写，或者太模糊），页面保持原样'
                : `${st.total - lost.length} 页变成了文字；第 ${lost.slice(0, 6).join('、')}${lost.length > 6 ? ' …' : ''} 页没认出来（手写或太模糊），保持原样`}
          </span>
          {lost.length < st.total && (
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() => {
                close();
                window.dispatchEvent(new CustomEvent(TOOLBAR_EVENT, { detail: 'translateDoc' }));
              }}
            >
              翻译全文
            </button>
          )}
          <button type="button" className="btn btn-sm" onClick={close}>
            关闭
          </button>
        </div>
      </div>
    );
  }
  return null;
}
