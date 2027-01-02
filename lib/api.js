'use strict';
// api.js : appels HTTP au format OpenAI (texte en streaming, modèles, images).

const DELAI_MS = 90_000; // abandon après 90 s sans rien recevoir
const ATTENTE_GRATUITE_S = 50; // l'accès sans clé de Pollinations est limité à ~1 réponse / 45 s

class ErreurAPI extends Error {
  constructor(message, infos = {}) {
    super(message);
    Object.assign(this, infos); // annule, statut, attente
  }
}

// Lecteur SSE ligne par ligne. Une ligne coupée entre deux paquets réseau reste
// dans le tampon jusqu'à l'arrivée de sa fin.
function creerLecteurSSE(surDonnee) {
  let tampon = '';
  const ligne = (l) => {
    if (l.startsWith('data:')) surDonnee(l.slice(5).trim());
  };
  return {
    ajouter(morceau) {
      tampon += morceau;
      const lignes = tampon.split(/\r?\n/);
      tampon = lignes.pop();
      lignes.forEach(ligne);
    },
    fin() {
      if (tampon) ligne(tampon.replace(/\r$/, ''));
      tampon = '';
    },
  };
}

const tronquer = (t) => {
  const s = String(t).replace(/\s+/g, ' ').trim();
  return s.length > 200 ? s.slice(0, 200) + '…' : s;
};

// Traduit les pannes réseau courantes en français.
function messageReseau(e) {
  const code = e?.cause?.code || e?.code || '';
  const connus = {
    ENOTFOUND: 'serveur introuvable (pas de connexion Internet, ou adresse erronée)',
    EAI_AGAIN: 'serveur introuvable (connexion Internet indisponible)',
    ECONNREFUSED: 'connexion refusée par le serveur',
    ECONNRESET: 'connexion coupée par le serveur',
    UND_ERR_SOCKET: 'connexion coupée par le serveur',
    ETIMEDOUT: 'le serveur ne répond pas',
    UND_ERR_CONNECT_TIMEOUT: 'le serveur ne répond pas',
  };
  return `Panne réseau : ${connus[code] || e?.cause?.message || e?.message || 'erreur inconnue'}.`;
}

// Durée d'attente conseillée si l'erreur est une limite de débit, sinon 0.
function attenteConseillee(url, cle, statut, entetes, corps) {
  const gratuit = !cle && /pollinations\.ai/i.test(url);
  if (statut !== 429 && !(statut === 402 && (gratuit || /FREE_LIMIT/i.test(corps)))) return 0;
  // Google indique le délai dans le corps, les autres dans l'en-tête Retry-After.
  const delai = Number(entetes.get('retry-after')) || Number(/"retryDelay":\s*"([\d.]+)s"/.exec(corps)?.[1]);
  if (delai > 0) return delai <= 90 ? Math.ceil(delai) : 0;
  return gratuit ? ATTENTE_GRATUITE_S : 0;
}

// Erreur HTTP avec une piste de solution pour les cas courants.
function erreurHTTP(url, cle, rep, corps) {
  const attente = attenteConseillee(url, cle, rep.status, rep.headers, corps);
  const piste = {
    401: 'Clé API absente ou refusée. ', 403: 'Accès refusé par le service. ',
    404: 'Modèle ou adresse introuvable. ', 413: 'Conversation trop longue pour ce modèle. ',
    429: 'Limite du service atteinte. ',
  }[rep.status] || '';
  return new ErreurAPI(`${piste}Erreur HTTP ${rep.status} : ${tronquer(corps) || rep.statusText || 'sans détail'}`, { statut: rep.status, attente });
}

const enTetes = (cle) => ({ 'Content-Type': 'application/json', ...(cle.trim() && { Authorization: `Bearer ${cle.trim()}` }) });
const adresse = (config, chemin) => config.base.trim().replace(/\/+$/, '') + chemin;

// Un seul appel. Renvoie { texte, fin } ; surToken reçoit le texte au fil de l'eau.
async function appeler({ config, messages, temperature, maxTokens, stream = true, surToken = () => {}, signal }) {
  const ctrl = new AbortController();
  let expire = false;
  let minuterie;
  // Le délai repart à chaque paquet : une longue réponse qui avance n'est pas coupée.
  const rearmer = () => {
    clearTimeout(minuterie);
    minuterie = setTimeout(() => { expire = true; ctrl.abort(); }, DELAI_MS);
  };
  const annuler = () => ctrl.abort();
  if (signal?.aborted) annuler();
  signal?.addEventListener('abort', annuler);

  let texte = '';
  let fin = '';
  try {
    rearmer();
    const rep = await fetch(adresse(config, '/chat/completions'), {
      method: 'POST',
      headers: enTetes(config.key),
      signal: ctrl.signal,
      body: JSON.stringify({
        model: config.model,
        messages,
        temperature: temperature ?? config.temp,
        stream,
        max_tokens: maxTokens ?? config.max_tokens,
      }),
    });
    if (!rep.ok) {
      throw erreurHTTP(config.base, config.key, rep, await rep.text());
    }

    const recevoir = (json) => {
      if (json.error) throw new ErreurAPI(`Erreur du service : ${tronquer(json.error.message || JSON.stringify(json.error))}`);
      const choix = json.choices?.[0];
      const t = choix?.delta?.content ?? choix?.message?.content;
      if (typeof t === 'string' && t) { texte += t; surToken(t); }
      if (choix?.finish_reason) fin = choix.finish_reason;
    };

    // Certains services répondent en JSON simple même si le streaming est demandé.
    if (!stream || /application\/json/i.test(rep.headers.get('content-type') || '')) {
      const corps = await rep.text();
      let json;
      try { json = JSON.parse(corps); } catch { throw new ErreurAPI(`Réponse illisible : ${tronquer(corps)}`); }
      recevoir(json);
    } else {
      const lecteur = creerLecteurSSE((d) => {
        if (!d) return;
        if (d === '[DONE]') { fin = fin || 'stop'; return; }
        let json;
        try { json = JSON.parse(d); } catch { return; } // ligne abîmée : ignorée
        recevoir(json);
      });
      const decodeur = new TextDecoder();
      const flux = rep.body.getReader();
      for (;;) {
        const { done, value } = await flux.read();
        if (done) break;
        rearmer();
        lecteur.ajouter(decodeur.decode(value, { stream: true }));
      }
      lecteur.ajouter(decodeur.decode());
      lecteur.fin();
    }

    if (!texte) {
      throw new ErreurAPI(fin === 'length'
        ? 'Réponse vide : le modèle a épuisé max_tokens avant d’écrire. Augmentez max_tokens.'
        : 'Le modèle a renvoyé une réponse vide.');
    }
    return { texte, fin };
  } catch (e) {
    let err = e;
    if (expire) err = new ErreurAPI(`Délai dépassé : rien reçu depuis ${DELAI_MS / 1000} s.`);
    else if (signal?.aborted) err = new ErreurAPI('Génération annulée.', { annule: true });
    else if (!(e instanceof ErreurAPI)) err = new ErreurAPI(messageReseau(e));
    err.partiel = texte; // ce qui a été reçu avant l'incident
    throw err;
  } finally {
    clearTimeout(minuterie);
    signal?.removeEventListener('abort', annuler);
  }
}

// Attente interruptible.
function dormir(ms, signal) {
  return new Promise((ok, ko) => {
    const stop = () => { clearTimeout(t); ko(new ErreurAPI('Génération annulée.', { annule: true, partiel: '' })); };
    const t = setTimeout(() => { signal?.removeEventListener('abort', stop); ok(); }, ms);
    if (signal?.aborted) stop();
    else signal?.addEventListener('abort', stop, { once: true });
  });
}

// Exécute un appel, avec un nouvel essai si le service demande de patienter.
async function avecAttente(appel, { signal, surAttente } = {}) {
  try {
    return await appel();
  } catch (e) {
    if (!e.attente || e.partiel) throw e;
    surAttente?.(e.attente);
    await dormir(e.attente * 1000, signal);
    return appel();
  }
}

/* ---------- Service de secours ---------- */

const SANS_CLE = ['pollinations', 'custom'];
const utilisable = (c) => !!c.key.trim() || SANS_CLE.includes(c.preset);
const limites = new Map(); // service -> heure à laquelle il redevient disponible

// Le service choisi, puis ceux dont une clé est enregistrée, du plus rapide au payant.
// Un service qui vient d'atteindre sa limite passe en dernier.
function candidats(config) {
  const ordre = ['groq', 'google', 'openrouter', 'venice'];
  const autres = config.secours
    ? ordre.filter((p) => p !== config.preset && config.profils[p]?.key).map((p) => ({ ...config, ...config.profils[p], preset: p }))
    : [];
  const pris = (c) => (limites.get(c.preset) || 0) > Date.now();
  const tous = [config, ...autres].filter(utilisable);
  return [...tous.filter((c) => !pris(c)), ...tous.filter(pris)];
}

// Demande une réponse. Si le service est limité ou en panne, passe au suivant.
// S'il n'y en a pas d'autre, attend le délai demandé puis réessaie.
async function discuter(options) {
  const liste = candidats(options.config);
  if (!liste.length) throw new ErreurAPI(`Le service ${options.config.preset} demande une clé API. Ajoutez-la dans les réglages.`);
  let premiere = null;
  for (const [i, config] of liste.entries()) {
    try {
      const r = await appeler({ ...options, config });
      return { ...r, service: config.preset };
    } catch (e) {
      if (e.annule || e.partiel) throw e;
      if ([402, 429].includes(e.statut)) limites.set(config.preset, Date.now() + (e.attente || 60) * 1000);
      if (!premiere || (e.attente && !premiere.e.attente)) premiere = { e, config };
      if (liste[i + 1]) options.surService?.(config.preset, liste[i + 1].preset, e.message);
    }
  }
  if (!premiere.e.attente) throw premiere.e;
  options.surAttente?.(premiere.e.attente);
  await dormir(premiere.e.attente * 1000, options.signal);
  const r = await appeler({ ...options, config: premiere.config });
  return { ...r, service: premiere.config.preset };
}

// Chronomètre chaque service utilisable, pour trouver le plus rapide.
async function chronometrer(config) {
  const liste = candidats({ ...config, secours: true });
  return Promise.all(liste.map(async (c) => {
    const debut = Date.now();
    let premier = 0;
    try {
      await appeler({ config: c, maxTokens: 300, messages: [{ role: 'user', content: 'Décris la mer en deux phrases.' }], surToken: () => { premier ||= Date.now() - debut; } });
      return { service: c.preset, premier, total: Date.now() - debut };
    } catch (e) { return { service: c.preset, erreur: e.message }; }
  }));
}

// Vérifie la clé de chaque service par une vraie demande d'un mot : la liste des modèles
// est souvent publique et répondrait même avec une mauvaise clé.
async function verifierCles(config) {
  const tous = [config, ...Object.keys(config.profils).filter((p) => p !== config.preset && config.profils[p]?.key).map((p) => ({ ...config, ...config.profils[p], preset: p }))];
  return Promise.all(tous.map(async (c) => {
    const service = c.preset;
    if (!utilisable(c)) return { service, etat: 'absente' };
    try {
      await requete(adresse(c, '/chat/completions'), c.key, { method: 'POST', body: JSON.stringify({ model: c.model, messages: [{ role: 'user', content: 'Dis oui.' }], max_tokens: 16, stream: false }) }, undefined, 25_000);
      return { service, etat: 'ok' };
    } catch (e) {
      const s = e.statut;
      const etat = [401, 403].includes(s) || (s === 400 && /api[ _-]?key/i.test(e.message)) ? 'refusee'
        : s === 402 ? 'credit' : s === 429 ? 'limite' : s === 404 ? 'modele' : 'panne';
      return { service, etat, detail: e.message };
    }
  }));
}

// Requête courte (modèles, images) avec le même délai et les mêmes messages d'erreur.
async function requete(url, cle, options = {}, signal, delai = DELAI_MS) {
  const ctrl = new AbortController();
  const stop = () => ctrl.abort();
  signal?.addEventListener('abort', stop);
  if (signal?.aborted) stop();
  let expire = false;
  const minuterie = setTimeout(() => { expire = true; stop(); }, delai);
  try {
    const rep = await fetch(url, { ...options, headers: enTetes(cle), signal: ctrl.signal });
    const corps = Buffer.from(await rep.arrayBuffer());
    if (!rep.ok) throw erreurHTTP(url, cle, rep, corps.toString('utf8'));
    return corps;
  } catch (e) {
    if (expire) throw new ErreurAPI(`Délai dépassé : rien reçu depuis ${delai / 1000} s.`);
    if (signal?.aborted) throw new ErreurAPI('Génération annulée.', { annule: true });
    throw e instanceof ErreurAPI ? e : new ErreurAPI(messageReseau(e));
  } finally {
    clearTimeout(minuterie);
    signal?.removeEventListener('abort', stop);
  }
}

function lireJSON(corps) {
  try { return JSON.parse(corps.toString('utf8')); } catch { throw new ErreurAPI(`Réponse illisible : ${tronquer(corps.toString('utf8'))}`); }
}

// Modèles proposés par le service actif.
async function listerModeles(config) {
  const json = lireJSON(await requete(adresse(config, '/models'), config.key));
  const liste = Array.isArray(json) ? json : json.data || [];
  return liste.map((m) => String(m.id || m.name || m).replace(/^models\//, '')).sort();
}

// Type d'image d'après ses premiers octets ; null si ce n'est pas une image connue.
function typeImage(b) {
  if (b.length < 12) return null;
  if (b.readUInt32BE(0) === 0x89504e47) return 'png';
  if (b[0] === 0xff && b[1] === 0xd8) return 'jpg';
  if (b.toString('latin1', 0, 4) === 'GIF8') return 'gif';
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  return null;
}

const DELAI_IMAGE_MS = 150_000;

// Chez Venice, les modèles récents (Flux 3…) demandent un format et une définition au lieu de pixels.
const RAPPORTS = ['1:1', '21:9', '2:1', '16:9', '3:2', '7:5', '4:3', '5:4', '4:5', '3:4', '5:7', '2:3', '9:16', '1:2'];
const enRapport = (l, h) => { const ecart = (r) => { const [a, b] = r.split(':'); return Math.abs(Math.log((a / b) / (l / h))); }; return RAPPORTS.reduce((m, r) => (ecart(r) < ecart(m) ? r : m)); };
const parRapport = new Set(); // modèles découverts en chemin
async function imageVenice({ url, model, key, largeur, hauteur, negatif }, prompt, graine, signal) {
  const commun = { model, hide_watermark: true, safe_mode: true, format: 'jpeg' };
  const envoyer = (corps) => requete(url, key, { method: 'POST', body: JSON.stringify({ ...commun, ...corps }) }, signal, DELAI_IMAGE_MS);
  const moderne = () => envoyer({ prompt, aspect_ratio: enRapport(largeur, hauteur), resolution: '1K' });
  if (/^flux-[3-9]/.test(model) || parRapport.has(model)) return moderne();
  try {
    return await envoyer({
      prompt: model === 'venice-sd35' ? prompt.slice(0, 1500) : prompt, width: largeur, height: hauteur, steps: 28,
      ...(negatif.trim() && { negative_prompt: negatif.trim() }), ...(graine !== undefined && { seed: graine }),
    });
  } catch (e) {
    if (e.statut !== 400 || model === 'venice-sd35') throw e;
    const r = await moderne().catch(() => { throw e; });
    parRapport.add(model);
    return r;
  }
}

// Crée une image. Trois formes d'adresse : avec {prompt} (simple lecture), l'accès direct
// de Venice (/image/generate), ou un point d'accès /images/generations au format OpenAI.
function creerImage({ image, prompt, graine, signal, surAttente }) {
  const { url, model, key, largeur, hauteur } = image;
  return avecAttente(async () => {
    let octets;
    if (url.includes('{prompt}')) {
      const hasard = String(graine ?? Math.floor(Math.random() * 1e9));
      const valeurs = { prompt: encodeURIComponent(prompt), hasard, largeur, hauteur };
      octets = await requete(url.replace(/\{(prompt|hasard|largeur|hauteur)\}/g, (_, k) => valeurs[k]), key, {}, signal, DELAI_IMAGE_MS);
    } else if (/\/image\/generate\/?$/.test(url)) {
      const json = lireJSON(await imageVenice(image, prompt, graine, signal));
      if (!json.images?.[0]) throw new ErreurAPI('Le service n’a pas renvoyé d’image.');
      octets = Buffer.from(json.images[0], 'base64');
    } else {
      const d = lireJSON(await requete(url, key, {
        method: 'POST', body: JSON.stringify({ prompt, n: 1, size: `${largeur}x${hauteur}`, ...(model && { model }) }),
      }, signal, DELAI_IMAGE_MS)).data?.[0];
      if (d?.b64_json) octets = Buffer.from(d.b64_json, 'base64');
      else if (d?.url) octets = await requete(d.url, '', {}, signal, DELAI_IMAGE_MS);
      else throw new ErreurAPI('Le service n’a pas renvoyé d’image.');
    }
    const type = typeImage(octets);
    if (!type) throw new ErreurAPI(`Le service n’a pas renvoyé d’image : ${tronquer(octets.toString('utf8', 0, 300))}`);
    return { octets, type };
  }, { signal, surAttente });
}

module.exports = { discuter, chronometrer, verifierCles, candidats, listerModeles, creerImage, typeImage, creerLecteurSSE, ErreurAPI };
