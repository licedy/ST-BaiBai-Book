import { afterEach, describe, expect, it } from 'vitest';
import { apiSettings } from '@/api/settings';
import {
  buildInlineSummaryDelta,
  buildInlineSummaryExample,
  buildInlineSummaryPromptSnippet,
  DEFAULT_INLINE_SUMMARY_TAG,
  extractInlineSummary,
  hasInlineSummary,
  normalizeInlineSummaryTag,
  parseInlineTimeRange,
} from './inlineSummary';
import { clampToTimeTags } from './timeTag';

describe('inlineSummary parser', () => {
  it('extracts standard multi-line block with time, location, and summary', () => {
    const mes = [
      '正文内容。',
      '<MemoryOS>',
      '时间：2026/09/07 10:00 - 10:30',
      '地点：旧港区仓库',
      '摘要：两人发现失踪船员留下的日记，决定夜里再探。',
      '</MemoryOS>',
    ].join('\n');

    expect(extractInlineSummary(mes, 'MemoryOS')).toEqual({
      text: '两人发现失踪船员留下的日记，决定夜里再探。',
      time: '2026/09/07 10:00 - 10:30',
      location: '旧港区仓库',
    });
  });

  it('supports time attribute shorthand, ASCII colons, case-insensitivity, and Chinese tag names', () => {
    const attrMes = `<memoryos time="2026/09/07 18:00">事件: 在酒馆与线人接头并取得钥匙。</memoryos>`;
    expect(extractInlineSummary(attrMes, 'MemoryOS')).toEqual({
      text: '在酒馆与线人接头并取得钥匙。',
      time: '2026/09/07 18:00',
      location: '',
    });

    const cnMes = `<剧情摘要>\n时间: 庆历四年春 辰时\n地点: 城西茶肆\n主角听闻盐引案线索。\n</剧情摘要>`;
    expect(extractInlineSummary(cnMes, '<剧情摘要>')).toEqual({
      text: '主角听闻盐引案线索。',
      time: '庆历四年春 辰时',
      location: '城西茶肆',
    });
  });

  it('ignores <think>/<thinking> blocks and picks the last non-empty block', () => {
    const mes = [
      '<think><MemoryOS>摘要：这是思维链草稿，不能抓。</MemoryOS></think>',
      '<thinking><MemoryOS>摘要：这也是思考块，不能抓。</MemoryOS></thinking>',
      '<MemoryOS />',
      '<MemoryOS>第一段有效摘要。</MemoryOS>',
      '<MemoryOS>时间：2026/09/07 12:00\n   \n</MemoryOS>',
    ].join('\n');

    // 最后一块只有时间没有摘要正文，应回退取前一块非空摘要；同时跳过自闭合 <MemoryOS /> 和 think 块
    expect(extractInlineSummary(mes, 'MemoryOS')).toEqual({
      text: '第一段有效摘要。',
      time: '',
      location: '',
    });
  });

  it('does not confuse prefix-similar tag names and returns null when empty or missing', () => {
    expect(extractInlineSummary('<MemoryOSExtra>其他块</MemoryOSExtra>', 'MemoryOS')).toBeNull();
    expect(extractInlineSummary('<MemoryOS>时间：2026/09/07 10:00\n地点：大堂</MemoryOS>', 'MemoryOS')).toBeNull();
    expect(extractInlineSummary('<MemoryOS>摘要：闭合标签含空格也能正常提取。</MemoryOS >', 'MemoryOS')).toEqual({
      text: '闭合标签含空格也能正常提取。',
      time: '',
      location: '',
    });
    expect(hasInlineSummary('普通正文没有任何摘要标签。', 'MemoryOS')).toBe(false);
    expect(normalizeInlineSummaryTag('</MemoryOS>')).toBe(DEFAULT_INLINE_SUMMARY_TAG);
    expect(normalizeInlineSummaryTag('   ')).toBe(DEFAULT_INLINE_SUMMARY_TAG);
  });

  it('parses single time, same-day abbreviated range, hyphenated ISO date, and cross-day range', () => {
    // 带连字符的公历单点日期不能被误切
    expect(parseInlineTimeRange('2026-09-07 10:00')).toEqual({
      timeStart: '2026-09-07 10:00',
      timeEnd: '2026-09-07 10:00',
    });
    // 同日右端省略日期：自动继承左端日期前缀
    expect(parseInlineTimeRange('2026/09/07 10:00 - 10:30')).toEqual({
      timeStart: '2026/09/07 10:00',
      timeEnd: '2026/09/07 10:30',
    });
    expect(parseInlineTimeRange('2026-09-07 10:00-10:30')).toEqual({
      timeStart: '2026-09-07 10:00',
      timeEnd: '2026-09-07 10:30',
    });
    // 跨日范围与波浪号分隔
    expect(parseInlineTimeRange('2026/09/07 22:00 ~ 2026/09/08 07:30')).toEqual({
      timeStart: '2026/09/07 22:00',
      timeEnd: '2026/09/08 07:30',
    });
    expect(parseInlineTimeRange('')).toEqual({});
  });

  it('builds a lean SummaryDelta with locationPath cleared when location is present', () => {
    const delta = buildInlineSummaryDelta({
      text: '完成调查并返回旅馆。',
      time: '2026/09/07 14:00 - 15:00',
      location: '银锚旅馆',
    });
    expect(delta).toEqual({
      summary: '完成调查并返回旅馆。',
      timeStart: '2026/09/07 14:00',
      timeEnd: '2026/09/07 15:00',
      time: '2026/09/07 15:00',
      location: '银锚旅馆',
      locationPath: [],
    });
    expect(buildInlineSummaryExample('MySummary')).toContain('<MySummary>');
    expect(buildInlineSummaryPromptSnippet('MySummary')).toContain('</MySummary>');
  });
});

describe('clampToTimeTags inline summary stripping', () => {
  const originalInline = { ...apiSettings.inlineSummary };

  afterEach(() => {
    Object.assign(apiSettings.inlineSummary, originalInline);
  });

  it('strips inline summary tag in internal cleaning only when enabled and stripInClean is true', () => {
    const mes = '正文第一段。\n<MemoryOS>\n时间：2026/09/07 10:00\n摘要：第一段摘要。\n</MemoryOS>';

    apiSettings.inlineSummary.enabled = true;
    apiSettings.inlineSummary.tagName = 'MemoryOS';
    apiSettings.inlineSummary.stripInClean = true;
    expect(clampToTimeTags(mes)).toBe('正文第一段。');
    // 原始 mes 不变，直接提取仍可读到完整摘要
    expect(extractInlineSummary(mes, 'MemoryOS')?.text).toBe('第一段摘要。');

    apiSettings.inlineSummary.stripInClean = false;
    expect(clampToTimeTags(mes)).toContain('<MemoryOS>');

    apiSettings.inlineSummary.enabled = false;
    apiSettings.inlineSummary.stripInClean = true;
    expect(clampToTimeTags(mes)).toContain('<MemoryOS>');
  });
});
