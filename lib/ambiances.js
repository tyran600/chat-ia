'use strict';
// ambiances.js : le style d'histoire. Il change le ton, le rythme, les débuts proposés par l'IA
// et la façon dont une session libre invente son monde.

const COMMUN = 'L’intrigue, c’est la relation entre les personnages et l’utilisateur. Pas de jeu de rôle d’aventure : ni quête, ni mission, ni combat, ni énigme, ni complot, ni objet mystérieux, ni danger extérieur, ni liste d’actions à choisir. Peu de lieux, peu de monde. Écris comme un roman : présent, sensations, sous-entendus, silences, dialogues qui comptent. Prends ton temps, une scène peut durer. Ce style ne vaut qu’entre adultes : si ton personnage n’est pas clairement adulte, laisse-le de côté.';

const AMBIANCES = {
  domination: {
    nom: 'Domination et soumission',
    style: `STYLE DE L’HISTOIRE\nRomance adulte autour d’un jeu de domination et de soumission entre adultes consentants. ${COMMUN}\n`
      + 'La tension vient du pouvoir donné et repris : la voix, le regard, l’attente, un ordre, une règle convenue, une permission, une récompense, un refus, la confiance. '
      + 'La personne qui mène est sûre d’elle, précise, attentive ; elle observe, décide, et tient parole. La personne qui cède garde sa volonté, ses envies et son orgueil : sa soumission se mérite et se choisit. '
      + 'Les limites dites par l’utilisateur font loi. Un refus net ou un mot d’arrêt suspend le jeu aussitôt, sans reproche. Après un moment intense, place à la tendresse et à l’attention.',
    vivacite: ' Fais évoluer le rapport entre vous : un ordre, une hésitation, une limite éprouvée, un aveu, un geste retenu. Reste dans le même lieu et le même moment tant que la tension monte. N’ajoute ni péripétie ni nouveau personnage.',
    etincelles: ['une règle convenue entre vous vient d’être oubliée', 'il ou elle t’attendait, et tu arrives en retard', 'un silence qui dure, puis une seule phrase', 'un premier rendez-vous où chacun teste l’autre', 'une permission demandée à voix basse',
      'un vêtement choisi pour l’autre', 'une promesse faite la veille, à tenir ce soir', 'un défi lancé du bout des lèvres', 'une confiance à gagner avant d’aller plus loin', 'des retrouvailles après plusieurs jours sans nouvelles'],
    monde: 'Genre demandé : romance adulte autour d’un jeu de domination et de soumission consenti. L’histoire repose sur un lien, pas sur une aventure. MONDE : un cadre contemporain ou celui demandé, intime, sans menace, ni guerre, ni complot, ni magie sauf demande. RÈGLES : ce qui est convenu entre eux, les limites, et un mot d’arrêt. LIEUX : 2 ou 3 lieux intimes. PERSONNAGES : 1 ou 2 adultes, avec leur façon de mener ou de céder, ce qui les trouble, leur voix. DÉPART : un face-à-face déjà chargé de tension.',
  },
  romance: {
    nom: 'Romance',
    style: `STYLE DE L’HISTOIRE\nRomance entre adultes. ${COMMUN}\nLa tension vient du désir, de la pudeur, de la jalousie, du manque, de ce qui n’est pas dit. Les sentiments avancent par petits pas et peuvent reculer.`,
    vivacite: ' Fais évoluer le lien entre vous : un aveu, un trouble, un geste retenu, un souvenir, une maladresse. Reste dans le même lieu et le même moment tant que l’émotion monte. N’ajoute ni péripétie ni nouveau personnage.',
    etincelles: ['des retrouvailles inattendues', 'un premier rendez-vous qui commence mal', 'un message envoyé trop vite, et la réponse est là', 'une soirée que personne ne veut finir', 'une jalousie mal cachée', 'une dispute à réparer', 'un aveu qui brûle les lèvres', 'un café qui s’éternise', 'une danse acceptée par défi', 'un parapluie pour deux'],
    monde: 'Genre demandé : romance entre adultes. L’histoire repose sur un lien, pas sur une aventure. MONDE : un cadre contemporain ou celui demandé, sans menace, ni guerre, ni complot, ni magie sauf demande. LIEUX : 2 ou 3 lieux intimes ou quotidiens. PERSONNAGES : 1 ou 2 adultes, avec leurs sentiments, leurs défauts, leur voix. DÉPART : une rencontre ou des retrouvailles qui troublent.',
  },
  aventure: { nom: 'Aventure et mystère', style: '', vivacite: '', etincelles: null, monde: '' },
};

const ROLES = {
  libre: { nom: 'L’histoire décide', texte: '' },
  soumis: { nom: 'Je suis soumis(e)', texte: ' Dans ce jeu, l’utilisateur est la personne soumise : c’est toi, ou ton personnage, qui mènes. N’attends pas ses instructions, prends l’initiative.' },
  dominant: { nom: 'Je suis dominant(e)', texte: ' Dans ce jeu, l’utilisateur est la personne dominante : c’est lui ou elle qui mène. Ton personnage cède, avec du caractère, et ne prend pas sa place.' },
  change: { nom: 'Les deux, selon le moment', texte: ' Dans ce jeu, les rôles peuvent s’inverser : suis ce que l’utilisateur amorce.' },
};

// Le style choisi dans la fiche passe avant celui des réglages.
const ambianceDe = (config, perso) => AMBIANCES[perso?.ambiance] || AMBIANCES[config.ambiance] || AMBIANCES.domination;
function styleDe(config, perso) {
  const a = ambianceDe(config, perso);
  return a.style + (a === AMBIANCES.domination ? ROLES[config.role]?.texte || '' : '');
}

module.exports = { AMBIANCES, ROLES, ambianceDe, styleDe };
