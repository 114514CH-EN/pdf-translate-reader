import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useDocStore } from '../stores/doc';
import { useLibraryStore } from '../stores/library';
import { useViewStore } from '../stores/view';
import { IMPORT_HINT, canImport, droppedEntries, filesOf } from '../lib/files';

/**
 * Full-window drag & drop overlay: one file is opened, several go on the shelf, a folder
 * becomes a course (after asking which).
 */
export function UploadDropZone({ children }: { children: ReactNode }) {
  const uploadFile = useDocStore((s) => s.uploadFile);
  const [dragging, setDragging] = useState(false);
  const depth = useRef(0);

  const hasFiles = (e: DragEvent): boolean =>
    Array.from(e.dataTransfer?.types ?? []).includes('Files');

  const onDragEnter = useCallback((e: DragEvent) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    depth.current += 1;
    setDragging(true);
  }, []);

  const onDragOver = useCallback((e: DragEvent) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
  }, []);

  const onDragLeave = useCallback((e: DragEvent) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    depth.current = Math.max(0, depth.current - 1);
    if (depth.current === 0) setDragging(false);
  }, []);

  const onDrop = useCallback(
    (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth.current = 0;
      setDragging(false);
      const files = e.dataTransfer?.files;
      if (!files || files.length === 0) return;
      const { shelf, courses, offerFolder, importFiles } = useLibraryStore.getState();
      const atHome = useViewStore.getState().homeOpen || !useDocStore.getState().activeId;
      const course = (atHome && courses.find((c) => c.id === shelf)) || null;
      const entries = droppedEntries(e.dataTransfer!);
      const folders = entries.filter((x) => x.isDirectory);
      if (folders.length) {
        void filesOf(entries).then((found) => {
          if (found.length) offerFolder(folders.length === 1 ? folders[0].name : (course?.name ?? folders[0].name), found);
          else useDocStore.setState({ error: '这个文件夹里没有 PDF、Word 或 PPT 文件' });
        });
        return;
      }
      const good = Array.from(files).filter((f) => canImport(f.name));
      if (good.length < files.length) useDocStore.setState({ error: IMPORT_HINT });
      if (good.length === 1) void uploadFile(good[0], course?.id);
      else if (good.length) void importFiles(good.map((file) => ({ file, path: file.name })), course);
    },
    [uploadFile],
  );

  useEffect(() => {
    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, [onDragEnter, onDragOver, onDragLeave, onDrop]);

  return (
    <div className="upload-dropzone-root">
      {children}
      {dragging && (
        <div className="drop-overlay">
          <div className="drop-overlay-card">松开以导入：PDF、Word、PPT，或一门课的文件夹</div>
        </div>
      )}
    </div>
  );
}
