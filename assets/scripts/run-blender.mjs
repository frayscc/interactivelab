import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '../..');
const SCRIPT = path.join(ROOT, 'assets/scripts/blender_refine_bake.py');

const candidates = [
  process.env.BLENDER_BIN,
  'C:\\Program Files\\Blender Foundation\\Blender 5.3\\blender.exe',
  'C:\\Program Files\\Blender Foundation\\Blender 5.0\\blender.exe',
  'C:\\Program Files\\Blender Foundation\\Blender 4.5\\blender.exe',
  'C:\\Program Files\\Blender Foundation\\Blender 4.3\\blender.exe',
  'C:\\Program Files\\Blender Foundation\\Blender 4.2\\blender.exe',
  'blender',
].filter(Boolean);

const blenderExe = candidates.find(p => p === 'blender' || fs.existsSync(p));
if (!blenderExe) {
  console.error('Blender executable not found. Set BLENDER_BIN environment variable.');
  process.exit(1);
}

console.log(`=== Running Blender Headless (${blenderExe}) ===`);
execFileSync(blenderExe, ['--background', '--factory-startup', '--python', SCRIPT], {
  cwd: ROOT,
  stdio: 'inherit',
});
