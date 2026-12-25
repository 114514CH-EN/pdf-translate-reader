import type { Block } from '../types';

const flat = (t: string | null | undefined) => (t ?? '').replace(/\{\{m\d+\}\}/g, '').replace(/\s+/g, '');

/**
 * Some blocks are not translated but stay as printed: the entries of a list of references, and
 * text whose formulas cannot be told from its words (meta.keep). Their "translation" is the
 * source text; once the reader has one translated or writes something, that is shown instead.
 */
export function shownAsPrinted(block: Block): boolean {
  if (!block.meta?.keep) return false;
  const t = flat(block.translation);
  return !t || t === flat(block.text) || t === flat(block.meta?.ph);
}
