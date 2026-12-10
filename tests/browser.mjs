import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { buildWorkspace } from '../desk/workspace.mjs';
import { listen } from '../desk/http.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const browserPath = process.env.BUNDLERIGHTS_BROWSER ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const evidenceFile = process.argv[2];

async function eventually(read, message, timeout = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const value = await read();
    if (value) return value;
    await pause(60);
  }
  throw new Error('Timed out: ' + message);
}

class DevTools {
  constructor(socket) {
    this.socket = socket;
    this.counter = 0;
    this.pending = new Map();
    socket.addEventListener('message', event => {
      const message = JSON.parse(event.data);
      if (!message.id) return;
      const pending = this.pending.get(message.id);
      if (!pending) return;
      this.pending.delete(message.id);
      if (message.error) pending.reject(new Error(message.error.message));
      else pending.resolve(message.result);
    });
  }

  static async connect(url) {
    const socket = new WebSocket(url);
    await new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { once: true });
      socket.addEventListener('error', reject, { once: true });
    });
    return new DevTools(socket);
  }

  call(method, params = {}) {
    const id = ++this.counter;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate(expression) {
    const reply = await this.call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (reply.exceptionDetails) throw new Error(reply.exceptionDetails.exception?.description ?? reply.exceptionDetails.text);
    return reply.result.value;
  }
}

function resourceExpression() {
  return `performance.getEntriesByType('resource').map(item => ({
    path: new URL(item.name).pathname,
    initiator: item.initiatorType,
    startedMs: item.startTime,
    finishedMs: item.responseEnd,
    transferBytes: item.transferSize,
    decodedBytes: item.decodedBodySize
  }))`;
}

async function browserRun(devtools, url, downloads) {
  await devtools.call('Page.enable');
  await devtools.call('Network.enable');
  await devtools.call('Page.navigate', { url });
  await eventually(() => devtools.evaluate("document.querySelector('#result')?.dataset.decision === 'clear'"), 'proof audit');
  const first = await devtools.evaluate("({ decision: document.querySelector('#decision-title').textContent, downloads: !document.querySelector('#issue').disabled, metrics: [...document.querySelectorAll('.metric strong')].map(x => x.textContent) })");
  assert.equal(first.downloads, true);
  await devtools.evaluate(`document.querySelector('#tab-files').click()`);
  const fileCount = await devtools.evaluate("document.querySelectorAll('#files .object-list li').length");
  assert.equal(fileCount, 7);
  await devtools.evaluate(`document.querySelector('#run-plan').click()`);
  await eventually(() => devtools.evaluate("document.querySelector('#planning h2')?.textContent === 'Distribution plan'"), 'all entrances plan');
  await devtools.evaluate(`(() => { const s = document.querySelector('#channel'); s.value = 'public'; s.dispatchEvent(new Event('change')); document.querySelector('#run-audit').click(); })()`);
  await eventually(() => devtools.evaluate("document.querySelector('#result')?.dataset.decision === 'hold' && !document.querySelector('#result').hidden"), 'held public audit');
  const denied = await devtools.evaluate("({ decision: document.querySelector('#decision-title').textContent, downloads: !document.querySelector('#issue').disabled, findings: document.querySelector('#findings').innerText })");
  assert.equal(denied.downloads, false);
  assert.match(denied.findings, /moon-plate/);
  assert.match(denied.findings, /night-text/);
  await devtools.evaluate(`(() => { const s = document.querySelector('#entry'); s.value = 'reading-room'; s.dispatchEvent(new Event('change')); document.querySelector('#run-audit').click(); })()`);
  await eventually(() => devtools.evaluate("document.querySelector('#result')?.dataset.decision === 'clear' && !document.querySelector('#result').hidden"), 'clear reading room');
  await devtools.call('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });
  const point = await devtools.evaluate(`(() => {
    const button = document.querySelector('#issue');
    button.scrollIntoView({ block: 'center' });
    const bounds = button.getBoundingClientRect();
    return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
  })()`);
  await devtools.call('Input.dispatchMouseEvent', {
    type: 'mousePressed', ...point, button: 'left', clickCount: 1
  });
  await devtools.call('Input.dispatchMouseEvent', {
    type: 'mouseReleased', ...point, button: 'left', clickCount: 1
  });
  try {
    await eventually(() => devtools.evaluate("document.querySelector('#status').innerText.startsWith('Distribution downloaded')"), 'issue control', 6000);
  } catch (error) {
    error.message += ' (' + await devtools.evaluate("document.querySelector('#status').innerText") + ')';
    throw error;
  }
  const name = 'reading-room-public-2026-12-08.tar';
  const saved = await eventually(async () => {
    try {
      const file = await readFile(path.join(downloads, name));
      return file.length ? file : null;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      return null;
    }
  }, 'Chrome download');
  await devtools.evaluate(`(async () => {
    const bytes = Uint8Array.from(atob(${JSON.stringify(saved.toString('base64'))}), char => char.charCodeAt(0));
    const file = new File([bytes], ${JSON.stringify(name)}, { type: 'application/x-tar' });
    const transfer = new DataTransfer();
    transfer.items.add(file);
    document.querySelector('#tab-receipt').click();
    document.querySelector('#packet').files = transfer.files;
    document.querySelector('#check-packet').click();
  })()`);
  await eventually(() => devtools.evaluate("document.querySelector('#receipt-result')?.innerText.includes('Receipt accepted')"), 'accepted receipt');
  const received = await devtools.evaluate("document.querySelector('#receipt-result').innerText");

  await devtools.call('Page.navigate', { url: url + '/exhibit/entries/courtyard.html' });
  await eventually(() => devtools.evaluate("document.querySelector('[data-card=courtyard]') && document.querySelector('img')?.naturalWidth > 0"), 'compiled exhibit');
  const before = await devtools.evaluate(resourceExpression());
  assert.ok(before.some(row => row.path.endsWith('/media/dunes.svg')));
  assert.ok(!before.some(row => row.path.endsWith('/cards/night-notes.mjs')));
  const clickAt = await devtools.evaluate("(() => { const time = performance.now(); document.querySelector('[data-detail=night-notes]').click(); return time; })()");
  await eventually(() => devtools.evaluate("document.querySelector('[data-card=night-notes]')?.querySelector('img')?.naturalWidth > 0"), 'deferred card and copied plate');
  const after = await devtools.evaluate(resourceExpression());
  assert.ok(after.some(row => row.path.endsWith('/cards/night-notes.mjs') && row.startedMs >= clickAt));
  assert.ok(after.some(row => row.path.endsWith('/media/moon-plate.svg') && row.startedMs >= clickAt));
  const title = await devtools.evaluate("document.querySelector('[data-card=night-notes] h2').textContent");
  assert.equal(title, 'Night Notes');
  const browser = await devtools.call('Browser.getVersion');
  return { browser, first, fileCount, denied, download: { name, bytes: saved.length }, received,
    clickAt, title, before, after };
}

await mkdir(path.join(root, '.bundle'), { recursive: true });
const temporary = await mkdtemp(path.join(root, '.bundle', 'browser-'));
const profile = path.join(temporary, 'profile');
const downloads = path.join(temporary, 'downloads');
await mkdir(downloads);
const workspace = await buildWorkspace({ storage: path.join(temporary, 'storage') });
const app = await listen(workspace);
let chrome;
let page;
let launchError;
try {
  chrome = spawn(browserPath, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--disable-background-networking', '--disable-component-update', '--disable-sync',
    '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'
  ], { stdio: 'ignore', windowsHide: true });
  chrome.once('error', error => { launchError = error; });
  const port = await eventually(async () => {
    if (launchError) throw launchError;
    try {
      return (await readFile(path.join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0].trim();
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      return null;
    }
  }, 'Chrome local debugging endpoint');
  const targets = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
  page = await DevTools.connect(targets.find(target => target.type === 'page').webSocketDebuggerUrl);
  const evidence = await browserRun(page, app.url, downloads);
  const body = JSON.stringify({ status: 'passed', build: workspace.edition.buildId, ...evidence }, null, 2);
  if (evidenceFile) await writeFile(path.resolve(evidenceFile), body + '\n');
  process.stdout.write(body + '\n');
} finally {
  if (page) {
    try { await page.call('Browser.close'); } catch {}
    page.socket.close();
  }
  if (chrome && chrome.exitCode === null) chrome.kill();
  await app.close();
  for (let attempt = 0; attempt < 12; attempt++) {
    try {
      await rm(temporary, { recursive: true, force: true });
      break;
    } catch (error) {
      if (attempt === 11) throw error;
      await pause(250);
    }
  }
}
