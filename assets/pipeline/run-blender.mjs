import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { ROOT, resolveExperimentContext } from './cli-args.mjs';

const ctx = resolveExperimentContext();

if (!fs.existsSync(ctx.blenderScript)) {
  console.error(`Blender bake script not found for experiment "${ctx.expId}":`, ctx.blenderScript);
  process.exit(1);
}

const candidates = [
  process.env.BLENDER_BIN,
  '/Applications/Blender.app/Contents/MacOS/Blender',
  'C:\\Program Files\\Blender Foundation\\Blender 5.3\\blender.exe',
  'C:\\Program Files\\Blender Foundation\\Blender 5.0\\blender.exe',
  'C:\\Program Files\\Blender Foundation\\Blender 4.5\\blender.exe',
  'blender',
].filter(Boolean);

const blenderExe = candidates.find(p => p === 'blender' || fs.existsSync(p));
if (!blenderExe) {
  console.error('Blender executable not found. Set BLENDER_BIN environment variable.');
  process.exit(1);
}

console.log(`=== Blender Headless Bake [${ctx.expId}] (${blenderExe}) ===`);
execFileSync(blenderExe, ['--background', '--factory-startup', '--python-exit-code', '1', '--python', ctx.blenderScript], {
  cwd: ROOT,
  stdio: 'inherit',
  env: { ...process.env, EXP: ctx.expId },
});
