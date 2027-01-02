'use strict';
// nuage.js : compte en ligne. Les mêmes discussions sur tous les appareils, même loin de la maison.
// Le « coffre » est un dépôt GitHub privé appartenant à l'utilisateur. Tout y est compressé puis
// chiffré (AES-GCM 256) avant de partir ; la clé ne quitte jamais ses appareils.
// Fichiers du coffre : chat-ia.json (repère), persos/<id>.<maj>, chats/<id>.<maj>, images/<nom>.

const path = require('path');
const nodeCrypto = require('crypto');
const store = require('./store');
const synchro = require('./synchro');

const API = process.env.CHATIA_GITHUB || 'https://api.github.com'; // variable réservée aux tests
const NOM_DEPOT = 'chat-ia-donnees';
const REPERE = 'chat-ia.json';
const LOT = 4e6; // taille maximale d'un envoi, en caractères
const webcrypto = globalThis.crypto?.subtle ? globalThis.crypto : nodeCrypto.webcrypto;

// Réglages partagés entre les appareils : service, modèle, clés, images, et le rôle de l'utilisateur.
const CHAMPS_IA = ['preset', 'base', 'model', 'key', 'profils', 'image', 'secours', 'temp', 'max_tokens', 'longueur', 'emotion', 'ambiance', 'role', 'sys', 'moi'];
const SUR_CE_PC = /^https?:\/\/(localhost|127\.|\[::1\])/i; // un service installé sur le PC est introuvable depuis le téléphone

class ErreurNuage extends Error {
  constructor(message, infos = {}) { super(message); Object.assign(this, infos); }
}

/* ---------- Chiffrement ---------- */

const passer = async (octets, flux) => new Uint8Array(await new Response(new Blob([octets]).stream().pipeThrough(flux)).arrayBuffer());

function creerCoffre(cleTexte) {
  const brute = Buffer.from(cleTexte.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  if (brute.length !== 32) throw new ErreurNuage('Ce code de liaison est incomplet.');
  const cle = webcrypto.subtle.importKey('raw', brute, 'AES-GCM', false, ['encrypt', 'decrypt']);
  const lie = (nom) => new TextEncoder().encode(nom); // un contenu ne peut pas être déplacé sous un autre nom
  return {
    async fermer(nom, octets) {
      const iv = webcrypto.getRandomValues(new Uint8Array(12));
      const c = new Uint8Array(await webcrypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: lie(nom) }, await cle, await passer(octets, new CompressionStream('gzip'))));
      const tout = new Uint8Array(12 + c.length);
      tout.set(iv);
      tout.set(c, 12);
      return Buffer.from(tout).toString('base64');
    },
    async ouvrir(nom, b64) {
      const o = Buffer.from(b64.trim(), 'base64');
      let clair;
      try { clair = await webcrypto.subtle.decrypt({ name: 'AES-GCM', iv: o.slice(0, 12), additionalData: lie(nom) }, await cle, o.slice(12)); } catch { throw new ErreurNuage('La clé de chiffrement ne correspond pas à ce coffre.', { arret: true }); }
      return Buffer.from(await passer(new Uint8Array(clair), new DecompressionStream('gzip')));
    },
  };
}

/* ---------- GitHub ---------- */

async function github(jeton, methode, chemin, { corps, brut, etag } = {}) {
  const ctrl = new AbortController();
  const minuterie = setTimeout(() => ctrl.abort(), 60_000);
  try {
    const rep = await fetch(API + chemin, {
      method: methode, signal: ctrl.signal,
      headers: {
        Authorization: `Bearer ${jeton}`, 'User-Agent': 'Chat-IA', 'X-GitHub-Api-Version': '2022-11-28',
        Accept: brut ? 'application/vnd.github.raw+json' : 'application/vnd.github+json',
        ...(corps && { 'Content-Type': 'application/json' }), ...(etag && { 'If-None-Match': etag }),
      },
      body: corps && JSON.stringify(corps),
    });
    if (rep.status === 304) return { inchange: true };
    const texte = await rep.text();
    if (rep.ok) return brut ? texte : { ...(texte ? JSON.parse(texte) : {}), etag: rep.headers.get('etag') };
    const limite = rep.status === 429 || (rep.status === 403 && /rate limit|abuse/i.test(texte));
    const message = rep.status === 401 ? 'GitHub refuse la clé de connexion : elle est fausse, expirée ou supprimée.'
      : limite ? 'GitHub demande de patienter. Nouvel essai tout seul dans quelques minutes.'
        : rep.status === 403 ? 'Cette clé n’a pas le droit d’écrire : il faut l’autorisation « Contents : Read and write ».'
          : rep.status >= 500 ? 'GitHub est en panne pour le moment.' : `GitHub a répondu par une erreur (${rep.status}).`;
    throw new ErreurNuage(message, { statut: rep.status, limite, arret: rep.status === 401 });
  } catch (e) {
    if (e instanceof ErreurNuage) throw e;
    throw new ErreurNuage('Pas de connexion à Internet, ou GitHub ne répond pas.', { reseau: true });
  } finally { clearTimeout(minuterie); }
}

// Accès au coffre, sous la forme attendue par synchro.js. Les envois sont groupés puis
// validés d'un seul coup : un autre appareil ne voit jamais un envoi à moitié fait.
function creerDistant({ jeton, depot, cle, branche }) {
  const coffre = creerCoffre(cle);
  const base = `/repos/${depot}/git`;
  let tete = null; // { etag, commit, arbre, fichiers: Map chemin -> sha }
  let file = new Map(); // chemin -> contenu chiffré, ou null pour supprimer

  const versions = (type, id) => [...tete.fichiers.keys()].filter((f) => f.startsWith(`${type}/${id}.`));
  const lireFichier = async (f) => coffre.ouvrir(f, await github(jeton, 'GET', `${base}/blobs/${tete.fichiers.get(f)}`, { brut: true }));

  return {
    async etat() {
      file = new Map();
      const ref = await github(jeton, 'GET', `${base}/ref/heads/${branche}`, { etag: tete?.etag });
      if (!ref.inchange && ref.object.sha !== tete?.commit) {
        const a = await github(jeton, 'GET', `${base}/trees/${ref.object.sha}?recursive=1`);
        if (a.truncated) throw new ErreurNuage('Le coffre en ligne contient trop de fichiers.');
        tete = { etag: ref.etag, commit: ref.object.sha, arbre: a.sha, fichiers: new Map(a.tree.filter((x) => x.type === 'blob').map((x) => [x.path, x.sha])) };
      } else if (!ref.inchange) tete.etag = ref.etag;
      if (!tete.fichiers.has(REPERE)) throw new ErreurNuage('Le coffre en ligne a été vidé. Déconnectez cet appareil puis reconnectez-le.', { arret: true });
      const r = { persos: {}, chats: {}, images: [] };
      for (const f of tete.fichiers.keys()) {
        const m = /^(persos|chats)\/([a-f0-9]{12})\.(\d+)$/.exec(f);
        if (m) r[m[1]][m[2]] = Math.max(r[m[1]][m[2]] || 0, Number(m[3]));
        else if (f.startsWith('images/') && store.imageValide(f.slice(7))) r.images.push(f.slice(7));
      }
      return r;
    },
    version: (type, id) => Math.max(0, ...versions(type, id).map((f) => Number(f.split('.')[1]) || 0)),
    async lire(type, id) {
      const f = versions(type, id).sort((a, b) => Number(b.split('.')[1]) - Number(a.split('.')[1]))[0];
      const o = f && JSON.parse((await lireFichier(f)).toString('utf8'));
      return o?.id === id ? o : null;
    },
    async ecrire(type, o) {
      const f = `${type}/${o.id}.${o.maj}`;
      for (const v of versions(type, o.id)) file.set(v, null);
      for (const v of [...file.keys()]) if (v.startsWith(`${type}/${o.id}.`) && file.get(v) !== null) file.delete(v);
      file.set(f, await coffre.fermer(f, Buffer.from(JSON.stringify(o))));
    },
    async supprimer(type, id) { for (const v of versions(type, id)) file.set(v, null); },
    lireImage: (n) => lireFichier(`images/${n}`),
    async ecrireImage(n, octets) { file.set(`images/${n}`, await coffre.fermer(`images/${n}`, octets)); },
    async supprimerImage(n) { if (tete.fichiers.has(`images/${n}`)) file.set(`images/${n}`, null); },
    async valider() {
      if (!file.size) return;
      let arbre = tete.arbre;
      let lot = [];
      let taille = 0;
      const poser = async () => {
        if (lot.length) arbre = (await github(jeton, 'POST', `${base}/trees`, { corps: { base_tree: arbre, tree: lot } })).sha;
        lot = [];
        taille = 0;
      };
      for (const [chemin, contenu] of file) {
        if (taille && taille + (contenu?.length || 0) > LOT) await poser();
        lot.push({ path: chemin, mode: '100644', type: 'blob', ...(contenu === null ? { sha: null } : { content: contenu }) });
        taille += contenu?.length || 0;
      }
      await poser();
      const c = await github(jeton, 'POST', `${base}/commits`, { corps: { message: 'Chat IA', tree: arbre, parents: [tete.commit] } });
      try { await github(jeton, 'PATCH', `${base}/refs/heads/${branche}`, { corps: { sha: c.sha, force: false } }); } catch (e) {
        if ([409, 422].includes(e.statut)) e.conflit = true; // un autre appareil vient d'envoyer : on recommence avec sa version
        throw e;
      }
      file = new Map();
    },
  };
}

/* ---------- Compte ---------- */

const enCode = (n) => `chatia-${Buffer.from(JSON.stringify([n.jeton, n.depot, n.branche, n.cle])).toString('base64url')}`;
function lireCode(t) {
  try {
    const [jeton, depot, branche, cle] = JSON.parse(Buffer.from(t.slice(7).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
    if (![jeton, depot, branche, cle].every((x) => typeof x === 'string' && x) || !/^[\w.-]+\/[\w.-]+$/.test(depot) || !/^[\w.-]+$/.test(branche)) throw new Error();
    return { jeton, depot, branche, cle };
  } catch { throw new ErreurNuage('Ce code de liaison est incomplet. Copiez-le en entier.'); }
}

// hote : diffuser(evenement), occupe() vrai pendant une réponse, telephone vrai sur Android.
function creerNuage({ diffuser, occupe, telephone = false }) {
  let distant = null;
  let pour = ''; // compte pour lequel `distant` est prêt
  let etat = { derniere: 0, erreur: '' };
  let arret = false; // erreur qui ne se répare pas seule
  let pause = 0; // pas de nouvel essai avant cette heure
  let minuterie;

  const compte = () => store.chargerConfig().nuage;
  const publier = (e) => { const change = e.erreur !== etat.erreur; etat = e; if (change) diffuser({ type: 'nuage' }); };

  async function connecter(saisie) {
    const t = String(saisie || '').replace(/\s+/g, '');
    if (!t) throw new ErreurNuage('Collez d’abord votre clé GitHub ou votre code de liaison.');
    let n;
    if (t.startsWith('chatia-')) n = lireCode(t);
    else {
      if (!/^(github_pat_|ghp_)\w+$/.test(t)) throw new ErreurNuage('Ce n’est ni une clé GitHub (github_pat_…) ni un code de liaison (chatia-…).');
      const { login } = await github(t, 'GET', '/user');
      n = { jeton: t, depot: `${login}/${NOM_DEPOT}`, branche: '', cle: '' };
    }
    let d;
    try { d = await github(n.jeton, 'GET', `/repos/${n.depot}`); } catch (e) {
      if (e.statut === 404) throw new ErreurNuage(`Le coffre ${n.depot} est introuvable. Créez-le (étape 1), et choisissez-le bien dans « Only select repositories » (étape 2).`);
      throw e;
    }
    if (!d.private) throw new ErreurNuage(`Le dépôt ${n.depot} est public. Rendez-le privé sur GitHub avant de continuer.`);
    n.branche ||= d.default_branch;
    let repere = null;
    try { repere = JSON.parse(await github(n.jeton, 'GET', `/repos/${n.depot}/contents/${REPERE}?ref=${n.branche}`, { brut: true })); } catch (e) { if (e.statut !== 404) throw e; }
    if (repere) {
      if (!n.cle) throw new ErreurNuage('Ce coffre est déjà utilisé par un autre appareil. Sur celui-ci, ouvrez Réglages, Compte en ligne, « Ajouter un appareil », et collez ici le code affiché.');
      await creerCoffre(n.cle).ouvrir(REPERE, repere.temoin);
      n.id = repere.id;
    } else {
      n.cle ||= Buffer.from(webcrypto.getRandomValues(new Uint8Array(32))).toString('base64url');
      n.id = nodeCrypto.randomBytes(6).toString('hex');
      const temoin = await creerCoffre(n.cle).fermer(REPERE, Buffer.from('Chat IA'));
      const contenu = JSON.stringify({ note: 'Données chiffrées de Chat IA. Ne modifiez rien ici.', id: n.id, temoin }, null, 1);
      await github(n.jeton, 'PUT', `/repos/${n.depot}/contents/${REPERE}`, { corps: { message: 'Chat IA', content: Buffer.from(contenu).toString('base64') } });
    }
    if (!/^[a-f0-9]{12}$/.test(n.id)) throw new ErreurNuage('Le coffre en ligne est abîmé.');
    store.sauverConfig(store.normaliserConfig({ ...store.chargerConfig(), nuage: n }));
    arret = false;
    pause = 0;
    etat = { derniere: 0, erreur: '' };
    return synchroniser(true);
  }

  // Les réglages d'IA : le changement le plus récent gagne. La toute première fois, ceux du PC servent de départ.
  async function partagerReglages() {
    const c = store.chargerConfig();
    if (!c.nuage.reglages) return;
    const aDesCles = c.key || Object.values(c.profils).some((p) => p?.key);
    const ici = c.iaMaj || (!telephone && aDesCles ? 1 : 0);
    const la = distant.version('reglages', 'ia');
    if (ici > la) {
      await distant.ecrire('reglages', { id: 'ia', maj: ici, ...Object.fromEntries(CHAMPS_IA.map((k) => [k, c[k]])) });
      if (!c.iaMaj) store.sauverConfig({ ...c, iaMaj: ici });
      return;
    }
    if (la <= ici) return;
    const r = await distant.lire('reglages', 'ia');
    const n = store.chargerConfig();
    if (!r || n.iaMaj !== c.iaMaj) return; // réglages changés ici entre-temps
    const recus = Object.fromEntries(CHAMPS_IA.filter((k) => k in r).map((k) => [k, r[k]]));
    // Une clé connue seulement de cet appareil n'est jamais perdue.
    const profils = { ...n.profils, ...(n.key && { [n.preset]: { base: n.base, model: n.model, key: n.key } }) };
    for (const [p, v] of Object.entries(r.profils || {})) if (v?.key || !profils[p]?.key) profils[p] = v;
    if (telephone && SUR_CE_PC.test(r.base || '')) for (const k of ['preset', 'base', 'model', 'key']) delete recus[k];
    if (SUR_CE_PC.test(r.image?.url || '') && telephone) delete recus.image;
    store.sauverConfig(store.normaliserConfig({ ...n, ...recus, profils, iaMaj: la }));
    diffuser({ type: 'nuage', reglages: true });
  }

  // Une seule à la fois, et jamais pendant qu'une réponse s'écrit.
  function synchroniser(force) {
    return synchro.exclusif(async () => {
      const n = compte();
      if (!n.jeton || (!force && (arret || Date.now() < pause || occupe()))) return null;
      if (pour !== n.id + n.jeton) { distant = creerDistant(n); pour = n.id + n.jeton; }
      const suivi = path.join(store.DATA, `nuage-${n.id}.json`);
      try {
        let bilan;
        for (let essai = 1; ; essai++) {
          try { bilan = await synchro.synchroniser(distant, suivi, { menage: true, enPlus: partagerReglages }); break; } catch (e) { if (!e.conflit || essai === 4) throw e; }
        }
        arret = false;
        pause = 0;
        publier({ derniere: Date.now(), erreur: '' });
        return bilan;
      } catch (e) {
        arret = !!e.arret;
        pause = Date.now() + (e.limite ? 300_000 : 20_000);
        publier({ ...etat, erreur: e.message });
        throw e;
      }
    });
  }
  const discret = () => synchroniser().catch(() => {});

  return {
    connecter,
    synchroniser,
    etat: () => { const n = compte(); return { actif: !!n.jeton, depot: n.depot, reglages: n.reglages, ...etat }; },
    partager(oui) { const c = store.chargerConfig(); store.sauverConfig(store.normaliserConfig({ ...c, nuage: { ...c.nuage, reglages: oui === true } })); },
    code: () => { const n = compte(); if (!n.jeton) throw new ErreurNuage('Aucun compte en ligne.'); return { code: enCode(n) }; },
    deconnecter() {
      store.sauverConfig(store.normaliserConfig({ ...store.chargerConfig(), nuage: { refuse: true } }));
      etat = { derniere: 0, erreur: '' };
    },
    // Un changement local part deux secondes plus tard, pour grouper les écritures proches.
    change() { clearTimeout(minuterie); minuterie = setTimeout(discret, 2000); },
    // Regarde régulièrement ce qui a changé ailleurs ; une réponse « rien de neuf » ne coûte rien.
    surveiller(rythme) {
      let vu = Date.now();
      setInterval(() => { if (Date.now() - vu >= rythme()) { vu = Date.now(); discret(); } }, 2000);
    },
    reveiller: discret,
    reprendre(code) { const n = compte(); return n.jeton || n.refuse || !code ? null : connecter(code); },
  };
}

// Routes communes au PC et au téléphone. Sur le PC, réservées au PC lui-même.
const routesNuage = (nuage) => [
  ['GET', '/api/nuage', () => nuage.etat()],
  ['POST', '/api/nuage', ({ corps }) => nuage.connecter(corps.saisie), { local: true }],
  ['PATCH', '/api/nuage', ({ corps }) => nuage.partager(corps.reglages), { local: true }],
  ['DELETE', '/api/nuage', () => nuage.deconnecter(), { local: true }],
  ['GET', '/api/nuage/code', () => nuage.code(), { local: true }],
  ['POST', '/api/nuage/synchroniser', () => nuage.synchroniser(true)],
];

module.exports = { CHAMPS_IA, creerNuage, creerDistant, routesNuage };
