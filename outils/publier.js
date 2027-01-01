'use strict';
// publier.js : prépare le dossier dist/ d'une publication GitHub.
// dist/version.json (numéro et nouveautés), programme.json (fichiers du PC), ChatIA.apk, Chat-IA.zip.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { VERSION, CODE } = require('../lib/version');

const racine = path.join(__dirname, '..');
const dist = path.join(racine, 'dist');
fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(dist);

const parcourir = (d) => fs.readdirSync(path.join(racine, d), { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? (e.name === 'bati' ? [] : parcourir(`${d}/${e.name}`)) : [`${d}/${e.name}`]));
const noms = ['serveur.js', 'chat.js', 'ui.bat', 'lancer.bat', 'README.md', 'NOUVEAUTES.md', 'ChatIA.apk', ...['lib', 'public', 'android', 'outils'].flatMap(parcourir)]
  .filter((f) => !/\.(keystore|motdepasse)$/.test(f));
const lire = (f) => fs.readFileSync(path.join(racine, f));
const sha = (o) => crypto.createHash('sha256').update(o).digest('hex');

const programme = Buffer.from(JSON.stringify({ version: VERSION, fichiers: Object.fromEntries(noms.map((f) => [f, lire(f).toString('base64')])) }));
fs.writeFileSync(path.join(dist, 'programme.json'), programme);
fs.copyFileSync(path.join(racine, 'ChatIA.apk'), path.join(dist, 'ChatIA.apk'));
fs.writeFileSync(path.join(dist, 'version.json'), JSON.stringify({
  version: VERSION, code: CODE,
  notes: lire('NOUVEAUTES.md').toString('utf8').split('\n').map((l) => l.replace(/^[-*]\s*/, '').trim()).filter(Boolean),
  programme: { sha256: sha(programme) }, apk: { sha256: sha(lire('ChatIA.apk')) },
}, null, 2));
for (const f of noms) {
  const cible = path.join(dist, 'chat-memoire', f);
  fs.mkdirSync(path.dirname(cible), { recursive: true });
  fs.copyFileSync(path.join(racine, f), cible);
}
execFileSync('zip', ['-qr', 'Chat-IA.zip', 'chat-memoire'], { cwd: dist });
fs.rmSync(path.join(dist, 'chat-memoire'), { recursive: true });
console.log(`Version ${VERSION} prête dans dist/.`);
