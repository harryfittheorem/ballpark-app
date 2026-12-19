import { createHash } from 'node:crypto';
import { canonicalJson } from './diff';

/**
 * Content hash of a version's settings: sha256 of canonical JSON. An eval run
 * records the hash it tested; publishing needs the same hash, so a draft that
 * changed after its check has to be checked again.
 */
export function settingsHash(settings: unknown): string {
  return createHash('sha256').update(canonicalJson(settings), 'utf8').digest('hex');
}
