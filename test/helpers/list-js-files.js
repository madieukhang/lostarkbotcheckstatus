import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Recursively list `.js` files under `dir`, skipping any directory names in `skipDirs`.
 * @param {string} dir
 * @param {{ skipDirs?: Iterable<string> }} [options]
 * @returns {string[]}
 */
export function listJsFiles(dir, { skipDirs = [] } = {}) {
  const skipped = skipDirs instanceof Set ? skipDirs : new Set(skipDirs);
  const out = [];
  (function walk(current) {
    for (const entry of readdirSync(current)) {
      const full = join(current, entry);
      if (statSync(full).isDirectory()) {
        if (!skipped.has(entry)) walk(full);
      } else if (entry.endsWith('.js')) {
        out.push(full);
      }
    }
  }(dir));
  return out;
}
