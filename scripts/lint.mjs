import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { build } from 'esbuild';

const ROOT = process.cwd();
const JS_TARGETS = [
  'server.js',
  'routes',
  'services',
  'tests',
  'scripts',
  'public/js',
];

const IGNORE_FILES = new Set([
  path.normalize('public/js/recharts-dashboard.bundle.js'),
]);

function collectJsFiles(targetPath) {
  const full = path.join(ROOT, targetPath);
  if (!fs.existsSync(full)) return [];
  const stat = fs.statSync(full);
  if (stat.isFile()) return [targetPath];

  const out = [];
  for (const entry of fs.readdirSync(full, { withFileTypes: true })) {
    const rel = path.join(targetPath, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectJsFiles(rel));
    } else if (/\.(js|mjs|cjs)$/i.test(entry.name) && !IGNORE_FILES.has(path.normalize(rel))) {
      out.push(rel);
    }
  }
  return out;
}

const filesToCheck = JS_TARGETS.flatMap(collectJsFiles);
let checkedCount = 0;

for (const relPath of filesToCheck) {
  const fullPath = path.join(ROOT, relPath);
  // public/js browser scripts are classic scripts (not ESM) on disk, while server/routes/services/tests are ESM
  const isBrowserClassic = path.normalize(relPath).startsWith(path.normalize('public/js'));
  if (!isBrowserClassic) {
    execFileSync(process.execPath, ['--check', fullPath], { stdio: 'inherit' });
  } else {
    // Parse syntax cleanly via esbuild transform for classic browser scripts
    const source = fs.readFileSync(fullPath, 'utf8');
    const esbuild = await import('esbuild');
    await esbuild.transform(source, { loader: 'js', sourcefile: relPath });
  }
  checkedCount++;
}

// Validate JSON datasets and config files
const jsonFiles = [
  'package.json',
  'firebase-applet-config.json',
  'firebase-blueprint.json',
  'metadata.json',
  ...fs.readdirSync(path.join(ROOT, 'data'))
    .filter((f) => f.endsWith('.json'))
    .map((f) => path.join('data', f)),
];

for (const relJson of jsonFiles) {
  const fullJson = path.join(ROOT, relJson);
  if (fs.existsSync(fullJson)) {
    JSON.parse(fs.readFileSync(fullJson, 'utf8'));
  }
}

// Verify React JSX dashboard compiles cleanly without writing artifacts
await build({
  entryPoints: [path.join(ROOT, 'src/dashboard/index.jsx')],
  bundle: true,
  write: false,
  format: 'iife',
  logLevel: 'silent',
});

console.log(`✅ Lint checks passed (${checkedCount} JS/MJS/CJS files, ${jsonFiles.length} JSON files, and React JSX entry verified).`);
