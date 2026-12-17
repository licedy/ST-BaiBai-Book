import {
  apiSettings,
  onSettingsReady,
  type ReasoningBindingMatchType,
  type ReasoningBindingRule,
} from '@/api/settings';
import { getContext, type STContext, type STPresetManager } from '@/st/context';
import { toast } from '@/st/toast';
import { watch } from 'vue';

/** 当前宿主的模型 / 预设 / 推理格式化快照 */
export interface ReasoningRuntimeSnapshot {
  model: string;
  preset: string;
  reasoningPreset: string;
}

/** 规则匹配结果 */
export interface ReasoningBindingMatch {
  rule: ReasoningBindingRule;
  targetPreset: string;
  matchedBy: ReasoningBindingMatchType;
}

/** 一次校对/应用的结果 */
export interface ReasoningSyncResult {
  status: 'disabled' | 'no-match' | 'unchanged' | 'switched' | 'unavailable';
  snapshot: ReasoningRuntimeSnapshot;
  match: ReasoningBindingMatch | null;
  fromPreset: string;
  toPreset: string;
}

/** ST chat_completion_source 到 oai_settings 模型字段名的映射(未列出的按 `${source}_model` 兜底) */
const SOURCE_MODEL_FIELD: Record<string, string> = {
  openai: 'openai_model',
  claude: 'claude_model',
  openrouter: 'openrouter_model',
  makersuite: 'google_model',
  vertexai: 'vertexai_model',
  custom: 'custom_model',
  deepseek: 'deepseek_model',
  xai: 'xai_model',
  mistralai: 'mistralai_model',
  cohere: 'cohere_model',
  perplexity: 'perplexity_model',
  groq: 'groq_model',
  nanogpt: 'nanogpt_model',
  aimlapi: 'aimlapi_model',
  moonshot: 'moonshot_model',
  zai: 'zai_model',
  siliconflow: 'siliconflow_model',
  electronhub: 'electronhub_model',
  chutes: 'chutes_model',
  fireworks: 'fireworks_model',
  cometapi: 'cometapi_model',
  azure_openai: 'azure_openai_model',
  ai21: 'ai21_model',
  pollinations: 'pollinations_model',
};

/** chat_completion_source 对应的宿主模型控件 DOM id(用于未落入 oai_settings 时的兜底读取) */
const SOURCE_MODEL_SELECTOR: Record<string, string[]> = {
  openai: ['#model_openai_select'],
  claude: ['#model_claude_select'],
  openrouter: ['#model_openrouter_select'],
  makersuite: ['#model_google_select'],
  vertexai: ['#model_vertexai_select'],
  custom: ['#custom_model_id', '#model_custom_select'],
  deepseek: ['#model_deepseek_select'],
  xai: ['#model_xai_select'],
  mistralai: ['#model_mistralai_select'],
  cohere: ['#model_cohere_select'],
  perplexity: ['#model_perplexity_select'],
  groq: ['#model_groq_select'],
  moonshot: ['#model_moonshot_select'],
  siliconflow: ['#model_siliconflow_select'],
};

const IGNORED_ONLINE_STATUS = new Set(['no_connection', 'connected', 'offline', 'disconnected']);

function nonEmptyString(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

function readDomControlValue(selector: string): string {
  if (typeof document === 'undefined') return '';
  try {
    const el = document.querySelector<HTMLInputElement | HTMLSelectElement>(selector);
    if (!el) return '';
    if (el instanceof HTMLSelectElement) {
      const val = el.value?.trim() ?? '';
      if (val) return val;
      const opt = el.selectedOptions?.[0] ?? el.options?.[el.selectedIndex];
      return opt?.text?.trim() ?? '';
    }
    return el.value?.trim() ?? '';
  } catch {
    return '';
  }
}

function readDomSelectLabel(selector: string): string {
  if (typeof document === 'undefined') return '';
  try {
    const el = document.querySelector<HTMLSelectElement>(selector);
    if (!el) return '';
    const opt = el.selectedOptions?.[0] ?? el.options?.[el.selectedIndex];
    const label = opt?.text?.trim() ?? '';
    return label || el.value?.trim() || '';
  } catch {
    return '';
  }
}

function listDomSelectLabels(selector: string): string[] {
  if (typeof document === 'undefined') return [];
  try {
    const el = document.querySelector<HTMLSelectElement>(selector);
    if (!el) return [];
    const names: string[] = [];
    for (const opt of Array.from(el.options)) {
      const label = opt.text?.trim() ?? '';
      if (label) names.push(label);
    }
    return names;
  } catch {
    return [];
  }
}

function extractPresetNamesFromManager(pm: STPresetManager | null | undefined): string[] {
  if (!pm) return [];
  try {
    if (typeof pm.getAllPresets === 'function') {
      const all = pm.getAllPresets();
      if (Array.isArray(all) && all.length) {
        return all.map(nonEmptyString).filter(Boolean);
      }
    }
  } catch {
    /* 降级走 getPresetList */
  }
  try {
    if (typeof pm.getPresetList === 'function') {
      const list = pm.getPresetList();
      const rawNames = list?.preset_names;
      if (Array.isArray(rawNames)) {
        return rawNames.map(nonEmptyString).filter(Boolean);
      }
      if (rawNames && typeof rawNames === 'object') {
        return Object.keys(rawNames).map(nonEmptyString).filter(Boolean);
      }
    }
  } catch {
    /* ignore */
  }
  return [];
}

function dedupeStrings(items: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of items) {
    const s = raw.trim();
    if (!s || seen.has(s)) continue;
    seen.add(s);
    out.push(s);
  }
  return out;
}

/**
 * 读取当前主聊天正在使用的模型名。
 * 兼容 ST / TauriTavern 的 chatCompletionSettings、getModel() 及 DOM 控件。
 */
export function readCurrentModel(ctx: STContext | null = getContext()): string {
  // 1. 若宿主直接提供 getModel()
  try {
    const fromFn = nonEmptyString(ctx?.getModel?.());
    if (fromFn) return fromFn;
  } catch {
    /* continue */
  }

  // 2. Chat Completion 设置对象(oai_settings)按当前 chat_completion_source 取对应字段
  const oai = ctx?.chatCompletionSettings;
  if (oai && typeof oai === 'object') {
    const source = nonEmptyString(oai.chat_completion_source).toLowerCase();
    if (source) {
      const field = SOURCE_MODEL_FIELD[source] ?? `${source}_model`;
      const fromField = nonEmptyString(oai[field]);
      if (fromField) return fromField;

      // DOM 兜底:部分中转/自定义模型输入框在未触发保存前已更新 DOM 值
      const selectors = SOURCE_MODEL_SELECTOR[source] ?? [`#model_${source}_select`];
      for (const sel of selectors) {
        const fromDom = readDomControlValue(sel);
        if (fromDom) return fromDom;
      }
    }
  }

  // 3. 文本补全或其它后端回退 onlineStatus
  const online = nonEmptyString(ctx?.onlineStatus);
  if (online && !IGNORED_ONLINE_STATUS.has(online.toLowerCase())) {
    return online;
  }

  return '';
}

/**
 * 读取当前对话预设名(不强依赖酒馆助手)。
 */
export function readCurrentPreset(ctx: STContext | null = getContext()): string {
  const candidates: Array<() => string> = [
    () => nonEmptyString(ctx?.getPresetManager?.()?.getSelectedPresetName?.()),
    () => nonEmptyString(ctx?.getPresetManager?.('openai')?.getSelectedPresetName?.()),
    () => nonEmptyString(ctx?.chatCompletionSettings?.preset_settings_openai),
    () => {
      const helper = (globalThis as { TavernHelper?: { getLoadedPresetName?: () => string } }).TavernHelper;
      const name = nonEmptyString(helper?.getLoadedPresetName?.());
      return name && name !== 'in_use' ? name : '';
    },
    () => readDomSelectLabel('#settings_preset_openai'),
  ];

  for (const getter of candidates) {
    try {
      const val = getter();
      if (val) return val;
    } catch {
      /* continue */
    }
  }
  return '';
}

/**
 * 列出可选的对话预设名(用于设置页下拉候选,无酒馆助手时照常工作)。
 */
export function listAvailableChatPresets(ctx: STContext | null = getContext()): string[] {
  const collected: string[] = [];
  try {
    collected.push(...extractPresetNamesFromManager(ctx?.getPresetManager?.()));
  } catch {
    /* ignore */
  }
  try {
    collected.push(...extractPresetNamesFromManager(ctx?.getPresetManager?.('openai')));
  } catch {
    /* ignore */
  }
  collected.push(...listDomSelectLabels('#settings_preset_openai'));
  try {
    const helper = (globalThis as { TavernHelper?: { getPresetNames?: () => string[] } }).TavernHelper;
    const thNames = helper?.getPresetNames?.();
    if (Array.isArray(thNames)) {
      collected.push(...thNames.filter(n => typeof n === 'string' && n.trim() && n !== 'in_use'));
    }
  } catch {
    /* ignore */
  }
  const current = readCurrentPreset(ctx);
  if (current) collected.push(current);
  return dedupeStrings(collected);
}

/**
 * 读取当前激活的「推理内容格式化」方案名。
 */
export function readCurrentReasoningPreset(ctx: STContext | null = getContext()): string {
  try {
    const fromPm = nonEmptyString(ctx?.getPresetManager?.('reasoning')?.getSelectedPresetName?.());
    if (fromPm) return fromPm;
  } catch {
    /* continue */
  }

  const fromDom = readDomSelectLabel('#reasoning_select');
  if (fromDom) return fromDom;

  try {
    const reasoning = ctx?.powerUserSettings?.reasoning as { name?: unknown } | undefined;
    const fromPu = nonEmptyString(reasoning?.name);
    if (fromPu) return fromPu;
  } catch {
    /* ignore */
  }

  return '';
}

/**
 * 列出当前酒馆中全部可用的「推理内容格式化」方案名。
 */
export function listAvailableReasoningPresets(ctx: STContext | null = getContext()): string[] {
  const collected: string[] = [];
  try {
    collected.push(...extractPresetNamesFromManager(ctx?.getPresetManager?.('reasoning')));
  } catch {
    /* ignore */
  }
  collected.push(...listDomSelectLabels('#reasoning_select'));
  const current = readCurrentReasoningPreset(ctx);
  if (current) collected.push(current);
  return dedupeStrings(collected);
}

/** 读取当前宿主完整快照(模型 / 对话预设 / 推理格式化方案)。 */
export function readReasoningRuntimeSnapshot(ctx: STContext | null = getContext()): ReasoningRuntimeSnapshot {
  return {
    model: readCurrentModel(ctx),
    preset: readCurrentPreset(ctx),
    reasoningPreset: readCurrentReasoningPreset(ctx),
  };
}

/**
 * 纯函数:按规则列表匹配当前快照。
 * - 模型规则优先于预设规则(同一套预设下手动切换不同模型时,模型规则精准生效);
 * - 模型规则按不区分大小写的包含匹配(如填 `4c` 命中 `gemini-4c-preview`);
 * - 预设规则按不区分大小写的精确匹配;
 * - 均未命中返回 null(保持当前格式化方案不变)。
 */
export function matchReasoningBinding(
  rules: readonly ReasoningBindingRule[],
  snapshot: Pick<ReasoningRuntimeSnapshot, 'model' | 'preset'>,
): ReasoningBindingMatch | null {
  const activeRules = rules.filter(
    r => r && r.enabled && r.pattern.trim().length > 0 && r.reasoningPreset.trim().length > 0,
  );
  if (!activeRules.length) return null;

  const modelLower = snapshot.model.trim().toLowerCase();
  if (modelLower) {
    for (const rule of activeRules) {
      if (rule.matchType !== 'model') continue;
      const needle = rule.pattern.trim().toLowerCase();
      if (needle && modelLower.includes(needle)) {
        return { rule, targetPreset: rule.reasoningPreset.trim(), matchedBy: 'model' };
      }
    }
  }

  const presetLower = snapshot.preset.trim().toLowerCase();
  if (presetLower) {
    for (const rule of activeRules) {
      if (rule.matchType !== 'preset') continue;
      const expected = rule.pattern.trim().toLowerCase();
      if (expected && presetLower === expected) {
        return { rule, targetPreset: rule.reasoningPreset.trim(), matchedBy: 'preset' };
      }
    }
  }

  return null;
}

function samePresetName(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/**
 * 切换 ST「推理内容格式化」方案。只切换该方案(前缀/后缀/分隔符),不改动「添加到提示词 / 自动解析」等勾选框。
 * 返回 true 表示已成功切换或原本已是目标方案;返回 false 表示宿主未找到该方案或接口不可用。
 */
export function selectHostReasoningPreset(targetName: string, ctx: STContext | null = getContext()): boolean {
  const wanted = targetName.trim();
  if (!wanted) return false;

  const before = readCurrentReasoningPreset(ctx);
  if (before && samePresetName(before, wanted)) return true;

  // 1. 优先走 ST 官方 PresetManager('reasoning')
  try {
    const pm = ctx?.getPresetManager?.('reasoning');
    if (pm && typeof pm.selectPreset === 'function') {
      const all = extractPresetNamesFromManager(pm);
      const canonical = all.find(n => n === wanted) ?? all.find(n => samePresetName(n, wanted)) ?? wanted;

      let selectArg: unknown = undefined;
      if (typeof pm.findPreset === 'function') {
        selectArg = pm.findPreset(canonical);
        if ((selectArg === undefined || selectArg === null || selectArg === '') && canonical !== wanted) {
          selectArg = pm.findPreset(wanted);
        }
      } else if (all.includes(canonical)) {
        selectArg = canonical;
      }

      if (selectArg !== undefined && selectArg !== null && selectArg !== '') {
        void pm.selectPreset(String(selectArg));
        const after = readCurrentReasoningPreset(ctx);
        if (!after || samePresetName(after, canonical)) return true;
      }
    }
  } catch (e) {
    console.warn('[柏宝书] PresetManager 切换推理格式化方案失败,尝试 DOM 降级', e);
  }

  // 2. 降级通过宿主下拉 #reasoning_select 触发原生 change 事件
  if (typeof document !== 'undefined') {
    try {
      const select = document.querySelector<HTMLSelectElement>('#reasoning_select');
      if (select) {
        const opts = Array.from(select.options);
        const hit =
          opts.find(o => o.text.trim() === wanted || o.value.trim() === wanted) ??
          opts.find(o => samePresetName(o.text, wanted) || samePresetName(o.value, wanted));
        if (hit) {
          if (select.value !== hit.value) {
            select.value = hit.value;
            const jq = (globalThis as { $?: (el: Element) => { trigger: (ev: string) => void } }).$;
            if (typeof jq === 'function') {
              jq(select).trigger('change');
            } else {
              select.dispatchEvent(new Event('change', { bubbles: true }));
            }
          }
          return true;
        }
      }
    } catch (e) {
      console.warn('[柏宝书] DOM 切换推理格式化方案失败', e);
    }
  }

  return false;
}

let applying = false;

/**
 * 依据当前设置与宿主状态执行一次「推理格式化自动切换」校对。
 * - `opts.force = true` 用于设置页「立即测试应用」(即使总开关未开也可手动测试);
 * - `opts.silent = true` 不弹轻提示(例如手动测试由调用方自行决定提示文案)。
 */
export function syncReasoningFormattingBinding(opts: { force?: boolean; silent?: boolean } = {}): ReasoningSyncResult {
  const ctx = getContext();
  const snapshot = readReasoningRuntimeSnapshot(ctx);

  if (!opts.force && !apiSettings.reasoningBinding.enabled) {
    return {
      status: 'disabled',
      snapshot,
      match: null,
      fromPreset: snapshot.reasoningPreset,
      toPreset: snapshot.reasoningPreset,
    };
  }

  const match = matchReasoningBinding(apiSettings.reasoningBinding.rules, snapshot);
  if (!match) {
    return {
      status: 'no-match',
      snapshot,
      match: null,
      fromPreset: snapshot.reasoningPreset,
      toPreset: snapshot.reasoningPreset,
    };
  }

  if (snapshot.reasoningPreset && samePresetName(snapshot.reasoningPreset, match.targetPreset)) {
    return {
      status: 'unchanged',
      snapshot,
      match,
      fromPreset: snapshot.reasoningPreset,
      toPreset: match.targetPreset,
    };
  }

  if (applying) {
    return {
      status: 'unchanged',
      snapshot,
      match,
      fromPreset: snapshot.reasoningPreset,
      toPreset: match.targetPreset,
    };
  }

  applying = true;
  let ok = false;
  try {
    ok = selectHostReasoningPreset(match.targetPreset, ctx);
  } finally {
    applying = false;
  }

  const afterSnapshot = readReasoningRuntimeSnapshot(ctx);
  if (!ok) {
    return {
      status: 'unavailable',
      snapshot: afterSnapshot,
      match,
      fromPreset: snapshot.reasoningPreset,
      toPreset: match.targetPreset,
    };
  }

  if (!opts.silent && apiSettings.reasoningBinding.showToast) {
    const by = match.matchedBy === 'model' ? `模型「${match.rule.pattern}」` : `预设「${match.rule.pattern}」`;
    toast(`已按${by}切换推理格式化 → ${match.targetPreset}`, 'info');
  }

  return {
    status: 'switched',
    snapshot: afterSnapshot,
    match,
    fromPreset: snapshot.reasoningPreset,
    toPreset: match.targetPreset,
  };
}

let bound = false;
let debounceTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleReasoningSync(delayMs = 80): void {
  if (!apiSettings.reasoningBinding.enabled) return;
  if (debounceTimer !== null) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    syncReasoningFormattingBinding();
  }, delayMs);
}

/** 判断 DOM change 事件来源是否可能是切换模型/预设/连接源/连接档的控件 */
function isRelevantHostControl(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const id = target.id;
  if (!id) return false;
  if (id === 'reasoning_select') return false; // 自身不触发,防回环
  if (
    id === 'settings_preset_openai' ||
    id === 'chat_completion_source' ||
    id === 'custom_model_id' ||
    id === 'connection_profiles' ||
    id === 'main_api'
  ) {
    return true;
  }
  return /^model_[a-z0-9_]+_select$/i.test(id) || /^settings_preset_/i.test(id);
}

/**
 * 绑定宿主事件与轻量 DOM 代理监听(幂等,只在启动链调用一次)。
 * - 监听 ST 预设/设置/连接档/聊天切换事件;
 * - 监听宿主模型与预设控件的 change 事件(补齐部分环境切模型不发 ST 事件的盲区);
 * - 设置加载就绪或用户开启总开关时立即校对一次。
 */
export function bindReasoningBinding(): void {
  if (bound) return;
  bound = true;

  const ctx = getContext();
  const evTypes = (ctx?.eventTypes ?? ctx?.event_types ?? {}) as Record<string, string | undefined>;
  const eventKeys = [
    'PRESET_CHANGED',
    'OAI_PRESET_CHANGED_AFTER',
    'SETTINGS_UPDATED',
    'CHAT_COMPLETION_SETTINGS_READY',
    'CONNECTION_PROFILE_LOADED',
    'CHAT_CHANGED',
  ];

  const subscribed = new Set<string>();
  if (ctx?.eventSource?.on) {
    for (const key of eventKeys) {
      const evName = evTypes[key];
      if (!evName || subscribed.has(evName)) continue;
      subscribed.add(evName);
      try {
        ctx.eventSource.on(evName, () => scheduleReasoningSync(80));
      } catch {
        /* 单个事件绑定异常不阻断启动 */
      }
    }
  }

  if (typeof document !== 'undefined') {
    document.addEventListener(
      'change',
      ev => {
        if (!apiSettings.reasoningBinding.enabled) return;
        if (isRelevantHostControl(ev.target)) {
          scheduleReasoningSync(100);
        }
      },
      true,
    );
  }

  // 总开关被打开或规则变更时温和校对一次
  watch(
    () => [
      apiSettings.reasoningBinding.enabled,
      apiSettings.reasoningBinding.rules.map(r => `${r.enabled}:${r.matchType}:${r.pattern}:${r.reasoningPreset}`).join('|'),
    ],
    ([enabled]) => {
      if (enabled) scheduleReasoningSync(120);
    },
  );

  // 设置从服务器 hydrate 完成后立即校对一次当前模型/预设
  onSettingsReady(() => {
    if (apiSettings.reasoningBinding.enabled) {
      scheduleReasoningSync(150);
    }
  });
}
