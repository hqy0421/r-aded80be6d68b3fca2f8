import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { InputError, readLocal } from '../intake/fields.mjs';

const webRoot = fileURLToPath(new URL('../web/', import.meta.url));
const deskFiles = new Set([
  'index.html', 'theme.css', 'app.mjs', 'dom.mjs', 'views.mjs', 'inspector.mjs',
  'client.mjs', 'planning.mjs'
]);
const types = {
  '.html': 'text/html; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.txt': 'text/plain; charset=utf-8'
};

function send(response, status, bytes, type, extra = {}) {
  response.writeHead(status, {
    'Content-Type': type,
    'Content-Length': bytes.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extra
  });
  response.end(bytes);
}

function json(response, status, value) {
  send(response, status, Buffer.from(JSON.stringify(value)), 'application/json; charset=utf-8');
}

function getSelection(url, names = ['entry', 'channel', 'date']) {
  const pick = {};
  for (const name of names) {
    const values = url.searchParams.getAll(name);
    if (values.length !== 1) throw new InputError(name, 'supply one value');
    pick[name] = values[0];
  }
  return pick;
}

async function readBody(request, limit) {
  const chunks = [];
  let total = 0;
  for await (const chunk of request) {
    total += chunk.length;
    if (total > limit) throw new InputError('body', 'packet too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, total);
}

function contentType(file) {
  return types[path.posix.extname(file)] ?? 'application/octet-stream';
}

async function serveAsset(url, workspace, response) {
  const file = url.pathname.slice('/exhibit/'.length);
  const asset = workspace.edition.assets.get(file);
  if (!asset) {
    json(response, 404, { error: 'No such exhibit file' });
    return;
  }
  const bytes = await readLocal(workspace.edition.siteDirectory(), asset.file);
  send(response, 200, bytes, contentType(file));
}

async function route(workspace, request, response) {
  const url = new URL(request.url, 'http://127.0.0.1');
  if (request.method === 'GET') {
    if (url.pathname === '/api/collection') {
      json(response, 200, await workspace.overview());
      return;
    }
    if (url.pathname === '/api/audit') {
      json(response, 200, await workspace.audit(getSelection(url)));
      return;
    }
    if (url.pathname === '/api/plan') {
      const choice = getSelection(url, ['channel', 'date']);
      json(response, 200, await workspace.plan(choice));
      return;
    }
    if (url.pathname.startsWith('/exhibit/')) {
      await serveAsset(url, workspace, response);
      return;
    }
    const file = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
    if (deskFiles.has(file)) {
      send(response, 200, await readLocal(webRoot, file), contentType(file));
      return;
    }
  }
  if (request.method === 'POST' && url.pathname === '/api/issue') {
    const packet = await workspace.issue(getSelection(url));
    send(response, 200, packet.bytes, 'application/x-tar', {
      'Content-Disposition': 'attachment; filename="' + packet.name + '"',
      'X-Distribution-Receipt': packet.receipt
    });
    return;
  }
  if (request.method === 'POST' && url.pathname === '/api/receive') {
    const bytes = await readBody(request, 64 * 1024 * 1024);
    const result = await workspace.inspect(bytes, getSelection(url));
    json(response, result.accepted ? 200 : 409, result);
    return;
  }
  json(response, 404, { error: 'No matching local route' });
}

export async function listen(workspace, port = 0) {
  const server = http.createServer((request, response) => {
    route(workspace, request, response).catch(error => {
      const status = error.status ?? (error.code === 'ENOENT' ? 404 : 500);
      json(response, status, {
        error: error.message,
        field: error.field ?? null,
        failures: error.failures ?? []
      });
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  return {
    server,
    url: 'http://127.0.0.1:' + server.address().port,
    close: () => new Promise((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve());
      server.closeIdleConnections();
    })
  };
}
