import path from 'node:path';
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { digest, readJson, readLocal } from '../intake/fields.mjs';
import { loadCatalog } from '../intake/catalog.mjs';
import { loadRecipe } from '../intake/recipe.mjs';
import { planEdition } from './layout.mjs';
import { emitAsset } from './emit.mjs';

export const FORMAT = 'bundle-rights/edition-1';

export async function readProject(root) {
  const settings = await readJson(root, 'collection.json');
  const catalog = await loadCatalog(root, settings.packages);
  const recipe = await loadRecipe(root, catalog);
  return { catalog, recipe };
}

export async function compileEdition(root) {
  const { catalog, recipe } = await readProject(root);
  const plan = planEdition(recipe, catalog);
  const bodies = new Map();
  const assets = [];
  for (const asset of plan.assets) {
    const bytes = await emitAsset(asset, catalog, recipe);
    bodies.set(asset.file, bytes);
    assets.push({
      ...asset,
      sha256: digest(bytes),
      size: bytes.length
    });
  }
  const edition = {
    format: FORMAT,
    title: recipe.title,
    entries: plan.entries,
    assets
  };
  const buildId = digest(JSON.stringify(edition));
  return { manifest: { ...edition, buildId }, bodies };
}

export async function writeEdition(compiled, storage) {
  const editions = path.resolve(storage, 'editions');
  await mkdir(editions, { recursive: true });
  const staging = await mkdtemp(path.join(editions, 'stage-'));
  const finalDir = path.join(editions, compiled.manifest.buildId);
  try {
    for (const [file, bytes] of compiled.bodies) {
      const target = path.join(staging, 'site', file);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, bytes);
    }
    await writeFile(path.join(staging, 'edition.json'), JSON.stringify(compiled.manifest, null, 2));
    try {
      await rename(staging, finalDir);
    } catch (error) {
      if (!['ENOTEMPTY', 'EEXIST', 'EPERM'].includes(error.code)) throw error;
      const existing = await readJson(finalDir, 'edition.json');
      if (JSON.stringify(existing) !== JSON.stringify(compiled.manifest)) {
        throw new Error('Conflicting edition directory ' + finalDir);
      }
      for (const asset of existing.assets) {
        const bytes = await readLocal(finalDir, 'site/' + asset.file);
        if (digest(bytes) !== asset.sha256) {
          throw new Error('Stored edition changed at ' + asset.file);
        }
      }
    }
    return finalDir;
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}
