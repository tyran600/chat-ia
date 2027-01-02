'use strict';
// publier.js : prépare le dossier maj/, que lit le bouton « Mettre à jour ».
// version.json (numéro et nouveautés), programme-<version>.json (fichiers du PC), ChatIA-<version>.apk,
// et Chat-IA.zip pour une première installation.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { VERSION, CODE } = require('../lib/version');

const racine = path.join(__dirname, '..');
const sortie = path.join(racine, 'maj');
fs.rmSync(sortie, { recursive: true, force: true });
fs.mkdirSync(sortie);

const parcourir = (d) => fs.readdirSync(path.join(racine, d), { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? (e.name === 'bati' ? [] : parcourir(`${d}/${e.name}`)) : [`${d}/${e.name}`]));
const noms = ['serveur.js', 'chat.js', 'ui.bat', 'lancer.bat', 'README.md', 'NOUVEAUTES.md', 'ChatIA.apk', ...['lib', 'public', 'android', 'outils'].flatMap(parcourir)]
  .filter((f) => !/\.(keystore|motdepasse)$/.test(f));
const lire = (f) => fs.readFileSync(path.join(racine, f));
const sha = (o) => crypto.createHash('sha256').update(o).digest('hex');

const programme = Buffer.from(JSON.stringify({ version: VERSION, fichiers: Object.fromEntries(noms.map((f) => [f, lire(f).toString('base64')])) }));
fs.writeFileSync(path.join(sortie, `programme-${VERSION}.json`), programme);
fs.copyFileSync(path.join(racine, 'ChatIA.apk'), path.join(sortie, `ChatIA-${VERSION}.apk`));
fs.writeFileSync(path.join(sortie, 'version.json'), JSON.stringify({
  version: VERSION, code: CODE,
  notes: lire('NOUVEAUTES.md').toString('utf8').split('\n').map((l) => l.replace(/^[-*]\s*/, '').trim()).filter(Boolean),
  programme: { fichier: `programme-${VERSION}.json`, sha256: sha(programme) }, apk: { fichier: `ChatIA-${VERSION}.apk`, sha256: sha(lire('ChatIA.apk')) },
}, null, 2));
for (const f of noms) {
  const cible = path.join(sortie, 'chat-memoire', f);
  fs.mkdirSync(path.dirname(cible), { recursive: true });
  fs.copyFileSync(path.join(racine, f), cible);
}
fs.copyFileSync(path.join(racine, 'outils', 'Chat-IA.exe'), path.join(sortie, 'chat-memoire', 'Chat-IA.exe')); // première installation : à double-cliquer
execFileSync('zip', ['-qr', 'Chat-IA.zip', 'chat-memoire'], { cwd: sortie });
fs.rmSync(path.join(sortie, 'chat-memoire'), { recursive: true });
console.log(`Version ${VERSION} prête dans maj/.`);
