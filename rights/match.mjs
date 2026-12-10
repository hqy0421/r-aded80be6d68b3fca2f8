import { stableOrder } from '../intake/fields.mjs';
import { sourceFindings } from '../graph/inspection.mjs';
import {
  authorMatches, authorshipBlock, parseAuthorRefs, splitCreatorNames
} from '../intake/authors.mjs';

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
  const roleBlock = authorshipBlock(grant, doc);
  if (roleBlock) reasons.push(roleBlock);
  return { id: grant.id, document: grant.document, reasons };
}

function certificateFor(grant, doc, material, author) {
  const role = grant.role === 'authorship' || doc.role === 'authorship'
    ? 'authorship'
    : (grant.role === 'distribution' || doc.role === 'distribution' ? 'distribution' : 'unspecified');
  return {
    grant: grant.id,
    material: material.id,
    title: material.title,
    creator: material.creator,
    authorId: author?.key ?? null,
    authorName: author?.name ?? material.creator,
    source: material.source,
    sourceDigest: material.sha256,
    credit: grant.credit,
    document: doc.id,
    documentDigest: doc.actual,
    instrumentRole: role,
    channels: grant.channels,
    uses: grant.uses,
    from: grant.from,
    until: grant.until
  };
}

// The registered author roster: explicit material authors first, then author
// references carried by grants and instruments. A legacy single-creator
// material keeps its single creator (combined strings are split apart).
function rosterFor(material, grants, registry) {
  const roster = [];
  const seen = new Set();
  function add(entry) {
    const normalized = typeof entry === 'string' ? parseAuthorRefs(entry, 'author')[0] : entry;
    if (!normalized?.key || seen.has(normalized.key)) return;
    seen.add(normalized.key);
    roster.push(normalized);
  }
  if (material) {
    for (const author of material.authors ?? []) add(author);
    if (!(material.authors ?? []).length && material.creator) {
      for (const name of splitCreatorNames(material.creator)) add(name);
    }
  }
  for (const grant of grants) {
    for (const ref of grant.authorRefs ?? []) add(ref);
    const doc = registry.documents.get(grant.document);
    for (const ref of doc?.authorRefs ?? []) add(ref);
  }
  if (!roster.length && material?.creator) add(material.creator);
  return roster;
}

// Which roster authors a grant credential belongs to. Explicit author
// attribution is authoritative and prevents one author's credential from
// substituting for another. Unattributed grants fall back to the sole author
// (legacy) or act as a joint credential covering every registered author
// (the shared-instrument case).
function authorKeysFor(grant, doc, roster) {
  const refs = [...(grant.authorRefs ?? []), ...(doc?.authorRefs ?? [])];
  const keys = [];
  for (const ref of refs) {
    const hit = roster.find(author => authorMatches(ref, author));
    if (hit && !keys.includes(hit.key)) keys.push(hit.key);
  }
  if (keys.length) return keys;
  if (roster.length === 1) return [roster[0].key];
  return roster.map(author => author.key);
}

export function resolveMaterial(catalog, registry, usage, request) {
  const sourceIssues = sourceFindings(catalog, usage);
  const material = catalog.materials.get(usage.material);
  const available = Boolean(material && !material.problem);
  const choices = available ? registry.candidates(material.id) : [];
  const considered = choices.map(grant => checkGrant(grant, registry, material, usage.uses, request));
  const checksByGrant = new Map(considered.map(check => [check.id, check]));
  const roster = rosterFor(material, choices, registry);

  const authors = roster.map(author => {
    const mine = [];
    for (const grant of choices) {
      const check = checksByGrant.get(grant.id);
      const doc = registry.documents.get(grant.document);
      const keys = authorKeysFor(grant, doc, roster);
      check.authorKeys = keys;
      if (keys.includes(author.key)) mine.push(check);
    }
    const eligible = mine.filter(check => check.reasons.length === 0);
    const selected = eligible[0] ?? null;
    let credential = null;
    if (selected) {
      const selectedGrant = registry.grants.get(selected.id);
      credential = certificateFor(
        selectedGrant, registry.documents.get(selectedGrant.document), material, author
      );
    }
    // Only the reasons of a wholly uncovered author block distribution. A bad
    // alternative instrument stays visible in `checks` but must not taint the
    // author who already holds an eligible credential.
    const codes = new Set();
    if (!mine.length && available) codes.add('no-grant');
    if (!eligible.length) {
      for (const check of mine) {
        for (const reason of check.reasons) codes.add(reason.code);
      }
    }
    return {
      key: author.key,
      id: author.id ?? author.key,
      name: author.name,
      allowed: Boolean(credential),
      credential,
      grant: credential?.grant ?? null,
      document: credential?.document ?? null,
      reasons: [...codes].sort(stableOrder),
      checks: mine
    };
  });

  const sourceClear = sourceIssues.length === 0;
  const allowed = sourceClear && authors.length > 0 && authors.every(author => author.allowed);
  // The top-level certificate stays the primary (first registered) author's
  // credential so the one-certificate-per-material packing contract and the
  // legacy single-author flow remain unchanged.
  const certificate = authors[0]?.credential ?? null;

  const reasons = new Set(sourceIssues.map(issue => issue.code));
  if (available && choices.length === 0 && sourceClear) reasons.add('no-grant');
  for (const author of authors) {
    for (const code of author.reasons) reasons.add(code);
  }

  return {
    ...usage,
    descriptor: material ? catalog.describe(material.id) : null,
    allowed,
    certificate,
    authors,
    reasons: [...reasons].sort(stableOrder),
    sourceIssues,
    considered
  };
}
