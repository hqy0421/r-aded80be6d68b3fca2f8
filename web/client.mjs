export class DeskError extends Error {
  constructor(data, status) {
    super(data.error || 'The desk returned HTTP ' + status);
    this.failures = data.failures ?? [];
    this.status = status;
  }
}

function endpoint(path, selection) {
  if (!selection) return path;
  const args = new URLSearchParams(selection);
  return path + '?' + args.toString();
}

async function jsonResponse(response) {
  const kind = response.headers.get('content-type') ?? '';
  if (!kind.startsWith('application/json')) {
    throw new DeskError({}, response.status);
  }
  return response.json();
}

async function get(path, selection, signal) {
  const response = await fetch(endpoint(path, selection), { signal });
  const result = await jsonResponse(response);
  if (!response.ok) throw new DeskError(result, response.status);
  return result;
}

export function collection(signal) {
  return get('/api/collection', null, signal);
}

export function audit(selection, signal) {
  return get('/api/audit', selection, signal);
}

export function plan(selection, signal) {
  return get('/api/plan', selection, signal);
}

export async function issue(selection, signal) {
  const response = await fetch(endpoint('/api/issue', selection), {
    method: 'POST',
    signal
  });
  if (!response.ok) throw new DeskError(await jsonResponse(response), response.status);
  const content = response.headers.get('content-type');
  if (content !== 'application/x-tar') throw new DeskError({}, response.status);
  const name = response.headers.get('content-disposition')?.match(/filename="([^"]+)"/)?.[1];
  const receipt = response.headers.get('x-distribution-receipt');
  return { bytes: await response.blob(), name, receipt };
}

export async function verify(selection, file, signal) {
  const response = await fetch(endpoint('/api/receive', selection), {
    method: 'POST',
    body: file,
    signal
  });
  const result = await jsonResponse(response);
  if (!response.ok && typeof result.accepted !== 'boolean') {
    throw new DeskError(result, response.status);
  }
  return result;
}

export function download(packet) {
  const link = document.createElement('a');
  const url = URL.createObjectURL(packet.bytes);
  link.href = url;
  link.download = packet.name || 'distribution.tar';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
