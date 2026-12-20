import path from 'node:path';

export const ROOT = path.resolve(import.meta.dirname, '../..');

export function resolveExperimentContext(argv = process.argv.slice(2)) {
  let expId = process.env.EXP || 'electric-bell';
  for (let i = 0; i < argv.length; i++) {
    if ((argv[i] === '--exp' || argv[i] === '-e') && argv[i + 1]) {
      expId = argv[i + 1];
      break;
    }
    if (argv[i].startsWith('--exp=')) {
      expId = argv[i].slice('--exp='.length);
      break;
    }
  }

  // A lesson owns its behavior and URL. The light atlas and mesh are built
  // once against the same set of interchangeable physical components.
  const sharedKit = [
    'circuit-states',
    'series-parallel-circuit',
    'ammeter',
    'current-law',
    'voltmeter',
    'voltage-law',
    'resistance-factors',
    'rheostat',
    'resistance-measurement',
    'lamp-power',
  ];
  if (sharedKit.includes(expId)) expId = 'circuit-bench';
  const expDir = path.join(ROOT, 'assets', 'experiments', expId);
  const buildDir = path.join(expDir, 'build');
  return {
    expId,
    expDir,
    buildDir,
    scultaSource: path.join(expDir, 'model.sculta'),
    scultaOutDir: path.join(buildDir, 'sculta'),
    scultaGlb: path.join(buildDir, 'sculta', `${expId}-sculta.glb`),
    blenderScript: path.join(expDir, 'bake.py'),
    blenderOutDir: path.join(buildDir, 'blender'),
    bakedGlb: path.join(buildDir, 'blender', `${expId}-baked.glb`),
    preserveNodesJson: path.join(expDir, 'preserve-nodes.json'),
    publicModelGlb: path.join(ROOT, 'public', 'models', `${expId}.glb`),
    optReportJson: path.join(buildDir, 'optimization-report.json'),
  };
}
