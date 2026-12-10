function textNode(tag, content) {
  const node = document.createElement(tag);
  node.textContent = content;
  return node;
}

function renderPlate(plate) {
  const figure = document.createElement('figure');
  const image = document.createElement('img');
  image.src = plate.url;
  image.alt = plate.label;
  image.width = 240;
  image.height = 120;
  figure.append(image, textNode('figcaption', plate.label));
  return figure;
}

function mountDetail(detail, ancestry) {
  const section = document.createElement('section');
  const button = textNode('button', detail.title);
  button.type = 'button';
  button.dataset.detail = detail.id;
  const target = document.createElement('div');
  target.setAttribute('aria-live', 'polite');
  button.setAttribute('aria-expanded', 'false');
  let loaded = false;
  button.addEventListener('click', async () => {
    if (loaded) {
      target.hidden = !target.hidden;
      button.setAttribute('aria-expanded', String(!target.hidden));
      return;
    }
    button.disabled = true;
    try {
      const module = await detail.load();
      target.replaceChildren(module.mount(ancestry));
      loaded = true;
      button.setAttribute('aria-expanded', 'true');
    } catch {
      target.replaceChildren(textNode('p', 'This detail could not be opened.'));
    } finally {
      button.disabled = false;
    }
  });
  section.append(button, target);
  return section;
}

export function renderCard(card, ancestry = []) {
  const node = document.createElement('article');
  node.dataset.card = card.id;
  node.append(textNode('h2', card.title));
  if (ancestry.includes(card.id)) {
    node.append(textNode('p', 'This card is open above.'));
    return node;
  }
  const trail = [...ancestry, card.id];
  for (const paragraph of card.paragraphs) {
    const p = textNode('p', paragraph.text);
    p.dataset.material = paragraph.id;
    node.append(p);
  }
  for (const plate of card.plates) {
    node.append(renderPlate(plate));
  }
  for (const inline of card.inline) {
    node.append(inline(trail));
  }
  for (const detail of card.details) {
    node.append(mountDetail(detail, trail));
  }
  return node;
}
