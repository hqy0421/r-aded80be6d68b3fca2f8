import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readJson } from '../intake/fields.mjs';
import { loadRegistry } from '../intake/documents.mjs';
import { loadCatalog } from '../intake/catalog.mjs';
import { compileEdition, writeEdition } from '../compiler/build.mjs';
import { openEdition } from '../graph/edition.mjs';
import { assessRequest } from '../rights/assess.mjs';
import { channelComparison, groupFindings, instrumentCoverage } from '../rights/review.mjs';
import { issuePacket } from '../delivery/issue.mjs';
import { inspectPacket, receiveTo } from '../delivery/receive.mjs';
import { distributionPlan } from './planning.mjs';
import { CHANNELS } from '../intake/recipe.mjs';

const projectRoot = fileURLToPath(new URL('../', import.meta.url));

export const defaults = {
  collection: path.join(projectRoot, 'sample'),
  storage: path.join(projectRoot, '.bundle')
};

export class Workspace {
  constructor(root, edition) {
    this.root = root;
    this.edition = edition;
  }

  async authorities() {
    const settings = await readJson(this.root, 'collection.json');
    const [catalog, registry] = await Promise.all([
      loadCatalog(this.root, settings.packages, { unavailable: true }),
      loadRegistry(this.root)
    ]);
    return { catalog, registry, settings };
  }

  async overview() {
    const { catalog, registry, settings } = await this.authorities();
    return {
      title: this.edition.title,
      build: this.edition.buildId,
      entries: [...this.edition.entries.values()],
      channels: CHANNELS,
      suggested: settings.selection,
      assets: this.edition.assets.size,
      packages: [...catalog.packages.values()],
      materials: catalog.inventory(),
      registry: registry.summary()
    };
  }

  async audit(request) {
    const { registry, catalog } = await this.authorities();
    const { report } = await assessRequest(this.edition, catalog, registry, request);
    return {
      ...report,
      channels: channelComparison(report, catalog, registry),
      groups: groupFindings(report),
      instruments: instrumentCoverage(registry, report)
    };
  }

  async plan(request) {
    const { registry, catalog } = await this.authorities();
    return distributionPlan(this.edition, catalog, registry, request);
  }

  async issue(request) {
    const { registry, catalog } = await this.authorities();
    return issuePacket(this.edition, catalog, registry, request);
  }

  async inspect(bytes, request) {
    const { registry, catalog } = await this.authorities();
    return inspectPacket(bytes, this.edition, catalog, registry, request);
  }

  async receive(bytes, request, directory) {
    const result = await this.inspect(bytes, request);
    if (!result.accepted) return result;
    const start = await receiveTo(bytes, result, directory);
    return { ...result, start };
  }
}

export async function buildWorkspace(options = {}) {
  const root = path.resolve(options.collection ?? defaults.collection);
  const storage = path.resolve(options.storage ?? defaults.storage);
  const compiled = await compileEdition(root);
  const directory = await writeEdition(compiled, storage);
  return new Workspace(root, await openEdition(directory));
}

export async function existingWorkspace(options) {
  if (!options.edition) return buildWorkspace(options);
  const root = path.resolve(options.collection ?? defaults.collection);
  return new Workspace(root, await openEdition(path.resolve(options.edition)));
}
