'use strict';
// expressions.js : les visages d'un personnage, choisis selon l'humeur de sa réplique.
// Pour chacun : libellé, consigne donnée au service d'images, et débuts de mots qui l'évoquent.
const EXPRESSIONS = {
  content: { nom: 'Content', image: 'warm genuine smile, bright eyes', mots: 'content heureu joyeu ravi amus souriant enjoue gai taquin complice tendre attendri fier soulag enthousias emerveill confian serein apais reconnaissan espiegle malicieu chaleureu affectueu amoureu' },
  triste: { nom: 'Triste', image: 'sad expression, downcast moist eyes', mots: 'triste melancoli nostalgi decu abattu malheureu desespere peine chagrin blesse decourag las lasse seul morose eplore resigne' },
  fache: { nom: 'Fâché', image: 'angry expression, furrowed brows, tense jaw', mots: 'fache colere furieu irrit agace enerve vexe exaspere froid sec amer hostile indigne jalou impatien contrarie' },
  trouble: { nom: 'Troublé', image: 'worried uneasy expression, averted glance', mots: 'trouble inquie anxieu nerveu gene embarrass mefian hesitan timide intimid tendu angoiss effray peur apeur confus perplexe soucieu coupable honteu' },
  surpris: { nom: 'Surpris', image: 'surprised expression, raised eyebrows, slightly open mouth', mots: 'surpri etonn stupefai intrigu curieu interloqu ebahi abasourdi sidere choque incredul' },
};
const simplifier = (t) => t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

// Nom de l'expression voulue par le modèle, sinon déduite de l'humeur ; '' = visage normal.
function choisirVisage(voulu, humeur) {
  const v = simplifier(voulu || '').trim();
  if (Object.hasOwn(EXPRESSIONS, v)) return v;
  if (/^(neutre|normal|calme)/.test(v)) return '';
  const mots = simplifier(humeur || '').split(/[^a-z]+/).filter(Boolean);
  // Un début très court doit être le mot entier : « sec » ne doit pas reconnaître « secret ».
  const evoque = (m, d) => (d.length < 5 ? m === d || m === `${d}e` : m.startsWith(d));
  for (const m of mots) for (const [k, e] of Object.entries(EXPRESSIONS)) if (e.mots.split(' ').some((d) => evoque(m, d))) return k;
  return '';
}
module.exports = { EXPRESSIONS, choisirVisage };
