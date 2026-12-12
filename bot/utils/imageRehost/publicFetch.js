/**
 * utils/imageRehost/publicFetch.js
 * SSRF public-address guard, manual redirect downloader, and image byte-signature
 * inspection for untrusted evidence URLs.
 */

import dns from 'node:dns';
import net from 'node:net';

// Multiadd rows can name any image host, so a stalled server must not hold
// the confirm flow open.
export const REHOST_DOWNLOAD_TIMEOUT_MS = 30_000;
const REHOST_MAX_REDIRECTS = 3;

// Multiadd rows carry member-typed URLs, so the download must not reach the
// bot's own network: loopback, private, link-local, shared (CGNAT),
// benchmark, multicast and reserved ranges. BlockList also matches
// IPv4-mapped IPv6 forms such as ::ffff:127.0.0.1. The IPv6 forms that embed
// or translate to an IPv4 address (IPv4-compatible, NAT64, 6to4, Teredo) and
// deprecated site-local addresses are refused whole.
const NON_PUBLIC_ADDRESSES = new net.BlockList();
for (const [prefix, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3],
]) NON_PUBLIC_ADDRESSES.addSubnet(prefix, bits, 'ipv4');
for (const [prefix, bits] of [
  ['::', 96], ['64:ff9b::', 96], ['64:ff9b:1::', 48], ['100::', 64], ['2001::', 32], ['2002::', 16],
  ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8],
]) NON_PUBLIC_ADDRESSES.addSubnet(prefix, bits, 'ipv6');

// A refusal can reach a channel through the multiadd summary, so a host that
// does not resolve gets the same text as an internal one; otherwise the reply
// would tell which internal names exist. The detail goes to the log only.
const NOT_PUBLIC = 'not a public address';

// Why a URL may not be downloaded, or '' when its host resolves only to
// public addresses. A name is resolved here and again by fetch, so a DNS
// answer that changes between the two lookups is not covered.
async function refuseNonPublicTarget(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return 'invalid URL';
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return `unsupported protocol ${parsed.protocol}`;
  const host = parsed.hostname.replace(/^\[(.*)\]$/, '$1');
  let addresses;
  try {
    addresses = net.isIP(host)
      ? [{ address: host, family: net.isIP(host) }]
      : await dns.promises.lookup(host, { all: true, verbatim: true });
  } catch (err) {
    console.warn(`[imageRehost] cannot resolve ${host}: ${err.code || err.message}`);
    return NOT_PUBLIC;
  }
  const blocked = addresses.some(({ address, family }) =>
    NON_PUBLIC_ADDRESSES.check(address, family === 6 ? 'ipv6' : 'ipv4'));
  if (!blocked) return '';
  console.warn(`[imageRehost] ${host} resolves to a non-public address`);
  return NOT_PUBLIC;
}

// Image types recognised by their first bytes, for a body served without a
// specific content type.
export const UNTYPED_CONTENT_TYPE = /^(?:(?:application|binary)\/octet-stream)?\s*(?:;|$)/i;
const IMAGE_SIGNATURES = Object.freeze([
  { ext: 'png', parts: [[0, '89504e470d0a1a0a']] },
  { ext: 'jpg', parts: [[0, 'ffd8ff']] },
  { ext: 'gif', parts: [[0, '47494638']] },
  { ext: 'webp', parts: [[0, '52494646'], [8, '57454250']] },
  // "BM" alone is common in text, so a bitmap also needs a known DIB header
  // size: the little-endian uint32 at offset 14.
  ...[12, 40, 52, 56, 64, 108, 124].map((size) => ({
    ext: 'bmp',
    parts: [[0, '424d'], [14, `${size.toString(16).padStart(2, '0')}000000`]],
  })),
  // ISO base media files carry their brand after `ftyp`; only image brands count.
  ...['avif', 'avis', 'heic', 'heix', 'mif1'].map((brand) => ({
    ext: brand.startsWith('avi') ? 'avif' : 'heic',
    parts: [[4, Buffer.from(`ftyp${brand}`).toString('hex')]],
  })),
]);

export function imageSignatureExtension(buffer) {
  const matches = ({ parts }) => parts.every(([offset, hex]) =>
    buffer.toString('hex', offset, offset + hex.length / 2) === hex);
  return IMAGE_SIGNATURES.find(matches)?.ext || '';
}

// Follow redirects by hand so every hop's target is checked before the request.
export async function fetchPublicUrl(url) {
  const signal = AbortSignal.timeout(REHOST_DOWNLOAD_TIMEOUT_MS);
  let target = url;
  for (let hop = 0; hop <= REHOST_MAX_REDIRECTS; hop++) {
    const refusal = await refuseNonPublicTarget(target);
    if (refusal) return { refusal };
    const response = await fetch(target, { redirect: 'manual', signal });
    const location = response.status >= 300 && response.status < 400 ? response.headers.get('location') : null;
    if (!location) return { response };
    await response.body?.cancel().catch(() => {});
    target = new URL(location, target).href;
  }
  return { refusal: `more than ${REHOST_MAX_REDIRECTS} redirects` };
}

// The last path segment when it names an image file, else the fallback.
export function imageFilenameFromUrl(url, fallback) {
  try {
    const lastSegment = new URL(url).pathname.split('/').pop() || '';
    return /\.(png|jpg|jpeg|webp|gif)$/i.test(lastSegment) ? lastSegment : fallback;
  } catch {
    return fallback;
  }
}
