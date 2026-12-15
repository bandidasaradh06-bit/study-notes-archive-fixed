#!/usr/bin/env node
/**
 * StudyNotes Pre-Deployment Verification Script
 *
 * Verifies:
 *  1. Node.js runtime >= 22.18.0 (required by the configured production runtime)
 *  2. Project dependencies & deployment configuration files (Firebase, Render, .env.example)
 *  3. TypeScript static type-checking (`npm run lint`)
 *  4. Firestore Security Rules linting (`npm run lint:rules`)
 *  5. Production client bundle build & dist/ integrity (`npm run build`)
 *  6. Full security, persistent storage, OTP, session, live Firebase & production startup suite (`npm run test:security`)
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const ROOT = process.cwd();
const MIN_NODE_MAJOR = 22;
const MIN_NODE_MINOR = 18;

const results = [];

function record(name, passed, detail, durationMs) {
  results.push({ name, passed, detail, durationMs });
  const icon = passed ? 'PASS' : 'FAIL';
  console.log(`[${icon}] ${name} (${durationMs}ms)${detail ? ` — ${detail}` : ''}`);
}

function runCommandStep(name, command, args, extraEnv = {}) {
  const start = Date.now();
  const proc = spawnSync(command, args, {
    cwd: ROOT,
    env: { ...process.env, ...extraEnv },
    encoding: 'utf8',
    stdio: 'pipe',
  });
  const durationMs = Date.now() - start;

  if (proc.status === 0) {
    record(name, true, '', durationMs);
    return true;
  }

  const output = [proc.stdout, proc.stderr].filter(Boolean).join('\n').trim();
  const tail = output.split('\n').slice(-20).join('\n');
  record(name, false, `exit code ${proc.status ?? 'unknown'}`, durationMs);
  if (tail) {
    console.error(`\n--- ${name} output ---\n${tail}\n`);
  }
  return false;
}

function checkNodeVersion() {
  const start = Date.now();
  const raw = process.versions.node;
  const [majorStr, minorStr] = raw.split('.');
  const major = Number.parseInt(majorStr, 10);
  const minor = Number.parseInt(minorStr, 10);
  const ok = major > MIN_NODE_MAJOR || (major === MIN_NODE_MAJOR && minor >= MIN_NODE_MINOR);
  const nativeUnflagged = major > 22 || (major === 22 && minor >= 18);
  record(
    'Node.js Runtime Version',
    ok,
    ok
      ? nativeUnflagged
        ? `v${raw} (>= 22.18.0 — supported by the configured Node.js runtime)`
        : `v${raw} (>= ${MIN_NODE_MAJOR}.${MIN_NODE_MINOR}.0 — meets the configured Node.js 22.18.0 minimum)`
      : `v${raw} found; upgrade to Node >= ${MIN_NODE_MAJOR}.${MIN_NODE_MINOR}.0`,
    Date.now() - start,
  );
  return ok;
}

function checkProjectConfigAndDeps() {
  const start = Date.now();
  const issues = [];

  if (!fs.existsSync(path.resolve(ROOT, 'node_modules'))) {
    issues.push('node_modules directory missing (run npm install)');
  }

  const requiredFiles = [
    'package.json',
    'server.ts',
    'src/data/seedNotes.ts',
    'firestore.rules',
    'firebase-applet-config.json',
    'firebase-blueprint.json',
    'render.yaml',
    '.node-version',
    '.env.example',
    'DEPLOYMENT_CHECKLIST.md',
  ];
  for (const rel of requiredFiles) {
    if (!fs.existsSync(path.resolve(ROOT, rel))) {
      issues.push(`Missing required file: ${rel}`);
    }
  }

  try {
    const pkg = JSON.parse(fs.readFileSync(path.resolve(ROOT, 'package.json'), 'utf8'));
    if (pkg?.scripts?.start !== 'node dist/server.mjs') {
      issues.push(`package.json scripts.start must be \"node dist/server.mjs\" (got \"${pkg?.scripts?.start || ''}\")`);
    }
    if (pkg?.scripts?.build !== 'vite build && npm run build:server') {
      issues.push('package.json scripts.build must build both the Vite client and compiled Express server');
    }
    if (!pkg?.engines?.node) {
      issues.push('package.json engines.node is missing');
    }
  } catch (err) {
    issues.push(`Could not parse package.json: ${err instanceof Error ? err.message : String(err)}`);
  }

  try {
    const fb = JSON.parse(fs.readFileSync(path.resolve(ROOT, 'firebase-applet-config.json'), 'utf8'));
    if (!fb?.projectId || !fb?.apiKey || !fb?.firestoreDatabaseId) {
      issues.push('firebase-applet-config.json is missing projectId, apiKey, or firestoreDatabaseId');
    }
  } catch (err) {
    issues.push(`Could not parse firebase-applet-config.json: ${err instanceof Error ? err.message : String(err)}`);
  }

  const ok = issues.length === 0;
  record(
    'Dependencies & Deployment Config',
    ok,
    ok ? 'All required config files and node_modules verified' : issues.join('; '),
    Date.now() - start,
  );
  return ok;
}

function checkDistOutput() {
  const start = Date.now();
  const distIndex = path.resolve(ROOT, 'dist', 'index.html');
  const distAssets = path.resolve(ROOT, 'dist', 'assets');
  const serverBundle = path.resolve(ROOT, 'dist', 'server.mjs');
  const indexExists = fs.existsSync(distIndex) && fs.statSync(distIndex).size > 100;
  const assetFiles = fs.existsSync(distAssets) ? fs.readdirSync(distAssets) : [];
  const hasJs = assetFiles.some((f) => f.endsWith('.js'));
  const hasCss = assetFiles.some((f) => f.endsWith('.css'));
  const ok = indexExists && hasJs && hasCss && fs.existsSync(serverBundle) && fs.statSync(serverBundle).size > 100;
  record(
    'Production Bundle Artifacts (dist/)',
    ok,
    ok
      ? `dist/index.html + ${assetFiles.length} client assets + compiled dist/server.mjs verified`
      : 'Client bundle or compiled dist/server.mjs missing after npm run build',
    Date.now() - start,
  );
  return ok;
}

console.log('\n==============================================================');
console.log('  StudyNotes Pre-Deployment Verification');
console.log('==============================================================\n');

const npmBin = process.platform === 'win32' ? 'npm.cmd' : 'npm';

let allOk = true;
allOk = checkNodeVersion() && allOk;
allOk = checkProjectConfigAndDeps() && allOk;

if (allOk) {
  allOk = runCommandStep('TypeScript Check (tsc --noEmit)', npmBin, ['run', 'lint']) && allOk;
  allOk = runCommandStep('Firestore Security Rules Lint', npmBin, ['run', 'lint:rules']) && allOk;
  const built = runCommandStep('Client & Server Production Build', npmBin, ['run', 'build']);
  allOk = built && allOk;
  if (built) {
    allOk = checkDistOutput() && allOk;
  }
  allOk =
    runCommandStep('Security, Storage, OTP, Session, Firebase & Startup Suite', npmBin, [
      'run',
      'test:security',
    ]) && allOk;
}

const passedCount = results.filter((r) => r.passed).length;
console.log('\n--------------------------------------------------------------');
console.log(`Pre-Deployment Summary: ${passedCount}/${results.length} checks passed.`);
console.log('--------------------------------------------------------------\n');

if (!allOk) {
  console.error('Pre-deployment verification FAILED. Fix the issues above before deploying.\n');
  process.exit(1);
}

console.log('Pre-deployment verification PASSED. Ready to deploy.\n');
