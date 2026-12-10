import assert from 'node:assert/strict';
import { test, before, after } from 'node:test';
import path from 'node:path';
import { cp, mkdir, mkdtemp, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { digest } from '../intake/fields.mjs';
import { buildWorkspace, defaults } from '../desk/workspace.mjs';
import { listen } from '../desk/http.mjs';
import { decodeTar, encodeTar } from '../delivery/tar.mjs';
import { receiveTo } from '../delivery/receive.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
let scratch;
let workspace;
const proof = { entry: 'courtyard', channel: 'proof', date: '2026-12-08' };
const publicCourt = { ...proof, channel: 'public' };
const publicReading = { ...publicCourt, entry: 'reading-room' };

before(async () => {
  await mkdir(path.join(root, '.bundle'), { recursive: true });
  scratch = await mkdtemp(path.join(root, '.bundle', 'native-'));
  workspace = await buildWorkspace({ storage: path.join(scratch, 'primary') });
});
after(async () => {
  if (scratch) await rm(scratch, { recursive: true, force: true });
});

async function isolated(name) {
  const folder = path.join(scratch, name);
  await mkdir(folder);
  const root = path.join(folder, 'collection');
  await cp(defaults.collection, root, { recursive: true });
  const desk = await buildWorkspace({ collection: root, storage: path.join(folder, 'storage') });
  return { root, desk };
}

async function alterJson(file, edit) {
  const data = JSON.parse(await readFile(file, 'utf8'));
  edit(data);
  await writeFile(file, JSON.stringify(data, null, 2));
}

test('build emits a real entry, a dynamic ES import and original illustration bytes', async () => {
  const site = workspace.edition.siteDirectory();
  const landing = await readFile(path.join(site, 'entries', 'courtyard.html'), 'utf8');
  assert.match(landing, /mount.*\.\.\/cards\/courtyard\.mjs/);
  const card = await readFile(path.join(site, 'cards', 'courtyard.mjs'), 'utf8');
  assert.match(card, /import\("\.\/night-notes\.mjs"\)/);
  const plate = await readFile(path.join(site, 'media', 'dunes.svg'));
  assert.deepEqual(plate, await readFile(path.join(defaults.collection, 'packs', 'field', 'dunes.svg')));
  const reused = await buildWorkspace({ storage: path.join(scratch, 'primary') });
  assert.equal(reused.edition.buildId, workspace.edition.buildId);
});

test('proof selects delayed and copied materials with links back to both consumers', async () => {
  const report = await workspace.audit(proof);
  assert.equal(report.allowed, true);
  assert.deepEqual(report.materials.map(row => row.material), ['colophon', 'dunes', 'moon-plate', 'night-text', 'welcome']);
  assert.equal(report.topology.deferredFiles, 2);
  const moon = report.files.find(row => row.file === 'media/moon-plate.svg');
  assert.deepEqual(moon.path.map(step => step.kind), ['static', 'dynamic', 'copy']);
  const dunes = report.files.find(row => row.file === 'media/dunes.svg');
  assert.deepEqual(dunes.affectedEntries, ['courtyard', 'reading-room']);
});

test('public courtyard is held by delayed contents but public reading room is clear', async () => {
  const blocked = await workspace.audit(publicCourt);
  assert.equal(blocked.allowed, false);
  assert.deepEqual(blocked.failures.map(item => item.material).sort(), ['moon-plate', 'night-text']);
  assert.equal((await workspace.audit(publicReading)).allowed, true);
  await assert.rejects(workspace.issue(publicCourt), { status: 409 });
  const plan = await workspace.plan(publicCourt);
  assert.deepEqual(plan.ready, ['reading-room']);
  assert.deepEqual(plan.actions.map(row => row.material), ['moon-plate', 'night-text']);
  assert.equal(plan.impact.find(row => row.material === 'dunes').creditedAt.length, 2);
});

test('grant scope dates are inclusive with independent start and expiration reasons', async () => {
  for (const date of ['2026-01-01', '2026-12-31']) {
    assert.equal((await workspace.audit({ ...proof, date })).allowed, true);
  }
  const before = await workspace.audit({ ...proof, date: '2025-12-31' });
  assert.ok(before.failures.every(row => row.code === 'not-started'));
  const after = await workspace.audit({ ...proof, date: '2027-01-01' });
  assert.ok(after.failures.every(row => row.code === 'expired'));
});

test('material revision after compilation independently holds its output', async () => {
  const { root, desk } = await isolated('changed-source');
  await writeFile(path.join(root, 'packs/studio/colophon.txt'), 'New winter folio.');
  const report = await desk.audit(proof);
  assert.equal(report.allowed, false);
  assert.ok(report.failures.some(row => row.material === 'colophon' && row.code === 'source-changed'));
  assert.ok(report.failures.some(row => row.material === 'colophon' && row.code === 'grant-edition'));
  await assert.rejects(desk.issue(proof), { status: 409 });
});

test('missing or modified instrument prevents issuing every affected material', async () => {
  const { root, desk } = await isolated('instruments');
  await unlink(path.join(root, 'instruments/field-plates.txt'));
  await writeFile(path.join(root, 'instruments/night-letter.txt'), 'Revised instrument');
  const report = await desk.audit(proof);
  assert.ok(report.failures.some(row => row.code === 'document-missing' && row.material === 'dunes'));
  assert.ok(report.failures.some(row => row.code === 'document-changed' && row.material === 'night-text'));
  assert.equal(report.instruments.filter(row => row.problem).length, 2);
  await assert.rejects(desk.issue(proof), { status: 409 });
});

test('missing original holds its consumers while an unrelated entrance can still issue', async () => {
  const { root, desk } = await isolated('missing-source');
  await unlink(path.join(root, 'packs/field/night.txt'));
  const report = await desk.audit(proof);
  assert.ok(report.failures.some(row => row.code === 'source-missing' && row.material === 'night-text'));
  await assert.rejects(desk.issue(proof), { status: 409 });
  assert.ok((await desk.issue(publicReading)).bytes.length > 0);
});

test('compiled output is inspected even when underlying authority is valid', async () => {
  const { desk } = await isolated('damaged-output');
  const site = desk.edition.siteDirectory();
  await unlink(path.join(site, 'cards/night-notes.mjs'));
  await writeFile(path.join(site, 'media/dunes.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
  const report = await desk.audit(proof);
  assert.equal(report.allowed, false);
  assert.ok(report.failures.some(row => row.code === 'output-missing'));
  assert.ok(report.failures.some(row => row.code === 'output-changed'));
  assert.ok(report.materials.every(row => row.allowed));
  await assert.rejects(desk.issue(proof), { status: 409 });
});

test('alternative authority does not block an independently valid grant', async () => {
  const { root, desk } = await isolated('alternative');
  await alterJson(path.join(root, 'rights.json'), data => {
    const original = data.grants.find(row => row.material === 'welcome');
    data.grants.push({ ...original, id: 'aaa-previous-welcome', until: '2026-01-02' });
  });
  const report = await desk.audit(proof);
  const row = report.materials.find(item => item.material === 'welcome');
  assert.equal(row.certificate.grant, 'welcome-2026');
  assert.equal(row.considered.length, 2);
  assert.equal(row.reasons.length, 0);
});

test('issue packages exact closure, separate rights records and original instruments', async () => {
  const packet = await workspace.issue(proof);
  const members = decodeTar(packet.bytes);
  const slip = JSON.parse(members.get('distribution.json'));
  assert.equal(slip.certificates.length, 5);
  assert.equal(slip.documents.length, 3);
  assert.ok(members.has('site/media/moon-plate.svg'));
  assert.ok(!members.has('site/entries/reading-room.html'));
  const text = members.get('CREDITS.txt').toString('utf8');
  assert.match(text, /Lian Ko/);
  assert.match(text, /embed in cards\/night-notes.mjs/);
  for (const doc of slip.documents) {
    assert.equal(digest(members.get(doc.file)), doc.sourceDigest);
  }
  assert.deepEqual((await workspace.issue(proof)).bytes, packet.bytes);
  assert.equal((await workspace.inspect(packet.bytes, proof)).accepted, true);
});

test('receipt checks channel, date and selected entrance independently', async () => {
  const packet = await workspace.issue(proof);
  const wrongChannel = await workspace.inspect(packet.bytes, publicCourt);
  assert.ok(wrongChannel.problems.some(item => item.code === 'wrong-selection'));
  const wrongDate = await workspace.inspect(packet.bytes, { ...proof, date: '2026-12-09' });
  assert.ok(wrongDate.problems.some(item => item.code === 'wrong-selection'));
  const wrongEntry = await workspace.inspect(packet.bytes, { ...proof, entry: 'reading-room' });
  assert.ok(wrongEntry.problems.some(item => item.code === 'wrong-entry'));
  assert.equal(wrongEntry.accepted, false);
});

test('receipt recognizes accidentally omitted rights and compiled members', async () => {
  const packet = await workspace.issue(proof);
  const members = decodeTar(packet.bytes);
  members.delete('site/cards/night-notes.mjs');
  members.delete('instruments/night-letter.txt');
  const checked = await workspace.inspect(encodeTar(members), proof);
  assert.equal(checked.accepted, false);
  assert.deepEqual(checked.problems.filter(item => item.code === 'member-missing').map(item => item.subject).sort(), [
    'instruments/night-letter.txt', 'site/cards/night-notes.mjs'
  ]);
});

test('receiving restores the exact approved contents and refuses replacement', async () => {
  const packet = await workspace.issue(proof);
  const target = path.join(scratch, 'received');
  const result = await workspace.receive(packet.bytes, proof, target);
  assert.equal(result.accepted, true);
  assert.equal(result.start, path.join(target, 'site/entries/courtyard.html'));
  for (const [name, bytes] of decodeTar(packet.bytes)) {
    assert.deepEqual(await readFile(path.join(target, name)), bytes);
  }
  await assert.rejects(workspace.receive(packet.bytes, proof, target), /already exists/);
  const changed = await workspace.issue(publicReading);
  await assert.rejects(receiveTo(changed.bytes, result, path.join(scratch, 'alternate')), /changed after review/);
});

test('receipt rechecks changed authority instead of treating an old packet as approval', async () => {
  const { root, desk } = await isolated('stale-receipt');
  const packet = await desk.issue(proof);
  await alterJson(path.join(root, 'rights.json'), data => {
    data.grants.find(row => row.material === 'dunes').until = '2026-12-01';
  });
  const result = await desk.inspect(packet.bytes, proof);
  assert.equal(result.accepted, false);
  assert.ok(result.problems.some(item => item.code === 'current-hold' && item.subject === 'dunes'));
});

test('HTTP normal issue and receipt entry points use current live rights', async () => {
  const app = await listen(workspace);
  const request = new URLSearchParams(proof);
  try {
    const screen = await fetch(app.url + '/api/audit?' + request);
    assert.equal((await screen.json()).allowed, true);
    const archive = await fetch(app.url + '/api/issue?' + request, { method: 'POST' });
    assert.equal(archive.status, 200);
    const packet = await archive.arrayBuffer();
    const receipt = await fetch(app.url + '/api/receive?' + request, { method: 'POST', body: packet });
    assert.equal((await receipt.json()).accepted, true);
    const rejected = await fetch(app.url + '/api/issue?' + new URLSearchParams(publicCourt), { method: 'POST' });
    assert.equal(rejected.status, 409);
    assert.equal((await rejected.json()).failures.length, 2);
  } finally {
    await app.close();
  }
});
