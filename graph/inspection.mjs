import { digest, readLocal } from '../intake/fields.mjs';
import { affectedEntries } from './reach.mjs';

export async function inspectBytes(edition, closure) {
  const results = new Map();
  for (const file of closure.files) {
    const asset = edition.asset(file);
    let bytes;
    try {
      bytes = await readLocal(edition.siteDirectory(), file);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      results.set(file, { file, issue: 'output-missing', actual: null, size: null });
      continue;
    }
    const actual = digest(bytes);
    const issue = actual === asset.sha256 && bytes.length === asset.size
      ? null
      : 'output-changed';
    results.set(file, { file, issue, actual, size: bytes.length, bytes });
  }
  return results;
}

export function traceAsset(edition, closure, file, inspection) {
  const asset = edition.asset(file);
  const path = closure.paths.get(file);
  const physical = inspection.get(file);
  return {
    file,
    kind: asset.kind,
    owner: asset.owner,
    size: asset.size,
    sha256: asset.sha256,
    observed: physical?.actual ?? null,
    integrity: physical?.issue ?? (physical ? 'verified' : 'outside-selection'),
    path: path ?? [],
    incoming: closure.incoming.get(file) ?? [],
    outgoing: asset.edges,
    affectedEntries: affectedEntries(edition, file),
    inputs: asset.inputs
  };
}

export function sourceFindings(catalog, row) {
  const material = catalog.materials.get(row.material);
  if (!material || material.problem === 'source-missing') {
    return [{ code: 'source-missing', material: row.material, files: row.appearances.map(a => a.file) }];
  }
  const problems = [];
  for (const appearance of row.appearances) {
    if (material.source !== appearance.source) {
      problems.push({
        code: 'source-location',
        file: appearance.file,
        expected: appearance.source,
        actual: material.source
      });
    }
    if (material.sha256 !== appearance.sourceDigest) {
      problems.push({
        code: 'source-changed',
        file: appearance.file,
        expected: appearance.sourceDigest,
        actual: material.sha256
      });
    }
  }
  return problems;
}
