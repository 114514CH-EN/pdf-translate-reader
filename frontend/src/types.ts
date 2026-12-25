/// <reference types="vite/client" />

// ---- API contract types (FastAPI backend) ----

export type LangCode = string; // 'zh' | 'en' | 'ja' | 'ko' | ...

export interface DocumentRow {
  id: string;
  title: string;
  page_count: number;
  source_lang: string;
  target_lang: string;
  domain_guess: string | null;
  status: string;
  created_at: string;
  updated_at: string;
  last_opened_at: string | null;
  /** text blocks in the document / translated so far (document list only) */
  blocks_total?: number;
  blocks_done?: number;
  /** the page the reader stopped on (document list and detail) */
  last_page?: number | null;
  /** imported as a paper (document list) */
  is_paper?: number;
  course_id?: number | null;
  week?: number | null;
}

/** A paper as the search finds it, and as a document remembers it. */
export interface PaperInfo {
  title: string;
  authors: string[];
  year?: number | null;
  venue?: string;
  abstract?: string;
  doi?: string;
  arxiv?: string;
  /** a free copy of the PDF; empty when none is known */
  pdf_url?: string;
  landing_url?: string;
  source?: string;
}

export interface DocDetail extends DocumentRow {
  summary_md?: string | null;
  domain_guess: string | null;
  /** remembered reading position */
  last_page?: number | null;
  last_frac?: number | null;
  /** how many blocks of the original the reader has edited */
  src_edits?: number;
  /** what is known about the document as a paper */
  paper?: PaperInfo | null;
  /** how often scanned pages of it have been published (see ScanStatus.number) */
  scan_number?: number;
}

/** 扫描版 PDF: the reading of a document's scanned pages */
export interface ScanStatus {
  state: 'none' | 'offer' | 'declined' | 'unavailable' | 'running' | 'stopping' | 'done';
  /** scanned pages, those read, and those of them that can be seen already */
  total: number;
  done: number;
  shown: number;
  /** counts up whenever pages are published; `pages`: which have changed since (null: all may have) */
  number: number;
  pages: number[] | null;
  seconds?: number | null; // per page
  queued?: boolean;
  unread?: number[];
  error?: string | null;
}

export type BlockType = 'heading' | 'paragraph' | 'list' | 'table' | 'image' | 'formula' | 'code';

export interface BlockStyle {
  size: number;
  font?: string | null;
  bold?: boolean;
  italic?: boolean;
  /** PDF color int 0xRRGGBB (or hex string). */
  color?: number | string | null;
  align?: string | null;
}

export interface TableCell {
  row: number;
  col: number;
  bbox: [number, number, number, number];
  text: string;
  /** dominant source text color (0xRRGGBB) — e.g. white header text on a dark fill */
  color?: number;
  bold?: boolean;
  colspan?: number;
  /** cell is (mostly) a formula → shown as a crop of the original rendering */
  math?: boolean;
  /** dominant source font size (pt) */
  size?: number;
  /** where the source text sits inside the cell: [left, top, right] gaps in pt */
  inset?: [number, number, number?];
  align?: 'center' | 'right';
  /** dominant font of the source text */
  font?: string;
  /** the line the (first line of the) source text stands on, from the top of the cell in pt */
  base?: number;
}

/** A formula run on the original page; {{id}} placeholders in text refer to it. */
export interface MathRun {
  id: string;
  bbox: [number, number, number, number];
  baseline: number;
  size: number;
}

/** One aligned sentence pair of a block. */
export interface SentencePair {
  idx: number;
  src: string;
  tgt: string;
  edited: boolean;
  /** heuristic alignment (not produced by the model) */
  auto: boolean;
}

/** Figure region detected on the original page (vector drawing / raster image). */
export interface PageFigure {
  bbox: [number, number, number, number];
  url: string;
}

export interface BlockMeta {
  /** source text with formula placeholders {{mN}} */
  ph?: string;
  /** shown as printed instead of translated: list of references, text and formulas in a tangle */
  keep?: 'refs' | 'tangled' | null;
  /** runs up the margin or along a drawing: part of the page's picture, not of its text */
  turned?: boolean;
  /** put on the page by the reader (text box, picture, line): not part of the PDF */
  user?: boolean;
  /** a drawn shape instead of a picture */
  shape?: 'line' | 'arrow' | 'rect' | 'ellipse';
  /** a line / arrow runs the other way along its box (an arrow points at its end) */
  rev?: boolean;
  /** line direction: h / v, d1 (top-left → bottom-right), d2 (bottom-left → top-right) */
  dir?: 'h' | 'v' | 'd1' | 'd2';
  /** formula blocks: the crop of the original page (padding included), short of the text lines around it */
  crop?: [number, number, number, number];
  math?: MathRun[];
  cells?: TableCell[];
  n_rows?: number;
  n_cols?: number;
  file?: string;
  width?: number;
  height?: number;
  /** numbered / bulleted paragraph: pt from the block's left edge to the text after the marker */
  hang?: number;
  /** extra space (pt) above each numbered item of the block (paragraph spacing) */
  item_gaps?: number[];
  /** code listing: per line box, and where its comment starts (page x `cx`, char index `ci`, colour `cc`) */
  code?: { lines: CodeLine[]; cw?: number };
}

export interface CodeLine {
  y0: number;
  y1: number;
  x0: number;
  x1: number;
  cx?: number;
  ci?: number;
  cc?: number;
}

export interface Block {
  id: string;
  page_no?: number;
  type: BlockType;
  level: number;
  text: string;
  /** PDF pt, y axis pointing down: [x0, y0, x1, y1]. */
  bbox: [number, number, number, number];
  style: BlockStyle;
  meta?: BlockMeta | null;
  font_size?: number | null;
  bold?: boolean | number | null;
  list_marker?: string | null;
  translation: string | null;
  translation_edited: 0 | 1 | boolean;
  translated: boolean;
  sentences?: SentencePair[] | null;
  /** the reader's edits of the ORIGINAL text of this block (edit mode, left pane) */
  src_edit?: { text: string | null; layout: BlockLayout | null } | null;
  /** the reader's own formatting of the translated block (edit mode) */
  layout?: BlockLayout | null;
  /** image blocks: the copy with its text translated, when the reader asked for one */
  image_tr?: ImageTranslation | null;
}

export interface BlockLayout {
  /** font size multiplier */
  scale?: number;
  bold?: boolean;
  /** 0xRRGGBB */
  color?: number;
  align?: 'left' | 'center' | 'right' | 'justify';
  /** moved / resized: [x0, y0, x1, y1] in page points */
  bbox?: [number, number, number, number];
  hidden?: boolean;
}

export interface ReplaceResult {
  hits: number;
  blocks: number;
  pages: number[];
  changed: { block_id: number | string; page: number; before: string; after: string }[];
  dry_run: boolean;
}

export interface ImageTranslation {
  /** null: nothing in the picture needed translating */
  url: string | null;
  found: number;
  translated: number;
}

export interface PageBlocks {
  page_no: number;
  width: number;
  height: number;
  target_lang: string;
  blocks: Block[];
  /** text-free render of the original page (figures, images, rules, fills); null when the page has no graphics */
  background?: string | null;
  /** full original render of the page (with text) — crops keep formulas pixel-identical */
  original?: string | null;
  figures?: PageFigure[];
}

export interface JobInfo {
  id: string;
  doc_id?: string | number | null;
  kind: string;
  status: string; // pending | running | done | failed | cancelled
  total: number;
  done: number;
  failed: number;
  error?: string | null;
  params?: Record<string, unknown> | null;
  result?: { failed_ids?: Array<string | number>; changed_ids?: Array<string | number> } | null;
}

export type TranslateScope = 'doc' | 'page' | 'blocks';

export interface TranslateRequest {
  doc_id: string;
  scope: TranslateScope;
  page_no?: number;
  block_ids?: string[];
  force?: boolean;
  /** only blocks without a translation, or with one an update could not fit to them */
  only_missing?: boolean;
  target_lang?: string;
}

export type ApiProvider = 'deepseek' | 'openai' | 'qwen' | 'kimi' | 'ollama' | 'lmstudio' | 'custom';

export interface ApiSettings {
  provider: ApiProvider;
  base_url: string;
  api_key_masked: string | null;
  model: string;
  /** Write-only. Send full key to set; omit / null to keep existing. */
  api_key?: string | null;
  clear_api_key?: boolean;
  /** everything a call needs is there */
  configured?: boolean;
  /** services with a stored key (masked): each keeps its own */
  keys?: Record<string, string>;
}

export interface TranslationSettings {
  target_lang: string;
  style: 'academic' | 'general';
  /** thinking mode for translation calls (DeepSeek V4 thinks by default — off is faster and cheaper) */
  thinking?: ThinkingLevel;
}

export interface UiSettings {
  [key: string]: unknown;
}

/** The reading assistant's own API — never shared with translation. */
export interface AssistantApiSettings {
  provider: ApiProvider | string;
  base_url: string;
  model: string;
  api_key_masked: string | null;
  api_key?: string | null;
  clear_api_key?: boolean;
  configured?: boolean;
  keys?: Record<string, string>;
  temperature?: number;
  max_tokens?: number;
  context_chars?: number;
  /** '' → the document's target language */
  reply_lang?: string;
  /** DeepSeek V4 thinking mode */
  thinking?: ThinkingLevel;
  copy_from_translation?: boolean;
}

export type ThinkingLevel = 'off' | 'low' | 'high' | 'max';

export interface ModelPrice {
  /** input, cache miss */
  in: number;
  /** input, cache hit (defaults to `in`) */
  in_hit?: number;
  out: number;
  /** peak-hour price = off-peak × peak_mult */
  peak_mult?: number;
}

export interface PeakSchedule {
  enabled: boolean;
  utc_offset?: number;
  weekdays_only?: boolean;
  ranges?: [number, number][];
}

export interface PricingSettings {
  currency: string;
  /** per 1M tokens, keyed by model name ("*" = any model) */
  models: Record<string, ModelPrice>;
  peak?: PeakSchedule;
}

export interface AppSettings {
  api: ApiSettings;
  translation: TranslationSettings;
  ui: UiSettings;
  assistant?: AssistantApiSettings;
  pricing?: PricingSettings;
  pricing_presets?: Record<string, PricingSettings & { as_of?: string }>;
  peak_now?: boolean;
}

/** Only the named fields change (see routers/settings.py). */
export interface SettingsPatch {
  api?: Partial<ApiSettings>;
  translation?: Partial<TranslationSettings>;
  /** sent whole by the store */
  ui?: UiSettings;
  assistant?: Partial<AssistantApiSettings>;
  pricing?: PricingSettings;
}

export interface UsageGroup {
  purpose: string;
  model: string | null;
  prompt_tokens: number;
  completion_tokens: number;
  cache_hit_tokens: number;
  calls: number;
  peak_calls: number;
  estimated: boolean;
  cost: number | null;
}

export interface UsageSummary {
  days: number;
  currency: string;
  groups: UsageGroup[];
  total_tokens: number;
  total_cost: number | null;
  peak_now: boolean;
  by_day: { date: string; tokens: number }[];
  by_doc: { doc_id: number; title: string; tokens: number; cost: number | null }[];
}

export interface TranslateEstimate {
  blocks: number;
  already_done: number;
  /** already translated, but redone because the glossary / model changed */
  stale: number;
  calls: number;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  cost: number | null;
  cost_offpeak: number | null;
  /** null when there is no peak pricing */
  cost_peak: number | null;
  peak_now: boolean;
  currency: string;
  model: string | null;
  seconds: number;
  /** how many blocks have a translation at all */
  translated?: number;
  /** … that had a translation before the page was read again */
  lost?: number;
  /** the first page with something to translate */
  first_page?: number | null;
}

export interface BackupInfo {
  name: string;
  size: number;
  created_at: string;
}

export interface SearchHit {
  block_id: number;
  page_no: number;
  field: 'src' | 'tgt';
  type: string;
  /** top of the block as a fraction of the page height */
  y: number;
  pre: string;
  match: string;
  post: string;
}

export interface PageProgress {
  page_no: number;
  total: number;
  done: number;
  failed: number;
}

export type HighlightColor = 'yellow' | 'green' | 'blue' | 'pink' | 'orange';

export interface Highlight {
  id: number;
  doc_id: number;
  page_no: number;
  pane: 'src' | 'tgt';
  rects: [number, number, number, number][];
  text: string;
  color: HighlightColor;
  note: string;
  created_at: string;
}

export interface TestConnectionResult {
  ok: boolean;
  latency_ms?: number;
  models?: string[];
  error?: string;
}

export interface SummaryResult {
  summary_md: string;
  questions: string[];
}

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
  /** a failed reply shown inline (not persisted) */
  error?: boolean;
  /** pages the answer was grounded on */
  sources?: number[];
  /** thinking-mode reasoning (only kept for this session) */
  reasoning?: string;
}

export type AssistantMode = 'ask' | 'explain' | 'formula' | 'translate' | 'page' | 'quiz' | 'paper' | 'section';

export interface Note {
  id: string;
  doc_id: string;
  page_no: number | null;
  block_id: string | null;
  content: string;
  created_at: string;
  updated_at: string;
}

export interface GlossaryTerm {
  id: string;
  doc_id: string;
  src_term: string;
  tgt_term: string;
  note: string | null;
  origin: string | null;
  status: string; // proposed | approved | rejected
  frequency: number | null;
  /** global terms apply to every document, a course's to its documents; the narrower scope wins */
  scope?: 'global' | 'course' | 'doc';
  course_id?: number | null;
}

export type ExportFormat = 'md' | 'pdf_translated' | 'pdf_bilingual' | 'pdf_side_by_side' | 'pdf_alternate' | 'pdf_source_edited';

/** which text of a block an edit applies to: the translation or the original */
export type EditSide = 'tgt' | 'src';
export const SRC_LANG = '__src__';
export type ViewMode = 'page' | 'flow';
export type SidebarTab = 'outline' | 'assistant' | 'notes' | 'glossary';

export interface ToastItem {
  id: number;
  kind: 'info' | 'error' | 'success';
  text: string;
  /** one thing to do about it */
  action?: { label: string; run: () => void };
}

/** A document's references, figures / tables and sections (GET /documents/:id/paper-index). */
export interface PaperRef {
  key: string;
  text: string;
  page: number;
  block_id: number;
  /** top of it on the page, PDF pt */
  y: number;
  /** what to search for to find the referenced paper (a DOI, an arXiv id or its title) */
  query: string;
}
export interface PaperFig {
  key: string;
  label: string;
  caption: string;
  caption_zh?: string;
  page: number;
  block_id: number;
  /** the figure / table on its page, PDF pt [x0, y0, x1, y1] */
  area: [number, number, number, number] | null;
  y: number;
}
export interface OutlineItem {
  title: string;
  title_zh?: string;
  level: number;
  page: number;
  block_id: number | null;
  y: number;
}
export interface PaperIndex {
  refs: Record<string, PaperRef>;
  figs: Record<string, PaperFig>;
  outline: OutlineItem[];
  style: 'numeric' | 'author-year' | '';
  page_sizes: Record<string, [number, number]>;
}

// ---- 复习 ----
export type CardKind = 'term' | 'highlight' | 'formula' | 'quiz';
/** 1 forgotten, 2 with effort, 3 remembered */
export type Grade = 1 | 2 | 3;

export interface FormulaPart {
  sym: string;
  name: string;
  means: string;
  unit: string;
}

export interface ReviewCard {
  id: number;
  kind: CardKind;
  /** new: waiting; on: scheduled; off: not asked any more; kept: a question answered right */
  state: 'new' | 'on' | 'off' | 'kept';
  doc_id: number | null;
  doc_title: string;
  page_no: number | null;
  reps: number;
  lapses: number;
  due_on: string | null;
  last_on: string | null;
  /** days until the next time, by answer */
  next?: Record<'1' | '2' | '3', number>;
  // terms and highlights
  ask?: string;
  front?: string;
  back?: string;
  note?: string;
  context?: string;
  hint?: string;
  full?: string;
  meaning?: string;
  color?: HighlightColor;
  pane?: 'src' | 'tgt';
  // formula cards
  name?: string;
  tex?: string;
  parts?: FormulaPart[];
  why?: string;
  how?: string;
  when?: string;
  slip?: string;
  image?: boolean;
  // questions (`why` too)
  q?: string;
  options?: string[];
  /** index of the right option, or the model answer of an open question */
  answer?: number | string;
}

export interface ReviewToday {
  day: string;
  cards: ReviewCard[];
  due: number;
  fresh: number;
  done: number;
  streak: number;
  ahead: { day: string; n: number }[];
  learning: number;
  prefs: { per_day: number; new_per_day: number };
}

// ---- 课程 ----
export interface Course {
  id: number;
  name: string;
  /** Monday of week 1 */
  start_on: string | null;
  docs: number;
  /** terms the whole course shares */
  terms: number;
}

export interface LibraryHit {
  /** null: found in a note */
  block_id: number | null;
  page_no: number | null;
  field: 'src' | 'tgt' | 'note';
  y: number;
  pre: string;
  match: string;
  post: string;
}

export interface LibraryDocHits {
  doc_id: number;
  title: string;
  week: number | null;
  total: number;
  pages: number[];
  hits: LibraryHit[];
}

export interface LibrarySearch {
  q: string;
  /** words: nobody writes the phrase, but these blocks hold all of its words */
  how: 'phrase' | 'words';
  total: number;
  docs: LibraryDocHits[];
}

/** A document an answer about a course draws on; `n` is how the answer cites it: [2 p5]. */
export interface CourseSource {
  n: number;
  doc_id: number;
  title: string;
  week: number | null;
  pages: number[];
}

export interface CourseMessage {
  role: 'user' | 'assistant';
  content: string;
  sources?: CourseSource[];
  words?: string[];
  error?: boolean;
}
