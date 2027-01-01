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
async function synchroniser(distant) {
  let suivi = {};
  try { suivi = JSON.parse(fs.readFileSync(SUIVI, 'utf8')); } catch { /* première synchronisation */ }
  const bilan = { recus: 0, envoyes: 0, supprimes: 0, fusionnes: 0 };
  const la = await distant.etat();
  const imagesLa = new Set(la.images);
  const noter = (id, maj) => { suivi[id] = maj; store.ecrireAtomique(SUIVI, JSON.stringify(suivi), false); };
  const oublier = (id) => { delete suivi[id]; store.ecrireAtomique(SUIVI, JSON.stringify(suivi), false); };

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
  const recevoir = async (type, id) => {
    const o = await distant.lire(type, id);
    if (!o) return;
    await recevoirImages(o);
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
        if (B === L) { if (type === 'persos') store.effacer(type, id); else store.supprimer(type, id); oublier(id); bilan.supprimes++; } else await envoyer(type, store.lire(type, id));
      } else if (L === undefined) { // absent ici : nouveau là-bas, ou supprimé ici
        if (B === R) { await distant.supprimer(type, id); oublier(id); bilan.supprimes++; } else await recevoir(type, id);
      } else if (L === B) await recevoir(type, id);
      else if (R === B) await envoyer(type, store.lire(type, id));
      else { // modifié des deux côtés
        const a = store.lire(type, id);
        const b = await distant.lire(type, id);
        await recevoirImages(b);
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
  return bilan;
}

module.exports = { inventaire, synchroniser };
