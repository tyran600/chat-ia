'use strict';
// routes.js : l'API de l'application, commune au PC (serveur.js) et au téléphone (mobile/pont.js).
// Chaque route : [méthode, chemin, action(ctx), options]. ctx = { id, id2, corps, params, qui, signal, emettre }.
// Options : flux (progression envoyée étape par étape), local (réservé au PC), octets (corps binaire).

const store = require('./store');
const moteur = require('./moteur');
const memoire = require('./memoire');
const mondes = require('./mondes');
const { EXPRESSIONS } = require('./expressions');
const synchro = require('./synchro');
const maj = require('./maj');
const { VERSION } = require('./version');
const { discuter, listerModeles, chronometrer, verifierCles, typeImage } = require('./api');

// hote = { diffuser(evenement), avis(), sauvegarde, telephone: bool, routes: [routes propres à cet appareil] }
const { CHAMPS_IA } = require('./nuage');
const { AMBIANCES, ROLES } = require('./ambiances');
const nomsDe = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v.nom]));

function creerAPI(hote) {
  const { diffuser } = hote;
  // Générations en cours.

  const travaux = new Map(); // conversation -> AbortController
  const resumes = new Set(); // conversations en cours de résumé
  const reprises = new Map(); // conversation -> nombre de messages avant un nouvel essai de résumé

  // Résumé en arrière-plan : on peut continuer à écrire pendant ce temps.
  async function resumerSiBesoin(chatId) {
    const config = store.chargerConfig();
    const chat = store.lire('chats', chatId);
    if (!chat || resumes.has(chatId) || !memoire.resumeDu(config, chat) || chat.msgs.length < (reprises.get(chatId) || 0)) return;
    resumes.add(chatId);
    try {
      const { nouveaux, aValider } = await memoire.resumer(config, chatId);
      reprises.delete(chatId);
      diffuser({ type: 'info', chat: chatId, texte: aValider ? '' : nouveaux.length ? `Nouveau souvenir : ${nouveaux.join(' / ')}` : 'Résumé mis à jour.' });
    } catch (e) {
      reprises.set(chatId, chat.msgs.length + 4);
      diffuser({ type: 'info', chat: chatId, texte: `Résumé reporté : ${e.message}` });
    } finally {
      resumes.delete(chatId);
    }
  }

  // Illustration automatique, si elle est cochée. Une seule à la fois ; un échec n'interrompt rien.
  const illustrations = new Set();
  async function illustrerSeul(chatId) {
    if (!store.chargerConfig().image.auto || illustrations.has(chatId)) return;
    illustrations.add(chatId);
    diffuser({ type: 'info', chat: chatId, texte: 'Image en cours…' });
    try {
      await moteur.illustrer({ chatId, genre: 'scene' });
      diffuser({ type: 'info', chat: chatId, texte: 'Image ajoutée.' });
    } catch (e) {
      diffuser({ type: 'info', chat: chatId, texte: `Image abandonnée : ${e.message}` });
    } finally {
      illustrations.delete(chatId);
    }
  }

  // L'interface ne reçoit jamais les clés : elle sait seulement si elles existent.
  function configPublique() {
    const { key, profils, jeton, image, pc, nuage, ...c } = store.chargerConfig();
    return {
      ...c, aCle: !!key, image: { ...image, key: undefined, aCle: !!image.key }, catalogue: store.CATALOGUE, ambiances: nomsDe(AMBIANCES), roles: nomsDe(ROLES), styleImages: store.STYLES,
      pc: pc.url, nuage: !!nuage.jeton, styles: Object.keys(store.STYLES),
      presets: Object.keys(store.PRESETS), clesDe: [...Object.keys(profils).filter((p) => profils[p].key), ...(key ? [c.preset] : [])],
    };
  }

  const apercu = (c) => {
    const dernier = c.msgs.findLast((m) => m.role !== 'image');
    return { id: c.id, titre: store.titreDe(c), persos: c.persos, maj: c.maj, nb: c.msgs.length, choix: c.choix, dernier: dernier ? dernier.content.replace(/[*_]/g, '').slice(0, 140) : '' };
  };
  const piocher = (o, champs) => Object.fromEntries(champs.filter((k) => o && k in o).map((k) => [k, o[k]]));

  const ROUTES = [
    ['GET', '/api/etat', ({ qui }) => ({
      persos: store.lister('persos'), chats: store.lister('chats').map(apercu), config: configPublique(),
      categories: store.CATEGORIES, expressions: Object.fromEntries(Object.entries(EXPRESSIONS).map(([k, e]) => [k, e.nom])), local: qui === 'local', telephone: !!hote.telephone, version: VERSION, sauvegarde: hote.sauvegarde.etat(), corbeille: store.enCorbeille().length, avis: hote.avis(),
    })],
    ['GET', '/api/maj', async ({ params }) => { const { infos, ...r } = await maj.chercher(params.get('force') === '1'); return r; }],
    ['GET', '/api/recherche', ({ params }) => moteur.rechercher(params.get('q') || '')],

    ['POST', '/api/persos', ({ corps }) => store.creer('persos', corps)],
    ['PATCH', '/api/persos/:id', ({ id, corps }) => {
      store.modifier('persos', id, (p) => { Object.assign(p, piocher(corps, ['name', 'desc', 'apparence', 'moi', 'narrateur', 'favori', 'ambiance', 'accueil', 'couleur', 'voix', 'lb', 'avatar', 'expressions'])); });
      return store.lire('persos', id);
    }],
    // Définitif. Avec ?chats=1, efface aussi les conversations où il était seul avec l'utilisateur.
    ['DELETE', '/api/persos/:id', ({ id, params }) => {
      if (params.get('chats') === '1') {
        for (const c of store.lister('chats').filter((x) => x.persos.length === 1 && x.persos[0] === id)) {
          travaux.get(c.id)?.abort();
          store.effacer('chats', c.id);
        }
      }
      store.effacer('persos', id);
    }],
    ['POST', '/api/corbeille/vider', () => store.viderCorbeille()],
    ['POST', '/api/persos/:id/faits', ({ id, corps }) => {
      // Opérations fait par fait : un souvenir ajouté au même moment par l'IA n'est pas perdu.
      store.modifier('persos', id, (p) => {
        const i = p.facts.findIndex((f) => f.id === corps.fait?.id);
        if (corps.op === 'supprimer') { if (i >= 0) p.facts.splice(i, 1); } else if (i >= 0) Object.assign(p.facts[i], piocher(corps.fait, ['t', 'cat', 'epingle', 'attente']));
        else p.facts.push(store.normaliserFait(corps.fait));
      });
      return store.lire('persos', id);
    }],
    ['POST', '/api/persos/:id/avatar', ({ id, corps }) => {
      const type = typeImage(corps);
      if (!type) throw new Error('Format d’image non reconnu (PNG, JPEG, WebP ou GIF).');
      const avatar = store.ajouterImage({ octets: corps, type });
      store.modifier('persos', id, (p) => { p.avatar = avatar; });
      return store.lire('persos', id);
    }, { octets: true }],
    ['POST', '/api/persos/:id/expression/:id2', ({ id, id2, corps }) => {
      const type = typeImage(corps);
      if (!type || !Object.hasOwn(EXPRESSIONS, id2)) throw new Error('Format d’image non reconnu (PNG, JPEG, WebP ou GIF).');
      const nom = store.ajouterImage({ octets: corps, type });
      store.modifier('persos', id, (p) => { p.expressions[id2] = nom; });
      return store.lire('persos', id);
    }, { octets: true }],
    ['POST', '/api/persos/:id/expressions', async ({ id, corps, signal, emettre }) => {
      emettre('fin', await moteur.creerExpressions({ persoId: id, prompt: String(corps.prompt || ''), refaire: corps.refaire === true, signal, emettre }));
    }, { flux: true }],
    ['POST', '/api/persos/:id/arreter', ({ id }) => { travaux.get(id)?.abort(); }],
    ['POST', '/api/persos/:id/portrait', async ({ id, corps, signal, emettre }) => {
      emettre('fin', await moteur.portrait({ persoId: id, prompt: String(corps.prompt || ''), signal, emettre }));
    }, { flux: true }],

    // Session libre : invente un monde, puis renvoie sa conversation.
    ['POST', '/api/mondes', async ({ corps, signal, emettre }) => {
      emettre('fin', await mondes.creerMonde({ texte: corps.texte, ambiance: corps.ambiance, signal, emettre }));
    }, { flux: true }],
    ['POST', '/api/mondes/arreter', () => { travaux.get(undefined)?.abort(); }],
    ['POST', '/api/chats', ({ corps }) => moteur.creerChat(Array.isArray(corps.persos) ? corps.persos : [], piocher(corps, ['titre', 'scene', 'choix']), corps.ia === true)],
    ['GET', '/api/chats/:id', ({ id }) => ({ ...moteur.lireChat(id), occupe: travaux.has(id) })],
    ['PATCH', '/api/chats/:id', ({ id, corps }) => {
      store.modifier('chats', id, (c) => { Object.assign(c, piocher(corps, ['titre', 'scene', 'sum', 'persos', 'choix', 'suites', 'decor', 'chronique'])); });
      return store.lire('chats', id);
    }],
    ['DELETE', '/api/chats/:id', ({ id }) => { travaux.get(id)?.abort(); store.supprimer('chats', id); }],
    ['POST', '/api/chats/:id/generer', async ({ id, corps, signal, emettre }) => {
      await moteur.generer({ chatId: id, persoId: corps.perso, mode: corps.mode, msgId: corps.msg, texte: String(corps.texte || ''), signal, emettre });
      setTimeout(() => { resumerSiBesoin(id); illustrerSeul(id); }, 0); // en arrière-plan, une fois la réponse terminée
    }, { flux: true }],
    ['POST', '/api/chats/:id/image', async ({ id, corps, signal, emettre }) => {
      emettre('fin', await moteur.illustrer({ chatId: id, genre: corps.genre, prompt: String(corps.prompt || ''), signal, emettre }));
    }, { flux: true }],
    // Photo de fond, pour toutes les discussions ou pour une seule.
    ['POST', '/api/fond', ({ corps }) => {
      const type = typeImage(corps);
      if (!type) throw new Error('Format d’image non reconnu.');
      const c = store.chargerConfig();
      if (c.fond.image) store.retirerImage(c.fond.image);
      c.fond = { v: 2, type: 'photo', image: store.ajouterImage({ octets: corps, type }) };
      store.sauverConfig(c);
      return configPublique();
    }, { octets: true }],
    ['POST', '/api/chats/:id/fond', ({ id, corps }) => {
      const type = typeImage(corps);
      if (!type) throw new Error('Format d’image non reconnu.');
      const decor = store.ajouterImage({ octets: corps, type });
      store.modifier('chats', id, (c) => { c.decor = decor; });
      return { decor };
    }, { octets: true }],
    // Toutes les images des discussions, les plus récentes d'abord.
    ['GET', '/api/images', () => store.lister('chats').flatMap((c) => c.msgs.filter((m) => m.role === 'image' && m.image)
      .map((m) => ({ id: m.id, role: 'image', image: m.image, content: m.content, date: m.date, chat: c.id, titre: store.titreDe(c) }))).sort((a, b) => b.date - a.date)],
    ['POST', '/api/chats/:id/stop', ({ id }) => { travaux.get(id)?.abort(); }],
    ['POST', '/api/chats/:id/resumer', async ({ id }) => {
      if (resumes.has(id)) throw new Error('Un résumé est déjà en cours.');
      resumes.add(id);
      try { return await memoire.resumer(store.chargerConfig(), id, { tout: true }); } finally { resumes.delete(id); }
    }],
    ['GET', '/api/chats/:id/contexte', ({ id, params }) => {
      const chat = moteur.lireChat(id);
      const presents = moteur.presentsDe(chat);
      const perso = presents.find((p) => p.id === params.get('perso')) || presents[0];
      if (!perso) throw new Error('Aucun personnage dans cette conversation.');
      return memoire.composerMessages(store.chargerConfig(), chat, perso, presents);
    }],
    ['GET', '/api/chats/:id/markdown', ({ id }) => ({ fichier: `conversation-${id}.md`, type: 'text/markdown', contenu: store.enMarkdown(moteur.lireChat(id), store.chargerConfig()) })],
    ['PATCH', '/api/chats/:id/messages/:id2', ({ id, id2, corps }) => moteur.modifierMessage(id, id2, corps)],
    ['DELETE', '/api/chats/:id/messages/:id2', ({ id, id2 }) => moteur.supprimerMessage(id, id2)],
    ['POST', '/api/chats/:id/restaurer', ({ id, corps }) => moteur.restaurerMessage(id, corps)],
    ['POST', '/api/chats/:id/brancher', ({ id, corps }) => moteur.brancher(id, corps.msg)],

    ['PATCH', '/api/config', ({ corps }) => {
      let c = store.chargerConfig();
      if (corps.preset && corps.preset !== c.preset) c = store.changerPreset(c, corps.preset);
      Object.assign(c, piocher(corps, ['base', 'model', 'key', 'sys', 'temp', 'thr', 'win', 'max_tokens', 'moi', 'secours', 'longueur', 'ouverture', 'emotion', 'ambiance', 'role', 'journee', 'fond']));
      if (corps.image) Object.assign(c.image, piocher(corps.image, ['url', 'model', 'key', 'style', 'largeur', 'hauteur', 'negatif', 'libre', 'options', 'auto']));
      if (CHAMPS_IA.some((k) => k in corps)) c.iaMaj = Date.now();
      store.sauverConfig(store.normaliserConfig(c));
      return configPublique();
    }],
    ['GET', '/api/modeles', () => listerModeles(store.chargerConfig())],
    ['POST', '/api/tester', async () => {
      const debut = Date.now();
      const config = { ...store.chargerConfig(), secours: false };
      const r = await discuter({ config, messages: [{ role: 'user', content: 'Dis bonjour en trois mots.' }] });
      return { texte: r.texte.slice(0, 200), ms: Date.now() - debut };
    }],

    ['POST', '/api/cles', () => verifierCles(store.chargerConfig())],
    ['POST', '/api/vitesse', () => chronometrer(store.chargerConfig())],

    ['GET', '/api/sauvegarde', () => ({ fichier: `chat-ia-${store.horodatage().slice(0, 10)}.json`, type: 'application/json', contenu: JSON.stringify(store.sauvegarde()) })],
    ['POST', '/api/sauvegarder', () => hote.sauvegarde.complete()],
    ['POST', '/api/importer', ({ corps }) => store.importer(corps)],

    ...(hote.routes || []),
  ];

  function trouver(methode, chemin) {
    const morceaux = chemin.split('/');
    for (const [m, motif, action, options = {}] of ROUTES) {
      const parts = motif.split('/');
      if (m !== methode || parts.length !== morceaux.length) continue;
      const ids = {};
      if (parts.every((p, i) => (p.startsWith(':') ? (ids[p.slice(1)] = morceaux[i]) : p === morceaux[i]))) return { action, ids, ...options };
    }
    return null;
  }

  // Lance une route à progression. Une seule génération à la fois par conversation.
  function reserver(route) {
    const cle = route.ids.id;
    if (travaux.has(cle)) throw Object.assign(new Error('Une réponse est déjà en cours.'), { statut: 409 });
    const ctrl = new AbortController();
    travaux.set(cle, ctrl);
    return async (ctx, emettre) => {
      try {
        await route.action({ ...route.ids, ...ctx, signal: ctrl.signal, emettre });
      } catch (e) {
        emettre('erreur', { message: e.message, annule: !!e.annule });
      } finally {
        travaux.delete(cle);
      }
    };
  }
  return { trouver, reserver, occupe: () => travaux.size > 0 || resumes.size > 0 || illustrations.size > 0 };
}

module.exports = { creerAPI };
