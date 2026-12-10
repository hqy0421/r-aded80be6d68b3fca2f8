import assert from 'node:assert/strict';
import { test, before, after } from 'node:test';
import path from 'node:path';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { digest } from '../intake/fields.mjs';
import {
  authorMatches, instrumentRole, parseAuthorRefs, personKey
} from '../intake/authors.mjs';
import { buildWorkspace } from '../desk/workspace.mjs';
import { decodeTar } from '../delivery/tar.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const fixture = path.join(root, 'fixtures', 'cocreation');
const request = { entry: 'co-desk', channel: 'public', date: '2026-12-08' };

let scratch;
let desk;

before(async () => {
  await mkdir(path.join(root, '.bundle'), { recursive: true });
  scratch = await mkdtemp(path.join(root, '.bundle', 'cocreation-'));
  desk = await buildWorkspace({ collection: fixture, storage: path.join(scratch, 'primary') });
});

after(async () => {
  if (scratch) await rm(scratch, { recursive: true, force: true });
});

async function isolated(name) {
  const folder = path.join(scratch, name);
  await mkdir(folder, { recursive: true });
  const collection = path.join(folder, 'collection');
  await cp(fixture, collection, { recursive: true });
  const workspace = await buildWorkspace({ collection, storage: path.join(folder, 'storage') });
  return { collection, desk: workspace };
}

async function alterRights(collection, edit) {
  const file = path.join(collection, 'rights.json');
  const data = JSON.parse(await readFile(file, 'utf8'));
  edit(data);
  await writeFile(file, JSON.stringify(data, null, 2) + '\n');
}

function materialRow(report, id) {
  return report.materials.find(row => row.material === id);
}

function authorRow(report, material, authorKey) {
  const row = materialRow(report, material);
  return row.authors.find(author => author.key === authorKey);
}

test('co-creation registers independent authors and resolves each own distribution credential', async () => {
  const report = await desk.audit(request);
  assert.equal(report.allowed, true);
  assert.deepEqual(report.materials.map(row => row.material), ['split-letter', 'work-one']);

  const work = materialRow(report, 'work-one');
  assert.deepEqual(work.authors.map(author => author.key), ['shen-lan', 'lu-ming']);
  assert.deepEqual(work.authors.map(author => author.name), ['Shen Lan', 'Lu Ming']);
  assert.equal(authorRow(report, 'work-one', 'shen-lan').grant, 'work-one-shen');
  assert.equal(authorRow(report, 'work-one', 'lu-ming').grant, 'work-one-lu');
  // The two authors use the same shared instrument but distinct grants.
  assert.equal(authorRow(report, 'work-one', 'shen-lan').document, 'shared-work');
  assert.equal(authorRow(report, 'work-one', 'lu-ming').document, 'shared-work');

  const split = materialRow(report, 'split-letter');
  assert.deepEqual(split.authors.map(author => author.key), ['mei-qi', 'han-yu']);
  // Mei's authorship certificate is evaluated but cannot be her credential.
  const mei = authorRow(report, 'split-letter', 'mei-qi');
  assert.equal(mei.grant, 'split-mei-consent');
  assert.equal(mei.document, 'mei-consent');
  const identityCheck = mei.checks.find(check => check.id === 'split-mei-identity');
  assert.ok(identityCheck.reasons.some(reason => reason.code === 'authorship-only'));
  assert.equal(authorRow(report, 'split-letter', 'han-yu').grant, 'split-han');
  assert.equal(authorRow(report, 'split-letter', 'han-yu').document, 'han-consent');
});

test('lawful co-creation packet attaches a shared original once and supports per-name receipt', async () => {
  const packet = await desk.issue(request);
  const members = decodeTar(packet.bytes);
  const slip = JSON.parse(members.get('distribution.json'));

  assert.equal(slip.certificates.length, 2);
  assert.equal(slip.authorRecords.length, 4);
  assert.equal(slip.documents.length, 3);
  assert.equal(slip.documents.filter(doc => doc.document === 'shared-work').length, 1);
  assert.ok(members.has('instruments/shared-work.txt'));
  assert.ok(members.has('instruments/mei-consent.txt'));
  assert.ok(members.has('instruments/han-consent.txt'));
  assert.ok(!members.has('instruments/mei-identity.txt'));

  const records = new Map(slip.authorRecords.map(row => [row.id, row]));
  assert.equal(records.get('work-one#shen-lan').grant, 'work-one-shen');
  assert.equal(records.get('work-one#lu-ming').grant, 'work-one-lu');
  assert.equal(records.get('work-one#shen-lan').document, 'shared-work');
  assert.equal(records.get('work-one#lu-ming').document, 'shared-work');
  assert.equal(records.get('split-letter#mei-qi').document, 'mei-consent');

  const credits = members.get('CREDITS.txt').toString('utf8');
  assert.equal((credits.match(/Instrument shared-work/g) || []).length, 1);
  for (const name of ['Shen Lan', 'Lu Ming', 'Mei Qi', 'Han Yu']) assert.match(credits, new RegExp(name));
  assert.match(credits, /work-one-shen/);
  assert.match(credits, /work-one-lu/);

  const checked = await desk.inspect(packet.bytes, request);
  assert.equal(checked.accepted, true);
  assert.deepEqual(checked.problems, []);
  const signs = new Map(checked.signoffs.map(row => [row.authorName, row]));
  for (const name of ['Shen Lan', 'Lu Ming', 'Mei Qi', 'Han Yu']) {
    assert.equal(signs.get(name).confirmed, true, name);
  }
  assert.equal(signs.get('Lu Ming').document, 'shared-work');

  const target = path.join(scratch, 'received-co');
  const received = await desk.receive(packet.bytes, request, target);
  assert.equal(received.accepted, true);
  assert.equal(received.start, path.join(target, 'site', 'entries', 'co-desk.html'));
  assert.deepEqual(
    await readFile(path.join(target, 'instruments', 'shared-work.txt')),
    members.get('instruments/shared-work.txt')
  );
  assert.ok((await desk.issue(request)).bytes.equals(packet.bytes));
});

test('an author without a covering grant blocks the release and is named in the hold', async () => {
  const { collection, desk: workspace } = await isolated('missing-lu');
  await alterRights(collection, data => {
    data.grants = data.grants.filter(grant => grant.id !== 'work-one-lu');
  });
  const report = await workspace.audit(request);
  assert.equal(report.allowed, false);
  const shen = authorRow(report, 'work-one', 'shen-lan');
  const lu = authorRow(report, 'work-one', 'lu-ming');
  assert.equal(shen.allowed, true);
  assert.equal(shen.grant, 'work-one-shen');
  assert.equal(lu.allowed, false);
  assert.ok(lu.reasons.includes('no-grant'));
  assert.ok(report.failures.some(f =>
    f.code === 'no-grant' && f.material === 'work-one' && f.author === 'lu-ming'));
  assert.ok(report.failures.some(f => f.material === 'work-one' && f.authorName === 'Lu Ming'));
  await assert.rejects(workspace.issue(request), error => error.status === 409);
});

test('an authorship-only instrument cannot satisfy an author who has no distribution consent', async () => {
  const { collection, desk: workspace } = await isolated('identity-only');
  await alterRights(collection, data => {
    data.grants = data.grants.filter(grant => grant.id !== 'split-mei-consent');
  });
  const report = await workspace.audit(request);
  assert.equal(report.allowed, false);
  const mei = authorRow(report, 'split-letter', 'mei-qi');
  assert.equal(mei.allowed, false);
  assert.ok(mei.reasons.includes('authorship-only'));
  assert.ok(report.failures.some(f =>
    f.code === 'authorship-only' && f.material === 'split-letter' && f.author === 'mei-qi'));
  // The other authors remain fully covered; the whole entrance still holds.
  assert.equal(authorRow(report, 'split-letter', 'han-yu').allowed, true);
  assert.equal(authorRow(report, 'work-one', 'lu-ming').allowed, true);
  await assert.rejects(workspace.issue(request), error => error.status === 409);
});

test('a channel gap for one author blocks that channel while proof stays clear', async () => {
  const { collection, desk: workspace } = await isolated('channel-gap');
  await alterRights(collection, data => {
    const lu = data.grants.find(grant => grant.id === 'work-one-lu');
    lu.channels = ['proof'];
  });
  const blocked = await workspace.audit(request);
  assert.equal(blocked.allowed, false);
  const lu = authorRow(blocked, 'work-one', 'lu-ming');
  assert.ok(lu.reasons.includes('channel'));
  assert.ok(blocked.failures.some(f =>
    f.code === 'channel' && f.material === 'work-one' && f.author === 'lu-ming'));
  assert.equal(authorRow(blocked, 'work-one', 'shen-lan').allowed, true);
  const proof = await workspace.audit({ ...request, channel: 'proof' });
  assert.equal(proof.allowed, true);
});

test('among one author several valid instruments select one, and another author never inherits it', async () => {
  const { collection, desk: workspace } = await isolated('alternative-per-author');
  const altText = 'Alternative Shen Lan distribution instrument BR-07.\nShen Lan alone grants the Work One text for 2026.\n';
  await writeFile(path.join(collection, 'instruments', 'shen-alt.txt'), altText);
  const altDigest = digest(Buffer.from(altText, 'utf8'));
  await alterRights(collection, data => {
    const original = data.grants.find(grant => grant.id === 'work-one-shen');
    data.documents.push({
      id: 'shen-alt',
      file: 'instruments/shen-alt.txt',
      sha256: altDigest,
      role: 'distribution'
    });
    data.grants.push({ ...original, id: 'aaa-shen-alt', document: 'shen-alt' });
  });
  const report = await workspace.audit(request);
  assert.equal(report.allowed, true);
  const shen = authorRow(report, 'work-one', 'shen-lan');
  const lu = authorRow(report, 'work-one', 'lu-ming');
  assert.equal(shen.grant, 'aaa-shen-alt');
  assert.equal(shen.document, 'shen-alt');
  assert.equal(shen.checks.length, 2);
  assert.ok(shen.checks.every(check => check.reasons.length === 0));
  // Lu's credential cannot be replaced by Shen's alternative instrument.
  assert.equal(lu.grant, 'work-one-lu');
  assert.equal(lu.document, 'shared-work');
  assert.equal(lu.checks.length, 1);

  const packet = await workspace.issue(request);
  const slip = JSON.parse(decodeTar(packet.bytes).get('distribution.json'));
  const shenRecord = slip.authorRecords.find(row => row.id === 'work-one#shen-lan');
  const luRecord = slip.authorRecords.find(row => row.id === 'work-one#lu-ming');
  assert.equal(shenRecord.document, 'shen-alt');
  assert.equal(luRecord.document, 'shared-work');
  assert.ok(slip.documents.some(doc => doc.document === 'shen-alt'));
  assert.ok(slip.documents.some(doc => doc.document === 'shared-work'));
  assert.equal((await workspace.inspect(packet.bytes, request)).accepted, true);
});

test('one joint grant on a shared instrument covers both authors with a single original', async () => {
  const { collection, desk: workspace } = await isolated('joint-shared');
  await alterRights(collection, data => {
    const joint = data.grants.find(grant => grant.id === 'work-one-shen');
    data.grants = data.grants.filter(grant => !['work-one-shen', 'work-one-lu'].includes(grant.id));
    data.grants.push({ ...joint, id: 'work-one-joint', author: undefined });
    delete data.grants.find(grant => grant.id === 'work-one-joint').author;
  });
  const report = await workspace.audit(request);
  assert.equal(report.allowed, true);
  const shen = authorRow(report, 'work-one', 'shen-lan');
  const lu = authorRow(report, 'work-one', 'lu-ming');
  assert.equal(shen.grant, 'work-one-joint');
  assert.equal(lu.grant, 'work-one-joint');
  assert.equal(shen.document, 'shared-work');
  assert.equal(lu.document, 'shared-work');
  const packet = await workspace.issue(request);
  const members = decodeTar(packet.bytes);
  const slip = JSON.parse(members.get('distribution.json'));
  assert.equal(slip.documents.filter(doc => doc.document === 'shared-work').length, 1);
  assert.equal(slip.authorRecords.filter(row => row.document === 'shared-work').length, 2);
  assert.ok(members.has('instruments/shared-work.txt'));
  assert.equal((await workspace.inspect(packet.bytes, request)).accepted, true);
});

test('receipt rechecks live co-creation authority and reports the uncovered name', async () => {
  const { collection, desk: workspace } = await isolated('stale-co-authority');
  const packet = await workspace.issue(request);
  await alterRights(collection, data => {
    data.grants.find(grant => grant.id === 'work-one-lu').until = '2026-12-01';
  });
  const checked = await workspace.inspect(packet.bytes, request);
  assert.equal(checked.accepted, false);
  assert.ok(checked.problems.some(p => p.code === 'current-hold' && p.subject === 'work-one'));
  const lu = checked.signoffs.find(row => row.authorName === 'Lu Ming');
  assert.equal(lu.confirmed, false);
  assert.ok(lu.reasons.includes('expired'));
  const shen = checked.signoffs.find(row => row.authorName === 'Shen Lan');
  assert.equal(shen.confirmed, true);
});

test('alternate author and role vocabulary is accepted end to end', async () => {
  const folder = path.join(scratch, 'alt-vocab');
  const collection = path.join(folder, 'collection');
  await mkdir(path.join(collection, 'packs', 'x'), { recursive: true });
  await mkdir(path.join(collection, 'instruments'), { recursive: true });
  const workText = 'A joint prose line for the alternate vocabulary fixture.\n';
  const letterText = 'A shared license letter for two creators.\n';
  await writeFile(path.join(collection, 'packs', 'x', 'work.txt'), workText);
  await writeFile(path.join(collection, 'instruments', 'letter.txt'), letterText);
  await writeFile(path.join(collection, 'collection.json'), JSON.stringify({
    title: 'Alt Vocab',
    packages: ['packs/x'],
    selection: { entry: 'alt', channel: 'public', date: '2026-12-08' }
  }, null, 2));
  await writeFile(path.join(collection, 'exhibit.json'), JSON.stringify({
    title: 'Alt Vocab',
    entries: [{ id: 'alt', title: 'Alt entry', card: 'alt' }],
    cards: [{ id: 'alt', title: 'Alt card', paragraphs: ['joint-work'], plates: [], inline: [], details: [] }]
  }, null, 2));
  await writeFile(path.join(collection, 'packs', 'x', 'package.json'), JSON.stringify({
    id: 'x-pack', title: 'X pack', edition: 'alt 1',
    materials: [{
      id: 'joint-work', title: 'Joint Work',
      creators: ['Ada Lin', 'Bo Ke'],
      type: 'prose', file: 'work.txt'
    }]
  }, null, 2));
  await writeFile(path.join(collection, 'rights.json'), JSON.stringify({
    documents: [{
      id: 'letter', file: 'instruments/letter.txt',
      sha256: digest(Buffer.from(letterText, 'utf8')), kind: 'license'
    }],
    grants: [{
      id: 'joint-license', material: 'joint-work',
      sourceDigest: digest(Buffer.from(workText, 'utf8')),
      document: 'letter', authors: ['ada-lin', 'bo-ke'],
      credit: 'Joint Work by Ada Lin and Bo Ke',
      channels: ['proof', 'gallery', 'public'], uses: ['embed'],
      from: '2026-01-01', until: '2026-12-31'
    }]
  }, null, 2));
  const workspace = await buildWorkspace({ collection, storage: path.join(folder, 'storage') });
  const altRequest = { entry: 'alt', channel: 'public', date: '2026-12-08' };
  const report = await workspace.audit(altRequest);
  assert.equal(report.allowed, true);
  const row = materialRow(report, 'joint-work');
  assert.deepEqual(row.authors.map(a => a.name), ['Ada Lin', 'Bo Ke']);
  assert.ok(row.authors.every(a => a.credential?.grant === 'joint-license'));
  assert.equal(report.instruments[0].role, 'distribution');
  const packet = await workspace.issue(altRequest);
  const checked = await workspace.inspect(packet.bytes, altRequest);
  assert.equal(checked.accepted, true);
  assert.deepEqual(checked.signoffs.map(s => s.authorName).sort(), ['Ada Lin', 'Bo Ke']);
});

test('author and instrument vocabulary tolerates CJK markers and alias shapes', () => {
  assert.equal(personKey('沈岚'), '沈岚');
  assert.equal(personKey('Mei Qi'), 'mei-qi');
  const refs = parseAuthorRefs(
    ['沈岚', { name: 'Lu Ming', id: 'lu-ming' }, { key: 'mei_qi', name: 'Mei Qi' }],
    'authors'
  );
  assert.deepEqual(refs.map(ref => ref.key), ['沈岚', 'lu-ming', 'mei-qi']);
  // Token-subset tolerance for a short given-name reference.
  const wen = parseAuthorRefs({ name: 'Wen' }, 'authors')[0];
  assert.ok(authorMatches(wen, { key: 'mira-wen', name: 'Mira Wen' }));
  // Chinese authorship-proof markers classify as authorship-only.
  for (const role of ['作者身份证明', '作者证明', '作者资格', '身份证明文件', '署名证明']) {
    assert.equal(instrumentRole(role), 'authorship', role);
  }
  // Chinese distribution/consent markers classify as distribution.
  for (const role of ['授权发行', '发行同意书', '许可授权', '授权', '发行', '出版同意']) {
    assert.equal(instrumentRole(role), 'distribution', role);
  }
  assert.equal(instrumentRole('Authorship Proof'), 'authorship');
  assert.equal(instrumentRole('Consent'), 'distribution');
  assert.equal(instrumentRole('license'), 'distribution');
  assert.equal(instrumentRole('A plain instrument note'), 'unspecified');
  // A combined instrument that also consents to distribution is a credential.
  assert.equal(instrumentRole('作者身份与发行授权'), 'distribution');
});
