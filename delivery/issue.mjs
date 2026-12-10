import { digest, InputError, stableOrder } from '../intake/fields.mjs';
import { assessRequest } from '../rights/assess.mjs';
import {
  authorSignoffRecords, folioText, makeFolio, noticeIndex, STUDIO
} from '../rights/folio.mjs';
import { encodeTar } from './tar.mjs';

export const SLIP = 'distribution.json';
export const SLIP_FORMAT = 'bundle-rights/consignment-1';

export class Hold extends Error {
  constructor(report) {
    super('Distribution on hold for ' + report.request.entry);
    this.name = 'Hold';
    this.status = 409;
    this.failures = report.failures;
  }
}

function inventoryLine(file, bytes, role) {
  return { file, role, size: bytes.length, sha256: digest(bytes) };
}

export function packApproved(report, physical, registry) {
  if (!report.allowed) throw new Hold(report);
  const members = new Map();
  const contents = [];
  function add(file, bytes, role) {
    if (members.has(file)) throw new InputError(file, 'duplicate delivery filename');
    members.set(file, bytes);
    contents.push(inventoryLine(file, bytes, role));
  }
  const folio = makeFolio(report);
  const sources = [];
  for (const asset of report.files) {
    const inspected = physical.get(asset.file);
    if (!inspected?.bytes || digest(inspected.bytes) !== asset.sha256) {
      throw new InputError(asset.file, 'lost inspected output');
    }
    add('site/' + asset.file, inspected.bytes, 'exhibit');
    sources.push({
      file: asset.file,
      producer: STUDIO.document,
      inputs: asset.inputs.map(input => ({
        material: input.material,
        sourceDigest: input.sourceDigest,
        use: input.use
      }))
    });
  }
  const documents = noticeIndex(folio, registry.documents);
  for (const doc of documents) add(doc.file, doc.bytes, 'instrument');
  add('CREDITS.txt', Buffer.from(folioText(folio)), 'credits');
  const authorRecords = authorSignoffRecords(report);
  const slip = {
    format: SLIP_FORMAT,
    build: report.buildId,
    selection: report.request,
    start: 'site/' + report.entryFile,
    certificates: report.materials.map(item => item.certificate),
    authorRecords,
    signoffs: authorRecords.map(row => ({
      material: row.material,
      materialTitle: row.materialTitle,
      authorId: row.authorId,
      authorName: row.authorName,
      confirmed: true,
      grant: row.grant,
      document: row.document
    })),
    sources,
    documents: documents.map(({ bytes, ...doc }) => doc),
    contents: contents.sort((a, b) => stableOrder(a.file, b.file))
  };
  const encoded = Buffer.from(JSON.stringify(slip, null, 2) + '\n');
  members.set(SLIP, encoded);
  return {
    name: report.request.entry + '-' + report.request.channel + '-' + report.request.date + '.tar',
    receipt: digest(encoded),
    slip,
    bytes: encodeTar(members)
  };
}

export async function issuePacket(edition, catalog, registry, request) {
  const { report, physical } = await assessRequest(edition, catalog, registry, request);
  return packApproved(report, physical, registry);
}
