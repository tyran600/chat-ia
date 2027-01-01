'use strict';
// sauvegarde.js : copies de sécurité hors du dossier de l'application, dans vos fichiers.
//   Chat-IA-auto-<jour>-<appareil>.json      refaite après chaque message, 7 derniers jours gardés
//   Chat-IA-complete-<jour>-<appareil>.json  avec toutes les images, 3 dernières gardées
// Le code d'appareil évite qu'une nouvelle installation, encore vide, écrase les anciennes copies.

const fs = require('fs');
const os = require('os');
const path = require('path');
const store = require('./store');

const DELAI_MS = 2500; // regroupe les changements très rapprochés
const IMAGES_MAX = 5_000_000; // octets d'images joints à la copie automatique ; au-delà, seulement à la complète
const GARDEES = { auto: 7, complete: 3 };

// lieu = { dossier() -> texte affiché, deposer(nom, contenu), lister() -> [noms], retirer(nom) }, asynchrones ou non.
function creerSauvegarde(lieu) {
  const appareil = store.chargerConfig().jeton.replace(/[^A-Za-z0-9]/g, '').slice(0, 4).toLowerCase() || 'chat';
  const jour = () => store.horodatage().slice(0, 10);
  const nom = (genre) => `Chat-IA-${genre}-${jour()}-${appareil}.json`;
  let minuterie = null;
  let file = Promise.resolve(); // une seule écriture à la fois
  let dernier = ''; // contenu de la dernière copie automatique
  const etat = { quand: 0, erreur: '', dossier: '' };

  const poidsImages = () => {
    const noms = new Set([...store.lister('persos'), ...store.lister('chats')].flatMap(store.imagesDe));
    let n = 0;
    for (const x of noms) { try { n += fs.statSync(store.cheminImage(x)).size; } catch { /* image absente */ } }
    return n;
  };

  async function ecrire(genre, contenu) {
    await lieu.deposer(nom(genre), contenu);
    const modele = new RegExp(`^Chat-IA-${genre}-\\d{4}-\\d\\d-\\d\\d-${appareil}\\.json$`);
    const anciennes = (await lieu.lister()).filter((n) => modele.test(n)).sort().slice(0, -GARDEES[genre]);
    for (const n of anciennes) await lieu.retirer(n);
  }

  async function copier(complete) {
    try {
      const toutes = complete || poidsImages() <= IMAGES_MAX;
      const contenu = JSON.stringify(store.sauvegarde(toutes));
      if (!complete && contenu === dernier) return;
      if (!complete && !store.lister('persos').length && !store.lister('chats').length) return; // rien à protéger
      await ecrire(complete ? 'complete' : 'auto', contenu);
      if (!complete) dernier = contenu;
      // Trop d'images pour la copie automatique : une complète par jour les protège.
      if (!toutes && !(await lieu.lister()).includes(nom('complete'))) await ecrire('complete', JSON.stringify(store.sauvegarde(true)));
      Object.assign(etat, { quand: Date.now(), erreur: '' });
    } catch (e) {
      etat.erreur = e.message;
      throw e;
    }
  }
  const lancer = (complete) => {
    clearTimeout(minuterie);
    minuterie = null;
    const p = file.then(() => copier(complete));
    file = p.catch(() => {}); // une copie ratée n'empêche pas la suivante
    return p;
  };

  return {
    // À appeler à chaque changement.
    programmer() { minuterie ||= setTimeout(() => lancer(false).catch(() => {}), DELAI_MS); },
    // Copie tout de suite ce qui attendait (appli mise en arrière-plan, arrêt).
    async finir() { if (minuterie) await lancer(false).catch(() => {}); },
    automatique: () => lancer(false),
    async complete() { await lancer(true); return { dossier: lieu.dossier(), nom: nom('complete') }; },
    etat: () => ({ ...etat, dossier: lieu.dossier() }),
  };
}

// Sur le PC : Documents\Chat IA, y compris quand OneDrive a déplacé Documents.
function dossierPC() {
  if (process.env.CHATIA_SAUVEGARDES) return process.env.CHATIA_SAUVEGARDES;
  const perso = [process.env.OneDrive, os.homedir()].filter(Boolean);
  const documents = perso.map((d) => path.join(d, 'Documents')).find((d) => fs.existsSync(d));
  return documents ? path.join(documents, 'Chat IA') : path.join(store.RACINE, 'sauvegardes');
}
function lieuPC() {
  const d = dossierPC();
  return {
    dossier: () => d,
    deposer: (nom, contenu) => store.ecrireAtomique(path.join(d, nom), contenu, false),
    lister: () => (fs.existsSync(d) ? fs.readdirSync(d) : []),
    retirer: (nom) => fs.rmSync(path.join(d, nom), { force: true }),
  };
}

module.exports = { creerSauvegarde, lieuPC };
