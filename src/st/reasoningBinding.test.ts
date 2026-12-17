import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiSettings, type ReasoningBindingRule } from '@/api/settings';
import type { STContext } from '@/st/context';
import {
  listAvailableChatPresets,
  listAvailableReasoningPresets,
  matchReasoningBinding,
  readCurrentModel,
  readCurrentPreset,
  readCurrentReasoningPreset,
  selectHostReasoningPreset,
  syncReasoningFormattingBinding,
} from './reasoningBinding';

function makeRule(overrides: Partial<ReasoningBindingRule>): ReasoningBindingRule {
  return {
    id: 'r1',
    enabled: true,
    matchType: 'model',
    pattern: '',
    reasoningPreset: '',
    ...overrides,
  };
}

function makeFakeContext(opts: {
  source?: string;
  modelField?: Record<string, unknown>;
  chatPreset?: string;
  chatPresets?: string[];
  reasoningPresets?: string[];
  reasoningNameMap?: Record<string, string | number>;
  initialReasoning?: string;
} = {}): {
  ctx: STContext;
  selectedCalls: string[];
  getActiveReasoning: () => string;
} {
  const reasoningPresets = opts.reasoningPresets ?? ['Think XML', 'check_list', 'DeepSeek'];
  let activeReasoning = opts.initialReasoning ?? 'Think XML';
  const selectedCalls: string[] = [];

  const reasoningPm = {
    getAllPresets: () => [...reasoningPresets],
    getSelectedPresetName: () => activeReasoning,
    findPreset: (name: string) => {
      if (opts.reasoningNameMap && name in opts.reasoningNameMap) {
        return opts.reasoningNameMap[name];
      }
      const idx = reasoningPresets.indexOf(name);
      return idx >= 0 ? String(idx) : undefined;
    },
    selectPreset: (val: string) => {
      selectedCalls.push(val);
      if (opts.reasoningNameMap) {
        const hit = Object.entries(opts.reasoningNameMap).find(([, v]) => String(v) === String(val));
        if (hit) {
          activeReasoning = hit[0];
          return;
        }
      }
      const idx = Number(val);
      if (Number.isInteger(idx) && idx >= 0 && idx < reasoningPresets.length) {
        activeReasoning = reasoningPresets[idx];
      } else if (reasoningPresets.includes(val)) {
        activeReasoning = val;
      }
    },
  };

  const chatPm = {
    getAllPresets: () => [...(opts.chatPresets ?? ['Gemini 通用预设', 'Claude 预设'])],
    getSelectedPresetName: () => opts.chatPreset ?? 'Gemini 通用预设',
  };

  const ctx = {
    chat: [],
    chatMetadata: {},
    name1: 'User',
    name2: 'Char',
    getCurrentChatId: () => 'chat1',
    getRequestHeaders: () => ({}),
    saveMetadataDebounced: () => {},
    saveMetadata: async () => {},
    saveChat: async () => {},
    reloadCurrentChat: async () => {},
    eventSource: { on: () => {} },
    eventTypes: {
      USER_MESSAGE_RENDERED: 'user_message_rendered',
      CHARACTER_MESSAGE_RENDERED: 'character_message_rendered',
      MESSAGE_SENT: 'message_sent',
      GENERATION_STARTED: 'generation_started',
      GENERATION_ENDED: 'generation_ended',
      MESSAGE_SWIPED: 'message_swiped',
      CHAT_CHANGED: 'chat_changed',
    },
    chatCompletionSettings: {
      chat_completion_source: opts.source ?? 'makersuite',
      preset_settings_openai: opts.chatPreset ?? 'Gemini 通用预设',
      ...(opts.modelField ?? { google_model: 'gemini-4n-preview' }),
    },
    powerUserSettings: {
      reasoning: { name: activeReasoning },
    },
    getPresetManager: (apiId?: string) => (apiId === 'reasoning' ? reasoningPm : chatPm),
  } as unknown as STContext;

  return {
    ctx,
    selectedCalls,
    getActiveReasoning: () => activeReasoning,
  };
}

afterEach(() => {
  apiSettings.reasoningBinding.enabled = false;
  apiSettings.reasoningBinding.showToast = true;
  apiSettings.reasoningBinding.rules = [];
  delete (globalThis as { window?: { SillyTavern?: unknown } }).window;
  vi.restoreAllMocks();
});

describe('matchReasoningBinding', () => {
  it('按模型关键词不区分大小写包含匹配(同预设下区分 4c / 4n)', () => {
    const rules: ReasoningBindingRule[] = [
      makeRule({ id: '1', matchType: 'model', pattern: '4c', reasoningPreset: 'Think XML' }),
      makeRule({ id: '2', matchType: 'model', pattern: '4n', reasoningPreset: 'check_list' }),
    ];

    const m1 = matchReasoningBinding(rules, { model: 'models/gemini-4C-exp', preset: 'Gemini 通用预设' });
    expect(m1?.targetPreset).toBe('Think XML');
    expect(m1?.matchedBy).toBe('model');

    const m2 = matchReasoningBinding(rules, { model: 'gemini-4n-preview', preset: 'Gemini 通用预设' });
    expect(m2?.targetPreset).toBe('check_list');
    expect(m2?.matchedBy).toBe('model');
  });

  it('同时命中模型规则与预设规则时,模型规则优先', () => {
    const rules: ReasoningBindingRule[] = [
      makeRule({ id: 'p1', matchType: 'preset', pattern: 'Gemini 通用预设', reasoningPreset: 'Think XML' }),
      makeRule({ id: 'm1', matchType: 'model', pattern: '4n', reasoningPreset: 'check_list' }),
    ];

    const m = matchReasoningBinding(rules, { model: 'gemini-4n', preset: 'Gemini 通用预设' });
    expect(m?.matchedBy).toBe('model');
    expect(m?.targetPreset).toBe('check_list');
  });

  it('模型未命中时回退按对话预设精确匹配', () => {
    const rules: ReasoningBindingRule[] = [
      makeRule({ id: 'm1', matchType: 'model', pattern: '4n', reasoningPreset: 'check_list' }),
      makeRule({ id: 'p1', matchType: 'preset', pattern: 'Gemini 通用预设', reasoningPreset: 'Think XML' }),
    ];

    const m = matchReasoningBinding(rules, { model: 'gemini-2.5-pro', preset: 'gemini 通用预设' });
    expect(m?.matchedBy).toBe('preset');
    expect(m?.targetPreset).toBe('Think XML');
  });

  it('跳过禁用或空规则,均未命中时返回 null', () => {
    const rules: ReasoningBindingRule[] = [
      makeRule({ id: '1', enabled: false, matchType: 'model', pattern: '4n', reasoningPreset: 'check_list' }),
      makeRule({ id: '2', enabled: true, matchType: 'model', pattern: '   ', reasoningPreset: 'Think XML' }),
    ];

    expect(matchReasoningBinding(rules, { model: 'gemini-4n', preset: 'Gemini 通用预设' })).toBeNull();
  });
});

describe('host readers and switching', () => {
  it('正确读取不同源的模型、预设与推理格式化列表', () => {
    const { ctx } = makeFakeContext({
      source: 'custom',
      modelField: { custom_model: 'my-proxy/gemini-4c' },
      chatPreset: '主用预设',
      chatPresets: ['主用预设', '备用预设'],
      reasoningPresets: ['Think XML', 'check_list'],
      initialReasoning: 'check_list',
    });

    expect(readCurrentModel(ctx)).toBe('my-proxy/gemini-4c');
    expect(readCurrentPreset(ctx)).toBe('主用预设');
    expect(readCurrentReasoningPreset(ctx)).toBe('check_list');
    expect(listAvailableChatPresets(ctx)).toEqual(['主用预设', '备用预设']);
    expect(listAvailableReasoningPresets(ctx)).toEqual(['Think XML', 'check_list']);
  });

  it('通过 PresetManager.findPreset + selectPreset 切换方案,已匹配时幂等跳过', () => {
    const { ctx, selectedCalls, getActiveReasoning } = makeFakeContext({
      reasoningPresets: ['Think XML', 'check_list'],
      initialReasoning: 'Think XML',
    });

    // 已是 Think XML -> 幂等跳过,不触发 selectPreset
    expect(selectHostReasoningPreset('Think XML', ctx)).toBe(true);
    expect(selectedCalls).toEqual([]);

    // 切换到 check_list(索引 "1")
    expect(selectHostReasoningPreset('check_list', ctx)).toBe(true);
    expect(selectedCalls).toEqual(['1']);
    expect(getActiveReasoning()).toBe('check_list');

    // 不存在的方案返回 false
    expect(selectHostReasoningPreset('nonexistent_format', ctx)).toBe(false);
  });

  it('syncReasoningFormattingBinding 按总开关与规则状态正确同步', () => {
    const { ctx, selectedCalls, getActiveReasoning } = makeFakeContext({
      source: 'makersuite',
      modelField: { google_model: 'gemini-4n' },
      reasoningPresets: ['Think XML', 'check_list'],
      initialReasoning: 'Think XML',
    });
    (globalThis as { window?: { SillyTavern?: { getContext: () => STContext } } }).window = {
      SillyTavern: { getContext: () => ctx },
    };

    apiSettings.reasoningBinding.enabled = false;
    apiSettings.reasoningBinding.showToast = false;
    apiSettings.reasoningBinding.rules = [
      makeRule({ id: '1', matchType: 'model', pattern: '4n', reasoningPreset: 'check_list' }),
    ];

    // 总开关关闭时跳过
    expect(syncReasoningFormattingBinding().status).toBe('disabled');
    expect(selectedCalls).toEqual([]);

    // force 模式可立即测试切换
    const res1 = syncReasoningFormattingBinding({ force: true, silent: true });
    expect(res1.status).toBe('switched');
    expect(res1.toPreset).toBe('check_list');
    expect(getActiveReasoning()).toBe('check_list');

    // 再次执行已是目标方案 -> unchanged
    apiSettings.reasoningBinding.enabled = true;
    const res2 = syncReasoningFormattingBinding({ silent: true });
    expect(res2.status).toBe('unchanged');
    expect(selectedCalls.length).toBe(1);
  });
});
