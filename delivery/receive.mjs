import path from 'node:path';
import { lstat, mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { digest, InputError, relativeName } from '../intake/fields.mjs';
import { assessRequest } from '../rights/assess.mjs';
import {
  authorSignoffRecords, folioText, makeFolio, noticeIndex, signoffs, STUDIO
} from '../rights/folio.mjs';
import { SLIP, SLIP_FORMAT } from './issue.mjs';
import { decodeTar } from './tar.mjs';

function addProblem(problems, code, subject, detail) {
  problems.push({ code, subject, detail });
}

function readSlip(members) {
  const bytes = members.get(SLIP);
  if (!bytes) throw new InputError(SLIP, 'consignment slip is missing');
  let slip;
  try {
    slip = JSON.parse(bytes.toString('utf8'));
  } catch {
    throw new InputError(SLIP, 'consignment slip is unreadable');
  }
  if (slip?.format !== SLIP_FORMAT ||
      !Array.isArray(slip.sources) || !Array.isArray(slip.certificates) ||
      !Array.isArray(slip.authorRecords) ||
      !Array.isArray(slip.documents) || !Array.isArray(slip.contents)) {
    throw new InputError(SLIP, 'invalid consignment format');
  }
  return slip;
}

function compareMembers(slip, members, expected, problems) {
  const declared = new Set();
  for (const row of slip.contents) {
    const file = relativeName(row?.file, 'slip.contents');
    if (declared.has(file)) addProblem(problems, 'duplicate-line', file, 'Listed twice');
    declared.add(file);
    const want = expected.get(file);
    if (!want || want.role !== row.role) {
      addProblem(problems, 'unrequested', file, 'Outside the approved packing list');
    }
    const bytes = members.get(file);
    if (!bytes) {
      addProblem(problems, 'member-missing', file, 'Packing list has no matching member');
      continue;
    }
    const actual = digest(bytes);
    if (row.sha256 !== actual || row.size !== bytes.length) {
      addProblem(problems, 'member-differs', file, 'Member differs from slip');
    }
    if (want && actual !== want.sha256) {
      addProblem(problems, 'edition-differs', file, 'Current approved content differs');
    }
  }
  for (const file of expected.keys()) {
    if (!declared.has(file)) addProblem(problems, 'undeclared', file, 'Required file omitted from slip');
  }
  for (const file of members.keys()) {
    if (file !== SLIP && !declared.has(file)) {
      addProblem(problems, 'unlisted-member', file, 'File has no packing line');
    }
  }
}

function compareRecords(actual, expected, key, code, problems) {
  const remaining = new Map(expected.map(item => [item[key], item]));
  for (const item of actual) {
    const name = item?.[key];
    const approved = remaining.get(name);
    if (!approved) {
      addProblem(problems, code, String(name), 'Unknown or repeated record');
      continue;
    }
    remaining.delete(name);
    if (!sameValue(approved, item)) {
      addProblem(problems, code, name, 'Record differs from current authority');
    }
  }
  for (const name of remaining.keys()) addProblem(problems, code, name, 'Record missing');
}

function sameValue(first, second) {
  if (Object.is(first, second)) return true;
  if (!first || !second || typeof first !== 'object' || typeof second !== 'object') return false;
  if (Array.isArray(first) !== Array.isArray(second)) return false;
  const keys = Object.keys(first);
  return keys.length === Object.keys(second).length &&
    keys.every(key => Object.hasOwn(second, key) && sameValue(first[key], second[key]));
}

export async function inspectPacket(bytes, edition, catalog, registry, request) {
  const members = decodeTar(bytes);
  const slip = readSlip(members);
  const { report } = await assessRequest(edition, catalog, registry, request);
  const problems = [];
  if (slip.build !== edition.buildId) addProblem(problems, 'wrong-build', slip.build, 'Different edition');
  if (!sameValue(slip.selection, report.request)) {
    addProblem(problems, 'wrong-selection', 'selection', 'Recipient requested another distribution');
  }
  if (slip.start !== 'site/' + report.entryFile) {
    addProblem(problems, 'wrong-entry', slip.start, 'Landing page differs');
  }
  for (const issue of report.failures) {
    addProblem(problems, 'current-hold', issue.material ?? issue.files[0], issue.code);
  }
  if (report.allowed) {
    const folio = makeFolio(report);
    const expected = new Map();
    const sources = [];
    for (const asset of report.files) {
      expected.set('site/' + asset.file, { role: 'exhibit', sha256: asset.sha256 });
      sources.push({
        file: asset.file,
        producer: STUDIO.document,
        inputs: asset.inputs.map(({ material, sourceDigest, use }) => ({ material, sourceDigest, use }))
      });
    }
    const docs = noticeIndex(folio, registry.documents);
    for (const doc of docs) expected.set(doc.file, { role: 'instrument', sha256: doc.sha256 });
    expected.set('CREDITS.txt', { role: 'credits', sha256: digest(folioText(folio)) });
    compareMembers(slip, members, expected, problems);
    compareRecords(slip.sources, sources, 'file', 'source-record', problems);
    compareRecords(slip.certificates, report.materials.map(row => row.certificate),
      'material', 'certificate-record', problems
    );
    compareRecords(
      slip.authorRecords, authorSignoffRecords(report),
      'id', 'author-record', problems
    );
    compareRecords(
      slip.documents, docs.map(({ bytes, ...row }) => row),
      'document', 'instrument-record', problems
    );
  }
  return {
    accepted: problems.length === 0,
    entry: report.request.entry,
    start: slip.start,
    build: edition.buildId,
    receipt: digest(members.get(SLIP)),
    packetDigest: digest(bytes),
    memberCount: members.size,
    totalBytes: bytes.length,
    signoffs: signoffs(report),
    problems
  };
}

export async function receiveTo(bytes, result, directory) {
  if (!result.accepted) throw new InputError('receipt', 'held packets cannot be unpacked');
  if (digest(bytes) !== result.packetDigest) {
    throw new InputError('receipt', 'packet changed after review');
  }
  const members = decodeTar(bytes);
  const target = path.resolve(directory);
  const parent = path.dirname(target);
  try {
    await lstat(target);
    throw new InputError(target, 'receipt directory already exists');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  await mkdir(parent, { recursive: true });
  const staging = await mkdtemp(path.join(parent, '.receive-'));
  try {
    for (const [file, member] of members) {
      const output = path.join(staging, file);
      await mkdir(path.dirname(output), { recursive: true });
      await writeFile(output, member, { flag: 'wx' });
    }
    await rename(staging, target);
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
  return path.join(target, result.start);
}
