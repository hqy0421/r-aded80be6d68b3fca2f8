import { CHANNELS } from '../intake/recipe.mjs';
import { stableOrder } from '../intake/fields.mjs';
import { resolveMaterial } from './match.mjs';

export function channelComparison(report, catalog, registry) {
  const result = [];
  for (const channel of CHANNELS) {
    const request = { ...report.request, channel };
    const blocked = [];
    const changes = [];
    for (const usage of report.materials) {
      const next = resolveMaterial(catalog, registry, usage, request);
      if (!next.allowed) {
        blocked.push({ material: usage.material, reasons: next.reasons });
      }
      const previous = usage.certificate?.grant ?? null;
      const grant = next.certificate?.grant ?? null;
      if (previous !== grant) {
        changes.push({ material: usage.material, from: previous, to: grant });
      }
    }
    const physical = report.files.filter(row => row.integrity !== 'verified');
    result.push({
      channel,
      allowed: blocked.length === 0 && !physical.length,
      blocked,
      changedGrants: changes,
      damagedFiles: physical.map(row => row.file)
    });
  }
  return result;
}

export function groupFindings(report) {
  const groups = new Map();
  for (const failure of report.failures) {
    let group = groups.get(failure.code);
    if (!group) {
      group = { code: failure.code, materials: new Set(), files: new Set(), entries: new Set() };
      groups.set(failure.code, group);
    }
    if (failure.material) group.materials.add(failure.material);
    for (const file of failure.files) group.files.add(file);
    for (const entry of failure.entries) group.entries.add(entry);
  }
  return [...groups.values()].map(group => ({
    code: group.code,
    materials: [...group.materials].sort(stableOrder),
    files: [...group.files].sort(stableOrder),
    entries: [...group.entries].sort(stableOrder)
  })).sort((a, b) => stableOrder(a.code, b.code));
}

export function instrumentCoverage(registry, report) {
  const authorNames = new Map();
  for (const decision of report.materials) {
    authorNames.set(
      decision.material,
      new Map((decision.authors ?? []).map(author => [author.key, author.name]))
    );
  }
  const rows = [];
  for (const doc of registry.documents.values()) {
    const selected = [];
    const considered = [];
    for (const decision of report.materials) {
      const names = authorNames.get(decision.material);
      const options = decision.considered.filter(option => option.document === doc.id);
      for (const option of options) {
        considered.push({
          material: decision.material,
          grant: option.id,
          eligible: option.reasons.length === 0,
          reasons: option.reasons.map(reason => reason.code),
          authors: (option.authorKeys ?? []).map(key => names?.get(key) ?? key)
        });
      }
      const creditedByDoc = decision.certificate?.document === doc.id ||
        (decision.authors ?? []).some(author => author.credential?.document === doc.id);
      if (creditedByDoc) selected.push(decision.material);
    }
    if (considered.length) {
      rows.push({
        document: doc.id,
        file: doc.file,
        expected: doc.expected,
        actual: doc.actual,
        problem: doc.problem,
        role: doc.role ?? 'unspecified',
        text: doc.content,
        selected,
        considered
      });
    }
  }
  return rows.sort((a, b) => stableOrder(a.document, b.document));
}
