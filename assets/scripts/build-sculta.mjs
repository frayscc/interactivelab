import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '../..');
const SOURCE = path.join(ROOT, 'assets/source/sculta/electric-bell.sculta');
const OUT_DIR = path.join(ROOT, 'assets/source/sculta');
const OUT_GLB = path.join(OUT_DIR, 'electric-bell-sculta.glb');
const OUT_QUAD = path.join(OUT_DIR, 'preview-quad.png');
const OUT_ISO = path.join(OUT_DIR, 'preview-iso.png');
const OUT_TOP = path.join(OUT_DIR, 'preview-top.png');
const OUT_SVG = path.join(OUT_DIR, 'blueprint.svg');

// Prefer local installed sculta-3d CLI binary for deterministic reproducible runs
const scultaBin = path.join(ROOT, 'node_modules/sculta-3d/bin/sculta.mjs');
if (!fs.existsSync(scultaBin)) {
  console.error('sculta-3d CLI not found at:', scultaBin);
  process.exit(1);
}

function runSculta(args) {
  console.log('> node', path.relative(ROOT, scultaBin), args.join(' '));
  return execFileSync(process.execPath, [scultaBin, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

console.log('=== Sculta 3D Parametric Asset Build ===');
console.log('Version:', runSculta(['--version']).trim());

// 1. Strict manifold eval + multi-part scene GLB + 4-view quad studio render + SVG blueprint
const evalOut = runSculta([
  'eval',
  '--strict',
  '--critique',
  '--scene',
  '--out', OUT_GLB,
  '--render', OUT_QUAD,
  '--view', 'quad',
  '--draw', OUT_SVG,
  SOURCE,
]);
console.log(evalOut);

// 2. Additional hero iso & top studio previews for visual inspection
runSculta(['eval', '--strict', '--scene', '--render', OUT_ISO, '--view', 'iso', SOURCE]);
runSculta(['eval', '--strict', '--scene', '--render', OUT_TOP, '--view', 'top', SOURCE]);

// 3. Deterministic craftsmanship lint
try {
  const lintOut = runSculta(['lint', '--json', SOURCE]);
  fs.writeFileSync(path.join(OUT_DIR, 'lint-report.json'), lintOut, 'utf8');
  console.log('Lint report saved -> assets/source/sculta/lint-report.json');
} catch (err) {
  console.warn('Lint returned warnings:', err.stdout || err.message);
}

const glbSize = (fs.statSync(OUT_GLB).size / 1024).toFixed(1);
console.log(`SUCCESS: Exported ${path.relative(ROOT, OUT_GLB)} (${glbSize} KB) + multi-view PNGs + SVG blueprint.`);
