import { readFile } from 'node:fs/promises';
import { cardPath, localRef, platePath } from './layout.mjs';

function literal(value) {
  return JSON.stringify(value);
}

function html(value) {
  const escapes = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
  return value.replace(/[&<>"]/g, char => escapes[char]);
}

function emitPage(asset, entry) {
  const rel = localRef(asset.file, cardPath(entry.card));
  return [
    '<!doctype html>',
    '<html lang="en"><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<title>' + html(entry.title) + '</title>',
    '<style>body{max-width:54rem;margin:4rem auto;padding:0 2rem;font:18px/1.6 Georgia;color:#223d43;background:#f9f7ef}article{border-left:2px solid #9fb4ab;padding-left:1rem}button{font:inherit;color:#164f51}figure{margin:1rem 0}</style>',
    '<h1>' + html(entry.title) + '</h1>',
    '<main id="exhibit"></main>',
    '<script type="module">',
    'import { mount } from ' + literal(rel) + ';',
    'document.querySelector("main").append(mount());',
    '</script></html>'
  ].join('\n');
}

function emitCard(asset, card, catalog, recipe) {
  const runtime = localRef(asset.file, 'runtime/display.mjs');
  const lines = ['import { renderCard } from ' + literal(runtime) + ';'];
  const functions = [];
  for (const [index, key] of card.inline.entries()) {
    const name = 'inline' + index;
    const rel = localRef(asset.file, cardPath(key));
    lines.push('import { mount as ' + name + ' } from ' + literal(rel) + ';');
    functions.push(name);
  }
  const details = card.details.map(key => {
    const rel = localRef(asset.file, cardPath(key));
    return '{ id: ' + literal(key) + ', title: ' + literal(recipe.cards.get(key).title) +
      ', load: () => import(' + literal(rel) + ') }';
  });
  const paragraphs = card.paragraphs.map(key => {
    const text = catalog.getMaterial(key);
    return { id: key, text: text.body };
  });
  const plates = card.plates.map(key => {
    const material = catalog.getMaterial(key);
    const rel = localRef(asset.file, platePath(material));
    return '{ label: ' + literal(material.title) +
      ', url: new URL(' + literal(rel) + ', import.meta.url).href }';
  });
  lines.push(
    'const card = {',
    '  id: ' + literal(card.id) + ',',
    '  title: ' + literal(card.title) + ',',
    '  paragraphs: ' + literal(paragraphs) + ',',
    '  plates: [' + plates.join(', ') + '],',
    '  inline: [' + functions.join(', ') + '],',
    '  details: [' + details.join(', ') + ']',
    '};',
    'export function mount(ancestry) { return renderCard(card, ancestry); }'
  );
  return lines.join('\n');
}

export async function emitAsset(asset, catalog, recipe) {
  switch (asset.kind) {
    case 'runtime':
      return readFile(new URL('./display.mjs', import.meta.url));
    case 'plate':
      return catalog.getMaterial(asset.owner).bytes;
    case 'page':
      return Buffer.from(emitPage(asset, recipe.entries.get(asset.owner)));
    case 'card':
      return Buffer.from(emitCard(asset, recipe.cards.get(asset.owner), catalog, recipe));
    default:
      throw new Error('No emitter for ' + asset.kind);
  }
}
