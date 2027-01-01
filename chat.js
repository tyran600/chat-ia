'use strict';
// chat.js : interface en ligne de commande. Partage ses données avec l'application.

if (Number(process.versions.node.split('.')[0]) < 18) {
  console.error('Node 18 ou plus récent est nécessaire : https://nodejs.org');
  process.exit(1);
}

const path = require('path');
const readline = require('readline');
const store = require('./lib/store');
const moteur = require('./lib/moteur');
const memoire = require('./lib/memoire');
const { creerSauvegarde, lieuPC } = require('./lib/sauvegarde');

/* ---------- Affichage ---------- */

const couleurs = process.stdout.isTTY && !process.env.NO_COLOR;
const style = (code) => (t) => (couleurs ? `\x1b[${code}m${t}\x1b[0m` : String(t));
const gris = style('90');
const cyan = style('36');
const jaune = style('33');
const rouge = style('31');
const gras = style('1');
const dire = (t = '') => process.stdout.write(t + '\n');
const info = (t) => dire(gris(t));
const court = (t, n) => {
  const s = t.replace(/\s+/g, ' ').trim();
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
};

/* ---------- État ---------- */

let chatId = null; // conversation ouverte
let enCours = null; // AbortController de l'appel en cours
let reprise = 0; // après un résumé raté, nombre de messages avant un nouvel essai

const chatActuel = () => store.lire('chats', chatId);
const persoActuel = () => moteur.presentsDe(chatActuel())[0];
const nomDe = (id) => store.lire('persos', id)?.name || 'IA';

// Exécute une tâche annulable par Ctrl+C.
async function annulable(tache) {
  enCours = new AbortController();
  try { return await tache(enCours.signal); } finally { enCours = null; }
}

/* ---------- Conversation ---------- */

async function parler(options) {
  try {
    await annulable((signal) => moteur.generer({
      chatId, signal, ...options,
      emettre(type, d) {
        if (type === 'debut') process.stdout.write(cyan(gras(`${nomDe(d.perso)} › `)));
        else if (type === 'token') process.stdout.write(d.t);
        else if (type === 'attente') info(`\nLe service demande de patienter : nouvel essai dans ${d.s} s (Ctrl+C pour annuler).`);
        else if (type === 'service') info(`${d.de} est limité ou en panne, ${d.vers} prend le relais.`);
        else if (type === 'fin') { dire(); if (d.avis) info(d.avis); }
      },
    }));
  } catch (e) {
    dire();
    (e.annule ? info : (t) => dire(rouge(t)))(e.message);
    return info('Votre message est enregistré. /refaire pour réessayer.');
  }
  const chat = chatActuel();
  if (memoire.resumeDu(store.chargerConfig(), chat) && chat.msgs.length >= reprise) await lancerResume(false);
  return undefined;
}

async function lancerResume(tout) {
  info('Résumé de la conversation en cours…');
  try {
    const { nouveaux } = await annulable((signal) => memoire.resumer(store.chargerConfig(), chatId, {
      tout, signal, surAttente: (s) => info(`Le service demande de patienter : ${s} s.`),
    }));
    reprise = 0;
    info('Résumé à jour.');
    nouveaux.forEach((f) => info(`  + ${f}`));
  } catch (e) {
    reprise = chatActuel().msgs.length + 4;
    info(`Résumé reporté : ${e.message} La mémoire est intacte.`);
  }
}

function ouvrir(id) {
  chatId = id;
  reprise = 0;
  const chat = chatActuel();
  dire(gras(store.titreDe(chat)) + gris(`   avec ${moteur.presentsDe(chat).map((p) => p.name).join(', ')}`));
  chat.msgs.filter((m) => m.role !== 'image').slice(-6)
    .forEach((m) => info(`${m.role === 'user' ? 'Vous' : nomDe(m.perso)} › ${court(m.content, 100)}`));
  dire();
}

/* ---------- Commandes ---------- */

const AIDE = [
  ['/persos', 'liste les personnages'],
  ['/perso <n>', 'nouvelle conversation avec le personnage n'],
  ['/scene <n> <n>…', 'nouvelle scène avec plusieurs personnages'],
  ['/chats', 'liste les conversations'],
  ['/chat <n>', 'ouvre la conversation n'],
  ['/fiche <nom> | <desc>', 'modifie le personnage de la conversation'],
  ['/nouveau <nom> | <desc>', 'crée un personnage'],
  ['/lore <titre> | <texte>', 'ajoute ou remplace un fait permanent'],
  ['/memoire', 'affiche toute la mémoire'],
  ['/oubli <n>', 'supprime l’élément numéro n de /memoire'],
  ['/resume', 'résume maintenant et affiche le résumé'],
  ['/resume <texte>', 'remplace le résumé à la main'],
  ['/refaire', 'redemande la dernière réplique'],
  ['/new', 'nouvelle conversation avec les mêmes personnages'],
  ['/export', 'exporte la conversation en Markdown'],
  ['/preset [nom]', `change de service : ${Object.keys(store.PRESETS).join(', ')}`],
  ['/modele <id>', 'change de modèle'],
  ['/cle <clé>', 'enregistre la clé API du service actif'],
  ['/aide', 'affiche cette aide'],
  ['/quitter', 'quitte'],
];

// Coupe « titre | texte » sur la première barre verticale.
function deuxParties(arg) {
  const i = arg.indexOf('|');
  return i < 0 ? [arg.trim(), ''] : [arg.slice(0, i).trim(), arg.slice(i + 1).trim()];
}
const choisir = (liste, arg) => liste[Number(arg) - 1];

function changerConfig(champs) {
  store.sauverConfig(store.normaliserConfig({ ...store.chargerConfig(), ...champs }));
}
function afficherService() {
  const c = store.chargerConfig();
  dire(`Service : ${c.preset}   Modèle : ${c.model}`);
  if (!c.key && !['pollinations', 'custom'].includes(c.preset)) info('Ce service exige une clé : /cle <clé>');
}

const COMMANDES = {
  persos: () => store.lister('persos').forEach((p, i) => dire(`  ${i + 1}. ${p.name}${gris(`  ${court(p.desc, 70)}`)}`)),
  perso(arg) {
    const p = choisir(store.lister('persos'), arg);
    if (!p) return dire('Usage : /perso <n> (voir /persos).');
    return ouvrir(moteur.creerChat([p.id]).id);
  },
  scene(arg) {
    const tous = store.lister('persos');
    const ids = [...new Set(arg.split(/[\s,]+/).map((n) => choisir(tous, n)?.id).filter(Boolean))];
    if (ids.length < 2) return dire('Usage : /scene <n> <n>… (voir /persos).');
    return ouvrir(moteur.creerChat(ids).id);
  },
  chats: () => store.lister('chats').slice(0, 30).forEach((c, i) => dire(`  ${i + 1}. ${court(store.titreDe(c), 60)}${gris(`  ${moteur.presentsDe(c).map((p) => p.name).join(', ')}`)}`)),
  chat(arg) {
    const c = choisir(store.lister('chats'), arg);
    return c ? ouvrir(c.id) : dire('Usage : /chat <n> (voir /chats).');
  },
  fiche(arg) {
    const p = persoActuel();
    if (!arg) return dire(`${p.name} — ${p.desc}`);
    const [name, desc] = deuxParties(arg);
    store.modifier('persos', p.id, (x) => { x.name = name; if (arg.includes('|')) x.desc = desc; });
    return info(`Fiche enregistrée : ${name}`);
  },
  nouveau(arg) {
    const [name, desc] = deuxParties(arg);
    if (!name) return dire('Usage : /nouveau <nom> | <description>');
    return ouvrir(moteur.creerChat([store.creer('persos', { name, desc }).id]).id);
  },
  lore(arg) {
    const [k, v] = deuxParties(arg);
    if (!k || !v) return dire('Usage : /lore <titre> | <texte>');
    store.modifier('persos', persoActuel().id, (p) => {
      const existant = p.lb.find((e) => e.k.toLowerCase() === k.toLowerCase());
      if (existant) existant.v = v;
      else p.lb.push({ k, v, cles: '', toujours: true });
    });
    return info(`Lore enregistré : ${k}`);
  },
  memoire() {
    const chat = chatActuel();
    const p = persoActuel();
    let n = 0;
    dire(`${gras('PERSONNAGE')}\n  ${p.name} — ${p.desc || '(sans description)'}`);
    dire(gras('UNIVERS'));
    p.lb.forEach((e) => dire(`  ${++n}. ${e.k} : ${e.v}`));
    dire(gras('MÉMOIRE'));
    p.facts.forEach((f) => dire(`  ${++n}. ${f.t}${gris(` [${f.cat}${f.attente ? ', à confirmer dans l’application' : ''}]`)}`));
    dire(`${gras('RÉSUMÉ')}\n${chat.sum ? chat.sum.replace(/^/gm, '  ') : gris('  (vide)')}`);
  },
  oubli(arg) {
    const p = persoActuel();
    const n = Number(arg);
    if (!Number.isInteger(n) || n < 1 || n > p.lb.length + p.facts.length) return dire('Usage : /oubli <n> (voir /memoire).');
    store.modifier('persos', p.id, (x) => { if (n <= x.lb.length) x.lb.splice(n - 1, 1); else x.facts.splice(n - 1 - x.lb.length, 1); });
    return info('Oublié.');
  },
  async resume(arg) {
    if (arg) store.modifier('chats', chatId, (c) => { c.sum = arg; });
    else if (chatActuel().msgs.length > chatActuel().vu) await lancerResume(true);
    dire(chatActuel().sum || gris('(aucun résumé)'));
  },
  async refaire() {
    const dernier = chatActuel().msgs.findLast((m) => m.role !== 'image');
    await parler(dernier?.role === 'assistant' ? { mode: 'regenerer', msgId: dernier.id } : {});
  },
  new: () => ouvrir(moteur.creerChat(chatActuel().persos).id),
  export() {
    const f = path.join(store.DOSSIERS.exports, `conversation-${store.horodatage()}.md`);
    store.ecrireAtomique(f, store.enMarkdown(chatActuel(), store.chargerConfig()), false);
    info(`Exporté : ${f}`);
  },
  preset(arg) {
    if (arg && !Object.hasOwn(store.PRESETS, arg)) return dire(`Presets : ${Object.keys(store.PRESETS).join(', ')}`);
    if (arg) store.sauverConfig(store.changerPreset(store.chargerConfig(), arg));
    return afficherService();
  },
  modele(arg) { if (arg) changerConfig({ model: arg }); afficherService(); },
  cle(arg) {
    if (!arg) return dire('Usage : /cle <clé>');
    changerConfig({ key: arg });
    return info('Clé enregistrée.');
  },
  aide: () => AIDE.forEach(([c, d]) => dire(`  ${jaune(c.padEnd(27))}${d}`)),
};

// Traite une ligne saisie. Renvoie false pour quitter.
async function traiter(ligne) {
  const saisie = ligne.trim();
  if (!saisie) return true;
  if (!saisie.startsWith('/')) {
    await parler({ texte: saisie });
    return true;
  }
  const [, nom, arg] = /^\/(\S*)\s*([\s\S]*)$/.exec(saisie);
  const cle = memoire.simplifier(nom); // accepte /mémoire, /résumé…
  if (cle === 'quitter') return false;
  if (Object.hasOwn(COMMANDES, cle)) await COMMANDES[cle](arg.trim());
  else dire(`Commande inconnue : /${nom}. Tapez /aide.`);
  return true;
}

/* ---------- Démarrage ---------- */

function demarrer() {
  const config = store.chargerConfig();
  const avis = store.preparer();
  const sauvegarde = creerSauvegarde(lieuPC());
  dire(gras('Chat IA') + gris(`   ${config.preset} ${config.model}   /aide pour les commandes`));
  if (avis) dire(jaune(avis));
  // Reprend la dernière conversation ; à défaut, crée un premier personnage.
  const dernier = store.lister('chats').find((c) => moteur.presentsDe(c).length);
  if (dernier) ouvrir(dernier.id);
  else {
    const p = store.lister('persos')[0] || store.creer('persos', { name: 'Personnage' });
    ouvrir(moteur.creerChat([p.id]).id);
    info('Donnez-lui une identité : /fiche <nom> | <description>');
  }

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: jaune('Vous › ') });
  const file = []; // lignes saisies pendant une génération : traitées ensuite, dans l'ordre
  let occupe = false;
  let ferme = false;
  const quitter = () => { dire('À bientôt.'); process.exit(0); }; // tout est déjà sur le disque

  async function vider() {
    if (occupe) return;
    occupe = true;
    while (file.length) {
      try {
        if (!(await traiter(file.shift()))) return quitter();
        await sauvegarde.automatique().catch((e) => info(`Copie de sécurité impossible : ${e.message}`));
      } catch (e) {
        dire(rouge(`Erreur : ${e.message}`));
      }
    }
    occupe = false;
    if (ferme) quitter();
    else rl.prompt();
  }
  // Ctrl+C : annule la génération en cours, sinon quitte.
  const interrompre = () => {
    if (!enCours) return quitter();
    file.length = 0;
    return enCours.abort();
  };
  rl.on('line', (l) => { file.push(l); vider(); });
  rl.on('SIGINT', interrompre);
  process.on('SIGINT', interrompre);
  rl.on('close', () => { ferme = true; if (!occupe) quitter(); });
  rl.prompt();
}

try {
  demarrer();
} catch (e) {
  console.error(rouge(e.message));
  process.exit(1);
}
