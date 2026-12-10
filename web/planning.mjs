import { action, add, badge, define, find, setNotice, table } from './dom.mjs';
import { channelLabel, reason } from './views.mjs';
import { plan } from './client.mjs';

function entranceTable(target, rows, openEntry) {
  add(target, 'h3', 'Entrances');
  target.append(table(['Entrance', 'Materials', 'Compiled files', 'Decision'], rows.map(row => [
    action(row.title, () => openEntry(row.id)),
    row.materialCount,
    row.fileCount,
    row.allowed ? badge('Clear', 'good') : badge(row.holdCount + ' holds', 'bad')
  ])));
}

function actionsTable(target, rows, openEntry) {
  add(target, 'h3', 'Repair queue');
  if (!rows.length) {
    add(target, 'p', 'No permission or output findings for this channel and date.', 'quiet');
    return;
  }
  for (const row of rows) {
    const issue = add(target, 'article', null, 'finding');
    add(issue, 'h4', reason(row.code));
    issue.append(define([
      ['Material or output', row.material ?? row.files.join(', ')],
      ['Authors', row.authors?.join(', ') || '—'],
      ['Compiled files', row.files.join(', ')],
      ['Grants to review', row.grants.join(', ') || '—'],
      ['Instruments to review', row.documents.join(', ') || '—']
    ]));
    const strip = add(issue, 'div', null, 'inline-list');
    for (const key of row.entrances) strip.append(action(key, () => openEntry(key)));
  }
}

function renderImpact(list, rows, query, openEntry) {
  list.replaceChildren();
  const visible = rows.filter(row => {
    if (!query) return true;
    const subject = row.title + ' ' + row.material + ' ' + row.files.join(' ');
    return subject.toLowerCase().includes(query);
  });
  if (!visible.length) {
    add(list, 'p', 'No material matches this filter.', 'quiet');
    return;
  }
  for (const row of visible) {
    const item = add(list, 'details', null, 'instrument');
    const summary = add(item, 'summary');
    add(summary, 'strong', row.title);
    summary.append(badge(row.heldAt.length ? 'Held in ' + row.heldAt.length : 'Credited', row.heldAt.length ? 'bad' : 'good'));
    const detail = add(item, 'div', null, 'instrument-content');
    add(detail, 'p', 'Compiled appearances · ' + row.files.join(', '), 'quiet');
    const lines = [
      ...row.heldAt.map(use => [
        action(use.entry, () => openEntry(use.entry)),
        badge('Hold', 'bad'),
        use.codes.map(reason).join(', ')
      ]),
      ...row.creditedAt.map(use => [
        action(use.entry, () => openEntry(use.entry)),
        badge('Credited', 'good'),
        use.grant
      ])
    ];
    detail.append(table(['Entrance', 'Permission', 'Evidence'], lines));
  }
}

export function planningPanel(current, openEntry) {
  const box = find('planning');
  const status = find('plan-status');
  let controller = null;
  function close() {
    controller?.abort();
    controller = null;
    box.hidden = true;
  }
  async function load() {
    controller?.abort();
    const job = new AbortController();
    controller = job;
    box.hidden = false;
    box.replaceChildren();
    setNotice(status, 'Reviewing all entrances…', 'pending');
    const { channel, date } = current();
    try {
      const report = await plan({ channel, date }, job.signal);
      if (job.signal.aborted) return;
      const heading = add(box, 'div', null, 'plan-heading');
      const text = add(heading, 'div');
      add(text, 'h2', 'Distribution plan');
      add(text, 'p', channelLabel[channel] + ' · ' + date + ' · ' +
        report.ready.length + ' of ' + report.entries.length + ' clear', 'quiet');
      heading.append(action('Close plan', () => {
        close();
        setNotice(status, '', 'idle');
        find('run-plan').focus();
      }, 'secondary'));
      const columns = add(box, 'div', null, 'plan-columns');
      entranceTable(add(columns, 'div'), report.entries, openEntry);
      actionsTable(add(columns, 'div'), report.actions, openEntry);
      add(box, 'h3', 'Material impact across entrances');
      const label = add(box, 'label', 'Filter material impact', 'filter');
      const filter = add(label, 'input');
      filter.type = 'search';
      const list = add(box, 'div', null, 'impact-list');
      renderImpact(list, report.impact, '', openEntry);
      filter.addEventListener('input', () => {
        renderImpact(list, report.impact, filter.value.trim().toLowerCase(), openEntry);
      });
      setNotice(status, 'Distribution plan ready.', 'good');
    } catch (error) {
      if (!job.signal.aborted) setNotice(status, error.message, 'bad');
    }
  }
  return { load, close };
}
