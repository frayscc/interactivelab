// Forward one experiment to every stage. Appending --exp to a chain of
// shell commands previously selected the target only for the final command.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolveExperimentContext, ROOT } from './cli-args.mjs';

const ctx = resolveExperimentContext();
if (!/^[a-z0-9-]+$/.test(ctx.expId) || !existsSync(ctx.scultaSource))
  throw Error('Unknown experiment ' + ctx.expId);
const run = (file) =>
  execFileSync(process.execPath, ['assets/pipeline/' + file, '--exp', ctx.expId], {
    cwd: ROOT,
    stdio: 'inherit',
  });
run('build-sculta.mjs');
run('run-blender.mjs');
run('optimize-glb.mjs');
if (ctx.expId === 'four-stroke-engine') {
  execFileSync(process.execPath, ['assets/experiments/four-stroke-engine/tour/build.mjs'], {
    cwd: ROOT, stdio: 'inherit',
  });
}
if (ctx.expId === 'ampere-rule') run('build-right-hand.mjs');
if (ctx.expId === 'electric-bell') {
  // The original E atlas is valid only for the benchmark triangle order.
  // Asset changes beyond the plate require the separate D+ delivery bake.
  run('refresh-bell-plate.mjs');
} else {
  run('bake-instrument-light.mjs');
  execFileSync(
    process.env.BLENDER_BIN || 'blender',
    [
      '-b',
      '--factory-startup',
      '--python-exit-code',
      '1',
      '-P',
      'assets/pipeline/bake-classroom-ground.py',
      '--',
      ctx.expId,
    ],
    { cwd: ROOT, stdio: 'inherit' },
  );
}
