import path from 'node:path';
import {
  digest, id, indexed, InputError, list, lookup, oneOf, readJson,
  readLocal, record, relativeName, stableOrder, string, unique
} from './fields.mjs';
import { parseAuthorRefs } from './authors.mjs';

export const MATERIAL_TYPES = ['prose', 'caption', 'illustration'];
const fileTypes = {
  prose: ['.txt'],
  caption: ['.txt'],
  illustration: ['.svg', '.png', '.jpg']
};

function mediaType(file) {
  const ext = path.posix.extname(file);
  const media = {
    '.txt': 'text/plain',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg'
  };
  return media[ext];
}

async function openMaterial(root, pkg, input, unavailable) {
  record(input, pkg.id + '.materials');
  const materialId = id(input.id, 'material.id');
  const name = relativeName(input.file, materialId + '.file');
  const type = oneOf(input.type, materialId + '.type', MATERIAL_TYPES);
  if (!fileTypes[type].includes(path.posix.extname(name))) {
    throw new InputError(materialId, 'file extension disagrees with material type');
  }
  const authorValue = input.authors ?? input.creators ?? input.coauthors ??
    input['co-authors'] ?? input.coCreators ?? input.collaborators ?? input.author;
  const authors = parseAuthorRefs(authorValue, materialId + '.authors');
  let creator;
  if (typeof input.creator === 'string' && input.creator.trim()) {
    creator = string(input.creator, materialId + '.creator');
  } else if (authors.length) {
    creator = authors.map(author => author.name).join(' & ');
  } else {
    throw new InputError(materialId, 'supply creator or a list of authors');
  }
  const source = pkg.directory + '/' + name;
  const metadata = {
    id: materialId,
    title: string(input.title, materialId + '.title'),
    creator,
    authors,
    package: pkg.id,
    source,
    type,
    media: mediaType(name)
  };
  let bytes;
  try {
    bytes = await readLocal(root, source);
  } catch (error) {
    if (error.code !== 'ENOENT' || !unavailable) throw error;
    return { ...metadata, problem: 'source-missing', sha256: null, length: null, bytes: null, body: null };
  }
  if (!bytes.length) {
    throw new InputError(source, 'empty material');
  }
  let body = null;
  if (type !== 'illustration') {
    try {
      body = new TextDecoder('utf-8', { fatal: true }).decode(bytes).trim();
    } catch {
      throw new InputError(source, 'text material must be UTF-8');
    }
    string(body, source);
  }
  return {
    ...metadata,
    sha256: digest(bytes),
    length: bytes.length,
    bytes,
    body
  };
}

export class Catalog {
  constructor(packages, materials) {
    this.packages = indexed(packages, 'packages');
    this.materials = indexed(materials, 'materials');
    unique(materials, 'material files', m => m.source.toLowerCase());
  }

  getMaterial(key, field = 'material') {
    return lookup(this.materials, key, field);
  }

  describe(key) {
    const item = this.getMaterial(key);
    const pkg = this.packages.get(item.package);
    return {
      id: item.id,
      title: item.title,
      type: item.type,
      creator: item.creator,
      authors: item.authors.map(author => ({ id: author.id, name: author.name, key: author.key })),
      package: item.package,
      edition: pkg.edition,
      source: item.source,
      sha256: item.sha256,
      length: item.length,
      problem: item.problem ?? null
    };
  }

  inventory() {
    return [...this.materials.keys()].sort(stableOrder).map(key => this.describe(key));
  }
}

export async function loadCatalog(root, locations, { unavailable = false } = {}) {
  const packages = [];
  const materials = [];
  for (const location of unique(list(locations, 'packages', 1), 'packages')) {
    const directory = relativeName(location, 'package directory');
    const data = record(await readJson(root, directory + '/package.json'), directory);
    const pkg = {
      id: id(data.id, directory + '.id'),
      title: string(data.title, 'package.title'),
      edition: string(data.edition, 'package.edition'),
      directory
    };
    packages.push(pkg);
    for (const item of list(data.materials, pkg.id + '.materials', 1)) {
      materials.push(await openMaterial(root, pkg, item, unavailable));
    }
  }
  return new Catalog(packages, materials);
}
