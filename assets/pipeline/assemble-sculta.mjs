// Sculta-Pipe has no source imports. Resolve named parts before *every* CAD
// operation, including clearance checks, static AO and thumbnail generation.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, resolveExperimentContext } from './cli-args.mjs';

export function assembleSculta(ctx) {
  const read = (file) => fs.readFileSync(file, 'utf8');
  const raw = read(ctx.scultaSource);
  const expanded = raw.replace(/^# @use ([a-z0-9-]+)(.*)$/gm, (_, id, rest) => {
    const src = read(path.join(ROOT, 'assets/shared/sculta', id + '.sculta'));
    const args = new Map();
    for (const token of rest.trim().split(/\s+/).filter(Boolean)) {
      const match = token.match(/^([a-z_]+)=([A-Za-z0-9_.-]+)$/);
      if (!match || args.has(match[1])) throw Error('Invalid part parameter ' + token);
      args.set(match[1], match[2]);
    }
    // Inline preserves byte-for-byte provenance of an existing CAD bake when
    // its components are moved to the shared library.
    const inline = args.get('inline') === 'true';
    if (inline) args.delete('inline');
    const body = src.replace(/\{\{([a-z_]+)\}\}/g, (_, key) => {
      if (!args.has(key)) throw Error(id + ': missing ' + key);
      return args.get(key);
    });
    for (const key of args.keys())
      if (!src.includes('{{' + key + '}}')) throw Error(id + ': unused ' + key);
    if (inline) return body.trimEnd();
    return '# BEGIN ' + id + '\n' + body.trimEnd() + '\n# END ' + id;
  });
  if (expanded.includes('# @use') || expanded.includes('{{')) throw Error('Unresolved shared part');
  const out = path.join(ctx.scultaOutDir, 'assembled.sculta');
  fs.mkdirSync(ctx.scultaOutDir, { recursive: true });
  if (!fs.existsSync(out) || read(out) !== expanded) fs.writeFileSync(out, expanded);
  return out;
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  console.log(assembleSculta(resolveExperimentContext()));
