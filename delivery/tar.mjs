import { InputError, relativeName, stableOrder } from '../intake/fields.mjs';

const BLOCK = 512;
const MAX_PACKET = 64 * 1024 * 1024;

function invalid(reason) {
  return new InputError('delivery archive', reason);
}

function putString(header, offset, length, string) {
  const bytes = Buffer.from(string, 'utf8');
  if (bytes.length > length) throw invalid('header field too long');
  bytes.copy(header, offset);
}

function octal(header, offset, length, number) {
  if (!Number.isSafeInteger(number) || number < 0) throw invalid('invalid header number');
  const digits = number.toString(8).padStart(length - 1, '0');
  if (digits.length >= length) throw invalid('number exceeds archive format');
  putString(header, offset, length, digits + '\0');
}

function splitName(name) {
  relativeName(name, 'archive member');
  if (Buffer.byteLength(name) <= 100) return ['', name];
  const parts = name.split('/');
  for (let i = 1; i < parts.length; i++) {
    const prefix = parts.slice(0, i).join('/');
    const base = parts.slice(i).join('/');
    if (Buffer.byteLength(prefix) <= 155 && Buffer.byteLength(base) <= 100) {
      return [prefix, base];
    }
  }
  throw invalid('member name too long: ' + name);
}

function headerSum(header) {
  let sum = 0;
  for (let i = 0; i < BLOCK; i++) {
    sum += i >= 148 && i < 156 ? 32 : header[i];
  }
  return sum;
}

function encodeHeader(name, size) {
  const [prefix, base] = splitName(name);
  const header = Buffer.alloc(BLOCK);
  putString(header, 0, 100, base);
  octal(header, 100, 8, 0o644);
  octal(header, 108, 8, 0);
  octal(header, 116, 8, 0);
  octal(header, 124, 12, size);
  octal(header, 136, 12, 0);
  header[156] = 48;
  putString(header, 257, 6, 'ustar\0');
  putString(header, 263, 2, '00');
  putString(header, 265, 32, 'studio');
  putString(header, 345, 155, prefix);
  putString(header, 148, 8, headerSum(header).toString(8).padStart(6, '0') + '\0 ');
  return header;
}

export function encodeTar(members) {
  const parts = [];
  let total = BLOCK * 2;
  for (const name of [...members.keys()].sort(stableOrder)) {
    const bytes = members.get(name);
    if (!Buffer.isBuffer(bytes)) throw invalid('member is not binary: ' + name);
    const pad = (BLOCK - bytes.length % BLOCK) % BLOCK;
    total += BLOCK + bytes.length + pad;
    if (total > MAX_PACKET) throw invalid('packet exceeds 64 MiB');
    parts.push(encodeHeader(name, bytes.length), bytes);
    if (pad) parts.push(Buffer.alloc(pad));
  }
  parts.push(Buffer.alloc(BLOCK * 2));
  return Buffer.concat(parts, total);
}

function readText(header, offset, length) {
  const field = header.subarray(offset, offset + length);
  const end = field.indexOf(0);
  return field.subarray(0, end === -1 ? length : end).toString('utf8');
}

function readNumber(header, offset, length) {
  const value = readText(header, offset, length).trim();
  if (!/^[0-7]+$/.test(value)) throw invalid('invalid octal field');
  return Number.parseInt(value, 8);
}

function decodeHeader(header) {
  if (readText(header, 257, 6) !== 'ustar') throw invalid('expected ustar header');
  if (readNumber(header, 148, 8) !== headerSum(header)) throw invalid('header checksum differs');
  if (header[156] !== 48) throw invalid('only regular studio files are accepted');
  const prefix = readText(header, 345, 155);
  const base = readText(header, 0, 100);
  const name = relativeName(prefix ? prefix + '/' + base : base, 'archive member');
  return { name, size: readNumber(header, 124, 12) };
}

export function decodeTar(bytes) {
  if (bytes.length > MAX_PACKET || bytes.length % BLOCK !== 0) {
    throw invalid('invalid packet length');
  }
  const members = new Map();
  const names = new Set();
  let offset = 0;
  while (offset + BLOCK <= bytes.length) {
    const header = bytes.subarray(offset, offset + BLOCK);
    if (header.every(byte => byte === 0)) {
      if (bytes.length - offset < BLOCK * 2 || bytes.subarray(offset).some(byte => byte !== 0)) {
        throw invalid('incomplete archive terminator');
      }
      return members;
    }
    const { name, size } = decodeHeader(header);
    if (names.has(name.toLowerCase())) throw invalid('repeated member ' + name);
    names.add(name.toLowerCase());
    offset += BLOCK;
    const end = offset + size;
    const next = offset + Math.ceil(size / BLOCK) * BLOCK;
    if (next > bytes.length) throw invalid('incomplete member ' + name);
    if (bytes.subarray(end, next).some(byte => byte !== 0)) throw invalid('invalid member padding');
    members.set(name, bytes.subarray(offset, end));
    offset = next;
  }
  throw invalid('missing archive terminator');
}
