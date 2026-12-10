import { lookup, stableOrder } from '../intake/fields.mjs';

export function followEntry(edition, entryId) {
  const entry = lookup(edition.entries, entryId, 'entry');
  const paths = new Map([[entry.file, []]]);
  const incoming = new Map([[entry.file, []]]);
  const files = [entry.file];
  for (let cursor = 0; cursor < files.length; cursor++) {
    const file = files[cursor];
    for (const edge of edition.asset(file).edges) {
      const step = { from: file, to: edge.to, kind: edge.kind, label: edge.label };
      if (!paths.has(edge.to)) {
        files.push(edge.to);
        paths.set(edge.to, [...paths.get(file), step]);
        incoming.set(edge.to, []);
      }
      incoming.get(edge.to).push(step);
    }
  }
  return { entry, files, paths, incoming };
}

export function affectedEntries(edition, file) {
  edition.asset(file);
  const seen = new Set([file]);
  const pending = [file];
  for (let i = 0; i < pending.length; i++) {
    for (const parent of edition.parents.get(pending[i])) {
      if (seen.has(parent.from)) continue;
      seen.add(parent.from);
      pending.push(parent.from);
    }
  }
  return [...edition.entries.values()]
    .filter(entry => seen.has(entry.file))
    .map(entry => entry.id)
    .sort(stableOrder);
}

export function usageLedger(edition, closure) {
  const ledger = new Map();
  for (const file of closure.files) {
    const asset = edition.asset(file);
    for (const input of asset.inputs) {
      let row = ledger.get(input.material);
      if (!row) {
        row = { material: input.material, uses: new Set(), appearances: [] };
        ledger.set(input.material, row);
      }
      row.uses.add(input.use);
      row.appearances.push({
        file,
        use: input.use,
        source: input.source,
        sourceDigest: input.sourceDigest
      });
    }
  }
  return [...ledger.values()].map(row => ({
    material: row.material,
    uses: [...row.uses].sort(stableOrder),
    appearances: row.appearances
  })).sort((a, b) => stableOrder(a.material, b.material));
}

export function topology(edition, closure) {
  const initial = new Set([closure.entry.file]);
  const pending = [closure.entry.file];
  for (let i = 0; i < pending.length; i++) {
    const asset = edition.asset(pending[i]);
    for (const edge of asset.edges) {
      if (edge.kind === 'dynamic' || initial.has(edge.to)) continue;
      initial.add(edge.to);
      pending.push(edge.to);
    }
  }
  const stats = {
    initialFiles: initial.size,
    initialBytes: 0,
    deferredFiles: 0,
    deferredBytes: 0,
    copiedBytes: 0,
    sharedFiles: 0,
    edges: { static: 0, dynamic: 0, copy: 0 }
  };
  for (const file of closure.files) {
    const asset = edition.asset(file);
    if (initial.has(file)) stats.initialBytes += asset.size;
    else {
      stats.deferredFiles++;
      stats.deferredBytes += asset.size;
    }
    if (asset.kind === 'plate') stats.copiedBytes += asset.size;
    if (closure.incoming.get(file).length > 1) stats.sharedFiles++;
    for (const edge of asset.edges) stats.edges[edge.kind]++;
  }
  return stats;
}
