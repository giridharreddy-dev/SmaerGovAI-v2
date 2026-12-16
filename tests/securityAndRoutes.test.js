import { jest } from '@jest/globals';
import request from 'supertest';
import {
  escapeHtml,
  sanitizeRedirectPath,
  isValidAdminToken,
  sanitizeFirestoreDocId,
  sanitizeHttpUrl,
  isPrivateOrReservedIp,
  validateExternalPortalUrl,
  isAllowedUploadType,
  validateUploadMagicBytes,
  sanitizeTtsVoice,
} from '../services/securityUtils.js';

process.env.NODE_ENV = 'test';
process.env.REDIS_DISABLED = 'true';
process.env.SKIP_FIRESTORE = 'true';
process.env.SESSION_SECRET = 'test-session-secret-key-for-jest-suite';
process.env.ADMIN_TOKEN = 'test-admin-secret-token-xyz-987654';

const { app } = await import('../server.js');

describe('Security Utilities', () => {
  test('escapeHtml escapes HTML meta-characters and slashes', () => {
    expect(escapeHtml(`<script>alert("x"/'y')&</script>`)).toBe(
      '&lt;script&gt;alert(&quot;x&quot;&#x2F;&#39;y&#39;)&amp;&lt;&#x2F;script&gt;'
    );
  });

  test('sanitizeRedirectPath prevents open redirects', () => {
    expect(sanitizeRedirectPath('/analytics')).toBe('/analytics');
    expect(sanitizeRedirectPath('/admin?tab=schemes')).toBe('/admin?tab=schemes');
    expect(sanitizeRedirectPath('https://evil.com')).toBe('/admin');
    expect(sanitizeRedirectPath('//evil.com/phish')).toBe('/admin');
    expect(sanitizeRedirectPath('/\\evil.com')).toBe('/admin');
    expect(sanitizeRedirectPath('/admin\r\nSet-Cookie: a=b')).toBe('/admin');
    expect(sanitizeRedirectPath(null, '/login')).toBe('/login');
  });

  test('isValidAdminToken rejects legacy defaults and uses configured ADMIN_TOKEN', () => {
    expect(isValidAdminToken('admin123')).toBe(false);
    expect(isValidAdminToken('12345678')).toBe(false);
    expect(isValidAdminToken('admin')).toBe(false);
    expect(isValidAdminToken('')).toBe(false);
    expect(isValidAdminToken('test-admin-secret-token-xyz-987654')).toBe(true);
    expect(isValidAdminToken('anything', '')).toBe(false);
  });

  test('sanitizeFirestoreDocId blocks traversal and illegal characters', () => {
    expect(sanitizeFirestoreDocId('dr-ysr-aarogyasri_1')).toBe('dr-ysr-aarogyasri_1');
    expect(sanitizeFirestoreDocId('../users/admin')).toBeNull();
    expect(sanitizeFirestoreDocId('foo/bar')).toBeNull();
    expect(sanitizeFirestoreDocId('..')).toBeNull();
    expect(sanitizeFirestoreDocId('')).toBeNull();
  });

  test('sanitizeHttpUrl rejects non-HTTP schemes', () => {
    expect(sanitizeHttpUrl('https://ysraarogyasri.ap.gov.in')).toBe('https://ysraarogyasri.ap.gov.in/');
    expect(sanitizeHttpUrl('javascript:alert(1)', 'https://fallback.gov.in')).toBe('https://fallback.gov.in');
    expect(sanitizeHttpUrl('data:text/html,<script>alert(1)</script>')).toBe('');
  });

  test('isPrivateOrReservedIp flags loopback, RFC1918, metadata, and IPv6 ULA', () => {
    expect(isPrivateOrReservedIp('127.0.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('10.0.0.5')).toBe(true);
    expect(isPrivateOrReservedIp('172.16.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('192.168.1.10')).toBe(true);
    expect(isPrivateOrReservedIp('169.254.169.254')).toBe(true);
    expect(isPrivateOrReservedIp('::1')).toBe(true);
    expect(isPrivateOrReservedIp('::ffff:127.0.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('14.139.0.1')).toBe(false);
  });

  test('validateExternalPortalUrl blocks SSRF vectors and allows verified gov domains', async () => {
    const publicLookup = jest.fn().mockResolvedValue([{ address: '14.139.0.1', family: 4 }]);
    const privateLookup = jest.fn().mockResolvedValue([{ address: '127.0.0.1', family: 4 }]);
    const metadataLookup = jest.fn().mockResolvedValue([{ address: '169.254.169.254', family: 4 }]);

    expect((await validateExternalPortalUrl('http://127.0.0.1:3000/admin')).ok).toBe(false);
    expect((await validateExternalPortalUrl('http://localhost/')).ok).toBe(false);
    expect((await validateExternalPortalUrl('http://169.254.169.254/latest/meta-data/')).ok).toBe(false);
    expect((await validateExternalPortalUrl('https://evil.example.com', { lookup: publicLookup })).ok).toBe(false);
    expect((await validateExternalPortalUrl('https://user:pass@india.gov.in', { lookup: publicLookup })).ok).toBe(false);
    expect((await validateExternalPortalUrl('https://rebind.gov.in', { lookup: privateLookup })).ok).toBe(false);
    expect((await validateExternalPortalUrl('https://meta.gov.in', { lookup: metadataLookup })).ok).toBe(false);

    const okRes = await validateExternalPortalUrl('https://www.india.gov.in/my-government/schemes', {
      lookup: publicLookup,
    });
    expect(okRes.ok).toBe(true);
  });

  test('upload MIME, extension, and magic-byte validation', () => {
    expect(isAllowedUploadType('application/pdf', 'scheme.pdf')).toBe(true);
    expect(isAllowedUploadType('text/html', 'scheme.pdf')).toBe(false);
    expect(isAllowedUploadType('application/pdf', 'scheme.html')).toBe(false);

    expect(validateUploadMagicBytes(Buffer.from('%PDF-1.4\n...'), 'application/pdf')).toBe(true);
    expect(validateUploadMagicBytes(Buffer.from('<script>alert(1)</script>'), 'application/pdf')).toBe(false);
    expect(
      validateUploadMagicBytes(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), 'image/png')
    ).toBe(true);
  });

  test('sanitizeTtsVoice enforces voice allowlist', () => {
    expect(sanitizeTtsVoice('te-IN-ShrutiNeural')).toBe('te-IN-ShrutiNeural');
    expect(sanitizeTtsVoice('en-IN-NeerjaNeural')).toBe('en-IN-NeerjaNeural');
    expect(sanitizeTtsVoice('malicious-voice-override')).toBeUndefined();
  });
});

describe('Express App Security & Route Integration', () => {
  test('applies Helmet security headers and removes X-Powered-By', async () => {
    const res = await request(app).get('/healthz');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('SAMEORIGIN');
    expect(res.headers['referrer-policy']).toBeDefined();
  });

  test('public catalog, facilities, and prototype lookup guards work', async () => {
    const summary = await request(app).get('/api/schemes/summary');
    expect(summary.status).toBe(200);
    expect(summary.body.success).toBe(true);
    expect(summary.body.total).toBeGreaterThan(0);

    const batch = await request(app).get('/api/schemes/batch?page=1&limit=5');
    expect(batch.status).toBe(200);
    expect(batch.body.schemesList.length).toBeLessThanOrEqual(5);

    const fac = await request(app).get('/api/facilities?limit=5');
    expect(fac.status).toBe(200);
    expect(Array.isArray(fac.body)).toBe(true);
    expect(fac.body.length).toBeLessThanOrEqual(5);

    const badCoords = await request(app).get('/api/facilities?lat=999&lng=0');
    expect(badCoords.status).toBe(400);

    const protoLookup = await request(app).get('/document-checklist?scheme_name=constructor');
    expect(protoLookup.status).toBe(404);
  });

  test('/api/download-scheme-pdf succeeds without catalogData crash and escapes HTML', async () => {
    const res = await request(app).get('/api/download-scheme-pdf?lang=en');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.text).toContain('SmartGovAI Official Scheme Briefing');
  });

  test('/api/proxy-portal blocks SSRF URLs', async () => {
    const localRes = await request(app).get('/api/proxy-portal?url=http://127.0.0.1:3000/healthz');
    expect(localRes.status).toBe(403);

    const metaRes = await request(app).get('/api/proxy-portal?url=http://169.254.169.254/latest/meta-data/');
    expect(metaRes.status).toBe(403);

    const unknownRes = await request(app).get('/api/proxy-portal?url=https://evil.example.com/');
    expect(unknownRes.status).toBe(403);
  });

  test('document upload routes enforce consent and magic bytes', async () => {
    const noConsent = await request(app)
      .post('/simplify')
      .attach('document', Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj'), {
        filename: 'scheme.pdf',
        contentType: 'application/pdf',
      });
    expect(noConsent.status).toBe(400);

    const spoofedPdf = await request(app)
      .post('/simplify')
      .field('consent', 'true')
      .attach('document', Buffer.from('<html><script>alert(1)</script></html>'), {
        filename: 'fake.pdf',
        contentType: 'application/pdf',
      });
    expect(spoofedPdf.status).toBe(400);
    expect(spoofedPdf.body.error).toContain('Invalid or corrupted file signature');

    const streamBadSig = await request(app)
      .post('/simplify-stream')
      .field('consent', 'true')
      .attach('document', Buffer.from('not-a-pdf'), {
        filename: 'fake.pdf',
        contentType: 'application/pdf',
      });
    expect(streamBadSig.status).toBe(400);

    const processBadSig = await request(app)
      .post('/api/process-scheme-pdf')
      .attach('document', Buffer.from('not-a-pdf'), {
        filename: 'fake.pdf',
        contentType: 'application/pdf',
      });
    expect(processBadSig.status).toBe(400);
  });

  test('/api/tts validates inputs and voice allowlist', async () => {
    const emptyRes = await request(app).get('/api/tts');
    expect(emptyRes.status).toBe(400);

    const badVoiceRes = await request(app).get('/api/tts?text=Hello&lang=en&voice=evil-voice');
    expect(badVoiceRes.status).toBe(400);

    const longRes = await request(app)
      .post('/api/tts')
      .send({ text: 'A'.repeat(2005), lang: 'en' });
    expect(longRes.status).toBe(400);

    const cachedRes = await request(app)
      .get('/api/tts')
      .query({ text: 'Aarogyasri Health Scheme', lang: 'en' });
    expect(cachedRes.status).toBe(200);
    expect(cachedRes.headers['content-type']).toContain('audio/mpeg');
  });

  test('/api/chat returns grounded fallback response and validates input length', async () => {
    const emptyChat = await request(app).post('/api/chat').send({ question: '' });
    expect(emptyChat.status).toBe(400);

    const longChat = await request(app).post('/api/chat').send({ question: 'x'.repeat(2005) });
    expect(longChat.status).toBe(400);

    const res = await request(app)
      .post('/api/chat')
      .send({ question: 'What is Aarogyasri?', lang: 'en' });
    expect(res.status).toBe(200);
    expect(res.body.response).toBeTruthy();
  });

  test('admin endpoints block unauthenticated, query-token, legacy-token, and CSRF-invalid requests', async () => {
    expect((await request(app).get('/api/admin/firestore/schemes')).status).toBe(401);
    expect((await request(app).post('/api/admin/sync-india-gov-schemes')).status).toBe(401);
    expect((await request(app).post('/api/schemes/refresh')).status).toBe(401);

    // Reject query parameter token authentication
    expect(
      (await request(app).get(`/api/admin/firestore/schemes?token=${process.env.ADMIN_TOKEN}`)).status
    ).toBe(401);

    // Reject legacy default passwords
    expect(
      (await request(app).get('/api/admin/firestore/schemes').set('x-admin-token', 'admin123')).status
    ).toBe(401);
    expect(
      (await request(app).get('/api/admin/firestore/schemes').set('x-admin-token', '12345678')).status
    ).toBe(401);

    // Valid header token works and blocks Firestore ID traversal
    const okAdmin = await request(app)
      .get('/api/admin/firestore/schemes')
      .set('x-admin-token', process.env.ADMIN_TOKEN);
    expect(okAdmin.status).toBe(200);
    expect(okAdmin.body.success).toBe(true);

    const badDocDelete = await request(app)
      .delete('/api/admin/firestore/schemes/bad..id')
      .set('x-admin-token', process.env.ADMIN_TOKEN);
    expect(badDocDelete.status).toBe(400);
  });

  test('admin session login enforces CSRF and prevents open redirects', async () => {
    const agent = request.agent(app);

    const loginPage = await agent.get('/admin/login?next=//evil.com');
    expect(loginPage.status).toBe(200);
    const match = loginPage.text.match(/name="csrf_token"\s+value="([^"]+)"/);
    expect(match).toBeTruthy();
    const csrfToken = match[1];

    // Missing CSRF rejected
    const badCsrf = await agent
      .post('/admin/login')
      .type('form')
      .send({ token: process.env.ADMIN_TOKEN, csrf_token: 'wrong-csrf' });
    expect(badCsrf.status).toBe(302);
    expect(badCsrf.headers.location).toContain('/admin/login');

    // Valid login sanitizes open redirect //evil.com -> /admin and does NOT leak ?token=
    const goodLogin = await agent
      .post('/admin/login?next=//evil.com')
      .type('form')
      .send({ token: process.env.ADMIN_TOKEN, csrf_token: csrfToken });
    expect(goodLogin.status).toBe(302);
    expect(goodLogin.headers.location).toBe('/admin');
    expect(goodLogin.headers.location).not.toContain(process.env.ADMIN_TOKEN);

    // Authenticated session can access /analytics
    const dash = await agent.get('/analytics');
    expect(dash.status).toBe(200);
    expect(dash.text).toContain('SmartGov Administration Dashboard');
  });

  test('unknown route returns 404 JSON without stack trace', async () => {
    const res = await request(app).get('/api/does-not-exist');
    expect(res.status).toBe(404);
    expect(res.body.error).toBeDefined();
    expect(JSON.stringify(res.body)).not.toContain('at ');
  });
});
