import crypto from 'crypto';
import dns from 'dns/promises';
import net from 'net';

/**
 * Escapes HTML special characters to prevent XSS in server-rendered fragments.
 * @param {unknown} value
 * @returns {string}
 */
export function escapeHtml(value = '') {
  const map = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
    '/': '&#x2F;',
  };
  return String(value ?? '').replace(/[&<>"'/]/g, (ch) => map[ch]);
}

/**
 * Sanitizes redirect paths to prevent open-redirect vulnerabilities.
 * Only permits same-origin relative paths starting with a single '/'.
 * @param {unknown} rawNext
 * @param {string} [fallback='/admin']
 * @returns {string}
 */
export function sanitizeRedirectPath(rawNext, fallback = '/admin') {
  if (typeof rawNext !== 'string') return fallback;
  const trimmed = rawNext.trim();
  if (!trimmed || !trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.startsWith('/\\')) {
    return fallback;
  }
  if (/[\r\n\0]/.test(trimmed)) {
    return fallback;
  }
  return trimmed;
}

/**
 * Performs constant-time validation of an admin token against the configured ADMIN_TOKEN.
 * Fails closed if ADMIN_TOKEN is unset or empty.
 * @param {unknown} inputToken
 * @param {string} [expectedToken=process.env.ADMIN_TOKEN]
 * @returns {boolean}
 */
export function isValidAdminToken(inputToken, expectedToken = process.env.ADMIN_TOKEN) {
  if (typeof inputToken !== 'string' || typeof expectedToken !== 'string') {
    return false;
  }
  const actual = inputToken.trim();
  const expected = expectedToken.trim();
  if (!actual || !expected || expected.startsWith('#')) {
    return false;
  }
  const actualDigest = crypto.createHash('sha256').update(actual, 'utf8').digest();
  const expectedDigest = crypto.createHash('sha256').update(expected, 'utf8').digest();
  return crypto.timingSafeEqual(actualDigest, expectedDigest);
}

/**
 * Validates and normalizes a Firestore document identifier against path traversal.
 * @param {unknown} rawId
 * @returns {string|null}
 */
export function sanitizeFirestoreDocId(rawId) {
  if (typeof rawId !== 'string') return null;
  const trimmed = rawId.trim();
  if (!trimmed || trimmed.length > 128) return null;
  if (trimmed === '.' || trimmed === '..' || trimmed.includes('/') || trimmed.includes('\\')) {
    return null;
  }
  if (!/^[a-zA-Z0-9_-]+$/.test(trimmed)) {
    return null;
  }
  return trimmed;
}

/**
 * Validates that a URL uses http: or https: and returns its normalized href, or fallback.
 * Prevents javascript:, data:, or vbscript: XSS payloads.
 * @param {unknown} rawUrl
 * @param {string} [fallback='']
 * @returns {string}
 */
export function sanitizeHttpUrl(rawUrl, fallback = '') {
  if (typeof rawUrl !== 'string') return fallback;
  const trimmed = rawUrl.trim();
  if (!trimmed) return fallback;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return fallback;
    }
    return parsed.href;
  } catch {
    return fallback;
  }
}

/**
 * Checks whether an IPv4 or IPv6 address belongs to a private, loopback, link-local,
 * carrier-grade NAT, unspecified, or reserved range.
 * @param {string} ip
 * @returns {boolean}
 */
export function isPrivateOrReservedIp(ip) {
  if (typeof ip !== 'string' || !ip.trim()) return true;
  const cleaned = ip.trim().toLowerCase().split('%')[0];

  if (net.isIPv4(cleaned)) {
    const parts = cleaned.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b] = parts;
    if (a === 0) return true; // 0.0.0.0/8 unspecified
    if (a === 10) return true; // 10.0.0.0/8 RFC1918
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 RFC1918
    if (a === 192 && b === 0 && parts[2] === 0) return true; // 192.0.0.0/24
    if (a === 192 && b === 0 && parts[2] === 2) return true; // TEST-NET-1
    if (a === 192 && b === 168) return true; // 192.168.0.0/16 RFC1918
    if (a === 198 && (b === 18 || b === 19)) return true; // Benchmarking
    if (a === 198 && b === 51 && parts[2] === 100) return true; // TEST-NET-2
    if (a === 203 && b === 0 && parts[2] === 113) return true; // TEST-NET-3
    if (a >= 224) return true; // Multicast & reserved
    return false;
  }

  if (net.isIPv6(cleaned)) {
    if (cleaned === '::' || cleaned === '::1') return true;
    if (cleaned.startsWith('fc') || cleaned.startsWith('fd')) return true; // ULA fc00::/7
    if (cleaned.startsWith('fe8') || cleaned.startsWith('fe9') || cleaned.startsWith('fea') || cleaned.startsWith('feb')) {
      return true; // Link-local fe80::/10
    }
    if (cleaned.startsWith('ff')) return true; // Multicast
    if (cleaned.startsWith('::ffff:')) {
      const mapped = cleaned.slice('::ffff:'.length);
      if (net.isIPv4(mapped)) {
        return isPrivateOrReservedIp(mapped);
      }
      return true;
    }
    return false;
  }

  return true;
}

const TRUSTED_PORTAL_HOST_PATTERNS = [
  /\.gov\.in$/i,
  /\.nic\.in$/i,
  /^apsacs\.in$/i,
  /^(?:[a-z0-9-]+\.)?nikshay\.in$/i,
];

/**
 * Checks if a hostname is either in the scheme catalog allowlist or a trusted Indian govt domain.
 * @param {string} hostname
 * @param {Set<string>} [allowedHosts]
 * @returns {boolean}
 */
export function isAllowedPortalHostname(hostname, allowedHosts = new Set()) {
  const host = (hostname || '').toLowerCase().replace(/\.$/, '');
  if (!host || !host.includes('.')) return false;
  if (net.isIP(host)) return false;
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.localhost')) {
    return false;
  }
  if (allowedHosts && allowedHosts.has(host)) {
    return true;
  }
  return TRUSTED_PORTAL_HOST_PATTERNS.some((pattern) => pattern.test(host));
}

/**
 * Validates an external portal URL against SSRF vectors (protocol, port, allowlist, DNS public IP).
 * @param {string} rawUrl
 * @param {{ allowedHosts?: Set<string>, lookup?: Function }} [options]
 * @returns {Promise<{ ok: boolean, url?: URL, reason?: string }>}
 */
export async function validateExternalPortalUrl(rawUrl, options = {}) {
  const { allowedHosts = new Set(), lookup = dns.lookup } = options;

  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return { ok: false, reason: 'Invalid or missing URL parameter' };
  }

  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { ok: false, reason: 'Invalid URL format' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, reason: 'Invalid protocol' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, reason: 'Credentials in URL are not allowed' };
  }
  if (parsed.port && parsed.port !== '80' && parsed.port !== '443') {
    return { ok: false, reason: 'Non-standard port is not allowed' };
  }

  const hostname = parsed.hostname.toLowerCase();
  if (!isAllowedPortalHostname(hostname, allowedHosts)) {
    return { ok: false, reason: 'Target host is not an allowlisted official portal domain' };
  }

  try {
    const resolved = await lookup(hostname, { all: true });
    if (!Array.isArray(resolved) || resolved.length === 0) {
      return { ok: false, reason: 'Could not resolve target host' };
    }
    for (const entry of resolved) {
      if (isPrivateOrReservedIp(entry.address)) {
        return { ok: false, reason: 'Private or reserved IP targets are blocked' };
      }
    }
  } catch {
    return { ok: false, reason: 'Failed to resolve target host' };
  }

  return { ok: true, url: parsed };
}

const MIME_TO_EXTENSIONS = {
  'application/pdf': ['.pdf'],
  'image/jpeg': ['.jpg', '.jpeg'],
  'image/png': ['.png'],
  'image/webp': ['.webp'],
  'image/tiff': ['.tif', '.tiff'],
  'image/bmp': ['.bmp'],
};

/**
 * Checks whether MIME type and file extension are both allowed and consistent.
 * @param {string} mimetype
 * @param {string} originalname
 * @returns {boolean}
 */
export function isAllowedUploadType(mimetype = '', originalname = '') {
  const normalizedMime = String(mimetype).toLowerCase().trim();
  const allowedExts = MIME_TO_EXTENSIONS[normalizedMime];
  if (!allowedExts) return false;
  const lowerName = String(originalname).toLowerCase().trim();
  return allowedExts.some((ext) => lowerName.endsWith(ext));
}

/**
 * Validates file buffer magic bytes against expected MIME type.
 * @param {Buffer} buffer
 * @param {string} mimetype
 * @returns {boolean}
 */
export function validateUploadMagicBytes(buffer, mimetype = '') {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) return false;
  const mime = String(mimetype).toLowerCase().trim();

  if (mime === 'application/pdf') {
    return buffer.subarray(0, 5).toString('ascii') === '%PDF-';
  }
  if (mime === 'image/png') {
    return buffer.length >= 8 &&
      buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47 &&
      buffer[4] === 0x0d && buffer[5] === 0x0a && buffer[6] === 0x1a && buffer[7] === 0x0a;
  }
  if (mime === 'image/jpeg') {
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (mime === 'image/webp') {
    return buffer.length >= 12 &&
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP';
  }
  if (mime === 'image/bmp') {
    return buffer[0] === 0x42 && buffer[1] === 0x4d;
  }
  if (mime === 'image/tiff') {
    const isLE = buffer[0] === 0x49 && buffer[1] === 0x49 && buffer[2] === 0x2a && buffer[3] === 0x00;
    const isBE = buffer[0] === 0x4d && buffer[1] === 0x4d && buffer[2] === 0x00 && buffer[3] === 0x2a;
    return isLE || isBE;
  }
  return false;
}

const ALLOWED_TTS_VOICES = new Set([
  'te-IN-ShrutiNeural',
  'te-IN-MohanNeural',
  'en-IN-NeerjaNeural',
  'en-IN-PrabhatNeural',
]);

/**
 * Validates requested Edge-TTS voice against an allowlist.
 * @param {unknown} voice
 * @returns {string|undefined}
 */
export function sanitizeTtsVoice(voice) {
  if (typeof voice !== 'string') return undefined;
  const trimmed = voice.trim();
  return ALLOWED_TTS_VOICES.has(trimmed) ? trimmed : undefined;
}
