'use strict';
// serveur.js : sert l'interface et l'API locale.
// Écoute sur ce PC uniquement (127.0.0.1). L'accès depuis le téléphone est
// désactivé par défaut ; une fois activé, il exige le jeton contenu dans le QR code.

if (Number(process.versions.node.split('.')[0]) < 18) {
  console.error('Node 18 ou plus récent est nécessaire : https://nodejs.org');
  process.exit(1);
}

// Ce fichier tourne deux fois : un gardien très simple, et le serveur lui-même.
// Après une mise à jour, le serveur s'arrête avec le code 75 et le gardien relance le
// nouveau. Si celui-ci plante au démarrage, le gardien remet l'ancienne version.
const EST_EXE = !/^(node|nodejs|bun)([-_\d.].*)?$/.test(require('path').basename(process.execPath).toLowerCase().replace(/\.exe$/, ''));
if (!EST_EXE && !process.env.CHATIA_SERVEUR) garder();
else servir();

function garder() {
  const { spawn } = require('child_process');
  const { revenir } = require('./lib/maj'); // chargé maintenant : reste celui de la version qui marche
  let essai = 0; // heure du démarrage d'une version tout juste installée
  let enfant;
  const lancer = (options) => {
    enfant = spawn(process.execPath, [__filename, ...options], { stdio: 'inherit', env: { ...process.env, CHATIA_SERVEUR: '1' } });
    enfant.on('exit', (code) => {
      if (code === 75) {
        essai = Date.now();
        lancer(['--sans-fenetre']);
      } else if (code && essai && Date.now() - essai < 15000 && revenir(__dirname)) {
        console.error('La nouvelle version n’a pas démarré : l’ancienne est remise en place.');
        essai = 0;
        lancer(['--sans-fenetre']);
      } else process.exit(code ?? 0);
    });
  };
  for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => enfant.kill());
  lancer(process.argv.slice(2));
}

function servir() {
  const http = require('http');
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const crypto = require('crypto');
  const { spawn } = require('child_process');
  const store = require('./lib/store');
  const synchro = require('./lib/synchro');
  const maj = require('./lib/maj');
  const { creerSauvegarde, lieuPC } = require('./lib/sauvegarde');
  const { creerAPI } = require('./lib/routes');
  const { typeImage } = require('./lib/api');
  const { qrSVG } = require('./lib/qr');
  const { creerNuage, routesNuage } = require('./lib/nuage');

  const PUBLIC = path.join(store.RACINE, 'public');
  const TYPES = {
    '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
    '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.apk': 'application/vnd.android.package-archive', '.webmanifest': 'application/manifest+json',
    '.png': 'image/png', '.jpg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  };
  const TYPES_SYNCHRO = ['persos', 'chats'];
  const port = store.chargerConfig().port;

  /* ---------- Réseau local ---------- */

  // Adresses IPv4 du PC ; les cartes virtuelles (WSL, VirtualBox, VPN…) passent en dernier.
  function adresses() {
    const virtuelle = /vethernet|virtual|vmware|vbox|docker|wsl|tailscale|zerotier|hamachi|vpn|tun|tap/i;
    return Object.entries(os.networkInterfaces())
      .flatMap(([nom, l]) => (l || []).filter((a) => (a.family === 'IPv4' || a.family === 4) && !a.internal)
        .map((a) => ({ ip: a.address, nom, rang: (virtuelle.test(nom) ? 10 : 0) + (a.address.startsWith('192.168.') ? 0 : a.address.startsWith('169.254.') ? 20 : 1) })))
      .sort((a, b) => a.rang - b.rang);
  }

  const ecoutes = new Map(); // ip -> serveur ouvert sur le réseau local
  async function ajusterReseau() {
    const voulues = store.chargerConfig().reseau ? adresses().map((a) => a.ip) : [];
    for (const [ip, s] of ecoutes) {
      if (voulues.includes(ip)) continue;
      s.close();
      s.closeAllConnections?.();
      ecoutes.delete(ip);
    }
    for (const ip of voulues) {
      if (ecoutes.has(ip)) continue;
      const s = http.createServer(traiter);
      const ok = await new Promise((r) => { s.once('error', () => r(false)); s.listen(port, ip, () => r(true)); });
      if (ok) ecoutes.set(ip, s);
    }
  }

  const egal = (a, b) => {
    const x = crypto.createHash('sha256').update(String(a)).digest();
    return crypto.timingSafeEqual(x, crypto.createHash('sha256').update(String(b)).digest());
  };

  // Dit si la requête vient de ce PC, d'un téléphone autorisé, ou de personne de connu.
  // Le contrôle de l'en-tête Host bloque les sites web qui tenteraient d'atteindre l'appli.
  function identifier(req) {
    const host = req.headers.host || '';
    const source = (req.socket.remoteAddress || '').replace(/^::ffff:/, '');
    if (source === '127.0.0.1' && [`127.0.0.1:${port}`, `localhost:${port}`].includes(host)) return 'local';
    if (!ecoutes.has(host.replace(/:\d+$/, ''))) return null;
    const jeton = /(?:^|;\s*)jeton=([^;]+)/.exec(req.headers.cookie || '')?.[1];
    return jeton && egal(jeton, store.chargerConfig().jeton) ? 'telephone' : null;
  }

  /* ---------- Événements vers les écrans ouverts ---------- */

  const ecrans = new Set();
  const diffuser = (e) => { for (const r of ecrans) r.write(`data: ${JSON.stringify(e)}\n\n`); };

  // Surveille les fichiers : un changement fait au téléphone ou en ligne de
  // commande s'affiche aussi sur le PC.
  function surveiller() {
    for (const type of ['persos', 'chats']) {
      const attente = new Map();
      fs.watch(store.DOSSIERS[type], (_, f) => {
        const id = /^([a-f0-9]{12})\.json$/.exec(f || '')?.[1];
        if (!id) return;
        clearTimeout(attente.get(id));
        attente.set(id, setTimeout(() => { attente.delete(id); diffuser({ type, id }); sauvegarde.programmer(); nuage.change(); }, 150));
      }).on('error', () => {});
    }
  }

  /* ---------- API ---------- */

  function lireCorps(req, max) {
    return new Promise((ok, ko) => {
      const morceaux = [];
      let taille = 0;
      req.on('data', (d) => {
        taille += d.length;
        if (taille > max) { ko(Object.assign(new Error('Fichier trop volumineux.'), { statut: 413 })); req.destroy(); } else morceaux.push(d);
      });
      req.on('end', () => ok(Buffer.concat(morceaux)));
      req.on('error', ko);
    });
  }

  // Routes propres au PC : accès du téléphone, synchronisation, arrêt.
  const sauvegarde = creerSauvegarde(lieuPC());
  const nuage = creerNuage({ diffuser, occupe: () => api.occupe() });
  const ROUTES_PC = [
    ...routesNuage(nuage),
    // Réservé à ce PC : accès du téléphone et arrêt.
    ['GET', '/api/telephone', () => etatTelephone(), { local: true }],
    ['POST', '/api/telephone', async ({ corps }) => {
      const c = store.chargerConfig();
      if (typeof corps.actif === 'boolean') c.reseau = corps.actif;
      if (corps.renouveler) c.jeton = ''; // un nouveau jeton est créé : les anciens appareils sont déconnectés
      store.sauverConfig(store.normaliserConfig(c));
      return etatTelephone();
    }, { local: true }],
    ['POST', '/api/maj', async () => {
      if (EST_EXE) throw new Error('La version .exe ne se met pas à jour seule : lancez ui.bat avec Node, ou recréez le .exe.');
      const r = await maj.installer(store.RACINE);
      if (r.installe) setTimeout(() => process.exit(75), 300); // le gardien relance la nouvelle version
      return r;
    }, { local: true }],
    ['POST', '/api/ouvrir-sauvegardes', () => {
      const d = sauvegarde.etat().dossier;
      fs.mkdirSync(d, { recursive: true });
      if (process.platform === 'win32') spawn('explorer.exe', [d], { detached: true, stdio: 'ignore' }).on('error', () => {}).unref();
    }, { local: true }],
    ['POST', '/api/quitter', async () => { await sauvegarde.finir(); setTimeout(() => process.exit(0), 200); }, { local: true }],

    // Synchronisation de l'application Android.
    ['GET', '/api/jeton', () => ({ jeton: store.chargerConfig().jeton, apk: fs.existsSync(path.join(store.RACINE, 'ChatIA.apk')) })],
    ['GET', '/api/synchro', () => ({ ...synchro.inventaire(), images: fs.readdirSync(store.DOSSIERS.images).filter(store.imageValide) })],
    ['GET', '/api/synchro/:id/:id2', ({ id, id2 }) => (TYPES_SYNCHRO.includes(id) ? store.lire(id, id2) : null)],
    ['POST', '/api/synchro/:id', ({ id, corps }) => {
      if (id === 'images') throw new Error('Type inconnu.');
      if (!TYPES_SYNCHRO.includes(id) || !/^[a-f0-9]{12}$/.test(corps.id)) throw new Error('Élément refusé.');
      store.ecrire(id, corps);
    }],
    ['DELETE', '/api/synchro/:id/:id2', ({ id, id2 }) => { if (id === 'persos') store.effacer(id, id2); else if (id === 'chats') store.supprimer(id, id2); }],
    ['POST', '/api/image/:id', ({ id, corps }) => {
      if (!typeImage(corps)) throw new Error('Image refusée.');
      store.poserImage(id, corps);
    }, { octets: true }],
    // Copie des réglages d'IA vers le téléphone, clés comprises, à la demande de l'utilisateur.
    ['GET', '/api/reglages-ia', () => {
      const { preset, base, model, key, profils, image, moi, sys, secours, longueur } = store.chargerConfig();
      return { preset, base, model, key, profils, image, moi, sys, secours, longueur };
    }],
  ];

  // Un téléphone relié par le Wi-Fi reçoit aussi le compte en ligne : rien à recopier.
  ROUTES_PC.push(['GET', '/api/nuage-liaison', () => (nuage.etat().actif ? nuage.code() : { code: '' })]);

  async function etatTelephone() {
    await ajusterReseau();
    const c = store.chargerConfig();
    return {
      actif: c.reseau,
      apk: fs.existsSync(path.join(store.RACINE, 'ChatIA.apk')),
      liens: c.reseau ? adresses().filter((a) => ecoutes.has(a.ip)).map((a) => {
        const url = `http://${a.ip}:${port}/?jeton=${c.jeton}`;
        return { nom: a.nom, url, svg: qrSVG(url) };
      }) : [],
    };
  }

  const api = creerAPI({ diffuser, sauvegarde, avis: () => avisDemarrage, routes: ROUTES_PC });

  /* ---------- Requêtes ---------- */

  const repondreJSON = (res, statut, donnees) => {
    res.writeHead(statut, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(donnees ?? null));
  };

  function servirFichier(res, f, duree) {
    fs.readFile(f, (e, octets) => {
      if (e) { res.writeHead(404); return res.end('Introuvable'); }
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream', 'Cache-Control': duree });
      return res.end(octets);
    });
  }

  async function traiter(req, res) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'");
    try {
      const url = new URL(req.url, 'http://x');
      // Arrivée par le QR code : le jeton passe dans un cookie et disparaît de l'adresse.
      if (url.searchParams.has('jeton') && ecoutes.has((req.headers.host || '').replace(/:\d+$/, ''))) {
        const bon = egal(url.searchParams.get('jeton'), store.chargerConfig().jeton);
        if (bon) {
          res.writeHead(302, { 'Set-Cookie': `jeton=${store.chargerConfig().jeton}; HttpOnly; SameSite=Lax; Path=/; Max-Age=31536000`, Location: '/' });
          return res.end();
        }
      }
      const qui = identifier(req);
      if (!qui) {
        res.writeHead(403, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end('<!DOCTYPE html><meta name="viewport" content="width=device-width"><title>Chat IA</title><p style="font:18px sans-serif;padding:24px">Accès réservé. Sur le PC, ouvrez Chat IA, Réglages, Téléphone, puis scannez le QR code.</p>');
      }
      if (!['GET', 'HEAD'].includes(req.method) && req.headers.origin && req.headers.origin !== `http://${req.headers.host}`) {
        return repondreJSON(res, 403, { erreur: 'Origine refusée.' });
      }

      if (url.pathname === '/api/evenements') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
        res.write(': ok\n\n');
        ecrans.add(res);
        nuage.reveiller(); // une fenêtre s'ouvre : on regarde tout de suite les nouveautés
        return req.on('close', () => ecrans.delete(res));
      }
      if (url.pathname.startsWith('/api/')) {
        const route = api.trouver(req.method, decodeURIComponent(url.pathname));
        if (!route) return repondreJSON(res, 404, { erreur: 'Adresse inconnue.' });
        if (route.local && qui !== 'local') return repondreJSON(res, 403, { erreur: 'Réglage disponible uniquement sur le PC.' });
        let corps = {};
        if (['POST', 'PATCH'].includes(req.method)) {
          const brut = await lireCorps(req, /^\/api\/(importer|synchro)/.test(url.pathname) ? 300e6 : 25e6);
          if (route.octets) corps = brut;
          else if (brut.length) {
            try { corps = JSON.parse(brut.toString('utf8').replace(/^\uFEFF/, '')); } catch { throw new Error('Ce fichier n’est pas un JSON valide.'); }
            if (!corps || typeof corps !== 'object') corps = {};
          }
        }
        const ctx = { corps, params: url.searchParams, qui };
        if (route.flux) { // une ligne JSON par étape. Si l'écran se ferme, le travail continue et reste enregistré.
          const executer = api.reserver(route);
          res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' });
          await executer(ctx, (type, d = {}) => { if (!res.destroyed) res.write(JSON.stringify({ type, ...d }) + '\n'); });
          return res.end();
        }
        const r = await route.action({ ...route.ids, ...ctx });
        if (r?.fichier) {
          res.writeHead(200, { 'Content-Type': `${r.type}; charset=utf-8`, 'Content-Disposition': `attachment; filename="${r.fichier}"` });
          return res.end(r.contenu);
        }
        return repondreJSON(res, 200, r);
      }
      if (url.pathname === '/ChatIA.apk') return servirFichier(res, path.join(store.RACINE, 'ChatIA.apk'), 'no-store');
      if (url.pathname.startsWith('/images/')) {
        const f = store.cheminImage(url.pathname.slice(8));
        if (f) return servirFichier(res, f, 'private, max-age=31536000, immutable');
      }
      const f = path.join(PUBLIC, path.normalize(url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname)));
      if (!f.startsWith(PUBLIC + path.sep)) { res.writeHead(404); return res.end('Introuvable'); }
      return servirFichier(res, f, 'no-cache');
    } catch (e) {
      if (!res.headersSent) repondreJSON(res, e.statut || 400, { erreur: e.message });
      else res.end();
    }
    return undefined;
  }

  /* ---------- Démarrage ---------- */

  // Ouvre la fenêtre de l'application : Edge sans barre d'adresse, sinon le navigateur par défaut.
  function ouvrirFenetre() {
    const url = `http://127.0.0.1:${port}/`;
    if (process.platform !== 'win32') return console.log(`Ouvrez ${url}`);
    const edge = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean)
      .map((d) => path.join(d, 'Microsoft', 'Edge', 'Application', 'msedge.exe')).find((f) => fs.existsSync(f));
    const p = edge ? spawn(edge, [`--app=${url}`], { detached: true, stdio: 'ignore' }) : spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' });
    p.on('error', () => console.log(`Ouvrez ${url} dans votre navigateur.`));
    return p.unref();
  }

  // Sous Windows : une icône sur le Bureau et dans le menu Démarrer, créée une seule fois.
  function installerRaccourcis() {
    const exe = path.join(store.RACINE, 'outils', 'Chat-IA.exe');
    const fait = path.join(store.DATA, 'raccourcis.txt');
    if (process.platform !== 'win32' || !fs.existsSync(exe)) return;
    try { if (fs.readFileSync(fait, 'utf8') === exe) return; } catch { /* première fois, ou dossier déplacé */ }
    spawn(exe, ['--raccourcis'], { stdio: 'ignore' }).on('error', () => {}).on('exit', (code) => { if (code === 0) fs.writeFileSync(fait, exe); });
  }

  // Lancée par son icône, l'application se ferme avec sa dernière fenêtre. Elle reste en
  // arrière-plan seulement si la connexion du téléphone par le Wi-Fi est autorisée.
  function fermerAvecLaFenetre() {
    let vu = 0;
    const attente = Number(process.env.CHATIA_ATTENTE) || 45_000;
    setInterval(async () => {
      if (ecrans.size) { vu = Date.now(); return; }
      if (!vu || Date.now() - vu < attente || api.occupe() || store.chargerConfig().reseau) return;
      vu = Infinity;
      await nuage.reveiller();
      await sauvegarde.finir().catch(() => {});
      if (ecrans.size) vu = Date.now(); // rouverte entre-temps
      else process.exit(0);
    }, 2000);
  }

  let avisDemarrage = '';
  const fenetre = !process.argv.includes('--sans-fenetre');
  const principal = http.createServer(traiter);
  principal.on('error', (e) => {
    if (e.code !== 'EADDRINUSE') { console.error(e.message); process.exit(1); }
    // Port occupé : si c'est déjà Chat IA, on ouvre simplement une fenêtre.
    http.get({ host: '127.0.0.1', port, path: '/api/etat' }, (r) => {
      r.resume();
      if (r.statusCode === 200) {
        console.log('Chat IA est déjà lancé.');
        if (fenetre) ouvrirFenetre();
        setTimeout(() => process.exit(0), 500);
      } else echecPort();
    }).on('error', echecPort);
  });
  function echecPort() {
    console.error(`Le port ${port} est utilisé par un autre programme. Changez "port" dans config.json.`);
    process.exit(1);
  }
  principal.listen(port, '127.0.0.1', async () => {
    avisDemarrage = store.preparer();
    surveiller();
    nuage.surveiller(() => (ecrans.size ? 5000 : 60_000));
    nuage.reveiller();
    await ajusterReseau();
    console.log(`Chat IA est lancé : http://127.0.0.1:${port}\nFermez cette fenêtre pour l’arrêter.`);
    if (avisDemarrage) console.log(avisDemarrage);
    if (fenetre) ouvrirFenetre();
    installerRaccourcis();
    if (process.env.CHATIA_APPLI) fermerAvecLaFenetre();
  });
}
