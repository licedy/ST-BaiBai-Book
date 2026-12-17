import { sanitizeTagName } from '@/api/settings';
import { stripThinkBlocks } from './timeTag';
import type { SummaryDelta } from './types';

/** 正文内置摘要的默认标签名。 */
export const DEFAULT_INLINE_SUMMARY_TAG = 'MemoryOS';

export interface InlineSummaryExtracted {
  /** 清洗后的摘要正文（保证非空）。 */
  text: string;
  /** 可选时间串（来自标签 time 属性或「时间：」行）。 */
  time: string;
  /** 可选地点串（来自「地点：」行）。 */
  location: string;
}

/** 规整用户配置的标签名；空或非法时回退默认标签。 */
export function normalizeInlineSummaryTag(raw: string): string {
  return sanitizeTagName(raw) || DEFAULT_INLINE_SUMMARY_TAG;
}

/**
 * 构造匹配 `<tag ...>...</tag>` 的全局正则（大小写不敏感）。
 *  - 使用 `(?=[\\s>])` 替代 `\\b`：兼容中文/Unicode 标签名，并避免 `<Mem>` 误匹配 `<MemoryOS>`。
 *  - 属性段禁止未加引号的 `/`，避免自闭合 `<Tag />` 跨段吞掉后方的真实配对标签；
 *    同时允许双引号/单引号内出现 `/`（如 `time="2026/09/07 10:00"`）。
 */
function buildInlineTagRegex(tag: string): RegExp {
  return new RegExp(
    `<${tag}(?=[\\s>])((?:[^>"'/]|"[^"]*"|'[^']*')*)>([\\s\\S]*?)</${tag}\\s*>`,
    'gi',
  );
}

/** 解析单个匹配块的内部字段；摘要正文为空时返回 null。 */
function parseMatchedBlock(attrs: string, rawBody: string): InlineSummaryExtracted | null {
  const attrMatch = attrs.match(/\btime\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
  const attrTime = (attrMatch?.[1] ?? attrMatch?.[2] ?? '').trim();

  let body = rawBody.trim();
  let lineTime = '';
  let location = '';

  // 按行扫描时间与地点，允许「时间：」「时间:」「地点：」「地点:」，只消费首个匹配行。
  const lines = body.split(/\r?\n/);
  const keptLines: string[] = [];
  for (const rawLine of lines) {
    if (!lineTime) {
      const tm = rawLine.match(/^[ \t]*时间\s*[：:][ \t]*(.+?)[ \t]*$/);
      if (tm) {
        lineTime = tm[1].trim();
        continue;
      }
    }
    if (!location) {
      const lm = rawLine.match(/^[ \t]*地点\s*[：:][ \t]*(.+?)[ \t]*$/);
      if (lm) {
        location = lm[1].trim();
        continue;
      }
    }
    keptLines.push(rawLine);
  }

  // 去掉可选前缀「摘要：」或「事件：」，再把多行摘要折成单段紧凑文本。
  body = keptLines
    .join('\n')
    .replace(/^[ \t]*(?:摘要|事件)\s*[：:][ \t]*/m, '')
    .replace(/\r?\n+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();

  if (!body) return null;
  return {
    text: body,
    time: attrTime || lineTime,
    location,
  };
}

/**
 * 从单条消息正文中提取内置摘要标签。
 *  - 先剥离 `<think>` / `<thinking>` 思维链，避免误抓草稿里的示例标签；
 *  - 若正文内出现多个同名标签，取最后一个**摘要正文非空**的块；
 *  - 未命中或正文为空返回 null（调用方自动回退至 API 摘要）。
 */
export function extractInlineSummary(mes: string, tagName: string): InlineSummaryExtracted | null {
  const tag = sanitizeTagName(tagName);
  if (!tag) return null;
  const cleaned = stripThinkBlocks(String(mes ?? ''));
  if (!cleaned) return null;

  const re = buildInlineTagRegex(tag);
  const matches: Array<{ attrs: string; body: string }> = [];
  for (let m = re.exec(cleaned); m; m = re.exec(cleaned)) {
    matches.push({ attrs: m[1] ?? '', body: m[2] ?? '' });
  }
  for (let i = matches.length - 1; i >= 0; i--) {
    const parsed = parseMatchedBlock(matches[i].attrs, matches[i].body);
    if (parsed) return parsed;
  }
  return null;
}

/** 快速判断某条消息正文是否包含可用的内置摘要标签。 */
export function hasInlineSummary(mes: string, tagName: string): boolean {
  return extractInlineSummary(mes, tagName) !== null;
}

/**
 * 解析内置摘要中的时间字符串为起止时间。
 *  - 保护连字符日期（如 `2026-09-07 10:00`），不会把日期内的 `-` 误切为区间；
 *  - 支持同日省略右端日期（如 `2026/09/07 10:00 - 10:30` → 右端继承 `2026/09/07 `）；
 *  - 支持两侧完整日期范围（如 `2026/09/07 10:00 - 2026/09/08 08:00`）与 `~`/`～`/`–`/`—`/`→`/`至` 分隔；
 *  - 单点时间则起止相同。
 */
export function parseInlineTimeRange(time: string): { timeStart?: string; timeEnd?: string } {
  const s = String(time ?? '').trim();
  if (!s) return {};

  let left = '';
  let right = '';

  // ① 明确的区间分隔符：带空白的 `-`/`–`/`—`，或 `~`/`～`/`–`/`—`/`→`，或 `至`
  const explicitMatch = s.match(/^(.+?)(?:\s+[-–—]\s+|\s*[~～–—→]\s*|\s+至\s+)(.+)$/);
  if (explicitMatch) {
    left = explicitMatch[1].trim();
    right = explicitMatch[2].trim();
  } else {
    // ② 紧凑连字符区间（无空格），仅当左端以 HH:mm 结尾且右端为 HH:mm 或完整年份日期时切分
    const tightMatch = s.match(/^(.+?\d{1,2}:\d{2}(?::\d{2})?)\s*-\s*(\d{1,2}:\d{2}(?::\d{2})?(?:\s+.*)?|\d{4}[/.年-].+)$/);
    if (tightMatch) {
      left = tightMatch[1].trim();
      right = tightMatch[2].trim();
    }
  }

  if (left && right) {
    // 若右端仅含时刻（如 10:30）而左端含「日期前缀 + 时刻」，自动补全右端日期前缀，保证相对时间计算一致
    if (/^\d{1,2}:\d{2}(?::\d{2})?$/.test(right)) {
      const prefixMatch = left.match(/^(.+?[\s·]+)\d{1,2}:\d{2}(?::\d{2})?$/);
      if (prefixMatch) {
        right = `${prefixMatch[1]}${right}`;
      }
    }
    return { timeStart: left, timeEnd: right };
  }

  return { timeStart: s, timeEnd: s };
}

/**
 * 将正文直提结果构造成标准 SummaryDelta，直接复用 engine.ts 的 applyLeafForFloor 落叶链路。
 *  - 若提取到 location，同时置 locationPath: [] 清空旧场景树路径锚点（与 apply.ts finalizeDelta 同口径）；
 *  - 不产出 items / vars / npcs / plans 等结构化变动，避免触发不必要的正文旁注写回。
 */
export function buildInlineSummaryDelta(extracted: InlineSummaryExtracted): SummaryDelta & { summary: string } {
  const range = parseInlineTimeRange(extracted.time);
  const delta: SummaryDelta & { summary: string } = {
    summary: extracted.text,
  };
  if (range.timeStart) delta.timeStart = range.timeStart;
  if (range.timeEnd) {
    delta.timeEnd = range.timeEnd;
    delta.time = range.timeEnd;
  } else if (range.timeStart) {
    delta.time = range.timeStart;
  }
  if (extracted.location) {
    delta.location = extracted.location;
    delta.locationPath = [];
  }
  return delta;
}

/** 生成教程弹窗展示用的标准格式示例（动态随当前标签名变化）。 */
export function buildInlineSummaryExample(tagName: string): string {
  const tag = normalizeInlineSummaryTag(tagName);
  return `<${tag}>\n时间：2026/09/07 10:00 - 10:30\n地点：旅馆一楼大堂\n摘要：两人在大堂交换了线索，决定午后前往旧港区调查失踪案。\n</${tag}>`;
}

/** 生成教程弹窗展示用的简写格式示例（time 属性写法）。 */
export function buildInlineSummaryShortExample(tagName: string): string {
  const tag = normalizeInlineSummaryTag(tagName);
  return `<${tag} time="2026/09/07 10:00 - 10:30">两人在大堂交换了线索，决定午后前往旧港区调查失踪案。</${tag}>`;
}

/** 生成可直接贴入主对话预设/世界书的格式要求片段（动态随当前标签名变化）。 */
export function buildInlineSummaryPromptSnippet(tagName: string): string {
  const tag = normalizeInlineSummaryTag(tagName);
  return [
    `在每次回复正文结束后，另起一段输出本轮剧情的简明摘要，并用 <${tag}>...</${tag}> 包裹：`,
    `<${tag}>`,
    `时间：YYYY/M/D HH:mm - HH:mm（与当前剧情时间一致，包含完整年份）`,
    `地点：当前主要场景名称`,
    `摘要：用 80～200 字客观概括本轮发生的关键事件、对话结论与状态变化，不要使用省略号或模糊指代。`,
    `</${tag}>`,
  ].join('\n');
}
