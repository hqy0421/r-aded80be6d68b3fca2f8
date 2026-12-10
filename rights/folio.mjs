import { digest, InputError, stableOrder } from '../intake/fields.mjs';

export const STUDIO = {
  issuer: 'BundleRights exhibition studio',
  notice: 'The studio permits distribution of its original card scaffolding and display runtime with this edition.',
  document: 'BR-STUDIO-1'
};

// One packing record per covered author credential. A shared instrument yields
// several records pointing at the same document while the original bytes are
// packed exactly once.
export function authorSignoffRecords(report) {
  const rows = [];
  for (const decision of report.materials) {
    for (const author of decision.authors ?? []) {
      const cert = author.credential;
      if (!cert) continue;
      rows.push({
        id: decision.material + '#' + author.key,
        material: decision.material,
        materialTitle: cert.title,
        authorId: author.key,
        authorName: author.name,
        grant: cert.grant,
        document: cert.document,
        documentDigest: cert.documentDigest,
        instrumentRole: cert.instrumentRole,
        channels: cert.channels,
        uses: cert.uses,
        from: cert.from,
        until: cert.until
      });
    }
  }
  return rows.sort((a, b) => stableOrder(a.id, b.id));
}

// Per-name confirmation rows for the receipt view and API.
export function signoffs(report) {
  const rows = [];
  for (const decision of report.materials) {
    for (const author of decision.authors ?? []) {
      rows.push({
        material: decision.material,
        materialTitle: decision.descriptor?.title ?? decision.material,
        authorId: author.key,
        authorName: author.name,
        // Per-name status against the live recheck: this author's own
        // credential is valid even when another author holds the whole
        // receipt. The packet-level verdict is `accepted` on the receipt.
        confirmed: Boolean(author.allowed),
        grant: author.grant,
        document: author.document,
        reasons: [...author.reasons]
      });
    }
  }
  return rows.sort((a, b) => stableOrder(a.material + '#' + a.authorId, b.material + '#' + b.authorId));
}

export function makeFolio(report) {
  if (!report.allowed) {
    throw new InputError('folio', 'unresolved material cannot be credited as released');
  }
  const notes = new Map();
  for (const decision of report.materials) {
    const authorRows = decision.authors?.length
      ? decision.authors
      : [{
          key: decision.certificate?.authorId ?? null,
          name: decision.certificate?.authorName ?? decision.certificate?.creator,
          credential: decision.certificate
        }];
    for (const author of authorRows) {
      const cert = author.credential;
      if (!cert) throw new InputError(decision.material, 'certificate required');
      const key = cert.document;
      let note = notes.get(key);
      if (!note) {
        note = { document: key, sha256: cert.documentDigest, entries: [] };
        notes.set(key, note);
      }
      if (note.sha256 !== cert.documentDigest) {
        throw new InputError(key, 'conflicting document revisions');
      }
      note.entries.push({
        material: decision.material,
        title: cert.title,
        creator: cert.creator,
        authorId: cert.authorId ?? author.key ?? null,
        author: cert.authorName ?? author.name ?? cert.creator,
        credit: cert.credit,
        grant: cert.grant,
        instrumentRole: cert.instrumentRole,
        source: cert.source,
        sha256: cert.sourceDigest,
        appearances: decision.appearances.map(row => ({ file: row.file, use: row.use }))
      });
    }
  }
  return {
    title: report.title,
    build: report.buildId,
    request: report.request,
    studio: STUDIO,
    sections: [...notes.values()].sort((a, b) => stableOrder(a.document, b.document))
  };
}

export function folioText(folio) {
  const lines = [
    folio.title,
    'Distribution record',
    'Edition ' + folio.build,
    'Entry ' + folio.request.entry,
    'Channel ' + folio.request.channel + ' on ' + folio.request.date,
    '',
    folio.studio.document + ' | ' + folio.studio.issuer,
    folio.studio.notice
  ];
  for (const section of folio.sections) {
    lines.push('', 'Instrument ' + section.document, 'SHA-256 ' + section.sha256);
    for (const entry of section.entries) {
      lines.push(
        '',
        entry.title + ' (' + entry.material + ')',
        'Creator: ' + entry.creator,
        'Author: ' + entry.author + (entry.authorId ? ' [' + entry.authorId + ']' : ''),
        'Credit: ' + entry.credit,
        'Authority: ' + entry.grant,
        'Distribution instrument: ' + section.document + ' (' + entry.instrumentRole + ')',
        'Original: ' + entry.source,
        'Original SHA-256: ' + entry.sha256
      );
      for (const appearance of entry.appearances) {
        lines.push('  ' + appearance.use + ' in ' + appearance.file);
      }
    }
  }
  return lines.join('\n') + '\n';
}

export function noticeIndex(folio, documents) {
  return folio.sections.map(section => {
    const text = documents.get(section.document);
    if (!text || text.problem || text.actual !== section.sha256) {
      throw new InputError(section.document, 'instrument unavailable for packing');
    }
    const printable = text.original;
    return {
      document: section.document,
      sourceDigest: section.sha256,
      file: 'instruments/' + section.document + '.txt',
      sha256: digest(printable),
      size: printable.length,
      bytes: printable
    };
  });
}
