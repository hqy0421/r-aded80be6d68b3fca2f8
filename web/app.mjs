import { find, installTabs, setNotice, setOptions } from './dom.mjs';
import * as api from './client.mjs';
import { channelLabel, findings, instruments, metrics, receipt } from './views.mjs';
import { fileDetails, Inspector, materialDetails } from './inspector.mjs';
import { planningPanel } from './planning.mjs';

const form = find('selection');
const planButton = find('run-plan');
const controls = [find('entry'), find('channel'), find('date'), find('run-audit'), planButton];
const status = find('status');
const result = find('result');
const downloadButton = find('issue');
const packetInput = find('packet');
const checkButton = find('check-packet');
const receiptResult = find('receipt-result');
const activate = installTabs(result.querySelector('[role=tablist]'));
let latest = null;
let active = new AbortController();
let issuance = null;
let reception = null;
const planning = planningPanel(selection, async key => {
  find('entry').value = key;
  await runAudit();
});

const panes = {
  files: new Inspector(find('files'), {
    search: 'Filter compiled files',
    key: row => row.file,
    label: row => row.file,
    badge: row => row.integrity === 'verified' ? [row.kind] : ['Hold', 'bad'],
    detail: (target, row) => fileDetails(target, row, open)
  }),
  materials: new Inspector(find('materials'), {
    search: 'Filter original materials',
    key: row => row.material,
    label: row => row.descriptor?.title ?? row.material,
    badge: row => row.allowed ? ['Clear', 'good'] : ['Hold', 'bad'],
    detail: (target, row) => materialDetails(target, row, open)
  })
};

function open(panel, key) {
  activate(panel);
  panes[panel].show(key, true);
  find(panel).focus();
}

function selection() {
  return Object.fromEntries(new FormData(form));
}

function invalidate() {
  active.abort();
  issuance?.abort();
  reception?.abort();
  issuance = null;
  reception = null;
  planning.close();
  setNotice(find('plan-status'), '', 'idle');
  latest = null;
  result.hidden = true;
  downloadButton.disabled = true;
  checkButton.disabled = false;
  receiptResult.replaceChildren();
  packetInput.value = '';
  setNotice(status, 'Audit this selection to continue.', 'idle');
}

function paint(report) {
  latest = report;
  result.hidden = false;
  find('decision-title').textContent = report.allowed ? 'Ready to distribute' : 'Distribution on hold';
  find('decision-context').textContent = report.title + ' · ' +
    channelLabel[report.request.channel] + ' · ' + report.request.date;
  find('preview').href = '/exhibit/' + report.entryFile;
  result.dataset.decision = report.allowed ? 'clear' : 'hold';
  downloadButton.disabled = !report.allowed;
  metrics(find('metrics'), report);
  panes.files.setRows(report.files);
  panes.materials.setRows(report.materials);
  findings(find('findings'), report, open, async channel => {
    find('channel').value = channel;
    await runAudit();
  });
  instruments(find('instruments'), report, open);
  activate('findings');
  setNotice(status, report.allowed ? 'Selection cleared.' : 'Review the findings below.',
    report.allowed ? 'good' : 'bad');
}

async function runAudit() {
  if (!form.reportValidity()) return;
  const choice = selection();
  invalidate();
  const job = new AbortController();
  active = job;
  setNotice(status, 'Comparing the compiled files with the original permissions…', 'pending');
  try {
    const report = await api.audit(choice, job.signal);
    if (!job.signal.aborted) paint(report);
  } catch (error) {
    if (!job.signal.aborted) setNotice(status, error.message, 'bad');
  }
}

async function runIssue() {
  if (!latest?.allowed || issuance) return;
  const report = latest;
  const job = new AbortController();
  issuance = job;
  downloadButton.disabled = true;
  setNotice(status, 'Rechecking before packing the distribution…', 'pending');
  try {
    const packet = await api.issue(report.request, job.signal);
    if (job.signal.aborted) return;
    api.download(packet);
    setNotice(status, 'Distribution downloaded · Receipt ' + packet.receipt.slice(0, 12), 'good');
  } catch (error) {
    if (job.signal.aborted) return;
    if (error.status === 409) {
      await runAudit();
    } else {
      setNotice(status, error.message, 'bad');
    }
  } finally {
    if (issuance === job) {
      issuance = null;
      downloadButton.disabled = !latest?.allowed;
    }
  }
}

async function runReceipt() {
  if (!latest || reception || !packetInput.files.length) return;
  const job = new AbortController();
  reception = job;
  checkButton.disabled = true;
  setNotice(receiptResult, 'Checking the packing list and permission records…', 'pending');
  try {
    const answer = await api.verify(latest.request, packetInput.files[0], job.signal);
    if (!job.signal.aborted) {
      receiptResult.dataset.state = answer.accepted ? 'good' : 'bad';
      receipt(receiptResult, answer);
    }
  } catch (error) {
    if (!job.signal.aborted) setNotice(receiptResult, error.message, 'bad');
  } finally {
    if (reception === job) {
      reception = null;
      checkButton.disabled = false;
    }
  }
}

form.addEventListener('change', invalidate);
form.addEventListener('submit', event => {
  event.preventDefault();
  runAudit();
});
downloadButton.addEventListener('click', runIssue);
planButton.addEventListener('click', () => {
  if (form.reportValidity()) planning.load();
});
find('receipt-form').addEventListener('submit', event => {
  event.preventDefault();
  runReceipt();
});

async function start() {
  try {
    const summary = await api.collection(active.signal);
    find('edition-title').textContent = summary.title;
    const edition = find('edition-id');
    edition.textContent = 'Edition ' + summary.build.slice(0, 12);
    edition.title = summary.build;
    setOptions(find('entry'), summary.entries.map(row => [row.id, row.title]), summary.suggested?.entry);
    setOptions(find('channel'), summary.channels.map(key => [key, channelLabel[key]]), summary.suggested?.channel);
    find('date').value = summary.suggested?.date ?? new Date().toISOString().slice(0, 10);
    for (const control of controls) control.disabled = false;
    await runAudit();
  } catch (error) {
    setNotice(status, error.message, 'bad');
  }
}

start();
