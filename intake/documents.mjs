import {
  checksum, day, digest, id, indexed, InputError, list, oneOf, readJson,
  readLocal, record, relativeName, stableOrder, string, unique
} from './fields.mjs';
import { instrumentRole, parseAuthorRefs } from './authors.mjs';
import { CHANNELS, USES } from './recipe.mjs';

function options(values, choices, name) {
  const parsed = list(values, name, 1).map(value => oneOf(value, name, choices));
  return unique(parsed, name).sort(stableOrder);
}

async function documentRecord(root, row) {
  record(row, 'document');
  const key = id(row.id, 'document.id');
  const file = relativeName(row.file, key + '.file');
  const expected = checksum(row.sha256, key + '.sha256');
  const role = instrumentRole(row.role, row.kind, row.type, row.purpose,
    row.instrumentRole, row.documentRole);
  const authorRefs = parseAuthorRefs(
    row.authors ?? row.author ?? row.creators ?? row.creator ?? row.signatories ?? row.signedBy,
    key + '.authors'
  );
  let actual = null;
  let content = '';
  let original = null;
  let problem = null;
  try {
    original = await readLocal(root, file);
    actual = digest(original);
    content = new TextDecoder('utf-8', { fatal: true }).decode(original).trim();
    if (actual !== expected) problem = 'document-changed';
    else if (!content) problem = 'document-empty';
  } catch (error) {
    if (error.code === 'ENOENT') problem = 'document-missing';
    else if (error.code === 'ERR_ENCODING_INVALID_ENCODED_DATA') problem = 'document-encoding';
    else throw error;
  }
  return { id: key, file, expected, actual, content, original, problem, role, authorRefs };
}

function grantRecord(row) {
  record(row, 'grant');
  const key = id(row.id, 'grant.id');
  const from = day(row.from, key + '.from');
  const until = day(row.until, key + '.until');
  if (until < from) {
    throw new InputError(key, 'grant ends before its first day');
  }
  const role = instrumentRole(row.role, row.kind, row.type, row.purpose, row.grantRole);
  const authorRefs = parseAuthorRefs(
    row.authors ?? row.author ?? row.creators ?? row.creator,
    key + '.authors'
  );
  return {
    id: key,
    material: id(row.material, key + '.material'),
    sourceDigest: checksum(row.sourceDigest, key + '.sourceDigest'),
    document: id(row.document, key + '.document'),
    credit: string(row.credit, key + '.credit'),
    channels: options(row.channels, CHANNELS, key + '.channels'),
    uses: options(row.uses, USES, key + '.uses'),
    from,
    until,
    role,
    authorRefs
  };
}

export class Registry {
  constructor(documents, grants) {
    this.documents = indexed(documents, 'documents');
    this.grants = indexed(grants, 'grants');
    this.byMaterial = new Map();
    for (const grant of grants) {
      let pool = this.byMaterial.get(grant.material);
      if (!pool) {
        pool = [];
        this.byMaterial.set(grant.material, pool);
      }
      pool.push(grant);
    }
    for (const pool of this.byMaterial.values()) {
      pool.sort((a, b) => stableOrder(a.id, b.id));
    }
  }

  candidates(material) {
    return this.byMaterial.get(material) ?? [];
  }

  summary() {
    return {
      documents: this.documents.size,
      unavailable: [...this.documents.values()].filter(row => row.problem).length,
      grants: this.grants.size,
      coveredMaterials: this.byMaterial.size
    };
  }
}

export async function loadRegistry(root) {
  const data = record(await readJson(root, 'rights.json'), 'rights');
  const documents = await Promise.all(list(data.documents, 'documents').map(
    row => documentRecord(root, row)
  ));
  const grants = list(data.grants, 'grants').map(grantRecord);
  return new Registry(documents, grants);
}
