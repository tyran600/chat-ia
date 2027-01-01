'use strict';
// voix.js : lecture à voix haute, dictée et écoute, avec les voix de l'appareil.
// Dans l'application Android, passe par les fonctions du téléphone (window.Pont).

const Voix = (() => {
  const natif = window.Pont && window.ChatIALocal ? window.Pont : null;
  const synthese = natif ? null : window.speechSynthesis;
  const Reco = window.SpeechRecognition || window.webkitSpeechRecognition;
  let tampon = '';
  let reglage = null;
  let ecoute = null;
  let numero = 0;
  const enCours = new Set(); // phrases pas encore prononcées
  let suite = null; // action à lancer une fois tout prononcé
  const phraseFinie = (id) => {
    enCours.delete(id);
    if (!enCours.size && !tampon && suite) { const f = suite; suite = null; f(); }
  };
  if (natif) ChatIALocal.quand('parole', phraseFinie);

  // Voix françaises d'abord ; les voix « Natural » d'Edge en tête.
  function liste() {
    if (natif) { // voix de France d'abord ; une voix « réseau » est retirée si sa version locale existe
      const noms = JSON.parse(natif.voix());
      return noms.filter((n) => !n.endsWith('-network') || !noms.includes(n.replace(/-network$/, '-local')))
        .sort((a, b) => /^fr-fr/i.test(b) - /^fr-fr/i.test(a) || a.localeCompare(b)).map((name) => ({ name }));
    }
    if (!synthese) return [];
    return synthese.getVoices().filter((v) => /^fr/i.test(v.lang))
      .sort((a, b) => /natural/i.test(b.name) - /natural/i.test(a.name) || a.name.localeCompare(b.name));
  }

  function dire(phrase) {
    const propre = phrase.replace(/[*_#`~]/g, '').trim(); // les marques de mise en forme ne se lisent pas
    if (!propre) return;
    const id = String(++numero);
    if (natif) {
      enCours.add(id);
      natif.parler(id, propre, reglage?.nom || '', reglage?.ton || 1, reglage?.vitesse || 1);
      return;
    }
    if (!synthese) return;
    const u = new SpeechSynthesisUtterance(propre);
    const voix = liste();
    u.voice = voix.find((v) => v.name === reglage?.nom) || voix[0] || null;
    u.lang = u.voice?.lang || 'fr-FR';
    u.pitch = reglage?.ton || 1;
    u.rate = reglage?.vitesse || 1;
    u.onend = u.onerror = () => phraseFinie(id);
    enCours.add(id);
    synthese.speak(u);
  }

  // Lit au fil de l'écriture : chaque phrase part dès qu'elle est complète.
  function ajouter(texte) {
    tampon += texte;
    for (let m; (m = /^[\s\S]*?[.!?…]+[»"”)*]*(?=\s)|^[\s\S]*?\n/.exec(tampon));) {
      dire(m[0]);
      tampon = tampon.slice(m[0].length);
    }
  }
  return {
    liste,
    lecture: !!(natif || synthese),
    // Le micro exige une adresse sûre : sur le téléphone, on utilise celui du clavier.
    dictee: !!natif || (!!Reco && window.isSecureContext),
    surVoix(f) { if (natif) ChatIALocal.quand('voix', f); else synthese?.addEventListener?.('voiceschanged', f); },
    commencer(voix) { reglage = voix; tampon = ''; },
    ajouter,
    finir() { dire(tampon); tampon = ''; },
    taire() { tampon = ''; suite = null; enCours.clear(); if (natif) natif.taire(); else synthese?.cancel(); },
    // Lance f quand tout a été prononcé.
    ensuite(f) { suite = f; if (!enCours.size) phraseFinie(); },
    lire(texte, voix) { this.taire(); this.commencer(voix); ajouter(texte); this.finir(); },
    // Renvoie une fonction d'arrêt.
    dicter({ surTexte, surFin, surErreur }) {
      if (natif) return this.ecouter({ surPartiel: surTexte, surFinal: (t) => { if (t) surTexte(t); surFin(); }, surErreur: (e) => { surErreur(e); surFin(); } });
      ecoute?.stop();
      ecoute = new Reco();
      ecoute.lang = 'fr-FR';
      ecoute.continuous = true;
      ecoute.interimResults = true;
      ecoute.onresult = (e) => surTexte([...e.results].map((r) => r[0].transcript).join(''));
      ecoute.onerror = (e) => surErreur(e.error === 'not-allowed' ? 'Micro refusé : autorisez-le dans le navigateur.' : e.error === 'no-speech' ? 'Rien entendu.' : 'La dictée n’a pas fonctionné.');
      ecoute.onend = surFin;
      ecoute.start();
      return () => ecoute.stop();
    },
    // Écoute une seule prise de parole, jusqu'au silence. surFinal('') si rien n'a été dit.
    ecouter({ surPartiel, surFinal, surErreur }) {
      let fini = false;
      const clore = (f, t) => { if (!fini) { fini = true; stop?.(); f(t); } };
      let stop = null;
      if (natif) {
        stop = ChatIALocal.quand('ecoute', (quoi, t) => {
          if (quoi === 'partiel') { if (t) surPartiel(t); } else clore(quoi === 'final' ? surFinal : surErreur, t);
        });
        natif.ecouter();
        return () => { fini = true; stop(); natif.arreterEcoute(); };
      }
      ecoute?.abort();
      const r = new Reco();
      ecoute = r;
      r.lang = 'fr-FR';
      r.interimResults = true;
      let texte = '';
      r.onresult = (e) => { texte = [...e.results].map((x) => x[0].transcript).join(''); surPartiel(texte); };
      r.onerror = (e) => { if (!['no-speech', 'aborted'].includes(e.error)) clore(surErreur, e.error === 'not-allowed' ? 'Micro refusé : autorisez-le dans le navigateur.' : 'L’écoute n’a pas fonctionné.'); };
      r.onend = () => clore(surFinal, texte);
      r.start();
      return () => { fini = true; r.abort(); };
    },
  };
})();
