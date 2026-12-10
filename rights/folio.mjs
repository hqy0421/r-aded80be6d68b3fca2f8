import { digest, InputError, stableOrder } from '../intake/fields.mjs';

export const STUDIO = {
  issuer: 'BundleRights exhibition studio',
  notice: 'The studio permits distribution of its original card scaffolding and display runtime with this edition.',
  document: 'BR-STUDIO-1'
};

export function makeFolio(report) {
  if (!report.allowed) {
    throw new InputError('folio', 'unresolved material cannot be credited as released');
  }
  const notes = new Map();
  for (const decision of report.materials) {
    const cert = decision.certificate;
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
      credit: cert.credit,
      grant: cert.grant,
      source: cert.source,
      sha256: cert.sourceDigest,
      appearances: decision.appearances.map(row => ({ file: row.file, use: row.use }))
    });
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
        'Credit: ' + entry.credit,
        'Authority: ' + entry.grant,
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
