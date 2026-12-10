import { createHash } from 'node:crypto';
import path from 'node:path';
import { readFile, realpath } from 'node:fs/promises';

export class InputError extends Error {
  constructor(field, detail) {
    super(field + ': ' + detail);
    this.name = 'InputError';
    this.field = field;
    this.status = 400;
  }
}

export function record(value, field) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new InputError(field, 'expected an object');
  }
  return value;
}

export function list(value, field, minimum = 0) {
  if (!Array.isArray(value) || value.length < minimum) {
    throw new InputError(field, 'expected an array of length >= ' + minimum);
  }
  return value;
}

export function string(value, field) {
  if (typeof value !== 'string' || !value.trim() || value.includes('\0')) {
    throw new InputError(field, 'expected nonempty text');
  }
  return value;
}

export function id(value, field) {
  string(value, field);
  if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(value)) {
    throw new InputError(field, 'use a lowercase hyphenated identifier');
  }
  return value;
}

export function oneOf(value, field, choices) {
  if (!choices.includes(value)) {
    throw new InputError(field, 'expected one of ' + choices.join(', '));
  }
  return value;
}

export function unique(values, field, key = item => item) {
  const seen = new Set();
  for (const item of values) {
    const name = key(item);
    if (seen.has(name)) {
      throw new InputError(field, 'duplicate ' + name);
    }
    seen.add(name);
  }
  return values;
}

export function day(value, field) {
  string(value, field);
  const instant = new Date(value + 'T00:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) ||
      Number.isNaN(instant.getTime()) ||
      instant.toISOString().slice(0, 10) !== value) {
    throw new InputError(field, 'expected a calendar day (YYYY-MM-DD)');
  }
  return value;
}

export function digest(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

export function checksum(value, field) {
  if (typeof value !== 'string' || !/^[0-9a-f]{64}$/.test(value)) {
    throw new InputError(field, 'expected a SHA-256 digest');
  }
  return value;
}

export function relativeName(value, field) {
  string(value, field);
  for (const part of value.split('/')) {
    if (!/^[a-zA-Z0-9_-][a-zA-Z0-9._-]*$/.test(part) || part.endsWith('.') ||
        /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part)) {
      throw new InputError(field, 'expected a portable relative filename');
    }
  }
  return value;
}

export function indexed(items, field) {
  unique(items, field, row => row.id);
  return new Map(items.map(row => [row.id, row]));
}

export function lookup(index, name, field) {
  if (!index.has(name)) {
    throw new InputError(field, 'unknown reference ' + name);
  }
  return index.get(name);
}

export function stableOrder(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

export async function readLocal(directory, name) {
  relativeName(name, 'filename');
  const root = await realpath(directory);
  const target = await realpath(path.join(root, name));
  const rel = path.relative(root, target);
  if (!rel || rel.split(path.sep)[0] === '..' || path.isAbsolute(rel)) {
    throw new InputError(name, 'file must belong to this collection');
  }
  return readFile(target);
}

export async function readJson(directory, name) {
  const bytes = await readLocal(directory, name);
  try {
    return JSON.parse(bytes.toString('utf8'));
  } catch {
    throw new InputError(name, 'invalid JSON document');
  }
}
