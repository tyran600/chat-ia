'use strict';
/* app.js : interface de Chat IA. Aucune bibliothèque, aucun build.
   Adresses : #/ (personnages), #/chat/<id>[/<message>], #/perso/<id>, #/reglages */

// Dans l'application Android, le moteur tourne dans la page : pas de serveur à appeler.
const LOCAL = window.ChatIALocal || null;

/* ---------- Outils ---------- */

// Crée un élément. Attributs : on* = écouteur, c = couleur du personnage, le reste tel quel.
function h(tag, attrs = {}, ...enfants) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el[k] = v;
    else if (k === 'c') el.style.setProperty('--c', v);
    else if (['value', 'checked', 'disabled', 'hidden'].includes(k)) el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...enfants.flat(9).filter((e) => e !== null && e !== undefined && e !== false));
  return el;
}

const ICONES = {
  retour: 'M15 5l-7 7 7 7', plus: 'M12 5v14M5 12h14', envoyer: 'M4 12l16-8-5 16-3-7z', stop: 'M7 7h10v10H7z',
  reglages: 'M4 7h9M17 7h3M4 17h3M11 17h9M13 7a2 2 0 104 0 2 2 0 10-4 0M7 17a2 2 0 104 0 2 2 0 10-4 0',
  points: 'M6 12h.01M12 12h.01M18 12h.01', monde: 'M12 4a8 8 0 100 16 8 8 0 000-16zM4 12h16M12 4c5 5 5 11 0 16M12 4c-5 5-5 11 0 16', groupe: 'M9 5a3 3 0 100 6 3 3 0 000-6zM3 19c0-3 2.500-5 6-5s6 2 6 5M16 6a3 3 0 010 5M17 14c2.500.500 4 2.300 4 5', persos: 'M12 4a4 4 0 100 8 4 4 0 000-8zM4 20c0-4 3.5-6 8-6s8 2 8 6', discussions: 'M4 5h16v11H11l-4 4v-4H4z', loupe: 'M11 5a6 6 0 100 12 6 6 0 000-12zM16 16l4 4', coulisses: 'M4 5h16v14H4zM14 5v14', copier: 'M9 9h10v11H9zM15 9V4H5v11h4',
  son: 'M5 10v4h3l5 4V6L8 10zM16 9a4 4 0 010 6M18 6a8 8 0 010 12', muet: 'M5 10v4h3l5 4V6L8 10zM17 10l4 4M21 10l-4 4',
  crayon: 'M5 19l1-4L16 5l3 3L9 18z', refaire: 'M19 12a7 7 0 11-2-5M19 4v4h-4', suite: 'M5 6l7 6-7 6zM13 6l7 6-7 6z',
  branche: 'M7 4v16M7 14c6 0 10-2 10-7M14 9l3-3 3 3', poubelle: 'M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13', micro: 'M12 4a2.5 2.5 0 00-2.5 2.5v5a2.5 2.5 0 005 0v-5A2.5 2.5 0 0012 4zM6 11a6 6 0 0012 0M12 17v3',
  casque: 'M5 14v-2a7 7 0 0114 0v2M5 14h3v5H5zM16 14h3v5h-3z',
  image: 'M4 5h16v14H4zM4 16l5-5 4 4 2-2 5 5M15 9h.01', epingle: 'M9 4h6l-1 6 3 3H7l3-3zM12 13v7', avant: 'M14 6l-6 6 6 6', apres: 'M10 6l6 6-6 6', etoile: 'M12 4l2.5 5.2 5.5.8-4 3.9 1 5.6-5-2.7-5 2.7 1-5.6-4-3.9 5.5-.8z', coche: 'M5 12l5 5 9-10', croix: 'M6 6l12 12M18 6L6 18',
};
function ic(nom) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('class', 'ic');
  s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', ICONES[nom]);
  s.append(p);
  return s;
}
const btn = (texte, onclick, classe = '', icone = null) => h('button', { type: 'button', class: `btn ${classe}`, onclick }, icone && ic(icone), texte);
const btnIcone = (nom, titre, onclick, classe = 'nu') => h('button', { type: 'button', class: `btn carre ${classe}`, title: titre, 'aria-label': titre, onclick }, ic(nom));
const champ = (titre, el, aide) => h('label', { class: 'champ' }, h('span', {}, titre), el, aide && h('small', {}, aide));

// Préférences propres à cet appareil (thème, lecture automatique, brouillons).
const prefs = {
  lire(k, defaut) { try { return JSON.parse(localStorage.getItem(`chat-ia2.${k}`)) ?? defaut; } catch { return defaut; } },
  ecrire(k, v) { try { localStorage.setItem(`chat-ia2.${k}`, JSON.stringify(v)); } catch { /* stockage indisponible */ } },
};

// Appel de l'API locale.
async function api(methode, chemin, corps) {
  if (LOCAL) return LOCAL.api(methode, chemin, corps);
  let rep;
  try {
    rep = await fetch(`/api${chemin}`, {
      method: methode,
      ...(corps !== undefined && (corps instanceof Blob ? { body: corps } : { body: JSON.stringify(corps), headers: { 'Content-Type': 'application/json' } })),
    });
  } catch { throw new Error('Chat IA ne répond pas. Vérifiez qu’il est toujours ouvert sur le PC.'); }
  const json = await rep.json().catch(() => null);
  if (!rep.ok) throw new Error(json?.erreur || `Erreur ${rep.status}`);
  return json;
}

// Appel dont la progression arrive ligne par ligne.
async function apiFlux(chemin, corps, recevoir) {
  let echec = null;
  if (LOCAL) {
    await LOCAL.flux(chemin, corps, (e) => { if (e.type === 'erreur') echec = e; else recevoir(e); });
    if (echec) throw Object.assign(new Error(echec.message), { annule: echec.annule });
    return;
  }
  let rep;
  try {
    rep = await fetch(`/api${chemin}`, { method: 'POST', body: JSON.stringify(corps), headers: { 'Content-Type': 'application/json' } });
  } catch { throw new Error('Chat IA ne répond pas. Vérifiez qu’il est toujours ouvert sur le PC.'); }
  if (!rep.ok) throw new Error((await rep.json().catch(() => null))?.erreur || `Erreur ${rep.status}`);
  const flux = rep.body.getReader();
  const decodeur = new TextDecoder();
  let tampon = '';
  let conclu = false;
  const traiter = (l) => {
    if (!l) return;
    const e = JSON.parse(l);
    if (e.type === 'fin') conclu = true;
    if (e.type === 'erreur') throw Object.assign(new Error(e.message), { annule: e.annule });
    recevoir(e);
  };
  try {
    for (;;) {
      const { done, value } = await flux.read();
      if (done) break;
      tampon += decodeur.decode(value, { stream: true });
      const lignes = tampon.split('\n');
      tampon = lignes.pop();
      lignes.forEach(traiter);
    }
    traiter(tampon);
  } catch (e) {
    if (e instanceof TypeError) throw Object.assign(new Error('Liaison avec le PC interrompue. La réponse continue sur le PC.'), { liaison: true });
    throw e;
  }
  if (!conclu) throw Object.assign(new Error('Liaison avec le PC interrompue.'), { liaison: true });
}

// Bouton qui enregistre un fichier produit par l'API.
const boutonFichier = (texte, chemin) => (LOCAL
  ? btn(texte, essayer(async () => { const f = await api('GET', chemin); await LOCAL.enregistrer(f); avis(`${f.fichier} est dans Téléchargements, dossier Chat IA.`); }))
  : h('a', { class: 'btn', href: `/api${chemin}`, download: '' }, texte));

/* ---------- Messages à l'écran ---------- */

let minuterieAvis;
function avis(texte, action) {
  clearTimeout(minuterieAvis);
  document.getElementById('avis').replaceChildren(texte, ...(action ? [h('button', { onclick: () => { document.getElementById('avis').replaceChildren(); action.faire(); } }, action.nom)] : []));
  minuterieAvis = setTimeout(() => document.getElementById('avis').replaceChildren(), action ? 8000 : 4500);
}
// Exécute une action et affiche son erreur éventuelle.
const essayer = (f) => async (...a) => { try { return await f(...a); } catch (e) { avis(e.message); return undefined; } };

function fenetre(titre, contenu, boutons = []) {
  const d = h('dialog', { 'aria-label': titre }, h('h2', {}, titre), contenu, h('div', { class: 'fin' }, boutons));
  d.onclose = () => setTimeout(() => d.remove(), 360); // le temps de la fermeture animée
  d.onclick = (e) => { if (e.target === d) d.close(); };
  document.body.append(d);
  d.showModal();
  return d;
}
const confirmer = (titre, texte, action) => new Promise((ok) => {
  const d = fenetre(titre, h('p', {}, texte), [btn('Annuler', () => d.close()), btn(action, () => { ok(true); d.close(); }, 'danger')]);
  d.addEventListener('close', () => ok(false));
});

// Enregistre un champ peu après la dernière frappe, ou tout de suite si on quitte la page.
const enAttente = new Map();
function lier(el, enregistrer, lireValeur = () => el.value) {
  const faire = () => { clearTimeout(enAttente.get(faire)); enAttente.delete(faire); essayer(enregistrer)(lireValeur()); };
  el.addEventListener('input', () => { clearTimeout(enAttente.get(faire)); enAttente.set(faire, setTimeout(faire, 500)); });
  return el;
}
const toutEnregistrer = () => [...enAttente.keys()].forEach((f) => f());
document.addEventListener('visibilitychange', () => { if (document.hidden) toutEnregistrer(); });

/* ---------- Données ---------- */

let E = null; // état général : personnages, conversations, réglages
let V = null; // conversation affichée
const persoDe = (id) => E.persos.find((p) => p.id === id);
const favorisDabord = () => [...E.persos].sort((a, b) => b.favori - a.favori); // le reste garde son ordre
const COULEURS = ['#e08a6d', '#d9a441', '#8fb573', '#5fb3a5', '#6da3d9', '#9b8ae0', '#d67fb0', '#b9b2a6'];

async function rafraichir() {
  E = await api('GET', '/etat');
}
const remplacerPerso = (p) => { const i = E.persos.findIndex((x) => x.id === p.id); if (i >= 0) E.persos[i] = p; else E.persos.push(p); return p; };
const modifierPerso = async (id, champs) => remplacerPerso(await api('PATCH', `/persos/${id}`, champs));

const EXEMPLES = [
  {
    name: 'Maud Kervella', couleur: '#5fb3a5',
    desc: 'Gardienne du dernier phare habité de la pointe, 58 ans. Sèche, drôle malgré elle, elle parle peu et observe beaucoup. Elle note tout dans un registre et déteste qu’on touche à sa radio.',
    accueil: '*Elle lève à peine les yeux de son registre.* Vous êtes trempé. La porte était ouverte, mais ce n’était pas une invitation. Asseyez-vous, {{user}}, le café est fait.',
    lb: [{ k: 'Le registre', v: 'Maud y consigne chaque bateau depuis 31 ans. La page du 9 novembre a été arrachée.', cles: 'registre, page, novembre', toujours: false }, { k: 'Le phare', v: 'Phare de la Grande Vague, isolé à marée haute, relié à la côte par une chaussée de pierre.', cles: '', toujours: true }],
  },
  {
    name: 'Orso Valente', couleur: '#d9a441',
    desc: 'Ancien illusionniste devenu détective privé, 44 ans. Élégant, bavard, il résout les affaires en cherchant « le truc ». Il fait rouler une pièce entre ses doigts quand il doute.',
    accueil: '*Une pièce roule sur ses phalanges, puis disparaît.* Tout mystère est un tour mal expliqué. Racontez-moi le vôtre, et n’oubliez pas ce qui vous semble sans importance.',
    lb: [{ k: 'La pièce', v: 'Une pièce de deux francs de 1979, truquée, offerte par son ancienne partenaire Lidia.', cles: 'pièce, Lidia', toujours: false }],
  },
  {
    name: 'Ysé', couleur: '#9b8ae0',
    desc: 'Cartographe d’une cité dont les rues changent chaque nuit, 29 ans. Vive, curieuse, toujours en retard. Elle dessine en marchant et se perd avec plaisir.',
    accueil: '*Elle tourne sa carte à l’envers, puis à l’endroit.* Ah, parfait, quelqu’un ! Dites-moi que cette place existait hier. Non ? C’est bien ce que je craignais. Venez, il nous reste une heure avant que les rues bougent.',
    lb: [{ k: 'La cité', v: 'Les rues se réarrangent à minuit. Seules les fontaines ne bougent jamais.', cles: '', toujours: true }],
  },
];

/* ---------- Éléments communs ---------- */

const initiale = (p, classe) => h('span', { class: `initiale ${classe}`, c: p?.couleur || '#999', 'aria-hidden': 'true' }, (p?.name || '?')[0].toUpperCase());
// Image d'un personnage, avec son expression si elle existe.
const imageDe = (p, visage) => p?.expressions?.[visage] || p?.avatar || '';
const portrait = (p, classe, visage) => (imageDe(p, visage) ? h('img', { class: classe, c: p.couleur, src: `/images/${imageDe(p, visage)}`, alt: '', loading: 'lazy' }) : initiale(p, classe));

function affiche(p, onclick) {
  return h('button', { type: 'button', class: 'affiche', c: p.couleur, onclick },
    p.avatar ? h('img', { src: `/images/${p.avatar}`, alt: '' }) : initiale(p, ''),
    h('span', { class: 'coche' }, ic('coche')),
    h('span', { class: 'titre' }, h('strong', {}, p.name), p.desc && h('span', {}, p.desc), nbMessages(p) > 0 && h('small', {}, `${nbMessages(p)} messages`)));
}
const chatsDe = (p) => E.chats.filter((c) => c.persos.includes(p.id));
const nbMessages = (p) => chatsDe(p).reduce((n, c) => n + c.nb, 0);
// L'image touchée s'envole vers le fond de la discussion (transition de vue).
function envoler(el) {
  document.querySelectorAll('[style*="view-transition-name"]').forEach((x) => { x.style.viewTransitionName = ''; });
  if (el) el.style.viewTransitionName = 'portrait';
}

const quand = (t) => {
  const d = new Date(t);
  const jours = Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(t).setHours(0, 0, 0, 0)) / 864e5);
  if (jours <= 0) return d.toLocaleTimeString('fr', { hour: '2-digit', minute: '2-digit' });
  return jours === 1 ? 'hier' : d.toLocaleDateString('fr', { day: 'numeric', month: 'short' });
};
function listeChats(chats, actuel) {
  return h('ul', { class: 'chats' }, chats.map((c) => h('li', {}, h('a', { href: `#/chat/${c.id}`, 'aria-current': c.id === actuel ? 'page' : null },
    h('span', { class: 'vignettes' }, c.persos.slice(0, 3).map((id) => portrait(persoDe(id), 'vignette'))),
    h('span', { class: 'txt' }, h('span', {}, c.titre), h('span', { class: 'doux petit' }, c.dernier || 'Pas encore commencée')),
    h('span', { class: 'doux petit' }, quand(c.maj))))));
}

const afficher = (...contenu) => { document.getElementById('app').classList.remove('racine'); document.getElementById('app').replaceChildren(...contenu); };

// Pages principales : contenu et menu (en bas sur téléphone, à gauche sur grand écran).
const MENU = [['', 'persos', 'Accueil'], ['discussions', 'discussions', 'Discussions'], null, ['images', 'image', 'Images'], ['reglages', 'reglages', 'Réglages']];
function afficherRacine(page, contenu) {
  afficher(contenu, h('nav', { class: 'menu', 'aria-label': 'Menu principal' }, MENU.map((e) => {
    if (!e) return h('button', { type: 'button', class: 'creer', title: 'Créer', 'aria-label': 'Créer', onclick: ouvrirCreation }, ic('plus'), h('span', {}, 'Créer'));
    const [p, icone, nom] = e;
    return h('a', { href: `#/${p}`, 'aria-current': p === page ? 'page' : null }, ic(icone), nom);
  })));
  document.getElementById('app').classList.add('racine');
}

// Bouton central : tout ce qui se crée.
const tuile = (icone, nom, texte, onclick) => h('button', { type: 'button', class: 'tuile', onclick }, ic(icone), h('span', {}, h('strong', {}, nom), h('span', { class: 'doux petit' }, texte)));
function ouvrirCreation() {
  const puis = (f) => () => { d.close(); f(); };
  const d = fenetre('Créer', h('div', { class: 'tuiles' },
    tuile('persos', 'Un personnage', 'Son caractère, son visage, sa voix', puis(nouveauPerso)),
    tuile('monde', 'Une session libre', 'Dites qui vous êtes, l’IA invente le monde', puis(() => { location.hash = '#/libre'; })),
    E.persos.length > 1 && tuile('groupe', 'Une scène à plusieurs', 'Réunissez plusieurs personnages', puis(composerScene)),
    prefs.lire('aventures', false) && tuile('etoile', 'Nouvelle aventure', 'Un narrateur et des choix', puis(nouvelleAventure))));
}

function vueDiscussions() {
  afficherRacine('discussions', h('main', { class: 'page etroite' },
    h('div', { class: 'tete' }, h('h1', {}, 'Discussions'), btnIcone('loupe', 'Rechercher', ouvrirRecherche)),
    E.chats.length ? listeChats(E.chats) : h('div', {}, h('p', { class: 'doux', style: 'margin-bottom:16px' }, 'Aucune discussion pour l’instant.'), h('a', { class: 'btn fort', href: '#/' }, 'Choisir un personnage'))));
}
function vueImages(images) {
  afficherRacine('images', h('main', { class: 'page' }, h('div', { class: 'tete' }, h('h1', {}, 'Images')),
    images.length ? h('div', { class: 'galerie' }, images.map((m) => h('button', { type: 'button', title: m.content, onclick: () => voirImage(m) }, h('img', { src: `/images/${m.image}`, alt: m.content, loading: 'lazy' }))))
      : h('p', { class: 'doux' }, 'Les images créées dans vos discussions apparaîtront ici. Dans une discussion, touchez le bouton image à côté de la saisie.')));
}

/* ---------- Page : personnages ---------- */

const nouveauChat = essayer(async (persos) => {
  const ia = E.config.ouverture === 'ia';
  const c = await api('POST', '/chats', { persos, ia });
  if (ia) return ouvrirEtLancer(c.id);
  await rafraichir();
  location.hash = `#/chat/${c.id}`;
  return undefined;
});
// Affiche une conversation vide et laisse le personnage planter le décor.
async function ouvrirEtLancer(id) {
  location.hash = `#/chat/${id}`;
  for (let i = 0; i < 50 && V?.chat.id !== id; i++) await new Promise((r) => setTimeout(r, 100));
  if (V?.chat.id === id) generer({});
}
// Voix choisie dans la fiche ; sinon une voix différente pour chaque personnage.
function voixDe(p) {
  if (!p) return undefined;
  if (p.voix.nom) return p.voix;
  const l = Voix.liste();
  const rang = Math.max(0, E.persos.findIndex((x) => x.id === p.id));
  const tour = l.length ? Math.floor(rang / l.length) : rang; // plus de personnages que de voix : la hauteur les distingue
  return { ...p.voix, nom: l[rang % l.length]?.name || '', ton: p.voix.ton === 1 ? [1, 0.85, 1.15, 0.75, 1.3][tour % 5] : p.voix.ton };
}
const nouveauPerso = essayer(async () => {
  const p = remplacerPerso(await api('POST', '/persos', { name: 'Nouveau personnage' }));
  location.hash = `#/perso/${p.id}`;
});

let FILTRE = 'tous';
function vueAccueil() {
  const gratuit = E.config.preset === 'pollinations' && !E.config.aCle;
  const sansCle = !E.config.aCle && !['pollinations', 'custom'].includes(E.config.preset);
  if (E.persos.length < 4) FILTRE = 'tous';
  const garder = { tous: () => true, favoris: (p) => p.favori, mondes: (p) => p.libre || p.narrateur, recents: (p) => !chatsDe(p).length }[FILTRE];
  const visibles = favorisDabord().filter(garder);
  const c = h('main', { class: 'page' },
    h('div', { class: 'tete' }, h('h1', {}, 'À qui voulez-vous parler ?'), btnIcone('loupe', 'Rechercher', ouvrirRecherche)),
    bandeauMaj(),
    (gratuit || sansCle) && h('div', { class: 'bandeau' },
      h('p', { class: 'pousse' }, gratuit ? 'Sans clé, vous avez environ une réponse toutes les 45 secondes. Une clé gratuite supprime presque toute l’attente.' : `Le service ${E.config.preset} attend votre clé.`),
      h('a', { class: 'btn fort', href: '#/reglages' }, 'Ajouter une clé')),
    !E.local && !E.telephone && /Android/.test(navigator.userAgent) && h('div', { class: 'bandeau' },
      h('p', { class: 'pousse' }, 'Ceci est la page du PC. Pour retrouver les mêmes discussions dans l’application Chat IA, reliez-la.'), btn('Relier l’application', relierAppli, 'fort'), btn('Installer', installerAppli)),
    (E.local || E.telephone) && !E.config.nuage && !E.config.pc && E.chats.length > 0 && !prefs.lire('nuageVu') && h('div', { class: 'bandeau' },
      h('p', { class: 'pousse' }, E.telephone ? 'Ce téléphone et le PC ont chacun leurs discussions. Reliez-les pour avoir les mêmes partout.' : 'Le PC et le téléphone ont chacun leurs discussions. Reliez-les pour avoir les mêmes partout.'),
      btn('Relier', () => { location.hash = '#/reglages/nuage'; }, 'fort'), btn('Plus tard', () => { prefs.ecrire('nuageVu', true); vueAccueil(); }, 'nu')),
    !E.config.moi.nom && E.chats.length > 0 && h('div', { class: 'bandeau' },
      h('p', { class: 'pousse' }, 'Vos personnages ne savent pas qui vous êtes. Dites-leur en deux lignes.'), h('a', { class: 'btn', href: '#/reglages' }, 'Me présenter')),
    E.chats.length > 0 && h('nav', { class: 'reprises', 'aria-label': 'Reprendre' }, E.chats.slice(0, 12).map((ch) => {
      const p = ch.persos.map(persoDe).find(Boolean);
      return p && h('a', { href: `#/chat/${ch.id}`, title: ch.titre, onclick: (e) => envoler(e.currentTarget.querySelector('.vignette')) }, portrait(p, 'vignette'), h('span', {}, p.name));
    })),
    h('a', { class: 'invite', href: '#/libre' }, ic('monde'), h('span', {}, h('strong', {}, 'Session libre'), 'Dites qui vous êtes, l’IA invente le monde.')),
    E.persos.length > 3 && h('div', { class: 'puces', role: 'group', 'aria-label': 'Filtrer' }, [['tous', 'Tous'], ['favoris', 'Favoris'], ['mondes', 'Mondes'], ['recents', 'Jamais essayés']].map(([k, n]) => h('button', { type: 'button', 'aria-pressed': String(k === FILTRE), onclick: () => { FILTRE = k; vueAccueil(); } }, n))),
    visibles.length ? h('div', { class: 'affiches' }, visibles.map((p, i) => {
      const carte = h('div', { class: 'cadre', style: `--i:${Math.min(i, 10)}` }, affiche(p, () => ouvrirPerso(p, carte)),
        h('button', { type: 'button', class: 'btn carre etoile', 'aria-pressed': String(p.favori), title: p.favori ? 'Retirer des favoris' : 'Mettre en favori', 'aria-label': `${p.favori ? 'Retirer des favoris' : 'Mettre en favori'} : ${p.name}`, onclick: essayer(async () => { await modifierPerso(p.id, { favori: !p.favori }); vueAccueil(); }) }, ic('etoile')),
        btnIcone('poubelle', `Supprimer ${p.name}`, () => effacerPerso(p, vueAccueil), 'jeter'),
        btnIcone('points', `Profil de ${p.name}`, () => ouvrirProfil(p), 'details'));
      return carte;
    })) : h('p', { class: 'doux', style: 'margin-bottom:20px' }, E.persos.length ? 'Rien dans ce filtre pour l’instant.' : 'Créez votre premier personnage avec le bouton +, ou commencez avec des exemples.'),
    E.persos.length < 2 && btn('Ajouter trois exemples', essayer(async () => {
      for (const x of EXEMPLES) await api('POST', '/persos', x);
      await rafraichir();
      vueAccueil();
    })));
  afficherRacine('', c);
}

// Suppression définitive, après confirmation.
function effacerPerso(p, apres) {
  const seuls = E.chats.filter((c) => c.persos.length === 1 && c.persos[0] === p.id).length;
  const avec = h('input', { type: 'checkbox' });
  const d = fenetre(`Supprimer ${p.name} définitivement ?`, h('div', {},
    h('p', {}, 'Sa fiche, son image et ses souvenirs seront effacés. Vous ne pourrez pas annuler.'),
    seuls > 0 && h('label', { class: 'case', style: 'margin-top:12px' }, avec, seuls > 1 ? `Effacer aussi ses ${seuls} conversations` : 'Effacer aussi sa conversation'),
    h('p', { class: 'doux petit', style: 'margin-top:12px' }, 'Les copies de sécurité déjà faites le contiennent encore jusqu’à leur remplacement.')), [
    btn('Annuler', () => d.close()),
    btn('Supprimer définitivement', essayer(async () => {
      await api('DELETE', `/persos/${p.id}${avec.checked ? '?chats=1' : ''}`);
      d.close();
      await rafraichir();
      avis(`${p.name} est supprimé.`);
      apres();
    }), 'danger', 'poubelle')]);
}

// Session libre : l'utilisateur écrit ses envies entre astérisques, l'IA crée le monde.
const EXEMPLE = {
  domination: '*Je suis architecte, 38 ans, habitué à tout contrôler.*\n*Je veux une femme sûre d’elle, qui sait ce qu’elle veut et me le fait comprendre.*\n*Je ne veux pas d’humiliation.*',
  romance: '*Je suis libraire, 35 ans, un peu timide.*\n*Je veux une rencontre lente, avec quelqu’un qui revient chaque jeudi.*\n*Je ne veux pas de drame.*',
  aventure: '*Je suis un ancien pilote qui a tout perdu.*\n*Je veux une ville sous la pluie, où tout le monde se connaît.*\n*Je ne veux pas de magie.*',
};
function vueLibre() {
  const t = h('textarea', { rows: 9, value: prefs.lire('brouillon.libre', ''), 'aria-label': 'Ce que vous êtes et ce que vous voulez',
    placeholder: EXEMPLE[E.config.ambiance] });
  const genre = h('select', { onchange: () => { t.placeholder = EXEMPLE[genre.value]; } }, Object.entries(E.config.ambiances).map(([k, n]) => h('option', { value: k, selected: k === E.config.ambiance }, n)));
  t.addEventListener('input', () => prefs.ecrire('brouillon.libre', t.value));
  const note = h('p', { role: 'status', style: 'margin-top:12px' });
  const AMORCES = ['Je suis ', 'Je m’appelle ', 'Je veux ', 'Je ne veux pas ', 'L’ambiance est ', 'Je rencontre '];
  let enCours = false;
  const go = btn('Créer mon monde', async () => {
    if (enCours) { await essayer(() => api('POST', '/mondes/arreter'))(); return; }
    if (!t.value.trim()) { note.textContent = 'Écrivez au moins une phrase, par exemple qui vous êtes.'; t.focus(); return; }
    enCours = true;
    go.textContent = 'Arrêter';
    let r = null;
    try {
      await apiFlux('/mondes', { texte: t.value, ambiance: genre.value }, (e) => {
        if (e.type === 'etape') note.textContent = e.texte;
        if (e.type === 'attente') note.textContent = `Le service demande de patienter : nouvel essai dans ${e.s} s.`;
        if (e.type === 'fin') r = e;
      });
    } catch (e) { note.textContent = `${e.message} Votre texte est gardé.`; }
    enCours = false;
    go.textContent = 'Créer mon monde';
    if (!r) return;
    prefs.ecrire('brouillon.libre', '');
    if (location.hash === '#/libre') ouvrirEtLancer(r.chat);
    else avis('Votre monde est prêt.', { nom: 'Y entrer', faire: () => ouvrirEtLancer(r.chat) });
  }, 'fort');
  afficher(h('main', { class: 'page etroite' },
    h('div', { class: 'tete' }, h('a', { class: 'btn nu carre', href: '#/', 'aria-label': 'Retour', title: 'Retour' }, ic('retour')), h('h1', {}, 'Session libre')),
    h('p', { class: 'doux', style: 'margin-bottom:16px' }, 'Écrivez entre *astérisques* ce que vous êtes, ce que vous voulez et ce que vous refusez. L’IA invente le reste : les lieux, les habitants, et la situation de départ.'),
    champ('Style d’histoire', genre),
    h('div', { class: 'rang', style: 'margin-bottom:10px' }, AMORCES.map((a) => btn(`${a.trim()}…`, () => {
      const avant = t.value.replace(/\s+$/, '');
      t.value = `${avant}${avant ? '\n' : ''}*${a}*`;
      t.focus();
      t.setSelectionRange(t.value.length - 1, t.value.length - 1); // le curseur attend avant l'astérisque final
      t.dispatchEvent(new Event('input'));
    }, 'amorce'))),
    t, h('div', { class: 'rang', style: 'margin-top:14px' }, go), note));
}

// Toucher une affiche : la dernière discussion reprend, ou une première commence.
function ouvrirPerso(p, carte) {
  envoler(carte?.querySelector('.affiche > img, .affiche > .initiale'));
  const dernier = chatsDe(p).find((c) => c.persos.length === 1);
  if (dernier) location.hash = `#/chat/${dernier.id}`;
  else nouveauChat([p.id]);
}

// Profil : grande image, présentation, discussions passées et actions.
function ouvrirProfil(p, visage) {
  const puis = (f) => () => { d.close(); f(); };
  const e = V?.chat.etats?.[p.id] || p.etat;
  const passees = listeChats(chatsDe(p).slice(0, 5), V?.chat.id);
  passees.onclick = () => d.close();
  const d = fenetre(p.name, h('div', {},
    h('div', { class: 'image', c: p.couleur }, portrait(p, '', visage)),
    h('h3', {}, p.name),
    (e?.humeur || e?.relation) && h('p', { class: 'petit', style: 'color:var(--accent)' }, [e.humeur, e.relation].filter(Boolean).join(', ')),
    p.desc && h('p', { class: 'doux desc' }, p.desc.length > 420 ? `${p.desc.slice(0, 420)}…` : p.desc),
    h('div', { class: 'rang' },
      btn('Nouvelle conversation', puis(() => nouveauChat([p.id])), 'fort'),
      btn('Modifier la fiche', puis(() => { location.hash = `#/perso/${p.id}`; }))),
    chatsDe(p).length > 0 && h('div', { style: 'margin-top:22px' }, h('h2', {}, 'Vos discussions'), passees)));
  d.classList.add('profil');
}


// Nouvelle version : cherchée sur GitHub à l'ouverture.
let MAJ = null;
const chercherMaj = async (force) => { MAJ = await api('GET', `/maj${force ? '?force=1' : ''}`); return MAJ; };
const peutMettreAJour = () => E.local || E.telephone;
function bandeauMaj() {
  return MAJ?.disponible && peutMettreAJour() && h('div', { class: 'bandeau' },
    h('div', { class: 'pousse' }, h('p', {}, `La version ${MAJ.nouvelle} est disponible.`), h('ul', { class: 'petit doux', style: 'margin:4px 0 0;padding-left:18px' }, MAJ.notes.slice(0, 5).map((n) => h('li', {}, n)))),
    btn('Mettre à jour', mettreProgrammeAJour, 'fort'));
}
async function mettreProgrammeAJour() {
  const note = h('p', { role: 'status' }, 'Téléchargement de la nouvelle version…');
  const d = fenetre('Mise à jour', note, [btn('Fermer', () => d.close())]);
  let fin = null;
  try {
    if (LOCAL) { // Android prend la suite et demande une confirmation
      fin = LOCAL.quand('maj', (_, e) => {
        note.textContent = e === 'pret' ? 'Android va vous demander de confirmer. La première fois, autorisez Chat IA à installer des applications.' : e === 'annule' ? 'Mise à jour annulée.' : e.replace(/^erreur /, '');
        if (e !== 'pret') fin();
      });
    }
    const r = await api('POST', '/maj');
    if (!r.installe) { fin?.(); note.textContent = 'Vous avez déjà la dernière version.'; return; }
    if (LOCAL) return;
    note.textContent = 'Redémarrage de Chat IA…';
    for (let i = 0; i < 40; i++) {
      await new Promise((ok) => setTimeout(ok, 500));
      if ((await api('GET', '/etat').catch(() => null))?.version === r.version) { location.reload(); return; }
    }
    note.textContent = await api('GET', '/etat').catch(() => null)
      ? 'La nouvelle version n’a pas démarré. L’ancienne a été remise en place, vos données sont intactes.'
      : 'Chat IA ne redémarre pas. Fermez sa fenêtre et relancez ui.bat.';
  } catch (e) { fin?.(); note.textContent = e.message; }
}

// Aventures : un narrateur, une situation de départ et des suites proposées à chaque tour.
const AVENTURES = {
  'Dark fantasy': 'Un royaume où les morts ne restent plus en terre. Je me réveille dans une charrette de fossoyeur, une marque inconnue brûlée dans la paume.',
  'Science-fiction': 'La station minière Héliade-9 ne répond plus depuis six jours. J’y accoste seul, avec quarante heures d’oxygène.',
  'Policier': 'Une nuit de pluie, un hôtel de gare. Le client de la chambre 12 est mort, et il a noté mon nom sur sa main.',
  'Vie réelle': 'Je reviens dans ma ville natale après dix ans. La première personne que je croise est celle que j’espérais éviter.',
};
function nouvelleAventure() {
  const t = h('textarea', { rows: 5, value: AVENTURES['Dark fantasy'] });
  const go = btn('Commencer', async () => {
    go.disabled = true;
    await essayer(async () => {
      const narrateur = E.persos.find((p) => p.narrateur) || remplacerPerso(await api('POST', '/persos', {
        name: 'Le Narrateur', narrateur: true, couleur: '#b9b2a6',
        desc: 'Conteur d’aventures. Il décrit le monde par les sens, fait vivre les personnages rencontrés, et laisse de vraies conséquences aux choix.',
      }));
      const c = await api('POST', '/chats', { persos: [narrateur.id], scene: t.value.trim(), choix: true });
      d.close();
      ouvrirEtLancer(c.id);
    })();
    go.disabled = false;
  }, 'fort');
  const d = fenetre('Nouvelle aventure', h('div', {},
    champ('Univers', h('select', { onchange: (e) => { t.value = AVENTURES[e.target.value]; } }, Object.keys(AVENTURES).map((u) => h('option', { value: u }, u)))),
    champ('Point de départ', t, 'Modifiez-le ou écrivez le vôtre.')), [btn('Annuler', () => d.close()), go]);
}

// Depuis le navigateur du téléphone : télécharger l'application, puis la relier à ce PC.
const lienAppli = (jeton) => `intent://lier?u=${encodeURIComponent(location.origin)}&j=${encodeURIComponent(jeton)}#Intent;scheme=chatia;package=fr.chatia.app;end`;
// Un code à copier marche avec tous les navigateurs ; l'ouverture directe dépend de celui du téléphone.
const relierAppli = essayer(async () => {
  const [{ jeton }, { code }] = await Promise.all([api('GET', '/jeton'), api('GET', '/nuage-liaison')]);
  const copie = h('p', { role: 'status', style: 'margin:10px 0 0' });
  const texte = code || `${location.origin}/?jeton=${jeton}`;
  const d = fenetre('Relier l’application', h('div', {},
    h('h3', {}, '1. Copiez le code'),
    h('div', { class: 'rang', style: 'margin:8px 0 0' }, btn('Copier le code', async () => {
      if (await copier(texte)) copie.textContent = 'Code copié. Passez à l’étape 2.';
      else copie.replaceChildren('Copie automatique impossible : appuyez longuement sur ce code pour le copier.', h('pre', { class: 'code-liaison' }, texte));
    }, 'fort')), copie,
    h('h3', { style: 'margin-top:22px' }, '2. Collez-le dans l’application'),
    h('p', { style: 'margin:4px 0 0' }, 'Ouvrez l’application Chat IA du téléphone, puis Réglages, Compte en ligne. Collez le code et touchez « Se connecter ».'),
    h('p', { class: 'petit', style: 'margin-top:12px;color:var(--alerte)' }, 'Ce code ouvre toutes vos discussions. Ne le donnez à personne.'),
    h('p', { class: 'doux petit', style: 'margin-top:16px' }, 'Ou essayez l’ouverture directe. Certains navigateurs la bloquent : '), h('a', { class: 'btn', style: 'margin-top:8px', href: lienAppli(jeton) }, 'Ouvrir l’application')), [btn('Fermer', () => d.close())]);
});
const installerAppli = essayer(async () => {
  const { jeton, apk } = await api('GET', '/jeton');
  if (!apk) return avis('Le fichier ChatIA.apk est absent du dossier de Chat IA sur le PC.');
  const d = fenetre('Installer l’application', h('div', {},
    h('h3', {}, '1. Installer'), h('p', { style: 'margin:4px 0 12px' }, 'Téléchargez le fichier, ouvrez-le, et autorisez l’installation si Android le demande.'),
    h('a', { class: 'btn fort', href: '/ChatIA.apk', download: 'ChatIA.apk' }, 'Télécharger ChatIA.apk'),
    h('h3', { style: 'margin-top:24px' }, '2. Relier au PC'), h('p', { style: 'margin:4px 0 12px' }, 'Une fois l’application installée, revenez ici et touchez ce bouton.'),
    h('a', { class: 'btn', href: lienAppli(jeton) }, 'Relier l’application')), [btn('Fermer', () => d.close())]);
  return undefined;
});

function composerScene() {
  const choix = new Set();
  const go = btn('Commencer la scène', () => { d.close(); nouveauChat([...choix]); }, 'fort');
  go.disabled = true;
  const d = fenetre('Qui entre en scène ?', h('div', { class: 'affiches petites' }, favorisDabord().map((p) => {
    const a = affiche(p, () => {
      if (!choix.delete(p.id)) choix.add(p.id);
      a.classList.toggle('choisie', choix.has(p.id));
      a.setAttribute('aria-pressed', choix.has(p.id));
      go.disabled = choix.size < 2;
    });
    a.setAttribute('aria-pressed', 'false');
    return a;
  })), [btn('Annuler', () => d.close()), go]);
}

function ouvrirRecherche() {
  const res = h('div', {});
  let n = 0;
  const q = h('input', {
    type: 'search', placeholder: 'Un mot, une phrase', 'aria-label': 'Rechercher dans les conversations',
    oninput: essayer(async () => {
      const moi = ++n;
      const r = q.value.trim().length < 2 ? null : await api('GET', `/recherche?q=${encodeURIComponent(q.value)}`);
      if (moi !== n) return;
      if (!r) return res.replaceChildren();
      const ul = h('ul', { class: 'chats' }, r.map((x) => h('li', {}, h('a', { href: `#/chat/${x.chat}/${x.msg}` },
        h('span', { class: 'txt' }, h('span', {}, x.extrait), h('span', { class: 'doux petit' }, `${x.role === 'user' ? 'Vous' : persoDe(x.perso)?.name || 'Image'}, dans « ${x.titre} »`))))));
      ul.onclick = () => d.close();
      res.replaceChildren(r.length ? ul : h('p', { class: 'doux' }, 'Aucun message trouvé.'));
    }),
  });
  const d = fenetre('Rechercher', h('div', {}, champ('Dans toutes les conversations', q), res), [btn('Fermer', () => d.close())]);
  q.focus();
}

/* ---------- Mise en forme des répliques ---------- */

// *italique* et **gras** seulement. Tout passe par des nœuds de texte : rien n'est
// filtré, et aucun HTML reçu n'est exécuté.
function formater(texte) {
  return texte.split(/\n{2,}/).filter((p) => p.trim()).map((par) => h('p', {}, par.split(/(\*\*[^*\n]+\*\*|\*[^*\n]+\*)/).map((t) => {
    if (/^\*\*[^*]+\*\*$/.test(t)) return h('strong', {}, t.slice(2, -2));
    if (/^\*[^*]+\*$/.test(t)) return h('em', {}, t.slice(1, -1));
    return t;
  })));
}

function voirImage(m) {
  const src = `/images/${m.image}`;
  const d = fenetre('Image', h('img', { src, alt: m.content, class: 'grande' }), [btn('Fermer', () => d.close()),
    m.chat && h('a', { class: 'btn', href: `#/chat/${m.chat}/${m.id}`, onclick: () => d.close() }, 'Voir la discussion'),
    LOCAL ? btn('Enregistrer dans le téléphone', essayer(async () => { await LOCAL.enregistrerImage(m.image); d.close(); avis('Image enregistrée dans Téléchargements, dossier Chat IA.'); }), 'fort')
      : h('a', { class: 'btn fort', href: src, download: `image-${m.image}` }, 'Enregistrer')]);
}

function bulle(m) {
  const outil = (nom, titre, f) => h('button', { type: 'button', title: titre, 'aria-label': titre, onclick: (e) => { e.stopPropagation(); f(); } }, ic(nom));
  const supprimer = outil('poubelle', 'Supprimer', () => supprimerMessage(m));
  if (m.role === 'image') {
    return h('figure', { class: 'illustration', 'data-id': m.id, style: 'margin-left:auto;margin-right:auto' },
      h('button', { type: 'button', class: 'agrandir', title: 'Agrandir', onclick: () => voirImage(m) }, h('img', { src: `/images/${m.image}`, alt: m.content, onload: () => suivreBas() })),
      h('div', { class: 'outils', style: 'margin-left:0' }, supprimer, h('figcaption', { class: 'sep' }, m.content)));
  }
  const p = m.role === 'assistant' ? persoDe(m.perso) : null;
  const repliques = V.chat.msgs.filter((x) => x.role === 'assistant');
  const derniere = repliques.at(-1)?.id === m.id && V.chat.msgs.filter((x) => x.role !== 'image').at(-1)?.id === m.id;
  const corps = h('div', { class: 'corps' }, formater(m.content));
  const n = m.variantes?.length || 1;
  const el = h('article', { class: `replique ${m.role === 'user' ? 'moi' : ''} ${derniere ? 'derniere' : ''}`, 'data-id': m.id, c: p?.couleur },
    m.role === 'assistant' && portrait(p, 'portrait', m.visage),
    h('div', {},
      h('div', { class: 'nom' }, m.role === 'user' ? E.config.moi.nom || 'Vous' : p?.name || 'Personnage supprimé', m.humeur && h('span', { class: 'humeur' }, m.humeur)),
      corps,
      h('div', { class: 'outils' },
        n > 1 && [outil('avant', 'Variante précédente', () => choisirVariante(m, m.choix - 1)), h('span', { class: 'sep' }, `${m.choix + 1}/${n}`), outil('apres', 'Variante suivante', () => choisirVariante(m, m.choix + 1))],
        derniere && [outil('refaire', 'Autre réponse', () => generer({ mode: 'regenerer', msg: m.id })), outil('suite', 'Continuer cette réplique', () => generer({ mode: 'continuer', msg: m.id }))],
        Voix.lecture && m.role === 'assistant' && outil('son', 'Lire à voix haute', () => Voix.lire(m.content, voixDe(p))),
        outil('copier', 'Copier', async () => { avis(await copier(m.content) ? 'Copié.' : 'Copie impossible depuis cet appareil.'); }),
        outil('crayon', 'Modifier', () => editer(m, corps)),
        outil('branche', 'Autre suite à partir d’ici', brancher(m)),
        supprimer)));
  el.onclick = () => { // au doigt : toucher une réplique montre ses outils
    if (!getSelection().isCollapsed || !matchMedia('(pointer: coarse)').matches) return;
    document.querySelectorAll('.touche').forEach((x) => x !== el && x.classList.remove('touche'));
    el.classList.toggle('touche');
  };
  return el;
}

async function copier(t) {
  try { await navigator.clipboard.writeText(t); return true; } catch { /* adresse http sur le téléphone : autre méthode */ }
  const z = h('textarea', { value: t, style: 'position:fixed;opacity:0' });
  (document.querySelector('dialog[open]') || document.body).append(z);
  z.select();
  const ok = document.execCommand('copy');
  z.remove();
  return ok;
}

/* ---------- Actions sur les messages ---------- */

const choisirVariante = essayer(async (m, i) => {
  if (i < 0 || i >= m.variantes.length || V.occupe) return;
  Object.assign(m, await api('PATCH', `/chats/${V.chat.id}/messages/${m.id}`, { choix: i }));
  remplacerBulle(m);
});

const supprimerMessage = essayer(async (m) => {
  if (V.occupe) return avis('Attendez la fin de la réponse.');
  const id = V.chat.id;
  const r = await api('DELETE', `/chats/${id}/messages/${m.id}`);
  await recharger();
  return r && avis('Message supprimé.', { nom: 'Annuler', faire: essayer(async () => { await api('POST', `/chats/${id}/restaurer`, r); if (V?.chat.id === id) await recharger(); }) });
});

const brancher = (m) => essayer(async () => {
  const c = await api('POST', `/chats/${V.chat.id}/brancher`, { msg: m.id });
  await rafraichir();
  location.hash = `#/chat/${c.id}`;
  avis('Nouvelle suite créée. L’original est intact.');
});

function editer(m, corps) {
  if (V.occupe) return avis('Attendez la fin de la réponse.');
  const t = h('textarea', { value: m.content, 'aria-label': 'Modifier le message' });
  const zone = h('div', { class: 'edition' }, t, h('div', { class: 'rang', style: 'margin:8px 0' },
    btn('Enregistrer', essayer(async () => {
      if (!t.value.trim()) return avis('Le message est vide. Supprimez-le plutôt.');
      Object.assign(m, await api('PATCH', `/chats/${V.chat.id}/messages/${m.id}`, { content: t.value }));
      remplacerBulle(m);
    }), 'fort'),
    btn('Annuler', () => remplacerBulle(m))));
  corps.replaceWith(zone);
  t.focus();
  return undefined;
}

/* ---------- Page : conversation ---------- */

const fil = () => document.querySelector('.fil');
const elementDe = (id) => document.querySelector(`.fil [data-id="${id}"]`);
const remplacerBulle = (m) => elementDe(m.id)?.replaceWith(bulle(m));
let enBas = true; // vrai tant que le lecteur suit la fin de la conversation
const suivreBas = (force) => { const f = fil(); if (f && (force || enBas)) f.scrollTop = f.scrollHeight; };

function dessinerFil() {
  const f = fil();
  const msgs = V.chat.msgs;
  const debut = Math.max(0, msgs.length - V.visibles);
  const presents = V.chat.persos.map(persoDe).filter(Boolean);
  f.replaceChildren(
    ...(debut ? [h('div', { class: 'rang', style: 'justify-content:center;margin-bottom:16px' }, btn('Afficher les messages précédents', () => {
      const avant = f.scrollHeight - f.scrollTop;
      V.visibles += 100;
      dessinerFil();
      f.scrollTop = f.scrollHeight - avant;
    }))] : []),
    ...msgs.slice(debut).map(bulle),
    ...(msgs.length ? [] : [h('div', { style: 'padding-top:12vh' }, h('h1', {}, presents.map((p) => p.name).join(', ')), h('p', { class: 'doux', style: 'margin-top:12px;max-width:52ch' }, 'Écrivez la première réplique, ou envoyez un message vide pour laisser commencer l’autre.'))]),
  );
}

// Relit la conversation sur le disque et met l'écran à jour si besoin.
async function recharger() {
  const moi = V;
  const c = await api('GET', `/chats/${moi.chat.id}`);
  if (moi !== V || moi.occupe) return;
  const change = JSON.stringify(c.msgs) !== JSON.stringify(moi.chat.msgs);
  const ailleurs = moi.ailleurs;
  moi.chat = c;
  dessinerPropositions();
  dessinerDecor();
  const st = document.querySelector('.barre .txt .petit');
  if (st) st.textContent = sousTitre();
  dessinerVisage();
  moi.ailleurs = c.occupe;
  if (change && !document.querySelector('.fil .edition')) { dessinerFil(); suivreBas(); }
  if (ailleurs !== c.occupe) dessinerPied();
}

const vueChat = async (id, cible, charge) => {
  const chat = charge || await api('GET', `/chats/${id}`);
  V = { chat, visibles: 80, qui: 'auto', occupe: false, ailleurs: chat.occupe, coulisses: prefs.lire('coulisses', false) && innerWidth > 1000 };
  if (cible) V.visibles = Math.max(80, chat.msgs.length - chat.msgs.findIndex((m) => m.id === cible) + 10);
  const info = E.chats.find((c) => c.id === id);
  const presents = chat.persos.map(persoDe).filter(Boolean);
  const f = h('div', { class: 'fil', onscroll: () => { enBas = f.scrollHeight - f.scrollTop - f.clientHeight < 90; } });
  afficher(
    h('aside', { class: 'lateral' },
      h('div', { class: 'haut rang' }, h('a', { class: 'btn nu pousse', style: 'justify-content:flex-start', href: '#/' }, ic('persos'), 'Personnages'), btnIcone('loupe', 'Rechercher', ouvrirRecherche)),
      listeChats(E.chats, id)),
    h('main', { class: 'scene' },
      h('div', { class: 'toile' }),
      h('header', { class: 'barre' },
        h('a', { class: 'btn nu carre', href: '#/discussions', title: 'Discussions', 'aria-label': 'Retour aux discussions' }, ic('retour')),
        h('div', { class: 'visage' }),
        h('div', { class: 'txt' }, h('h3', {}, presents.length === 1 ? presents[0].name : info?.titre || 'Conversation'), h('span', { class: 'doux petit' }, sousTitre())),
        btnIcone('coulisses', 'Coulisses : mémoire et scène', () => { V.coulisses = !V.coulisses; prefs.ecrire('coulisses', V.coulisses); dessinerCoulisses(); })),
      f,
      h('footer', { class: 'pied' })));
  dessinerFil();
  dessinerPied();
  dessinerVisage();
  colorer();
  dessinerDecor();
  dessinerCoulisses();
  const el = cible && elementDe(cible);
  if (el) { el.classList.add('visee'); el.scrollIntoView({ block: 'center' }); } else suivreBas(true);
};

// En haut : le visage de celui qui a parlé en dernier, avec son expression. Un toucher l'agrandit.
function dessinerVisage() {
  const zone = document.querySelector('.visage');
  if (!zone) return;
  const m = V.chat.msgs.findLast((x) => x.role === 'assistant' && x.content && persoDe(x.perso));
  const p = persoDe(m?.perso) || V.chat.persos.map(persoDe).find(Boolean);
  if (!p) return;
  dessinerToile(p, m?.visage);
  const cle = `${p.id}${imageDe(p, m?.visage)}`;
  if (zone.dataset.cle === cle) return; // pas de changement : pas d'animation
  zone.dataset.cle = cle;
  zone.replaceChildren(h('button', { type: 'button', title: m?.humeur ? `${p.name}, ${m.humeur}` : p.name, onclick: () => {
    ouvrirProfil(p, m?.visage);
  } }, portrait(p, 'vignette', m?.visage)));
}

// Sous le titre : les présents, avec leur humeur et leur lien avec vous.
function sousTitre() {
  return V.chat.persos.map(persoDe).filter(Boolean).map((p) => {
    const e = V.chat.etats?.[p.id];
    const mots = [e?.humeur, e?.relation].filter(Boolean).join(', ');
    if (V.chat.persos.filter(persoDe).length === 1) return mots || (p.libre ? 'Session libre' : '');
    return mots ? `${p.name} (${mots})` : p.name;
  }).join(', ');
}
// La discussion prend la couleur du personnage ; dans une scène à plusieurs, chacun garde la sienne.
function colorer() {
  const app = document.getElementById('app');
  const presents = V ? V.chat.persos.map(persoDe).filter(Boolean) : [];
  const actif = V && prefs.lire('couleurs', true);
  app.classList.toggle('colore', !!actif);
  app.style.removeProperty('--accent');
  app.style.removeProperty('--sur-accent');
  if (!actif || presents.length !== 1) return;
  const c = presents[0].couleur;
  const [r, v, b] = [1, 3, 5].map((i) => { const x = parseInt(c.slice(i, i + 2), 16) / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; });
  const clarte = 0.2126 * r + 0.7152 * v + 0.0722 * b;
  app.style.setProperty('--accent', c);
  app.style.setProperty('--sur-accent', clarte > 0.18 ? '#160c11' : '#ffffff'); // texte toujours lisible
}
// Fond de la discussion. Une nouvelle image apparaît en fondu par-dessus la précédente.
function dessinerToile(p, visage) {
  const t = document.querySelector('.toile');
  if (!t) return;
  const { type, image } = E.config.fond;
  const photo = V.chat.decor || (type === 'photo' && image);
  const nom = photo || (['portrait', 'photo'].includes(type) ? imageDe(p, visage) : '');
  if ((t.dataset.image || '') === nom) return;
  t.dataset.image = nom;
  const anciennes = [...t.children];
  if (nom) t.append(h('img', { src: `/images/${nom}`, alt: '' }));
  setTimeout(() => anciennes.forEach((x) => x.remove()), nom ? 700 : 0);
}
function dessinerDecor() {
  const s = document.querySelector('.scene');
  if (!s) return;
  const { type, image } = E.config.fond;
  const photo = V.chat.decor || (type === 'photo' && image) || ''; // le décor de la discussion passe avant le fond général
  s.classList.toggle('avec-decor', !!photo);
  s.classList.toggle('solo', V.chat.persos.filter(persoDe).length === 1);
  s.dataset.fond = photo ? 'photo' : type === 'photo' ? 'portrait' : type;
  const m = V.chat.msgs.findLast((x) => x.role === 'assistant' && persoDe(x.perso));
  dessinerToile(persoDe(m?.perso) || V.chat.persos.map(persoDe).find(Boolean), m?.visage);
}

// Au-dessus de la saisie : souvenirs à confirmer et suites proposées.
function dessinerPropositions() {
  const zone = document.querySelector('.propositions');
  if (!zone) return;
  const presents = V.chat.persos.map(persoDe).filter(Boolean);
  const enAttenteFaits = presents.flatMap((p) => p.facts.filter((f) => f.attente).map((f) => ({ p, f })));
  const premier = enAttenteFaits[0];
  const trancher = (garder) => essayer(async () => {
    // Le même souvenir peut attendre chez plusieurs personnages de la scène.
    for (const { p, f } of enAttenteFaits.filter((x) => x.f.t === premier.f.t)) {
      remplacerPerso(await api('POST', `/persos/${p.id}/faits`, garder ? { op: 'modifier', fait: { id: f.id, attente: false } } : { op: 'supprimer', fait: { id: f.id } }));
    }
    dessinerPropositions();
  });
  const nb = new Set(enAttenteFaits.map((x) => x.f.t)).size;
  zone.replaceChildren(...[
    premier && h('div', { class: 'souvenir' }, h('p', { class: 'pousse' }, h('span', { class: 'doux petit' }, nb > 1 ? `À retenir ? (1 sur ${nb})` : 'À retenir ?'), h('br'), premier.f.t),
      btn('Retenir', trancher(true), 'fort'), btn('Non', trancher(false))),
    !V.occupe && V.chat.suites?.length > 0 && h('div', { class: 'suites' }, V.chat.suites.map((t) => h('button', { type: 'button', onclick: () => { V.chat.suites = []; dessinerPropositions(); generer({ texte: t, perso: V.qui.length > 5 ? V.qui : undefined }); } }, t))),
  ].filter(Boolean));
  suivreBas();
}

/* ---------- Conversation mains libres ---------- */

// Vous parlez, la réponse est lue, puis l'écoute reprend.
function mainsLibres() {
  const moi = V;
  if (moi.occupe || moi.ailleurs) return avis('Attendez la fin de la réponse.');
  let arreterEcoute = null;
  let silences = 0;
  const titre = h('p', { class: 'ecoute' });
  const entendu = h('p', { class: 'entendu' });
  const reprendre = btn('Reprendre', () => tour(), 'fort');
  const d = fenetre('Mains libres', h('div', { role: 'status' }, titre, entendu), [reprendre, btn('Terminer', () => d.close())]);
  const actif = () => d.open && moi === V;
  moi.mains = true;
  LOCAL?.veiller(true);
  d.addEventListener('close', () => { moi.mains = false; arreterEcoute?.(); Voix.taire(); LOCAL?.veiller(false); if (moi.occupe) arreter(); });
  const pauser = (t) => { titre.textContent = t; reprendre.hidden = false; };
  function tour() {
    if (!actif()) return;
    Voix.taire();
    reprendre.hidden = true;
    titre.textContent = 'Je vous écoute';
    entendu.textContent = '';
    arreterEcoute = Voix.ecouter({
      surPartiel: (t) => { entendu.textContent = t; },
      surErreur: (t) => pauser(t),
      surFinal: async (t) => {
        arreterEcoute = null;
        if (!actif()) return;
        if (!t.trim()) { if (++silences < 3) tour(); else { silences = 0; pauser('En pause'); } return; }
        silences = 0;
        entendu.textContent = t;
        titre.textContent = 'Réponse en cours';
        const ok = await generer({ texte: t, perso: moi.qui.length > 5 ? moi.qui : undefined });
        if (!actif()) return;
        if (!ok) { pauser(document.querySelector('.etat')?.textContent || 'La réponse n’est pas arrivée.'); return; }
        titre.textContent = 'À vous après la réponse';
        Voix.ensuite(tour);
      },
    });
  }
  tour();
  return undefined;
}

function etat(texte = '', erreur = false, action = null) {
  const e = document.querySelector('.etat');
  if (!e) return;
  e.replaceChildren(texte, ...(action ? [action] : []));
  e.classList.toggle('erreur', erreur);
}

function dessinerPied() {
  const { chat } = V;
  const presents = chat.persos.map(persoDe).filter(Boolean);
  const cle = `brouillon.${chat.id}`;
  const saisie = h('textarea', { rows: 1, placeholder: 'Votre message', 'aria-label': 'Votre message', value: prefs.lire(cle, '') });
  const ajuster = () => { saisie.style.height = 'auto'; saisie.style.height = `${saisie.scrollHeight + 2}px`; };
  saisie.oninput = () => { ajuster(); prefs.ecrire(cle, saisie.value); };
  saisie.onkeydown = (e) => { // clavier : Entrée envoie. Au doigt : Entrée va à la ligne.
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !matchMedia('(pointer: coarse)').matches) {
      e.preventDefault();
      if (!V.occupe && !V.ailleurs) envoyer();
    }
  };
  let arreterDictee = null;
  const micro = Voix.dictee && btnIcone('micro', 'Dicter', () => {
    if (arreterDictee) return arreterDictee();
    const avant = saisie.value ? `${saisie.value.trimEnd()} ` : '';
    etat('Parlez, j’écris.');
    arreterDictee = Voix.dicter({
      surTexte: (t) => { saisie.value = avant + t; saisie.oninput(); },
      surErreur: (t) => etat(t, true),
      surFin: () => { arreterDictee = null; micro.classList.remove('fort'); if (!document.querySelector('.etat.erreur')) etat(); saisie.focus(); },
    });
    return micro.classList.add('fort');
  }, '');
  const pris = V.occupe || V.ailleurs;
  // Le + ouvre un plateau d'outils au-dessus de la saisie.
  const outil = (icone, titre, nom, f, presse) => h('button', { type: 'button', title: titre, 'aria-pressed': presse === undefined ? null : String(presse), onclick: () => { basculer(false); f(); } }, ic(icone), nom);
  const plateau = h('div', { class: 'plateau', hidden: true });
  const plusOutils = btnIcone('plus', 'Plus d’outils', () => basculer(plateau.hidden), '');
  const basculer = (ouvrir) => {
    plateau.hidden = !ouvrir;
    plusOutils.setAttribute('aria-expanded', String(ouvrir));
    if (!ouvrir) return;
    const lecture = prefs.lire('lecture', false);
    plateau.replaceChildren(...[
      outil('image', 'Créer une image', 'Image', () => demanderImage(saisie)),
      Voix.dictee && Voix.lecture && outil('casque', 'Conversation mains libres', 'Mains libres', mainsLibres),
      Voix.lecture && outil(lecture ? 'son' : 'muet', 'Lire les réponses à voix haute', 'Lecture', () => {
        prefs.ecrire('lecture', !lecture);
        if (lecture) Voix.taire();
        avis(lecture ? 'Lecture à voix haute coupée.' : 'Les réponses seront lues à voix haute.');
      }, lecture),
      outil('crayon', 'Changer le fond de cette discussion', 'Fond', () => choisirPhoto(`/chats/${chat.id}/fond`, (r) => { V.chat.decor = r.decor; dessinerDecor(); })),
      outil('discussions', 'Nouvelle conversation avec les mêmes personnages', 'Nouvelle', () => nouveauChat(chat.persos)),
      outil('coulisses', 'Mémoire, souvenirs et scène', 'Mémoire', () => { V.coulisses = true; dessinerCoulisses(); }),
    ].filter(Boolean));
  };
  const qui = presents.length > 1 && h('div', { class: 'qui', role: 'group', 'aria-label': 'Qui répond' },
    [['auto', 'Au choix'], ...presents.map((p) => [p.id, p]), ['tous', 'Tout le monde']].map(([v, p]) => h('button', {
      type: 'button', class: p.id ? '' : 'seul', 'aria-pressed': String(V.qui === v), onclick: (e) => {
        V.qui = v;
        e.currentTarget.parentNode.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b === e.currentTarget)));
      },
    }, p.id && portrait(p, 'vignette'), p.name || p)));
  document.querySelector('.pied').replaceChildren(
    h('div', { class: 'etat', role: 'status' }, V.ailleurs && !V.occupe ? 'Réponse en cours…' : ''),
    h('div', { class: 'propositions' }),
    ...(qui ? [qui] : []),
    plateau,
    h('form', { class: 'saisie', onsubmit: (e) => { e.preventDefault(); if (V.occupe || V.ailleurs) arreter(); else { arreterDictee?.(); envoyer(); } } },
      plusOutils,
      presents.some((p) => p.libre) && h('button', { type: 'button', class: 'btn carre etoiles', title: 'Écrire entre astérisques : ce que vous faites, êtes ou voulez', 'aria-label': 'Écrire entre astérisques', onmousedown: (e) => e.preventDefault(), onclick: () => {
        const [a, b] = [saisie.selectionStart, saisie.selectionEnd];
        saisie.setRangeText(`*${saisie.value.slice(a, b)}*`, a, b, 'end');
        saisie.focus();
        if (a === b) saisie.setSelectionRange(a + 1, a + 1);
        saisie.oninput();
      } }, '*'),
      saisie, micro,
      h('button', { class: 'btn fort carre', title: pris ? 'Arrêter' : 'Envoyer', 'aria-label': pris ? 'Arrêter' : 'Envoyer' }, ic(pris ? 'stop' : 'envoyer'))));
  ajuster();
  dessinerPropositions();
}

const arreter = essayer(async () => { V.arret = true; Voix.taire(); await api('POST', `/chats/${V.chat.id}/stop`); });

function marquerOccupe(moi, oui) {
  moi.occupe = oui;
  if (moi !== V) return;
  const b = document.querySelector('.saisie .fort[title]');
  if (!b) return;
  b.title = oui ? 'Arrêter' : 'Envoyer';
  b.setAttribute('aria-label', b.title);
  b.replaceChildren(ic(oui ? 'stop' : 'envoyer'));
}

async function envoyer() {
  const s = document.querySelector('.saisie textarea');
  const texte = s.value.trim();
  s.value = '';
  s.oninput();
  const moi = V;
  moi.arret = false;
  if (moi.qui !== 'tous') return generer({ texte, perso: moi.qui === 'auto' ? undefined : moi.qui });
  const ids = moi.chat.persos.filter(persoDe);
  for (let i = 0; i < ids.length; i++) { // chacun répond à son tour
    if (moi !== V || moi.arret || !(await generer({ texte: i ? '' : texte, perso: ids[i] }))) return undefined;
  }
  return undefined;
}

const nomService = (p) => SERVICES[p]?.nom || p;

let compteARebours;
function patienter(s) {
  clearInterval(compteARebours);
  const dire = () => etat(`Le service demande de patienter : nouvel essai dans ${s} s.`);
  dire();
  compteARebours = setInterval(() => { if (--s > 0) dire(); else { clearInterval(compteARebours); etat(); } }, 1000);
}

// Demande une réplique et l'affiche au fil de l'écriture. Renvoie true si elle est complète.
async function generer(options) {
  const moi = V;
  if (moi.occupe || moi.ailleurs) return false;
  marquerOccupe(moi, true);
  etat();
  Voix.taire();
  const voix = prefs.lire('lecture', false) || moi.mains;
  moi.chat.suites = [];
  dessinerPropositions();
  let corps = null;
  let recu = '';
  let attendu = false;
  const peindre = () => { // au plus une fois par image affichée
    attendu = false;
    if (!corps) return;
    if (!recu.trim()) corps.replaceChildren(h('span', { class: 'points', role: 'img', 'aria-label': 'Il écrit' }, h('i'), h('i'), h('i')));
    else { corps.replaceChildren(...formater(recu)); (corps.lastElementChild || corps).classList.add('curseur'); }
    suivreBas();
  };
  const ajouter = (m) => { moi.chat.msgs.push(m); if (moi === V) { if (moi.chat.msgs.length === 1) fil().replaceChildren(); const b = bulle(m); b.classList.add('arrive'); fil().append(b); suivreBas(true); } };
  let reussi = false;
  try {
    await apiFlux(`/chats/${moi.chat.id}/generer`, options, (e) => {
      if (e.type === 'message') ajouter(e.message);
      else if (e.type === 'debut') {
        if (e.mode === 'repondre') {
          moi.provisoire = e.id;
          ajouter({ id: e.id, role: 'assistant', perso: e.perso, content: '' });
          document.querySelectorAll('.derniere').forEach((x) => x.dataset.id !== e.id && x.classList.remove('derniere'));
        } else if (e.mode === 'continuer') recu = `${moi.chat.msgs.find((m) => m.id === e.id)?.content || ''} `;
        corps = elementDe(e.id)?.querySelector('.corps');
        peindre();
        if (voix) Voix.commencer(voixDe(persoDe(e.perso)));
      } else if (e.type === 'token') {
        recu += e.t;
        if (voix && moi === V) Voix.ajouter(e.t);
        if (!attendu) { attendu = true; requestAnimationFrame(peindre); }
      } else if (e.type === 'service') {
        if (moi === V) etat(`${nomService(e.de)} est limité ou en panne. ${nomService(e.vers)} prend le relais.`);
      } else if (e.type === 'attente') { if (moi === V) patienter(e.s); } else if (e.type === 'fin') {
        const i = moi.chat.msgs.findIndex((m) => m.id === e.message.id);
        if (i >= 0) moi.chat.msgs[i] = e.message;
        reussi = !e.annule;
        if (reussi) vibrer();
        if (moi === V) {
          clearInterval(compteARebours);
          etat(e.avis);
          if (voix && !e.annule) Voix.finir();
        }
      }
    });
  } catch (e) {
    clearInterval(compteARebours);
    corps = null;
    moi.chat.msgs = moi.chat.msgs.filter((m) => m.content || m.role === 'image'); // retire la réplique restée vide
    if (moi === V) {
      etat(e.message, !e.annule, !e.liaison && btn('Réessayer', () => generer({ ...options, texte: '' })));
    }
  }
  corps = null;
  marquerOccupe(moi, false);
  if (moi === V) {
    dessinerFil();
    suivreBas();
    recharger().catch(() => {});
  }
  return reussi;
}

const STYLES = { realiste: 'Réaliste', manga: 'Manga', peinture: 'Peinture fantasy', bd: 'Bande dessinée' };
const choixStyle = () => h('select', { onchange: essayer(async (e) => { E.config = await api('PATCH', '/config', { image: { style: e.target.value } }); }) },
  Object.entries(STYLES).map(([k, n]) => h('option', { value: k, selected: k === E.config.image.style }, n)));

// Options de style à cocher, avec aperçu de ce qui sera ajouté à chaque image.
function choisirOptions() {
  const c = E.config;
  const apercu = h('p', { class: 'petit', role: 'status', style: 'margin:8px 0 16px' });
  const maj = async (image) => { E.config = await api('PATCH', '/config', { image }); montrer(); };
  const montrer = () => {
    const i = E.config.image;
    const coches = Object.values(c.catalogue).flatMap((g) => Object.entries(g).filter(([k]) => i.options.includes(k)).map(([, v]) => v));
    apercu.textContent = `Ajouté à chaque image : ${[c.styleImages[i.style], ...coches, i.libre.trim()].filter(Boolean).join(', ')}`;
  };
  const cases = Object.entries(c.catalogue).map(([groupe, g]) => h('fieldset', { class: 'options' }, h('legend', {}, groupe),
    Object.keys(g).map((k) => h('label', {}, h('input', { type: 'checkbox', value: k, checked: c.image.options.includes(k), onchange: essayer(() => maj({ options: [...zone.querySelectorAll('input:checked')].map((x) => x.value) })) }), k))));
  const zone = h('div', {}, cases);
  const libre = lier(h('input', { value: c.image.libre, placeholder: 'watercolor, soft colors' }), (v) => maj({ libre: v }));
  montrer();
  return h('div', {}, zone, champ('Style libre, en anglais de préférence', libre), apercu,
    btn('Tout décocher', essayer(async () => { zone.querySelectorAll('input').forEach((x) => { x.checked = false; }); await maj({ options: [] }); })));
}

function demanderImage(saisie) {
  if (V.occupe || V.ailleurs) return avis('Attendez la fin de la réponse.');
  const moi = V;
  const t = h('textarea', { rows: 3, value: saisie.value, placeholder: 'Un phare sous l’orage, vu de la grève, lumière rasante' });
  const lancer = async (genre, prompt = '') => {
    d.close();
    marquerOccupe(moi, true);
    etat(genre === 'libre' ? 'Image en cours…' : 'L’IA décrit la scène…');
    try {
      await apiFlux(`/chats/${moi.chat.id}/image`, { genre, prompt }, (e) => {
        if (e.type === 'attente') patienter(e.s);
        else if (e.type === 'description' && moi === V) etat('Image en cours…');
        else if (e.type === 'fin') {
          if (e.decor) moi.chat.decor = e.decor; else moi.chat.msgs.push(e.message);
          if (moi !== V) return;
          clearInterval(compteARebours);
          etat();
          if (e.decor) dessinerDecor(); else { dessinerFil(); suivreBas(true); }
        }
      });
    } catch (e) { clearInterval(compteARebours); if (moi === V) etat(e.message, !e.annule); }
    marquerOccupe(moi, false);
  };
  const d = fenetre('Créer une image', h('div', {},
    champ('Style', choixStyle()),
    h('details', { class: 'plus' }, h('summary', {}, 'Options de style'), choisirOptions()),
    h('div', { class: 'rang', style: 'margin-bottom:24px' },
      moi.chat.msgs.length > 0 && btn('Illustrer la scène', () => lancer('scene'), 'fort'),
      btn('Créer le décor de fond', () => lancer('decor')),
      moi.chat.decor && btn('Retirer le décor', essayer(async () => { await api('PATCH', `/chats/${moi.chat.id}`, { decor: '' }); moi.chat.decor = ''; dessinerDecor(); d.close(); }), 'nu')),
    champ('Ou décrivez-la vous-même', t),
    btn('Créer cette image', () => {
      const prompt = t.value.trim();
      if (!prompt) return t.focus();
      if (saisie.value.trim() === prompt) { saisie.value = ''; saisie.oninput(); }
      return lancer('libre', prompt);
    })), [btn('Fermer', () => d.close())]);
  return undefined;
}

/* ---------- Coulisses : ce que l'IA sait ---------- */

function dessinerCoulisses() {
  document.querySelector('.coulisses')?.remove();
  if (!V?.coulisses) return;
  const { chat } = V;
  const id = chat.id;
  const maj = (champs) => api('PATCH', `/chats/${id}`, champs).then((c) => Object.assign(chat, { ...champs, maj: c.maj }));
  const presents = chat.persos.map(persoDe).filter(Boolean);
  const absents = E.persos.filter((p) => !chat.persos.includes(p.id));
  const changerPersos = essayer(async (persos) => { await maj({ persos }); V.chat.persos = persos; await vueChat(id); });
  const resume = lier(h('textarea', { rows: 5, value: chat.sum, placeholder: 'Il s’écrira tout seul au fil de la conversation.' }), (sum) => maj({ sum }));
  const c = h('aside', { class: 'coulisses', 'aria-label': 'Coulisses' },
    h('div', { class: 'tete' }, h('h2', { class: 'pousse' }, 'Coulisses'), btnIcone('croix', 'Fermer', () => { V.coulisses = false; prefs.ecrire('coulisses', false); dessinerCoulisses(); })),
    h('section', {}, h('h3', {}, 'La scène'),
      champ('Titre', lier(h('input', { value: chat.titre, placeholder: E.chats.find((x) => x.id === id)?.titre }), (titre) => maj({ titre }))),
      champ('Situation', lier(h('textarea', { rows: 3, value: chat.scene, placeholder: 'Où, quand, ce qui vient de se passer' }), (scene) => maj({ scene })), 'Rappelée à l’IA à chaque réplique.'),
      h('label', { class: 'case' }, h('input', { type: 'checkbox', checked: chat.choix, onchange: essayer(async (e) => { await maj({ choix: e.target.checked, suites: [] }); V.chat.choix = e.target.checked; V.chat.suites = []; dessinerPropositions(); }) }), 'Proposer trois suites après chaque réponse'),
      presents.length > 1 && h('ul', { class: 'faits' }, presents.map((p) => h('li', { style: 'align-items:center' }, portrait(p, 'vignette'), h('span', { class: 'pousse', style: 'padding-left:8px' }, p.name),
        btnIcone('croix', `Retirer ${p.name} de la scène`, () => changerPersos(chat.persos.filter((x) => x !== p.id)))))),
      absents.length > 0 && h('select', { 'aria-label': 'Faire entrer un personnage', onchange: (e) => changerPersos([...chat.persos, e.target.value]) },
        h('option', { value: '' }, 'Faire entrer un personnage'), absents.map((p) => h('option', { value: p.id }, p.name)))),
    h('section', {}, h('h3', {}, 'Résumé'), champ('L’histoire jusqu’ici', resume),
      champ('Chronique', lier(h('textarea', { rows: 4, value: (chat.chronique || []).join('\n'), placeholder: 'Une ligne s’ajoute à chaque résumé.' }), (t) => maj({ chronique: t.split('\n') })), 'Les grands moments depuis le début, un par ligne. L’IA les relit à chaque réplique.'),
      btn('Résumer maintenant', async (e) => {
        const b = e.currentTarget;
        b.disabled = true;
        b.textContent = 'Résumé en cours…';
        try {
          const r = await api('POST', `/chats/${id}/resumer`);
          avis(r.rien ? 'Tout est déjà résumé.' : 'Résumé à jour.');
          if (V?.chat.id === id) { V.chat = await api('GET', `/chats/${id}`); await rafraichir(); dessinerCoulisses(); }
        } catch (x) { avis(`Résumé impossible : ${x.message}`); b.disabled = false; b.textContent = 'Résumer maintenant'; }
      })),
    presents.map((p) => h('section', {}, h('div', { class: 'rang' }, h('h3', { class: 'pousse' }, `Souvenirs de ${p.name}`), h('a', { class: 'petit', href: `#/perso/${p.id}` }, 'Fiche')), listeFaits(p))),
    h('section', { class: 'rang' },
      btn('Photo de fond', () => choisirPhoto(`/chats/${id}/fond`, (r) => { V.chat.decor = r.decor; dessinerDecor(); dessinerCoulisses(); })),
      chat.decor && btn('Retirer le fond', essayer(async () => { await maj({ decor: '' }); V.chat.decor = ''; dessinerDecor(); dessinerCoulisses(); })),
      btn('Ce que l’IA reçoit', () => voirContexte(chat, presents)),
      btn('Nouvelle conversation', () => nouveauChat(chat.persos)),
      boutonFichier('Exporter', `/chats/${id}/markdown`),
      btn('Supprimer', async () => {
        if (!(await confirmer('Supprimer cette conversation ?', 'Elle sera déplacée dans data/corbeille. Les personnages et leurs souvenirs restent.', 'Supprimer'))) return;
        await essayer(async () => { await api('DELETE', `/chats/${id}`); V = null; await rafraichir(); location.hash = '#/'; })();
      }, 'danger')));
  document.getElementById('app').append(c);
}

const voirContexte = essayer(async (chat, presents) => {
  const zone = h('div', {});
  const montrer = essayer(async (pid) => {
    const msgs = await api('GET', `/chats/${chat.id}/contexte?perso=${pid}`);
    zone.replaceChildren(h('p', { class: 'doux petit' }, `${msgs.length - 1} messages et la consigne, environ ${Math.round(msgs.reduce((n, m) => n + m.content.length, 0) / 3.6)} tokens.`),
      ...msgs.flatMap((m) => [h('strong', { class: 'petit' }, { system: 'Consigne et mémoire', user: 'Reçu', assistant: 'Dit par le personnage' }[m.role]), h('pre', {}, m.content)]));
  });
  const choix = presents.length > 1 && champ('Du point de vue de', h('select', { onchange: (e) => montrer(e.target.value) }, presents.map((p) => h('option', { value: p.id }, p.name))));
  const d = fenetre('Ce que l’IA reçoit', h('div', {}, choix, zone), [btn('Fermer', () => d.close())]);
  await montrer(presents[0]?.id);
});

// Souvenirs modifiables, épinglables, rangés par catégorie.
function listeFaits(p) {
  const zone = h('div', {});
  const operer = async (op, fait) => remplacerPerso(await api('POST', `/persos/${p.id}/faits`, { op, fait }));
  const dessiner = () => {
    const faits = [...(persoDe(p.id)?.facts || [])].sort((a, b) => b.epingle - a.epingle || E.categories.indexOf(a.cat) - E.categories.indexOf(b.cat));
    zone.replaceChildren(
      faits.length ? h('ul', { class: 'faits' }, faits.map((f) => h('li', {},
        btnIcone('epingle', f.epingle ? 'Ne plus épingler' : 'Épingler : toujours rappelé', essayer(async () => { await operer('modifier', { id: f.id, epingle: !f.epingle }); dessiner(); }), 'nu'),
        lier(h('textarea', { rows: 1, value: f.t, 'aria-label': 'Souvenir' }), (t) => t.trim() && operer('modifier', { id: f.id, t })),
        h('select', { 'aria-label': 'Catégorie', onchange: essayer(async (e) => { await operer('modifier', { id: f.id, cat: e.target.value }); }) }, E.categories.map((c) => h('option', { value: c, selected: c === f.cat }, c))),
        f.attente && btnIcone('coche', 'Retenir ce souvenir', essayer(async () => { await operer('modifier', { id: f.id, attente: false }); dessiner(); if (V) dessinerPropositions(); }), 'fort'),
        btnIcone('croix', 'Oublier', essayer(async () => {
          await operer('supprimer', { id: f.id });
          dessiner();
          avis('Souvenir oublié.', { nom: 'Annuler', faire: essayer(async () => { await operer('ajouter', { t: f.t, cat: f.cat, epingle: f.epingle }); dessiner(); }) });
        }))))) : h('p', { class: 'doux petit', style: 'margin-bottom:12px' }, 'Aucun souvenir pour l’instant. Ils s’ajoutent seuls au fil des résumés.'),
      h('form', { class: 'saisie', onsubmit: async (e) => {
        e.preventDefault();
        const t = e.target.elements.t.value.trim();
        if (!t) return;
        await essayer(async () => { await operer('ajouter', { t, cat: 'autre' }); dessiner(); zone.querySelector('form input').focus(); })();
      } }, h('input', { name: 't', placeholder: 'Ajouter un souvenir', 'aria-label': 'Ajouter un souvenir' }), h('button', { class: 'btn carre', title: 'Ajouter', 'aria-label': 'Ajouter' }, ic('plus'))));
    zone.querySelectorAll('.faits [aria-label^="Ne plus"]').forEach((b) => b.setAttribute('aria-pressed', 'true'));
  };
  dessiner();
  return zone;
}

/* ---------- Page : fiche d'un personnage ---------- */

function vueFiche(id) {
  const p = persoDe(id);
  if (!p) { location.hash = '#/'; return; }
  const enregistrer = (champs) => modifierPerso(id, champs);
  const cadre = h('div', {});
  const montrerAffiche = () => {
    const a = affiche(persoDe(id), () => fichier.click());
    a.title = 'Changer l’image';
    cadre.replaceChildren(a);
  };
  const fichier = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: essayer(async () => {
    const f = fichier.files[0];
    fichier.value = '';
    if (!f) return;
    remplacerPerso(await api('POST', `/persos/${id}/avatar`, await reduireImage(f)));
    montrerAffiche();
  }) });
  const couleurs = h('div', { class: 'couleurs', role: 'group', 'aria-label': 'Couleur' });
  const choisirCouleur = essayer(async (c) => { await enregistrer({ couleur: c }); montrerAffiche(); dessinerCouleurs(); });
  const dessinerCouleurs = () => couleurs.replaceChildren(...COULEURS.map((c) => h('button', { type: 'button', c, 'aria-label': `Couleur ${c}`, 'aria-pressed': String(persoDe(id).couleur === c), onclick: () => choisirCouleur(c) })),
    h('input', { type: 'color', value: persoDe(id).couleur, 'aria-label': 'Autre couleur', onchange: (e) => choisirCouleur(e.target.value) }));
  dessinerCouleurs();
  montrerAffiche();

  // Voix : chaque appareil a les siennes ; à défaut, la première voix française est utilisée.
  const voix = { ...p.voix };
  const majVoix = (k, v) => { voix[k] = v; return enregistrer({ voix }); };
  const choixVoix = h('select', { onchange: essayer((e) => majVoix('nom', e.target.value)) });
  const remplirVoix = () => choixVoix.replaceChildren(h('option', { value: '' }, 'Automatique, différente pour chacun'), ...Voix.liste().map((v) => h('option', { value: v.name, selected: v.name === voix.nom }, v.name)));
  remplirVoix();
  Voix.surVoix(remplirVoix);
  const curseur = (k, min, max) => lier(h('input', { type: 'range', min, max, step: 0.05, value: voix[k] }), (v) => majVoix(k, Number(v)));

  afficher(h('main', { class: 'page' },
    h('div', { class: 'tete' }, h('a', { class: 'btn nu carre', href: '#/', 'aria-label': 'Retour', title: 'Retour' }, ic('retour')), h('h1', {}, 'Fiche'), btn('Commencer une conversation', () => { toutEnregistrer(); nouveauChat([id]); }, 'fort')),
    h('div', { class: 'fiche' },
      h('div', { class: 'cote' }, cadre, btn('Choisir une image', () => fichier.click()), btn('Créer un portrait', () => creerPortrait(id, montrerAffiche)), couleurs, fichier),
      h('div', {},
        h('section', { class: 'bloc' },
          champ('Nom', lier(h('input', { value: p.name }), async (name) => { await enregistrer({ name }); montrerAffiche(); })),
          champ('Description', lier(h('textarea', { rows: 6, value: p.desc, placeholder: 'Âge, caractère, façon de parler, ce qu’il veut, ce qu’il cache' }), async (desc) => { await enregistrer({ desc }); montrerAffiche(); }), 'Toujours présente à l’esprit du personnage. Commencez par l’essentiel de son caractère : les premières lignes lui sont répétées à chaque réplique.'),
          p.libre && champ('Qui vous êtes dans ce monde', lier(h('textarea', { rows: 2, value: p.moi.desc }), (desc) => enregistrer({ moi: { ...persoDe(id).moi, desc } }))),
          !p.narrateur && champ('Apparence', lier(h('textarea', { rows: 2, value: p.apparence, placeholder: 'Femme de 58 ans, cheveux gris courts, ciré jaune' }), (apparence) => enregistrer({ apparence })), 'Reprise dans chaque image, pour qu’il reste reconnaissable.'),
          !p.narrateur && sectionExpressions(id, montrerAffiche),
          champ('Style d’histoire', h('select', { onchange: essayer((e) => enregistrer({ ambiance: e.target.value })) }, [['', `Comme dans Réglages (${E.config.ambiances[E.config.ambiance]})`], ...Object.entries(E.config.ambiances)].map(([k, n]) => h('option', { value: k, selected: k === p.ambiance }, n)))),
          champ('Première réplique', lier(h('textarea', { rows: 3, value: p.accueil, placeholder: '*Il ouvre la porte.* Vous voilà enfin.' }), (accueil) => enregistrer({ accueil })), 'Sert si vous choisissez « Première réplique de la fiche » dans Réglages. {{user}} est remplacé par votre nom. Les actions entre *astérisques* s’affichent en italique.')),
        h('section', { class: 'bloc' }, h('h2', {}, 'Univers'), h('p', { class: 'doux' }, 'Lieux, objets, secrets. Chaque entrée est rappelée tout le temps, ou seulement quand la conversation en parle.'), listeUnivers(id)),
        h('section', { class: 'bloc' }, h('h2', {}, 'Souvenirs'), h('p', { class: 'doux' }, 'Ce que le personnage retient d’une conversation à l’autre.'), listeFaits(p)),
        Voix.lecture && h('section', { class: 'bloc' }, h('h2', {}, 'Voix'), h('p', { class: 'doux' }, 'Les voix proposées dépendent de l’appareil.'),
          champ('Voix', choixVoix), h('div', { class: 'grille' }, champ('Hauteur', curseur('ton', 0.5, 1.8)), champ('Vitesse', curseur('vitesse', 0.5, 2))),
          btn('Écouter un extrait', () => Voix.lire(persoDe(id).accueil || `Bonjour, je suis ${persoDe(id).name}.`, voixDe({ ...persoDe(id), voix })), '', 'son')),
        h('section', {}, btn('Supprimer ce personnage', () => { toutEnregistrer(); effacerPerso(persoDe(id), () => { location.hash = '#/'; }); }, 'danger', 'poubelle'))))));
}

function listeUnivers(id) {
  const zone = h('div', {});
  let lb = persoDe(id).lb.map((e) => ({ ...e }));
  const sauver = () => modifierPerso(id, { lb });
  const dessiner = () => zone.replaceChildren(
    ...lb.map((e) => {
      const cles = champ('Mots qui la déclenchent', lier(h('input', { value: e.cles, placeholder: e.k || 'phare, lampe, tempête' }), (v) => { e.cles = v; return sauver(); }), 'Séparés par des virgules. Vide : le titre sert de déclencheur.');
      cles.hidden = e.toujours;
      return h('div', { class: 'entree' },
        h('div', { class: 'rang', style: 'flex-wrap:nowrap' }, lier(h('input', { value: e.k, placeholder: 'Titre', 'aria-label': 'Titre' }), (v) => { e.k = v; return sauver(); }),
          btnIcone('croix', 'Supprimer cette entrée', essayer(async () => {
            const avant = lb;
            lb = lb.filter((x) => x !== e);
            await sauver();
            dessiner();
            avis('Entrée supprimée.', { nom: 'Annuler', faire: essayer(async () => { lb = avant; await sauver(); dessiner(); }) });
          }))),
        lier(h('textarea', { rows: 2, value: e.v, placeholder: 'Ce qu’il faut savoir', 'aria-label': 'Texte' }), (v) => { e.v = v; return sauver(); }),
        h('label', { class: 'case' }, h('input', { type: 'checkbox', checked: e.toujours, onchange: essayer((x) => { e.toujours = x.target.checked; cles.hidden = e.toujours; return sauver(); }) }), 'Toujours rappeler'),
        cles);
    }),
    h('div', { style: 'margin-top:12px' }, btn('Ajouter une entrée', () => { lb.push({ k: '', v: '', cles: '', toujours: false }); dessiner(); zone.querySelector('.entree:last-of-type input')?.focus(); }, '', 'plus')));
  dessiner();
  return zone;
}

// Réduit une photo à 900 px avant l'envoi.
async function reduireImage(f, max = 900) {
  let img;
  try { img = await createImageBitmap(f); } catch { throw new Error('Cette image ne peut pas être lue.'); }
  const r = Math.min(1, max / Math.max(img.width, img.height));
  const c = h('canvas', { width: Math.round(img.width * r), height: Math.round(img.height * r) });
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return new Promise((ok) => { c.toBlob(ok, 'image/webp', 0.9); });
}

// Les cinq visages d'un personnage : création en série, ou image par image.
function sectionExpressions(id, apres) {
  const zone = h('div', { class: 'expressions' });
  const note = h('p', { class: 'petit', role: 'status' });
  const dessiner = () => {
    const p = persoDe(id);
    zone.replaceChildren(...Object.entries(E.expressions).map(([k, nom]) => h('div', {},
      h('button', { type: 'button', class: 'case-visage', title: `Choisir une image : ${nom}`, onclick: () => choisirPhoto(`/persos/${id}/expression/${k}`, (x) => { remplacerPerso(x); dessiner(); }) },
        p.expressions[k] ? h('img', { src: `/images/${p.expressions[k]}`, alt: nom }) : ic('plus')),
      h('span', {}, nom),
      p.expressions[k] && btnIcone('croix', `Retirer : ${nom}`, essayer(async () => { const reste = { ...persoDe(id).expressions }; delete reste[k]; await modifierPerso(id, { expressions: reste }); dessiner(); })))));
  };
  const refaire = h('input', { type: 'checkbox' });
  let enCours = false;
  const go = btn('Créer les expressions', async () => {
    if (enCours) { await essayer(() => api('POST', `/persos/${id}/arreter`))(); return; }
    toutEnregistrer();
    enCours = true;
    go.textContent = 'Arrêter';
    let etape = '';
    try {
      const gratuit = /pollinations/.test(E.config.image.url) && !E.config.image.aCle;
      note.textContent = 'Préparation…';
      await new Promise((ok) => setTimeout(ok, 300)); // laisse s'enregistrer une apparence tout juste saisie
      await apiFlux(`/persos/${id}/expressions`, { refaire: refaire.checked }, (e) => {
        if (e.type === 'etape') { etape = `${e.nom} (${e.n} sur ${e.total})`; note.textContent = `${etape} en cours…${gratuit ? ' Comptez environ 45 secondes par image.' : ''}`; }
        if (e.type === 'attente') note.textContent = `${etape} : le service demande de patienter ${e.s} s.`;
        if (e.type === 'visage') { const p = persoDe(id); if (!p) return; if (e.cle) p.expressions[e.cle] = e.image; else p.avatar = e.image; dessiner(); apres(); }
        if (e.type === 'fin') note.textContent = e.total ? 'Ses expressions sont prêtes.' : 'Toutes les expressions existent déjà. Cochez la case pour les refaire.';
      });
    } catch (e) { note.textContent = `${e.message.replace(/[.]?$/, ".")} Ce qui est déjà fait est gardé.`; }
    enCours = false;
    go.textContent = 'Créer les expressions';
  });
  dessiner();
  return h('div', { class: 'champ' }, h('span', {}, 'Expressions'), zone,
    h('label', { class: 'case petit' }, refaire, 'Tout refaire, y compris le portrait normal, pour que les visages se ressemblent'),
    h('div', { class: 'rang' }, go, note),
    h('small', {}, 'Créées à partir de son apparence. Vous pouvez aussi toucher une case pour choisir votre propre image.'));
}

function creerPortrait(id, apres) {
  toutEnregistrer();
  const p = persoDe(id);
  const t = h('textarea', { rows: 5, value: (p.apparence || p.desc).slice(0, 600) });
  const note = h('p', { class: 'doux', role: 'status' });
  const go = btn('Créer le portrait', async () => {
    go.disabled = true;
    note.textContent = 'Portrait en cours…';
    try {
      await apiFlux(`/persos/${id}/portrait`, { prompt: t.value }, (e) => { if (e.type === 'attente') note.textContent = `Le service demande de patienter ${e.s} s. Le portrait arrive ensuite.`; });
      await rafraichir();
      if (location.hash === `#/perso/${id}`) apres();
      d.close();
    } catch (e) { note.textContent = e.message; go.disabled = false; }
  }, 'fort');
  const d = fenetre('Créer un portrait', h('div', {}, champ('Style', choixStyle()), champ('Ce que l’on voit', t), note), [btn('Fermer', () => d.close()), go]);
}

/* ---------- Page : réglages ---------- */

const SERVICES = {
  pollinations: { nom: 'Pollinations', note: 'Sans clé, environ une réponse toutes les 45 secondes.', cle: 'https://enter.pollinations.ai' },
  groq: { nom: 'Groq', note: 'Très rapide. Clé gratuite, avec des limites par minute et par jour.', cle: 'https://console.groq.com/keys' },
  google: { nom: 'Google Gemini', note: 'Clé gratuite, avec des limites par minute et par jour.', cle: 'https://aistudio.google.com/apikey' },
  openrouter: { nom: 'OpenRouter', note: 'Regroupe beaucoup de modèles, dont des gratuits limités par jour.', cle: 'https://openrouter.ai/keys' },
  venice: { nom: 'Venice', note: 'Payant à l’usage : quelques centimes pour des centaines de réponses. Modèles avec moins de restrictions pour la fiction entre adultes.', cle: 'https://venice.ai/settings/api' },
  custom: { nom: 'Autre adresse', note: 'Par exemple Ollama sur ce PC, ou tout service compatible OpenAI.' },
};
const SERVICES_IMAGE = {
  pollinations: { nom: 'Pollinations, gratuit, une image toutes les 45 s', image: { url: 'https://image.pollinations.ai/prompt/{prompt}?width={largeur}&height={hauteur}&seed={hasard}&model=flux&nologo=true', model: '' } },
  veniceFlux: { nom: 'Venice, Flux 3.1 rapide, environ 2 centimes par image', image: { url: 'https://api.venice.ai/api/v1/image/generate', model: 'flux-3-1-image-fast' } },
  venice: { nom: 'Venice SD35, environ 1 centime par image', image: { url: 'https://api.venice.ai/api/v1/image/generate', model: 'venice-sd35' } },
};
const THEMES = { fluide: 'Fluide', elegant: 'Élégant', velours: 'Velours', nuit: 'Nuit noire', foret: 'Forêt', jour: 'Jour' };
const TAILLES = { 16: 'Petite', 18: 'Normale', 21: 'Grande', 25: 'Très grande' };
// Petite vibration à l'arrivée d'une réponse, sur téléphone.
function vibrer() {
  if (!prefs.lire('vibration', true)) return;
  if (LOCAL) LOCAL.vibrer(); else navigator.vibrate?.(15);
}
// Ouvre la galerie du téléphone ou du PC et envoie la photo choisie.
function choisirPhoto(chemin, apres) {
  const i = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: essayer(async () => {
    const f = i.files[0];
    i.remove();
    if (f) await apres(await api('POST', chemin, await reduireImage(f, 1600)));
  }) });
  document.body.append(i);
  i.click();
}
const FONDS = { portrait: 'Portrait du personnage', uni: 'Uni', degrade: 'Dégradé', points: 'Petits points', lignes: 'Lignes fines', photo: 'Ma photo' };
function reglageFond() {
  const poser = (c) => { E.config = c; choix.value = c.fond.type; changer.hidden = c.fond.type !== 'photo'; };
  const photo = () => choisirPhoto('/fond', (c) => { poser(c); avis('Photo de fond enregistrée.'); });
  const choix = h('select', { onchange: essayer(async () => {
    if (choix.value === 'photo' && !E.config.fond.image) { choix.value = E.config.fond.type; photo(); return; }
    poser(await api('PATCH', '/config', { fond: { ...E.config.fond, type: choix.value } }));
  }) }, Object.entries(FONDS).map(([k, n]) => h('option', { value: k, selected: k === E.config.fond.type }, n)));
  const changer = btn('Changer la photo', photo);
  changer.hidden = E.config.fond.type !== 'photo';
  return h('div', {}, champ('Fond des discussions', choix), changer);
}
function appliquerApparence() {
  document.documentElement.dataset.theme = prefs.lire('theme', 'fluide');
  document.documentElement.dataset.presentation = prefs.lire('presentation', 'bulles');
  document.documentElement.style.setProperty('--taille', `${prefs.lire('taille', 18)}px`);
  document.querySelector('meta[name="theme-color"]').content = getComputedStyle(document.documentElement).getPropertyValue('--fond').trim();
  const fond = document.querySelector('meta[name="theme-color"]').content;
  LOCAL?.barres(parseInt(`ff${fond.length === 4 ? fond.slice(1).replace(/./g, '$&$&') : fond.slice(1)}`, 16) | 0, prefs.lire('theme', 'fluide') === 'jour');
}

const etatCopie = () => (E.sauvegarde.erreur ? `Dernière copie ratée : ${E.sauvegarde.erreur}`
  : E.sauvegarde.quand ? `Dernière copie : ${quand(E.sauvegarde.quand)}.` : 'La première copie se fera au prochain message.');

// Point de couleur devant chaque clé : vert, elle marche ; rouge, non ; orange, elle est bonne mais bloquée pour l'instant.
const ETATS_CLE = {
  ok: ['vert', 'fonctionne'], refusee: ['rouge', 'clé refusée'], absente: ['rouge', 'aucune clé enregistrée'], credit: ['rouge', 'plus de crédit'],
  limite: ['orange', 'limite atteinte, réessayez plus tard'], modele: ['orange', 'modèle ou adresse introuvable'], panne: ['orange', 'le service ne répond pas correctement'],
};
let CLES = { t: 0, liste: [], cours: null };
async function verifierCles(force) {
  if (CLES.cours && !force) return;
  if (force || Date.now() - CLES.t > 600000) { // au plus une vérification toutes les dix minutes
    const essai = api('POST', '/cles');
    CLES.cours = essai;
    dessinerCles();
    const liste = await essai.catch(() => null);
    if (CLES.cours !== essai) return; // une vérification plus récente a pris la suite
    CLES = { t: liste ? Date.now() : 0, liste: liste || [], cours: null };
  }
  dessinerCles();
}
function dessinerCles() {
  const zone = document.getElementById('cles');
  if (!zone) return;
  const ligne = (couleur, service, texte, detail) => h('li', { title: detail || null }, h('i', { class: `pastille ${couleur}` }), h('span', {}, h('strong', {}, nomService(service)), ` : ${texte}`));
  const services = [...new Set([E.config.preset, ...E.config.clesDe])];
  zone.replaceChildren(...services.map((s) => {
    if (CLES.cours) return ligne('attente', s, 'vérification…');
    const r = CLES.liste.find((x) => x.service === s);
    if (!r) return ligne('attente', s, 'pas encore vérifié');
    const [couleur, texte] = ETATS_CLE[r.etat] || ETATS_CLE.panne;
    return ligne(couleur, s, texte, r.detail);
  }));
}

function vueReglages() {
  const c = E.config;
  const maj = async (champs) => { E.config = await api('PATCH', '/config', champs); };
  const s = SERVICES[c.preset] || SERVICES.custom;
  const resultat = h('p', { role: 'status', style: 'margin-top:12px' });
  const modeles = h('datalist', { id: 'modeles' });
  const chargerModeles = async () => {
    const l = await api('GET', '/modeles');
    modeles.replaceChildren(...l.map((m) => h('option', { value: m })));
    return l;
  };
  const nombre = (k, titre, min, max, step = 1) => {
    const i = h('input', { type: 'number', min, max, step, value: c[k] });
    return champ(titre, lier(i, (v) => (v !== '' && i.checkValidity() ? maj({ [k]: Number(v) }) : avis(`${titre} : entre ${min} et ${max}.`))));
  };
  const cle = h('input', { type: 'password', autocomplete: 'off', spellcheck: 'false', placeholder: c.aCle ? 'Clé enregistrée. Collez-en une autre pour la remplacer.' : 'Collez votre clé ici' });
  const telephone = h('section', { class: 'bloc', id: 'telephone' });

  const page = h('main', { class: 'page etroite' },
    h('div', { class: 'tete' }, h('h1', {}, 'Réglages')),

    h('section', { class: 'bloc' }, h('h2', {}, 'Service d’IA'), h('p', { class: 'doux' }, 'Le moteur qui écrit les répliques. Chaque service garde sa propre clé.'),
      champ('Service', h('select', { onchange: essayer(async (e) => { toutEnregistrer(); await maj({ preset: e.target.value }); vueReglages(); verifierCles(true); }) },
        Object.keys(SERVICES).map((p) => h('option', { value: p, selected: p === c.preset }, SERVICES[p].nom + (c.clesDe.includes(p) ? ' (clé enregistrée)' : '')))), s.note),
      champ('Clé API', cle, E.telephone ? 'Elle reste dans l’application et n’est envoyée qu’à ce service.' : 'Elle reste dans config.json sur le PC et n’est envoyée qu’à ce service.'),
      h('div', { class: 'rang', style: 'margin-bottom:16px' },
        btn('Enregistrer la clé', essayer(async () => { if (!cle.value.trim()) return avis('Collez d’abord une clé.'); await maj({ key: cle.value.trim() }); vueReglages(); verifierCles(true); return avis('Clé enregistrée.'); }), 'fort'),
        s.cle && h('a', { class: 'btn', href: s.cle, target: '_blank', rel: 'noopener noreferrer' }, 'Obtenir une clé'),
        c.aCle && btn('Retirer la clé', essayer(async () => { await maj({ key: '' }); vueReglages(); verifierCles(true); }), 'nu')),
      h('div', { class: 'etats-cles' }, h('ul', { id: 'cles', 'aria-live': 'polite', 'aria-label': 'État des clés' }),
        btn('Revérifier', essayer(() => { toutEnregistrer(); return verifierCles(true); }), 'nu')),
      champ('Modèle', lier(h('input', { value: c.model, list: 'modeles', spellcheck: 'false' }), (model) => maj({ model })), 'Effacez le champ pour voir les modèles proposés.'), modeles,
      champ('Adresse', lier(h('input', { type: 'url', value: c.base, spellcheck: 'false' }), (base) => maj({ base }))),
      h('label', { class: 'case' }, h('input', { type: 'checkbox', checked: c.secours, onchange: essayer((e) => maj({ secours: e.target.checked })) }), 'Passer à un autre service quand celui-ci est limité'),
      h('p', { class: 'doux petit', style: 'margin-bottom:16px' }, 'Seuls les services dont vous avez enregistré la clé sont utilisés. La conversation leur est alors envoyée. Ajoutez deux ou trois clés gratuites pour ne presque plus attendre.'),
      h('div', { class: 'rang' }, btn('Trouver le plus rapide', async (e) => {
        const b = e.currentTarget;
        toutEnregistrer();
        b.disabled = true;
        resultat.textContent = 'Chaque service enregistré écrit deux phrases…';
        try {
          const r = (await api('POST', '/vitesse')).sort((x, y) => (x.erreur ? 1 : 0) - (y.erreur ? 1 : 0) || x.total - y.total);
          const s1 = (ms) => `${(ms / 1000).toFixed(1).replace('.', ',')} s`;
          resultat.replaceChildren(h('ul', { class: 'faits' }, r.map((x) => h('li', { style: 'align-items:center' },
            h('span', { class: 'pousse' }, `${nomService(x.service)} : ${x.erreur || `${s1(x.total)}, premiers mots en ${s1(x.premier)}`}`),
            !x.erreur && x.service !== E.config.preset && btn('Choisir', essayer(async () => { await maj({ preset: x.service }); vueReglages(); avis(`${nomService(x.service)} est maintenant utilisé.`); }))))));
        } catch (x) { resultat.textContent = x.message; }
        b.disabled = false;
      }), btn('Tester le service', async (e) => {
        const b = e.currentTarget;
        toutEnregistrer();
        b.disabled = true;
        resultat.textContent = 'Test en cours…';
        try { const r = await api('POST', '/tester'); resultat.textContent = `Ça marche, en ${(r.ms / 1000).toFixed(1).replace('.', ',')} s : « ${r.texte} »`; } catch (x) {
          resultat.textContent = x.message;
          const l = await chargerModeles().catch(() => []);
          if (l.length && !l.includes(E.config.model)) resultat.textContent += ` Le modèle « ${E.config.model} » n’est pas dans la liste du service : choisissez-en un autre dans Modèle.`;
        }
        b.disabled = false;
      })), resultat),

    h('section', { class: 'bloc' }, h('h2', {}, 'Vous'), h('p', { class: 'doux' }, 'Le rôle que vous tenez dans les histoires.'),
      champ('Nom', lier(h('input', { value: c.moi.nom }), (nom) => { E.config.moi.nom = nom; return maj({ moi: { ...E.config.moi, nom } }); })),
      champ('Description', lier(h('textarea', { rows: 3, value: c.moi.desc }), (desc) => { E.config.moi.desc = desc; return maj({ moi: { ...E.config.moi, desc } }); }))),

    sectionNuage(),
    telephone,
    E.telephone && sectionSynchro(c),

    h('section', { class: 'bloc' }, h('h2', {}, 'Apparence'), h('p', { class: 'doux' }, 'Propre à cet appareil.'),
      h('div', { class: 'grille' },
        champ('Thème', h('select', { onchange: (e) => { prefs.ecrire('theme', e.target.value); appliquerApparence(); } }, Object.entries(THEMES).map(([k, n]) => h('option', { value: k, selected: k === prefs.lire('theme', 'fluide') }, n)))),
        champ('Discussion', h('select', { onchange: (e) => { prefs.ecrire('presentation', e.target.value); appliquerApparence(); } }, [['bulles', 'Bulles'], ['theatre', 'Pièce de théâtre']].map(([k, n]) => h('option', { value: k, selected: k === prefs.lire('presentation', 'bulles') }, n)))),
        champ('Taille du texte', h('select', { onchange: (e) => { prefs.ecrire('taille', Number(e.target.value)); appliquerApparence(); } }, Object.entries(TAILLES).map(([k, n]) => h('option', { value: k, selected: Number(k) === prefs.lire('taille', 18) }, n))))),
      reglageFond(),
      h('label', { class: 'case' }, h('input', { type: 'checkbox', checked: prefs.lire('vibration', true), onchange: (e) => { prefs.ecrire('vibration', e.target.checked); vibrer(); } }), 'Vibration légère à l’arrivée d’une réponse'),
      h('label', { class: 'case' }, h('input', { type: 'checkbox', checked: prefs.lire('aventures', false), onchange: (e) => prefs.ecrire('aventures', e.target.checked) }), 'Proposer les aventures sur l’accueil'),
      h('label', { class: 'case' }, h('input', { type: 'checkbox', checked: prefs.lire('couleurs', true), onchange: (e) => prefs.ecrire('couleurs', e.target.checked) }), 'Discussion aux couleurs du personnage'),
      h('label', { class: 'case' }, h('input', { type: 'checkbox', checked: prefs.lire('reprise', !!LOCAL), onchange: (e) => prefs.ecrire('reprise', e.target.checked) }), 'Ouvrir directement la dernière discussion'),
      LOCAL && h('label', { class: 'case' }, h('input', { type: 'checkbox', checked: prefs.lire('notif', true), onchange: (e) => prefs.ecrire('notif', e.target.checked) }), 'Me prévenir quand une réponse arrive')),

    h('section', { class: 'bloc' }, h('h2', {}, 'Écriture et mémoire'), h('p', { class: 'doux' }, 'Les valeurs de départ conviennent dans la plupart des cas.'),
      champ('Style d’histoire', h('select', { onchange: essayer(async (e) => { await maj({ ambiance: e.target.value }); document.getElementById('role').hidden = e.target.value !== 'domination'; }) }, Object.entries(c.ambiances).map(([k, n]) => h('option', { value: k, selected: k === c.ambiance }, n))), 'Le ton de toutes les histoires. Chaque personnage peut avoir le sien, dans sa fiche.'),
      h('div', { id: 'role', hidden: c.ambiance !== 'domination' }, champ('Votre place dans le jeu', h('select', { onchange: essayer((e) => maj({ role: e.target.value })) }, Object.entries(c.roles).map(([k, n]) => h('option', { value: k, selected: k === c.role }, n))))),
      champ('Consigne générale', lier(h('textarea', { rows: 4, value: c.sys }), (sys) => maj({ sys })), 'Donnée à tous les personnages.'),
      champ('Nouvelle conversation', h('select', { onchange: essayer((e) => maj({ ouverture: e.target.value })) }, [['ia', 'L’IA plante le décor et parle en premier'], ['fiche', 'Première réplique de la fiche']].map(([k, n]) => h('option', { value: k, selected: k === c.ouverture }, n)))),
      champ('Émotion', h('select', { onchange: essayer((e) => maj({ emotion: e.target.value })) }, [['forte', 'Expressive'], ['mesuree', 'Retenue']].map(([k, n]) => h('option', { value: k, selected: k === c.emotion }, n)))),
      h('label', { class: 'case', style: 'margin-bottom:12px' }, h('input', { type: 'checkbox', checked: c.journee, onchange: essayer((e) => maj({ journee: e.target.checked })) }), 'Les personnages connaissent l’heure et vivent entre deux discussions'),
      champ('Longueur des réponses', h('select', { onchange: essayer((e) => maj({ longueur: e.target.value })) }, [['courte', 'Courte'], ['moyenne', 'Moyenne'], ['longue', 'Longue']].map(([k, n]) => h('option', { value: k, selected: k === c.longueur }, n)))),
      h('div', { class: 'grille' },
        nombre('temp', 'Fantaisie (0 à 2)', 0, 2, 0.1), nombre('max_tokens', 'Longueur maximale (tokens)', 16, 200000),
        nombre('thr', 'Résumer tous les (messages)', 2, 1000), nombre('win', 'Toujours garder les derniers (messages)', 1, 1000))),

    h('section', { class: 'bloc' }, h('h2', {}, 'Images'), h('p', { class: 'doux' }, 'Le service choisi applique ses propres règles de contenu.'),
      champ('Style', choixStyle()),
      h('details', { class: 'plus' }, h('summary', {}, 'Options de style'), choisirOptions()),
      h('label', { class: 'case' }, h('input', { type: 'checkbox', checked: c.image.auto, onchange: essayer((e) => maj({ image: { auto: e.target.checked } })) }), 'Illustrer automatiquement après chaque réponse'),
      h('div', { class: 'grille', style: 'margin-top:12px' }, [['largeur', 'Largeur'], ['hauteur', 'Hauteur']].map(([k, n]) => {
        const i = h('input', { type: 'number', min: 256, max: 1280, step: 8, value: c.image[k] });
        return champ(`${n} (256 à 1280)`, lier(i, (v) => (v >= 256 && v <= 1280 ? maj({ image: { [k]: Number(v) } }) : avis(`${n} : entre 256 et 1280.`))));
      })),
      champ('À éviter dans l’image', lier(h('textarea', { rows: 2, value: c.image.negatif }), (negatif) => maj({ image: { negatif } })), 'Pris en compte par Venice SD35. Flux et Pollinations l’ignorent.'),
      champ('Service', h('select', { onchange: essayer(async (e) => { if (!SERVICES_IMAGE[e.target.value]) return; await maj({ image: SERVICES_IMAGE[e.target.value].image }); vueReglages(); }) },
        Object.entries(SERVICES_IMAGE).map(([k, x]) => h('option', { value: k, selected: x.image.url === c.image.url && x.image.model === c.image.model }, x.nom)), h('option', { value: '', selected: !Object.values(SERVICES_IMAGE).some((x) => x.image.url === c.image.url && x.image.model === c.image.model) }, 'Autre adresse'))),
      champ('Adresse', lier(h('input', { value: c.image.url, spellcheck: 'false' }), (url) => maj({ image: { url } })), 'Une adresse contenant {prompt}, ou finissant par /image/generate (Venice) ou /images/generations.'),
      champ('Modèle', lier(h('input', { value: c.image.model, spellcheck: 'false' }), (model) => maj({ image: { model } }))),
      champ('Clé', lier(h('input', { type: 'password', autocomplete: 'off', placeholder: c.image.aCle ? 'Clé enregistrée' : 'Facultative' }), (key) => maj({ image: { key } })), 'Inutile si vous avez déjà enregistré la clé du même service plus haut.')),

    h('section', { class: 'bloc' }, h('h2', {}, 'Sauvegarde'), h('p', { class: 'doux' }, 'Une copie se fait toute seule après chaque message. Elle reste dans vos fichiers même si vous désinstallez Chat IA.'),
      h('p', { role: 'status', id: 'copie', style: 'margin-bottom:4px' }, etatCopie()),
      h('p', { class: 'doux petit', style: 'margin-bottom:12px;overflow-wrap:anywhere' }, `${E.local || E.telephone ? 'Dossier' : 'Dossier, sur le PC'} : ${E.sauvegarde.dossier}`),
      h('div', { class: 'rang' }, btn('Tout sauvegarder', async (e) => {
        const b = e.currentTarget;
        b.disabled = true;
        b.textContent = 'Sauvegarde en cours…';
        await essayer(async () => { const r = await api('POST', '/sauvegarder'); avis(`Sauvegardé : ${r.nom}`); await rafraichir(); document.getElementById('copie')?.replaceChildren(etatCopie()); })();
        b.disabled = false;
        b.textContent = 'Tout sauvegarder';
      }, 'fort'),
        E.telephone && btn('Ouvrir les fichiers', () => LOCAL.ouvrirDossier()),
        E.local && btn('Ouvrir le dossier', essayer(() => api('POST', '/ouvrir-sauvegardes'))),
        btn('Importer', () => importeur.click())),
      h('p', { class: 'doux petit', style: 'margin-top:8px' }, 'Personnages, souvenirs, conversations et images y sont, jamais vos clés. L’import ajoute sans rien remplacer, et accepte les exports de la première version.'),
      E.corbeille > 0 && h('div', { class: 'rang', style: 'margin-top:16px' }, h('p', { class: 'pousse' }, `Corbeille : ${E.corbeille} élément${E.corbeille > 1 ? 's' : ''}.`),
        btn('Vider la corbeille', async () => {
          if (!(await confirmer('Vider la corbeille ?', 'Les conversations et personnages supprimés auparavant seront effacés définitivement.', 'Vider'))) return;
          await essayer(async () => { await api('POST', '/corbeille/vider'); await rafraichir(); vueReglages(); avis('Corbeille vidée.'); })();
        }, 'danger', 'poubelle'))),
    h('section', { class: 'bloc' }, h('h2', {}, 'Version'), h('p', { class: 'doux' }, `Vous utilisez la version ${E.version}.`),
      bandeauMaj() || (peutMettreAJour() ? btn('Chercher une mise à jour', essayer(async (e) => {
        const b = e.currentTarget;
        b.disabled = true;
        try { await chercherMaj(true); } finally { b.disabled = false; }
        if (MAJ.disponible) { vueReglages(); document.querySelector('.bandeau')?.scrollIntoView({ block: 'center' }); } else avis('Vous avez déjà la dernière version.');
      })) : h('p', { class: 'doux' }, 'Les mises à jour s’installent depuis le PC.'))),
    E.local && h('div', {}, btn('Arrêter Chat IA', async () => {
      if (!(await confirmer('Arrêter Chat IA ?', 'Le téléphone ne pourra plus s’y connecter. Pour revenir, double-cliquez sur l’icône Chat IA.', 'Arrêter'))) return;
      await essayer(() => api('POST', '/quitter'))();
      afficher(h('main', { class: 'page' }, h('h1', {}, 'Chat IA est arrêté.'), h('p', {}, 'Vous pouvez fermer cette fenêtre.')));
    })));
  const importeur = h('input', { type: 'file', accept: '.json,application/json', hidden: true, onchange: essayer(async () => {
    const f = importeur.files[0];
    importeur.value = '';
    if (!f) return;
    const r = await api('POST', '/importer', f);
    await rafraichir();
    avis(`Importé : ${r.persos} personnage${r.persos > 1 ? 's' : ''}, ${r.chats} conversation${r.chats > 1 ? 's' : ''}.`);
  }) });
  page.append(importeur);
  afficherRacine('reglages', page);
  verifierCles();
  dessinerNuage();
  if (c.aCle || c.preset === 'pollinations') chargerModeles().catch(() => {}); // suggestions facultatives
  if (E.local) dessinerTelephone(telephone);
  else telephone.remove();
}

// Compte en ligne : les mêmes discussions partout, même loin du PC.
const LIENS_NUAGE = {
  coffre: 'https://github.com/new?name=chat-ia-donnees&visibility=private&description=Discussions+chiffr%C3%A9es+de+Chat+IA',
  cle: 'https://github.com/settings/personal-access-tokens/new?name=Chat+IA&description=Synchronisation+de+Chat+IA&expires_in=none&contents=write',
};
const sectionNuage = () => h('section', { class: 'bloc', id: 'nuage' }, h('h2', {}, 'Compte en ligne'));
const lienExterne = (url, texte) => h('a', { class: 'btn', href: url, target: '_blank', rel: 'noopener noreferrer' }, texte);
async function dessinerNuage() {
  const zone = document.getElementById('nuage');
  if (!zone) return;
  const n = await api('GET', '/nuage').catch(() => null);
  if (!n) return;
  const titre = h('h2', {}, 'Compte en ligne');
  const ici = E.local || E.telephone; // une page ouverte par le QR code ne fait que regarder
  if (n.actif) {
    const quand = n.derniere ? `à jour, vérifié à ${new Date(n.derniere).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}` : 'première synchronisation…';
    zone.replaceChildren(titre, h('p', { class: 'doux' }, 'Vos personnages et discussions sont les mêmes sur tous vos appareils connectés, où que vous soyez.'),
      h('div', { class: 'etats-cles' }, h('ul', { 'aria-live': 'polite' }, h('li', {}, h('i', { class: `pastille ${n.erreur ? 'rouge' : n.derniere ? 'vert' : 'attente'}` }), h('span', {}, h('strong', {}, n.depot), ` : ${n.erreur || quand}`)))),
      h('div', { class: 'rang' },
        btn('Synchroniser', async (e) => {
          const b = e.currentTarget;
          b.disabled = true;
          await essayer(async () => { avis(bilan(await api('POST', '/nuage/synchroniser'))); })();
          dessinerNuage();
        }, ici ? 'fort' : ''),
        ici && btn('Ajouter un appareil', essayer(async () => montrerCode((await api('GET', '/nuage/code')).code))),
        ici && btn('Déconnecter', essayer(async () => {
          if (!(await confirmer('Déconnecter cet appareil ?', 'Vos discussions restent sur cet appareil et dans le coffre, mais ne seront plus synchronisées ici.', 'Déconnecter'))) return;
          await api('DELETE', '/nuage');
          dessinerNuage();
        }), 'nu')));
    if (ici) zone.append(h('label', { class: 'case', style: 'margin-top:12px' }, h('input', { type: 'checkbox', checked: n.reglages, onchange: essayer((e) => api('PATCH', '/nuage', { reglages: e.target.checked })) }), 'Mêmes réglages d’IA et mêmes clés sur tous mes appareils'));
    return;
  }
  if (!ici) { zone.replaceChildren(titre, h('p', { class: 'doux' }, 'À activer depuis le PC ou l’application Android.')); return; }
  const saisie = h('input', { type: 'password', autocomplete: 'off', spellcheck: 'false', placeholder: 'github_pat_… ou chatia-…' });
  const note = h('p', { role: 'status', style: 'margin-top:12px' });
  const go = btn('Se connecter', async () => {
    // Adresse du PC (sans compte en ligne) : liaison par le Wi-Fi.
    if (E.telephone && /^http:\/\/[\d.]+:\d+\/\?jeton=/.test(saisie.value.trim())) {
      const u = new URL(saisie.value.trim());
      proposerLiaison(u.origin, u.searchParams.get('jeton'));
      return;
    }
    go.disabled = true;
    note.textContent = 'Connexion et première synchronisation…';
    try {
      const r = await api('POST', '/nuage', { saisie: saisie.value });
      await rafraichir();
      avis(`Connecté. ${bilan(r)}`);
      dessinerNuage();
    } catch (e) { note.textContent = e.message; go.disabled = false; }
  }, 'fort');
  zone.replaceChildren(titre, h('p', { class: 'doux' }, 'Les mêmes discussions sur le PC et le téléphone, même de loin et PC éteint. Elles sont rangées dans un coffre privé de votre compte GitHub, gratuit, et chiffrées : personne d’autre ne peut les lire.'),
    h('details', { class: 'plus', open: !E.telephone }, h('summary', {}, 'Premier appareil : créer le coffre'),
      h('p', {}, '1. Créez le coffre : sur la page qui s’ouvre, laissez « Private » et touchez « Create repository ».'),
      h('div', { class: 'rang', style: 'margin:8px 0 18px' }, lienExterne(LIENS_NUAGE.coffre, 'Créer le coffre')),
      h('p', {}, '2. Créez la clé : dans « Repository access », choisissez « Only select repositories » puis chat-ia-donnees. Touchez « Generate token » et copiez la clé affichée.'),
      h('div', { class: 'rang', style: 'margin:8px 0 18px' }, lienExterne(LIENS_NUAGE.cle, 'Créer la clé')),
      h('p', {}, '3. Collez la clé ci-dessous.')),
    h('p', { class: 'doux petit', style: 'margin-bottom:12px' }, 'Déjà connecté ailleurs ? Sur l’autre appareil : Réglages, Compte en ligne, « Ajouter un appareil », puis collez ici son code.'),
    champ('Clé GitHub ou code de liaison', saisie), go, note);
}
function montrerCode(code) {
  const d = fenetre('Ajouter un appareil', h('div', {},
    E.local && h('p', { style: 'margin-bottom:12px' }, 'Le plus simple, à la maison : dans Réglages, Téléphone, scannez le QR code, puis touchez « Relier l’application » et copiez le code dans l’appli. Sinon, envoyez-vous ce code :'),
    h('p', {}, 'Sur l’autre appareil, ouvrez Réglages, Compte en ligne, et collez ce code. Gardez-le aussi en lieu sûr : il permet de retrouver vos discussions si vous perdez vos appareils.'),
    h('pre', { class: 'code-liaison' }, code),
    h('p', { class: 'petit', style: 'color:var(--alerte)' }, 'Ce code ouvre toutes vos discussions. Ne le donnez à personne.')),
  [btn('Fermer', () => d.close()), btn('Copier le code', async () => { avis((await copier(code)) ? 'Code copié.' : 'Copie impossible : sélectionnez le code à la main.'); }, 'fort')]);
}

// Dans l'application Android : liaison et synchronisation avec le PC.
function sectionSynchro(c) {
  const lien = h('input', { placeholder: 'http://192.168.1.20:8787/?jeton=…', spellcheck: 'false' });
  return h('section', { class: 'bloc' }, h('h2', {}, 'Synchronisation avec le PC'),
    c.pc ? h('div', {}, h('p', { class: 'doux' }, `Relié à ${c.pc}. La synchronisation se fait seule quand les deux sont sur le même Wi-Fi.`),
      h('div', { class: 'rang' }, btn('Synchroniser', () => synchroniser(true), 'fort'), btn('Délier', essayer(async () => { await api('DELETE', '/lier'); await rafraichir(); vueReglages(); }), 'nu')))
      : h('div', {}, h('p', { class: 'doux' }, 'Sur le PC : Réglages, Téléphone. Scannez le code avec l’appareil photo, puis touchez « Relier l’application ». Ou collez l’adresse affichée sous le code.'),
        champ('Adresse', lien), btn('Relier', () => {
          try { const u = new URL(lien.value.trim()); proposerLiaison(u.origin, u.searchParams.get('jeton') || ''); } catch { avis('Cette adresse n’est pas complète.'); }
        }, 'fort')));
}
function proposerLiaison(url, jeton) {
  const cles = h('input', { type: 'checkbox', checked: true });
  const note = h('p', { class: 'doux', role: 'status', style: 'margin-top:12px' });
  const go = btn('Relier', async () => {
    go.disabled = true;
    note.textContent = 'Liaison et première synchronisation…';
    try {
      const r = await api('POST', '/lier', { url, jeton, cles: cles.checked });
      d.close();
      avis(`Relié. ${bilan(r)}`);
      await naviguer();
    } catch (e) { note.textContent = e.message; go.disabled = false; }
  }, 'fort');
  const d = fenetre('Relier à ce PC ?', h('div', {}, h('p', {}, `Vos personnages et conversations seront échangés avec ${url}. Acceptez seulement si vous venez de scanner le code de votre PC.`),
    h('label', { class: 'case', style: 'margin-top:12px' }, cles, 'Copier aussi les clés et réglages d’IA du PC'), note), [btn('Annuler', () => d.close()), go]);
}
const bilan = (r) => (r && r.recus + r.envoyes + r.supprimes + r.fusionnes ? `${r.recus} reçus, ${r.envoyes} envoyés.` : 'Tout était déjà à jour.');
let derniereSynchro = 0;
async function synchroniser(visible) {
  if (!LOCAL || !E?.config.pc || (!visible && Date.now() - derniereSynchro < 15000)) return;
  derniereSynchro = Date.now();
  try {
    const r = await api('POST', '/synchroniser');
    if (visible || r.recus) avis(`Synchronisé avec le PC. ${bilan(r)}`);
  } catch (e) { if (visible) avis(e.message); } // PC éteint ou absent : normal hors de la maison
}
function suivreLien() {
  const l = LOCAL?.lien();
  if (!l) return;
  const p = new URL(l.replace(/^chatia:\/\//, 'http://x/')).searchParams;
  if (/^http:\/\/[\d.]+:\d+$/.test(p.get('u') || '')) proposerLiaison(p.get('u'), p.get('j') || '');
}

const dessinerTelephone = essayer(async (zone, changement) => {
  const t = await (changement ? api('POST', '/telephone', changement) : api('GET', '/telephone'));
  const image = h('img', { class: 'qr', alt: 'QR code de connexion' });
  const adresse = h('p', { class: 'petit doux', style: 'overflow-wrap:anywhere' });
  const montrer = (l) => { image.src = `data:image/svg+xml,${encodeURIComponent(l.svg)}`; adresse.textContent = l.url; };
  zone.replaceChildren(...[h('h2', {}, 'Téléphone'), h('p', { class: 'doux' }, 'Ouvrez Chat IA sur votre téléphone. La page propose ensuite d’installer l’application Android, qui marche aussi sans le PC.'),
    h('label', { class: 'case' }, h('input', { type: 'checkbox', checked: t.actif, onchange: (e) => dessinerTelephone(zone, { actif: e.target.checked }) }), 'Autoriser la connexion du téléphone'),
    t.actif && !t.liens.length && h('p', {}, 'Ce PC n’est connecté à aucun réseau local. Connectez-le au Wi-Fi, puis rouvrez cette page.'),
    t.liens.length > 0 && h('div', {},
      h('p', {}, 'Avec l’appareil photo du téléphone, connecté au même Wi-Fi, scannez ce code. Gardez-le pour vous : il donne accès à vos conversations.'),
      image,
      t.liens.length > 1 && champ('Réseau', h('select', { onchange: (e) => montrer(t.liens[e.target.value]) }, t.liens.map((l, i) => h('option', { value: i }, l.nom))), 'Si le téléphone n’ouvre rien, essayez un autre réseau.'),
      adresse,
      h('p', { class: 'petit doux', style: 'margin:8px 0' }, 'Si Windows pose la question, autorisez Node.js sur les réseaux privés. Sur un Wi-Fi public, laissez cette option éteinte.'),
      btn('Déconnecter tous les téléphones', async () => {
        if (await confirmer('Déconnecter tous les téléphones ?', 'Un nouveau QR code remplacera celui-ci.', 'Déconnecter')) dessinerTelephone(zone, { renouveler: true });
      }))].filter(Boolean));
  if (t.liens.length) montrer(t.liens[0]);
});

/* ---------- Navigation ---------- */

let trajet = 0;
async function naviguer() {
  toutEnregistrer();
  Voix.taire();
  const moi = ++trajet;
  const [, page, id, sous] = location.hash.split('/');
  V = null;
  colorer();
  try {
    await rafraichir();
    if (moi !== trajet) return;
    // Tout est chargé avant la transition : l'écran ne reste jamais figé à attendre.
    const donnees = page === 'chat' ? await api('GET', `/chats/${id}`) : page === 'images' ? await api('GET', '/images') : null;
    if (moi !== trajet) return;
    const dessiner = async () => {
      if (moi !== trajet) return;
      if (page === 'chat') await vueChat(id, sous, donnees);
      else if (page === 'perso') vueFiche(id);
      else if (page === 'reglages') { vueReglages(); if (id) setTimeout(() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' }), 500); }
      else if (page === 'discussions') vueDiscussions();
      else if (page === 'images') vueImages(donnees);
      else if (page === 'libre') vueLibre();
      else vueAccueil();
    };
    // Transition fluide entre deux écrans, quand le navigateur la propose.
    if (!document.startViewTransition || document.hidden || !document.getElementById('app').children.length || matchMedia('(prefers-reduced-motion: reduce)').matches) await dessiner();
    else {
      const t = document.startViewTransition(dessiner);
      t.ready.catch(() => {}); // transition sautée : sans importance
      t.finished.catch(() => {});
      await t.updateCallbackDone;
    }
  } catch (e) {
    afficher(h('main', { class: 'page' }, h('h1', {}, 'Impossible d’ouvrir cette page'), h('p', { style: 'margin:12px 0 20px' }, e.message),
      h('div', { class: 'rang' }, btn('Réessayer', naviguer, 'fort'), h('a', { class: 'btn', href: '#/' }, 'Personnages'))));
  }
}
addEventListener('hashchange', naviguer);

// Changements venus d'ailleurs (téléphone, ligne de commande, résumé en arrière-plan).
let minuterieMaj;
function suivreChangements() {
  const recevoir = (e) => {
    if (e.type === 'nuage') {
      if (!e.reglages) { dessinerNuage(); return; }
      CLES.t = 0;
      avis('Réglages d’IA reçus de votre autre appareil.');
      rafraichir().then(() => { if (/^#\/reglages/.test(location.hash) && !document.activeElement?.matches('input, textarea, select') && !document.querySelector('dialog[open]')) vueReglages(); else dessinerNuage(); }).catch(() => {});
      return;
    }
    if (e.type === 'info') { if (V?.chat.id === e.chat && !V.occupe && e.texte) etat(e.texte); return; }
    clearTimeout(minuterieMaj);
    minuterieMaj = setTimeout(mettreAJour, 250);
  };
  if (LOCAL) LOCAL.ecouter(recevoir);
  else new EventSource('/api/evenements').onmessage = ({ data }) => recevoir(JSON.parse(data));
}
async function mettreAJour() {
  const moi = trajet;
  try {
    await rafraichir();
    if (moi !== trajet) return;
    const saisit = document.activeElement?.matches('input, textarea, select') || enAttente.size;
    if (V) {
      if (!V.occupe) await recharger();
      if (moi !== trajet || !V) return;
      document.querySelector('.lateral .chats')?.replaceWith(listeChats(E.chats, V.chat.id));
      const titre = E.chats.find((c) => c.id === V.chat.id)?.titre;
      if (titre && V.chat.persos.filter(persoDe).length !== 1) document.querySelector('.barre h3').textContent = titre;
      if (V.coulisses && !document.querySelector('.coulisses :focus') && !enAttente.size) {
        const y = document.querySelector('.coulisses')?.scrollTop;
        dessinerCoulisses();
        document.querySelector('.coulisses').scrollTop = y;
      }
    } else if (document.querySelector('dialog[open]') || saisit) return;
    else if (/^(#\/)?$/.test(location.hash)) vueAccueil();
    else if (location.hash === '#/discussions') vueDiscussions();
  } catch { /* le serveur est arrêté : la prochaine action le dira */ }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && E) mettreAJour(); });

appliquerApparence();
// Ouverture : conversation de la notification touchée, sinon la dernière discussion. Retour ramène à l'accueil.
async function demarrer() {
  if (/^(#\/)?$/.test(location.hash)) {
    const demandee = LOCAL?.aOuvrir();
    let id = demandee;
    if (!id && prefs.lire('reprise', !!LOCAL)) {
      await rafraichir().catch(() => {});
      id = E?.chats.find((c) => c.persos.some(persoDe))?.id;
    }
    if (id) history.pushState(null, '', `#/chat/${id}`);
  }
  await naviguer();
}
demarrer().then(() => { if (E?.avis && !prefs.lire('avisVu')) { prefs.ecrire('avisVu', true); avis(E.avis); } suivreChangements();
  chercherMaj().then(() => { if (MAJ.disponible && /^(#\/)?$/.test(location.hash) && !document.querySelector('dialog[open]')) vueAccueil(); })
    .catch(() => {}); // sans Internet : on réessaiera à la prochaine ouverture
  if (!LOCAL) return;
  suivreLien();
  synchroniser();
  LOCAL.quand('lien', suivreLien);
  LOCAL.quand('ouvrir', () => { const id = LOCAL.aOuvrir(); if (id) location.hash = `#/chat/${id}`; });
  LOCAL.quand('retour', () => synchroniser());
  setInterval(() => { if (!document.hidden && !V?.occupe) synchroniser(); }, 60000);
});
