'use strict';
// pont.js : fait tourner le moteur de Chat IA (dossier lib) dans l'application Android.
// Il remplace les quelques modules de Node utilisés par lib par les fonctions du téléphone.
// Le script construire.sh remplace la ligne MODULES ci-dessous par le contenu de lib.

(() => {
  const P = window.Pont;

  /* ---------- Événements venus d'Android ---------- */

  const abonnes = new Map();
  const quand = (type, f) => { if (!abonnes.has(type)) abonnes.set(type, new Set()); abonnes.get(type).add(f); return () => abonnes.get(type).delete(f); };
  window.__pont = (type, id, donnee) => abonnes.get(type)?.forEach((f) => f(id, donnee));

  /* ---------- Modules de remplacement ---------- */

  const enB64 = (o) => { let s = ''; for (let i = 0; i < o.length; i += 32768) s += String.fromCharCode(...o.subarray(i, i + 32768)); return btoa(s); };
  const deB64 = (b) => { const s = atob(b); const o = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) o[i] = s.charCodeAt(i); return o; };

  class Buffer extends Uint8Array {
    static from(x, mode) {
      if (typeof x !== 'string') return new Buffer(x);
      return new Buffer(mode === 'base64' ? deB64(x).buffer : new TextEncoder().encode(x).buffer);
    }
    toString(mode = 'utf8', a = 0, b = this.length) {
      const o = this.subarray(a, b);
      if (mode === 'hex') return Array.from(o, (x) => x.toString(16).padStart(2, '0')).join('');
      if (mode === 'latin1') return String.fromCharCode(...o);
      if (mode === 'base64') return enB64(o);
      if (mode === 'base64url') return enB64(o).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      return new TextDecoder().decode(o);
    }
    readUInt32BE(i) { return ((this[i] << 24) | (this[i + 1] << 16) | (this[i + 2] << 8) | this[i + 3]) >>> 0; }
  }

  const absent = (f) => Object.assign(new Error(`Fichier absent : ${f}`), { code: 'ENOENT' });
  const verifier = (erreur) => { if (erreur) throw new Error(`Enregistrement impossible : ${erreur}`); };
  const fs = {
    existsSync: (f) => P.infos(f) !== '',
    statSync(f) { const i = P.infos(f); if (!i) throw absent(f); const [mtimeMs, size] = i.split(':').map(Number); return { mtimeMs, size }; },
    readFileSync(f, mode) { const c = P.lire(f, !mode); if (c === null || c === undefined) throw absent(f); return mode ? c : Buffer.from(c, 'base64'); },
    writeFileSync(f, c) { verifier(typeof c === 'string' ? P.ecrire(f, c, false) : P.ecrire(f, enB64(c), true)); },
    openSync: (f) => f, // un fichier « ouvert » est simplement son chemin ; l'écriture est vidée sur le disque par Android
    fsyncSync() {},
    closeSync() {},
    copyFileSync(a, b) { fs.writeFileSync(b, fs.readFileSync(a, 'utf8')); },
    renameSync(a, b) { if (!P.renommer(a, b)) throw new Error(`Impossible de renommer ${a}`); change(a); change(b); },
    rmSync(f) { P.supprimer(f); change(f); },
    mkdirSync(d) { if (!P.dossier(d)) throw new Error(`Impossible de créer ${d}`); },
    readdirSync: (d) => JSON.parse(P.lister(d)),
  };
  const path = {
    sep: '/',
    join(...m) {
      const r = [];
      for (const x of m.join('/').split('/')) { if (x === '..') r.pop(); else if (x && x !== '.') r.push(x); }
      return `/${r.join('/')}`;
    },
    dirname: (f) => f.replace(/\/[^/]*$/, '') || '/',
    basename: (f) => f.slice(f.lastIndexOf('/') + 1),
  };
  const crypto = {
    createHash() { throw new Error('Indisponible sur le téléphone.'); },
    randomBytes: (n) => new Buffer(window.crypto.getRandomValues(new Uint8Array(n)).buffer),
  };
  const process = { versions: { node: '20' }, execPath: '/node', pid: 1, env: {} };

  // fetch sans les restrictions du navigateur, avec réponse au fil de l'eau.
  let compteur = 0;
  function fetch(url, { method = 'GET', headers = {}, body, signal, delai = 15000 } = {}) {
    return new Promise((ok, ko) => {
      const id = String(++compteur);
      let flux;
      let fini = false;
      const clore = () => { fini = true; stop(); signal?.removeEventListener('abort', couper); };
      const echec = (e) => { if (fini) return; clore(); if (flux) flux.error(e); else ko(e); };
      const couper = () => { P.annuler(id); echec(new DOMException('Annulé', 'AbortError')); };
      const stop = quand('http', (qui, d) => {
        if (qui !== id || fini) return;
        if (d[0] === 'T') {
          const t = JSON.parse(d.slice(1));
          const corps = new ReadableStream({ start(c) { flux = c; }, cancel() { P.annuler(id); clore(); } });
          ok(new Response([204, 205, 304].includes(t.statut) ? null : corps, { status: t.statut, headers: t.entetes }));
        } else if (d[0] === 'D') flux.enqueue(deB64(d.slice(1)));
        else if (d[0] === 'F') { clore(); flux.close(); } else {
          const code = /UnknownHost/.test(d) ? 'ENOTFOUND' : /Timeout/.test(d) ? 'ETIMEDOUT' : /ConnectException/.test(d) ? 'ECONNREFUSED' : 'ECONNRESET';
          echec(Object.assign(new TypeError('fetch'), { cause: { code } }));
        }
      });
      if (signal?.aborted) return couper();
      signal?.addEventListener('abort', couper);
      const octets = body === undefined ? null : typeof body === 'string' ? new TextEncoder().encode(body) : body;
      return P.requete(id, method, url, JSON.stringify(headers), octets ? enB64(octets) : '', delai);
    });
  }

  /* ---------- Chargement de lib ---------- */

  const MODULES = { /*MODULES*/ };
  const natifs = { fs, path, crypto, os: {} };
  const charges = {};
  function require(nom) {
    if (natifs[nom]) return natifs[nom];
    const cle = nom.replace(/^.*\//, '').replace(/\.js$/, '');
    if (!charges[cle]) {
      const module = { exports: {} };
      charges[cle] = module;
      MODULES[cle](module, module.exports, require, Buffer, process, fetch, '/lib');
    }
    return charges[cle].exports;
  }

  /* ---------- Événements vers l'interface ---------- */

  const ecrans = new Set();
  const diffuser = (e) => ecrans.forEach((f) => f(e));
  const attente = new Map();
  function change(f) { // un personnage ou une conversation vient d'être enregistré
    const m = /\/(personnages|conversations)\/([a-f0-9]{12})\.json$/.exec(f);
    if (!m) return;
    clearTimeout(attente.get(m[2]));
    attente.set(m[2], setTimeout(() => { attente.delete(m[2]); diffuser({ type: m[1] === 'personnages' ? 'persos' : 'chats', id: m[2] }); sauvegarde.programmer(); nuage.change(); }, 120));
  }

  /* ---------- Liaison avec le PC ---------- */

  const store = require('./store');
  const synchro = require('./synchro');

  async function versPC(methode, chemin, corps, pc = store.chargerConfig().pc) {
    const binaire = corps instanceof Uint8Array;
    let rep;
    try {
      rep = await fetch(pc.url + chemin, {
        method: methode, delai: 4000,
        headers: { Cookie: `jeton=${pc.jeton}`, ...(corps && { 'Content-Type': binaire ? 'application/octet-stream' : 'application/json' }) },
        body: corps && (binaire ? corps : JSON.stringify(corps)),
      });
    } catch { throw new Error('Le PC ne répond pas. Vérifiez qu’il est allumé avec Chat IA ouvert, et que le téléphone est sur le même Wi-Fi.'); }
    if (rep.status === 403) throw new Error('Le PC ne reconnaît plus ce téléphone. Scannez à nouveau son QR code.');
    if (!rep.ok) throw new Error(`Le PC a répondu par une erreur (${rep.status}).`);
    return chemin.startsWith('/images/') ? new Buffer(await rep.arrayBuffer()) : rep.json();
  }
  const distant = {
    etat: () => versPC('GET', '/api/synchro'),
    lire: (t, id) => versPC('GET', `/api/synchro/${t}/${id}`),
    ecrire: (t, o) => versPC('POST', `/api/synchro/${t}`, o),
    supprimer: (t, id) => versPC('DELETE', `/api/synchro/${t}/${id}`),
    lireImage: (n) => versPC('GET', `/images/${n}`),
    ecrireImage: (n, o) => versPC('POST', `/api/image/${n}`, o),
  };
  let enSynchro = null; // une seule synchronisation à la fois
  const synchroniser = () => { enSynchro ||= synchro.exclusif(() => synchro.synchroniser(distant)).then(recevoirCompte).finally(() => { enSynchro = null; }); return enSynchro; };

  // Compte en ligne : mêmes discussions loin du Wi-Fi. Le PC relié le transmet tout seul.
  const { creerNuage, routesNuage } = require('./nuage');
  const nuage = creerNuage({ diffuser, occupe: () => api.occupe(), telephone: true });
  async function recevoirCompte(bilan) {
    try { const { code } = await versPC('GET', '/api/nuage-liaison'); if (code) nuage.reprendre(code)?.catch(() => {}); } catch { /* PC d'une version plus ancienne */ }
    return bilan;
  }

  const ROUTES = [
    ...routesNuage(nuage),
    ['POST', '/api/lier', async ({ corps }) => {
      const pc = { url: new URL(corps.url).origin, jeton: String(corps.jeton) };
      await versPC('GET', '/api/synchro', undefined, pc); // vérifie avant d'enregistrer
      let c = store.chargerConfig();
      if (corps.cles) c = { ...c, ...await versPC('GET', '/api/reglages-ia', undefined, pc) };
      store.sauverConfig(store.normaliserConfig({ ...c, pc }));
      return synchroniser();
    }],
    ['DELETE', '/api/lier', () => { store.sauverConfig({ ...store.chargerConfig(), pc: { url: '', jeton: '' } }); }],
    ['POST', '/api/synchroniser', () => synchroniser()],
    ['POST', '/api/maj', async () => {
      const maj = require('./maj');
      const { disponible, infos, nouvelle } = await maj.chercher(true);
      if (!disponible) return { installe: false };
      P.mettreAJour(maj.adresse(infos.apk.fichier), infos.apk.sha256); // la suite arrive par les événements « maj »
      return { installe: true, version: nouvelle };
    }],
  ];

  /* ---------- API locale, même forme que celle du PC ---------- */

  store.preparer();
  // Copies de sécurité dans Téléchargements/Chat IA, visibles dans l'appli Fichiers du téléphone.
  let numero = 0;
  const deposer = (nom, type, contenu) => new Promise((ok, ko) => {
    const id = String(++numero);
    const fin = quand('depot', (qui, r) => { if (qui !== id) return; fin(); if (r) ko(new Error(r)); else ok(); });
    P.deposer(id, nom, type, contenu);
  });
  const sauvegarde = require('./sauvegarde').creerSauvegarde({
    dossier: () => 'Téléchargements, dossier Chat IA',
    deposer: (nom, contenu) => deposer(nom, 'application/json', contenu),
    lister: () => JSON.parse(P.depots()),
    retirer: (nom) => P.retirerDepot(nom),
  });
  quand('pause', () => sauvegarde.finir());

  const api = require('./routes').creerAPI({ diffuser, sauvegarde, avis: () => '', telephone: true, routes: ROUTES });
  nuage.surveiller(() => (document.hidden ? 60_000 : 5000));
  nuage.reveiller();
  quand('retour', nuage.reveiller);
  quand('pause', nuage.reveiller);
  async function preparer(methode, chemin, corps) {
    const url = new URL(`/api${chemin}`, 'http://x');
    const route = api.trouver(methode, url.pathname);
    if (!route) throw new Error('Fonction disponible uniquement sur le PC.');
    let c = corps ?? {};
    if (c instanceof Blob) c = route.octets ? new Buffer(await c.arrayBuffer()) : JSON.parse((await c.text()).replace(/^\uFEFF/, ''));
    else c = JSON.parse(JSON.stringify(c));
    return { route, ctx: { corps: c, params: url.searchParams, qui: 'telephone' } };
  }
  window.ChatIALocal = {
    quand,
    ecouter: (f) => ecrans.add(f),
    async api(methode, chemin, corps) {
      const { route, ctx } = await preparer(methode, chemin, corps);
      const r = await route.action({ ...route.ids, ...ctx });
      return r === undefined ? null : r;
    },
    async flux(chemin, corps, recevoir) {
      const { route, ctx } = await preparer('POST', chemin, corps);
      const reponse = /^\/chats\/([a-f0-9]{12})\/generer$/.exec(chemin);
      const executer = api.reserver(route);
      const visages = /^\/persos\/([a-f0-9]{12})\/expressions$/.exec(chemin);
      const monde = chemin === '/mondes';
      if (!reponse && !visages && !monde) return executer(ctx, (type, d = {}) => recevoir({ type, ...structuredClone(d) }));
      // Une réplique ou une série de visages : l'appli reste éveillée en arrière-plan et prévient à la fin.
      const prevenir = localStorage.getItem('chat-ia2.notif') !== 'false';
      let titre = 'Chat IA';
      let texte = '';
      P.occuper(prevenir);
      try {
        await executer(ctx, (type, d = {}) => {
          if (type === 'fin' && monde) texte = 'Votre monde est prêt.';
          else if (type === 'fin' && visages) { titre = store.lire('persos', visages[1])?.name || titre; texte = 'Ses expressions sont prêtes.'; } else if (type === 'fin' && !d.annule) { titre = store.lire('persos', d.message.perso)?.name || titre; texte = d.message.content.replace(/[*_]/g, '').slice(0, 300); }
          if (type === 'erreur' && !d.annule) texte = `${monde ? 'Le monde n’est pas créé.' : visages ? 'Les expressions ne sont pas terminées.' : 'La réponse n’est pas arrivée.'} ${d.message}`.slice(0, 300);
          recevoir({ type, ...structuredClone(d) });
        });
      } finally { P.finir(titre, prevenir ? texte : '', reponse ? reponse[1] : ''); }
      return undefined;
    },
    lien: () => P.lien(),
    aOuvrir: () => P.aOuvrir(),
    vibrer: () => P.vibrer(),
    barres: (couleur, clair) => P.barres(couleur, clair),
    verrou: () => P.verrou(),
    verrouiller: (oui) => P.verrouiller(oui),
    enregistrerImage: (nom) => deposer(`image-${nom}`, { png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' }[nom.split('.')[1]], nom),
    enregistrer: (f) => deposer(f.fichier, f.type, f.contenu),
    ouvrirDossier: () => P.ouvrirDepots(),
    veiller: (oui) => P.veiller(oui),
  };
})();
