import { selection } from '../intake/recipe.mjs';
import { followEntry, topology, usageLedger } from '../graph/reach.mjs';
import { inspectBytes, traceAsset } from '../graph/inspection.mjs';
import { resolveMaterial } from './match.mjs';

export function blockers(files, decisions) {
  const failures = [];
  for (const asset of files) {
    if (asset.integrity !== 'verified') {
      failures.push({
        code: asset.integrity,
        material: null,
        files: [asset.file],
        entries: asset.affectedEntries
      });
    }
  }
  const byFile = new Map(files.map(asset => [asset.file, asset]));
  for (const decision of decisions) {
    const involved = decision.appearances.map(use => use.file);
    const entries = new Set();
    for (const file of involved) {
      for (const key of byFile.get(file).affectedEntries) entries.add(key);
    }
    for (const code of decision.reasons) {
      const failure = {
        code,
        material: decision.material,
        files: involved,
        entries: [...entries].sort()
      };
      // Attribute a hold to the specific author(s) it blocks so the desk and
      // the receipt can confirm completeness name by name.
      const carriers = (decision.authors ?? [])
        .filter(author => author.reasons.includes(code))
        .map(author => ({ id: author.key, name: author.name }));
      if (carriers.length === 1) {
        failure.author = carriers[0].id;
        failure.authorName = carriers[0].name;
      } else if (carriers.length > 1) {
        failure.authors = carriers;
      }
      failures.push(failure);
    }
  }
  return failures;
}

export async function assessRequest(edition, catalog, registry, raw) {
  const request = selection(raw, edition.entries);
  const closure = followEntry(edition, request.entry);
  const physical = await inspectBytes(edition, closure);
  const files = closure.files.map(file => traceAsset(edition, closure, file, physical));
  const decisions = usageLedger(edition, closure).map(
    usage => resolveMaterial(catalog, registry, usage, request)
  );
  const failures = blockers(files, decisions);
  return {
    report: {
      request,
      buildId: edition.buildId,
      title: closure.entry.title,
      entryFile: closure.entry.file,
      allowed: failures.length === 0 && decisions.every(row => row.allowed),
      failures,
      files,
      materials: decisions,
      topology: topology(edition, closure)
    },
    physical
  };
}
