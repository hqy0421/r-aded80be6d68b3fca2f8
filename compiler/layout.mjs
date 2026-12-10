import path from 'node:path';
import { stableOrder } from '../intake/fields.mjs';

export function cardPath(key) {
  return 'cards/' + key + '.mjs';
}

export function platePath(material) {
  return 'media/' + material.id + path.posix.extname(material.source);
}

export function entryPath(key) {
  return 'entries/' + key + '.html';
}

export function localRef(parent, child) {
  const rel = path.posix.relative(path.posix.dirname(parent), child);
  return rel.startsWith('.') ? rel : './' + rel;
}

export function useOf(material, use) {
  return {
    material: material.id,
    source: material.source,
    sourceDigest: material.sha256,
    use
  };
}

export function edge(to, kind, label) {
  return { to, kind, label };
}

export function planEdition(recipe, catalog) {
  const assets = new Map();
  function add(file, kind, owner, inputs, edges) {
    if (assets.has(file)) throw new Error('Repeated output ' + file);
    assets.set(file, { file, kind, owner, inputs, edges });
  }
  add('runtime/display.mjs', 'runtime', 'studio', [], []);
  for (const card of recipe.cards.values()) {
    const inputs = card.paragraphs.map(key => useOf(catalog.getMaterial(key), 'embed'));
    const edges = [edge('runtime/display.mjs', 'static', 'Card renderer')];
    for (const key of card.inline) {
      edges.push(edge(cardPath(key), 'static', recipe.cards.get(key).title));
    }
    for (const key of card.details) {
      edges.push(edge(cardPath(key), 'dynamic', recipe.cards.get(key).title));
    }
    for (const key of card.plates) {
      const material = catalog.getMaterial(key);
      const file = platePath(material);
      edges.push(edge(file, 'copy', material.title));
      if (!assets.has(file)) {
        add(file, 'plate', key, [useOf(material, 'copy')], []);
      }
    }
    add(cardPath(card.id), 'card', card.id, inputs, edges);
  }
  const entries = [];
  for (const entry of recipe.entries.values()) {
    const file = entryPath(entry.id);
    add(file, 'page', entry.id, [], [
      edge(cardPath(entry.card), 'static', recipe.cards.get(entry.card).title)
    ]);
    entries.push({ id: entry.id, title: entry.title, file });
  }
  return {
    assets: [...assets.values()].sort((a, b) => stableOrder(a.file, b.file)),
    entries: entries.sort((a, b) => stableOrder(a.id, b.id))
  };
}
