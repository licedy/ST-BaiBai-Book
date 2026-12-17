import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 柏宝书纯静态网页发布台（仅用于在开发平台 3000 端口展示插件版本、产物状态与更新日志）。
 * 完全不加载、不模拟、不运行任何插件或 SillyTavern 代码，与扩展打包链路彻底隔离。
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT || 3000);
const HOST = '0.0.0.0';

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function readJsonSafe(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function readFileStat(relPath) {
  try {
    const stat = fs.statSync(path.join(ROOT, relPath));
    if (!stat.isFile()) return null;
    const kb = (stat.size / 1024).toFixed(1);
    const mtime = stat.mtime.toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
    return { exists: true, sizeText: `${kb} KB`, mtime };
  } catch {
    return { exists: false, sizeText: '未生成', mtime: '-' };
  }
}

function formatInlineMarkdown(raw) {
  const escaped = escapeHtml(raw);
  return escaped
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
}

function renderChangelogHtml() {
  try {
    const md = fs.readFileSync(path.join(ROOT, 'CHANGELOG.md'), 'utf8');
    const lines = md.split(/\r?\n/);
    const out = [];
    let inList = false;

    const closeList = () => {
      if (inList) {
        out.push('</ul>');
        inList = false;
      }
    };

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line || line === '---' || line.startsWith('# ')) {
        closeList();
        continue;
      }
      if (line.startsWith('## ')) {
        closeList();
        out.push(`<h3 class="cl-ver">${formatInlineMarkdown(line.slice(3))}</h3>`);
      } else if (line.startsWith('### ')) {
        closeList();
        out.push(`<h4 class="cl-sec">${formatInlineMarkdown(line.slice(4))}</h4>`);
      } else if (line.startsWith('- ')) {
        if (!inList) {
          out.push('<ul class="cl-list">');
          inList = true;
        }
        out.push(`<li>${formatInlineMarkdown(line.slice(2))}</li>`);
      }
    }
    closeList();
    return out.join('\n') || '<p class="muted">暂无更新记录。</p>';
  } catch {
    return '<p class="muted">未找到 CHANGELOG.md。</p>';
  }
}

function renderReleasePageHtml() {
  const pkg = readJsonSafe(path.join(ROOT, 'package.json')) || {};
  const manifest = readJsonSafe(path.join(ROOT, 'manifest.json')) || {};
  const pkgVersion = String(pkg.version || '0.0.0');
  const manifestVersion = String(manifest.version || '0.0.0');
  const expectedJs = `bundle/index.js?ver=${encodeURIComponent(pkgVersion)}`;
  const entrySynced = String(manifest.js || '') === expectedJs;
  const versionSynced = pkgVersion === manifestVersion && entrySynced;

  const distJs = readFileStat('bundle/index.js');
  const distCss = readFileStat('bundle/index.css');
  const allReady = versionSynced && distJs.exists && distCss.exists;
  const changelogHtml = renderChangelogHtml();

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>柏宝书 v${escapeHtml(pkgVersion)} · 插件发布台</title>
  <style>
    :root {
      --bg: #f6f3ec;
      --surface: #fffdf9;
      --surface-soft: #f0ebe0;
      --ink: #241f1a;
      --ink-muted: #6b6156;
      --border: #e3dacb;
      --accent: #9a6b2f;
      --accent-soft: #f5ead6;
      --ok: #2e6f4e;
      --ok-soft: #e6f3ec;
      --warn: #9c4a2d;
      --warn-soft: #faeae4;
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --bg: #151412;
        --surface: #1e1c19;
        --surface-soft: #26231e;
        --ink: #efe9df;
        --ink-muted: #a69c8e;
        --border: #332e27;
        --accent: #d8a962;
        --accent-soft: rgba(216, 169, 98, 0.14);
        --ok: #6cc296;
        --ok-soft: rgba(108, 194, 150, 0.14);
        --warn: #e08666;
        --warn-soft: rgba(224, 134, 102, 0.14);
      }
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      background: var(--bg);
      color: var(--ink);
      font-family: 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', system-ui, -apple-system, sans-serif;
      line-height: 1.65;
      -webkit-font-smoothing: antialiased;
    }
    .wrap {
      max-width: 880px;
      margin: 0 auto;
      padding: 36px 20px 64px;
    }
    .hero {
      padding: 28px 28px 24px;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 16px;
      margin-bottom: 20px;
    }
    .hero-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
      margin-bottom: 10px;
    }
    .brand {
      display: flex;
      align-items: baseline;
      gap: 12px;
      flex-wrap: wrap;
    }
    h1 {
      margin: 0;
      font-size: 26px;
      letter-spacing: 0.02em;
    }
    .ver {
      font-size: 13px;
      font-weight: 600;
      color: var(--accent);
      background: var(--accent-soft);
      padding: 3px 10px;
      border-radius: 999px;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    }
    .status {
      font-size: 12px;
      font-weight: 600;
      padding: 4px 10px;
      border-radius: 999px;
      background: ${allReady ? 'var(--ok-soft)' : 'var(--warn-soft)'};
      color: ${allReady ? 'var(--ok)' : 'var(--warn)'};
    }
    .subtitle {
      margin: 0;
      color: var(--ink-muted);
      font-size: 14px;
    }
    .grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(195px, 1fr));
      gap: 12px;
      margin-bottom: 20px;
    }
    .stat-card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 16px 18px;
    }
    .stat-label {
      font-size: 12px;
      color: var(--ink-muted);
      margin-bottom: 6px;
    }
    .stat-val {
      font-size: 15px;
      font-weight: 600;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      word-break: break-all;
    }
    .stat-sub {
      margin-top: 4px;
      font-size: 12px;
      color: var(--ink-muted);
    }
    .card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 22px 24px;
      margin-bottom: 18px;
    }
    .card h2 {
      margin: 0 0 14px;
      font-size: 16px;
      padding-bottom: 10px;
      border-bottom: 1px solid var(--border);
    }
    .steps {
      margin: 0;
      padding-left: 20px;
      font-size: 14px;
    }
    .steps li {
      margin-bottom: 8px;
    }
    code {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 0.9em;
      background: var(--surface-soft);
      padding: 1px 6px;
      border-radius: 5px;
    }
    .cl-ver {
      margin: 18px 0 8px;
      font-size: 15px;
      color: var(--accent);
    }
    .cl-ver:first-child { margin-top: 0; }
    .cl-sec {
      margin: 12px 0 6px;
      font-size: 13px;
      color: var(--ink-muted);
    }
    .cl-list {
      margin: 0 0 10px;
      padding-left: 20px;
      font-size: 14px;
    }
    .cl-list li {
      margin-bottom: 6px;
    }
    .muted {
      color: var(--ink-muted);
      font-size: 13px;
    }
    footer {
      margin-top: 26px;
      text-align: center;
      font-size: 12px;
      color: var(--ink-muted);
    }
  </style>
</head>
<body>
  <div class="wrap">
    <header class="hero">
      <div class="hero-top">
        <div class="brand">
          <h1>${escapeHtml(manifest.display_name || '柏宝书')} · 发布台</h1>
          <span class="ver">v${escapeHtml(pkgVersion)}</span>
        </div>
        <span class="status">${allReady ? '构建产物已就绪' : '待构建或版本未同步'}</span>
      </div>
      <p class="subtitle">
        SillyTavern / TauriTavern 原生前端记忆扩展（个人自用二次修改版）。本页仅用于展示发布版本、产物状态与更新记录，不加载也不运行插件代码。
      </p>
    </header>

    <section class="grid">
      <div class="stat-card">
        <div class="stat-label">版本同步状态</div>
        <div class="stat-val">${versionSynced ? `v${escapeHtml(pkgVersion)} 一致` : `${escapeHtml(pkgVersion)} ≠ ${escapeHtml(manifestVersion)}`}</div>
        <div class="stat-sub">package.json ↔ manifest.json</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">扩展脚本产物</div>
        <div class="stat-val">bundle/index.js</div>
        <div class="stat-sub">${distJs.exists ? `${escapeHtml(distJs.sizeText)} · ${escapeHtml(distJs.mtime)}` : '尚未生成，请执行 npm run build'}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">样式产物</div>
        <div class="stat-val">bundle/index.css</div>
        <div class="stat-sub">${distCss.exists ? `${escapeHtml(distCss.sizeText)} · ${escapeHtml(distCss.mtime)}` : '尚未生成，请执行 npm run build'}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">扩展入口</div>
        <div class="stat-val">${escapeHtml(manifest.js || 'bundle/index.js')}</div>
        <div class="stat-sub">最低客户端版本 ${escapeHtml(manifest.minimum_client_version || '-')}</div>
      </div>
    </section>

    <section class="card">
      <h2>安装与打包说明</h2>
      <ol class="steps">
        <li>本仓库为原生酒馆扩展，直接运行在 <strong>SillyTavern</strong> 与 <strong>TauriTavern</strong>（桌面端 / 移动端 WebView）中，而非独立网页应用。</li>
        <li>修改 <code>src/</code> 源码后，执行 <code>npm test</code> 与 <code>npm run build</code>，即可同步更新 <code>manifest.json</code> 与 <code>bundle/</code> 构建产物。</li>
        <li>将本仓库推送至 GitHub 或直接放入酒馆扩展目录，刷新酒馆即可加载最新版本的 <code>bundle/index.js</code>。</li>
      </ol>
    </section>

    <section class="card">
      <h2>最近更新日志（CHANGELOG）</h2>
      ${changelogHtml}
    </section>

    <footer>
      原版插件作者：柏柏（上游仓库 baibai-git/ST-BaiBai-Book）· 本仓库为个人自用二次修改版
    </footer>
  </div>
</body>
</html>`;
}

const server = http.createServer((req, res) => {
  const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const pathname = decodeURIComponent(urlObj.pathname);

  if (pathname === '/' || pathname === '/index.html') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(renderReleasePageHtml());
    return;
  }

  if (pathname === '/favicon.ico') {
    res.writeHead(204);
    res.end();
    return;
  }

  if (pathname === '/manifest.json') {
    try {
      const content = fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8');
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(content);
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
    }
    return;
  }

  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Not Found');
});

server.listen(PORT, HOST, () => {
  console.log(`[柏宝书发布台] 已启动: http://${HOST}:${PORT}`);
});
