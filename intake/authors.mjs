import { InputError } from './fields.mjs';

// Co-creation support.
//
// A material may register several independent authors. Each author must hold a
// distribution authorization that covers the requested channel. An instrument
// can either prove authorship or consent to distribution; only the latter is a
// valid issuing credential. Credentials are scoped to one author, while a
// single instrument may be shared by several authors and is packed once.

const AUTHORSHIP_MARKERS = [
  'authorship',
  'authorproof',
  'proofofauthorship',
  'authorshipcertificate',
  'authorshipinstrument',
  'certificateofauthorship',
  'proofofauthorshiptype',
  'identity',
  'identification',
  'identityproof',
  'attribution',
  'authorshipstatement',
  'authorshiprecord'
];

const DISTRIBUTION_MARKERS = [
  'distribution',
  'distributionconsent',
  'distributionauthorization',
  'distributionlicense',
  'distributionagreement',
  'consent',
  'license',
  'licence',
  'permission',
  'authorization',
  'authorisation',
  'release',
  'grant',
  'publication',
  'publishing',
  'publish',
  'commercial'
];

const CJK_AUTHORSHIP = /作者身份|作者证明|作者资格|身份证明|身份凭证|署名证明|署名/;
const CJK_DISTRIBUTION = /发行|出版|发表|同意授权|授权发行|许可发行|授权|许可/;

// Stable comparison key for a person name or a lowercase hyphenated id.
export function personKey(value) {
  const text = String(value ?? '').normalize('NFKC').trim().toLowerCase();
  if (!text) return '';
  if (/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(text) && /[a-z]/.test(text)) return text;
  return text
    .replace(/[\s·・.，,。'’"“”_/\\|]+/g, '-')
    .replace(/[^\p{L}\p{N}-]+/gu, '')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function asEntry(value, field) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') {
    const name = value.trim();
    if (!name) return null;
    return { id: null, name, key: personKey(name) };
  }
  if (typeof value === 'object' && !Array.isArray(value)) {
    const idValue = value.id ?? value.authorId ?? value.key ?? value.slug;
    const nameValue = value.name ?? value.author ?? value.authorName ??
      value.displayName ?? value.label ?? value.fullName ?? idValue;
    const name = typeof nameValue === 'string' ? nameValue.trim() : '';
    const id = typeof idValue === 'string' && idValue.trim() ? idValue.trim() : null;
    if (!name && !id) return null;
    return { id, name: name || id, key: personKey(id || name) };
  }
  throw new InputError(field, 'expected an author name or author record');
}

// Parse one author reference or a list of references into deduped entries.
export function parseAuthorRefs(value, field) {
  if (value === undefined || value === null || value === '') return [];
  const raw = Array.isArray(value) ? value : [value];
  const entries = [];
  const seen = new Set();
  for (const item of raw) {
    const entry = asEntry(item, field);
    if (!entry) continue;
    if (seen.has(entry.key)) continue;
    seen.add(entry.key);
    entries.push(entry);
  }
  return entries;
}

// Split a legacy combined creator string such as "Mira Wen & Theo Lin".
export function splitCreatorNames(value) {
  if (typeof value !== 'string') return [];
  return value
    .split(/\s*(?:&|\band\b|、|，|,|；|;|\/|\+|＋)\s*/i)
    .map(part => part.trim())
    .filter(Boolean);
}

// Whether an author reference (name, id or normalized entry) points at a roster
// author. Token-subset matching tolerates "Wen" against "Mira Wen".
export function authorMatches(ref, author) {
  const key = typeof ref === 'object' && ref ? ref.key : personKey(ref);
  if (!key || !author) return false;
  if (key === author.key || key === author.id || key === personKey(author.name)) {
    return true;
  }
  const tokens = candidate => candidate.split('-').filter(Boolean);
  const wanted = tokens(key);
  const known = tokens(author.key);
  return wanted.length > 0 && known.length > 0 && wanted.every(token => known.includes(token));
}

function compactRole(value) {
  return String(value ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
}

// Classify the role of an instrument or grant. Unmarked records behave as
// distribution credentials so the legacy single-author flow is unchanged.
export function instrumentRole(...values) {
  const text = values
    .filter(value => typeof value === 'string' && value.trim())
    .map(value => value.normalize('NFKC').toLowerCase())
    .join(' ');
  if (!text) return 'unspecified';
  const compact = compactRole(text);
  if (DISTRIBUTION_MARKERS.some(marker => compact.includes(marker)) || CJK_DISTRIBUTION.test(text)) {
    return 'distribution';
  }
  if (AUTHORSHIP_MARKERS.some(marker => compact.includes(marker)) || CJK_AUTHORSHIP.test(text)) {
    return 'authorship';
  }
  return 'unspecified';
}

// A grant whose own role or whose instrument's role is authorship-only cannot
// serve as a distribution credential.
export function authorshipBlock(grant, doc) {
  const role = instrumentRole(grant?.role, grant?.kind, grant?.type, grant?.purpose,
    doc?.role, doc?.kind, doc?.type, doc?.purpose);
  if (role !== 'authorship') return null;
  return { code: 'authorship-only', role, document: doc?.id ?? grant?.document ?? null };
}
