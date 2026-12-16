// @ts-check
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CONFIG_PATH = path.join(__dirname, 'config.json');
const CARDS_DIR = path.join(__dirname, 'cards');
const HOST = '127.0.0.1';
const DEFAULT_PORT = Number(process.env.PORT || 4173);

/**
 * Escape HTML attribute and text values safely.
 * @param {string} value
 */
function esc(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

/**
 * Render one GitHub-width (896px) profile preview column for either dark or light theme.
 * @param {any} config
 * @param {'dark' | 'light'} mode
 */
function renderThemeColumn(config, mode) {
  const projects = config.projects.slice(0, 4);
  const links = config.links.slice(0, 4);
  const src = (name) => `/profile/cards/${name}-${mode}.svg`;

  return `
    <section class="readme-panel panel-${mode}" data-theme="${mode}">
      <header class="panel-header">
        <span class="dot"></span>
        <strong>${mode === 'dark' ? 'GitHub Dark Mode' : 'GitHub Light Mode'}</strong>
        <span class="badge">${esc(config.outputMarkdown)} · 896px</span>
      </header>
      <div class="readme-body">
        <div class="row full">
          <img src="${src('header')}" alt="${esc(config.fullName)} header" />
        </div>
        <div class="row full">
          <img src="${src('about')}" alt="About ${esc(config.fullName)}" />
        </div>
        <div class="row full">
          <img src="${src('stack')}" alt="Tech stack" />
        </div>
        <div class="row pair">
          <img src="${src('stats')}" alt="GitHub stats" />
          <img src="${src('languages')}" alt="Top languages" />
        </div>
        <div class="row full">
          <img src="${src('streak')}" alt="Contribution streak" />
        </div>
        <div class="row full">
          <img src="${src('projects-heading')}" alt="Featured projects" />
        </div>
        <div class="row pair">
          <a href="${esc(projects[0].url)}" target="_blank" rel="noreferrer"><img src="${src('project-1')}" alt="${esc(projects[0].name)}" /></a>
          <a href="${esc(projects[1].url)}" target="_blank" rel="noreferrer"><img src="${src('project-2')}" alt="${esc(projects[1].name)}" /></a>
        </div>
        <div class="row pair">
          <a href="${esc(projects[2].url)}" target="_blank" rel="noreferrer"><img src="${src('project-3')}" alt="${esc(projects[2].name)}" /></a>
          <a href="${esc(projects[3].url)}" target="_blank" rel="noreferrer"><img src="${src('project-4')}" alt="${esc(projects[3].name)}" /></a>
        </div>
        <div class="row links">
          ${links
            .map(
              (link, i) =>
                `<a href="${esc(link.url)}" target="_blank" rel="noreferrer"><img src="${src(`link-${i + 1}`)}" alt="${esc(link.label)}" /></a>`
            )
            .join('\n          ')}
        </div>
        <div class="row full">
          <img src="${src('footer')}" alt="git push origin main footer" />
        </div>
      </div>
    </section>
  `;
}

/**
 * Build the complete local preview HTML page.
 * @param {any} config
 */
function buildPreviewHtml(config) {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${esc(config.fullName)} — GitHub Profile Preview</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      background: #060911;
      color: #e6edf3;
    }
    .toolbar {
      position: sticky;
      top: 0;
      z-index: 10;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 12px 24px;
      background: rgba(13, 17, 23, 0.94);
      border-bottom: 1px solid #30363d;
      backdrop-filter: blur(8px);
    }
    .toolbar h1 {
      margin: 0;
      font-size: 14px;
      font-weight: 700;
      letter-spacing: 0.4px;
    }
    .controls {
      display: flex;
      gap: 8px;
      flex-wrap: wrap;
    }
    button {
      cursor: pointer;
      border: 1px solid #30363d;
      background: #161b22;
      color: #e6edf3;
      padding: 6px 12px;
      border-radius: 8px;
      font-family: inherit;
      font-size: 12px;
      font-weight: 600;
    }
    button.active {
      background: #1d6ff2;
      border-color: #267bff;
      color: #ffffff;
    }
    .stage {
      display: flex;
      flex-wrap: wrap;
      justify-content: center;
      gap: 28px;
      padding: 28px 20px 56px;
    }
    .readme-panel {
      width: 100%;
      max-width: 896px;
      border-radius: 12px;
      overflow: hidden;
      border: 1px solid #30363d;
    }
    .panel-dark {
      background: #0d1117;
      border-color: #30363d;
      color: #e6edf3;
    }
    .panel-light {
      background: #ffffff;
      border-color: #d0d7de;
      color: #1f2328;
    }
    .panel-header {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 12px 18px;
      font-size: 12.5px;
      border-bottom: 1px solid currentColor;
      border-bottom-color: rgba(128, 128, 128, 0.22);
    }
    .dot {
      width: 10px;
      height: 10px;
      border-radius: 3px;
      background: #267bff;
      display: inline-block;
    }
    .badge {
      margin-left: auto;
      opacity: 0.7;
      font-size: 11.5px;
    }
    .readme-body {
      padding: 20px;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 1.5%;
    }
    .row.full img {
      width: 100%;
      display: block;
    }
    .row.pair > img,
    .row.pair > a {
      width: 49%;
      display: block;
    }
    .row.pair > a img {
      width: 100%;
      display: block;
    }
    .row.links > a {
      width: 23.8%;
      display: block;
    }
    .row.links > a img {
      width: 100%;
      display: block;
    }
    .hidden { display: none !important; }
  </style>
</head>
<body>
  <div class="toolbar">
    <h1>@${esc(config.username)} — Contribution Squares Profile Preview</h1>
    <div class="controls">
      <button id="btn-both" class="active" type="button">Both Themes</button>
      <button id="btn-dark" type="button">Dark Only</button>
      <button id="btn-light" type="button">Light Only</button>
      <button id="btn-restart" type="button">Restart Animations</button>
    </div>
  </div>
  <main class="stage">
    ${renderThemeColumn(config, 'dark')}
    ${renderThemeColumn(config, 'light')}
  </main>
  <script>
    const darkPanel = document.querySelector('.panel-dark');
    const lightPanel = document.querySelector('.panel-light');
    const buttons = {
      both: document.getElementById('btn-both'),
      dark: document.getElementById('btn-dark'),
      light: document.getElementById('btn-light'),
    };
    function setMode(mode) {
      darkPanel.classList.toggle('hidden', mode === 'light');
      lightPanel.classList.toggle('hidden', mode === 'dark');
      for (const [k, btn] of Object.entries(buttons)) {
        btn.classList.toggle('active', k === mode);
      }
    }
    buttons.both.addEventListener('click', () => setMode('both'));
    buttons.dark.addEventListener('click', () => setMode('dark'));
    buttons.light.addEventListener('click', () => setMode('light'));
    document.getElementById('btn-restart').addEventListener('click', () => {
      const ts = Date.now();
      document.querySelectorAll('.readme-body img').forEach((img) => {
        const base = img.src.split('?')[0];
        img.src = base + '?t=' + ts;
      });
    });
  </script>
</body>
</html>`;
}

/**
 * Start the local preview server strictly on 127.0.0.1.
 */
async function start() {
  const config = JSON.parse(await fs.readFile(CONFIG_PATH, 'utf8'));

  const server = http.createServer(async (req, res) => {
    try {
      const reqUrl = new URL(req.url || '/', `http://${HOST}`);
      const pathname = decodeURIComponent(reqUrl.pathname);

      if (pathname === '/' || pathname === '/index.html') {
        const html = buildPreviewHtml(config);
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
        });
        res.end(html);
        return;
      }

      if (pathname.startsWith('/profile/cards/') && pathname.endsWith('.svg')) {
        const filename = path.basename(pathname);
        const resolved = path.resolve(CARDS_DIR, filename);
        if (!resolved.startsWith(CARDS_DIR + path.sep)) {
          res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Forbidden');
          return;
        }
        const svg = await fs.readFile(resolved, 'utf8');
        res.writeHead(200, {
          'Content-Type': 'image/svg+xml; charset=utf-8',
          'Cache-Control': 'no-store',
        });
        res.end(svg);
        return;
      }

      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(`Preview server error: ${err instanceof Error ? err.message : String(err)}`);
    }
  });

  server.on('error', (err) => {
    if (/** @type {NodeJS.ErrnoException} */ (err).code === 'EADDRINUSE') {
      server.listen(0, HOST);
    } else {
      console.error(err);
      process.exitCode = 1;
    }
  });

  server.on('listening', () => {
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : DEFAULT_PORT;
    console.log(`Profile preview running at http://${HOST}:${port}`);
  });

  server.listen(DEFAULT_PORT, HOST);
}

start().catch((err) => {
  console.error(`Failed to start preview server: ${err.message}`);
  process.exitCode = 1;
});

