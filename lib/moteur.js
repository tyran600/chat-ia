'use strict';
// moteur.js : règles de la conversation, communes au serveur et à la ligne de commande.

const store = require('./store');
const { discuter, creerImage } = require('./api');
const memoire = require('./memoire');
const { EXPRESSIONS, choisirVisage } = require('./expressions');

const presentsDe = (chat) => chat.persos.map((id) => store.lire('persos', id)).filter(Boolean);

function lireChat(id) {
  const chat = store.lire('chats', id);
  if (!chat) throw new Error('Cette conversation n’existe plus.');
  return chat;
}

// Nouvelle conversation, ouverte par la première réplique des personnages qui en ont une.
function creerChat(persos, champs = {}, sansAccueil = false) {
  const presents = persos.map((id) => store.lire('persos', id)).filter(Boolean);
  if (!presents.length) throw new Error('Choisissez au moins un personnage.');
  const config = store.chargerConfig();
  const msgs = presents.filter((p) => !sansAccueil && p.accueil.trim()).map((p) => ({
    role: 'assistant', perso: p.id, date: Date.now(),
    content: p.accueil.replace(/\{\{char\}\}/gi, () => p.name).replace(/\{\{user\}\}/gi, () => config.moi.nom || 'vous'),
  }));
  const etats = Object.fromEntries(presents.filter((p) => p.etat.humeur || p.etat.relation).map((p) => [p.id, p.etat])); // la relation suit le personnage
  return store.creer('chats', { ...champs, persos: presents.map((p) => p.id), msgs, etats });
}

// Qui répond dans une scène à plusieurs : le personnage nommé dans le message,
// sinon celui qui n'a pas parlé depuis le plus longtemps.
function choisirPerso(chat, presents, texte) {
  if (presents.length < 2) return presents[0];
  const t = ` ${memoire.simplifier(texte)} `;
  const places = presents
    .map((p) => ({ p, i: t.indexOf(` ${memoire.simplifier(p.name).split(' ')[0]} `) }))
    .filter((x) => x.i >= 0)
    .sort((a, b) => a.i - b.i);
  if (places.length) return places[0].p;
  const dernier = (p) => chat.msgs.findLastIndex((m) => m.perso === p.id);
  return [...presents].sort((a, b) => dernier(a) - dernier(b))[0];
}

// Produit une réplique. Modes : repondre, regenerer (nouvelle variante), continuer (allonge).
// emettre(type, données) signale : message, debut, token, attente, fin.
async function generer({ chatId, persoId, mode = 'repondre', msgId, texte = '', signal, emettre = () => {} }) {
  const config = store.chargerConfig();
  let chat = lireChat(chatId);
  const presents = presentsDe(chat);
  if (!presents.length) throw new Error('Le personnage de cette conversation a été supprimé. Ajoutez-en un dans Coulisses.');

  // Le message de l'utilisateur est enregistré tout de suite : une panne ne le perd pas.
  if (texte.trim()) {
    const m = { id: store.nouvelId(), role: 'user', content: texte.trim(), date: Date.now() };
    store.modifier('chats', chatId, (c) => { c.msgs.push(m); c.suites = []; });
    // Session libre : les demandes durables deviennent des souvenirs épinglés, donc toujours rappelés.
    const durables = memoire.demandesDurables(texte);
    for (const p of durables.length ? presents.filter((x) => x.libre) : []) {
      store.modifier('persos', p.id, (x) => {
        for (const t of durables) if (!memoire.dejaConnu(x.facts, `L’utilisateur : ${t}`)) x.facts.push(store.normaliserFait({ t: `L’utilisateur : ${t}`, cat: 'autre', epingle: true }));
      });
      Object.assign(p, store.lire('persos', p.id));
    }
    emettre('message', { message: m });
    chat = lireChat(chatId);
  }

  let perso;
  let consigne = '';
  const cible = mode === 'repondre' ? null : chat.msgs.find((m) => m.id === msgId && m.role === 'assistant');
  if (mode !== 'repondre') {
    if (!cible) throw new Error('Cette réplique n’existe plus.');
    perso = presents.find((p) => p.id === cible.perso) || presents[0];
    const i = chat.msgs.indexOf(cible);
    chat.msgs = chat.msgs.slice(0, mode === 'continuer' ? i + 1 : i);
    if (mode === 'continuer') consigne = '(Poursuis ta dernière réplique exactement où elle s’arrête, sans rien répéter.)';
  } else {
    const dernier = chat.msgs.findLast((m) => m.role === 'user');
    perso = presents.find((p) => p.id === persoId) || choisirPerso(chat, presents, texte || dernier?.content || '');
  }

  // Conversation encore vide : le personnage lance la scène.
  if (!chat.msgs.some((m) => m.role !== 'image')) consigne = memoire.consigneOuverture(chat, perso);

  const id = cible?.id || store.nouvelId();
  emettre('debut', { id, perso: perso.id, mode });

  // Enregistre ce qui a été reçu, complet ou non.
  const garder = (brut) => {
    const { propre, marques } = memoire.lireMarques(brut);
    if (!propre) throw new Error('Le modèle a renvoyé une réponse vide.');
    const { humeur, relation, suites } = marques;
    if (humeur || relation) {
      store.modifier('persos', perso.id, (p) => { p.etat = { humeur: humeur || p.etat.humeur, relation: relation || p.etat.relation }; });
    }
    return store.modifier('chats', chatId, (c) => {
      c.suites = suites;
      if (humeur || relation) c.etats[perso.id] = { humeur: humeur || c.etats[perso.id]?.humeur, relation: relation || c.etats[perso.id]?.relation };
      const m = ranger(c, propre);
      if (humeur) m.humeur = humeur;
      const visage = choisirVisage(marques.visage, humeur);
      if (visage) m.visage = visage; else delete m.visage;
      return m;
    });
  };
  const ranger = (c, recu) => {
    if (mode === 'repondre') {
      const m = { id, role: 'assistant', perso: perso.id, content: recu, date: Date.now() };
      c.msgs.push(m);
      return m;
    }
    const m = c.msgs.find((x) => x.id === id);
    if (!m) throw new Error('Cette réplique n’existe plus.');
    if (mode === 'regenerer') {
      m.variantes = [...(m.variantes || [m.content]), recu];
      m.choix = m.variantes.length - 1;
      m.content = recu;
    } else {
      m.content += (/\s$/.test(m.content) || /^[\s.,;:!?…)]/.test(recu) ? '' : ' ') + recu;
      if (m.variantes) m.variantes[m.choix] = m.content;
    }
    return m;
  };
  const filtre = memoire.filtrerMarques((t) => emettre('token', { t }));

  try {
    const r = await discuter({
      config, signal,
      messages: memoire.composerMessages(config, chat, perso, presents, consigne),
      surToken: (t) => filtre.ajouter(t),
      surAttente: (s) => emettre('attente', { s }),
      surService: (de, vers) => emettre('service', { de, vers }),
    });
    const avis = r.fin === 'length' ? 'Réplique coupée à la longueur maximale. « Continuer » la prolonge.'
      : r.fin ? '' : 'Le flux s’est arrêté sans signal de fin : la réplique est peut-être incomplète.';
    const message = garder(r.texte);
    emettre('fin', { message, avis, service: r.service });
    return message;
  } catch (e) {
    if (!e.partiel) throw e;
    const message = garder(e.partiel);
    emettre('fin', { message, avis: `${e.message} Le début de la réplique est conservé.`, annule: !!e.annule });
    return message;
  }
}

/* ---------- Images ---------- */

// La clé des images, ou celle du même service déjà enregistrée pour le texte.
function reglageImage(config) {
  const origine = (u) => { try { return new URL(u.replace(/[{}]/g, '')).origin; } catch { return ''; } };
  const ici = origine(config.image.url);
  const voisin = [{ base: config.base, key: config.key }, ...Object.values(config.profils)].find((p) => p.key && origine(p.base) === ici);
  return { ...config.image, key: config.image.key || voisin?.key || '' };
}

// Style complet : style principal, options cochées, style libre. Un décor vide ignore les tenues.
function composerStyle(image, genre) {
  const coches = Object.entries(store.CATALOGUE)
    .filter(([groupe]) => genre !== 'decor' || groupe !== 'Tenues')
    .flatMap(([, g]) => Object.entries(g).filter(([k]) => image.options.includes(k)).map(([, v]) => v));
  return [store.STYLES[image.style], ...coches, image.libre.trim()].filter(Boolean).join(', ');
}

// Fait décrire la scène, ou seulement le lieu, par le modèle.
async function decrire(config, chat, presents, genre, signal) {
  const noms = Object.fromEntries(presents.map((p) => [p.id, p.name]));
  const recent = chat.msgs.filter((m) => m.role !== 'image').slice(-6)
    .map((m) => `${m.role === 'user' ? memoire.nomMoi(config) : noms[m.perso] || 'Quelqu’un'} : ${m.content}`).join('\n').slice(-5000);
  const physiques = presents.filter((p) => !p.narrateur).map((p) => `- ${p.name} : ${p.apparence || p.desc.slice(0, 250)}`).join('\n');
  const { texte } = await discuter({
    config, signal, temperature: 0.5, maxTokens: Math.max(600, Math.min(config.max_tokens, 1500)),
    messages: [
      { role: 'system', content: 'You write prompts for an image generator. Answer in English with at most 35 words, separated by commas, describing only what is visible: framing, pose, clothes, shoes, setting, light. No names, no dialogue, no quotes. All people are clothed adults. Nothing sexual, nothing gory.' },
      {
        role: 'user',
        content: genre === 'decor'
          ? `Describe only the place, empty of people, as a wide background.\n\nSITUATION\n${chat.scene}\n${chat.sum}\n\nLAST LINES\n${recent}`
          : `Describe this exact moment. Keep each character's look.\n\nLOOKS\n${physiques}\n\nSITUATION\n${chat.scene}\n\nLAST LINES\n${recent}`,
      },
    ],
  });
  return texte.replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/\s+/g, ' ').trim().slice(0, 700);
}

// Crée une image. Genres : libre (description de l'utilisateur), scene, decor (fond de la conversation).
async function illustrer({ chatId, genre = 'libre', prompt = '', signal, emettre = () => {} }) {
  const config = store.chargerConfig();
  const chat = lireChat(chatId);
  const presents = presentsDe(chat);
  let description = prompt.trim();
  if (genre !== 'libre') {
    try { description = await decrire(config, chat, presents, genre, signal); } catch (e) {
      if (e.annule) throw e;
      // Le modèle de texte ne répond pas : on part de la scène elle-même, raccourcie.
      const dernier = chat.msgs.findLast((m) => m.role !== 'image')?.content || '';
      const physiques = genre === 'decor' ? '' : presents.map((p) => p.apparence).filter(Boolean).join(', ');
      description = [genre === 'decor' ? 'empty place, no people' : 'clothed adults', physiques, chat.scene || dernier].filter(Boolean).join(', ').replace(/[*_]/g, '').replace(/\s+/g, ' ').slice(0, 300);
    }
  }
  description = description.replace(/[.\s]+$/, '');
  if (!description) throw new Error('Décrivez d’abord l’image.');
  emettre('description', { texte: description });
  // Même graine pour un même personnage : son apparence varie moins d'une image à l'autre.
  const vedette = presents.filter((p) => !p.narrateur);
  const graine = genre === 'scene' && vedette.length === 1 ? parseInt(vedette[0].id.slice(0, 7), 16) : undefined;
  const img = await creerImage({
    image: reglageImage(config), prompt: `${description}, ${composerStyle(config.image, genre)}`, graine, signal, surAttente: (s) => emettre('attente', { s }),
  });
  const image = store.ajouterImage(img);
  if (genre === 'decor') {
    store.modifier('chats', chatId, (c) => { c.decor = image; });
    return { decor: image };
  }
  const m = { id: store.nouvelId(), role: 'image', content: description, image, date: Date.now() };
  store.modifier('chats', chatId, (c) => { c.msgs.push(m); });
  return { message: m };
}

async function portrait({ persoId, prompt, signal, emettre = () => {} }) {
  const config = store.chargerConfig();
  const img = await creerImage({
    image: reglageImage(config), prompt: `${prompt}. Portrait, clothed adult, ${composerStyle(config.image, 'portrait')}`,
    graine: parseInt(persoId.slice(0, 7), 16), signal, surAttente: (s) => emettre('attente', { s }),
  });
  const avatar = store.ajouterImage(img);
  store.modifier('persos', persoId, (p) => { p.avatar = avatar; });
  return { avatar };
}

// Crée les visages manquants d'un personnage, l'un après l'autre. Même description et même
// graine que le portrait normal : seule l'expression change. Un échec n'efface pas les précédents.
async function creerExpressions({ persoId, prompt, refaire = false, signal, emettre = () => {} }) {
  const config = store.chargerConfig();
  const perso = store.lire('persos', persoId);
  if (!perso) throw new Error('Ce personnage n’existe plus.');
  const base = (prompt || perso.apparence || perso.desc).trim().slice(0, 600);
  if (!base) throw new Error('Décrivez d’abord son apparence.');
  const aFaire = [...(refaire || !perso.avatar ? [['', 'neutral calm expression']] : []),
    ...Object.entries(EXPRESSIONS).filter(([k]) => refaire || !perso.expressions[k]).map(([k, e]) => [k, e.image])];
  for (const [i, [cle, expression]] of aFaire.entries()) {
    emettre('etape', { nom: cle ? EXPRESSIONS[cle].nom : 'Visage normal', n: i + 1, total: aFaire.length });
    const img = await creerImage({
      image: reglageImage(config), prompt: `${base}. Head and shoulders portrait, clothed adult, ${expression}, looking at viewer, plain background, ${composerStyle(config.image, 'portrait')}`,
      graine: parseInt(persoId.slice(0, 7), 16), signal, surAttente: (s) => emettre('attente', { s }),
    });
    const nom = store.ajouterImage(img);
    store.modifier('persos', persoId, (p) => { if (cle) p.expressions[cle] = nom; else p.avatar = nom; });
    emettre('visage', { cle, image: nom });
  }
  return { total: aFaire.length };
}

/* ---------- Messages ---------- */

function supprimerMessage(chatId, msgId) {
  return store.modifier('chats', chatId, (c) => {
    const index = c.msgs.findIndex((m) => m.id === msgId);
    if (index < 0) return null;
    const resume = index < c.vu;
    if (resume) c.vu--;
    return { index, resume, message: c.msgs.splice(index, 1)[0] };
  });
}

function restaurerMessage(chatId, { index, resume, message }) {
  store.modifier('chats', chatId, (c) => {
    if (c.msgs.some((m) => m.id === message.id)) return;
    c.msgs.splice(Math.min(Math.max(0, Number(index) || 0), c.msgs.length), 0, message);
    if (resume) c.vu++;
  });
}

function modifierMessage(chatId, msgId, { content, choix }) {
  return store.modifier('chats', chatId, (c) => {
    const m = c.msgs.find((x) => x.id === msgId);
    if (!m) throw new Error('Ce message n’existe plus.');
    if (Number.isInteger(choix) && typeof m.variantes?.[choix] === 'string') {
      m.choix = choix;
      m.content = m.variantes[choix];
    }
    if (typeof content === 'string' && content.trim()) {
      m.content = content;
      if (m.variantes) m.variantes[m.choix] = content;
    }
    return m;
  });
}

// Nouvelle conversation qui repart d'un message donné ; l'originale ne change pas.
function brancher(chatId, msgId) {
  const c = lireChat(chatId);
  const i = c.msgs.findIndex((m) => m.id === msgId);
  if (i < 0) throw new Error('Ce message n’existe plus.');
  return store.creer('chats', {
    ...c, titre: `${store.titreDe(c)} (autre suite)`, msgs: c.msgs.slice(0, i + 1), vu: Math.min(c.vu, i + 1), cree: Date.now(), maj: Date.now(),
  });
}

// Recherche sans accents ni majuscules dans toutes les conversations.
function rechercher(q) {
  const voulu = memoire.simplifier(q);
  if (voulu.length < 2) return [];
  const res = [];
  for (const c of store.lister('chats')) {
    for (const m of [...c.msgs].reverse()) {
      if (!memoire.simplifier(m.content).includes(voulu)) continue;
      const premier = voulu.split(' ')[0];
      const plat = m.content.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      const d = Math.max(0, plat.indexOf(premier) - 50);
      res.push({ chat: c.id, titre: store.titreDe(c), msg: m.id, role: m.role, perso: m.perso, extrait: (d ? '…' : '') + m.content.slice(d, d + 160) });
      if (res.length >= 60) return res;
    }
  }
  return res;
}

module.exports = {
  lireChat, presentsDe, creerChat, generer, illustrer, portrait, creerExpressions,
  supprimerMessage, restaurerMessage, modifierMessage, brancher, rechercher,
};
