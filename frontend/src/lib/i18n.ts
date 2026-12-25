import { EN } from './i18n-en';

/**
 * English interface.
 *
 * The components are written in Chinese. Rather than thread a translate call through
 * every one of them, the finished page is translated: text and the title / placeholder /
 * aria-label attributes of the interface are looked up in a dictionary (lib/i18n-en.ts)
 * or matched by a few patterns ("第 3 页，共 12 页"). What you read — pages, translations,
 * notes, document names — is never touched. Strings the dictionary does not know stay
 * Chinese; that is the honest fallback.
 *
 * React keeps writing Chinese into its own text nodes; every such write is seen by a
 * MutationObserver and translated again before the browser paints.
 */

const KEY = 'pdftr.lang';
export type Lang = 'zh' | 'en';

export function getLang(): Lang {
  try {
    return window.localStorage.getItem(KEY) === 'en' ? 'en' : 'zh';
  } catch {
    return 'zh';
  }
}

/** Switching reloads the page: every string is then written once, in the right language. */
export function setLang(lang: Lang): void {
  try {
    window.localStorage.setItem(KEY, lang);
  } catch {
    /* private window: lasts until reload */
  }
  window.location.reload();
}

const CJK = /[\u4e00-\u9fff]/;
const VIEW: Record<string, string> = { 整页预览: 'Page view', 逐句对照: 'Sentence view', 电子书: 'E-book', 连续阅读: 'Article view' };
const SIDE: Record<string, string> = { 原文: 'Original', 译文: 'Translation' };

const RULES: [RegExp, (m: RegExpExecArray) => string][] = [
  // a job in a document that is not on the screen
  [/^「([\s\S]*)」翻译好了$/, (m) => `“${m[1]}” is translated`],
  [/^「([\s\S]*)」翻译完了，有 (\d+) 段没有成功$/, (m) => `“${m[1]}” is translated, except for ${m[2]} passage(s)`],
  [/^「([\s\S]*)」的任务完成了$/, (m) => `“${m[1]}”: done`],
  [/^「([\s\S]*)」没有翻译成：([\s\S]*)$/, (m) => `“${m[1]}” could not be translated: ${EN[m[2]] ?? m[2]}`],
  [/^([\s\S]*)\n正在处理：(\d+\/\d+)$/, (m) => `${m[1]}\nIn progress: ${m[2]}`],
  // Word import (before the general 打开 … rule)
  [/^这个文件不是有效的 (\.\w+) 文档：.*$/, (m) => `This is not a valid ${m[1]} document: it may be damaged, or have the wrong extension`],
  [/^已用 (.+) 把 Word 文档转成 PDF$/, (m) => `Converted the Word document to PDF with ${m[1]}`],
  [/^打开 (\.\w+) 文件需要电脑上装有 Microsoft Word、WPS 或 LibreOffice.*$/, (m) => `Opening ${m[1]} files needs Microsoft Word, WPS or LibreOffice on this computer (none was found, or the conversion failed). You can also save it as .docx or PDF in Word first.`],
  [/^大约 (\d+) 分钟$/, (m) => `about ${m[1]} min`],
  [/^大约 (\d+) 小时 (\d+) 分钟$/, (m) => `about ${m[1]} h ${m[2]} min`],
  [/^这份文档有 (\d+) 页是扫描的图片。.*$/, (m) => `${m[1]} page(s) of this document are scanned pictures. Read them on this computer, and they can be translated, selected and searched; nothing is uploaded.`],
  [/^已经识别 (\d+)\/(\d+) 页，其余还是图片$/, (m) => `${m[1]} of ${m[2]} pages have been read, the rest are still pictures`],
  [/^(\d+) 页扫描页都变成了文字$/, (m) => `${m[1]} scanned page(s) are text now`],
  [/^(\d+) 页变成了文字；第 (.+) 页没认出来（手写或太模糊），保持原样$/, (m) => `${m[1]} page(s) are text now; page ${m[2]} could not be read (handwriting, or too blurred) and stays as it is`],
  [/^识别中断了：(.+)$/, (m) => `Reading was interrupted: ${m[1]}`],
  [/^没能开始识别：(.+)$/, (m) => `Could not start reading: ${EN[m[1]] ?? m[1]}`],
  [/^识字 (\d+\/\d+)$/, (m) => `Reading ${m[1]}`],
  [/^(\d+) 页扫描页，我都看过啦 ✓$/, (m) => `I have read all ${m[1]} scanned pages ✓`],
  [/^你连续复习了 (\d+) 天(?:，(它长到了这么高|火烧得这么旺|珊瑚长成了这样|它盖到了这么高|火堆烧到了这么旺))?$/, (m) => `${m[1]} days in a row${m[2] ? { 它长到了这么高: ' have made it this tall', 火烧得这么旺: ': that is how high the fire burns', 珊瑚长成了这样: ': that is how the coral has grown', 它盖到了这么高: ' have built it this high', 火堆烧到了这么旺: ': that is how high the fire burns' }[m[2]] : ''}`],
  [/^你连续复习了 (\d+) 天，点到了第 (\d+) 支蜡烛$/, (m) => `${m[1]} days in a row: ${m[2]} candles are burning`],
  [/^共 (\d+) 朵，染红了 (\d+) 朵$/, (m) => `${m[2]} of ${m[1]} painted red`],
  [/^染红了 (\d+) 朵$/, (m) => `${m[1]} painted red`],
  [/^装上 (\d+) 个，共 (\d+) 个$/, (m) => `${m[1]} of ${m[2]} parts in place`],
  [/^装上 (\d+) 个$/, (m) => `${m[1]} parts in place`],
  [/^折好 (\d+) 颗$/, (m) => `${m[1]} ${m[1] === '1' ? 'star' : 'stars'}`],
  [/^这一轮 (\d+) 颗$/, (m) => `of ${m[1]} in this round`],
  [/^连续复习一天就多一(?:片花瓣|圈年轮|颗玻璃珠)，已经有 (\d+) (片|圈|颗)了$/, (m) => `One more for every day in a row: ${m[1]} ${{ 片: 'petals', 圈: 'rings', 颗: 'marbles' }[m[2]]} so far`],
  [/^这一轮做完的 (\d+) 张$/, (m) => `${m[1]} done in this round`],
  [/^共 (\d+) 张$/, (m) => `of ${m[1]}`],
  [/^(\d+) 月 (\d+) 日$/, (m) => `${['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][Number(m[1]) - 1]} ${m[2]}`],
  [/^第 (\d+) 页，共 (\d+) 页$/, (m) => `Page ${m[1]} of ${m[2]}`],
  [/^读到第 (\d+) 页，共 (\d+) 页$/, (m) => `Page ${m[1]} of ${m[2]}`],
  [/^读到第 (\d+) 页$/, (m) => `Stopped at page ${m[1]}`],
  [/^本节 (\d+ \/ \d+)$/, (m) => `Screen ${m[1]} of this section`],
  [/^无法生成文档总结：(.+)$/, (m) => `Could not summarise the document. ${en(m[1]) ?? m[1]}`],
  [/^已回到上次阅读的第 (\d+) 页$/, (m) => `Back where you stopped: page ${m[1]}`],
  [/^返回第 (\d+) 页$/, (m) => `Back to page ${m[1]}`],
  [/^第 (\d+) 页 · ([^·]+?)(?: · (.+))?$/, (m) => `Page ${m[1]}: ${(EN[m[2]] ?? m[2]).toLowerCase()}${m[3] ? `; ${m[3].split('、').map((x) => EN[x] ?? x).join(', ')}` : ''}`],
  [/^第 (\d+) 页$/, (m) => `Page ${m[1]}`],
  [/^共 (\d+) 页$/, (m) => `${m[1]} pages`],
  [/^(\d+) 页$/, (m) => `${m[1]} ${m[1] === '1' ? 'page' : 'pages'}`],
  [/^(\d+) 页(，已打开)?$/, (m) => `${m[1]} pages${m[2] ? ', open' : ''}`],
  [/^已译 (\d+)%$/, (m) => `${m[1]}% translated`],
  [/^(\d+) 份$/, (m) => m[1]],
  [/^(\d+) \/ (\d+) 份$/, (m) => `${m[1]} of ${m[2]}`],
  [/^(\d+) 个术语，已采用 (\d+)$/, (m) => `${m[1]} terms, ${m[2]} approved`],
  [/^失败：(.+)$/, (m) => `Failed: ${en(m[1]) ?? m[1]}`],
  [/^· 失败 (\d+)（已标红）$/, (m) => `· ${m[1]} failed (marked red)`],
  [/^· 失败 (\d+)$/, (m) => `· ${m[1]} failed`],
  [/^· ([^·]*(?:设置|稍后再试|换一个模型|充值|服务商).*)$/, (m) => `· ${en(m[1]) ?? m[1]}`],
  [/^(阅读助手调用|总结生成|查询|翻译图片)失败：(.+)$/, (m) => `${({ 阅读助手调用: 'The assistant failed', 总结生成: 'The summary failed', 查询: 'The lookup failed', 翻译图片: 'Translating the picture failed' } as Record<string, string>)[m[1]]}: ${en(m[2]) ?? m[2]}`],
  [/^已选 (\d+) 个$/, (m) => `${m[1]} selected`],
  [/^确认删除 (\d+) 个$/, (m) => `Delete ${m[1]} for good`],
  [/^选中 (.+)$/, (m) => `Select ${m[1]}`],
  [/^(已采用|已改为待定|已拒绝|已设为全局|已改为仅本文档|已设为课程共用|已删除) (\d+) 个术语$/, (m) => `${({ 已设为课程共用: 'Shared with the course:', 已采用: 'Approved', 已改为待定: 'Set to pending', 已拒绝: 'Rejected', 已设为全局: 'Made global', 已改为仅本文档: 'Limited to this document', 已删除: 'Deleted' } as Record<string, string>)[m[1]]} ${m[2]} terms`],
  [/^批量操作失败：(.*)$/, (m) => `Could not change the terms: ${m[1]}`],
  [/^(\d+) \/ (\d+) 个术语，已采用 (\d+)$/, (m) => `${m[1]} of ${m[2]} terms, ${m[3]} approved`],
  [/^(整页预览|逐句对照|电子书|连续阅读)，第 (\d+) 页$/, (m) => `${VIEW[m[1]]}, page ${m[2]}`],
  [/^(原文|译文)第 (\d+) 页$/, (m) => `${SIDE[m[1]]}, page ${m[2]}`],
  [/^(原文|译文)这一侧，用 LaTeX 书写$/, (m) => `${SIDE[m[1]]} side, written in LaTeX`],
  [/^已添加第 (\d+) 页$/, (m) => `Page ${m[1]} added`],
  [/^把第 (\d+) 页往前移$/, (m) => `Move page ${m[1]} earlier`],
  [/^把第 (\d+) 页往后移$/, (m) => `Move page ${m[1]} later`],
  [/^删除第 (\d+) 页…$/, (m) => `Delete page ${m[1]}…`],
  [/^确认删除第 (\d+) 页（不能撤销）$/, (m) => `Really delete page ${m[1]} (cannot be undone)`],
  [/^这一页现在是第 (\d+) 页$/, (m) => `This page is now page ${m[1]}`],
  [/^(\d+) 天前打开过$/, (m) => `Opened ${m[1]} days ago`],
  [/^关联第 (\d+) 页$/, (m) => `Link to page ${m[1]}`],
  [/^全部 (\d+)$/, (m) => `All ${m[1]}`],
  [/^高亮 (\d+)$/, (m) => `Highlights ${m[1]}`],
  [/^笔记 (\d+)$/, (m) => `Notes ${m[1]}`],
  [/^今天 (\d\d:\d\d)$/, (m) => `Today ${m[1]}`],
  [/^没有名称里带「(.*)」的文档$/, (m) => `No document with “${m[1]}” in its name`],
  [/^没有匹配「(.*)」的术语$/, (m) => `No term matches “${m[1]}”`],
  [/^翻译进度 (\d+)%$/, (m) => `Translation progress ${m[1]}%`],
  [/^已翻译 (\d+)\/(\d+) 个文本块(?:，(\d+) 个失败)?$/, (m) => `${m[1]} of ${m[2]} text blocks translated${m[3] ? `, ${m[3]} failed` : ''}`],
  [/^第 (\d+) 页：已译 (\d+)\/(\d+)$/, (m) => `Page ${m[1]}: ${m[2]} of ${m[3]} translated`],
  [/^约 (\d+) 秒$/, (m) => `about ${m[1]} s`],
  [/^已译 (\d+)% · (\d+) 失败$/, (m) => `${m[1]}% translated, ${m[2]} failed`],
  [/^第 (\d+) 页：已译 (\d+)\/(\d+)，(\d+) 个失败$/, (m) => `Page ${m[1]}: ${m[2]} of ${m[3]} translated, ${m[4]} failed`],
  [/^已加密保存（(.*)）$/, (m) => `Stored encrypted (${m[1]})`],
  [/^(.+) 输入单价（缓存未命中）$/, (m) => `${m[1]} input price (not cached)`],
  [/^(.+) 输入单价（缓存命中）$/, (m) => `${m[1]} input price (cached)`],
  [/^(.+) 输出单价$/, (m) => `${m[1]} output price`],
  [/^(.+) 高峰倍率$/, (m) => `${m[1]} peak multiplier`],
  [/^次模型调用，(\d+) 路并发$/, (m) => ` model calls, ${m[1]} at a time`],
  [/^第 (\d+) 页往前一位$/, (m) => `Page ${m[1]} one place earlier`],
  [/^第 (\d+) 页往后一位$/, (m) => `Page ${m[1]} one place later`],
  [/^线条颜色：(.+)$/, (m) => `Line colour: ${EN[m[1]] ?? m[1]}`],
  [/^适合整页（(.+?)）（开启后随窗口大小自动调整）$/, (m) => `Fit page (${m[1]}); follows the window size`],
  [/^(\d+) 号$/, (m) => `${m[1]} px`],
  [/^翻页（(.+?)）：一次一页.*$/, (m) => `Pages (${m[1]}): one page at a time instead of scrolling. In Page view the original pages; in Sentence view with the translation alone, an e-book`],
  [/^适合宽度（(.+?)）（开启后随窗口和面板宽度自动调整）$/, (m) => `Fit width (${m[1]}); follows the window and panel width`],
  [/^打开 (.+)$/, (m) => `Open ${m[1]}`],
  [/^关闭 (.+)$/, (m) => `Close ${m[1]}`],
  [/^删除 (.+)$/, (m) => `Delete ${m[1]}`],
  // courses
  [/^第 (\d+) 周$/, (m) => `Week ${m[1]}`],
  [/^第 (\d+) 周：(\d+) 份$/, (m) => `Week ${m[1]}: ${m[2]}`],
  [/^没认出周数：(\d+) 份$/, (m) => `No week found: ${m[1]}`],
  [/^找到 (\d+) 份 PDF、Word 和 PPT$/, (m) => `${m[1]} PDF, Word and PowerPoint files`],
  [/^导入 (\d+) 份$/, (m) => `Import ${m[1]}`],
  [/^导入「(.+)」$/, (m) => `Import “${m[1]}”`],
  [/^会放进已有的「(.+)」$/, (m) => `They go into “${m[1]}”`],
  [/^正在导入 (\d+) \/ (\d+)$/, (m) => `Importing ${m[1]} of ${m[2]}`],
  [/^新导入 (\d+) 份$/, (m) => `${m[1]} imported`],
  [/^已经有的 (\d+) 份$/, (m) => `${m[1]} already here`],
  [/^没成功 (\d+) 份$/, (m) => `${m[1]} failed`],
  [/^已选 (\d+) 份$/, (m) => `${m[1]} selected`],
  [/^(\d+) 份文档$/, (m) => `${m[1]} documents`],
  [/^(\d+) 处$/, (m) => `${m[1]} places`],
  [/^第 ([\d、]+) 页( 等)?$/, (m) => `p. ${m[1].replace(/、/g, ', ')}${m[2] ? ' …' : ''}`],
  [/^这份文档里还有 (\d+) 处$/, (m) => `${m[1]} more in this document`],
  [/^没有哪份文档里有「(.+)」$/, (m) => `No document contains “${m[1]}”`],
  [/^在内容里找「(.+)」$/, (m) => `Find “${m[1]}” inside the documents`],
  [/^正在讲义里找：(.+)$/, (m) => `Looking for: ${m[1].replace(/、/g, ', ')}`],
  [/^导出笔记：(.+)$/, (m) => `Export notes: ${m[1]}`],
  [/^(\d\d-\d\d) 至 (\d\d-\d\d)$/, (m) => `${m[1]} to ${m[2]}`],
  [/^确认删除，(\d+) 个共用术语会变成全局$/, (m) => `Delete; its ${m[1]} shared terms become global`],
  [/^已经有一门叫「(.+)」的课程了$/, (m) => `There already is a course called “${m[1]}”`],
  [/^「(.+)」的每一份讲义都会使用$/, (m) => `Used by every handout of “${m[1]}”`],
  [/^(搜索失败|没有放好)：(.+)$/, (m) => `${m[1] === '搜索失败' ? 'The search failed' : 'That did not work'}: ${en(m[2]) ?? m[2]}`],
  [/^已用 (.+) 转成 PDF$/, (m) => `Converted to PDF with ${m[1]}`],
  // review
  [/^今天有 (\d+) 张卡片$/, (m) => `${m[1]} ${m[1] === '1' ? 'card' : 'cards'} for today`],
  [/^大约 (\d+) 分钟(?:，已经做了 (\d+) 张)?$/, (m) => `About ${m[1]} min${m[2] ? `; ${m[2]} done already` : ''}`],
  [/^在记 (\d+) 张(?:，明天 (\d+) 张)?$/, (m) => `Learning ${m[1]}${m[2] ? `; ${m[2]} tomorrow` : ''}`],
  [/^第 (\d+) 张，共 (\d+) 张$/, (m) => `Card ${m[1]} of ${m[2]}`],
  [/^(\d+) 天后$/, (m) => `in ${m[1]} days`],
  [/^(\d+) 张$/, (m) => m[1]],
  [/^周([日一二三四五六])$/, (m) => ({ 日: 'Sun', 一: 'Mon', 二: 'Tue', 三: 'Wed', 四: 'Thu', 五: 'Fri', 六: 'Sat' } as Record<string, string>)[m[1]]],
  [/^这一轮 (\d+) 张，做完了$/, (m) => `All ${m[1]} done`],
  [/^一次就记得 (\d+) 张；忘了的 (\d+) 张明天再见一面。$/, (m) => `You knew ${m[1]} at once. The ${m[2]} you forgot come back tomorrow.`],
  [/^记得 (\d+) 张，有点模糊 (\d+) 张。下次会隔得更久。$/, (m) => `${m[1]} remembered, ${m[2]} with effort. They will wait longer next time.`],
  [/^一共在记 (\d+) 张，快忘的时候会再拿出来。$/, (m) => `${m[1]} cards in all; each comes back just before you would forget it.`],
  [/^已经连续 (\d+) 天了。$/, (m) => `${m[1]} days in a row.`],
  [/^连续 (\d+) 天$/, (m) => `${m[1]} days in a row`],
  [/^(\d+) 道题，答对 (\d+) 道$/, (m) => `${m[2]} of ${m[1]} right`],
  [/^没答对的 (\d+) 道会排进每日复习，明天再问你。$/, (m) => `The ${m[1]} you missed join the daily review and come back tomorrow.`],
  [/^第 (\d+) 页自测$/, (m) => `Questions on page ${m[1]}`],
  [/^正在读第 (\d+) 页，出几道题…$/, (m) => `Reading page ${m[1]} and writing questions…`],
  [/^正在写第 (\d+) 页的公式卡…$/, (m) => `Writing the formula cards of page ${m[1]}…`],
  [/^做好了 (\d+) 张，先对一遍$/, (m) => `${m[1]} cards written: check them first`],
  [/^看原文第 (\d+) 页$/, (m) => `See page ${m[1]}`],
  [/^翻到原文第 (\d+) 页$/, (m) => `Go to page ${m[1]}`],
  [/^(术语|公式|划线|题目) (\d+)$/, (m) => `${({ 术语: 'Terms', 公式: 'Formulas', 划线: 'Highlights', 题目: 'Questions' } as Record<string, string>)[m[1]]} ${m[2]}`],
  [/^公式卡没有做成：(.+)$/, (m) => `No formula card: ${en(m[1]) ?? m[1]}`],
  [/^没有出成题目：(.+)$/, (m) => `No questions: ${en(m[1]) ?? m[1]}`],
  [/^公式卡做好了：(.+)$/, (m) => `Formula card ready: ${m[1]}`],
  [/^这一张没有记上：(.+)$/, (m) => `This answer was not saved: ${en(m[1]) ?? m[1]}`],
  // v1.27
  [/^(.+)（已存 Key）$/, (m) => `${en(m[1]) ?? m[1]} (key saved)`],
  [/^在 (.+) 的开放平台里创建，复制到这里$/, (m) => `Create one on ${en(m[1]) ?? m[1]}'s developer site and paste it here`],
  [/^连上了，用了 (\d+) 毫秒$/, (m) => `Connected in ${m[1]} ms`],
  [/^没有连上：(.*)$/, (m) => `Not connected: ${en(m[1]) ?? m[1]}`],
  [/^没有拿到模型列表：(.*)$/, (m) => `No list of models: ${en(m[1]) ?? m[1]}`],
  [/^没有匹配「(.*)」的模型$/, (m) => `No model matches “${m[1]}”`],
  [/^不填就用 (.+)$/, (m) => `${m[1]} if left empty`],
  [/^(\d+) 个模型$/, (m) => `${m[1]} models`],
  [/^每天最多 (\d+) 张$/, (m) => `At most ${m[1]} a day`],
  [/^其中新卡片 (\d+) 张$/, (m) => `${m[1]} of them new`],
  [/^每次启动时备份文档库：译文、笔记、划线、术语、卡片。最多一小时一次，留最近 (\d+) 份。文档本身的文件不在备份里。$/, (m) => `The library is backed up at every start: translations, notes, highlights, terms, cards. At most once an hour; the last ${m[1]} are kept. The files themselves are not in it.`],
  [/^已恢复，现在有 (\d+) 份文档(?:；(.*))?$/, (m) => `Done: ${m[1]} documents now${m[2] ? `; ${m[2].split('；').map((x) => en(x) ?? x).join('; ')}` : ''}`],
  [/^(\d+) 份文档的文件已经删除，没有恢复$/, (m) => `${m[1]} could not come back because their files are deleted`],
  [/^(\d+) 份文档的页数后来改过，译文可能对不上页$/, (m) => `${m[1]} have had pages added or removed since, so the translation may be off`],
  [/^(没有恢复|没有保存成功|设置没有保存成功|没有删掉)：(.*)$/, (m) => `${({ 没有恢复: 'Not restored', 没有保存成功: 'Not saved', 设置没有保存成功: 'The settings were not saved', 没有删掉: 'Not deleted' } as Record<string, string>)[m[1]]}: ${en(m[2]) ?? m[2]}`],
  [/^现在是(高峰|空闲)时段。换算成你电脑的时间，高峰是 (.*)（周一至周五，法定节假日认不出来）$/, (m) => `It is ${m[1] === '高峰' ? 'peak' : 'off-peak'} time now. By your clock the peak is ${m[2].replace('、', ' and ')} (Monday to Friday; public holidays are not recognised)`],
  [/^(\S+) 的价格，含缓存命中价和高峰倍率$/, (m) => `As of ${m[1]}, with cached input and the peak factor`],
  [/^有新版本 v([\d.]+)$/, (m) => `Version ${m[1]} is out`],
  [/^已删除「(.*)」$/, (m) => `Deleted “${m[1]}”`],
  [/^已删除 (\d+) 份文档$/, (m) => `Deleted ${m[1]} documents`],
  [/^(.+) 的更多操作$/, (m) => `More for ${m[1]}`],
  [/^和「(.+)」用了同一个键，只有一个会起作用$/, (m) => `The same key as “${en(m[1]) ?? m[1]}”: only one of them works`],
  [/^默认是 (.+)$/, (m) => `Usually ${m[1].replace('空格', 'Space')}`],
  [/^现在用的是服务器版，账号 (.*)。退出后这台设备要重新登录$/, (m) => `This is the server version, signed in as ${m[1]}. Afterwards this device has to sign in again`],
  [/^下载并更新到 v([\d.]+)$/, (m) => `Download and update to v${m[1]}`],
  [/^v([\d.]+) 更新了什么$/, (m) => `What is new in v${m[1]}`],
  [/^Lv\.(\d+) (\S+)$/, (m) => `Lv.${m[1]} ${en(m[2]) ?? m[2]}`],
  [/^今天的目标：(\d+) 页（点一下换一个：(.*)）$/, (m) => `Today's goal: ${m[1]} pages (press for another: ${m[2]})`],
  [
    /^今天 (\d+) 页((?: · .*)?)$/,
    (m) =>
      `${m[1]} pages today${m[2]
        .replace(/(\d+) 小时 (\d+) 分/, '$1 h $2 min')
        .replace(/(\d+) 分钟/, '$1 min')
        .replace(/专注 (\d+) 次/, 'focused $1×')
        .replace(/连续 (\d+) 天/, '$1 days in a row')}`,
  ],
  [/^有 (\d+) 段没有译文，另有 (\d+) 段的译文可能和原文对不上$/, (m) => `${m[1]} paragraphs have no translation, and ${m[2]} may no longer match their text`],
  [/^更新后版面重新识别过，有 (\d+) 段需要补上译文$/, (m) => `The update read this document again: ${m[1]} paragraphs need a translation`],
  [/^有 (\d+) 段没有译文，现在显示的是原文$/, (m) => `${m[1]} paragraphs have no translation; the original is shown`],
  [/^有 (\d+) 段的译文可能和原文对不上（更新后版面重新识别过）$/, (m) => `The translation of ${m[1]} paragraphs may not match their text (the update read this document again)`],
  [/^大约 ([^\d\s]{1,3}[\d.]+)$/, (m) => `about ${m[1]}`],
  [/^只翻译没有译文的 (\d+) 个$/, (m) => `Only the ${m[1]} without a translation`],
  [/^它现在的心情：(.+)$/, (m) => `Its mood: ${en(m[1]) ?? m[1]}`],
  [/^专注 (\d+) 分钟$/, (m) => `Focus for ${m[1]} minutes`],
  [/^(\d+) 分$/, (m) => `${m[1]} min`],
  [/^(专注中|休息中) ([\d:]+)$/, (m) => `${m[1] === '专注中' ? 'Focusing' : 'Break'} ${m[2]}`],
];

/** null: not something we know how to say in English */
export function en(text: string): string | null {
  const core = text.trim();
  if (!core || !CJK.test(core)) return null;
  let out = EN[core];
  if (out === undefined) {
    for (const [re, fn] of RULES) {
      const m = re.exec(core);
      if (m) {
        out = fn(m);
        break;
      }
    }
  }
  if (out === undefined) {
    // "设置（Ctrl+,）" — a known label with a shortcut or a remark in brackets
    const m = /^(.+?)（([^（）]*)）$/.exec(core);
    if (m && EN[m[1]] !== undefined) out = `${EN[m[1]]} (${EN[m[2]] ?? m[2]})`;
    // "译文这一侧：…" style prefixes are left alone
  }
  if (out === undefined) {
    // "上一页：Alt + ←" — a known name and what it is set to
    const m = /^([^：]+)：(.+)$/.exec(core);
    if (m && EN[m[1]] !== undefined && (!CJK.test(m[2]) || en(m[2]) !== null)) out = `${EN[m[1]]}: ${en(m[2]) ?? m[2]}`;
  }
  if (out === undefined && core.includes('，')) {
    // "第 2 周，3 处，第 2 页": known when every part is
    const parts = core.split('，').map((x) => (CJK.test(x) ? en(x) : x));
    if (parts.every((x) => x !== null)) out = parts.join(', ');
  }
  if (out === undefined) return null;
  return text.replace(core, out);
}

/** What is being read, typed or named by the reader: never translated. */
const KEEP =
  '.shelf-name:not(.is-ours), .home-card-course, .lib-doc-title, .lib-hit-text, .lib-question, .lib-notes, .lib-file, .rv-word, .rv-context, .rv-passage, .rv-answer, .rv-meaning, .rv-hint, .rv-tex, .rv-parts, .rv-options, .rv-row-title, .rv-source-title, .rv-docs span, .rv-row-doc, .abs-page, .pdf-page, .flow-view, .note-content, .hl-quote, .md, .chat-msg, .chat-list, textarea, input, [contenteditable="true"], .lang-switch, ' +
  '.term-input, .home-card-title, .home-now-title, .home-peek-title, .doc-tab-title, .lib-title, .katex, .formula-preview, code, pre, script, style, .pet-bubble';
const ATTRS = ['title', 'placeholder', 'aria-label'];

export function startEnglish(): void {
  if (getLang() !== 'en') return;
  document.documentElement.lang = 'en';
  const zhOf = new WeakMap<Text, string>(); // what React last wrote into a text node
  let applying = false;

  // (the e-book's foot is ours, though it sits in the text)
  const kept = (el: Element | null) => !el || (!!el.closest(KEEP) && !el.closest('.book-foot'));

  const textOf = (el: Element) => {
    // an element made only of text pieces ("第 ", "3", " 页") is one sentence
    // (also between elements: a checkbox, then "关联第 ", "1", " 页")
    const runs: Text[][] = [[]];
    for (const k of Array.from(el.childNodes)) {
      if (k.nodeType === Node.TEXT_NODE) {
        const t = k as Text;
        // kept before it is written over: when React changes only the "3", the rest is needed again
        if (!zhOf.has(t)) zhOf.set(t, t.data);
        runs[runs.length - 1].push(t);
      } else runs.push([]);
    }
    for (const run of runs) {
      if (run.length > 1) {
        const out = en(run.map((k) => zhOf.get(k) ?? k.data).join(''));
        if (out !== null) {
          if (run[0].data !== out) run[0].data = out;
          for (const k of run.slice(1)) if (k.data !== '') k.data = '';
          continue;
        }
      }
      for (const k of run) {
        const out = en(zhOf.get(k) ?? k.data);
        if (out !== null && k.data !== out) k.data = out;
      }
    }
  };

  const attrsOf = (el: Element) => {
    for (const a of ATTRS) {
      const v = el.getAttribute(a);
      if (v && CJK.test(v)) {
        const out = en(v);
        if (out !== null) el.setAttribute(a, out);
      }
    }
  };

  const walk = (root: Node) => {
    if (root.nodeType === Node.TEXT_NODE) {
      const p = root.parentElement;
      if (p && !kept(p)) textOf(p);
      return;
    }
    if (!(root instanceof Element)) return;
    // attributes belong to the interface even on elements whose text is the reader's (an input's placeholder)
    attrsOf(root);
    for (const el of Array.from(root.querySelectorAll('[title], [placeholder], [aria-label]'))) attrsOf(el);
    if (kept(root)) return;
    const seen = new Set<Element>();
    const it = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = it.nextNode(); n; n = it.nextNode()) {
      const t = n as Text;
      const p = t.parentElement;
      if (!p || seen.has(p)) continue;
      if (!CJK.test(t.data) && !zhOf.has(t)) continue;
      seen.add(p);
      if (!kept(p)) textOf(p);
    }
  };

  const run = (fn: () => void) => {
    applying = true;
    try {
      fn();
    } finally {
      observer.takeRecords(); // our own writes are not news
      applying = false;
    }
  };

  const observer = new MutationObserver((records) => {
    if (applying) return;
    run(() => {
      for (const r of records) {
        if (r.type === 'characterData') {
          const t = r.target as Text;
          zhOf.set(t, t.data); // React wrote this
          const p = t.parentElement;
          if (p && !kept(p)) textOf(p);
        } else if (r.type === 'attributes') {
          attrsOf(r.target as Element);
        } else {
          r.addedNodes.forEach((n) => {
            if (n.nodeType === Node.TEXT_NODE) zhOf.set(n as Text, (n as Text).data);
            walk(n);
          });
        }
      }
    });
  });
  const begin = () => {
    run(() => walk(document.body));
    observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
    const title = document.querySelector('title');
    const fixTitle = () => {
      const m = /^(.*) - (PDF 双语翻译阅读器.*)$/.exec(document.title);
      const out = m ? `${m[1]} - ${EN[m[2]] ?? m[2]}` : EN[document.title];
      if (out && out !== document.title) document.title = out;
    };
    fixTitle();
    if (title) new MutationObserver(fixTitle).observe(title, { childList: true, characterData: true, subtree: true });
  };
  if (document.body) begin();
  else document.addEventListener('DOMContentLoaded', begin);
}
