import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 轻量本地预览台（仅用于开发平台 3000 端口预览，与 SillyTavern / TauriTavern 扩展打包链路完全隔离）。
 * 直接加载已构建的 dist/index.js 与 dist/index.css，并注入最小化模拟的 SillyTavern 宿主上下文。
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT || 3000);
const HOST = '0.0.0.0';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.map': 'application/json; charset=utf-8',
};

function readVersion() {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    return String(pkg.version || '0.0.0');
  } catch {
    return '0.0.0';
  }
}

function renderPreviewHtml() {
  const version = readVersion();
  const distExists = fs.existsSync(path.join(ROOT, 'dist', 'index.js'));

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>柏宝书 v${version} · 本地预览台</title>
  <style>
    :root {
      color-scheme: light dark;
      font-family: 'PingFang SC', 'Microsoft YaHei', system-ui, -apple-system, sans-serif;
    }
    body {
      margin: 0;
      min-height: 100vh;
      background: #14171c;
      color: #e6ebf2;
      display: flex;
      flex-direction: column;
    }
    .pv-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
      padding: 12px 18px;
      background: #1c2129;
      border-bottom: 1px solid rgba(255, 255, 255, 0.08);
    }
    .pv-title {
      display: flex;
      align-items: center;
      gap: 10px;
      font-size: 14px;
      font-weight: 600;
    }
    .pv-badge {
      font-size: 11px;
      padding: 2px 8px;
      border-radius: 999px;
      background: rgba(212, 168, 83, 0.16);
      color: #e6c278;
      border: 1px solid rgba(212, 168, 83, 0.35);
    }
    .pv-btn {
      appearance: none;
      border: 1px solid rgba(212, 168, 83, 0.5);
      background: #c89b3c;
      color: #14171c;
      font-weight: 600;
      font-size: 13px;
      padding: 7px 14px;
      border-radius: 8px;
      cursor: pointer;
    }
    .pv-btn:hover {
      filter: brightness(1.06);
    }
    .pv-main {
      max-width: 820px;
      width: 100%;
      margin: 24px auto;
      padding: 0 18px;
      box-sizing: border-box;
      display: flex;
      flex-direction: column;
      gap: 14px;
    }
    .pv-note {
      padding: 12px 14px;
      border-radius: 10px;
      background: #1c2129;
      border: 1px solid rgba(255, 255, 255, 0.08);
      font-size: 13px;
      line-height: 1.6;
      color: #b7c2d0;
    }
    .pv-chat {
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .pv-msg {
      padding: 12px 14px;
      border-radius: 10px;
      background: #1b2028;
      border: 1px solid rgba(255, 255, 255, 0.06);
      font-size: 13px;
      line-height: 1.6;
      white-space: pre-wrap;
    }
    .pv-msg-head {
      font-size: 12px;
      color: #8f9cad;
      margin-bottom: 6px;
      display: flex;
      justify-content: space-between;
    }
    #pv-toast-host {
      position: fixed;
      right: 16px;
      bottom: 16px;
      display: flex;
      flex-direction: column;
      gap: 8px;
      z-index: 2147483640;
      pointer-events: none;
    }
    .pv-toast {
      padding: 9px 13px;
      border-radius: 8px;
      background: #232a35;
      color: #eef3f9;
      border: 1px solid rgba(255, 255, 255, 0.12);
      font-size: 12px;
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
    }
    #extensionsMenu {
      display: none;
    }
  </style>
</head>
<body>
  <header class="pv-bar">
    <div class="pv-title">
      <span>ST-BaiBai-Book · 柏宝书本地预览台</span>
      <span class="pv-badge">v${version}</span>
    </div>
    <button id="pv-open-book" class="pv-btn" type="button">打开柏宝书界面</button>
  </header>

  <main class="pv-main">
    <div class="pv-note">
      此页面为开发环境的轻量 SillyTavern / TauriTavern 模拟宿主（仅用于界面预览，不参与正式插件打包）。已预置包含 <code>&lt;MemoryOS&gt;</code> 正文标签的模拟楼层，点击右上角按钮即可直接体验设置、正文内置摘要教程弹窗与「检测当前聊天」。
    </div>
    ${distExists ? '<div id="pv-chat-preview" class="pv-chat"></div>' : '<div class="pv-note">未找到 dist/index.js，请先运行 npm run build。</div>'}
  </main>

  <div id="extensionsMenu"></div>
  <div id="pv-toast-host"></div>

  <script>
    (function setupMockHost() {
      // 1. 轻量 jQuery 垫片，仅覆盖扩展入口/菜单挂载所需的最小子集
      function wrap(nodes) {
        const list = Array.from(nodes || []).filter(Boolean);
        const obj = {
          length: list.length,
          get: i => list[i],
          on(ev, fn) {
            list.forEach(el => el.addEventListener && el.addEventListener(ev, fn));
            return obj;
          },
          off(ev, fn) {
            list.forEach(el => el.removeEventListener && el.removeEventListener(ev, fn));
            return obj;
          },
          append(child) {
            const items = child && typeof child.length === 'number' && !child.nodeType
              ? Array.from({ length: child.length }, (_, i) => child[i])
              : [child];
            list.forEach(parent => {
              items.forEach(item => {
                if (!item) return;
                if (typeof item === 'string') parent.insertAdjacentHTML('beforeend', item);
                else parent.appendChild(item);
              });
            });
            return obj;
          },
          prepend(child) {
            const items = child && typeof child.length === 'number' && !child.nodeType
              ? Array.from({ length: child.length }, (_, i) => child[i])
              : [child];
            list.forEach(parent => {
              items.forEach(item => {
                if (!item) return;
                if (typeof item === 'string') parent.insertAdjacentHTML('afterbegin', item);
                else parent.insertBefore(item, parent.firstChild);
              });
            });
            return obj;
          },
          hide() {
            list.forEach(el => { if (el.style) el.style.display = 'none'; });
            return obj;
          },
          show() {
            list.forEach(el => { if (el.style) el.style.display = ''; });
            return obj;
          },
          remove() {
            list.forEach(el => el.remove && el.remove());
            return obj;
          },
          empty() {
            list.forEach(el => { el.innerHTML = ''; });
            return obj;
          },
          find(sel) {
            const found = [];
            list.forEach(el => { if (el.querySelectorAll) found.push(...el.querySelectorAll(sel)); });
            return wrap(found);
          },
          attr(k, v) {
            if (v === undefined) return list[0] && list[0].getAttribute ? list[0].getAttribute(k) : undefined;
            list.forEach(el => el.setAttribute && el.setAttribute(k, String(v)));
            return obj;
          },
          addClass(c) {
            list.forEach(el => el.classList && el.classList.add(...String(c).split(/\\s+/).filter(Boolean)));
            return obj;
          },
          removeClass(c) {
            list.forEach(el => el.classList && el.classList.remove(...String(c).split(/\\s+/).filter(Boolean)));
            return obj;
          },
        };
        list.forEach((el, i) => { obj[i] = el; });
        return obj;
      }

      function $(arg) {
        if (typeof arg === 'function') {
          if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', arg);
          else setTimeout(arg, 0);
          return;
        }
        if (typeof arg === 'string') {
          const trimmed = arg.trim();
          if (trimmed.startsWith('<')) {
            const tpl = document.createElement('template');
            tpl.innerHTML = trimmed;
            return wrap(tpl.content.children);
          }
          return wrap(document.querySelectorAll(trimmed));
        }
        if (arg && (arg === window || arg === document || arg.nodeType)) return wrap([arg]);
        return wrap([]);
      }
      window.$ = $;
      window.jQuery = $;

      // 2. 轻量 toastr 垫片
      function showToast(msg) {
        const host = document.getElementById('pv-toast-host');
        if (!host) return;
        const el = document.createElement('div');
        el.className = 'pv-toast';
        el.textContent = String(msg ?? '');
        host.appendChild(el);
        setTimeout(() => el.remove(), 2600);
      }
      window.toastr = {
        info: showToast,
        success: showToast,
        warning: showToast,
        error: showToast,
      };

      // 3. 轻量 SillyTavern 上下文垫片（含模拟楼层与 <MemoryOS> 示例）
      const listeners = new Map();
      const eventSource = {
        on(ev, fn) {
          if (!listeners.has(ev)) listeners.set(ev, new Set());
          listeners.get(ev).add(fn);
        },
        off(ev, fn) {
          listeners.get(ev)?.delete(fn);
        },
        emit(ev, ...args) {
          listeners.get(ev)?.forEach(fn => { try { fn(...args); } catch {} });
        },
      };

      const sampleChat = [
        {
          name: '主角',
          is_user: true,
          is_system: false,
          mes: '我们去旧港区三号仓库查一下线索吧。',
          extra: {},
        },
        {
          name: '艾琳',
          is_user: false,
          is_system: false,
          mes: '雨势渐小，码头石板泛着冷光。艾琳推开生锈的侧门，在货箱夹缝里翻出了一本受潮的航海日志。\n\n<MemoryOS>\n时间：2026/09/07 09:00 - 09:30\n地点：旧港区三号仓库\n摘要：两人在旧港区三号仓库找到一本受潮的航海日志，里面夹着一张指向城西钟楼的旧票根。\n</MemoryOS>',
          extra: {},
        },
        {
          name: '主角',
          is_user: true,
          is_system: false,
          mes: '先把日志收好，我们回旅馆整理一下。',
          extra: {},
        },
        {
          name: '艾琳',
          is_user: false,
          is_system: false,
          mes: '回到银锚旅馆后，艾琳把票根铺在桌灯下仔细核对编号，发现上面盖着三天前的夜间邮戳。\n\n<MemoryOS time="2026/09/07 10:00 - 10:20">两人回到银锚旅馆核对旧票根，确认其盖有三天前的夜间邮戳，决定午后前往城西钟楼。</MemoryOS>',
          extra: {},
        },
        {
          name: '主角',
          is_user: true,
          is_system: false,
          mes: '这一楼没有内置标签，演示混合回退。',
          extra: {},
        },
        {
          name: '艾琳',
          is_user: false,
          is_system: false,
          mes: '窗外传来钟声，艾琳收起笔记本望向街角，准备动身出发。（此楼故意不含摘要标签，用于演示未命中时自动回退 API。）',
          extra: {},
        },
      ];

      const mockContext = {
        name1: '主角',
        name2: '艾琳',
        characterId: 0,
        characters: [{ name: '艾琳', avatar: 'erin.png' }],
        chat: sampleChat,
        chatMetadata: {},
        extensionSettings: { regex: [] },
        eventSource,
        eventTypes: {
          USER_MESSAGE_RENDERED: 'user_message_rendered',
          CHARACTER_MESSAGE_RENDERED: 'character_message_rendered',
          GENERATION_STARTED: 'generation_started',
          MESSAGE_SWIPED: 'message_swiped',
          MESSAGE_EDITED: 'message_edited',
          MESSAGE_DELETED: 'message_deleted',
          CHAT_CHANGED: 'chat_changed',
        },
        getCurrentChatId: () => 'preview-sandbox-chat',
        saveChat: async () => {},
        saveMetadataDebounced: () => {},
        saveSettingsDebounced: () => {},
        setExtensionPrompt: () => {},
        reloadCurrentChat: async () => {},
      };

      window.SillyTavern = { getContext: () => mockContext };

      // 渲染简单聊天预览，便于直观对照楼层号
      const chatBox = document.getElementById('pv-chat-preview');
      if (chatBox) {
        sampleChat.forEach((m, idx) => {
          const card = document.createElement('div');
          card.className = 'pv-msg';
          card.innerHTML =
            '<div class="pv-msg-head"><span>#' + idx + ' · ' + m.name + (m.is_user ? ' (用户)' : ' (AI)') + '</span></div>' +
            '<div></div>';
          card.lastElementChild.textContent = m.mes;
          chatBox.appendChild(card);
        });
      }

      // 绑定「打开柏宝书界面」按钮，并在扩展菜单挂载完成后自动打开一次
      function openPluginUi() {
        const btn = document.getElementById('bbs-menu-item');
        if (btn) {
          btn.click();
          return true;
        }
        return false;
      }
      document.getElementById('pv-open-book')?.addEventListener('click', () => {
        if (!openPluginUi()) showToast('柏宝书正在初始化，请稍候再试');
      });
      const autoOpenTimer = setInterval(() => {
        if (openPluginUi()) clearInterval(autoOpenTimer);
      }, 250);
      setTimeout(() => clearInterval(autoOpenTimer), 6000);
    })();
  </script>
  ${distExists ? `<script type="module" src="/dist/index.js?ver=${encodeURIComponent(version)}"></script>` : ''}
</body>
</html>`;
}

const server = http.createServer((req, res) => {
  const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const pathname = decodeURIComponent(urlObj.pathname);

  if (pathname === '/' || pathname === '/index.html') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(renderPreviewHtml());
    return;
  }

  // 静默兜底模拟宿主的探测请求（例如版本检查或柏宝库探测），避免预览台报 404
  if (pathname.startsWith('/api/')) {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: false, preview: true }));
    return;
  }

  const safePath = path.normalize(pathname).replace(/^(\.\.(\/|\\|$))+/, '');
  const fullPath = path.join(ROOT, safePath);
  if (!fullPath.startsWith(ROOT)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  fs.stat(fullPath, (err, stats) => {
    if (err || !stats.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }
    const ext = path.extname(fullPath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    fs.createReadStream(fullPath).pipe(res);
  });
});

server.listen(PORT, HOST, () => {
  console.log(`[柏宝书预览台] 已启动: http://${HOST}:${PORT}`);
});
