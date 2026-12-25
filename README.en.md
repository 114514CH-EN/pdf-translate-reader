# PDF Bilingual Translation Reader

[简体中文](README.md) | **English** · [Homepage](https://114514ch-en.github.io/pdf-translate-reader/) · [Download for Windows](https://github.com/114514CH-EN/pdf-translate-reader/releases/latest)

A local PDF reader and translator: the original on the left, a translation laid out like the original on the right, with both panes scrolling together. Formulas, tables and images are kept as they are, which makes it suited to English papers, lab handouts and textbooks. Both sides can be edited, and you can also start from a blank page and write a PDF of your own.

![Page view with the reading assistant](docs/img/reader.png)

Your documents, translations and notes stay on your own computer. Text is sent only to the LLM API you configure, and only when you translate or ask a question.

The interface can be switched between Chinese and English (EN in the tab strip); the desktop pet still speaks Chinese. The default translation direction is English → Chinese.

## Features

**Translation**
- Opens PDFs, Word documents (.docx / .doc / .rtf / .odt) and slides (.pptx / .ppt / .odp). Word and PowerPoint files are turned into a PDF on import with whatever is already on the computer (Microsoft Office, WPS or LibreOffice), so the layout matches; with none of them .docx and .pptx still open through a simple built-in conversion (some of the layout is lost)
- Page view: the translation keeps the original's positions, font sizes and colours (headings, numbered-list indents and table cell alignment follow the source). A sentence-by-sentence view lets you edit each sentence
- Formulas are never re-typeset: inline and display math are cropped from the rendered page, so subscripts and superscripts match the original
- Tables with horizontal rules only, as in most papers, are translated cell by cell; references stay in the original so they can be looked up (each can still be translated by itself)
- When paragraphs have no translation, a bar at the top says how many and what they cost; only those are translated, not the whole document again
- Text inside pictures can be translated too (Settings → Translation, off by default): text is recognised locally and painted back at the same place, size and colour
- Glossary (global and per document) that can be extracted from the document automatically; consistency polishing
- Estimates of tokens, cost and time before translating; a thin progress line along the top, one segment per page (click to jump)
- Export: translation-only PDF, side-by-side or alternating-page PDF, bilingual PDF, Markdown (with highlights and notes)

![Sentence-by-sentence view](docs/img/sentences.png)

**Editing, and writing a PDF from scratch**
- Edit mode: click a paragraph to rewrite it; a format bar for size, bold, colour and alignment; drag to move, drag the corners to resize, hide a block; edit tables cell by cell; find and replace across the document; undo / redo (Ctrl+Z / Ctrl+Y)
- **The original is editable too**: in edit mode the left pane becomes the editable original; edits are used for later translations and can be exported as an "edited original" PDF
- **Formula editing**: click a display formula to rewrite it in LaTeX with a live preview and a row of common symbols; the original can be restored at any time
- **Add your own content**: text boxes, pictures (PNG / JPG / GIF / BMP / WebP) and shapes (line, arrow, rectangle, ellipse, with colour and thickness), placed where you click or drag
- **Pages**: add, move earlier / later, delete; a page organiser shows every page as a thumbnail to drag into order
- "New blank document" on the home page opens an empty A4 page in edit mode; export it as the edited original when you are done. Every change is carried into the exported PDFs

![Writing a lab report from scratch: text boxes, a picture, an arrow and a box](docs/img/compose.png)

**Reading**
- Home page: the document you were reading in front, at the page you left it on, with the searchable, sortable library below and a preview when you rest the pointer on a document. The Home tab at the left of the tab strip is always there, and the open document keeps its place
- Select text to look it up in context, translate it, add it to the glossary, highlight it in five colours or write a note
- Ctrl+F searches the original and the translation at the same time; remembers where you stopped in each document
- **Thumbnail rail** (the handle at the left edge, or P): a small picture of every page, marking the current page, pages not yet translated and pages with highlights or notes; click one to go there
- **Jump back**: after jumping from a thumbnail, the page box, the outline, search, notes or an assistant page reference, "返回第 N 页" appears at the bottom left; click it (or Alt+←) to return, and again to go forward
- Long documents stay smooth: scrolling and paging through hundreds of pages no longer stutters; pages stay sharp through a quick scroll, and a hard fling shows readable previews that turn sharp as soon as you stop
- Focus reading (F) hides every bar and leaves just the two pages
- 14 themes: default light / dark, e-ink (pages in greyscale or original colour), soft green, Swiss, glass, OLED, neo-brutalist, organic, ink on rice paper, scrapbook, blueprint, candlelit study, pixel town; in dark themes pages can be dimmed or inverted for night reading

![Home page](docs/img/home.png)

**Reading papers**
- **Find a paper and import it in one click**: type an arXiv id, a DOI, a link or title words ("找论文" in the tab bar or on the home page); papers with a free PDF (arXiv, open-access journals) are downloaded and opened, and the same paper is never imported twice. Paper details come from OpenAlex and arXiv — no account or API key
- **References and figures at the pointer**: rest the pointer on `[12]`, `Smith et al., 2020`, `Figure 3` or 图 3 / 表 2 in the text to see the reference (with "find this paper" to import it next) or a crop of the figure with its caption, and jump there; works in both panes
- **Outline** (side panel): the paper's details and abstract, its sections (with the one you are reading marked), its figures and tables, and its reference list
- **Paper walkthrough**: the reading assistant explains the whole paper — in one sentence, the problem, the method, experiments and results, contributions, limitations, which sections to read first — with page references; "讲解" next to a section in the outline goes through that section in full
- **Original only / both / translation only** (toolbar, shortcut V). Sentence view + translation only is **continuous reading**: a two-column paper becomes one column of translated text in reading order, figures, formulas and tables in place, running heads and footers left out, paragraphs cut by a column break joined again
- **Pages** (toolbar, shortcut B): one whole page at a time; turn with the wheel, arrow keys, Space, a click beside the page or a swipe. With both panes, original and translation lie side by side like an open book; with one pane and enough room, two pages show together. The turn can be light, paper-like or not animated
- **E-book**: Sentence view + translation only + Pages. The translation is laid out for your window, with adjustable type size, spacing, typeface and one or two columns, and it keeps your place to the sentence
- Two-column pages are read (and translated) column by column

![Continuous reading, a figure at the pointer and the outline panel](docs/img/paper.png)

**Reading assistant**
- Configured with its own model, separately from translation. It answers from the document and cites pages like `[p3]`, which you can click to jump to
- One click to "explain" a selected passage or "walk through" a formula; "summarise this page" and "test this page"; formula cards for the page
- Formulas in answers are rendered with KaTeX; supports DeepSeek V4 thinking mode, with the reasoning available to expand

**Scanned PDFs**
- PDFs that are photographs or scans are **read on your own computer** after import: nothing is uploaded and no model credit is used. Reading starts at the page you are on; finished pages can be translated while the rest goes on in the background, and you can stop it at any time
- A page that has been read behaves like any other: the translation sits in place on the same paper, and you can select, search, annotate and export. Pages that lean, lie sideways or stand upside down are straightened
- Formulas keep their original picture; tables with full ruling are translated cell by cell. Handwriting and blurred pages cannot be read: they stay as they are, and you are told which ones
- Reading is not perfect. Single letters and small inline formulas can be wrong, so check anything important against the scan on the left

![A scanned handout and its translation in place](docs/img/scan.webp)

**Courses**
- **Drop the folder of a course into the window** and it becomes a course: its PDF, Word and PowerPoint files are imported in one go, weeks are read from file and folder names (Week 3, wk03), and files that are already here are not imported twice. Cards can also be dragged, or sorted several at a time
- The home page shows a course week by week; give the first day of term and each week shows its dates
- **Search every handout at once** (Ctrl+K): originals, translations and your own notes, listed by handout and page
- **Ask the whole course**: "which lectures mention this?" The answer names handout and page. Where a term occurs is counted, not guessed by the model
- **Terms shared by a course**: a translation settled in one handout is used in all of them
- **A week's notes as Markdown**: summaries, highlights, notes, formula cards, terms and missed questions, with the source files listed at the end. Page numbers link back into the app. Copy it into Notion, or download it together with the source files

![Asking the whole course](docs/img/course.png)

**Review**
- **A daily round** (Review in the tab bar or on the home page): terms, highlighted passages, formulas and missed questions as a stack of cards that come back just before you would forget them, a few minutes a day. The answer is folded under the question: Space opens it, then "forgot / with effort / remembered". The open FSRS algorithm decides when a card comes next
- Where it takes place depends on the theme, and the fourteen themes are fourteen different places: a window over a small town, an observatory at night, the deep sea, an engraved plate in an old book, a lotus pond, a Swiss poster, a lake in the mist, a wall of stickers, a garden with the ground under it, a plum branch in ink, jars of paper stars, a circuit drawing, a library at night, and a pixel town at dusk. What you see is your progress: one more bird, red blossom or lit window for every card, remembered cards going to the day they come back, your days in a row, and the documents the cards are from
- The places with a sky follow your computer's clock and the season, or keep one time of day; the button at the top right also removes the background
- Terms and highlights need no work: a few join each day from the documents of the last three weeks, terms with the sentence they are used in. Edit the glossary and the card follows
- **Formula cards**: select a formula (or click a formula block) and get a card that says what each quantity is, why the formula is needed and why it looks as it does, next to a picture of the original to check it against. You can edit it
- **Questions about a page**: multiple choice and open ones. They stay with the page, so doing them again is free; the ones you miss join the daily round
- Only writing formula cards and new questions calls the assistant's model. Reviewing costs nothing, and the records stay in the database on your computer

![The daily round: cards on a line at the window, with 小页 standing on them](docs/img/review.png)

![Fourteen themes, fourteen places to review](docs/img/review-places.webp)

**Desktop pet edition (小页)**
- A second interface for the same app: the reading assistant becomes a small pet that opens a chat bubble when clicked and pops up when you ask about selected text
- **It lives on the page**: put it on the top edge of a page, a figure or a table and it stands there, rides along when you scroll, and falls when its perch goes out of sight. It also climbs up by itself where it covers no text, and makes room when you select something next to it (can be turned off)
- **Hand it text**: drag a selection onto it and choose: explain, translate, read out, or keep as a note
- **It reads to you**: the original or the translation, passage by passage, with the voices of your computer; the passage is marked and the pet stands beside it. Speed and voice can be changed. It asks before using online voices
- **A soft body**: it bends, squashes and wobbles when thrown, landing or walking, your own animated pictures too. The default 小页 follows the pointer with its eyes, blinks, has expressions, comes in six papers and carries the page you are reading on its belly
- Change its look with an image URL (GIFs work) or a local file; backgrounds are removed on import, frame by frame for animations. Walking, thinking, talking, listening and sleeping can each have their own picture
- Physics: pick it up and it swings like a pendulum; fling it and it spins and tumbles; a hard landing leaves it seeing stars. Gravity can be Earth, Moon or feather (each effect can be turned off)
- It has moods and does things on its own (hops, spins, somersaults, stretches); rub the pointer over it and hearts come out
- Study companion: focus timer (15 / 25 / 45 minutes), pages read today, a seven-day chart, a daily goal ring and a streak; translation progress over its head
- **Play** (right-click → 玩一会):
  - Treats and bond: reading a page, meeting the day's goal and finishing a focus round earn treats; feeding raises the bond through 15 levels, each unlocking a charm (sprout, star, bow, crown, halo, glasses, headphones…)
  - Ball: throw a ball around the window and it runs over to kick it back
  - Rock–paper–scissors, and a fortune for the day
  - Glossary quiz: five multiple-choice questions from the document's own glossary, with no AI calls; for a missed term it takes you to where it stands in the text
- After you stay on a page for a few seconds, it offers to explain the formulas, tables or long passages it sees there (can be turned off)
- The default look is 小页, a folded sheet of paper drawn for this project
- Its notebook: 24 bookmarks to find (a focus round or the day's goal turns one up; each has a small fact on its back) and a diary of what you read. It reads along while you focus, leads a one-minute eye break, plays matching pairs with the document's glossary, sends missed terms to the daily review, and dresses up on festivals. 15 bond levels
- It asks once a day whether you want to go through your cards, stands on the stack while you answer, and gets a treat at the end
- What it remembers stays in this browser, with a copy in `data/` on your computer: after clearing the browser, or in another one, it still knows you

![Desktop pet: reading aloud, catching a selection, the right-click menu](docs/img/pet.png)

![Desktop pet: bookmarks, diary, bond and charms](docs/img/pet-album.webp)

**Other**
- Works with DeepSeek, OpenAI, Qwen, Kimi and any OpenAI-compatible endpoint (Ollama, LM Studio, self-hosted servers). The settings can list the models a service offers. Each service keeps its own address, key and model
- Usage and cost tracking (by purpose and by document), with cache-hit pricing and peak / off-peak rates
- Settings save themselves and can be searched
- API keys are stored encrypted (Windows DPAPI); the database is backed up automatically on start-up and can be brought back from the settings; updates install from Settings

![Settings: appearance](docs/img/settings.webp)

![Scrapbook, blueprint, candlelit study, pixel town](docs/img/themes.webp)

## Quick start (Windows)

### Option 1: download the exe (recommended, nothing to install)

1. From [Releases](https://github.com/114514CH-EN/pdf-translate-reader/releases/latest), download **`PDFTranslate-vX.Y.Z-windows.zip`** and extract it anywhere
2. Double-click **`PDFTranslate.exe`**; your browser opens `http://127.0.0.1:8765`. **`启动桌宠版.bat`** starts the desktop pet edition (after the first run a `PDFTranslate-Pet.exe` appears next to it). Later versions install from ⚙ Settings → About & updates → **Check for updates**
3. Open ⚙ Settings:
   - **翻译 (Translation)**: choose a provider, paste the API key, press "测试连接" (test)
   - **阅读助手 (Reading assistant)**: set up separately ("和翻译用一样的" starts from the translation settings)
4. Drop a PDF into the window and click "翻译全文" (translate all). No document at hand? Try the sample [`docs/demo/fourier-guide.pdf`](docs/demo/fourier-guide.pdf)

Documents, translations and settings are stored in the `data\` folder next to the exe. To upgrade, download the new version and copy the old `data\` folder into it.

> With DeepSeek V4, thinking mode is turned off automatically for translation (faster and cheaper). For the reading assistant you can choose in Settings.

### Option 2: run from source

Requires **Python 3.10+**. The repository includes the built frontend, so **Node.js is not needed**. Download the source zip (or clone this repository) and double-click `run.bat`; for the pet edition double-click `run_pet.bat` (opens `http://127.0.0.1:8765/pet`). The first run creates a virtual environment and installs the dependencies. Both editions share the same backend and the same `data/` folder.

### Starting and closing

- To close it: close the console window, press Ctrl+C, or click "退出程序" (quit) in Settings → About & updates
- If an older version is still running when you start it, it is asked to quit first; if it cannot be stopped (for example it runs in another sandbox), the app starts on the next free port from 8766 instead

### Build the exe yourself

Run `build_exe.bat` (needs Python). It produces `dist\PDFTranslate\` with `PDFTranslate.exe` and `启动桌宠版.bat`; the whole folder can be copied elsewhere. Releases are built automatically on Windows by GitHub, see `.github/workflows/release.yml`.

### Server version (Vercel + your own server)

The app can also run as a website: the page on Vercel, the backend in Docker on your own server (reached through a Cloudflare Tunnel), with a login checked by an existing account service and limited to listed users. See [deploy/README.md](deploy/README.md) (Chinese).

## Where data is stored

| Location | Contents |
|---|---|
| `data/pdf_translate.db` | Document structure, translations, glossary, notes, highlights, usage records |
| `data/uploads/` | Uploaded PDFs and page caches |
| `data/backups/` | Automatic backups (latest 10) |
| `data/config.json` | Settings (API keys encrypted) |
| `data/pet/` | The desktop pet's imported image |

`data/` is excluded in `.gitignore` and is never committed.

## Development

```bash
# backend
python -m venv .venv && .venv\Scripts\pip install -r backend\requirements.txt
.venv\Scripts\python -m uvicorn backend.app.main:app --port 8765 --reload

# frontend (in a second terminal; the dev server proxies /api to 8765)
cd frontend && npm install && npm run dev      # http://localhost:5173 (pet edition: /pet.html)
npm run build                                  # writes frontend/dist

# tests (use a temporary data folder and never touch your library)
cd backend && ..\.venv\Scripts\python -m pytest -q tests
```

Stack: FastAPI + SQLite + PyMuPDF + Pillow (backend), React + TypeScript + Vite + Zustand + pdf.js + KaTeX (frontend). Development notes and design decisions are in [PROGRESS.md](PROGRESS.md) (Chinese).

Every document in the screenshots is demo content made for this project: `docs/demo/fourier-guide.pdf` is a sample handout, and the others were generated as examples.
