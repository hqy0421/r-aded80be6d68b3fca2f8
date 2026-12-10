import { stableOrder } from '../intake/fields.mjs';
import { sourceFindings } from '../graph/inspection.mjs';

export function checkGrant(grant, registry, material, uses, request) {
  const reasons = [];
  if (grant.sourceDigest !== material.sha256) {
    reasons.push({ code: 'grant-edition', expected: grant.sourceDigest, actual: material.sha256 });
  }
  if (!grant.channels.includes(request.channel)) {
    reasons.push({ code: 'channel', expected: request.channel, allowed: grant.channels });
  }
  for (const use of uses) {
    if (!grant.uses.includes(use)) {
      reasons.push({ code: 'use', expected: use, allowed: grant.uses });
    }
  }
  if (request.date < grant.from) {
    reasons.push({ code: 'not-started', date: request.date, from: grant.from });
  }
  if (request.date > grant.until) {
    reasons.push({ code: 'expired', date: request.date, until: grant.until });
  }
  const doc = registry.documents.get(grant.document);
  if (!doc) {
    reasons.push({ code: 'document-unknown', document: grant.document });
  } else if (doc.problem) {
    reasons.push({ code: doc.problem, document: doc.id, actual: doc.actual });
  }
  return { id: grant.id, document: grant.document, reasons };
}

function certificateFor(grant, doc, material) {
  return {
    grant: grant.id,
    material: material.id,
    title: material.title,
    creator: material.creator,
    source: material.source,
    sourceDigest: material.sha256,
    credit: grant.credit,
    document: doc.id,
    documentDigest: doc.actual,
    channels: grant.channels,
    uses: grant.uses,
    from: grant.from,
    until: grant.until
  };
}

export function resolveMaterial(catalog, registry, usage, request) {
  const sourceIssues = sourceFindings(catalog, usage);
  const material = catalog.materials.get(usage.material);
  const available = material && !material.problem;
  const choices = available ? registry.candidates(material.id) : [];
  const considered = choices.map(grant => checkGrant(grant, registry, material, usage.uses, request));
  const eligible = considered.filter(item => item.reasons.length === 0);
  const selected = !sourceIssues.length && eligible.length ? eligible[0].id : null;
  const reasons = new Set(sourceIssues.map(issue => issue.code));
  if (available && !choices.length) reasons.add('no-grant');
  if (!eligible.length) {
    for (const candidate of considered) {
      for (const reason of candidate.reasons) reasons.add(reason.code);
    }
  }
  let certificate = null;
  if (selected) {
    const grant = registry.grants.get(selected);
    certificate = certificateFor(grant, registry.documents.get(grant.document), material);
  }
  return {
    ...usage,
    descriptor: material ? catalog.describe(material.id) : null,
    allowed: Boolean(certificate),
    certificate,
    reasons: [...reasons].sort(stableOrder),
    sourceIssues,
    considered
  };
}
