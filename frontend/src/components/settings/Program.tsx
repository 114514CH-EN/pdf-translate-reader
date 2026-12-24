/** 数据与备份, and 关于与更新 (version, updating, the account, quitting). */
import { useEffect, useState } from 'react';
import { api as client } from '../../api/client';
import { useViewStore } from '../../stores/view';
import type { BackupInfo } from '../../types';
import { fetchSession, logout, type SessionInfo } from '../AuthGate';
import UpdateCard from '../UpdateCard';
import { Row, Section, SureButton } from './parts';

const why = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** said after the page has been loaded again */
export const RESTORED_KEY = 'pdftr.restored';

export function DataPage() {
  const [info, setInfo] = useState<{ dir: string; keep: number; items: BackupInfo[] } | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    client.listBackups().then(setInfo).catch((e: unknown) => setError(why(e)));
  }, []);
  const make = async () => {
    setBusy('make');
    setError('');
    try {
      const r = await client.createBackup();
      setInfo((i) => (i ? { ...i, items: r.items } : i));
    } catch (e) {
      setError(`备份失败：${why(e)}`);
    } finally {
      setBusy('');
    }
  };
  const restore = async (name: string) => {
    setBusy(name);
    setError('');
    try {
      const r = await client.restoreBackup(name);
      const more = [
        r.missing.length ? `${r.missing.length} 份文档的文件已经删除，没有恢复` : '',
        r.repaged.length ? `${r.repaged.length} 份文档的页数后来改过，译文可能对不上页` : '',
      ].filter(Boolean);
      try {
        sessionStorage.setItem(RESTORED_KEY, [`已恢复，现在有 ${r.documents} 份文档`, ...more].join('；'));
      } catch {
        /* the library itself shows it */
      }
      window.location.reload(); // everything on the page is from before
    } catch (e) {
      setError(`没有恢复：${why(e)}`);
      setBusy('');
    }
  };
  return (
    <>
      <Section title="自动备份" note={`每次启动时备份文档库：译文、笔记、划线、术语、卡片。最多一小时一次，留最近 ${info?.keep ?? 10} 份。文档本身的文件不在备份里。`}>
        <Row act id="backup" label="现在备份一次">
          <button id="set-backup" type="button" className="btn btn-sm" disabled={!!busy} onClick={() => void make()}>
            {busy === 'make' ? '备份中…' : '立即备份'}
          </button>
        </Row>
        <Row act id="restore" label="恢复到某一次" note="回到当时的样子。恢复之前会先把现在的也备份一份，所以可以再换回来；API Key 和其他设置不变" wide>
          <ul className="set-backups">
            {info?.items.map((b, i) => (
              <li key={b.name}>
                <span>{b.created_at.replace('T', ' ')}</span>
                <small>{`${(b.size / 1024 / 1024).toFixed(1)} MB`}</small>
                {i === 0 && <small>最近一份</small>}
                {busy === b.name ? <em>正在恢复…</em> : <SureButton text="恢复到这次" sure="确认恢复" disabled={!!busy} onClick={() => void restore(b.name)} />}
              </li>
            ))}
            {info && !info.items.length && <li>还没有备份。</li>}
          </ul>
        </Row>
        {error && <p className="set-result is-bad">{error}</p>}
      </Section>
      <Section title="放在哪">
        <Row act id="folder" label="备份文件夹" wide>
          <code className="set-path">{info?.dir ?? '…'}</code>
        </Row>
        <Row
          act
          id="key-safety"
          label="API Key"
          note="加密保存，数据库和配置文件里都没有明文。在 Windows 上和当前账户绑定，复制到别的电脑解不开，需要重新填写"
        />
      </Section>
    </>
  );
}

export function AboutPage() {
  const [session, setSession] = useState<SessionInfo | null>(null);
  const toast = useViewStore((s) => s.toast);
  useEffect(() => {
    void fetchSession().then(setSession);
  }, []);
  const quit = async () => {
    try {
      await client.shutdown();
    } catch (e) {
      toast(`退出失败：${why(e)}`, 'error');
      return;
    }
    // the server is gone: leave a plain page instead of an app full of connection errors
    document.title = '已退出 · PDF 双语翻译阅读器';
    document.body.innerHTML =
      '<div style="font:15px/1.7 system-ui,sans-serif;max-width:420px;margin:18vh auto;padding:0 16px;color:#334">' +
      '<h2 style="margin:0 0 8px">已退出</h2><p>后台服务已关闭，可以关掉这个页面了。</p>' +
      '<p style="color:#778">下次双击 PDFTranslate.exe（桌宠版：启动桌宠版.bat；源码版是 run.bat / run_pet.bat）即可重新打开。</p></div>';
  };
  if (!session) return null;
  if (session.cloud) {
    return (
      <Section title="账号">
        <Row act id="logout" label="退出登录" note={`现在用的是服务器版，账号 ${session.user ?? ''}。退出后这台设备要重新登录`}>
          <button id="set-logout" type="button" className="btn btn-sm" onClick={() => void logout()}>
            退出登录
          </button>
        </Row>
      </Section>
    );
  }
  return (
    <>
      <UpdateCard />
      <Section title="程序">
        <Row act id="quit" label="退出程序" note="关掉后台服务，和右键任务栏图标选「退出」一样。正在进行的翻译会停下，翻好的都已经存了">
          <SureButton text="退出程序" sure="确认退出" onClick={() => void quit()} />
        </Row>
        <Row act id="source" label="源代码和更新记录">
          <a id="set-source" className="btn btn-sm" href="https://github.com/114514CH-EN/pdf-translate-reader/releases" target="_blank" rel="noreferrer">
            在 GitHub 上看
          </a>
        </Row>
      </Section>
    </>
  );
}
