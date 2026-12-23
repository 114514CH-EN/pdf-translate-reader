/** What can be opened: PDFs, and Word documents and slides (the backend turns those into a PDF). */
export const IMPORT_EXT = ['.pdf', '.docx', '.doc', '.rtf', '.odt', '.pptx', '.ppt', '.odp'];

export const IMPORT_ACCEPT = [
  ...IMPORT_EXT,
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/msword',
  'application/rtf',
  'application/vnd.oasis.opendocument.text',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/vnd.ms-powerpoint',
  'application/vnd.oasis.opendocument.presentation',
].join(',');

export const IMPORT_HINT = '仅支持 PDF、Word 和 PPT 文件（.pdf .docx .doc .rtf .odt .pptx .ppt .odp）';

export function canImport(name: string): boolean {
  const n = name.toLowerCase();
  // "~$Lecture 3.pptx": the lock file Office leaves next to an open document
  return !/(^|[\\/])[~.]/.test(n) && IMPORT_EXT.some((ext) => n.endsWith(ext));
}

/** A file and where it lay in the folder that was handed over ("Signals/Week 3/notes.pdf"). */
export interface FolderFile {
  file: File;
  path: string;
}

interface Entry {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  fullPath: string;
  file?: (ok: (f: File) => void, no: (e: unknown) => void) => void;
  createReader?: () => { readEntries: (ok: (e: Entry[]) => void, no: (e: unknown) => void) => void };
}

/** Must be called while the drop event is still being handled; the reading itself may take longer. */
export function droppedEntries(dt: DataTransfer): Entry[] {
  return Array.from(dt.items)
    .map((it) => (it.kind === 'file' ? ((it as unknown as { webkitGetAsEntry?: () => Entry | null }).webkitGetAsEntry?.() ?? null) : null))
    .filter((e): e is Entry => !!e);
}

/** Every file below the dropped folders that can be opened. */
export async function filesOf(entries: Entry[], most = 2000): Promise<FolderFile[]> {
  const out: FolderFile[] = [];
  const walk = async (e: Entry): Promise<void> => {
    if (out.length >= most) return;
    if (e.isFile) {
      if (!canImport(e.name)) return;
      const file = await new Promise<File>((ok, no) => e.file!(ok, no)).catch(() => null);
      if (file) out.push({ file, path: e.fullPath.replace(/^\//, '') });
      return;
    }
    if (!e.isDirectory || /^[.~]/.test(e.name)) return;
    const reader = e.createReader!();
    for (;;) {
      // a reader hands out at most a hundred at a time
      const some = await new Promise<Entry[]>((ok, no) => reader.readEntries(ok, no)).catch(() => [] as Entry[]);
      if (!some.length) break;
      for (const x of some) await walk(x);
    }
  };
  for (const e of entries) await walk(e);
  return out.sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }));
}
