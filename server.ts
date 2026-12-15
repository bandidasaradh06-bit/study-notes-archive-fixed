import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import multer from 'multer';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { fileURLToPath } from 'url';
import { STARTER_STUDY_NOTES } from './src/data/seedNotes.ts';

export interface StoragePaths {
  rootDir: string;
  dataDir: string;
  pdfUploadDir: string;
  ownerAuthFile: string;
  sessionSecretFile: string;
  catalogMetaFile: string;
  activityLogFile: string;
  studentAccountsFile: string;
  authStateFile: string;
  mode: 'custom-persistent' | 'local-default';
}

export function resolveStoragePaths(
  env: NodeJS.ProcessEnv = process.env,
  rootDir: string = process.cwd(),
): StoragePaths {
  const storageBase = cleanEnvPath(env.STORAGE_DIR);
  const customDataDir = cleanEnvPath(env.DATA_DIR);
  const customPdfDir = cleanEnvPath(env.PDF_STORAGE_DIR) || cleanEnvPath(env.UPLOADS_DIR);

  const dataDir = customDataDir
    ? path.resolve(customDataDir)
    : storageBase
      ? path.resolve(storageBase, 'data')
      : path.resolve(rootDir, 'data');

  const pdfUploadDir = customPdfDir
    ? path.resolve(customPdfDir)
    : storageBase
      ? path.resolve(storageBase, 'uploads', 'pdfs')
      : path.resolve(rootDir, 'uploads', 'pdfs');

  const mode: 'custom-persistent' | 'local-default' =
    storageBase || customDataDir || customPdfDir ? 'custom-persistent' : 'local-default';

  return {
    rootDir,
    dataDir,
    pdfUploadDir,
    ownerAuthFile: path.resolve(dataDir, 'owner-auth.json'),
    sessionSecretFile: path.resolve(dataDir, 'session-secret.key'),
    catalogMetaFile: path.resolve(dataDir, 'catalog-meta.json'),
    activityLogFile: path.resolve(dataDir, 'activity-log.json'),
    studentAccountsFile: path.resolve(dataDir, 'student-accounts.json'),
    authStateFile: path.resolve(dataDir, 'auth-state.json'),
    mode,
  };
}

function cleanEnvPath(raw?: string): string {
  if (!raw) return '';
  let trimmed = raw.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    trimmed = trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function ensureStorageDirectories(paths: StoragePaths): void {
  fs.mkdirSync(paths.dataDir, { recursive: true, mode: 0o750 });
  fs.mkdirSync(paths.pdfUploadDir, { recursive: true, mode: 0o750 });
}

function isDirectoryWritable(dirPath: string): boolean {
  try {
    fs.accessSync(dirPath, fs.constants.R_OK | fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

export function resolveServerPort(
  rawPort?: string,
  nodeEnv: string = process.env.NODE_ENV || 'development',
): number {
  const candidate =
    rawPort !== undefined ? rawPort : nodeEnv === 'production' ? process.env.PORT : '3000';
  const parsed = Number.parseInt(String(candidate ?? '3000').trim(), 10);
  return Number.isInteger(parsed) && parsed >= 0 && parsed <= 65535 ? parsed : 3000;
}

const PORT = resolveServerPort();
const ROOT_DIR = process.cwd();
const DEFAULT_STORAGE = resolveStoragePaths(process.env, ROOT_DIR);
ensureStorageDirectories(DEFAULT_STORAGE);

// Signing secret uses process.env.OWNER_SESSION_SECRET when set, or persists securely in <DATA_DIR>/session-secret.key across restarts
export function loadOrCreateSessionSecret(
  sessionSecretFile: string = DEFAULT_STORAGE.sessionSecretFile,
): { secret: string; source: 'env' | 'persisted' } {
  const envSecret = process.env.OWNER_SESSION_SECRET?.trim();
  if (envSecret && envSecret.length >= 32) {
    return { secret: envSecret, source: 'env' };
  }
  if (envSecret && envSecret.length >= 16) {
    return { secret: envSecret, source: 'env' };
  }

  fs.mkdirSync(path.dirname(sessionSecretFile), { recursive: true, mode: 0o750 });

  try {
    if (fs.existsSync(sessionSecretFile)) {
      const existing = fs.readFileSync(sessionSecretFile, 'utf8').trim();
      if (existing.length >= 32) {
        return { secret: existing, source: 'persisted' };
      }
    }
  } catch {
    // Fall through to generate a new persisted key
  }

  const generated = crypto.randomBytes(32).toString('hex');
  try {
    fs.writeFileSync(sessionSecretFile, generated, {
      encoding: 'utf8',
      mode: 0o600,
      flag: 'wx',
    });
    return { secret: generated, source: 'persisted' };
  } catch {
    try {
      const concurrent = fs.readFileSync(sessionSecretFile, 'utf8').trim();
      if (concurrent.length >= 32) {
        return { secret: concurrent, source: 'persisted' };
      }
    } catch {
      // Overwrite below if unreadable
    }
    fs.writeFileSync(sessionSecretFile, generated, { encoding: 'utf8', mode: 0o600 });
    return { secret: generated, source: 'persisted' };
  }
}

const SESSION_SECRET_INFO = loadOrCreateSessionSecret();
const SESSION_SECRET = SESSION_SECRET_INFO.secret;
const DUMMY_SCRYPT_SALT = crypto.randomBytes(16);

const VALID_ID_REGEX = /^[a-zA-Z0-9_-]{3,128}$/;
const BOOTSTRAPPED_ADMIN_EMAIL = 'bandidasaradh31@gmail.com';
const FIREBASE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

interface FirebaseAppletConfig {
  projectId?: string;
  firestoreDatabaseId?: string;
}

const FIREBASE_APPLET_CONFIG: FirebaseAppletConfig = (() => {
  try {
    const raw = fs.readFileSync(path.resolve(ROOT_DIR, 'firebase-applet-config.json'), 'utf8');
    return JSON.parse(raw) as FirebaseAppletConfig;
  } catch {
    return {};
  }
})();

const FIREBASE_PROJECT_ID =
  process.env.FIREBASE_PROJECT_ID?.trim() || FIREBASE_APPLET_CONFIG.projectId?.trim() || '';

interface CatalogMetaEntry {
  noteId: string;
  pdfFileId: string;
  title: string;
  subject: string;
  courseCode: string;
  category: string;
  semester: string;
  academicYear: string;
  summary: string;
  topics: string[];
  authorName: string;
  priceCents: number;
  pageCount: number;
  fileName: string;
  fileSizeBytes?: number;
  coverVariant?: 'notes' | 'exam' | 'syllabus' | 'guide';
  isPublished?: boolean;
  downloadsCount?: number;
  createdAt?: string;
  updatedAt?: string;
  deleted?: boolean;
}

interface OwnerAuthStore {
  saltHex: string;
  hashHex: string;
  createdAt: string;
}

interface StoredActivityEvent {
  id: string;
  eventType: 'login' | 'logout';
  userId: string;
  userName: string;
  contact: string;
  role: 'student' | 'owner';
  method: 'Google' | 'Phone Number' | 'Phone OTP' | 'Owner Password';
  timestamp: string;
}

interface PhoneOtpChallenge {
  saltHex: string;
  otpHashHex: string;
  expiresAt: number;
  issuedAt: number;
  attempts: number;
  displayName: string;
}

interface StoredStudentAccount {
  uid: string;
  phone: string;
  displayName: string;
  saltHex: string;
  hashHex: string;
  createdAt: string;
}

interface RateLimitEntry {
  count: number;
  resetAt: number;
}

type RateLimitBucketName =
  | 'ownerVerify'
  | 'phoneOtpSend'
  | 'phoneOtpVerify'
  | 'phonePassword'
  | 'activityLog'
  | 'pdfAction';

interface PersistedAuthState {
  otpChallenges: Record<string, PhoneOtpChallenge>;
  rateLimits: Record<RateLimitBucketName, Record<string, RateLimitEntry>>;
  revokedJtis: Record<string, number>;
}

const RATE_LIMIT_BUCKET_NAMES: RateLimitBucketName[] = [
  'ownerVerify',
  'phoneOtpSend',
  'phoneOtpVerify',
  'phonePassword',
  'activityLog',
  'pdfAction',
];

function createEmptyAuthState(): PersistedAuthState {
  return {
    otpChallenges: {},
    rateLimits: {
      ownerVerify: {},
      phoneOtpSend: {},
      phoneOtpVerify: {},
      phonePassword: {},
      activityLog: {},
      pdfAction: {},
    },
    revokedJtis: {},
  };
}

class PersistentSecurityStore {
  private readonly filePath: string;
  private state: PersistedAuthState;
  private lastLoadedKey = '';

  constructor(filePath: string) {
    this.filePath = filePath;
    this.state = createEmptyAuthState();
    this.syncFromDisk(true);
    if (this.pruneExpiredInPlace()) {
      this.flushToDisk();
    }
  }

  private getStatKey(stat: fs.Stats): string {
    return `${stat.ino}:${stat.size}:${stat.mtimeMs}`;
  }

  private syncFromDisk(force = false): void {
    try {
      const stat = fs.statSync(this.filePath);
      const key = this.getStatKey(stat);
      if (!force && key === this.lastLoadedKey) {
        return;
      }
      const raw = fs.readFileSync(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PersistedAuthState>;
      const next = createEmptyAuthState();
      if (parsed && typeof parsed === 'object') {
        if (parsed.otpChallenges && typeof parsed.otpChallenges === 'object') {
          next.otpChallenges = { ...parsed.otpChallenges };
        }
        if (parsed.rateLimits && typeof parsed.rateLimits === 'object') {
          for (const bucketName of RATE_LIMIT_BUCKET_NAMES) {
            const rawBucket = parsed.rateLimits[bucketName];
            if (rawBucket && typeof rawBucket === 'object') {
              next.rateLimits[bucketName] = { ...rawBucket };
            }
          }
        }
        if (parsed.revokedJtis && typeof parsed.revokedJtis === 'object') {
          next.revokedJtis = { ...parsed.revokedJtis };
        }
      }
      this.state = next;
      this.lastLoadedKey = key;
    } catch {
      if (force || this.lastLoadedKey !== 'missing') {
        this.state = createEmptyAuthState();
        this.lastLoadedKey = 'missing';
      }
    }
  }

  private pruneExpiredInPlace(): boolean {
    const now = Date.now();
    let changed = false;
    for (const bucketName of RATE_LIMIT_BUCKET_NAMES) {
      const bucket = this.state.rateLimits[bucketName];
      for (const [key, entry] of Object.entries(bucket)) {
        if (!entry || typeof entry.resetAt !== 'number' || now > entry.resetAt) {
          delete bucket[key];
          changed = true;
        }
      }
    }
    for (const [phone, challenge] of Object.entries(this.state.otpChallenges)) {
      if (!challenge || typeof challenge.expiresAt !== 'number' || now > challenge.expiresAt) {
        delete this.state.otpChallenges[phone];
        changed = true;
      }
    }
    for (const [jti, exp] of Object.entries(this.state.revokedJtis)) {
      if (typeof exp !== 'number' || now > exp) {
        delete this.state.revokedJtis[jti];
        changed = true;
      }
    }
    return changed;
  }

  private flushToDisk(): void {
    writeJsonFile(this.filePath, this.state, 0o600);
    try {
      this.lastLoadedKey = this.getStatKey(fs.statSync(this.filePath));
    } catch {
      this.lastLoadedKey = '';
    }
  }

  pruneAndFlush(): void {
    this.syncFromDisk();
    if (this.pruneExpiredInPlace()) {
      this.flushToDisk();
    }
  }

  checkRateLimit(
    bucketName: RateLimitBucketName,
    key: string,
    maxRequests: number,
    windowMs: number,
  ): boolean {
    this.syncFromDisk();
    const now = Date.now();
    const bucket = this.state.rateLimits[bucketName];
    if (Object.keys(bucket).length > 5_000) {
      this.pruneExpiredInPlace();
    }
    const current = bucket[key];
    if (!current || now > current.resetAt) {
      bucket[key] = { count: 1, resetAt: now + windowMs };
      this.flushToDisk();
      return true;
    }
    if (current.count >= maxRequests) {
      return false;
    }
    current.count += 1;
    this.flushToDisk();
    return true;
  }

  getOtpChallenge(phone: string): PhoneOtpChallenge | null {
    this.syncFromDisk();
    const challenge = this.state.otpChallenges[phone];
    return challenge ? { ...challenge } : null;
  }

  setOtpChallenge(phone: string, challenge: PhoneOtpChallenge): void {
    this.syncFromDisk();
    if (Object.keys(this.state.otpChallenges).length > 5_000) {
      this.pruneExpiredInPlace();
    }
    this.state.otpChallenges[phone] = { ...challenge };
    this.flushToDisk();
  }

  deleteOtpChallenge(phone: string): void {
    this.syncFromDisk();
    if (phone in this.state.otpChallenges) {
      delete this.state.otpChallenges[phone];
      this.flushToDisk();
    }
  }

  revokeTokenJti(jti: string, expiresAt: number): void {
    this.syncFromDisk();
    if (Object.keys(this.state.revokedJtis).length > 10_000) {
      this.pruneExpiredInPlace();
    }
    this.state.revokedJtis[jti] = expiresAt;
    this.flushToDisk();
  }

  isTokenRevoked(jti: string): boolean {
    this.syncFromDisk();
    const exp = this.state.revokedJtis[jti];
    if (typeof exp !== 'number') return false;
    if (Date.now() > exp) {
      delete this.state.revokedJtis[jti];
      this.flushToDisk();
      return false;
    }
    return true;
  }
}

const activeSecurityStores = new Set<PersistentSecurityStore>();
const securityCleanupTimer = setInterval(() => {
  for (const store of activeSecurityStores) {
    try {
      store.pruneAndFlush();
    } catch {
      // Ignore cleanup errors on removed temp directories
    }
  }
}, 5 * 60 * 1000);
securityCleanupTimer.unref();

function readJsonFile<T>(filePath: string, fallback: T): T {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJsonFile<T>(filePath: string, data: T, mode?: number): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o750 });
  const tempPath = `${filePath}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  fs.writeFileSync(tempPath, JSON.stringify(data, null, 2), mode ? { encoding: 'utf8', mode } : 'utf8');
  fs.renameSync(tempPath, filePath);
}

function appendActivityEvent(
  event: Omit<StoredActivityEvent, 'id' | 'timestamp'>,
  activityLogFile: string = DEFAULT_STORAGE.activityLogFile,
): StoredActivityEvent {
  const entry: StoredActivityEvent = {
    id: `act_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
    eventType: event.eventType,
    userId: event.userId.slice(0, 128),
    userName: event.userName.slice(0, 100),
    contact: event.contact.slice(0, 120),
    role: event.role,
    method: event.method,
    timestamp: new Date().toISOString(),
  };

  const history = readJsonFile<StoredActivityEvent[]>(activityLogFile, []);
  history.unshift(entry);
  if (history.length > 500) {
    history.length = 500;
  }
  writeJsonFile(activityLogFile, history, 0o600);
  return entry;
}

function getCatalogRegistry(
  includeDeleted = false,
  catalogMetaFile: string = DEFAULT_STORAGE.catalogMetaFile,
): Record<string, CatalogMetaEntry> {
  const stored = readJsonFile<Record<string, CatalogMetaEntry>>(catalogMetaFile, {});
  const registry: Record<string, CatalogMetaEntry> = {};

  for (const seed of STARTER_STUDY_NOTES) {
    registry[seed.id] = {
      noteId: seed.id,
      pdfFileId: seed.pdfFileId,
      title: seed.title,
      subject: seed.subject,
      courseCode: seed.courseCode,
      category: seed.category,
      semester: seed.semester,
      academicYear: seed.academicYear,
      summary: seed.summary,
      topics: seed.topics,
      authorName: seed.authorName,
      priceCents: seed.priceCents,
      pageCount: seed.pageCount,
      fileName: seed.fileName,
      fileSizeBytes: seed.fileSizeBytes,
      coverVariant: seed.coverVariant,
      isPublished: seed.isPublished,
      downloadsCount: seed.downloadsCount,
      createdAt: '2026-01-10T00:00:00.000Z',
      updatedAt: '2026-01-10T00:00:00.000Z',
    };
  }

  for (const [key, value] of Object.entries(stored)) {
    if (value?.deleted && !includeDeleted) {
      delete registry[key];
    } else if (value) {
      registry[key] = value;
    }
  }
  return registry;
}

function findCatalogEntryByPdfId(
  pdfFileId: string,
  catalogMetaFile: string = DEFAULT_STORAGE.catalogMetaFile,
): CatalogMetaEntry | null {
  const registry = getCatalogRegistry(false, catalogMetaFile);
  for (const entry of Object.values(registry)) {
    if (entry.pdfFileId === pdfFileId) return entry;
  }
  return null;
}

export function signToken(payload: Record<string, unknown>): string {
  const enriched =
    typeof payload.jti === 'string' && payload.jti.length > 0
      ? payload
      : { ...payload, jti: crypto.randomBytes(12).toString('hex') };
  const encoded = Buffer.from(JSON.stringify(enriched), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

function verifyToken<T extends Record<string, unknown>>(
  token: string,
  isJtiRevoked?: (jti: string) => boolean,
): T | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encoded)
    .digest('base64url');

  const sigBuf = Buffer.from(sig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as T;
    if (typeof parsed.exp === 'number' && Date.now() > parsed.exp) {
      return null;
    }
    if (typeof parsed.jti === 'string' && isJtiRevoked && isJtiRevoked(parsed.jti)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

interface VerifiedFirebaseUser {
  uid: string;
  email: string | null;
  emailVerified: boolean;
  phoneNumber: string | null;
  name: string | null;
}

interface AuthenticatedCaller {
  uid: string;
  role: 'owner' | 'student';
  isOwner: boolean;
  displayName: string;
  contact: string;
  authMethod: 'Google' | 'Phone OTP' | 'Owner Password';
}

let cachedFirebaseCerts: { certs: Record<string, string>; expiresAt: number; fetchedAt: number } = {
  certs: {},
  expiresAt: 0,
  fetchedAt: 0,
};

async function getFirebasePublicCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && Object.keys(cachedFirebaseCerts.certs).length > 0 && now < cachedFirebaseCerts.expiresAt) {
    return cachedFirebaseCerts.certs;
  }
  const response = await fetch(FIREBASE_CERTS_URL);
  if (!response.ok) {
    throw new Error(`Failed to fetch Firebase signing certificates (${response.status}).`);
  }
  const cacheControl = response.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeMs = maxAgeMatch ? Math.max(60, Number(maxAgeMatch[1])) * 1000 : 3600 * 1000;
  const certs = (await response.json()) as Record<string, string>;
  cachedFirebaseCerts = {
    certs,
    expiresAt: now + maxAgeMs,
    fetchedAt: now,
  };
  return certs;
}

async function verifyFirebaseIdToken(token: string): Promise<VerifiedFirebaseUser | null> {
  if (!token || !FIREBASE_PROJECT_ID) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = parts;

  let header: { alg?: string; kid?: string };
  let payload: Record<string, unknown>;
  try {
    header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8')) as {
      alg?: string;
      kid?: string;
    };
    payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as Record<
      string,
      unknown
    >;
  } catch {
    return null;
  }

  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
    return null;
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (
    payload.aud !== FIREBASE_PROJECT_ID ||
    payload.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}` ||
    typeof payload.sub !== 'string' ||
    payload.sub.length === 0 ||
    payload.sub.length > 128 ||
    typeof payload.exp !== 'number' ||
    payload.exp <= nowSec ||
    typeof payload.iat !== 'number' ||
    payload.iat > nowSec + 300
  ) {
    return null;
  }

  try {
    let certs = await getFirebasePublicCerts(false);
    let certPem = certs[header.kid];
    if (!certPem && Date.now() - cachedFirebaseCerts.fetchedAt > 60_000) {
      certs = await getFirebasePublicCerts(true);
      certPem = certs[header.kid];
    }
    if (!certPem) return null;

    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${headerB64}.${payloadB64}`);
    verifier.end();
    const signature = Buffer.from(sigB64, 'base64url');
    if (!verifier.verify(certPem, signature)) {
      return null;
    }

    return {
      uid: payload.sub,
      email: typeof payload.email === 'string' ? payload.email : null,
      emailVerified: payload.email_verified === true,
      phoneNumber: typeof payload.phone_number === 'string' ? payload.phone_number : null,
      name: typeof payload.name === 'string' ? payload.name : null,
    };
  } catch {
    return null;
  }
}

function getBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  return header.slice(7).trim();
}

async function authenticateRequestUser(
  req: Request,
  isJtiRevoked?: (jti: string) => boolean,
): Promise<AuthenticatedCaller | null> {
  const token = getBearerToken(req);
  if (!token) return null;

  // 1. Check server-signed HMAC session tokens (Owner Password or verified Phone OTP)
  const hmacPayload = verifyToken<{
    role?: string;
    verified?: boolean;
    uid?: string;
    phone?: string;
    displayName?: string;
    exp?: number;
  }>(token, isJtiRevoked);

  if (hmacPayload) {
    if (hmacPayload.role === 'owner') {
      return {
        uid: 'owner-super',
        role: 'owner',
        isOwner: true,
        displayName: 'Owner Super Admin',
        contact: 'Owner Portal',
        authMethod: 'Owner Password',
      };
    }
    if (
      hmacPayload.role === 'student' &&
      hmacPayload.verified === true &&
      typeof hmacPayload.uid === 'string' &&
      VALID_ID_REGEX.test(hmacPayload.uid)
    ) {
      return {
        uid: hmacPayload.uid,
        role: 'student',
        isOwner: false,
        displayName:
          typeof hmacPayload.displayName === 'string' && hmacPayload.displayName.trim()
            ? hmacPayload.displayName.trim().slice(0, 80)
            : 'Verified Student',
        contact:
          typeof hmacPayload.phone === 'string' && hmacPayload.phone.trim()
            ? hmacPayload.phone.trim().slice(0, 40)
            : 'Verified Phone',
        authMethod: 'Phone OTP',
      };
    }
    return null;
  }

  // 2. Check Firebase ID Token (Google Sign-In or Firebase Phone Auth)
  const fbUser = await verifyFirebaseIdToken(token);
  if (!fbUser) return null;

  const isOwner = Boolean(
    fbUser.email &&
      fbUser.email.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL &&
      fbUser.emailVerified,
  );
  return {
    uid: fbUser.uid,
    role: isOwner ? 'owner' : 'student',
    isOwner,
    displayName: fbUser.name || fbUser.email || fbUser.phoneNumber || 'Signed-in Student',
    contact: fbUser.email || fbUser.phoneNumber || 'Verified Account',
    authMethod: fbUser.phoneNumber && !fbUser.email ? 'Phone OTP' : 'Google',
  };
}

function getOwnerPasswordSource(
  ownerAuthFile: string = DEFAULT_STORAGE.ownerAuthFile,
): { configured: boolean; source: 'env' | 'claimed' | 'unset' } {
  const envPass = process.env.OWNER_UPLOAD_PASSWORD?.trim();
  if (envPass && envPass.length > 0) {
    return { configured: true, source: 'env' };
  }
  const claimed = readJsonFile<OwnerAuthStore | null>(ownerAuthFile, null);
  if (claimed && claimed.saltHex && claimed.hashHex) {
    return { configured: true, source: 'claimed' };
  }
  return { configured: false, source: 'unset' };
}

function verifyOwnerPasswordValue(
  candidate: string,
  ownerAuthFile: string = DEFAULT_STORAGE.ownerAuthFile,
): boolean {
  const envPass = process.env.OWNER_UPLOAD_PASSWORD?.trim();
  if (envPass && envPass.length > 0) {
    const candidateDigest = crypto.createHash('sha256').update(candidate).digest();
    const envDigest = crypto.createHash('sha256').update(envPass).digest();
    return crypto.timingSafeEqual(candidateDigest, envDigest);
  }

  const claimed = readJsonFile<OwnerAuthStore | null>(ownerAuthFile, null);
  if (!claimed || !claimed.saltHex || !claimed.hashHex) {
    return false;
  }

  const derived = crypto.scryptSync(candidate, Buffer.from(claimed.saltHex, 'hex'), 64);
  const expected = Buffer.from(claimed.hashHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function resolveConfinedPdfPath(
  pdfFileId: string,
  pdfUploadDir: string = DEFAULT_STORAGE.pdfUploadDir,
): string | null {
  if (!VALID_ID_REGEX.test(pdfFileId)) return null;
  const resolved = path.resolve(pdfUploadDir, `${pdfFileId}.pdf`);
  if (!resolved.startsWith(pdfUploadDir + path.sep)) return null;
  return resolved;
}

function sanitizePdfFilename(rawName: string): string {
  const base = path
    .basename(rawName || 'study-material.pdf')
    .replace(/[^a-zA-Z0-9._\-\s]/g, '')
    .trim()
    .slice(0, 120);
  if (!base) return 'study-material.pdf';
  return base.toLowerCase().endsWith('.pdf') ? base : `${base}.pdf`;
}

function normalizePhone(rawPhone: string): string | null {
  const cleaned = rawPhone.replace(/[\s\-().]/g, '');
  const match = cleaned.match(/^\+?[0-9]{10,15}$/);
  if (!match) return null;
  return cleaned.startsWith('+') ? cleaned : `+${cleaned}`;
}

function maskPhoneNumber(phone: string): string {
  if (phone.length <= 6) return phone;
  return `${phone.slice(0, 3)}${'•'.repeat(Math.max(4, phone.length - 7))}${phone.slice(-4)}`;
}

function cleanEnvSecret(value: string | undefined): string {
  if (!value) return '';
  let trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    trimmed = trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function isPlaceholderSecret(value: string): boolean {
  const upper = value.toUpperCase();
  return (
    !value ||
    upper.startsWith('MY_') ||
    upper.startsWith('YOUR_') ||
    upper === 'REPLACE_ME' ||
    upper === 'CHANGEME'
  );
}

function getNormalizedTwilioConfig(): {
  sid: string;
  token: string;
  from: string;
  isMessagingService: boolean;
} | null {
  const sid = cleanEnvSecret(process.env.TWILIO_ACCOUNT_SID);
  const token = cleanEnvSecret(process.env.TWILIO_AUTH_TOKEN);
  const rawFrom = cleanEnvSecret(process.env.TWILIO_PHONE_NUMBER);

  if (isPlaceholderSecret(sid) || isPlaceholderSecret(token) || isPlaceholderSecret(rawFrom)) {
    return null;
  }

  if (/^MG[a-fA-F0-9]{32}$/.test(rawFrom)) {
    return { sid, token, from: rawFrom, isMessagingService: true };
  }

  const normalizedFrom = normalizePhone(rawFrom) || rawFrom;
  return { sid, token, from: normalizedFrom, isMessagingService: false };
}

let cachedTwilioAuthCheck: { keyHash: string; valid: boolean; checkedAt: number } | null = null;

async function verifyTwilioCredentialsLive(): Promise<boolean> {
  const twilio = getNormalizedTwilioConfig();
  if (!twilio) return false;
  if (process.env.SECURITY_TEST_MODE === 'true') return false;

  const keyHash = crypto
    .createHash('sha256')
    .update(`${twilio.sid}:${twilio.token}:${twilio.from}`)
    .digest('hex');
  const now = Date.now();
  if (
    cachedTwilioAuthCheck &&
    cachedTwilioAuthCheck.keyHash === keyHash &&
    now - cachedTwilioAuthCheck.checkedAt < 5 * 60 * 1000
  ) {
    return cachedTwilioAuthCheck.valid;
  }

  try {
    const url = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(twilio.sid)}.json`;
    const basicAuth = Buffer.from(`${twilio.sid}:${twilio.token}`, 'utf8').toString('base64');
    const res = await fetch(url, {
      method: 'GET',
      headers: { Authorization: `Basic ${basicAuth}` },
      signal: AbortSignal.timeout(4500),
    });
    const valid = res.ok;
    cachedTwilioAuthCheck = { keyHash, valid, checkedAt: now };
    return valid;
  } catch {
    cachedTwilioAuthCheck = { keyHash, valid: false, checkedAt: now };
    return false;
  }
}

function getSmsProviderConfig(): { provider: 'twilio' | 'fast2sms' } | null {
  if (getNormalizedTwilioConfig()) {
    return { provider: 'twilio' };
  }
  const fast2SmsKey = cleanEnvSecret(process.env.FAST2SMS_API_KEY);
  if (!isPlaceholderSecret(fast2SmsKey)) {
    return { provider: 'fast2sms' };
  }
  return null;
}

async function sendRealSmsOtp(phone: string, otpCode: string): Promise<void> {
  const twilio = getNormalizedTwilioConfig();
  if (twilio) {
    const url = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(twilio.sid)}/Messages.json`;
    const params: Record<string, string> = {
      To: phone,
      Body: `Your StudyNotes verification code is ${otpCode}. It expires in 5 minutes.`,
    };
    if (twilio.isMessagingService) {
      params.MessagingServiceSid = twilio.from;
    } else {
      params.From = twilio.from;
    }
    const body = new URLSearchParams(params);
    const basicAuth = Buffer.from(`${twilio.sid}:${twilio.token}`, 'utf8').toString('base64');
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${basicAuth}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: body.toString(),
    });
    if (!res.ok) {
      let twilioCode: number | undefined;
      let twilioMessage = '';
      try {
        const errJson = (await res.json()) as { code?: number; message?: string };
        twilioCode = errJson.code;
        twilioMessage = typeof errJson.message === 'string' ? errJson.message : '';
      } catch {
        // Non-JSON error body
      }
      if (twilioCode === 20003 || res.status === 401) {
        cachedTwilioAuthCheck = null;
        throw new Error(
          'Twilio authentication failed. Check TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN in Settings -> Secrets.',
        );
      }
      if (twilioCode === 21608) {
        throw new Error(
          'Twilio trial accounts can only send SMS to verified numbers. Verify this phone number in Twilio Console or use Google Login.',
        );
      }
      if (twilioCode === 21606 || twilioCode === 21212) {
        throw new Error(
          'TWILIO_PHONE_NUMBER is not a valid SMS-enabled Twilio sender number. Check Settings -> Secrets.',
        );
      }
      if (twilioCode === 21211 || twilioCode === 21614) {
        throw new Error('Invalid recipient phone number. Enter a valid mobile number with country code.');
      }
      if (twilioCode === 21408) {
        throw new Error(
          'SMS delivery to this country is not enabled in your Twilio Geo Permissions settings.',
        );
      }
      throw new Error(
        twilioMessage
          ? `Twilio SMS error${twilioCode ? ` (${twilioCode})` : ''}: ${twilioMessage.slice(0, 180)}`
          : 'SMS gateway rejected the verification message. Check your Twilio settings or use Google Login.',
      );
    }
    return;
  }

  const fast2SmsKey = cleanEnvSecret(process.env.FAST2SMS_API_KEY);
  if (!isPlaceholderSecret(fast2SmsKey)) {
    const localDigits = phone.replace(/^\+91/, '').replace(/[^0-9]/g, '');
    const res = await fetch('https://www.fast2sms.com/dev/bulkV2', {
      method: 'POST',
      headers: {
        authorization: fast2SmsKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        route: 'otp',
        variables_values: otpCode,
        numbers: localDigits,
      }),
    });
    if (!res.ok) {
      let fastMsg = '';
      try {
        const errJson = (await res.json()) as { message?: string | string[] };
        fastMsg = Array.isArray(errJson.message)
          ? errJson.message.join(' ')
          : typeof errJson.message === 'string'
            ? errJson.message
            : '';
      } catch {
        // Ignore parse failure
      }
      throw new Error(
        fastMsg
          ? `Fast2SMS error: ${fastMsg.slice(0, 180)}`
          : 'Fast2SMS could not deliver the verification code. Check FAST2SMS_API_KEY in Settings -> Secrets.',
      );
    }
    return;
  }

  throw new Error('No SMS provider configured.');
}



function getAllowedOrigins(): Set<string> {
  const origins = new Set<string>();
  const rawList = [process.env.APP_URL, ...(process.env.ALLOWED_ORIGINS || '').split(',')];
  for (const item of rawList) {
    const trimmed = cleanEnvPath(item);
    if (!trimmed || trimmed === 'MY_APP_URL') continue;
    try {
      origins.add(new URL(trimmed).origin.toLowerCase());
    } catch {
      // Ignore malformed origin entries
    }
  }
  return origins;
}

function isOriginAllowedForRequest(req: Request, originHeader: string): boolean {
  let parsedOrigin: URL;
  try {
    parsedOrigin = new URL(originHeader);
  } catch {
    return false;
  }

  const normalizedOrigin = parsedOrigin.origin.toLowerCase();
  if (getAllowedOrigins().has(normalizedOrigin)) {
    return true;
  }

  const forwardedHost = String(req.headers['x-forwarded-host'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  const host = String(req.headers.host || '').trim().toLowerCase();
  const originHost = parsedOrigin.host.toLowerCase();
  if (originHost && (originHost === host || (forwardedHost && originHost === forwardedHost))) {
    return true;
  }
  return false;
}

function wrapLines(text: string, maxChars: number): string[] {
  const words = text.replace(/\s+/g, ' ').trim().split(' ');
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    if (!current) {
      current = word;
    } else if ((current + ' ' + word).length <= maxChars) {
      current += ' ' + word;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

async function generateAcademicPdfBytes(
  meta: CatalogMetaEntry,
  options: { previewOnly: boolean; buyerReceipt?: string },
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(meta.title);
  pdfDoc.setAuthor(meta.authorName || 'StudyNotes');
  pdfDoc.setSubject(`${meta.courseCode} - ${meta.subject} (${meta.category})`);

  const serifBold = await pdfDoc.embedFont(StandardFonts.TimesRomanBold);
  const serifRegular = await pdfDoc.embedFont(StandardFonts.TimesRoman);
  const sansBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const sansRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const mono = await pdfDoc.embedFont(StandardFonts.Courier);

  const ink = rgb(0.06, 0.09, 0.16);
  const muted = rgb(0.35, 0.42, 0.52);
  const cobalt = rgb(0.11, 0.31, 0.85);
  const hairline = rgb(0.84, 0.88, 0.92);
  const panelBg = rgb(0.96, 0.97, 0.99);

  // Page 1: Cover & Structured Outline
  const cover = pdfDoc.addPage([612, 792]);
  cover.drawRectangle({ x: 48, y: 726, width: 516, height: 1, color: hairline });
  cover.drawText('STUDYNOTES ARCHIVE', {
    x: 48,
    y: 738,
    size: 9,
    font: sansBold,
    color: cobalt,
  });
  cover.drawText(`${meta.courseCode}  |  ${meta.category.toUpperCase()}`, {
    x: 340,
    y: 738,
    size: 9,
    font: mono,
    color: muted,
  });

  let y = 678;
  for (const line of wrapLines(meta.title, 44)) {
    cover.drawText(line, { x: 48, y, size: 22, font: serifBold, color: ink });
    y -= 28;
  }

  y -= 8;
  cover.drawText(
    `${meta.subject}  ·  ${meta.semester}  ·  Academic Year ${meta.academicYear}  ·  ${meta.authorName}`,
    { x: 48, y, size: 10, font: sansRegular, color: muted },
  );

  y -= 28;
  cover.drawRectangle({
    x: 48,
    y: y - 92,
    width: 516,
    height: 104,
    color: panelBg,
    borderColor: hairline,
    borderWidth: 1,
  });
  cover.drawText('Document Scope & Editorial Summary', {
    x: 64,
    y: y - 10,
    size: 10,
    font: sansBold,
    color: ink,
  });

  let summaryY = y - 28;
  for (const line of wrapLines(meta.summary, 84).slice(0, 4)) {
    cover.drawText(line, { x: 64, y: summaryY, size: 10, font: serifRegular, color: ink });
    summaryY -= 15;
  }

  y -= 126;
  cover.drawText('Structured Syllabus & Chapter Index', {
    x: 48,
    y,
    size: 12,
    font: sansBold,
    color: ink,
  });
  y -= 10;
  cover.drawRectangle({ x: 48, y, width: 516, height: 1, color: hairline });
  y -= 22;

  const topicList =
    meta.topics.length > 0
      ? meta.topics
      : ['Core Conceptual Foundations', 'Worked Problem Set & Derivations', 'Exam Preparation Checklist'];

  topicList.slice(0, 10).forEach((topic, idx) => {
    const num = String(idx + 1).padStart(2, '0');
    cover.drawText(`${num}.`, { x: 48, y, size: 10, font: mono, color: cobalt });
    cover.drawText(topic.slice(0, 82), { x: 76, y, size: 10.5, font: sansRegular, color: ink });
    cover.drawText(`Section ${idx + 1}`, { x: 496, y, size: 9, font: mono, color: muted });
    y -= 22;
  });

  if (options.previewOnly) {
    cover.drawRectangle({
      x: 48,
      y: 78,
      width: 516,
      height: 54,
      color: rgb(0.94, 0.96, 1),
      borderColor: cobalt,
      borderWidth: 1,
    });
    cover.drawText('SAMPLE PREVIEW EDITION — PAGE 1 OF ' + Math.max(2, meta.pageCount), {
      x: 64,
      y: 112,
      size: 10,
      font: sansBold,
      color: cobalt,
    });
    cover.drawText(
      'Download the full PDF in StudyNotes to access all study chapters, derivations, and exam keys.',
      { x: 64, y: 94, size: 9.5, font: sansRegular, color: ink },
    );
  } else {
    cover.drawText(
      `Licensed Student Copy  ·  Ref: ${options.buyerReceipt || 'ARCHIVE-OPEN'}  ·  ${meta.fileName}`,
      { x: 48, y: 52, size: 8.5, font: mono, color: muted },
    );

    // Additional study content pages for full unlocked download
    topicList.slice(0, 6).forEach((topic, idx) => {
      const page = pdfDoc.addPage([612, 792]);
      page.drawText(`${meta.courseCode}  ·  ${meta.title.slice(0, 56)}`, {
        x: 48,
        y: 744,
        size: 8.5,
        font: mono,
        color: muted,
      });
      page.drawText(`Page ${idx + 2}`, { x: 524, y: 744, size: 8.5, font: mono, color: muted });
      page.drawRectangle({ x: 48, y: 734, width: 516, height: 1, color: hairline });

      page.drawText(`Module ${idx + 1}: ${topic}`, {
        x: 48,
        y: 696,
        size: 16,
        font: serifBold,
        color: ink,
      });

      const paragraphs = [
        `Key Concept Overview: This section of ${meta.courseCode} (${meta.subject}) establishes the primary definitions, governing invariants, and analytical methods required for ${topic}. Students should review each derivation carefully and verify boundary conditions before applying shortcut identities in timed assessments.`,
        `Core Study Framework: Begin by identifying the stated assumptions and domain constraints for ${topic}. Break multi-step derivations into modular lemmas, check dimensional or asymptotic consistency at every transition, and summarize final conclusions in canonical notation.`,
        meta.category === 'Exam Papers'
          ? `Model Examination Rubric: Full credit (10/10) requires explicit statement of underlying theorems, clear intermediate algebraic or algorithmic steps, and verification of edge cases. Partial credit (6/10) is awarded for a sound setup with minor arithmetic slips.`
          : meta.category === 'Syllabus'
            ? `Assessment & Weekly Expectations: Complete assigned readings prior to tutorial sessions. Weekly problem sets contribute to continuous evaluation, and laboratory or seminar milestones align directly with the learning outcomes of ${topic}.`
            : `Worked Problem Strategy: Practice solving both standard textbook exercises and boundary-case variations for ${topic}. Compare brute-force and optimized formulations side-by-side and highlight recurring exam triggers in your margin notes.`,
      ];

      let py = 656;
      for (const para of paragraphs) {
        for (const line of wrapLines(para, 86)) {
          page.drawText(line, { x: 48, y: py, size: 10.5, font: serifRegular, color: ink });
          py -= 16;
        }
        py -= 14;
      }

      page.drawRectangle({
        x: 48,
        y: py - 96,
        width: 516,
        height: 100,
        color: panelBg,
        borderColor: hairline,
        borderWidth: 1,
      });
      page.drawText('Quick Revision Checklist', {
        x: 64,
        y: py - 14,
        size: 10,
        font: sansBold,
        color: cobalt,
      });
      const checks = [
        `1. State primary definitions and formal notation for ${topic}.`,
        '2. Re-derive key formulas from first principles without consulting the answer key.',
        '3. Verify edge cases, units, and complexity or convergence bounds under exam timing.',
      ];
      let cy = py - 36;
      for (const item of checks) {
        page.drawText(item.slice(0, 88), { x: 64, y: cy, size: 9.5, font: sansRegular, color: ink });
        cy -= 18;
      }

      page.drawRectangle({ x: 48, y: 66, width: 516, height: 1, color: hairline });
      page.drawText(
        `StudyNotes Archive  ·  ${meta.courseCode}  ·  ${options.buyerReceipt || 'AUTHORIZED COPY'}`,
        { x: 48, y: 48, size: 8, font: mono, color: muted },
      );
    });
  }

  return pdfDoc.save();
}

async function createPreviewFromUploadedPdf(filePath: string, title: string): Promise<Uint8Array> {
  const raw = fs.readFileSync(filePath);
  const srcDoc = await PDFDocument.load(raw, { ignoreEncryption: true });
  const previewDoc = await PDFDocument.create();
  const [firstPage] = await previewDoc.copyPages(srcDoc, [0]);
  previewDoc.addPage(firstPage);

  const font = await previewDoc.embedFont(StandardFonts.HelveticaBold);
  const { width } = firstPage.getSize();
  firstPage.drawRectangle({
    x: 0,
    y: 0,
    width,
    height: 28,
    color: rgb(0.06, 0.09, 0.16),
    opacity: 0.9,
  });
  firstPage.drawText(
    `STUDYNOTES SAMPLE PREVIEW (PAGE 1 OF ${srcDoc.getPageCount()}) — ${title.slice(0, 42)}`,
    {
      x: 16,
      y: 10,
      size: 8.5,
      font,
      color: rgb(1, 1, 1),
    },
  );
  return previewDoc.save();
}

export interface CreateAppOptions {
  smsSender?: (phone: string, otpCode: string) => Promise<void>;
  otpTtlMs?: number;
  otpResendCooldownMs?: number;
  storagePaths?: StoragePaths;
}

export function createApp(options: CreateAppOptions = {}) {
  const storage = options.storagePaths ?? DEFAULT_STORAGE;
  ensureStorageDirectories(storage);

  const securityStore = new PersistentSecurityStore(storage.authStateFile);
  if (storage.authStateFile === DEFAULT_STORAGE.authStateFile) {
    activeSecurityStores.add(securityStore);
  }

  const isJtiRevoked = (jti: string) => securityStore.isTokenRevoked(jti);
  const verifyAppToken = <T extends Record<string, unknown>>(token: string): T | null =>
    verifyToken<T>(token, isJtiRevoked);
  const revokeAppToken = (token: string): boolean => {
    const parsed = verifyAppToken<{ jti?: string; exp?: number }>(token);
    if (!parsed || typeof parsed.jti !== 'string') return false;
    const expiry = typeof parsed.exp === 'number' ? parsed.exp : Date.now() + 24 * 60 * 60 * 1000;
    securityStore.revokeTokenJti(parsed.jti, expiry);
    return true;
  };
  const authenticateAppRequest = (req: Request) => authenticateRequestUser(req, isJtiRevoked);
  const requireOwnerAuth = (req: Request, res: Response, next: NextFunction): void => {
    const token = getBearerToken(req);
    const payload = token ? verifyAppToken<{ role?: string; exp?: number }>(token) : null;
    if (!payload || payload.role !== 'owner') {
      res.status(401).json({ error: 'Owner upload password verification is required.' });
      return;
    }
    next();
  };

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Security headers (iframe-compatible for AI Studio preview, hardened for standalone Render/Cloud Run production)
  app.use((req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    if (
      process.env.NODE_ENV === 'production' &&
      (req.secure || req.headers['x-forwarded-proto'] === 'https')
    ) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    if (req.path.startsWith('/api/auth') || req.path.startsWith('/api/owner')) {
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Pragma', 'no-cache');
    }
    next();
  });

  // Same-origin / allowlisted-origin protection on state-changing browser API requests
  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
      next();
      return;
    }
    const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
    if (originHeader && !isOriginAllowedForRequest(req, originHeader)) {
      res.status(403).json({ error: 'Cross-origin API mutation blocked.' });
      return;
    }
    next();
  });

  app.use(express.json({ limit: '1mb' }));

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 15 * 1024 * 1024, files: 1 },
  });

  // 1. Owner Password Status / Authenticated Setup / Verification
  app.get('/api/owner/status', (_req: Request, res: Response) => {
    res.json(getOwnerPasswordSource(storage.ownerAuthFile));
  });

  app.post('/api/owner/setup', async (req: Request, res: Response) => {
    const bearer = getBearerToken(req);
    const fbUser = bearer ? await verifyFirebaseIdToken(bearer) : null;
    if (!fbUser) {
      res.status(401).json({
        error:
          'Sign in with the verified Owner Google account (or set OWNER_UPLOAD_PASSWORD in server secrets) before configuring the owner password.',
      });
      return;
    }

    if (!fbUser.email || fbUser.email.toLowerCase() !== BOOTSTRAPPED_ADMIN_EMAIL || !fbUser.emailVerified) {
      res.status(403).json({
        error: 'Only the verified owner account is authorized to configure the owner upload password.',
      });
      return;
    }

    const status = getOwnerPasswordSource(storage.ownerAuthFile);
    if (status.configured) {
      res.status(409).json({
        error: 'Owner upload password is already configured. Please verify with your existing password.',
      });
      return;
    }

    const password = typeof req.body?.password === 'string' ? req.body.password.trim() : '';
    if (password.length < 8 || password.length > 128) {
      res.status(400).json({ error: 'Owner password must be between 8 and 128 characters.' });
      return;
    }

    const salt = crypto.randomBytes(16);
    const derived = crypto.scryptSync(password, salt, 64);
    const payload: OwnerAuthStore = {
      saltHex: salt.toString('hex'),
      hashHex: derived.toString('hex'),
      createdAt: new Date().toISOString(),
    };

    try {
      fs.writeFileSync(storage.ownerAuthFile, JSON.stringify(payload, null, 2), {
        encoding: 'utf8',
        mode: 0o600,
        flag: 'wx',
      });
    } catch {
      res.status(409).json({ error: 'Owner password was already claimed.' });
      return;
    }

    const expiresAt = Date.now() + 4 * 60 * 60 * 1000;
    const token = signToken({ role: 'owner', iat: Date.now(), exp: expiresAt });
    appendActivityEvent(
      {
        eventType: 'login',
        userId: 'owner-super',
        userName: 'Owner Super Admin',
        contact: fbUser.email,
        role: 'owner',
        method: 'Owner Password',
      },
      storage.activityLogFile,
    );
    res.status(201).json({
      token,
      expiresAt,
      source: 'claimed',
    });
  });

  app.post('/api/owner/verify', (req: Request, res: Response) => {
    const ip = req.ip || 'unknown';
    if (!securityStore.checkRateLimit('ownerVerify', ip, 12, 15 * 60 * 1000)) {
      res.status(429).json({ error: 'Too many verification attempts. Try again in 15 minutes.' });
      return;
    }

    const status = getOwnerPasswordSource(storage.ownerAuthFile);
    if (!status.configured) {
      res.status(400).json({ error: 'Owner password has not been set up yet.' });
      return;
    }

    const password = typeof req.body?.password === 'string' ? req.body.password.trim() : '';
    if (!password || !verifyOwnerPasswordValue(password, storage.ownerAuthFile)) {
      res.status(401).json({ error: 'Wrong password. Please enter the correct owner password.' });
      return;
    }

    const expiresAt = Date.now() + 4 * 60 * 60 * 1000;
    const token = signToken({ role: 'owner', iat: Date.now(), exp: expiresAt });
    appendActivityEvent(
      {
        eventType: 'login',
        userId: 'owner-super',
        userName: 'Owner Super Admin',
        contact: 'Owner Portal',
        role: 'owner',
        method: 'Owner Password',
      },
      storage.activityLogFile,
    );
    res.json({ token, expiresAt, source: status.source });
  });

  // 2. Owner PDF Upload, Delete & Authoritative Catalog Metadata Sync
  app.post(
    '/api/pdfs/upload',
    requireOwnerAuth,
    (req: Request, res: Response, next: NextFunction) => {
      const ip = req.ip || 'unknown';
      if (!securityStore.checkRateLimit('pdfAction', `upload:${ip}`, 30, 10 * 60 * 1000)) {
        res.status(429).json({ error: 'Too many PDF uploads in a short period. Please wait a moment.' });
        return;
      }
      next();
    },
    upload.single('file'),
    async (req: Request, res: Response) => {
      const file = req.file;
      if (!file) {
        res.status(400).json({ error: 'Please attach a PDF file to upload.' });
        return;
      }

      const magic = file.buffer.subarray(0, 5).toString('ascii');
      if (magic !== '%PDF-') {
        res.status(400).json({ error: 'Invalid file format. Only genuine PDF documents are accepted.' });
        return;
      }

      let pageCount = 1;
      try {
        const parsed = await PDFDocument.load(file.buffer, { ignoreEncryption: true });
        pageCount = Math.max(1, parsed.getPageCount());
      } catch {
        res.status(400).json({ error: 'Uploaded PDF appears corrupted or unreadable.' });
        return;
      }

      const pdfFileId = `pdf_${crypto.randomUUID().replace(/-/g, '').slice(0, 24)}`;
      const confinedPath = resolveConfinedPdfPath(pdfFileId, storage.pdfUploadDir);
      if (!confinedPath) {
        res.status(500).json({ error: 'Failed to allocate secure storage path.' });
        return;
      }

      fs.mkdirSync(storage.pdfUploadDir, { recursive: true, mode: 0o750 });
      const tmpPdfPath = `${confinedPath}.${crypto.randomBytes(6).toString('hex')}.tmp`;
      try {
        fs.writeFileSync(tmpPdfPath, file.buffer, { mode: 0o640 });
        fs.renameSync(tmpPdfPath, confinedPath);
      } catch (writeErr) {
        if (fs.existsSync(tmpPdfPath)) {
          fs.unlinkSync(tmpPdfPath);
        }
        throw writeErr;
      }
      const safeName = sanitizePdfFilename(file.originalname);

      res.status(201).json({
        pdfFileId,
        fileName: safeName,
        fileSizeBytes: file.size,
        pageCount,
      });
    },
  );

  app.delete('/api/pdfs/:fileId', requireOwnerAuth, (req: Request, res: Response) => {
    const fileId = String(req.params.fileId || '');
    const confinedPath = resolveConfinedPdfPath(fileId, storage.pdfUploadDir);
    if (!confinedPath) {
      res.status(400).json({ error: 'Invalid PDF file identifier.' });
      return;
    }
    if (fs.existsSync(confinedPath)) {
      fs.unlinkSync(confinedPath);
    }
    res.json({ deleted: true, fileId });
  });

  app.get('/api/catalog/notes', (req: Request, res: Response) => {
    const token = getBearerToken(req);
    const ownerPayload = token ? verifyAppToken<{ role?: string }>(token) : null;
    const isOwner = ownerPayload?.role === 'owner';

    const registry = getCatalogRegistry(false, storage.catalogMetaFile);
    const notes = Object.values(registry)
      .filter((entry) => isOwner || entry.isPublished !== false)
      .map((entry) => ({
        id: entry.noteId,
        title: entry.title,
        subject: entry.subject,
        courseCode: entry.courseCode,
        category: entry.category,
        semester: entry.semester,
        academicYear: entry.academicYear,
        summary: entry.summary,
        topics: entry.topics,
        priceCents: entry.priceCents,
        pageCount: entry.pageCount,
        pdfFileId: entry.pdfFileId,
        fileName: entry.fileName,
        fileSizeBytes: entry.fileSizeBytes ?? 920_000,
        coverVariant: entry.coverVariant ?? 'notes',
        authorName: entry.authorName,
        ownerId: 'owner-super',
        isPublished: entry.isPublished !== false,
        downloadsCount: entry.downloadsCount ?? 0,
        createdAt: entry.createdAt ?? new Date().toISOString(),
        updatedAt: entry.updatedAt ?? new Date().toISOString(),
      }))
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));

    res.json({ notes });
  });

  function buildCatalogEntryFromBody(body: Record<string, unknown>, existingEntry?: CatalogMetaEntry): CatalogMetaEntry | null {
    const noteId = typeof body.noteId === 'string' ? body.noteId.trim() : '';
    const pdfFileId = typeof body.pdfFileId === 'string' ? body.pdfFileId.trim() : '';
    if (!VALID_ID_REGEX.test(noteId) || !VALID_ID_REGEX.test(pdfFileId)) {
      return null;
    }

    const allowedCategories = ['Subject Notes', 'Exam Papers', 'Syllabus', 'Study Guides'];
    const category = allowedCategories.includes(String(body.category))
      ? String(body.category)
      : 'Subject Notes';
    const allowedCovers = ['notes', 'exam', 'syllabus', 'guide'] as const;
    const coverVariant = allowedCovers.includes(body.coverVariant as (typeof allowedCovers)[number])
      ? (body.coverVariant as 'notes' | 'exam' | 'syllabus' | 'guide')
      : 'notes';

    const priceCents = 0;
    const pageCount =
      typeof body.pageCount === 'number' &&
      Number.isInteger(body.pageCount) &&
      body.pageCount >= 1 &&
      body.pageCount <= 2000
        ? body.pageCount
        : 1;
    const fileSizeBytes =
      typeof body.fileSizeBytes === 'number' &&
      Number.isFinite(body.fileSizeBytes) &&
      body.fileSizeBytes >= 1024 &&
      body.fileSizeBytes <= 20_000_000
        ? Math.round(body.fileSizeBytes)
        : 850_000;

    const nowIso = new Date().toISOString();
    return {
      noteId,
      pdfFileId,
      title: String(body.title || 'Untitled Study Material').trim().slice(0, 160),
      subject: String(body.subject || 'General').trim().slice(0, 80),
      courseCode: String(body.courseCode || 'GEN-101').trim().slice(0, 24),
      category,
      semester: String(body.semester || 'Semester 1').trim().slice(0, 40),
      academicYear: String(body.academicYear || '2026-27').trim().slice(0, 16),
      summary: String(body.summary || 'Academic study resource.').trim().slice(0, 1200),
      topics: Array.isArray(body.topics)
        ? body.topics
            .filter((t: unknown): t is string => typeof t === 'string' && t.trim().length > 0)
            .map((t) => t.trim().slice(0, 120))
            .slice(0, 10)
        : [],
      authorName: String(body.authorName || 'Faculty Archive').trim().slice(0, 80),
      priceCents,
      pageCount,
      fileName: sanitizePdfFilename(String(body.fileName || `${noteId}.pdf`)),
      fileSizeBytes,
      coverVariant,
      isPublished: body.isPublished !== false,
      downloadsCount: existingEntry?.downloadsCount ?? 0,
      createdAt: existingEntry?.createdAt ?? nowIso,
      updatedAt: nowIso,
      deleted: false,
    };
  }

  app.post('/api/catalog/sync-meta', requireOwnerAuth, (req: Request, res: Response) => {
    const stored = readJsonFile<Record<string, CatalogMetaEntry>>(storage.catalogMetaFile, {});
    const noteId = typeof req.body?.noteId === 'string' ? req.body.noteId.trim() : '';
    const entry = buildCatalogEntryFromBody(req.body || {}, stored[noteId]);
    if (!entry) {
      res.status(400).json({ error: 'Invalid noteId or pdfFileId.' });
      return;
    }

    stored[entry.noteId] = entry;
    writeJsonFile(storage.catalogMetaFile, stored);
    res.json({ synced: true, noteId: entry.noteId, note: entry });
  });

  app.post('/api/catalog/notes', requireOwnerAuth, (req: Request, res: Response) => {
    const stored = readJsonFile<Record<string, CatalogMetaEntry>>(storage.catalogMetaFile, {});
    const noteId = typeof req.body?.noteId === 'string' ? req.body.noteId.trim() : '';
    const entry = buildCatalogEntryFromBody(req.body || {}, stored[noteId]);
    if (!entry) {
      res.status(400).json({ error: 'Invalid study note payload.' });
      return;
    }

    stored[entry.noteId] = entry;
    writeJsonFile(storage.catalogMetaFile, stored);
    res.status(201).json({ saved: true, noteId: entry.noteId });
  });

  app.patch('/api/catalog/notes/:noteId/publish', requireOwnerAuth, (req: Request, res: Response) => {
    const noteId = String(req.params.noteId || '').trim();
    if (!VALID_ID_REGEX.test(noteId)) {
      res.status(400).json({ error: 'Invalid noteId.' });
      return;
    }

    const registry = getCatalogRegistry(false, storage.catalogMetaFile);
    const current = registry[noteId];
    if (!current) {
      res.status(404).json({ error: 'Study material not found.' });
      return;
    }

    const stored = readJsonFile<Record<string, CatalogMetaEntry>>(storage.catalogMetaFile, {});
    stored[noteId] = {
      ...current,
      isPublished: Boolean(req.body?.isPublished),
      updatedAt: new Date().toISOString(),
    };
    writeJsonFile(storage.catalogMetaFile, stored);
    res.json({ updated: true, noteId, isPublished: stored[noteId].isPublished });
  });

  app.delete('/api/catalog/notes/:noteId', requireOwnerAuth, (req: Request, res: Response) => {
    const noteId = String(req.params.noteId || '').trim();
    if (!VALID_ID_REGEX.test(noteId)) {
      res.status(400).json({ error: 'Invalid noteId.' });
      return;
    }

    const registry = getCatalogRegistry(false, storage.catalogMetaFile);
    const current = registry[noteId];
    if (current && current.pdfFileId.startsWith('pdf_')) {
      const confinedPath = resolveConfinedPdfPath(current.pdfFileId, storage.pdfUploadDir);
      if (confinedPath && fs.existsSync(confinedPath)) {
        fs.unlinkSync(confinedPath);
      }
    }

    const stored = readJsonFile<Record<string, CatalogMetaEntry>>(storage.catalogMetaFile, {});
    const isStarter = STARTER_STUDY_NOTES.some((s) => s.id === noteId);
    if (isStarter) {
      stored[noteId] = {
        ...(current || {
          noteId,
          pdfFileId: noteId,
          title: '',
          subject: '',
          courseCode: '',
          category: 'Subject Notes',
          semester: '',
          academicYear: '',
          summary: '',
          topics: [],
          authorName: '',
          priceCents: 0,
          pageCount: 1,
          fileName: `${noteId}.pdf`,
        }),
        deleted: true,
      };
    } else {
      delete stored[noteId];
    }
    writeJsonFile(storage.catalogMetaFile, stored);
    res.json({ deleted: true, noteId });
  });

  app.post('/api/activity/log', async (req: Request, res: Response) => {
    const ip = req.ip || 'unknown';
    if (!securityStore.checkRateLimit('activityLog', ip, 40, 10 * 60 * 1000)) {
      res.status(429).json({ error: 'Too many activity log requests.' });
      return;
    }

    const caller = await authenticateAppRequest(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication is required to log session activity.' });
      return;
    }

    const eventType =
      req.body?.eventType === 'logout'
        ? 'logout'
        : req.body?.eventType === 'login'
          ? 'login'
          : null;
    if (!eventType) {
      res.status(400).json({ error: 'Valid eventType (login or logout) is required.' });
      return;
    }

    const requestedName =
      typeof req.body?.userName === 'string' ? req.body.userName.trim().slice(0, 100) : '';
    const userName = requestedName || caller.displayName;

    const entry = appendActivityEvent(
      {
        eventType,
        userId: caller.uid,
        userName,
        contact: caller.contact,
        role: caller.role,
        method: caller.authMethod,
      },
      storage.activityLogFile,
    );
    res.status(201).json({ recorded: true, entry });
  });

  app.get('/api/owner/activity', requireOwnerAuth, (_req: Request, res: Response) => {
    const history = readJsonFile<StoredActivityEvent[]>(storage.activityLogFile, []);
    let totalLogins = 0;
    let totalLogouts = 0;
    const latestByUser = new Map<string, 'login' | 'logout'>();

    for (const item of history) {
      if (item.eventType === 'login') totalLogins += 1;
      if (item.eventType === 'logout') totalLogouts += 1;
      if (!latestByUser.has(item.userId)) {
        latestByUser.set(item.userId, item.eventType);
      }
    }

    let currentlyActive = 0;
    for (const status of latestByUser.values()) {
      if (status === 'login') currentlyActive += 1;
    }

    res.json({
      totalLogins,
      totalLogouts,
      uniqueUsers: latestByUser.size,
      currentlyActive,
      history,
    });
  });

  // 0. Server Readiness & Health Check (non-sensitive configuration metadata only)
  app.get('/api/health', (_req: Request, res: Response) => {
    const smsConfig = getSmsProviderConfig();
    const ownerStatus = getOwnerPasswordSource(storage.ownerAuthFile);
    const storageWritable =
      isDirectoryWritable(storage.dataDir) && isDirectoryWritable(storage.pdfUploadDir);
    res.status(storageWritable ? 200 : 503).json({
      status: storageWritable ? 'ok' : 'degraded',
      port: PORT,
      nodeVersion: process.versions.node,
      nodeEnv: process.env.NODE_ENV || 'development',
      firebaseConfigured: Boolean(FIREBASE_PROJECT_ID),
      ownerConfigured: ownerStatus.configured,
      sessionSecretSource: SESSION_SECRET_INFO.source,
      storageMode: storage.mode,
      storageWritable,
      authStatePersisted: true,
      smsProvider: smsConfig ? smsConfig.provider : 'password',
    });
  });

  // 2b. Session Inspection & Immediate Server-Side Token Revocation
  app.get('/api/auth/session', async (req: Request, res: Response) => {
    const caller = await authenticateAppRequest(req);
    if (!caller) {
      res.status(401).json({ authenticated: false, error: 'Session is invalid or expired.' });
      return;
    }
    res.json({
      authenticated: true,
      uid: caller.uid,
      role: caller.role,
      isOwner: caller.isOwner,
      displayName: caller.displayName,
      authMethod: caller.authMethod,
    });
  });

  app.post('/api/auth/logout', async (req: Request, res: Response) => {
    const bearer = getBearerToken(req);
    const caller = await authenticateAppRequest(req);
    let revokedCount = 0;

    if (bearer && revokeAppToken(bearer)) {
      revokedCount += 1;
    }
    const extraOwnerToken =
      typeof req.body?.ownerToken === 'string' ? req.body.ownerToken.trim() : '';
    if (extraOwnerToken && extraOwnerToken !== bearer && revokeAppToken(extraOwnerToken)) {
      revokedCount += 1;
    }

    if (caller) {
      appendActivityEvent(
        {
          eventType: 'logout',
          userId: caller.uid,
          userName: caller.displayName,
          contact: caller.contact,
          role: caller.role,
          method: caller.authMethod,
        },
        storage.activityLogFile,
      );
    }

    res.json({ loggedOut: true, revokedCount });
  });

  // 3. Verified Student Phone Authentication (SMS OTP when provider is verified + Phone & Password)
  app.get('/api/auth/phone/status', async (_req: Request, res: Response) => {
    const hasCustomSender = typeof options.smsSender === 'function';
    if (hasCustomSender) {
      res.json({
        smsConfigured: true,
        provider: 'custom',
        phonePasswordEnabled: true,
        googleLoginAvailable: true,
      });
      return;
    }

    const smsConfig = getSmsProviderConfig();
    if (smsConfig?.provider === 'twilio') {
      const twilioValid = await verifyTwilioCredentialsLive();
      if (twilioValid) {
        res.json({
          smsConfigured: true,
          provider: 'twilio',
          phonePasswordEnabled: true,
          googleLoginAvailable: true,
        });
        return;
      }
      res.json({
        smsConfigured: false,
        provider: 'password',
        phonePasswordEnabled: true,
        googleLoginAvailable: true,
      });
      return;
    }

    if (smsConfig?.provider === 'fast2sms') {
      res.json({
        smsConfigured: true,
        provider: 'fast2sms',
        phonePasswordEnabled: true,
        googleLoginAvailable: true,
      });
      return;
    }

    res.json({
      smsConfigured: false,
      provider: 'password',
      phonePasswordEnabled: true,
      googleLoginAvailable: true,
    });
  });

  app.post('/api/auth/phone/register', (req: Request, res: Response) => {
    const ip = req.ip || 'unknown';
    if (!securityStore.checkRateLimit('phonePassword', `reg-ip:${ip}`, 15, 10 * 60 * 1000)) {
      res.status(429).json({ error: 'Too many account creation attempts. Please wait a few minutes.' });
      return;
    }

    const phone = normalizePhone(typeof req.body?.phone === 'string' ? req.body.phone : '');
    const displayName = typeof req.body?.displayName === 'string' ? req.body.displayName.trim().slice(0, 60) : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!phone) {
      res.status(400).json({ error: 'Enter a valid mobile number (e.g. +919876543210).' });
      return;
    }
    if (displayName.length < 2) {
      res.status(400).json({ error: 'Enter your name or student ID (at least 2 characters).' });
      return;
    }
    if (password.length < 8 || password.length > 128) {
      res.status(400).json({ error: 'Password must be between 8 and 128 characters.' });
      return;
    }

    const accounts = readJsonFile<Record<string, StoredStudentAccount>>(storage.studentAccountsFile, {});
    if (accounts[phone]) {
      res.status(409).json({
        error: 'An account with this phone number already exists. Switch to Sign In and enter your password.',
      });
      return;
    }

    const salt = crypto.randomBytes(16);
    const derived = crypto.scryptSync(password, salt, 64);
    const uid = `phone_${crypto.createHash('sha256').update(phone).digest('hex').slice(0, 20)}`;
    accounts[phone] = {
      uid,
      phone,
      displayName,
      saltHex: salt.toString('hex'),
      hashHex: derived.toString('hex'),
      createdAt: new Date().toISOString(),
    };
    writeJsonFile(storage.studentAccountsFile, accounts, 0o600);

    const expiresAt = Date.now() + 24 * 60 * 60 * 1000;
    const studentToken = signToken({
      role: 'student',
      verified: true,
      uid,
      phone,
      displayName,
      iat: Date.now(),
      exp: expiresAt,
    });

    appendActivityEvent(
      {
        eventType: 'login',
        userId: uid,
        userName: displayName,
        contact: phone,
        role: 'student',
        method: 'Phone Number',
      },
      storage.activityLogFile,
    );

    res.status(201).json({
      uid,
      phoneNumber: phone,
      displayName,
      studentToken,
      expiresAt,
    });
  });

  app.post('/api/auth/phone/login-password', (req: Request, res: Response) => {
    const ip = req.ip || 'unknown';
    if (!securityStore.checkRateLimit('phonePassword', `login-ip:${ip}`, 20, 10 * 60 * 1000)) {
      res.status(429).json({ error: 'Too many sign-in attempts. Please wait a few minutes.' });
      return;
    }

    const phone = normalizePhone(typeof req.body?.phone === 'string' ? req.body.phone : '');
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!phone || !password) {
      res.status(400).json({ error: 'Enter your mobile number and password.' });
      return;
    }

    if (!securityStore.checkRateLimit('phonePassword', `login-phone:${phone}`, 10, 10 * 60 * 1000)) {
      res.status(429).json({ error: 'Too many failed attempts for this number. Please try again later.' });
      return;
    }

    const accounts = readJsonFile<Record<string, StoredStudentAccount>>(storage.studentAccountsFile, {});
    const account = accounts[phone];
    if (!account || !account.saltHex || !account.hashHex) {
      // Equalize timing to mitigate timing-based phone account probing
      crypto.scryptSync(password, DUMMY_SCRYPT_SALT, 64);
      res.status(401).json({
        error: 'No student account found for this phone number. Click "Create Account" to register.',
      });
      return;
    }

    const derived = crypto.scryptSync(password, Buffer.from(account.saltHex, 'hex'), 64);
    const expected = Buffer.from(account.hashHex, 'hex');
    if (derived.length !== expected.length || !crypto.timingSafeEqual(derived, expected)) {
      res.status(401).json({ error: 'Incorrect password. Please try again.' });
      return;
    }

    const expiresAt = Date.now() + 24 * 60 * 60 * 1000;
    const studentToken = signToken({
      role: 'student',
      verified: true,
      uid: account.uid,
      phone: account.phone,
      displayName: account.displayName,
      iat: Date.now(),
      exp: expiresAt,
    });

    appendActivityEvent(
      {
        eventType: 'login',
        userId: account.uid,
        userName: account.displayName,
        contact: account.phone,
        role: 'student',
        method: 'Phone Number',
      },
      storage.activityLogFile,
    );

    res.json({
      uid: account.uid,
      phoneNumber: account.phone,
      displayName: account.displayName,
      studentToken,
      expiresAt,
    });
  });

  app.post('/api/auth/phone/send-otp', async (req: Request, res: Response) => {
    const ip = req.ip || 'unknown';
    if (!securityStore.checkRateLimit('phoneOtpSend', `ip:${ip}`, 10, 10 * 60 * 1000)) {
      res.status(429).json({ error: 'Too many OTP requests. Please wait a few minutes.' });
      return;
    }

    const phone = normalizePhone(typeof req.body?.phone === 'string' ? req.body.phone : '');
    if (!phone) {
      res.status(400).json({ error: 'Enter a valid mobile number (e.g. +919876543210).' });
      return;
    }

    const resendCooldownMs =
      typeof options.otpResendCooldownMs === 'number' && options.otpResendCooldownMs >= 0
        ? options.otpResendCooldownMs
        : 30 * 1000;
    const existingChallenge = securityStore.getOtpChallenge(phone);
    if (
      existingChallenge &&
      resendCooldownMs > 0 &&
      Date.now() - existingChallenge.issuedAt < resendCooldownMs
    ) {
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((resendCooldownMs - (Date.now() - existingChallenge.issuedAt)) / 1000),
      );
      res.setHeader('Retry-After', String(retryAfterSeconds));
      res.status(429).json({
        error: `Please wait ${retryAfterSeconds}s before requesting another OTP code.`,
        retryAfterSeconds,
      });
      return;
    }

    if (!securityStore.checkRateLimit('phoneOtpSend', `phone:${phone}`, 5, 10 * 60 * 1000)) {
      res.status(429).json({ error: 'Too many OTP codes requested for this number. Please wait.' });
      return;
    }

    const smsConfig = getSmsProviderConfig();
    const sender = options.smsSender ?? (smsConfig ? sendRealSmsOtp : null);
    if (!sender) {
      res.status(422).json({
        error:
          'Server SMS gateway is not configured. Use Phone Number + Password or Google Login.',
        code: 'SMS_NOT_CONFIGURED',
        fallbackToFirebase: true,
      });
      return;
    }

    const otpCode = String(crypto.randomInt(100000, 1000000));
    const saltHex = crypto.randomBytes(16).toString('hex');
    const otpHashHex = crypto
      .createHash('sha256')
      .update(`${saltHex}:${otpCode}`)
      .digest('hex');

    const rawName = typeof req.body?.displayName === 'string' ? req.body.displayName.trim() : '';
    const otpTtlMs =
      typeof options.otpTtlMs === 'number' && options.otpTtlMs > 0
        ? options.otpTtlMs
        : 5 * 60 * 1000;

    try {
      await sender(phone, otpCode);
    } catch (err) {
      res.status(422).json({
        error: err instanceof Error ? err.message : 'Failed to send SMS OTP.',
        code: 'SMS_DELIVERY_FAILED',
      });
      return;
    }

    const now = Date.now();
    securityStore.setOtpChallenge(phone, {
      saltHex,
      otpHashHex,
      issuedAt: now,
      expiresAt: now + otpTtlMs,
      attempts: 0,
      displayName: rawName.slice(0, 60),
    });

    res.json({
      sent: true,
      maskedPhone: maskPhoneNumber(phone),
      expiresInSeconds: Math.max(1, Math.round(otpTtlMs / 1000)),
      resendCooldownSeconds: Math.round(resendCooldownMs / 1000),
    });
  });

  app.post('/api/auth/phone/verify-otp', (req: Request, res: Response) => {
    const ip = req.ip || 'unknown';
    if (!securityStore.checkRateLimit('phoneOtpVerify', `ip:${ip}`, 20, 10 * 60 * 1000)) {
      res.status(429).json({ error: 'Too many OTP verification attempts. Please wait a few minutes.' });
      return;
    }

    const phone = normalizePhone(typeof req.body?.phone === 'string' ? req.body.phone : '');
    const otp = typeof req.body?.otp === 'string' ? req.body.otp.trim() : '';
    if (!phone || !/^[0-9]{6}$/.test(otp)) {
      res.status(400).json({ error: 'Enter a valid mobile number and 6-digit OTP code.' });
      return;
    }

    const challenge = securityStore.getOtpChallenge(phone);
    if (!challenge) {
      res.status(401).json({
        error: 'No active OTP verification request for this number. Please request a new code.',
      });
      return;
    }

    if (Date.now() > challenge.expiresAt) {
      securityStore.deleteOtpChallenge(phone);
      res.status(410).json({ error: 'OTP code expired. Please request a new verification code.' });
      return;
    }

    if (challenge.attempts >= 5) {
      securityStore.deleteOtpChallenge(phone);
      res.status(429).json({ error: 'Too many incorrect OTP attempts. Please request a new code.' });
      return;
    }

    challenge.attempts += 1;
    const candidateHash = crypto
      .createHash('sha256')
      .update(`${challenge.saltHex}:${otp}`)
      .digest();
    const expectedHash = Buffer.from(challenge.otpHashHex, 'hex');

    if (candidateHash.length !== expectedHash.length || !crypto.timingSafeEqual(candidateHash, expectedHash)) {
      securityStore.setOtpChallenge(phone, challenge);
      const attemptsRemaining = Math.max(0, 5 - challenge.attempts);
      res.status(401).json({
        error:
          attemptsRemaining > 0
            ? `Incorrect OTP code. ${attemptsRemaining} attempt${attemptsRemaining === 1 ? '' : 's'} remaining.`
            : 'Incorrect OTP code. Please request a new verification code.',
        attemptsRemaining,
      });
      return;
    }

    // One-time use: consume challenge immediately
    securityStore.deleteOtpChallenge(phone);

    const rawName = typeof req.body?.displayName === 'string' ? req.body.displayName.trim() : '';
    const uid = `phone_${crypto.createHash('sha256').update(phone).digest('hex').slice(0, 20)}`;
    const displayName =
      rawName.slice(0, 60) || challenge.displayName || `Student (${phone.slice(-4)})`;
    const expiresAt = Date.now() + 24 * 60 * 60 * 1000;
    const studentToken = signToken({
      role: 'student',
      verified: true,
      uid,
      phone,
      displayName,
      iat: Date.now(),
      exp: expiresAt,
    });

    appendActivityEvent(
      {
        eventType: 'login',
        userId: uid,
        userName: displayName,
        contact: phone,
        role: 'student',
        method: 'Phone OTP',
      },
      storage.activityLogFile,
    );

    res.json({
      uid,
      phoneNumber: phone,
      displayName,
      studentToken,
      expiresAt,
    });
  });

  // 4. Authenticated Signed Download Token Minting (blocks unauthenticated callers & unpublished drafts)
  app.post('/api/pdfs/download-token', async (req: Request, res: Response) => {
    const ip = req.ip || 'unknown';
    if (!securityStore.checkRateLimit('pdfAction', `dl-token:${ip}`, 60, 10 * 60 * 1000)) {
      res.status(429).json({ error: 'Too many download requests. Please wait a moment.' });
      return;
    }

    const caller = await authenticateAppRequest(req);
    if (!caller) {
      res.status(401).json({ error: 'Sign in with a verified account to download study materials.' });
      return;
    }

    const noteId = typeof req.body?.noteId === 'string' ? req.body.noteId.trim() : '';
    if (!VALID_ID_REGEX.test(noteId)) {
      res.status(400).json({ error: 'A valid noteId is required.' });
      return;
    }

    const registry = getCatalogRegistry(false, storage.catalogMetaFile);
    const meta = registry[noteId];
    if (!meta || !meta.pdfFileId || !VALID_ID_REGEX.test(meta.pdfFileId)) {
      res.status(404).json({ error: 'PDF resource could not be located.' });
      return;
    }

    if (meta.isPublished === false && !caller.isOwner) {
      res.status(403).json({
        error: 'This study material is currently unpublished and cannot be downloaded.',
      });
      return;
    }

    // Short-lived 15-minute signed download URL token
    const expiresAt = Date.now() + 15 * 60 * 1000;
    const downloadToken = signToken({
      purpose: 'pdf-download',
      pdfFileId: meta.pdfFileId,
      noteId,
      buyerId: caller.uid,
      issuedByOwner: caller.isOwner,
      receipt: 'OPEN-ACCESS',
      exp: expiresAt,
    });

    res.json({ downloadToken, expiresAt });
  });

  // 5. PDF Preview (1-Page Watermarked) & Full Download (Token Verified)
  app.get('/api/pdfs/:fileId/preview', async (req: Request, res: Response) => {
    const fileId = String(req.params.fileId || '');
    const confinedPath = resolveConfinedPdfPath(fileId, storage.pdfUploadDir);
    if (!confinedPath) {
      res.status(400).json({ error: 'Invalid PDF identifier.' });
      return;
    }

    const catalogEntry = findCatalogEntryByPdfId(fileId, storage.catalogMetaFile);
    if (catalogEntry && catalogEntry.isPublished === false) {
      const caller = await authenticateAppRequest(req);
      const queryOwnerToken = typeof req.query.ownerToken === 'string' ? req.query.ownerToken : '';
      const queryOwnerPayload = queryOwnerToken
        ? verifyAppToken<{ role?: string }>(queryOwnerToken)
        : null;
      const isAuthorizedOwner = caller?.isOwner === true || queryOwnerPayload?.role === 'owner';
      if (!isAuthorizedOwner) {
        res.status(403).json({ error: 'This draft study material is unpublished.' });
        return;
      }
    }

    const meta = catalogEntry || {
      noteId: fileId,
      pdfFileId: fileId,
      title: 'StudyNotes Document',
      subject: 'Academic Archive',
      courseCode: 'ARCHIVE',
      category: 'Subject Notes',
      semester: 'Current Term',
      academicYear: '2026-27',
      summary: 'Sample first-page preview generated by StudyNotes.',
      topics: ['Course Outline & Key Derivations'],
      authorName: 'StudyNotes',
      priceCents: 0,
      pageCount: 12,
      fileName: `${fileId}.pdf`,
    };

    try {
      const pdfBytes = fs.existsSync(confinedPath)
        ? await createPreviewFromUploadedPdf(confinedPath, meta.title)
        : await generateAcademicPdfBytes(meta, { previewOnly: true });

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="preview-${sanitizePdfFilename(meta.fileName)}"`);
      res.setHeader('Cache-Control', 'private, max-age=300');
      res.send(Buffer.from(pdfBytes));
    } catch {
      res.status(500).json({ error: 'Could not generate PDF preview.' });
    }
  });

  app.get('/api/pdfs/:fileId/download', async (req: Request, res: Response) => {
    const fileId = String(req.params.fileId || '');
    const token = typeof req.query.token === 'string' ? req.query.token : '';
    const confinedPath = resolveConfinedPdfPath(fileId, storage.pdfUploadDir);

    if (!confinedPath) {
      res.status(400).json({ error: 'Invalid PDF identifier.' });
      return;
    }

    const payload = verifyAppToken<{
      purpose?: string;
      pdfFileId?: string;
      issuedByOwner?: boolean;
      receipt?: string;
    }>(token);

    if (!payload || payload.purpose !== 'pdf-download' || payload.pdfFileId !== fileId) {
      res.status(403).json({ error: 'A valid download token is required to download this PDF.' });
      return;
    }

    const catalogEntry = findCatalogEntryByPdfId(fileId, storage.catalogMetaFile);
    if (catalogEntry && catalogEntry.isPublished === false && payload.issuedByOwner !== true) {
      res.status(403).json({ error: 'This study material is currently unpublished.' });
      return;
    }

    const meta = catalogEntry || {
      noteId: fileId,
      pdfFileId: fileId,
      title: 'StudyNotes Material',
      subject: 'Academic Archive',
      courseCode: 'STUDY',
      category: 'Subject Notes',
      semester: 'Current Term',
      academicYear: '2026-27',
      summary: 'Authorized student copy downloaded from StudyNotes.',
      topics: ['Core Notes & Summary'],
      authorName: 'StudyNotes',
      priceCents: 0,
      pageCount: 10,
      fileName: `${fileId}.pdf`,
    };

    try {
      const safeFileName = sanitizePdfFilename(meta.fileName);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${safeFileName}"`);
      res.setHeader('Cache-Control', 'no-store');

      if (fs.existsSync(confinedPath)) {
        const stat = fs.statSync(confinedPath);
        if (stat.isFile()) {
          res.setHeader('Content-Length', String(stat.size));
          const stream = fs.createReadStream(confinedPath);
          stream.on('error', () => {
            if (!res.headersSent) {
              res.status(500).json({ error: 'Failed to read stored PDF file.' });
            } else {
              res.end();
            }
          });
          stream.pipe(res);
          return;
        }
      }

      const generated = await generateAcademicPdfBytes(meta, {
        previewOnly: false,
        buyerReceipt: payload.receipt,
      });
      res.send(Buffer.from(generated));
    } catch {
      res.status(500).json({ error: 'Failed to prepare downloadable PDF.' });
    }
  });

  // Return clean JSON 404 for unknown /api/* routes instead of falling through to SPA HTML
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Error middleware: always return JSON for /api/* routes (never Express HTML error pages)
  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (err && typeof err === 'object' && 'code' in err && (err as { code?: string }).code === 'LIMIT_FILE_SIZE') {
      res.status(413).json({ error: 'PDF file exceeds the 15 MB upload limit.' });
      return;
    }
    if (req.path.startsWith('/api')) {
      const status =
        err &&
        typeof err === 'object' &&
        'status' in err &&
        typeof (err as { status?: unknown }).status === 'number'
          ? (err as { status: number }).status
          : 500;
      const message =
        status === 400
          ? 'Malformed request payload.'
          : 'An unexpected server error occurred. Please try again.';
      res.status(status >= 400 && status < 600 ? status : 500).json({ error: message });
      return;
    }
    next(err);
  });

  return app;
}

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';
  const app = createApp();
  const listenPort = resolveServerPort();

  if (!isDirectoryWritable(DEFAULT_STORAGE.dataDir) || !isDirectoryWritable(DEFAULT_STORAGE.pdfUploadDir)) {
    console.error(
      '[Startup] Storage directories are not writable. Check STORAGE_DIR mount permissions before serving traffic.',
    );
  }

  if (isProd) {
    if (SESSION_SECRET_INFO.source !== 'env') {
      console.warn(
        '[Startup] OWNER_SESSION_SECRET env var is not set; using persisted key file. Set OWNER_SESSION_SECRET for multi-instance deployments.',
      );
    }
    if (process.env.RENDER === 'true' && DEFAULT_STORAGE.mode !== 'custom-persistent') {
      console.warn(
        '[Startup] Running on Render without STORAGE_DIR set. Mount a Render Persistent Disk (e.g. /var/data) and set STORAGE_DIR=/var/data so uploaded PDFs persist across redeploys.',
      );
    }
  }

  // Mount Vite middleware in development or static dist in production
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(ROOT_DIR, 'dist');
    const indexHtmlPath = path.resolve(distDir, 'index.html');
    if (!fs.existsSync(indexHtmlPath)) {
      console.warn('Warning: dist/index.html not found. Run "npm run build" before starting in production.');
    }
    app.use(
      '/assets',
      express.static(path.resolve(distDir, 'assets'), {
        immutable: true,
        maxAge: '1y',
      }),
    );
    app.use(
      express.static(distDir, {
        index: false,
        maxAge: '1h',
      }),
    );
    app.get('*', (_req: Request, res: Response) => {
      if (!fs.existsSync(indexHtmlPath)) {
        res.status(503).send('Application build not found. Run "npm run build" before starting.');
        return;
      }
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(indexHtmlPath);
    });
  }

  const server = app.listen(listenPort, '0.0.0.0', () => {
    const address = server.address();
    const activePort = typeof address === 'object' && address ? address.port : listenPort;
    console.log(
      `FolioDesk server listening on http://0.0.0.0:${activePort} (env=${process.env.NODE_ENV || 'development'}, storage=${DEFAULT_STORAGE.mode}, node=${process.versions.node})`,
    );
  });

  server.on('error', (err) => {
    console.error('Server startup error:', err);
    process.exit(1);
  });

  const shutdown = (signal: string) => {
    console.log(`Received ${signal}; closing HTTP server gracefully...`);
    clearInterval(securityCleanupTimer);
    server.close(() => {
      process.exit(0);
    });
    const forceTimer = setTimeout(() => {
      process.exit(1);
    }, 10_000);
    forceTimer.unref();
  };

  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));
}

const isMainModule =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMainModule && process.env.SECURITY_TEST_MODE !== 'true') {
  startServer().catch((err) => {
    console.error('Fatal error during server startup:', err);
    process.exit(1);
  });
}
