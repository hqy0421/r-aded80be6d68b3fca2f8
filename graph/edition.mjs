import path from 'node:path';
import {
  checksum, digest, id, indexed, InputError, list, lookup, oneOf, readJson,
  record, relativeName, string, unique
} from '../intake/fields.mjs';
import { USES } from '../intake/recipe.mjs';
import { FORMAT } from '../compiler/build.mjs';

const KINDS = ['page', 'runtime', 'card', 'plate'];
const LINKS = ['static', 'dynamic', 'copy'];

function inputRecord(raw, file) {
  record(raw, file + '.input');
  return {
    material: id(raw.material, file + '.material'),
    source: relativeName(raw.source, file + '.source'),
    sourceDigest: checksum(raw.sourceDigest, file + '.sourceDigest'),
    use: oneOf(raw.use, file + '.use', USES)
  };
}

function edgeRecord(raw, file) {
  record(raw, file + '.edge');
  return {
    to: relativeName(raw.to, file + '.to'),
    kind: oneOf(raw.kind, file + '.edge.kind', LINKS),
    label: string(raw.label, file + '.edge.label')
  };
}

function assetRecord(raw) {
  record(raw, 'asset');
  const file = relativeName(raw.file, 'asset.file');
  if (!Number.isSafeInteger(raw.size) || raw.size < 1) {
    throw new InputError(file, 'invalid output size');
  }
  const inputs = list(raw.inputs, file + '.inputs').map(row => inputRecord(row, file));
  unique(inputs, file + '.inputs', row => row.material + '/' + row.use);
  const edges = list(raw.edges, file + '.edges').map(row => edgeRecord(row, file));
  unique(edges, file + '.edges', row => row.to);
  const kind = oneOf(raw.kind, file + '.kind', KINDS);
  if (kind === 'plate' && (inputs.length !== 1 || inputs[0].use !== 'copy')) {
    throw new InputError(file, 'copied plate needs its source');
  }
  return {
    file,
    kind,
    owner: id(raw.owner, file + '.owner'),
    inputs,
    edges,
    sha256: checksum(raw.sha256, file + '.sha256'),
    size: raw.size
  };
}

export class Edition {
  constructor(raw, directory) {
    record(raw, 'edition');
    const { buildId, ...body } = raw;
    if (raw.format !== FORMAT || digest(JSON.stringify(body)) !== buildId) {
      throw new InputError('edition', 'unknown format or inconsistent build identity');
    }
    this.buildId = buildId;
    this.directory = directory;
    this.title = string(raw.title, 'edition.title');
    const assets = list(raw.assets, 'assets', 1).map(assetRecord);
    unique(assets, 'asset paths', row => row.file.toLowerCase());
    this.assets = new Map(assets.map(row => [row.file, row]));
    this.parents = new Map(assets.map(row => [row.file, []]));
    for (const asset of assets) {
      for (const edge of asset.edges) {
        lookup(this.assets, edge.to, asset.file);
        this.parents.get(edge.to).push({ from: asset.file, ...edge });
      }
    }
    const entries = list(raw.entries, 'entries', 1).map(entry => {
      const asset = this.asset(entry.file);
      if (asset.kind !== 'page' || asset.owner !== entry.id) {
        throw new InputError(entry.file, 'entry does not identify its compiled page');
      }
      return {
        id: id(entry.id, 'entry.id'),
        title: string(entry.title, 'entry.title'),
        file: asset.file
      };
    });
    this.entries = indexed(entries, 'entries');
  }

  asset(file) {
    return lookup(this.assets, file, 'asset');
  }

  siteDirectory() {
    return path.join(this.directory, 'site');
  }
}

export async function openEdition(directory) {
  return new Edition(await readJson(directory, 'edition.json'), directory);
}
