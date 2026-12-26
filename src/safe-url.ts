import { MAX_UPLOAD_BYTES } from './documents';

const MAX_REDIRECTS = 5;
const FETCH_TIMEOUT_MS = 20_000;

function isPrivateIpv4(host: string): boolean {
  const [a = 0, b = 0, c = 0] = host.split('.').map(Number);
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0 && (c === 0 || c === 2)) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113)
  );
}

/** Allows only global unicast (2000::/3), minus ranges that embed or tunnel to IPv4 and documentation space. */
function isPrivateIpv6(address: string): boolean {
  const [first = '', second = ''] = address.split(':');
  const head = parseInt(first || '0', 16);
  if (head < 0x2000 || head > 0x3fff) return true;
  if (head === 0x2002) return true;
  const next = parseInt(second || '0', 16);
  return head === 0x2001 && (next < 0x200 || next === 0xdb8);
}

export type SafeUrlResult = { ok: true; url: URL } | { ok: false; message: string };

/**
 * Accepts only https URLs whose host is not an obviously internal name or a non-public IP literal.
 * The URL parser already normalises decimal/hex/octal IPv4 spellings to dotted form. Hostnames are not
 * resolved here: the Workers runtime has no DNS lookup and its outbound fetch only reaches the public
 * internet.
 */
export function parsePublicHttpsUrl(raw: string): SafeUrlResult {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, message: 'must be a valid absolute URL' };
  }
  if (url.protocol !== 'https:') return { ok: false, message: 'must start with https://' };
  if (url.username || url.password) return { ok: false, message: 'must not contain credentials' };

  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  const blocked = { ok: false, message: 'must not point to a localhost, private or link-local address' } as const;
  if (host.startsWith('[')) return isPrivateIpv6(host.slice(1, -1)) ? blocked : { ok: true, url };
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) return isPrivateIpv4(host) ? blocked : { ok: true, url };
  if (!host.includes('.') || /\.(localhost|local|internal|lan|home\.arpa)$/.test(host)) return blocked;
  return { ok: true, url };
}

export type FetchPdfResult = { ok: true; bytes: Uint8Array; finalUrl: URL } | { ok: false; message: string };

async function readCapped(response: Response, maxBytes: number): Promise<Uint8Array | null> {
  if (Number(response.headers.get('content-length') ?? 0) > maxBytes) {
    await response.body?.cancel();
    return null;
  }
  if (!response.body) return new Uint8Array(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

/** Downloads a PDF from a caller-supplied URL, re-checking the URL guard on every redirect hop. */
export async function fetchPublicPdf(rawUrl: string, maxBytes = MAX_UPLOAD_BYTES): Promise<FetchPdfResult> {
  let target = rawUrl;
  const signal = AbortSignal.timeout(FETCH_TIMEOUT_MS);
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const checked = parsePublicHttpsUrl(target);
      if (!checked.ok) {
        return { ok: false, message: `${hop === 0 ? 'pdf_url' : 'pdf_url redirect target'} ${checked.message}` };
      }
      const response = await fetch(checked.url.toString(), {
        redirect: 'manual',
        headers: { Accept: 'application/pdf' },
        signal,
      });
      const location = response.headers.get('location');
      if (response.status >= 300 && response.status < 400 && location) {
        await response.body?.cancel();
        target = new URL(location, checked.url).toString();
        continue;
      }
      if (!response.ok) {
        await response.body?.cancel();
        return { ok: false, message: `pdf_url returned HTTP ${response.status}` };
      }
      const bytes = await readCapped(response, maxBytes);
      if (!bytes) return { ok: false, message: `The PDF at pdf_url is larger than ${maxBytes / 1024 / 1024} MB` };
      return { ok: true, bytes, finalUrl: checked.url };
    }
    return { ok: false, message: 'pdf_url redirected too many times' };
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'request failed';
    return { ok: false, message: `Could not download pdf_url: ${reason.slice(0, 200)}` };
  }
}
