/**
 * A pane that does not scroll from page to page (the e-book view lays its text out in
 * columns) says itself which place it shows and how to go to one; everything that works
 * with "page n, so far down" asks it instead of measuring page boxes.
 */
export interface Place {
  page: number;
  /** how far down the page, 0..1 */
  frac: number;
}
export interface PaneAdapter {
  get: () => Place | null;
  /** false: not laid out yet, ask again in a moment */
  set: (to: Place) => boolean;
}

const adapters = new WeakMap<Element, PaneAdapter>();

export function setAdapter(el: Element, adapter: PaneAdapter | null): void {
  if (adapter) adapters.set(el, adapter);
  else adapters.delete(el);
}
export const adapterOf = (el: Element | null | undefined): PaneAdapter | undefined => (el ? adapters.get(el) : undefined);
