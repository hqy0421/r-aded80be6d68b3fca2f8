import { selection } from '../intake/recipe.mjs';
import { stableOrder } from '../intake/fields.mjs';
import { assessRequest } from '../rights/assess.mjs';

function emptyAction(failure) {
  return {
    code: failure.code,
    material: failure.material,
    files: new Set(),
    entries: new Set(),
    grants: new Set(),
    documents: new Set(),
    authors: new Set()
  };
}

function collectAction(table, failure, report, materials) {
  const key = failure.code + '/' + (failure.material ?? failure.files[0]);
  let action = table.get(key);
  if (!action) {
    action = emptyAction(failure);
    table.set(key, action);
  }
  action.entries.add(report.request.entry);
  for (const file of failure.files) action.files.add(file);
  if (failure.authorName) action.authors.add(failure.authorName);
  for (const author of failure.authors ?? []) action.authors.add(author.name);
  const decision = materials.get(failure.material);
  for (const grant of decision?.considered ?? []) {
    if (grant.reasons.some(reason => reason.code === failure.code)) {
      action.grants.add(grant.id);
      action.documents.add(grant.document);
    }
  }
  for (const author of decision?.authors ?? []) {
    for (const check of author.checks ?? []) {
      if (check.reasons.some(reason => reason.code === failure.code)) {
        action.grants.add(check.id);
        action.documents.add(check.document);
        action.authors.add(author.name);
      }
    }
  }
}

function clearEntry(report) {
  return {
    id: report.request.entry,
    title: report.title,
    allowed: report.allowed,
    entryFile: report.entryFile,
    materialCount: report.materials.length,
    fileCount: report.files.length,
    holdCount: report.failures.length
  };
}

function orderedActions(table) {
  return [...table.values()].map(action => ({
    code: action.code,
    material: action.material,
    files: [...action.files].sort(stableOrder),
    entrances: [...action.entries].sort(stableOrder),
    grants: [...action.grants].sort(stableOrder),
    documents: [...action.documents].sort(stableOrder),
    authors: [...action.authors].sort(stableOrder)
  })).sort((a, b) => b.entrances.length - a.entrances.length ||
    stableOrder(a.code, b.code) ||
    stableOrder(a.material ?? a.files[0], b.material ?? b.files[0]));
}

function materialImpact(reports) {
  const impact = new Map();
  for (const report of reports) {
    for (const row of report.materials) {
      let item = impact.get(row.material);
      if (!item) {
        item = {
          material: row.material,
          title: row.descriptor?.title ?? row.material,
          files: new Set(),
          creditedAt: [],
          heldAt: []
        };
        impact.set(row.material, item);
      }
      for (const use of row.appearances) item.files.add(use.file);
      const entry = report.request.entry;
      if (row.allowed) item.creditedAt.push({ entry, grant: row.certificate.grant });
      else item.heldAt.push({ entry, codes: row.reasons });
    }
  }
  return [...impact.values()]
    .map(row => ({ ...row, files: [...row.files].sort(stableOrder) }))
    .sort((a, b) => stableOrder(a.material, b.material));
}

export async function distributionPlan(edition, catalog, registry, raw) {
  const first = edition.entries.keys().next().value;
  const template = selection({ ...raw, entry: first }, edition.entries);
  const reports = [];
  const actions = new Map();
  for (const entry of edition.entries.keys()) {
    const { report } = await assessRequest(edition, catalog, registry, { ...template, entry });
    const materials = new Map(report.materials.map(row => [row.material, row]));
    for (const failure of report.failures) collectAction(actions, failure, report, materials);
    reports.push(report);
  }
  const entries = reports.map(clearEntry);
  return {
    date: template.date,
    channel: template.channel,
    build: edition.buildId,
    entries,
    ready: entries.filter(entry => entry.allowed).map(entry => entry.id),
    actions: orderedActions(actions),
    impact: materialImpact(reports)
  };
}
