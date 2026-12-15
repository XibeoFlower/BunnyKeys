// BunnyKeys - decode base64-committed binary assets (icons, logo)
// Binaries are committed as .b64 text files so the repo stays API-friendly.
// Runs automatically after npm install (postinstall) and before packaging.
const fs = require('fs');
const path = require('path');

const root = __dirname;
const targets = [
  'build/icon.png',
  'build/icon.ico',
  'src/assets/logo.png',
  'src/assets/logo-64.png',
  'src/assets/logo-32.png',
];

let done = 0;
for (const rel of targets) {
  const b64 = rel + '.b64';
  const out = path.join(root, rel);
  if (!fs.existsSync(path.join(root, b64))) continue;
  try {
    const buf = Buffer.from(fs.readFileSync(path.join(root, b64), 'utf8').trim(), 'base64');
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, buf);
    done++;
  } catch (err) {
    console.warn('decode failed for', rel, err.message);
  }
}
console.log(`decoded ${done} binary assets`);
