import fs from 'fs';
import path from 'path';
import { initializeApp as initializeAdminApp, cert, getApps as getAdminApps, getApp as getAdminApp } from 'firebase-admin/app';
import { getFirestore as getAdminFirestore } from 'firebase-admin/firestore';

let firebaseConfig = {};
try {
  const configContent = fs.readFileSync(path.resolve('./firebase-applet-config.json'), 'utf8');
  firebaseConfig = JSON.parse(configContent);
} catch {
  // Optional config file when running without Firebase
}

let dbAdmin = null;
let firestoreInitAttempted = false;

function hasAdminCredentialsConfigured() {
  return Boolean(
    (process.env.FIREBASE_SERVICE_ACCOUNT_JSON && process.env.FIREBASE_SERVICE_ACCOUNT_JSON.trim()) ||
    (process.env.GOOGLE_APPLICATION_CREDENTIALS && process.env.GOOGLE_APPLICATION_CREDENTIALS.trim()) ||
    process.env.FIRESTORE_EMULATOR_HOST
  );
}

/**
 * Initializes Firebase Admin Firestore only when Admin credentials or emulator config are present.
 * Direct client SDK access is disabled by firestore.rules (Zero-Trust).
 * @returns {import('firebase-admin/firestore').Firestore|null}
 */
export function initFirestoreAdmin() {
  if (firestoreInitAttempted) {
    return dbAdmin;
  }
  firestoreInitAttempted = true;

  if (process.env.NODE_ENV === 'test' || process.env.SKIP_FIRESTORE === 'true') {
    return null;
  }

  if (!firebaseConfig.projectId || !hasAdminCredentialsConfigured()) {
    return null;
  }

  try {
    let app;
    if (getAdminApps().length === 0) {
      const rawJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
      if (rawJson) {
        const serviceAccount = JSON.parse(rawJson);
        app = initializeAdminApp({
          credential: cert(serviceAccount),
          projectId: firebaseConfig.projectId,
        });
      } else {
        app = initializeAdminApp({
          projectId: firebaseConfig.projectId,
        });
      }
    } else {
      app = getAdminApp();
    }

    dbAdmin = getAdminFirestore(app, firebaseConfig.firestoreDatabaseId || '(default)');
  } catch (err) {
    console.warn('Firebase Admin initialization skipped:', err.message);
    dbAdmin = null;
  }

  return dbAdmin;
}

initFirestoreAdmin();

export function isFirestoreAvailable() {
  return Boolean(dbAdmin);
}

export async function listCollectionDocs(collectionName, { orderByField = null, desc = true, limitCount = 100 } = {}) {
  if (!dbAdmin) return [];
  let ref = dbAdmin.collection(collectionName);
  if (orderByField) {
    ref = ref.orderBy(orderByField, desc ? 'desc' : 'asc');
  }
  if (limitCount) {
    ref = ref.limit(limitCount);
  }
  const snap = await ref.get();
  const docs = [];
  snap.forEach((d) => {
    docs.push({ _firestore_id: d.id, ...d.data() });
  });
  return docs;
}

export async function getDocById(collectionName, docId) {
  if (!dbAdmin) return null;
  const docSnap = await dbAdmin.collection(collectionName).doc(String(docId)).get();
  return docSnap.exists ? docSnap.data() : null;
}

export async function setDocById(collectionName, docId, data, merge = true) {
  if (!dbAdmin) return false;
  await dbAdmin.collection(collectionName).doc(String(docId)).set(data, { merge });
  return true;
}

export async function addDocToCollection(collectionName, data) {
  if (!dbAdmin) return null;
  const ref = await dbAdmin.collection(collectionName).add(data);
  return ref.id;
}

export async function deleteDocById(collectionName, docId) {
  if (!dbAdmin) return false;
  await dbAdmin.collection(collectionName).doc(String(docId)).delete();
  return true;
}

export async function countCollectionDocs(collectionName) {
  if (!dbAdmin) return 0;
  const snap = await dbAdmin.collection(collectionName).count().get();
  return snap.data().count || 0;
}

export { dbAdmin, firebaseConfig };
