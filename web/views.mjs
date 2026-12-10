import { action, add, badge, define, node, ordinaryList, sizeString, table } from './dom.mjs';

export const channelLabel = {
  proof: 'Internal proof',
  gallery: 'Gallery',
  public: 'Public release'
};

const reasonLabel = {
  'channel': 'Grant excludes this channel',
  'use': 'Grant excludes this kind of use',
  'grant-edition': 'Grant describes a different material revision',
  'no-grant': 'No grant on record',
  'not-started': 'Grant has not started',
  'expired': 'Grant has expired',
  'source-missing': 'Original material is missing',
  'source-location': 'Original material has moved',
  'source-changed': 'Original material has changed',
  'output-missing': 'Compiled file is missing',
  'output-changed': 'Compiled file has changed',
  'document-unknown': 'Instrument is not registered',
  'document-missing': 'Instrument file is missing',
  'document-changed': 'Instrument differs from the registry',
  'document-empty': 'Instrument is empty',
  'document-encoding': 'Instrument is unreadable',
  'authorship-only': 'Instrument proves authorship only, not distribution'
};

export function reason(code) {
  return reasonLabel[code] ?? code;
}

export function metrics(view, report) {
  const { topology } = report;
  const values = [
    ['At launch', topology.initialFiles + ' files', sizeString(topology.initialBytes)],
    ['Deferred', topology.deferredFiles + ' files', sizeString(topology.deferredBytes)],
    ['Source materials', report.materials.length, sizeString(topology.copiedBytes) + ' copied'],
    ['Shared files', topology.sharedFiles, topology.edges.dynamic + ' deferred links']
  ];
  view.replaceChildren();
  for (const [name, count, note] of values) {
    const box = add(view, 'div', null, 'metric');
    add(box, 'div', name, 'metric-label');
    add(box, 'strong', count);
    add(box, 'div', note, 'metric-note');
  }
}

function findingsBlock(target, report, open) {
  add(target, 'h3', report.allowed ? 'Clear for distribution' : 'Resolve before issuing');
  if (report.allowed) {
    add(target, 'p', 'Every file in this entrance has its required source evidence and permission.', 'quiet');
    return;
  }
  for (const group of report.groups) {
    const issue = add(target, 'article', null, 'finding');
    add(issue, 'h4', reason(group.code));
    if (group.materials.length) {
      const row = add(issue, 'div', null, 'inline-list');
      for (const key of group.materials) row.append(action(key, () => open('materials', key)));
    }
    const files = add(issue, 'div', null, 'inline-list');
    for (const file of group.files) files.append(action(file, () => open('files', file)));
    add(issue, 'p', 'Affected entrances · ' + group.entries.join(', '), 'quiet');
  }
}

export function findings(target, report, open, chooseChannel) {
  target.replaceChildren();
  const overview = add(target, 'div', null, 'decision-overview');
  findingsBlock(add(overview, 'div'), report, open);
  const compare = add(overview, 'div');
  add(compare, 'h3', 'Channel comparison');
  const rows = report.channels.map(row => {
    const title = channelLabel[row.channel];
    const selected = row.channel === report.request.channel;
    const channel = selected ? node('strong', title) : action(title, () => chooseChannel(row.channel));
    const status = row.allowed ? badge('Clear', 'good') : badge('Hold', 'bad');
    const blocked = row.blocked.map(item => item.material);
    const message = blocked.length ? blocked.join(', ') : '—';
    const choices = row.changedGrants.length ? String(row.changedGrants.length) : '—';
    return [channel, status, message, choices];
  });
  compare.append(table(['Channel', 'Decision', 'Held materials', 'Changed grants'], rows));
  if (report.channels.some(row => row.damagedFiles.length)) {
    add(compare, 'p', 'Output findings apply in every channel.', 'quiet');
  }
}

export function instruments(target, report, open) {
  target.replaceChildren();
  add(target, 'h3', 'Instruments considered');
  if (!report.instruments.length) {
    add(target, 'p', 'No registered instrument applies to the selected materials.', 'quiet');
  }
  for (const item of report.instruments) {
    const fold = add(target, 'details', null, 'instrument');
    const label = add(fold, 'summary');
    add(label, 'strong', item.document);
    label.append(item.problem ? badge(reason(item.problem), 'bad') :
      badge(item.selected.length + ' material(s) credited'));
    const content = add(fold, 'div', null, 'instrument-content');
    content.append(define([
      ['File', item.file],
      ['Registered digest', node('code', item.expected)],
      ['Observed digest', item.actual ? node('code', item.actual) : 'Missing']
    ]));
    if (item.text) add(content, 'pre', item.text, 'instrument-text');
    const hasAuthors = item.considered.some(row => row.authors?.length);
    const headings = hasAuthors ? ['Material', 'Grant', 'Authors', 'Application'] : ['Material', 'Grant', 'Application'];
    const rows = item.considered.map(row => {
      const application = row.eligible ? badge('Eligible', 'good') : row.reasons.map(reason).join(', ');
      const base = [
        action(row.material, () => open('materials', row.material)),
        row.grant,
        application
      ];
      if (hasAuthors) base.splice(2, 0, row.authors?.length ? row.authors.join(', ') : '—');
      return base;
    });
    content.append(table(headings, rows));
  }
}

function signoffBlock(target, signoffs) {
  if (!Array.isArray(signoffs) || !signoffs.length) return;
  add(target, 'h4', 'Per-author sign-off');
  const rows = signoffs.map(row => [
    node('strong', row.authorName),
    row.materialTitle ?? row.material,
    row.confirmed ? badge('Confirmed', 'good') : badge('Not cleared', 'bad'),
    row.grant ?? '—',
    row.document ?? '—',
    !row.confirmed && row.reasons?.length ? row.reasons.map(reason).join(', ') : '—'
  ]);
  target.append(table(['Author', 'Work', 'Sign-off', 'Credential grant', 'Instrument', 'Blocks'], rows));
}

export function receipt(target, result) {
  target.replaceChildren();
  const card = add(target, 'article', null, 'receipt-box');
  if (result.accepted) {
    add(card, 'h4', 'Receipt accepted');
    card.append(define([
      ['Entrance', result.entry],
      ['Start file', result.start],
      ['Members', result.memberCount],
      ['Archive size', sizeString(result.totalBytes)],
      ['Receipt', node('code', result.receipt)]
    ]));
    signoffBlock(card, result.signoffs);
    return;
  }
  add(card, 'h4', 'Receipt held');
  card.append(ordinaryList(result.problems.map(
    item => item.subject + ' · ' + reason(item.detail) + ' (' + item.code + ')'
  )));
  signoffBlock(card, result.signoffs);
}
