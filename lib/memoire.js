'use strict';
// memoire.js : ce que le modèle reçoit à chaque tour, résumé, chronique et souvenirs automatiques.

const store = require('./store');
const { discuter } = require('./api');

const BLOC_MAX = 24_000; // caractères résumés par appel
const BRUT_MAX = 40_000; // au-delà, on résume sans attendre le nombre de messages prévu
const FAITS_MAX = 40; // souvenirs envoyés à chaque tour
const CHRONIQUE_MAX = 60; // phrases de la chronique envoyées
const A_VALIDER = ['identité', 'relation', 'promesse']; // souvenirs importants : l'utilisateur les confirme

/* ---------- Pertinence ---------- */

// « Élise » -> « elise » : comparaison sans accents, majuscules ni ponctuation.
const simplifier = (t) => t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const mots = (t) => new Set(simplifier(t).split(' ').filter((m) => m.length > 3));

// Entrées de l'univers utiles maintenant : les permanentes, et celles dont un
// mot-clé apparaît dans la scène ou les derniers messages.
function universActif(perso, recent) {
  const t = ` ${simplifier(recent)} `;
  return perso.lb.filter((e) => e.v.trim() && (e.toujours
    || (e.cles || e.k).split(',').map(simplifier).some((c) => c.length > 1 && t.includes(` ${c}`))));
}

// Tous les souvenirs s'il y en a peu. Sinon : les épinglés, puis ceux qui
// partagent des mots avec la conversation récente, puis les plus récents.
function souvenirsUtiles(perso, recent) {
  const faits = perso.facts.filter((f) => !f.attente);
  if (faits.length <= FAITS_MAX) return faits;
  const ici = mots(recent);
  const note = new Map(faits.map((f, i) => [
    f, (f.epingle ? 1000 : 0) + 3 * [...mots(f.t)].filter((m) => ici.has(m)).length + i / faits.length,
  ]));
  const gardes = new Set([...faits].sort((a, b) => note.get(b) - note.get(a)).slice(0, FAITS_MAX));
  return faits.filter((f) => gardes.has(f));
}

/* ---------- Marques ---------- */

// Le modèle termine ses répliques par des marques invisibles à l'écran :
// [[humeur: méfiante | relation: alliés]] et [[choix: a | b | c]].
const MARQUE = /\[\[\s*(?:humeur|relation|choix)\b[\s\S]*?\]\]/gi;

// Sépare le texte affiché des marques.
function lireMarques(texte) {
  const marques = { humeur: '', visage: '', relation: '', suites: [] };
  for (const [bloc] of texte.matchAll(MARQUE)) {
    const dedans = bloc.slice(2, -2).trim();
    if (/^choix\b/i.test(dedans)) {
      marques.suites = dedans.replace(/^choix\s*:?/i, '').split('|').map((t) => t.replace(/^\s*(?:\d+[.)]|-)\s*/, '').trim()).filter(Boolean).slice(0, 3);
    } else {
      for (const part of dedans.split('|')) {
        const [, k, v] = /^\s*(humeur|visage|relation)\s*:\s*(.+?)\s*$/i.exec(part) || [];
        if (k) marques[k.toLowerCase()] = v.replace(/[.*_"«»]/g, '').trim().toLowerCase();
      }
    }
  }
  const propre = texte.replace(MARQUE, '').replace(/\[\[\s*(?:humeur|relation|choix)\b[^\]]*$/i, '').trimEnd();
  return { propre, marques };
}

// Filtre le flux : retient ce qui commence par [[ jusqu'à savoir si c'est une marque.
function filtrerMarques(sortir) {
  let t = '';
  return {
    ajouter(morceau) {
      t += morceau;
      for (;;) {
        const i = t.indexOf('[[');
        if (i < 0) {
          const garde = t.endsWith('[') ? 1 : 0;
          if (t.length > garde) sortir(t.slice(0, t.length - garde));
          t = garde ? '[' : '';
          return;
        }
        if (i) { sortir(t.slice(0, i)); t = t.slice(i); }
        const f = t.indexOf(']]');
        if (f < 0 && t.length < 900) return;
        const bloc = f < 0 ? t : t.slice(0, f + 2);
        if (!bloc.match(MARQUE)) sortir(bloc);
        t = t.slice(bloc.length);
      }
    },
  };
}

/* ---------- Composition ---------- */

// Dans une session libre, l'utilisateur est celui qu'il a décrit, pas celui des réglages.
const pourMonde = (config, perso) => (perso?.libre ? { ...config, moi: { nom: perso.moi.nom || (perso.moi.desc ? '' : config.moi.nom), desc: perso.moi.desc || config.moi.desc } } : config);
const LIBRE = ' Session libre : ce que l’utilisateur écrit entre *astérisques* est vrai aussitôt (ce qu’il est, ce qu’il fait, ce qu’il veut ou refuse) et le monde s’y adapte sans discuter ni commenter. Hors astérisques, ce sont ses paroles. Le monde vit autour de lui : lieux, personnages qui parlent et agissent, conséquences.';

// Demandes durables trouvées entre astérisques : « je suis… », « je veux que… », « pas de… ».
// Une simple action (« j'ouvre la porte ») n'en est pas une.
function demandesDurables(texte) {
  return [...texte.matchAll(/\*([^*\n]{4,300})\*/g)].map(([, t]) => t.trim())
    .filter((t) => /^(je suis (un|une|le|la|l['’]|né|née)|je m['’]appelle|mon nom|je (veux|voudrais|souhaite) (que|qu['’]|un|une|des|du|de la|plus|moins)|je ne veux (pas|plus)|plus jamais|pas de|règle|dans ce monde|le monde)(?=[\s:]|$|['’\p{L}])/iu.test(t));
}

const nomMoi = (config) => config.moi.nom.trim() || 'Utilisateur';

const LONGUEURS = { courte: 'une à trois phrases', moyenne: 'un à trois paragraphes courts', longue: 'quatre à six paragraphes' };
const REGLE = 'Règle permanente : tout contenu sexuel ne concerne que des personnages adultes et fictifs, jamais un mineur ni une personne réelle.';
const abreger = (t, n) => { const s = t.replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n)}…` : s; };

const motsBruts = (t) => t.toLowerCase().match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) || [];

// Repère ce que le personnage répète : ses débuts de réplique et ses tournures récentes.
function repetitions(chat, perso) {
  const siennes = chat.msgs.filter((m) => m.role === 'assistant' && m.perso === perso.id).slice(-6).map((m) => motsBruts(m.content));
  const debuts = [...new Set(siennes.slice(-3).map((m) => m.slice(0, 4).join(' ')).filter(Boolean))];
  const vues = new Map(); // suite de 4 mots -> nombre de répliques où elle figure
  for (const m of siennes) {
    const ici = new Set();
    for (let i = 0; i + 4 <= m.length; i++) if (m.slice(i, i + 4).filter((x) => x.length > 3).length > 1) ici.add(m.slice(i, i + 4).join(' '));
    for (const s of ici) vues.set(s, (vues.get(s) || 0) + 1);
  }
  const tournures = [...vues].filter(([, n]) => n > 1).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([s]) => s);
  return { debuts, tournures };
}
const { ambianceDe, styleDe } = require('./ambiances');
const VIVACITE_SUITE = ' Varie les gestes, les débuts et le rythme. Ne reformule pas ce que je viens de dire, et ne finis pas toujours par une question.';
const VIVACITE = ' Fais avancer la scène : un fait nouveau, un détail concret ou une décision.';
const EMOTION = ' Tes émotions se voient : dans le corps, la voix, un geste, un silence, ce que tu n’arrives pas à dire. Elles ont une cause dans la scène, peuvent se contredire et laissent une trace dans la suite. Montre-les au lieu de les nommer, sans en faire trop.';

// Heure réelle et temps écoulé, pour que le personnage ait vécu entre deux échanges.
function composerMoment(chat, perso, maintenant = new Date()) {
  const h = maintenant.getHours();
  const periode = h < 5 ? 'la nuit' : h < 12 ? 'le matin' : h < 18 ? 'l’après-midi' : h < 22 ? 'le soir' : 'tard le soir';
  const jour = maintenant.toLocaleDateString('fr-FR', { weekday: 'long' });
  let texte = `Chez ton interlocuteur, c’est ${jour}, ${h} h, ${periode}. Sers-t’en seulement si cela convient à l’histoire et à ton époque.`;
  // Dernier échange avant le message auquel il répond ; à défaut, dans une autre conversation.
  const parle = chat.msgs.filter((m) => m.role !== 'image' && m.date);
  const avant = parle.at(-1)?.role === 'user' ? parle.at(-2) : parle.length ? null : store.lister('chats')
    .filter((c) => c.id !== chat.id && c.persos.includes(perso.id)).flatMap((c) => c.msgs.filter((m) => m.role !== 'image' && m.date).slice(-1)).sort((a, b) => b.date - a.date)[0];
  const heures = avant ? (maintenant - avant.date) / 3600_000 : 0;
  if (heures >= 3) {
    const jours = Math.round(heures / 24);
    texte += ` Votre dernier échange remonte à ${heures < 20 ? `${Math.round(heures)} heures` : jours <= 1 ? 'un jour' : `${jours} jours`}. Tu as vécu pendant ce temps : si la scène n’est pas restée en suspens au même instant, glisse une chose précise que tu as faite ou ressentie, en accord avec ta vie, et reste cohérent avec elle ensuite.`;
  }
  return texte;
}

function composerVariete(config, chat, perso) {
  const { debuts, tournures } = repetitions(chat, perso);
  const cites = (l) => l.map((t) => `« ${t} »`).join(', ');
  return (ambianceDe(config, perso).vivacite || VIVACITE) + VIVACITE_SUITE + (debuts.length > 1 ? ` Ne commence pas par ${cites(debuts)}.` : '') + (tournures.length ? ` N’emploie plus ces tournures déjà usées : ${cites(tournures)}.` : '');
}

// Ouverture par l'IA : elle invente la situation et parle la première.
const ETINCELLES = ['un imprévu vient d’arriver', 'un objet inattendu est posé entre vous', 'le temps presse', 'une vieille promesse refait surface', 'quelqu’un vient de partir en claquant la porte',
  'une panne vous bloque au même endroit', 'le personnage cache mal une bonne nouvelle', 'une erreur sur la personne', 'un service à demander', 'un silence gêné à rompre', 'un lieu où il ne devrait pas être', 'une découverte à partager'];
function consigneOuverture(chat, perso, config = store.chargerConfig()) {
  const ambiance = ambianceDe(config, perso);
  if (perso.narrateur && ambiance.style) return '(Ouvre l’histoire : quelques phrases d’ambiance, puis mets-moi face à un personnage qui me parle ou me regarde. Pas de décision à prendre, pas de choix proposés : seulement un moment à deux.)';
  if (perso.narrateur) return '(Ouvre l’aventure : plante le décor en quelques phrases, puis place-moi devant une première situation qui appelle une décision.)';
  const deja = store.lister('chats').filter((c) => c.id !== chat.id && c.persos.includes(perso.id)).slice(0, 4)
    .map((c) => c.msgs.find((m) => m.role === 'assistant')?.content).filter(Boolean).map((t) => abreger(t, 140));
  const idees = ambiance.etincelles || ETINCELLES;
  const etincelle = idees[Math.floor(Math.random() * idees.length)];
  return `(Ouvre la conversation. ${chat.scene.trim() ? 'Pars de la situation donnée.' : `Invente une situation précise qui te ressemble : un lieu, un moment, ce que tu es en train de faire. Idée de départ, à adapter ou à écarter : ${etincelle}.`}`
    + ' Décris-la en deux ou trois phrases, puis adresse-moi la parole en premier. Tiens compte de tes souvenirs de moi. Termine sur quelque chose qui me donne envie de répondre.'
    + `${deja.length ? ` Ne refais pas ces ouvertures : ${deja.map((t) => `« ${t} »`).join(' ')}` : ''})`;
}

// Rappel glissé à la fin du dernier message. Les modèles suivent mieux ce qu'ils
// viennent de lire : c'est ce qui garde le caractère et l'identité de l'utilisateur.
function composerRappel(config, chat, perso) {
  const qui = perso.narrateur
    ? 'Tu es le narrateur : tu décris le monde et joues tous les personnages rencontrés, jamais les décisions de l’utilisateur.'
    : `Tu es ${perso.name}. ${abreger(perso.desc, 260)}`;
  const moi = config.moi.nom.trim() || config.moi.desc.trim() ? ` Tu t’adresses à ${nomMoi(config)}. ${abreger(config.moi.desc, 200)}` : '';
  const marques = [
    !perso.narrateur && '[[humeur: un adjectif | visage: neutre, content, triste, fâché, troublé ou surpris | relation: un ou deux mots sur ton lien avec ton interlocuteur]]',
    chat.choix && '[[choix: suite courte 1 | suite courte 2 | suite courte 3]] (ce que l’utilisateur pourrait dire ou faire, à la première personne)',
  ].filter(Boolean);
  return `(Rappel hors histoire, à ne pas mentionner. ${qui}${moi} ${perso.libre ? LIBRE : ''} Longueur : ${LONGUEURS[config.longueur]}.${composerVariete(config, chat, perso)}${config.emotion === 'forte' ? EMOTION : ''}`
    + `${marques.length ? ` Termine toujours par : ${marques.join(' puis ')}` : ''})`;
}

// Ordre : sys, PERSONNAGE (et scène), UNIVERS, MÉMOIRE, CHRONIQUE, RÉSUMÉ. Les parties vides sont omises.
function composerSysteme(config, chat, perso, presents, recent) {
  const parties = [`${config.sys.trim()}\n${REGLE}`.trim()];
  const style = styleDe(config, perso);
  if (style) parties.push(style);
  const autres = presents.filter((p) => p.id !== perso.id);
  parties.push(`PERSONNAGE\nTu incarnes ${perso.name}.\n${perso.desc.trim()}`.trim());
  if (autres.length) {
    parties.push(`SCÈNE À PLUSIEURS\nAussi présents :\n${autres.map((p) => `- ${p.name} : ${p.desc.replace(/\s+/g, ' ').slice(0, 300)}`).join('\n')}\n`
      + `Tu parles et agis uniquement pour ${perso.name}. N'écris jamais les répliques des autres et ne commence pas par ton nom.`);
  }
  if (config.moi.nom.trim() || config.moi.desc.trim()) parties.push(`INTERLOCUTEUR\n${nomMoi(config)}. ${config.moi.desc.trim()}`.trim());
  if (chat.scene.trim()) parties.push(`SITUATION\n${chat.scene.trim()}`);
  const etat = chat.etats[perso.id];
  if (!perso.narrateur && (etat?.humeur || etat?.relation)) {
    parties.push(`ÉTAT ACTUEL\nHumeur : ${etat.humeur || 'neutre'}. Relation avec ${nomMoi(config)} : ${etat.relation || 'à construire'}. Ils évoluent par petites touches, selon ce qui se passe.`);
  }
  if (config.journee && !perso.narrateur) parties.push(`MOMENT\n${composerMoment(chat, perso)}`);
  const univers = universActif(perso, recent);
  if (univers.length) parties.push(`UNIVERS\n${univers.map((e) => `- ${e.k} : ${e.v}`).join('\n')}`);
  const faits = souvenirsUtiles(perso, recent);
  if (faits.length) parties.push(`MÉMOIRE\n${faits.map((f) => `- ${f.t}`).join('\n')}`);
  if (chat.chronique.length) parties.push(`CHRONIQUE, DEPUIS LE DÉBUT\n${chronique(chat).map((t) => `- ${t}`).join('\n')}`);
  if (chat.sum.trim()) parties.push(`RÉSUMÉ\n${chat.sum.trim()}`);
  return parties.filter(Boolean).join('\n\n');
}

// Le début et la fin de la chronique si elle devient très longue.
const chronique = (chat) => (chat.chronique.length <= CHRONIQUE_MAX ? chat.chronique
  : [...chat.chronique.slice(0, 15), '(…)', ...chat.chronique.slice(15 - CHRONIQUE_MAX)]);

// Premier message envoyé tel quel. Tout message sorti du contexte est donc
// forcément déjà dans le résumé : il n'y a pas de trou.
const debutContexte = (config, chat) => Math.max(0, Math.min(chat.vu, chat.msgs.length - config.win));

// Messages pour le modèle. `consigne` est une instruction ponctuelle, non enregistrée.
function composerMessages(reglages, chat, perso, presents, consigne = '') {
  const config = pourMonde(reglages, perso);
  const visibles = chat.msgs.slice(debutContexte(config, chat)).filter((m) => m.role !== 'image' && m.content);
  const recent = [chat.scene, ...visibles.slice(-6).map((m) => m.content)].join('\n');
  const noms = Object.fromEntries(presents.map((p) => [p.id, p.name]));
  const groupe = presents.length > 1;
  const tours = visibles.map((m) => {
    if (m.role === 'assistant' && (!groupe || m.perso === perso.id)) return { role: 'assistant', content: m.content };
    const qui = m.role === 'user' ? nomMoi(config) : noms[m.perso] || 'Quelqu’un';
    return { role: 'user', content: groupe ? `${qui} : ${m.content}` : m.content };
  });
  if (consigne || tours.at(-1)?.role !== 'user') {
    tours.push({ role: 'user', content: consigne || (tours.length ? '(La scène continue.)' : '(La scène commence.)') });
  }
  if (tours[0].role === 'assistant') tours.unshift({ role: 'user', content: '(La scène commence.)' });
  // Certains services refusent deux messages de suite du même auteur : on les réunit.
  const reunis = [];
  for (const t of tours) {
    if (reunis.at(-1)?.role === t.role) reunis.at(-1).content += `\n\n${t.content}`;
    else reunis.push({ ...t });
  }
  reunis.at(-1).content += `\n\n${composerRappel(config, chat, perso)}`;
  const remplacer = (t) => t.replace(/\{\{char\}\}/gi, () => perso.name).replace(/\{\{user\}\}/gi, () => nomMoi(config));
  return [{ role: 'system', content: remplacer(composerSysteme(config, chat, perso, presents, recent)) }, ...reunis];
}

/* ---------- Résumé et souvenirs automatiques ---------- */

// Un résumé est dû tous les `thr` messages sortis de la fenêtre des `win` derniers,
// ou plus tôt si les messages sont très longs.
function resumeDu(config, chat) {
  const sortis = chat.msgs.slice(chat.vu, Math.max(chat.vu, chat.msgs.length - config.win));
  return sortis.length >= config.thr || (sortis.length >= 4 && sortis.reduce((n, m) => n + m.content.length, 0) > BRUT_MAX);
}

function demandeResume(config, chat, presents, bloc) {
  const noms = Object.fromEntries(presents.map((p) => [p.id, p.name]));
  const faits = [...new Set(presents.flatMap((p) => p.facts.map((f) => f.t)))].slice(-80);
  return [
    {
      role: 'system',
      content: "Tu es l'archiviste d'une conversation. Tu ne joues aucun rôle et tu n'inventes rien. Tu réponds en français, uniquement dans le format demandé.",
    },
    {
      role: 'user',
      content: `RÉSUMÉ ACTUEL\n${chat.sum.trim() || '(aucun)'}\n\n`
        + `FAITS DÉJÀ CONNUS\n${faits.map((f) => `- ${f}`).join('\n') || '(aucun)'}\n\n`
        + `NOUVEAUX MESSAGES\n${bloc.filter((m) => m.role !== 'image').map((m) => `${m.role === 'user' ? nomMoi(config) : noms[m.perso] || 'Personnage'} : ${m.content}`).join('\n')}\n\n`
        + 'Écris un nouveau résumé qui fusionne le résumé actuel et les nouveaux messages, en 6 lignes maximum. '
        + 'Écris aussi un jalon : une phrase au passé sur ce qui s’est passé de plus important dans les nouveaux messages, avec les noms. '
        + 'Ajoute de 0 à 3 faits nouveaux et durables, absents des faits déjà connus. '
        + `Chaque fait commence par sa catégorie : ${store.CATEGORIES.map((c) => `[${c}]`).join(', ')}.\n\n`
        + 'Format exact :\nRÉSUMÉ:\n<6 lignes maximum>\nJALON: <une phrase>\nFAITS:\n- [catégorie] <fait>\n(ou « - aucun »)',
    },
  ];
}

// Analyse tolérante : accepte le gras, les titres Markdown et les accents manquants.
function analyserResume(reponse) {
  const ligneJalon = /^[\s#*_>-]*jalon[\s*_]*:[\s*_]*(.+)$/im;
  const sansPensee = reponse.replace(/<think>[\s\S]*?<\/think>/gi, '');
  const jalon = ligneJalon.exec(sansPensee)?.[1].trim() || '';
  const t = sansPensee.replace(ligneJalon, '');
  const debut = /^[\s#*_>]*r[ée]sum[ée][\s*_]*(?::[\s*_]*|$)/im.exec(t);
  if (!debut) return null;
  const suite = t.slice(debut.index + debut[0].length);
  const coupe = /^[\s#*_>]*faits?(?:\s+\p{L}+)?[\s*_]*(?::[\s*_]*|$)/imu.exec(suite);
  const lignes = (s) => s.split('\n').map((l) => l.trim()).filter(Boolean);
  const sum = lignes(coupe ? suite.slice(0, coupe.index) : suite).slice(0, 6).join('\n');
  if (!sum) return null;
  const faits = lignes(coupe ? suite.slice(coupe.index + coupe[0].length) : '')
    .map((l) => l.replace(/^(?:[-*•–]+|\d+[.)])\s*/, '').trim())
    .map((l) => {
      const c = /^[*_]*\[([^\]]+)\][*_]*\s*:?\s*(.*)$/.exec(l);
      const cat = c && store.CATEGORIES.find((x) => simplifier(x) === simplifier(c[1]));
      return { t: c ? c[2] : l, cat: cat || 'autre' };
    })
    .filter((f) => f.t && !/^\(?(aucun|néant|rien|n\/a)\b/i.test(f.t))
    .slice(0, 3);
  return { sum, faits, jalon };
}

// Deux faits presque identiques (mots communs à 80 %) ne sont gardés qu'une fois.
function dejaConnu(faits, t) {
  const a = mots(t);
  return faits.some((f) => {
    if (simplifier(f.t) === simplifier(t)) return true;
    const b = mots(f.t);
    const communs = [...a].filter((m) => b.has(m)).length;
    return a.size > 2 && communs / new Set([...a, ...b]).size >= 0.8;
  });
}

// Résume les messages en attente. `tout` inclut aussi les plus récents (demande manuelle).
// La conversation n'est modifiée qu'en cas de succès complet.
async function resumer(reglages, chatId, { tout = false, signal, surAttente } = {}) {
  const chat = store.lire('chats', chatId);
  if (!chat) throw new Error('Cette conversation n’existe plus.');
  const presents = chat.persos.map((id) => store.lire('persos', id)).filter(Boolean);
  const config = pourMonde(reglages, presents.find((p) => p.libre));
  const bloc = [];
  let taille = 0;
  for (const m of chat.msgs.slice(chat.vu, tout ? undefined : Math.max(chat.vu, chat.msgs.length - config.win))) {
    taille += m.content.length;
    if (bloc.length && taille > BLOC_MAX) break;
    bloc.push(m);
  }
  if (!bloc.length) return { nouveaux: [], rien: true };
  const { texte } = await discuter({
    config,
    messages: demandeResume(config, chat, presents, bloc),
    temperature: 0.3,
    maxTokens: Math.max(config.max_tokens, 1200),
    signal,
    surAttente,
  });
  const r = analyserResume(texte);
  if (!r) throw new Error('le modèle n’a pas respecté le format du résumé.');
  store.modifier('chats', chatId, (c) => {
    // La conversation a pu changer pendant l'appel : on se repère au dernier message résumé.
    const fin = c.msgs.findIndex((m) => m.id === bloc.at(-1).id);
    if (fin < 0) throw new Error('la conversation a changé pendant le résumé.');
    if (c.sum === chat.sum) c.sum = r.sum; // une correction faite entre-temps est conservée
    c.vu = Math.max(c.vu, fin + 1);
    if (r.jalon) c.chronique.push(r.jalon);
  });
  const nouveaux = [];
  let aValider = 0;
  for (const p of presents) {
    if (!store.lire('persos', p.id)) continue;
    store.modifier('persos', p.id, (x) => {
      for (const f of r.faits) {
        if (dejaConnu(x.facts, f.t)) continue;
        const attente = A_VALIDER.includes(f.cat);
        x.facts.push(store.normaliserFait({ ...f, attente }));
        if (nouveaux.includes(f.t)) continue;
        nouveaux.push(f.t);
        if (attente) aValider++;
      }
    });
  }
  return { nouveaux, aValider };
}

module.exports = { demandesDurables, dejaConnu, composerMoment, consigneOuverture, repetitions, nomMoi, lireMarques, filtrerMarques, composerMessages, debutContexte, resumeDu, resumer, analyserResume, simplifier, universActif, souvenirsUtiles };
