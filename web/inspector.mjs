import { action, add, badge, define, node, ordinaryList, sizeString, table } from './dom.mjs';
import { reason } from './views.mjs';

function edgeRows(target, title, edges, crossLink, direction) {
  if (!edges.length) return;
  add(target, 'h4', title);
  target.append(table(['File', 'Kind', 'Reference'], edges.map(edge => [
    action(edge[direction], () => crossLink('files', edge[direction])),
    edge.kind,
    edge.label
  ])));
}

export function fileDetails(target, row, crossLink) {
  add(target, 'h3', row.file, 'file-heading');
  target.append(define([
    ['Kind', row.kind],
    ['Owner', row.owner],
    ['Compiled size', sizeString(row.size)],
    ['Integrity', row.integrity === 'verified' ? badge('Verified', 'good') : badge(reason(row.integrity), 'bad')],
    ['Catalogue digest', node('code', row.sha256)],
    ['Observed digest', row.observed ? node('code', row.observed) : 'Missing'],
    ['Affected entrances', row.affectedEntries.join(', ')]
  ]));
  if (row.path.length) {
    add(target, 'h4', 'Route into this entrance');
    const steps = add(target, 'ol', null, 'path-list');
    for (const step of row.path) {
      const item = add(steps, 'li');
      item.append(
        action(step.from, () => crossLink('files', step.from)),
        node('span', step.kind, 'edge-kind'),
        action(step.to, () => crossLink('files', step.to))
      );
    }
  }
  if (row.inputs.length) {
    add(target, 'h4', 'Original materials');
    target.append(table(['Material', 'Use', 'Original file'], row.inputs.map(input => [
      action(input.material, () => crossLink('materials', input.material)),
      input.use,
      input.source
    ])));
  }
  edgeRows(target, 'Referenced by', row.incoming, crossLink, 'from');
  edgeRows(target, 'References', row.outgoing, crossLink, 'to');
}

function grantDetails(target, certificate) {
  add(target, 'h4', 'Selected permission');
  target.append(define([
    ['Grant', certificate.grant],
    ['Instrument', certificate.document],
    ['Instrument digest', node('code', certificate.documentDigest)],
    ['Credit to include', certificate.credit],
    ['Channels', certificate.channels.join(', ')],
    ['Permitted uses', certificate.uses.join(', ')],
    ['Effective days', certificate.from + ' through ' + certificate.until]
  ]));
}

export function materialDetails(target, row, crossLink) {
  add(target, 'h3', row.descriptor?.title ?? row.material);
  const original = row.descriptor;
  if (original) {
    const authorNames = original.authors?.length
      ? original.authors.map(author => author.name).join(', ')
      : original.creator;
    target.append(define([
      ['Material', row.material],
      ['Package', original.package + ' · ' + original.edition],
      ['Creator', original.creator],
      ['Registered authors', authorNames],
      ['Original file', original.source],
      ['Original digest', node('code', original.sha256)],
      ['Uses in this entrance', row.uses.join(', ')]
    ]));
  }
  const authors = row.authors ?? [];
  if (authors.length > 1) {
    add(target, 'h4', 'Authors and distribution credentials');
    target.append(table(['Author', 'Status', 'Selected grant', 'Instrument', 'Blocking reasons'],
      authors.map(author => [
        node('strong', author.name),
        author.allowed ? badge('Covered', 'good') : badge('Not covered', 'bad'),
        author.grant ?? '—',
        author.document ?? '—',
        author.reasons.length ? author.reasons.map(code => reason(code)).join(', ') : '—'
      ])));
    for (const author of authors) {
      if (author.checks?.length) {
        add(target, 'h5', author.name + ' · instruments evaluated');
        target.append(table(['Grant', 'Instrument', 'Result'], author.checks.map(item => [
          item.id,
          item.document,
          item.reasons.length
            ? item.reasons.map(issue => reason(issue.code)).join(', ')
            : badge('Eligible', 'good')
        ])));
      }
    }
  } else if (row.certificate) {
    grantDetails(target, row.certificate);
  } else if (row.reasons.length) {
    add(target, 'h4', 'Permission held');
    target.append(ordinaryList(row.reasons.map(reason)));
  }
  const appearances = row.appearances.map(item => [
    action(item.file, () => crossLink('files', item.file)), item.use, item.source
  ]);
  add(target, 'h4', 'Where it is used');
  target.append(table(['Compiled file', 'Use', 'Original'], appearances));
  if (row.considered.length) {
    add(target, 'h4', 'Grants evaluated');
    target.append(table(['Grant', 'Instrument', 'Authors', 'Result'], row.considered.map(item => [
      item.id,
      item.document,
      item.authorKeys?.length ? item.authorKeys.join(', ') : '—',
      item.reasons.length ? item.reasons.map(issue => reason(issue.code)).join(', ') : badge('Eligible', 'good')
    ])));
  }
}

export class Inspector {
  constructor(panel, configuration) {
    this.config = configuration;
    this.rows = new Map();
    this.key = null;
    this.query = '';
    this.listPane = add(panel, 'div', null, 'list-pane');
    this.detailPane = add(panel, 'article', null, 'detail-pane');
    const label = add(this.listPane, 'label', configuration.search, 'filter');
    this.filter = add(label, 'input');
    this.filter.type = 'search';
    this.filter.addEventListener('input', () => {
      this.query = this.filter.value.trim().toLowerCase();
      this.renderList();
    });
    this.list = add(this.listPane, 'ul', null, 'object-list');
    this.counter = add(this.listPane, 'p', null, 'quiet item-count');
    this.counter.setAttribute('aria-live', 'polite');
  }

  setRows(rows) {
    this.rows = new Map(rows.map(row => [this.config.key(row), row]));
    const next = this.rows.has(this.key) ? this.key : (this.rows.keys().next().value ?? null);
    this.show(next);
  }

  show(key, reveal = false) {
    if (reveal && this.query) {
      this.filter.value = '';
      this.query = '';
    }
    if (reveal && !this.rows.has(key)) return;
    this.key = key;
    this.renderList();
    this.detailPane.replaceChildren();
    const row = this.rows.get(key);
    if (row) this.config.detail(this.detailPane, row);
    else add(this.detailPane, 'p', 'No evidence in this selection.', 'quiet');
  }

  renderList() {
    this.list.replaceChildren();
    let visible = 0;
    for (const [key, row] of this.rows) {
      const label = this.config.label(row);
      if (this.query && ![key, label].some(value => value.toLowerCase().includes(this.query))) continue;
      const line = add(this.list, 'li');
      const button = action(label, () => {
        this.show(key);
        this.list.querySelector('[aria-current=true]')?.focus();
      });
      if (this.key === key) button.setAttribute('aria-current', 'true');
      button.append(badge(...this.config.badge(row)));
      line.append(button);
      visible++;
    }
    this.counter.textContent = visible + ' of ' + this.rows.size;
  }
}
