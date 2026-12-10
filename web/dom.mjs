export function find(id) {
  return document.getElementById(id);
}

export function node(tag, text, className) {
  const value = document.createElement(tag);
  if (text !== null && text !== undefined) value.textContent = text;
  if (className) value.className = className;
  return value;
}

export function add(parent, tag, value, className) {
  const item = node(tag, value, className);
  parent.append(item);
  return item;
}

export function action(label, listener, className = 'row-action') {
  const button = node('button', label, className);
  button.type = 'button';
  button.addEventListener('click', listener);
  return button;
}

export function badge(label, state) {
  return node('span', label, 'badge ' + (state ?? 'neutral'));
}

export function define(fields) {
  const list = node('dl', null, 'detail-fields');
  for (const [key, value] of fields) {
    add(list, 'dt', key);
    const term = add(list, 'dd');
    if (value instanceof Node) term.append(value);
    else term.textContent = value ?? '—';
  }
  return list;
}

export function ordinaryList(values, className = 'issues') {
  const list = node('ul', null, className);
  for (const item of values) {
    const line = add(list, 'li');
    if (item instanceof Node) line.append(item);
    else line.textContent = item;
  }
  return list;
}

export function sizeString(bytes) {
  if (bytes < 1024) return bytes + ' B';
  const format = new Intl.NumberFormat('en', { maximumFractionDigits: 1 });
  if (bytes < 1024 ** 2) return format.format(bytes / 1024) + ' KiB';
  return format.format(bytes / 1024 ** 2) + ' MiB';
}

export function table(headings, rows) {
  const wrap = node('div', null, 'table-wrap');
  const view = add(wrap, 'table');
  const head = add(add(view, 'thead'), 'tr');
  for (const heading of headings) {
    const cell = add(head, 'th', heading);
    cell.scope = 'col';
  }
  const body = add(view, 'tbody');
  for (const row of rows) {
    const tr = add(body, 'tr');
    for (const item of row) {
      const cell = add(tr, 'td');
      if (item instanceof Node) cell.append(item);
      else cell.textContent = item;
    }
  }
  return wrap;
}

export function setOptions(select, entries, initial) {
  select.replaceChildren(...entries.map(([key, label]) => {
    const option = node('option', label);
    option.value = key;
    option.selected = initial === key;
    return option;
  }));
}

export function installTabs(tablist, afterActivate) {
  const tabs = [...tablist.querySelectorAll('[role=tab]')];
  function activate(tab, focus) {
    for (const candidate of tabs) {
      const isActive = tab === candidate;
      candidate.setAttribute('aria-selected', String(isActive));
      candidate.tabIndex = isActive ? 0 : -1;
      find(candidate.getAttribute('aria-controls')).hidden = !isActive;
    }
    if (focus) tab.focus();
    afterActivate?.(tab.getAttribute('aria-controls'));
  }
  for (const [index, tab] of tabs.entries()) {
    tab.addEventListener('click', () => activate(tab, false));
    tab.addEventListener('keydown', event => {
      const last = tabs.length - 1;
      const next = {
        ArrowLeft: index ? index - 1 : last,
        ArrowRight: index === last ? 0 : index + 1,
        Home: 0,
        End: last
      }[event.key];
      if (next === undefined) return;
      event.preventDefault();
      activate(tabs[next], true);
    });
  }
  return id => activate(find('tab-' + id), false);
}

export function setNotice(target, message, state) {
  target.textContent = message;
  target.dataset.state = state;
}
