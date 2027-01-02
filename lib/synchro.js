'use strict';
// synchro.js : synchronisation entre le téléphone et le PC.
// Le téléphone compare ses fichiers à ceux du PC et à l'état de la dernière
// synchronisation. Un changement d'un seul côté est recopié de l'autre ; un
// changement des deux côtés est fusionné, sans rien perdre.

const fs = require('fs');
const path = require('path');
const store = require('./store');

const SUIVI = path.join(store.DATA, 'synchro.json'); // id -> date de modification vue des deux côtés
const TYPES = ['persos', 'chats'];

const inventaire = () => Object.fromEntries(TYPES.map((t) => [t, Object.fromEntries(store.lister(t).map((o) => [o.id, o.maj]))]));

// Réunit deux versions d'un personnage : la plus récente gagne, les souvenirs s'additionnent.
function fusionnerPerso(a, b) {
  const [neuf, vieux] = a.maj >= b.maj ? [a, b] : [b, a];
  const ids = new Set(neuf.facts.map((f) => f.id));
  const textes = new Set(neuf.facts.map((f) => f.t));
  return { ...neuf, facts: [...neuf.facts, ...vieux.facts.filter((f) => !ids.has(f.id) && !textes.has(f.t))], maj: Math.max(a.maj, b.maj) + 1 };
}

// Vrai si tous les messages de `vieux` se retrouvent à l'identique dans `neuf`.
function contenu(vieux, neuf) {
  const par = new Map(neuf.msgs.map((m) => [m.id, m.content]));
  return vieux.msgs.every((m) => par.get(m.id) === m.content);
}

// `distant` donne accès au PC : etat(), lire(type, id), ecrire(type, objet), supprimer(type, id),
// lireImage(nom), ecrireImage(nom, octets).
// Le PC ou le coffre en ligne : les deux passent par ici, avec chacun son suivi.
// Si `distant` groupe ses envois, valider() les confirme avant que le suivi soit enregistré.
async function synchroniser(distant, fichierSuivi = SUIVI, { menage = false, enPlus = null } = {}) {
  let suivi = {};
  try { suivi = JSON.parse(fs.readFileSync(fichierSuivi, 'utf8')); } catch { /* première synchronisation */ }
  const bilan = { recus: 0, envoyes: 0, supprimes: 0, fusionnes: 0 };
  const la = await distant.etat();
  const imagesLa = new Set(la.images);
  let ancien = JSON.stringify(suivi);
  const garder = () => { const s = JSON.stringify(suivi); if (s !== ancien) store.ecrireAtomique(fichierSuivi, s, false); ancien = s; };
  const noter = (id, maj) => { suivi[id] = maj; if (!distant.valider) garder(); };
  const oublier = (id) => { delete suivi[id]; if (!distant.valider) garder(); };
  let complet = true; // faux dès qu'un élément est laissé pour la prochaine fois
  const actuel = (type, id) => store.lire(type, id)?.maj;

  const recevoirImages = async (o) => {
    for (const n of store.imagesDe(o)) if (!fs.existsSync(store.cheminImage(n)) && imagesLa.has(n)) store.poserImage(n, await distant.lireImage(n));
  };
  const envoyerImages = async (o) => {
    for (const n of store.imagesDe(o)) {
      if (imagesLa.has(n) || !fs.existsSync(store.cheminImage(n))) continue;
      await distant.ecrireImage(n, fs.readFileSync(store.cheminImage(n)));
      imagesLa.add(n);
    }
  };
  const recevoir = async (type, id, L) => {
    const o = await distant.lire(type, id);
    if (!o) { complet = false; return; }
    await recevoirImages(o);
    if (actuel(type, id) !== L) { complet = false; return; } // modifié ici entre-temps : la prochaine synchronisation fera la fusion
    store.ecrire(type, o);
    noter(id, o.maj);
    bilan.recus++;
  };
  const envoyer = async (type, o) => {
    await envoyerImages(o);
    await distant.ecrire(type, o);
    noter(o.id, o.maj);
    bilan.envoyes++;
  };

  const ici = inventaire();
  for (const type of TYPES) { // les personnages d'abord : les conversations s'y réfèrent
    for (const id of new Set([...Object.keys(ici[type]), ...Object.keys(la[type])])) {
      const L = ici[type][id];
      const R = la[type][id];
      const B = suivi[id];
      if (L === R) { if (B !== L) noter(id, L); continue; }
      if (R === undefined) { // absent du PC : nouveau ici, ou supprimé là-bas
        if (actuel(type, id) !== L) { complet = false; continue; }
        if (B === L) { if (type === 'persos') store.effacer(type, id); else store.supprimer(type, id); oublier(id); bilan.supprimes++; } else await envoyer(type, store.lire(type, id));
      } else if (L === undefined) { // absent ici : nouveau là-bas, ou supprimé ici
        if (B === R) { await distant.supprimer(type, id); oublier(id); bilan.supprimes++; } else await recevoir(type, id, L);
      } else if (L === B) await recevoir(type, id, L);
      else if (R === B) await envoyer(type, store.lire(type, id));
      else { // modifié des deux côtés
        const b = await distant.lire(type, id);
        if (!b) { complet = false; continue; }
        await recevoirImages(b);
        const a = store.lire(type, id);
        if (!a) { complet = false; continue; }
        let f;
        if (type === 'persos') f = fusionnerPerso(a, b);
        else {
          const [neuf, vieux] = a.maj >= b.maj ? [a, b] : [b, a];
          f = { ...neuf, maj: neuf.maj + 1 };
          if (!contenu(vieux, neuf)) await envoyer('chats', store.creer('chats', { ...vieux, titre: `${store.titreDe(vieux)} (autre version)` }));
        }
        store.ecrire(type, f);
        await envoyer(type, store.lire(type, id));
        bilan.fusionnes++;
      }
    }
  }
  if (menage && complet) { // images du coffre dont plus rien ne se sert
    const utiles = new Set(TYPES.flatMap((t) => store.lister(t)).flatMap(store.imagesDe));
    for (const n of la.images) if (!utiles.has(n)) await distant.supprimerImage(n);
  }
  await enPlus?.();
  await distant.valider?.();
  garder();
  return bilan;
}

// Une seule synchronisation à la fois, quel que soit l'autre côté.
let derniere = Promise.resolve();
function exclusif(f) {
  const r = derniere.then(f);
  derniere = r.catch(() => {});
  return r;
}

module.exports = { inventaire, synchroniser, exclusif };
