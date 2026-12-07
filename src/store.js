// Persists targets and portal credentials under storage/.
// The password is encrypted with AES-256-GCM using SECRET_KEY (or a generated key file).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const dir = path.resolve(__dirname, '..', 'storage');
const credFile = path.join(dir, 'credentials.json');
const keyFile = path.join(dir, 'secret.key');
fs.mkdirSync(dir, { recursive: true });

function key() {
  if (process.env.SECRET_KEY) return crypto.createHash('sha256').update(process.env.SECRET_KEY).digest();
  if (!fs.existsSync(keyFile)) fs.writeFileSync(keyFile, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
  return Buffer.from(fs.readFileSync(keyFile, 'utf8').trim(), 'hex');
}

function encrypt(text) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const data = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), data].map((b) => b.toString('base64')).join('.');
}

function decrypt(blob) {
  const [iv, tag, data] = blob.split('.').map((s) => Buffer.from(s, 'base64'));
  const d = crypto.createDecipheriv('aes-256-gcm', key(), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(data), d.final()]).toString('utf8');
}

function saveCredentials(username, password) {
  fs.writeFileSync(credFile, JSON.stringify({ username, password: encrypt(password) }), { mode: 0o600 });
}

/** Stored credentials, falling back to SEC_USERNAME / SEC_PASSWORD env vars. */
function loadCredentials() {
  try {
    const { username, password } = JSON.parse(fs.readFileSync(credFile, 'utf8'));
    return { username, password: decrypt(password), source: 'dashboard' };
  } catch (_) {
    if (process.env.SEC_USERNAME && process.env.SEC_PASSWORD) {
      return { username: process.env.SEC_USERNAME, password: process.env.SEC_PASSWORD, source: 'env' };
    }
    return null;
  }
}

function clearCredentials() {
  fs.rmSync(credFile, { force: true });
}

module.exports = { saveCredentials, loadCredentials, clearCredentials };
