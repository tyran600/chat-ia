'use strict';
// mondes.js : session libre. À partir de ce que l'utilisateur écrit entre *astérisques*
// (ce qu'il est, ce qu'il veut), le modèle invente un monde, puis le fait vivre.

const store = require('./store');
const moteur = require('./moteur');
const { discuter } = require('./api');
const { AMBIANCES, ambianceDe } = require('./ambiances');

const DEMANDE = `Tu crées un monde pour une histoire interactive, à partir des envies de l'utilisateur.
Ce qu'il écrit entre *astérisques* fait loi : ce qu'il est, ce qu'il veut, ce qu'il ne veut pas. N'en contredis et n'en oublie rien. Invente le reste : précis, cohérent, surprenant, jamais générique.
Chaque personnage est un adulte, avec un désir et un secret.

Réponds en français, uniquement dans ce format :
NOM: <nom du monde, 1 à 4 mots>
MON NOM: <nom de l'utilisateur s'il l'a donné, sinon rien>
MOI: <qui est l'utilisateur dans ce monde, 1 à 3 phrases>
MONDE: <époque, lieu, ambiance, ce qui le menace ou le fait tenir, 4 à 6 phrases>
RÈGLES: <ce qui est possible ou interdit, dont les refus de l'utilisateur, 2 à 4 phrases>
LIEUX:
- <nom> : <une phrase>
(3 à 5 lieux)
PERSONNAGES:
- <nom> : <âge, rôle, désir, secret, façon de parler>
(3 à 5 personnages)
DÉPART: <la situation où tout commence, avec l'utilisateur dedans, 2 phrases>`;

const TITRES = { nom: 'nom', 'mon nom': 'monNom', moi: 'moi', monde: 'monde', regles: 'regles', lieux: 'lieux', personnages: 'personnages', depart: 'depart' };

// Lecture tolérante : gras, titres Markdown, accents ou majuscules manquants.
function lireMonde(reponse) {
  const m = { nom: '', monNom: '', moi: '', monde: '', regles: '', lieux: '', personnages: '', depart: '' };
  let ici = null;
  for (const ligne of reponse.replace(/<think>[\s\S]*?<\/think>/gi, '').split('\n')) {
    const t = /^[\s#*_>]*(mon nom|nom|moi|monde|r[èe]gles|lieux|personnages|d[ée]part)[\s*_]*:[\s*_]*(.*)$/i.exec(ligne);
    if (t) {
      ici = TITRES[t[1].toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')];
      m[ici] = t[2].trim();
    } else if (ici && ligne.trim()) m[ici] += `\n${ligne.trim()}`;
  }
  for (const k of Object.keys(m)) m[k] = m[k].trim();
  m.nom = m.nom.replace(/[*_"«»]/g, '').split('\n')[0].trim().slice(0, 60);
  m.monNom = m.monNom.replace(/[*_"«»<>]/g, '').split('\n')[0].trim();
  if (/^(rien|aucun|inconnu|non|-|\(|n\/a)/i.test(m.monNom) || m.monNom.length > 40) m.monNom = '';
  return m;
}

// « - Nom : description » -> entrée de l'univers, rappelée quand son nom est cité.
function enEntrees(texte, prefixe) {
  return texte.split('\n').map((l) => /^[-*•–\d.)\s]*[*_]*([^:*_]{2,60}?)[*_]*\s*:[\s*_]*(.+)$/.exec(l)).filter(Boolean).slice(0, 8)
    .map(([, k, v]) => {
      const mots = k.split(/[\s’']+/).filter((x) => x.length > 2 && /^[A-ZÀ-Ý]/.test(x) && !/^(les|des|une|aux|sur|dit|dite)$/i.test(x));
      return { k: `${prefixe} : ${k.trim()}`, v: v.trim(), cles: [...new Set([k.trim(), ...mots])].join(', '), toujours: false };
    });
}

// Crée le monde et sa première conversation. En cas de réponse inexploitable, le texte de
// l'utilisateur sert tel quel : la session démarre quand même.
async function creerMonde({ texte, ambiance = '', signal, emettre = () => {} }) {
  const envies = String(texte || '').trim();
  if (!envies) throw new Error('Écrivez d’abord ce que vous êtes et ce que vous voulez.');
  const config = store.chargerConfig();
  const choisie = Object.hasOwn(AMBIANCES, ambiance) ? ambiance : '';
  const genre = ambianceDe(config, { ambiance: choisie }).monde;
  emettre('etape', { texte: 'L’IA construit votre monde…' });
  const r = await discuter({
    config, signal, temperature: Math.max(config.temp, 0.9), maxTokens: Math.max(config.max_tokens, 2000),
    messages: [{ role: 'system', content: genre ? `${DEMANDE}\n\n${genre}\nLes demandes entre *astérisques* passent avant ce genre.` : DEMANDE }, { role: 'user', content: envies }],
    surAttente: (s) => emettre('attente', { s }),
    surService: () => emettre('etape', { texte: 'Un autre service prend le relais…' }),
  });
  const m = lireMonde(r.texte);
  const complet = m.monde.length > 40;
  const personnages = enEntrees(m.personnages, 'Personnage');
  const monde = store.creer('persos', {
    name: m.nom || 'Monde libre', narrateur: true, libre: true, ambiance: choisie, couleur: '#9b8ae0',
    moi: { nom: m.monNom, desc: m.moi },
    desc: [
      complet ? m.monde : r.texte.trim().slice(0, 3000),
      m.regles && `Règles : ${m.regles}`,
      personnages.length && `Personnages à faire vivre : ${personnages.map((p) => p.k.replace('Personnage : ', '')).join(', ')}.`,
      `Demandes de l’utilisateur, à respecter toujours :\n${envies}`,
    ].filter(Boolean).join('\n\n'),
    lb: [...enEntrees(m.lieux, 'Lieu'), ...personnages],
  });
  const chat = moteur.creerChat([monde.id], { titre: monde.name, scene: m.depart }, true);
  return { chat: chat.id, perso: monde.id };
}

module.exports = { creerMonde, lireMonde, enEntrees };
