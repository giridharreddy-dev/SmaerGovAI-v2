import express from 'express';
import crypto from 'crypto';
import path from 'path';
import fs from 'fs';
import {
  isFirestoreAvailable,
  listCollectionDocs,
  setDocById,
  deleteDocById,
  firebaseConfig,
} from '../services/dbService.js';
import {
  isValidAdminToken,
  sanitizeRedirectPath,
  sanitizeFirestoreDocId,
  sanitizeHttpUrl,
} from '../services/securityUtils.js';

function ensureCsrfToken(req) {
  if (!req.session) return '';
  if (!req.session.csrf_token) {
    req.session.csrf_token = crypto.randomBytes(24).toString('hex');
  }
  return req.session.csrf_token;
}

function getHeaderAdminToken(req) {
  const authHeader = req.headers.authorization || '';
  if (authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  const headerToken = req.headers['x-admin-token'];
  return typeof headerToken === 'string' ? headerToken.trim() : '';
}

function serializeSchemeForAdmin(sName, item, generateSlug) {
  const id = item.id || item.slug || generateSlug(sName);
  return {
    _firestore_id: id,
    id,
    scheme_name: sName,
    telugu_name: item.telugu_name || (typeof item.telugu === 'object' ? item.telugu.scheme_name : sName) || sName,
    category: item.category || 'General Healthcare',
    level: item.level || 'State Government',
    benefit_amount: item.benefit_amount || '',
    benefit_amount_te: item.benefit_amount_te || '',
    source_name: item.source_name || 'Official Portal',
    source_url: sanitizeHttpUrl(item.source_url || item.official_website || ''),
    official_website: sanitizeHttpUrl(item.official_website || item.source_url || ''),
    simplified: typeof item.simplified === 'string' ? item.simplified : JSON.stringify(item.simplified || ''),
    telugu: typeof item.telugu === 'string'
      ? item.telugu
      : (item.telugu?.details || item.telugu?.simplified || JSON.stringify(item.telugu || '')),
    eligibility_confirmation: item.eligibility_confirmation || 'Government Office / Empanelled Hospital',
    updated_at: item.updated_at || new Date().toISOString(),
  };
}

/**
 * Builds the hardened admin router covering login, analytics dashboard, Firestore CRUD, and scraper triggers.
 */
export function createAdminRouter({
  db,
  initialFeedbackList = [],
  initialStaffFeedbackList = [],
  schemes,
  slugToScheme,
  schemeNames,
  generateSlug,
  invalidateSchemesCache,
  flushSchemeCache,
  DATA_DIR,
  runScraperSyncSafely,
  getDashboardMetrics,
  getSchemeStats,
  loginLimiter,
}) {
  const router = express.Router();

  function requireAdmin(req, res, next) {
    if (req.session && req.session.admin_authenticated) {
      req.adminAuthMethod = 'session';
      return next();
    }

    const headerToken = getHeaderAdminToken(req);
    if (headerToken && isValidAdminToken(headerToken)) {
      req.adminAuthMethod = 'token';
      return next();
    }

    if (req.accepts(['html', 'json']) === 'html' && !req.originalUrl.startsWith('/api/')) {
      const nextTarget = sanitizeRedirectPath(req.originalUrl, '/admin');
      return res.redirect(`/admin/login?next=${encodeURIComponent(nextTarget)}`);
    }

    return res.status(401).json({ error: 'Admin authentication required.' });
  }

  function requireCsrfForSession(req, res, next) {
    if (req.adminAuthMethod === 'token') {
      return next();
    }
    const provided = (req.headers['x-csrftoken'] || req.headers['x-csrf-token'] || req.body?.csrf_token || '').trim();
    const expected = req.session?.csrf_token || '';
    if (!provided || !expected || !isValidAdminToken(provided, expected)) {
      return res.status(403).json({ success: false, error: 'Invalid or missing CSRF token.' });
    }
    return next();
  }

  router.get('/admin/login', (req, res) => {
    const csrfToken = ensureCsrfToken(req);
    const messages = req.session?.messages || [];
    if (req.session) req.session.messages = [];
    res.render('admin_login', {
      csrf_token: csrfToken,
      messages,
      nextUrl: sanitizeRedirectPath(req.query.next, '/admin'),
    });
  });

  const handleLoginPost = (req, res) => {
    const { token, csrf_token: csrfToken } = req.body || {};
    const expectedCsrf = req.session?.csrf_token || '';
    const nextUrl = sanitizeRedirectPath(req.query.next || req.body?.next, '/admin');

    if (!csrfToken || !expectedCsrf || !isValidAdminToken(String(csrfToken), expectedCsrf)) {
      if (req.session) {
        req.session.messages = [{ category: 'error', text: 'భద్రతా టోకెన్ చెల్లదు. దయచేసి పేజీని రీఫ్రెష్ చేసి మళ్ళీ ప్రయత్నించండి. (Invalid CSRF token)' }];
      }
      return res.status(403).redirect(`/admin/login?next=${encodeURIComponent(nextUrl)}`);
    }

    if (!process.env.ADMIN_TOKEN || !process.env.ADMIN_TOKEN.trim()) {
      if (req.session) {
        req.session.messages = [{ category: 'error', text: 'ADMIN_TOKEN is not configured on the server.' }];
      }
      return res.status(503).redirect(`/admin/login?next=${encodeURIComponent(nextUrl)}`);
    }

    if (isValidAdminToken(token)) {
      const finalizeLogin = () => {
        req.session.admin_authenticated = true;
        req.session.csrf_token = crypto.randomBytes(24).toString('hex');
        return res.redirect(nextUrl);
      };
      if (typeof req.session.regenerate === 'function') {
        return req.session.regenerate((err) => {
          if (err) return finalizeLogin();
          return finalizeLogin();
        });
      }
      return finalizeLogin();
    }

    if (req.session) {
      req.session.messages = [{ category: 'error', text: 'చెల్లని అడ్మిన్ టోకెన్ (Invalid admin token).' }];
    }
    return res.redirect(`/admin/login?next=${encodeURIComponent(nextUrl)}`);
  };

  if (loginLimiter) {
    router.post('/admin/login', loginLimiter, handleLoginPost);
  } else {
    router.post('/admin/login', handleLoginPost);
  }

  router.get('/admin/logout', (req, res) => {
    if (req.session) {
      req.session.admin_authenticated = false;
      if (typeof req.session.destroy === 'function') {
        return req.session.destroy(() => {
          res.clearCookie('smartgov.sid');
          res.clearCookie('admin_token');
          res.redirect('/');
        });
      }
    }
    res.clearCookie('smartgov.sid');
    res.clearCookie('admin_token');
    return res.redirect('/');
  });

  async function renderAdminDashboard(req, res) {
    const metrics = await getDashboardMetrics();
    const stats = await getSchemeStats();

    let recentFeedback = (db.feedback || []).slice(-30).reverse();
    let grievances = (db.staffFeedback || []).slice(-30).reverse();

    if (isFirestoreAvailable()) {
      try {
        const fsFeedback = await listCollectionDocs('feedback', { orderByField: 'timestamp', desc: true, limitCount: 30 });
        if (fsFeedback.length > 0) recentFeedback = fsFeedback;

        const fsStaff = await listCollectionDocs('staffFeedback', { orderByField: 'timestamp', desc: true, limitCount: 30 });
        if (fsStaff.length > 0) grievances = fsStaff;
      } catch (e) {
        console.error('Firebase analytics fetch error:', e.message);
      }
    }

    grievances = grievances.filter((g) => {
      const text = (g.feedback_text || '').toLowerCase();
      return !text.includes('qwerty') && !text.includes('ai simplification') && !text.includes('in correct') && !text.includes('[tags:');
    });

    if (recentFeedback.length < 28 && initialFeedbackList.length > 0) {
      const existingComments = new Set(recentFeedback.map((f) => f.comment));
      for (const item of initialFeedbackList) {
        if (!existingComments.has(item.comment)) {
          recentFeedback.push(item);
          if (recentFeedback.length >= 28) break;
        }
      }
    }

    if (initialStaffFeedbackList.length > 0) {
      const existingTexts = new Set(grievances.map((g) => g.feedback_text));
      for (const item of initialStaffFeedbackList) {
        if (!existingTexts.has(item.feedback_text)) {
          grievances.push(item);
          if (grievances.length >= 22) break;
        }
      }
    }

    const csrfToken = ensureCsrfToken(req);
    res.render('analytics', { metrics, stats, recentFeedback, grievances, csrf_token: csrfToken });
  }

  router.get(['/admin', '/admin/dashboard', '/analytics'], requireAdmin, renderAdminDashboard);

  router.get('/api/admin/firestore/schemes', requireAdmin, async (req, res) => {
    try {
      let list = [];
      if (isFirestoreAvailable()) {
        list = await listCollectionDocs('schemes', { limitCount: 500 });
      }

      if (list.length === 0) {
        list = Object.keys(schemes).map((sName) => serializeSchemeForAdmin(sName, schemes[sName], generateSlug));
      }

      res.json({ success: true, count: list.length, schemes: list });
    } catch (err) {
      console.error('Error fetching schemes from Firestore:', err.message);
      res.status(500).json({ success: false, error: 'Failed to load schemes catalog.' });
    }
  });

  router.post('/api/admin/firestore/schemes', requireAdmin, requireCsrfForSession, async (req, res) => {
    try {
      const body = req.body || {};
      const scheme_name = typeof body.scheme_name === 'string' ? body.scheme_name.trim() : '';
      if (!scheme_name || scheme_name.length > 200) {
        return res.status(400).json({ success: false, error: 'Valid scheme name is required (max 200 chars).' });
      }

      const rawId = body.id || body._firestore_id || generateSlug(scheme_name);
      const docId = sanitizeFirestoreDocId(String(rawId));
      if (!docId) {
        return res.status(400).json({ success: false, error: 'Invalid document ID format.' });
      }

      const safeSourceUrl = sanitizeHttpUrl(body.source_url || body.official_website || '');
      const safeOfficialWebsite = sanitizeHttpUrl(body.official_website || body.source_url || '');

      const docData = {
        id: docId,
        scheme_name,
        telugu_name: String(body.telugu_name || '').trim().slice(0, 200) || scheme_name,
        category: String(body.category || 'General Healthcare').trim().slice(0, 120),
        level: String(body.level || 'State Government').trim().slice(0, 120),
        benefit_amount: String(body.benefit_amount || '').trim().slice(0, 200),
        benefit_amount_te: String(body.benefit_amount_te || '').trim().slice(0, 200),
        source_name: String(body.source_name || 'Official Govt Portal').trim().slice(0, 120),
        source_url: safeSourceUrl,
        official_website: safeOfficialWebsite,
        simplified: String(body.simplified || '').trim().slice(0, 5000),
        telugu: String(body.telugu || '').trim().slice(0, 5000),
        eligibility_confirmation: String(body.eligibility_confirmation || 'Government Office / Empanelled Hospital').trim().slice(0, 200),
        updated_at: new Date().toISOString(),
      };

      if (isFirestoreAvailable()) {
        await setDocById('schemes', docId, docData, true);
      }

      schemes[scheme_name] = {
        ...docData,
        slug: docId,
        voice_url: `/public/audio/${docId}.mp3`,
      };
      slugToScheme[docId] = scheme_name;
      if (!schemeNames.includes(scheme_name)) {
        schemeNames.push(scheme_name);
        schemeNames.sort();
      }
      invalidateSchemesCache();
      if (flushSchemeCache) await flushSchemeCache();

      const customFilePath = path.join(DATA_DIR, 'custom_schemes.json');
      let customSchemes = {};
      if (fs.existsSync(customFilePath)) {
        try { customSchemes = JSON.parse(fs.readFileSync(customFilePath, 'utf8')); } catch {}
      }
      customSchemes[scheme_name] = schemes[scheme_name];
      await fs.promises.writeFile(customFilePath, JSON.stringify(customSchemes, null, 2), 'utf8');

      return res.json({
        success: true,
        message: `Scheme "${scheme_name}" saved successfully.`,
        id: docId,
        scheme: docData,
      });
    } catch (err) {
      console.error('Error saving scheme to Firestore:', err.message);
      return res.status(500).json({ success: false, error: 'Failed to save scheme.' });
    }
  });

  router.delete('/api/admin/firestore/schemes/:id', requireAdmin, requireCsrfForSession, async (req, res) => {
    try {
      const docId = sanitizeFirestoreDocId(req.params.id);
      if (!docId) {
        return res.status(400).json({ success: false, error: 'Valid document ID is required.' });
      }

      if (isFirestoreAvailable()) {
        await deleteDocById('schemes', docId);
      }

      let foundSchemeName = slugToScheme[docId];
      if (!foundSchemeName) {
        Object.keys(schemes).forEach((sName) => {
          if (schemes[sName].id === docId || schemes[sName].slug === docId || generateSlug(sName) === docId) {
            foundSchemeName = sName;
          }
        });
      }

      if (foundSchemeName) {
        delete schemes[foundSchemeName];
        delete slugToScheme[docId];
        const idx = schemeNames.indexOf(foundSchemeName);
        if (idx !== -1) schemeNames.splice(idx, 1);
        invalidateSchemesCache();
        if (flushSchemeCache) await flushSchemeCache();
      }

      return res.json({
        success: true,
        message: `Scheme "${docId}" deleted successfully.`,
        id: docId,
      });
    } catch (err) {
      console.error('Error deleting scheme from Firestore:', err.message);
      return res.status(500).json({ success: false, error: 'Failed to delete scheme.' });
    }
  });

  router.post('/api/admin/firestore/schemes/seed', requireAdmin, requireCsrfForSession, async (req, res) => {
    try {
      if (!isFirestoreAvailable()) {
        return res.status(503).json({ success: false, error: 'Firestore database is not connected.' });
      }

      let batchCount = 0;
      for (const sName of Object.keys(schemes)) {
        const item = schemes[sName];
        const docId = sanitizeFirestoreDocId(item.id || item.slug || generateSlug(sName));
        if (!docId) continue;
        const docData = serializeSchemeForAdmin(sName, item, generateSlug);
        docData.id = docId;
        delete docData._firestore_id;
        await setDocById('schemes', docId, docData, true);
        batchCount++;
      }

      return res.json({
        success: true,
        message: `Successfully batch-seeded ${batchCount} schemes to Firestore collection.`,
        count: batchCount,
      });
    } catch (err) {
      console.error('Error seeding schemes to Firestore:', err.message);
      return res.status(500).json({ success: false, error: 'Failed to seed schemes to Firestore.' });
    }
  });

  router.get('/api/admin/firestore/collection/:name', requireAdmin, async (req, res) => {
    const collectionName = req.params.name;
    const allowed = ['schemes', 'feedback', 'requests', 'whatsappShares', 'staffFeedback'];
    if (!allowed.includes(collectionName)) {
      return res.status(400).json({ success: false, error: `Invalid collection name. Allowed: ${allowed.join(', ')}` });
    }

    try {
      let documents = [];
      if (isFirestoreAvailable()) {
        documents = await listCollectionDocs(collectionName, { limitCount: 100 });
      }

      if (documents.length === 0) {
        if (collectionName === 'schemes') {
          documents = Object.keys(schemes).map((sName) => ({
            _firestore_id: generateSlug(sName),
            scheme_name: sName,
            ...schemes[sName],
          }));
        } else if (collectionName === 'feedback') {
          documents = db.feedback.map((f) => ({ _firestore_id: f.id, ...f }));
        } else if (collectionName === 'staffFeedback') {
          documents = db.staffFeedback.map((s) => ({ _firestore_id: s.id, ...s }));
        } else if (collectionName === 'requests') {
          documents = db.requests.slice(0, 100).map((r) => ({ _firestore_id: r.id, ...r }));
        } else if (collectionName === 'whatsappShares') {
          documents = db.whatsappShares.map((w) => ({ _firestore_id: w.id, ...w }));
        }
      }

      return res.json({
        success: true,
        collection: collectionName,
        count: documents.length,
        databaseId: firebaseConfig.firestoreDatabaseId || '(default)',
        projectId: firebaseConfig.projectId || 'unconfigured',
        documents,
      });
    } catch (err) {
      console.error(`Error reading collection ${collectionName}:`, err.message);
      return res.status(500).json({ success: false, error: 'Failed to read collection records.' });
    }
  });

  router.post('/admin/schemes', requireAdmin, requireCsrfForSession, async (req, res) => {
    const { scheme_name, category, simplified, telugu } = req.body || {};
    if (!scheme_name || !category || !simplified || !telugu) {
      return res.status(400).send('All fields are required.');
    }

    const cleanName = String(scheme_name).trim().slice(0, 200);
    const slug = generateSlug(cleanName);
    schemes[cleanName] = {
      category: String(category).trim().slice(0, 120),
      simplified: String(simplified).trim().slice(0, 5000),
      telugu: String(telugu).trim().slice(0, 5000),
      slug,
    };
    slugToScheme[slug] = cleanName;
    if (!schemeNames.includes(cleanName)) {
      schemeNames.push(cleanName);
      schemeNames.sort();
    }
    invalidateSchemesCache();
    if (flushSchemeCache) await flushSchemeCache();

    const customFilePath = path.join(DATA_DIR, 'custom_schemes.json');
    let customSchemes = {};
    if (fs.existsSync(customFilePath)) {
      try { customSchemes = JSON.parse(fs.readFileSync(customFilePath, 'utf8')); } catch {}
    }
    customSchemes[cleanName] = schemes[cleanName];
    await fs.promises.writeFile(customFilePath, JSON.stringify(customSchemes, null, 2), 'utf8');

    return res.redirect('/analytics?msg=Scheme+Saved');
  });

  router.post('/api/admin/sync-india-gov-schemes', requireAdmin, requireCsrfForSession, async (req, res) => {
    try {
      const result = await runScraperSyncSafely();
      return res.json({
        success: true,
        message: 'National scheme data scraped and synchronized successfully.',
        source: result?.source || 'india.gov.in',
        total_schemes_loaded: schemeNames.length,
        scraped_count: result?.count || result?.total_schemes || 0,
      });
    } catch (err) {
      console.error('Failed to sync India.gov.in schemes:', err.message);
      return res.status(500).json({ success: false, error: 'Failed to synchronize scheme data.' });
    }
  });

  return { router, requireAdmin, requireCsrfForSession };
}
