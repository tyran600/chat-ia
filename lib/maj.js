'use strict';
// maj.js : recherche d'une nouvelle version (dossier maj du dépôt GitHub), et installation sur le PC.
// Seuls les fichiers du programme sont remplacés : jamais config.json ni data.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { VERSION, CODE, DEPOT } = require('./version');

const adresse = (f) => `${process.env.CHATIA_MAJ || `https://raw.githubusercontent.com/${DEPOT}/main/maj`}/${f}`;
let vue = null; // dernière réponse, gardée une heure

async function telecharger(fichier) {
  let rep;
  try { rep = await fetch(adresse(fichier), { headers: { 'Cache-Control': 'no-cache' } }); } catch { throw new Error('GitHub ne répond pas. Vérifiez la connexion Internet.'); }
  if (rep.status === 404) throw new Error('Aucune version publiée pour l’instant.');
  if (!rep.ok) throw new Error(`GitHub a répondu par une erreur (${rep.status}).`);
  return Buffer.from(await rep.arrayBuffer());
}

// Renvoie { version, disponible, nouvelle, notes, infos }.
async function chercher(force = false) {
  if (force || !vue || Date.now() - vue.quand > 3600_000) {
    const infos = JSON.parse((await telecharger('version.json')).toString('utf8'));
    const nomValide = (f) => /^[\w.-]+$/.test(f?.fichier || '');
    if (!Number.isInteger(infos.code) || typeof infos.version !== 'string' || !nomValide(infos.programme) || !nomValide(infos.apk)) throw new Error('Les informations de version sont illisibles.');
    vue = { quand: Date.now(), infos };
  }
  const { infos } = vue;
  return { version: VERSION, disponible: infos.code > CODE, nouvelle: infos.version, notes: Array.isArray(infos.notes) ? infos.notes.map(String) : [], infos };
}

// Emplacements que la mise à jour a le droit d'écrire.
const PERMIS = /^(?:(?:lib|public|android|outils)\/[\w.\-/]+|[\w-]+\.(?:js|bat|md|apk))$/;
const permis = (f) => PERMIS.test(f) && !f.split('/').includes('..') && !f.endsWith('.keystore');

// Télécharge, vérifie, garde une copie de l'ancienne version, puis remplace.
async function installer(racine) {
  const { disponible, infos, nouvelle } = await chercher(true);
  if (!disponible) return { installe: false };
  const octets = await telecharger(infos.programme.fichier);
  if (crypto.createHash('sha256').update(octets).digest('hex') !== infos.programme.sha256) throw new Error('Le fichier reçu est incomplet ou modifié. Rien n’a été changé.');
  const { fichiers } = JSON.parse(octets.toString('utf8'));
  const noms = Object.keys(fichiers);
  if (!noms.includes('serveur.js') || !noms.every(permis)) throw new Error('Le contenu de la mise à jour est inattendu. Rien n’a été changé.');

  const ancienne = path.join(racine, 'data', 'ancienne-version');
  fs.rmSync(ancienne, { recursive: true, force: true });
  const changes = [];
  for (const f of noms) { // d'abord tout préparer : une erreur ici ne change rien au programme
    const neuf = Buffer.from(fichiers[f], 'base64');
    const cible = path.join(racine, f);
    const avant = fs.existsSync(cible) ? fs.readFileSync(cible) : null;
    if (avant?.equals(neuf)) continue;
    const copie = path.join(ancienne, f);
    fs.mkdirSync(path.dirname(copie), { recursive: true });
    if (avant) fs.writeFileSync(copie, avant);
    fs.mkdirSync(path.dirname(cible), { recursive: true });
    fs.writeFileSync(`${cible}.neuf`, neuf);
    changes.push(f);
  }
  fs.mkdirSync(ancienne, { recursive: true });
  fs.writeFileSync(path.join(ancienne, 'liste.json'), JSON.stringify(changes));
  try {
    for (const f of changes) fs.renameSync(path.join(racine, `${f}.neuf`), path.join(racine, f));
  } catch (e) {
    revenir(racine);
    throw new Error(`Un fichier est bloqué (${e.message}). L’ancienne version est restaurée.`);
  }
  return { installe: true, version: nouvelle };
}

// Remet l'ancienne version. Renvoie false s'il n'y en a pas.
function revenir(racine) {
  const ancienne = path.join(racine, 'data', 'ancienne-version');
  let changes;
  try { changes = JSON.parse(fs.readFileSync(path.join(ancienne, 'liste.json'), 'utf8')); } catch { return false; }
  for (const f of changes) {
    const copie = path.join(ancienne, f);
    if (fs.existsSync(copie)) fs.copyFileSync(copie, path.join(racine, f));
    fs.rmSync(path.join(racine, `${f}.neuf`), { force: true });
  }
  fs.rmSync(ancienne, { recursive: true, force: true });
  return true;
}

module.exports = { chercher, installer, revenir, adresse };
