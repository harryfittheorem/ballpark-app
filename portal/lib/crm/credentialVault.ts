import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { rehearsalBase, previewReady } from './local';

// Platform key, never a per-location environment variable. Local development
// has an exclusive, mode-0600 key outside source control. Production fails closed.
async function masterKey(isolated: boolean) {
  if (isolated) {
    if (!previewReady()) throw new Error('Isolated credential storage unavailable');
    const file = path.join(rehearsalBase, 'connection-vault-key');
    try { return Buffer.from(await readFile(file, 'utf8'), 'hex'); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error('Credential storage unavailable');
      const bytes = randomBytes(32);
      try { await writeFile(file, bytes.toString('hex'), { flag: 'wx', mode: 0o600 }); return bytes; }
      catch (failure) {
        if ((failure as NodeJS.ErrnoException).code !== 'EEXIST') throw new Error('Credential storage unavailable');
        return Buffer.from(await readFile(file, 'utf8'), 'hex');
      }
    }
  }
  const key = process.env.CRM_CONNECTION_KEY;
  if (!key || !/^[a-f0-9]{64}$/i.test(key)) throw new Error('Platform credential protection is not provisioned; administrator setup is unavailable');
  return Buffer.from(key, 'hex');
}
export async function vaultReady(isolated: boolean) {
  try { return (await masterKey(isolated)).length === 32; } catch { return false; }
}
export async function sealCredential(secret: string, scope: string, isolated: boolean) {
  const nonce = randomBytes(12), cipher = createCipheriv('aes-256-gcm', await masterKey(isolated), nonce);
  cipher.setAAD(Buffer.from(scope));
  const encrypted = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  return ['v1', nonce.toString('hex'), cipher.getAuthTag().toString('hex'), encrypted.toString('hex')].join('.');
}
export async function openCredential(value: string, scope: string, isolated: boolean) {
  try {
    const [version, nonce, tag, ciphertext, extra] = value.split('.');
    if (version !== 'v1' || extra || !/^[a-f0-9]{24}$/.test(nonce) || !/^[a-f0-9]{32}$/.test(tag) || !/^[a-f0-9]+$/.test(ciphertext)) throw new Error();
    const cipher = createDecipheriv('aes-256-gcm', await masterKey(isolated), Buffer.from(nonce, 'hex'));
    cipher.setAAD(Buffer.from(scope)); cipher.setAuthTag(Buffer.from(tag, 'hex'));
    return Buffer.concat([cipher.update(Buffer.from(ciphertext, 'hex')), cipher.final()]).toString('utf8');
  } catch { throw new Error('Protected credential unavailable; reconnect this location'); }
}
