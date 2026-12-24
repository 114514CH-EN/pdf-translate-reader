/**
 * The ways a document gets in, the same from everywhere (the ＋ in the top bar, the home page,
 * the first page of all): files from the computer, a folder, a paper from the web, an empty one.
 */
import { useDocStore } from '../stores/doc';
import { useLibraryStore } from '../stores/library';
import { useViewStore } from '../stores/view';
import type { Course } from '../types';
import { IMPORT_HINT, canImport, type FolderFile } from './files';

/** On the home page with a course open, what is added goes into it. */
export function courseHere(): Course | null {
  const atHome = useViewStore.getState().homeOpen || !useDocStore.getState().activeId;
  const { shelf, courses } = useLibraryStore.getState();
  return (atHome && courses.find((c) => c.id === shelf)) || null;
}

/** One file is opened; several are put on the shelf one after the other. */
export function takeFiles(files: File[], course = courseHere()): void {
  const good = files.filter((f) => canImport(f.name));
  if (good.length < files.length) useDocStore.setState({ error: IMPORT_HINT });
  if (good.length === 1) void useDocStore.getState().uploadFile(good[0], course?.id);
  else if (good.length) void useLibraryStore.getState().importFiles(good.map((file) => ({ file, path: file.name })), course);
}

export function takeFolder(all: File[]): boolean {
  const files: FolderFile[] = all
    .filter((f) => canImport(f.name))
    .map((file) => ({ file, path: (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name }));
  if (!files.length) return false;
  useLibraryStore.getState().offerFolder(files[0].path.split('/')[0], files);
  return true;
}

/** the two inputs live in App (components/AddMenu.tsx) */
export const FILES_ID = 'add-files';
export const FOLDER_ID = 'add-folder';
const press = (id: string) => (document.getElementById(id) as HTMLInputElement | null)?.click();
export const pickFiles = () => press(FILES_ID);
export const pickFolder = () => press(FOLDER_ID);

export const findPapers = () => useViewStore.getState().openPaperSearch();

export function newBlank(): void {
  const d = new Date();
  const title = `新文档 ${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  void useDocStore.getState().createBlank(title);
}
