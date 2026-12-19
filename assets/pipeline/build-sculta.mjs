import { assembleSculta } from './assemble-sculta.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ROOT, resolveExperimentContext } from './cli-args.mjs';

const ctx = resolveExperimentContext();
fs.mkdirSync(ctx.scultaOutDir, { recursive: true });

if (!fs.existsSync(ctx.scultaSource)) {
  console.error(`Sculta source not found for experiment "${ctx.expId}":`, ctx.scultaSource);
  process.exit(1);
}

const assembled = assembleSculta(ctx);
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

console.log(`=== Sculta 3D Build [${ctx.expId}] ===`);
console.log('Version:', runSculta(['--version']).trim());

const outQuad = path.join(ctx.scultaOutDir, 'preview-quad.png');
const outIso = path.join(ctx.scultaOutDir, 'preview-iso.png');
const outTop = path.join(ctx.scultaOutDir, 'preview-top.png');
const outSvg = path.join(ctx.scultaOutDir, 'blueprint.svg');

const evalOut = runSculta([
  'eval',
  '--strict',
  '--critique',
  '--scene',
  '--out', ctx.scultaGlb,
  '--render', outQuad,
  '--view', 'quad',
  '--draw', outSvg,
  assembled,
]);
console.log(evalOut);

runSculta(['eval', '--strict', '--scene', '--render', outIso, '--view', 'iso', assembled]);
runSculta(['eval', '--strict', '--scene', '--render', outTop, '--view', 'top', assembled]);

try {
  const lintOut = runSculta(['lint', '--json', assembled]);
  fs.writeFileSync(path.join(ctx.scultaOutDir, 'lint-report.json'), lintOut, 'utf8');
} catch (err) {
  console.warn('Lint returned warnings:', err.stdout || err.message);
}

const glbSize = (fs.statSync(ctx.scultaGlb).size / 1024).toFixed(1);
console.log(`SUCCESS [${ctx.expId}]: Exported ${path.relative(ROOT, ctx.scultaGlb)} (${glbSize} KB)`);
