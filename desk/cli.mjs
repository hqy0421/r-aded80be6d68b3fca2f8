import path from 'node:path';
import { readFile, writeFile } from 'node:fs/promises';
import { InputError } from '../intake/fields.mjs';
import { existingWorkspace, buildWorkspace } from './workspace.mjs';
import { listen } from './http.mjs';

const actions = ['build', 'serve', 'audit', 'issue', 'inspect', 'receive'];
const common = ['collection', 'storage', 'edition'];
const selectionKeys = ['entry', 'channel', 'date'];
const switches = {
  build: ['collection', 'storage'],
  serve: [...common, 'port'],
  audit: [...common, ...selectionKeys],
  issue: [...common, ...selectionKeys, 'output'],
  inspect: [...common, ...selectionKeys, 'packet'],
  receive: [...common, ...selectionKeys, 'packet', 'directory']
};

function parse(args) {
  const [action, ...rest] = args;
  if (!actions.includes(action)) {
    throw new InputError('command', 'choose ' + actions.join(', '));
  }
  const options = {};
  for (let index = 0; index < rest.length; index += 2) {
    const flag = rest[index];
    const name = flag.slice(2);
    if (!flag.startsWith('--') || !switches[action].includes(name) || Object.hasOwn(options, name)) {
      throw new InputError(flag, 'unknown or repeated switch');
    }
    const value = rest[index + 1];
    if (!value || value.startsWith('--')) throw new InputError(flag, 'missing value');
    options[name] = value;
  }
  return { action, options };
}

function required(options, key) {
  if (!options[key]) throw new InputError(key, 'supply --' + key);
  return options[key];
}

function report(value) {
  process.stdout.write(JSON.stringify(value, null, 2) + '\n');
}

async function run(args) {
  const { action, options } = parse(args);
  const workspace = action === 'build'
    ? await buildWorkspace(options)
    : await existingWorkspace(options);
  if (action === 'build') {
    report({
      edition: workspace.edition.directory,
      build: workspace.edition.buildId,
      files: workspace.edition.assets.size,
      entries: [...workspace.edition.entries.keys()]
    });
    return;
  }
  if (action === 'serve') {
    const port = Number(options.port ?? 4177);
    if (!Number.isInteger(port) || port < 0 || port > 65535) {
      throw new InputError('port', 'expected a valid TCP port');
    }
    const app = await listen(workspace, port);
    process.stdout.write('BundleRights ' + app.url + '\n');
    process.once('SIGINT', () => app.close());
    process.once('SIGTERM', () => app.close());
    return;
  }
  const request = Object.fromEntries(selectionKeys.map(key => [key, required(options, key)]));
  if (action === 'audit') {
    const audit = await workspace.audit(request);
    report(audit);
    if (!audit.allowed) process.exitCode = 2;
    return;
  }
  if (action === 'issue') {
    const destination = path.resolve(required(options, 'output'));
    const packet = await workspace.issue(request);
    await writeFile(destination, packet.bytes, { flag: 'wx' });
    report({ file: destination, receipt: packet.receipt, size: packet.bytes.length });
    return;
  }
  const bytes = await readFile(required(options, 'packet'));
  const result = action === 'inspect'
    ? await workspace.inspect(bytes, request)
    : await workspace.receive(bytes, request, required(options, 'directory'));
  report(result);
  if (!result.accepted) process.exitCode = 2;
}

run(process.argv.slice(2)).catch(error => {
  process.stderr.write(JSON.stringify({
    error: error.message,
    failures: error.failures ?? []
  }, null, 2) + '\n');
  process.exitCode = error.status === 409 ? 2 : 1;
});
