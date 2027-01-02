'use strict';
// store.js : configuration, personnages, conversations et images, en fichiers JSON.
// Toutes les écritures sont atomiques : on écrit un fichier temporaire complet,
// puis on le renomme. Une coupure ne laisse donc jamais un fichier à moitié écrit.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// Dossier de l'application. Lancé par node ou bun : le dossier du projet.
// Compilé en chat.exe : le dossier où se trouve l'exécutable.
function dossierApp() {
  const exe = path.basename(process.execPath).toLowerCase().replace(/\.exe$/, '');
  const interprete = /^(node|nodejs|bun)([-_\d.].*)?$/.test(exe);
  return interprete ? path.join(__dirname, '..') : path.dirname(process.execPath);
}

const RACINE = dossierApp();
const DATA = path.join(RACINE, 'data');
const CONFIG = path.join(RACINE, 'config.json');
const DOSSIERS = {
  persos: path.join(DATA, 'personnages'),
  chats: path.join(DATA, 'conversations'),
  images: path.join(DATA, 'images'),
  corbeille: path.join(DATA, 'corbeille'),
  exports: path.join(RACINE, 'exports'),
};

// Chaque preset = une adresse + un modèle par défaut. Jamais de clé ici.
const PRESETS = {
  pollinations: { base: 'https://text.pollinations.ai/openai', model: 'openai' },
  openrouter: { base: 'https://openrouter.ai/api/v1', model: 'openrouter/free' },
  groq: { base: 'https://api.groq.com/openai/v1', model: 'llama-3.3-70b-versatile' },
  venice: { base: 'https://api.venice.ai/api/v1', model: 'venice-uncensored-1-2' },
  google: { base: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-3.8-flash' },
  custom: { base: 'http://localhost:11434/v1', model: 'llama3.1' },
};

// Styles d'image : le texte est ajouté à la description envoyée au service.
const STYLES = {
  realiste: 'cinematic realistic photograph, natural light',
  manga: 'anime illustration, clean line art, soft shading',
  peinture: 'epic fantasy oil painting, rich brushwork',
  bd: 'European comic book panel, inked outlines, flat colors',
};

const CATALOGUE = require('./styles');
const OPTIONS = Object.values(CATALOGUE).flatMap((g) => Object.keys(g));
const ANCIENNE_ADRESSE = 'https://image.pollinations.ai/prompt/{prompt}?width=768&height=768&nologo=true&seed={hasard}';

const CONFIG_DEFAUT = {
  preset: 'pollinations',
  base: PRESETS.pollinations.base,
  key: '',
  model: PRESETS.pollinations.model,
  sys: "Tu incarnes les personnages. Réponds en français, à la première personne, explicite, jamais hors rôle.",
  temp: 0.9,
  thr: 20, // nombre de messages entre deux résumés automatiques
  win: 12, // messages récents toujours envoyés tels quels
  max_tokens: 2048,
  moi: { nom: '', desc: '' }, // qui vous êtes dans les histoires
  image: {
    url: 'https://image.pollinations.ai/prompt/{prompt}?width={largeur}&height={hauteur}&seed={hasard}&model=flux&nologo=true',
    model: '', key: '', style: 'realiste', largeur: 768, hauteur: 768,
    negatif: 'text, watermark, logo, extra fingers, deformed hands, bad anatomy, blurry',
    libre: '', options: [], auto: false, // style libre, options cochées, image après chaque réponse
  },
  port: 8787,
  secours: true, // passe à un autre service dont vous avez la clé si le premier est limité
  ouverture: 'ia', // nouvelle conversation : 'ia' plante le décor, 'fiche' utilise la première réplique
  fond: { type: 'portrait', image: '', v: 2 }, // fond des discussions : portrait, uni, degrade, points, lignes ou photo
  ambiance: 'domination', // style d'histoire : domination, romance ou aventure (lib/ambiances.js)
  role: 'libre', // place de l'utilisateur dans le jeu : libre, soumis, dominant ou change
  emotion: 'forte', // mesuree ou forte
  journee: true, // le personnage connaît l'heure et le temps passé depuis le dernier échange
  longueur: 'moyenne', // courte, moyenne ou longue
  pc: { url: '', jeton: '' }, // sur le téléphone : le PC avec lequel se synchroniser
  reseau: false, // accès depuis le téléphone
  jeton: '', // secret du QR code
  nuage: { jeton: '', depot: '', branche: '', cle: '', id: '', refuse: false, reglages: true }, // compte en ligne (coffre GitHub chiffré)
  iaMaj: 0, // dernier changement des réglages d'IA, pour les partager entre appareils
  profils: {}, // réglages mémorisés de chaque preset (adresse, modèle, clé)
};

const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// Écriture atomique. Sous Windows, un antivirus peut verrouiller le fichier
// un court instant : on réessaie alors quelques fois.
function ecrireAtomique(fichier, texte, garderCopie) {
  fs.mkdirSync(path.dirname(fichier), { recursive: true });
  const tmp = `${fichier}.${process.pid}.tmp`;
  const fd = fs.openSync(tmp, 'w');
  try {
    fs.writeFileSync(fd, texte, 'utf8');
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  if (garderCopie && fs.existsSync(fichier)) fs.copyFileSync(fichier, fichier + '.bak');
  for (let essai = 1; ; essai++) {
    try {
      fs.renameSync(tmp, fichier);
      return;
    } catch (e) {
      if (essai >= 6 || !['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) throw e;
      pause(50 * essai);
    }
  }
}

// Le Bloc-notes peut ajouter une marque BOM en tête de fichier : on l'ignore.
const lireJSON = (fichier) => JSON.parse(fs.readFileSync(fichier, 'utf8').replace(/^\uFEFF/, ''));
const nombre = (v, defaut, min, max) =>
  v !== '' && v !== null && Number.isFinite(Number(v)) ? Math.min(max, Math.max(min, Number(v))) : defaut;
const texte = (v, defaut = '') => (typeof v === 'string' ? v : defaut);

/* ---------- Configuration ---------- */

function normaliserConfig(brut) {
  const c = { ...CONFIG_DEFAUT, ...(brut && typeof brut === 'object' ? brut : {}) };
  for (const k of ['preset', 'base', 'key', 'model', 'sys']) c[k] = texte(c[k], CONFIG_DEFAUT[k]);
  c.temp = nombre(c.temp, CONFIG_DEFAUT.temp, 0, 2);
  c.thr = Math.round(nombre(c.thr, CONFIG_DEFAUT.thr, 2, 1000));
  c.win = Math.round(nombre(c.win, CONFIG_DEFAUT.win, 1, 1000));
  c.max_tokens = Math.round(nombre(c.max_tokens, CONFIG_DEFAUT.max_tokens, 16, 200000));
  c.port = Math.round(nombre(c.port, CONFIG_DEFAUT.port, 1024, 65535));
  c.reseau = c.reseau === true;
  c.jeton = texte(c.jeton) || crypto.randomBytes(12).toString('base64url');
  c.moi = { nom: texte(c.moi?.nom), desc: texte(c.moi?.desc) };
  const i = { ...CONFIG_DEFAUT.image, ...(c.image && typeof c.image === 'object' ? c.image : {}) };
  const cote = (v) => Math.round(nombre(v, 768, 256, 1280) / 8) * 8; // les services veulent des multiples de 8
  c.image = {
    url: i.url === ANCIENNE_ADRESSE ? CONFIG_DEFAUT.image.url : texte(i.url, CONFIG_DEFAUT.image.url),
    model: texte(i.model), key: texte(i.key), style: Object.hasOwn(STYLES, i.style) ? i.style : 'realiste',
    largeur: cote(i.largeur), hauteur: cote(i.hauteur), negatif: texte(i.negatif), libre: texte(i.libre),
    options: Array.isArray(i.options) ? OPTIONS.filter((o) => i.options.includes(o)) : [], auto: i.auto === true,
  };
  c.secours = c.secours !== false;
  // Avant la version 6, « uni » était la valeur de départ : il devient le portrait du personnage.
  const ancienUni = c.fond?.type === 'uni' && c.fond.v !== 2;
  c.fond = { v: 2, type: !ancienUni && ['uni', 'degrade', 'points', 'lignes', 'photo'].includes(c.fond?.type) ? c.fond.type : 'portrait', image: imageValide(c.fond?.image) ? c.fond.image : '' };
  c.ambiance = Object.hasOwn(AMBIANCES, c.ambiance) ? c.ambiance : 'domination';
  c.role = Object.hasOwn(ROLES, c.role) ? c.role : 'libre';
  c.emotion = c.emotion === 'mesuree' ? 'mesuree' : 'forte';
  c.journee = c.journee !== false;
  c.ouverture = c.ouverture === 'fiche' ? 'fiche' : 'ia';
  c.longueur = ['courte', 'moyenne', 'longue'].includes(c.longueur) ? c.longueur : 'moyenne';
  c.pc = { url: texte(c.pc?.url), jeton: texte(c.pc?.jeton) };
  c.nuage = { ...Object.fromEntries(['jeton', 'depot', 'branche', 'cle', 'id'].map((k) => [k, texte(c.nuage?.[k])])), refuse: c.nuage?.refuse === true, reglages: c.nuage?.reglages !== false };
  c.iaMaj = Number.isSafeInteger(c.iaMaj) && c.iaMaj > 0 ? c.iaMaj : 0;
  if (!c.profils || typeof c.profils !== 'object' || Array.isArray(c.profils)) c.profils = {};
  return c;
}

function chargerConfig() {
  if (!fs.existsSync(CONFIG)) {
    const c = normaliserConfig({});
    sauverConfig(c);
    return c;
  }
  try {
    const brut = lireJSON(CONFIG);
    const c = normaliserConfig(brut);
    if (!brut.jeton) sauverConfig(c); // config d'une ancienne version : on fixe le jeton créé
    return c;
  } catch (e) {
    // On ne remplace pas un fichier que l'utilisateur a modifié : il contient peut-être sa clé.
    throw new Error(`config.json est illisible (${e.message}). Corrigez-le, ou supprimez-le pour repartir des valeurs par défaut.`);
  }
}

const sauverConfig = (c) => ecrireAtomique(CONFIG, JSON.stringify(c, null, 2) + '\n', false);

// Change de preset. Chaque preset garde sa propre clé : la clé d'un service
// n'est donc jamais envoyée à un autre.
function changerPreset(config, nom) {
  if (!Object.hasOwn(PRESETS, nom)) throw new Error(`Preset inconnu : ${nom}`);
  const profils = { ...config.profils };
  profils[config.preset] = { base: config.base, model: config.model, key: config.key };
  return { ...config, profils, preset: nom, ...PRESETS[nom], key: '', ...profils[nom] };
}

/* ---------- Personnages et conversations ---------- */

// Personnage   : name, desc, apparence (pour les images), accueil (première réplique), couleur,
//                avatar, voix, narrateur, etat {humeur, relation}, lb [{k, v, cles, toujours}] (univers),
//                facts [{id, t, cat, epingle, attente}] (souvenirs ; attente = à valider)
// Conversation : titre, scene, persos [ids], sum (résumé), vu (messages déjà résumés), msgs,
//                chronique [phrases] (une par résumé, jamais réécrite), etats {perso: {humeur, relation}},
//                choix (proposer des suites), suites [textes], decor (image de fond)
// Message      : id, role (user | assistant | image), content, date, perso, variantes, choix, image

const nouvelId = () => crypto.randomBytes(6).toString('hex');
const idValide = (id) => typeof id === 'string' && /^[a-f0-9]{12}$/.test(id);
const imageValide = (f) => typeof f === 'string' && /^[a-f0-9]{12}\.(png|jpg|gif|webp)$/.test(f);
const CATEGORIES = ['identité', 'relation', 'événement', 'promesse', 'goût', 'lieu', 'autre'];
const COULEURS = ['#e08a6d', '#d9a441', '#8fb573', '#5fb3a5', '#6da3d9', '#9b8ae0', '#d67fb0'];
const liste = (v) => (Array.isArray(v) ? v : []);

function normaliserFait(f) {
  const b = typeof f === 'string' ? { t: f } : f || {};
  return {
    id: idValide(b.id) ? b.id : nouvelId(),
    t: texte(b.t).trim(),
    cat: CATEGORIES.includes(b.cat) ? b.cat : 'autre',
    epingle: b.epingle === true,
    attente: b.attente === true,
  };
}

const { EXPRESSIONS } = require('./expressions');
const { AMBIANCES, ROLES } = require('./ambiances');
const normaliserEtat = (e) => ({ humeur: texte(e?.humeur).slice(0, 30), relation: texte(e?.relation).slice(0, 40) });

const NORMES = {
  persos(b) {
    return {
      id: b.id,
      name: texte(b.name).trim() || 'Sans nom',
      desc: texte(b.desc),
      apparence: texte(b.apparence),
      accueil: texte(b.accueil),
      narrateur: b.narrateur === true,
      libre: b.libre === true, // monde d'une session libre
      moi: { nom: texte(b.moi?.nom), desc: texte(b.moi?.desc) }, // qui est l'utilisateur dans ce monde
      ambiance: Object.hasOwn(AMBIANCES, b.ambiance) ? b.ambiance : '', // vide : comme dans les réglages
      favori: b.favori === true,
      etat: normaliserEtat(b.etat),
      couleur: /^#[0-9a-f]{6}$/i.test(b.couleur) ? b.couleur : COULEURS[parseInt(b.id.slice(0, 4), 16) % COULEURS.length],
      avatar: imageValide(b.avatar) ? b.avatar : '',
      expressions: Object.fromEntries(Object.keys(EXPRESSIONS).filter((k) => imageValide(b.expressions?.[k])).map((k) => [k, b.expressions[k]])), // visage -> image
      voix: { nom: texte(b.voix?.nom), ton: nombre(b.voix?.ton, 1, 0.5, 1.8), vitesse: nombre(b.voix?.vitesse, 1, 0.5, 2) },
      lb: liste(b.lb).filter((e) => e && typeof e === 'object')
        .map((e) => ({ k: texte(e.k), v: texte(e.v), cles: texte(e.cles), toujours: e.toujours !== false })),
      facts: liste(b.facts).map(normaliserFait).filter((f) => f.t),
      cree: nombre(b.cree, 0, 0, 1e15),
      maj: nombre(b.maj, nombre(b.cree, 0, 0, 1e15), 0, 1e15),
    };
  },
  chats(b) {
    const msgs = liste(b.msgs).filter((m) => m && ['user', 'assistant', 'image'].includes(m.role)).map((m) => {
      const x = { id: idValide(m.id) ? m.id : nouvelId(), role: m.role, content: texte(m.content), date: nombre(m.date, 0, 0, 1e15) };
      if (m.role === 'image') x.image = imageValide(m.image) ? m.image : '';
      if (m.role === 'assistant') {
        x.perso = texte(m.perso);
        if (texte(m.humeur)) x.humeur = m.humeur.slice(0, 30);
        if (Object.hasOwn(EXPRESSIONS, m.visage)) x.visage = m.visage;
        const v = liste(m.variantes).filter((t) => typeof t === 'string');
        if (v.length > 1) {
          x.variantes = v;
          x.choix = Math.round(nombre(m.choix, v.length - 1, 0, v.length - 1));
          x.content = v[x.choix];
        }
      }
      return x;
    });
    return {
      id: b.id,
      titre: texte(b.titre),
      scene: texte(b.scene),
      persos: liste(b.persos).filter(idValide),
      sum: texte(b.sum),
      vu: Math.round(nombre(b.vu, 0, 0, msgs.length)),
      msgs,
      chronique: liste(b.chronique).filter((t) => typeof t === 'string' && t.trim()),
      etats: Object.fromEntries(Object.entries(b.etats || {}).filter(([k]) => idValide(k)).map(([k, v]) => [k, normaliserEtat(v)])),
      choix: b.choix === true,
      suites: liste(b.suites).filter((t) => typeof t === 'string' && t.trim()).slice(0, 3),
      decor: imageValide(b.decor) ? b.decor : '',
      cree: nombre(b.cree, 0, 0, 1e15),
      maj: nombre(b.maj, nombre(b.cree, 0, 0, 1e15), 0, 1e15),
    };
  },
};

const cache = new Map(); // fichier -> { cle, valeur } : évite de relire ce qui n'a pas changé
const fichierDe = (type, id) => path.join(DOSSIERS[type], `${id}.json`);

function lireFichier(type, id) {
  const f = fichierDe(type, id);
  const st = fs.statSync(f);
  const cle = `${st.mtimeMs}:${st.size}`;
  const connu = cache.get(f);
  if (connu?.cle === cle) return connu.valeur;
  const brut = lireJSON(f);
  if (!brut || typeof brut !== 'object' || Array.isArray(brut)) throw new SyntaxError('contenu inattendu');
  const valeur = NORMES[type]({ ...brut, id });
  cache.set(f, { cle, valeur });
  return valeur;
}

// Lit un élément. Un fichier abîmé est mis de côté et remplacé par sa copie de secours.
function lire(type, id) {
  if (!idValide(id)) return null;
  const f = fichierDe(type, id);
  try {
    return structuredClone(lireFichier(type, id));
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    if (!(e instanceof SyntaxError)) throw e;
    let secours;
    try { secours = lireJSON(`${f}.bak`); } catch { return null; }
    fs.renameSync(f, `${f}.illisible-${horodatage()}`);
    ecrireAtomique(f, JSON.stringify(secours, null, 1), false);
    console.error(`${path.basename(f)} était illisible : copie de secours restaurée.`);
    return structuredClone(lireFichier(type, id));
  }
}

function lister(type) {
  return fs.readdirSync(DOSSIERS[type])
    .filter((f) => /^[a-f0-9]{12}\.json$/.test(f))
    .map((f) => lire(type, f.slice(0, 12)))
    .filter(Boolean)
    .sort((a, b) => (type === 'chats' ? b.maj - a.maj : a.cree - b.cree));
}

function ecrire(type, objet) {
  const valeur = NORMES[type](objet);
  const f = fichierDe(type, valeur.id);
  ecrireAtomique(f, JSON.stringify(valeur, null, 1), true);
  cache.delete(f);
  return valeur;
}

const creer = (type, champs) => ecrire(type, { maj: Date.now(), cree: Date.now(), ...champs, id: nouvelId() });

// Lecture, modification et écriture d'un seul trait : rien ne peut s'intercaler
// dans ce programme entre la lecture et l'écriture.
function modifier(type, id, changer) {
  const objet = lire(type, id);
  if (!objet) throw new Error(type === 'chats' ? 'Cette conversation n’existe plus.' : 'Ce personnage n’existe plus.');
  const resultat = changer(objet);
  objet.maj = Math.max(Date.now(), objet.maj + 1); // toujours croissant : sert à la synchronisation
  ecrire(type, objet);
  return resultat;
}

// Suppression douce : le fichier part dans data/corbeille.
function supprimer(type, id) {
  if (!idValide(id) || !fs.existsSync(fichierDe(type, id))) return;
  fs.mkdirSync(DOSSIERS.corbeille, { recursive: true });
  fs.renameSync(fichierDe(type, id), path.join(DOSSIERS.corbeille, `${type}-${id}-${horodatage()}.json`));
  fs.rmSync(`${fichierDe(type, id)}.bak`, { force: true });
}

// Suppression définitive : le fichier, sa copie de secours et les images que plus rien n'utilise.
function effacer(type, id) {
  const objet = lire(type, id);
  if (!objet) return;
  const f = fichierDe(type, id);
  for (const n of fs.readdirSync(DOSSIERS[type]).filter((x) => x.startsWith(`${id}.json`) && x !== `${id}.json`)) {
    fs.rmSync(path.join(DOSSIERS[type], n), { force: true });
  }
  fs.rmSync(f, { force: true });
  cache.delete(f);
  const utiles = new Set([...lister('persos'), ...lister('chats')].flatMap(imagesDe));
  for (const n of imagesDe(objet)) if (!utiles.has(n)) fs.rmSync(cheminImage(n), { force: true });
}

const enCorbeille = () => (fs.existsSync(DOSSIERS.corbeille) ? fs.readdirSync(DOSSIERS.corbeille).filter((f) => f.endsWith('.json')) : []);
const viderCorbeille = () => enCorbeille().forEach((f) => fs.rmSync(path.join(DOSSIERS.corbeille, f), { force: true }));

function ajouterImage({ octets, type }) {
  const nom = `${nouvelId()}.${type}`;
  fs.writeFileSync(path.join(DOSSIERS.images, nom), octets);
  return nom;
}
// Enregistre une image reçue d'un autre appareil sous son nom d'origine.
function poserImage(nom, octets) {
  if (!imageValide(nom)) throw new Error('Nom d’image refusé.');
  fs.writeFileSync(path.join(DOSSIERS.images, nom), octets);
}
const retirerImage = (nom) => { if (imageValide(nom)) fs.rmSync(path.join(DOSSIERS.images, nom), { force: true }); };
const cheminImage = (nom) => (imageValide(nom) ? path.join(DOSSIERS.images, nom) : null);

/* ---------- Démarrage et reprise de la V1 ---------- */

// Transforme une mémoire V1 (ou un export de l'interface web V1) en personnage + conversation.
function importerV1(m) {
  const p = creer('persos', { name: texte(m.card?.name) || 'Personnage', desc: texte(m.card?.desc), lb: m.lb, facts: m.facts });
  if (!liste(m.msgs).length && !texte(m.sum)) return { persos: 1, chats: 0 };
  creer('chats', {
    persos: [p.id], sum: m.sum, vu: m.vu,
    msgs: liste(m.msgs).filter((x) => x && typeof x.content === 'string').map((x) => ({ ...x, perso: p.id })),
  });
  return { persos: 1, chats: 1 };
}

// Crée les dossiers. À la première ouverture de la V2, reprend data/memory.json sans y toucher.
function preparer() {
  const premiere = !fs.existsSync(DOSSIERS.persos);
  for (const t of ['persos', 'chats', 'images']) fs.mkdirSync(DOSSIERS[t], { recursive: true });
  const v1 = path.join(DATA, 'memory.json');
  if (!premiere) return '';
  for (const f of [v1, `${v1}.bak`]) {
    try {
      const m = lireJSON(f);
      if (!m.card?.name && !liste(m.msgs).length && !liste(m.lb).length) return '';
      importerV1(m);
      return 'Votre personnage et votre conversation de la première version ont été repris.';
    } catch { /* absent ou abîmé : on essaie la copie de secours */ }
  }
  return fs.existsSync(v1) ? 'L’ancienne mémoire (data/memory.json) est illisible : elle n’a pas été reprise.' : '';
}

/* ---------- Sauvegarde, import, export ---------- */

function horodatage() {
  const d = new Date();
  const p = (n, l = 2) => String(n).padStart(l, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}h${p(d.getMinutes())}m${p(d.getSeconds())}-${p(d.getMilliseconds(), 3)}`;
}

// Images utilisées par un personnage ou une conversation.
const imagesDe = (o) => [o.avatar, o.decor, ...Object.values(o.expressions || {}), ...liste(o.msgs).map((m) => m.image)].filter(imageValide);

// Tout dans un seul objet JSON, images comprises. Aucune clé API.
function sauvegarde(avecImages = true) {
  const persos = lister('persos');
  const chats = lister('chats');
  const noms = new Set([...persos, ...chats].flatMap(imagesDe));
  const images = {};
  for (const n of avecImages ? noms : []) {
    try { images[n] = fs.readFileSync(cheminImage(n)).toString('base64'); } catch { /* image manquante : ignorée */ }
  }
  return { type: 'chat-ia', version: 2, persos, chats, images };
}

// Ajoute le contenu d'une sauvegarde sous de nouveaux identifiants : rien n'est remplacé.
function importer(b) {
  if (b?.type !== 'chat-ia') {
    if (b && typeof b === 'object' && (b.card || b.msgs)) return importerV1(b);
    throw new Error('Ce fichier n’est pas une sauvegarde de Chat IA.');
  }
  const { typeImage } = require('./api');
  const images = {};
  for (const [nom, b64] of Object.entries(b.images || {})) {
    const octets = Buffer.from(String(b64), 'base64');
    const type = typeImage(octets);
    if (type) images[nom] = ajouterImage({ octets, type });
  }
  const ids = {};
  for (const p of liste(b.persos)) ids[p.id] = creer('persos', { ...p, avatar: images[p.avatar], expressions: Object.fromEntries(Object.entries(p.expressions || {}).map(([k, v]) => [k, images[v]])) }).id;
  for (const c of liste(b.chats)) {
    creer('chats', {
      ...c,
      persos: liste(c.persos).map((i) => ids[i]).filter(Boolean),
      decor: images[c.decor],
      etats: Object.fromEntries(Object.entries(c.etats || {}).filter(([k]) => ids[k]).map(([k, v]) => [ids[k], v])),
      msgs: liste(c.msgs).map((m) => ({ ...m, perso: ids[m.perso], image: images[m.image] })),
    });
  }
  return { persos: liste(b.persos).length, chats: liste(b.chats).length };
}

// Conversation lisible, en Markdown.
function enMarkdown(chat, config) {
  const noms = Object.fromEntries(lister('persos').map((p) => [p.id, p.name]));
  return [
    `# ${titreDe(chat)}`, '',
    ...(chat.scene ? [`*${chat.scene}*`, ''] : []),
    ...(chat.sum ? ['## Résumé', '', chat.sum, '', '## Conversation', ''] : []),
    ...chat.msgs.flatMap((m) => [
      m.role === 'image' ? `*[Image : ${m.content}]*` : `**${m.role === 'user' ? config.moi.nom || 'Vous' : noms[m.perso] || 'IA'} :** ${m.content}`, '',
    ]),
  ].join('\n');
}

// Titre choisi, sinon début du premier message de l'utilisateur.
function titreDe(chat) {
  if (chat.titre) return chat.titre;
  const t = (chat.msgs.find((m) => m.role === 'user')?.content || '').replace(/[*_]/g, '').replace(/\s+/g, ' ').trim();
  if (t) return t.length > 60 ? `${t.slice(0, 59)}…` : t;
  const noms = chat.persos.map((id) => lire('persos', id)?.name).filter(Boolean);
  return noms.length ? `Début avec ${noms.join(', ')}` : 'Nouvelle conversation';
}

module.exports = {
  RACINE, DATA, DOSSIERS, PRESETS, STYLES, CATALOGUE, CONFIG_DEFAUT, CATEGORIES,
  chargerConfig, sauverConfig, normaliserConfig, changerPreset,
  nouvelId, normaliserFait, lire, lister, creer, ecrire, modifier, supprimer, effacer, enCorbeille, viderCorbeille, poserImage, retirerImage, imagesDe, imageValide,
  ajouterImage, cheminImage, preparer, sauvegarde, importer, enMarkdown, titreDe, horodatage, ecrireAtomique,
};
