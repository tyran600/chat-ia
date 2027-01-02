package fr.chatia.app;

import android.Manifest;
import android.app.Activity;
import android.app.DownloadManager;
import android.app.KeyguardManager;
import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.ContentUris;
import android.content.ContentValues;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.speech.tts.Voice;
import android.util.Base64;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Coquille Android de Chat IA. Le moteur et l'interface sont les mêmes que sur le PC ;
 * cette classe leur fournit les fichiers, le réseau, la voix et le micro du téléphone.
 */
public class MainActivity extends Activity {
    private static final String HOTE = "appassets.androidplatform.net"; // adresse réservée aux pages internes, jamais sur le réseau
    private static final int CHOISIR = 1, MICRO = 3, VERROU = 4, NOTIFICATIONS = 5;
    private static final long DELAI_VERROU = 30000; // absence au-delà de laquelle l'appli se reverrouille
    private static final Uri TELECHARGEMENTS = Uri.parse("content://media/external/downloads"); // Android 10+
    private static final String DEPOTS = "Download/Chat IA/";

    private static MainActivity ouverte; // pour que l'installation puisse prévenir la page
    private WebView web;
    private File racine;
    private TextToSpeech parole;
    private volatile boolean parolePrete;
    private SpeechRecognizer oreille;
    private ValueCallback<Uri[]> choixFichier;
    private String lien = "", aOuvrir = "";
    private SharedPreferences reglages;
    private View rideau; // cache la page tant que l'appli est verrouillée
    private boolean deverrouille, demandeEnCours, visible;
    private long depart;
    private volatile boolean occupe; // une réponse est en cours
    private final ExecutorService depots = Executors.newSingleThreadExecutor(); // écritures dans l'ordre
    private final ExecutorService reseau = Executors.newCachedThreadPool();
    private final Map<String, HttpURLConnection> requetes = new ConcurrentHashMap<String, HttpURLConnection>();

    @Override
    protected void onCreate(Bundle etat) {
        super.onCreate(etat);
        ouverte = this;
        try { racine = getFilesDir().getCanonicalFile(); } catch (IOException e) { racine = getFilesDir(); }
        reglages = getSharedPreferences("appli", MODE_PRIVATE);
        Veille.creerCanaux(this);
        lireLien(getIntent());
        web = new WebView(this);
        web.setBackgroundColor(0xff0e1015);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMediaPlaybackRequiresUserGesture(false);
        web.addJavascriptInterface(new Pont(), "Pont");
        web.setWebViewClient(new Pages());
        web.setWebChromeClient(new Fenetres());
        FrameLayout cadre = new FrameLayout(this);
        cadre.addView(web);
        FrameLayout r = new FrameLayout(this);
        r.setBackgroundColor(0xff0e1015);
        r.setClickable(true);
        Button b = new Button(this);
        b.setText("Déverrouiller");
        b.setOnClickListener(new View.OnClickListener() { @Override public void onClick(View v) { demanderCode(); } });
        r.addView(b, new FrameLayout.LayoutParams(-2, -2, Gravity.CENTER));
        cadre.addView(r);
        rideau = r;
        setContentView(cadre);
        montrerVerrou();
        parole = new TextToSpeech(this, new TextToSpeech.OnInitListener() {
            @Override public void onInit(int statut) {
                parolePrete = statut == TextToSpeech.SUCCESS;
                if (!parolePrete) return;
                parole.setLanguage(Locale.FRANCE);
                parole.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                    @Override public void onStart(String id) { }
                    @Override public void onDone(String id) { signaler("parole", id, "fin"); }
                    @Override public void onError(String id) { signaler("parole", id, "fin"); }
                    @Override public void onStop(String id, boolean interrompu) { signaler("parole", id, "fin"); }
                });
                signaler("voix", "", "");
            }
        });
        web.loadUrl("https://" + HOTE + "/");
    }

    private void lireLien(Intent i) {
        Uri u = i == null ? null : i.getData();
        if (u != null && "chatia".equals(u.getScheme())) lien = u.toString();
        if (i != null && i.hasExtra("chat")) aOuvrir = i.getStringExtra("chat");
    }

    @Override
    protected void onNewIntent(Intent i) {
        super.onNewIntent(i);
        lireLien(i);
        signaler("lien", "", "");
        signaler("ouvrir", "", "");
    }

    @Override
    protected void onResume() {
        super.onResume();
        visible = true;
        Veille.arreter();
        getSystemService(NotificationManager.class).cancel(2);
        if (verrouille() && depart > 0 && System.currentTimeMillis() - depart > DELAI_VERROU) deverrouille = false;
        depart = 0;
        montrerVerrou();
        if (verrouille() && !deverrouille && !demandeEnCours) demanderCode();
        signaler("retour", "", "");
    }

    @Override
    protected void onPause() {
        signaler("pause", "", ""); // dernière chance de copier ce qui attendait
        if (occupe) Veille.commencer(this); // la réponse finira même écran éteint
        super.onPause();
    }

    @Override
    protected void onStop() {
        visible = false;
        if (!demandeEnCours) depart = System.currentTimeMillis();
        super.onStop();
    }

    /* ---------- Verrouillage : l'empreinte ou le code du téléphone ---------- */

    private boolean verrouille() { return reglages.getBoolean("verrou", false); }

    private void montrerVerrou() {
        boolean cache = verrouille() && !deverrouille;
        rideau.setVisibility(cache ? View.VISIBLE : View.GONE);
        web.setVisibility(cache ? View.INVISIBLE : View.VISIBLE);
        // Cache aussi l'aperçu dans la liste des applis récentes.
        if (Build.VERSION.SDK_INT >= 33) setRecentsScreenshotEnabled(!verrouille());
        else if (verrouille()) getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
    }

    @SuppressWarnings("deprecation")
    private void demanderCode() {
        Intent i = getSystemService(KeyguardManager.class).createConfirmDeviceCredentialIntent("Chat IA", "Déverrouillez pour ouvrir vos conversations");
        if (i == null) { // le téléphone n'a plus de code : rien à vérifier
            deverrouille = true;
            montrerVerrou();
            return;
        }
        demandeEnCours = true;
        startActivityForResult(i, VERROU);
    }

    private void notifier(String titre, String texte, String chat) {
        if (visible || (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED)) return;
        Intent i = new Intent(this, MainActivity.class).putExtra("chat", chat);
        PendingIntent ouvrir = PendingIntent.getActivity(this, 2, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        String t = verrouille() ? "Nouvelle réponse" : texte; // verrouillée : rien de la conversation n'apparaît
        getSystemService(NotificationManager.class).notify(2, new Notification.Builder(this, Veille.REPONSES)
            .setSmallIcon(android.R.drawable.stat_notify_chat).setContentTitle(verrouille() ? "Chat IA" : titre).setContentText(t)
            .setStyle(new Notification.BigTextStyle().bigText(t)).setAutoCancel(true).setContentIntent(ouvrir).build());
    }

    /** Fichier déjà déposé sous ce nom par cette installation, ou null. */
    private Uri trouverDepot(String nom) {
        Cursor c = getContentResolver().query(TELECHARGEMENTS, new String[]{"_id"}, "_display_name=? AND relative_path=?", new String[]{nom, DEPOTS}, null);
        if (c == null) return null;
        try { return c.moveToFirst() ? ContentUris.withAppendedId(TELECHARGEMENTS, c.getLong(0)) : null; } finally { c.close(); }
    }

    /** Avant Android 10 : dossier de l'appli sur le stockage partagé, sans permission. */
    private File dossierAncien() {
        File d = new File(getExternalFilesDir(null), "Chat IA");
        d.mkdirs();
        return d;
    }

    @Override
    public void onBackPressed() {
        if (web.canGoBack()) web.goBack();
        else moveTaskToBack(true); // l'appli reste prête, une réponse en cours peut finir
    }

    @Override
    protected void onDestroy() {
        if (ouverte == this) ouverte = null;
        if (oreille != null) oreille.destroy();
        if (parole != null) parole.shutdown();
        reseau.shutdownNow();
        depots.shutdown(); // laisse finir une copie en cours
        web.destroy();
        super.onDestroy();
    }

    /** Envoie un événement à la page. */
    private void signaler(final String type, final String id, final String donnee) {
        runOnUiThread(new Runnable() {
            @Override public void run() {
                if (web == null || isDestroyed()) return;
                web.evaluateJavascript("window.__pont&&__pont(" + JSONObject.quote(type) + "," + JSONObject.quote(id) + "," + JSONObject.quote(donnee) + ")", null);
            }
        });
    }

    static void signalerMaj(String etat) { if (ouverte != null) ouverte.signaler("maj", "", etat); }

    /* ---------- Pages ---------- */

    private class Pages extends WebViewClient {
        @Override
        public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
            Uri u = r.getUrl();
            if (!HOTE.equals(u.getHost())) return null;
            String p = u.getPath() == null || u.getPath().equals("/") ? "/index.html" : u.getPath();
            Map<String, String> t = new HashMap<String, String>();
            t.put("Content-Security-Policy", "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'");
            t.put("Cache-Control", "no-cache");
            try {
                InputStream f;
                if (p.matches("/images/[a-f0-9]{12}\\.(png|jpg|gif|webp)")) f = new FileInputStream(new File(racine, "data" + p));
                else if (p.contains("..")) throw new IOException();
                else f = getAssets().open("public" + p);
                return new WebResourceResponse(typeDe(p), p.matches(".*\\.(html|js|css)") ? "utf-8" : null, 200, "OK", t, f);
            } catch (IOException e) {
                return new WebResourceResponse("text/plain", "utf-8", 404, "Introuvable", t, new ByteArrayInputStream(new byte[0]));
            }
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
            Uri u = r.getUrl();
            if (HOTE.equals(u.getHost())) return false;
            if ("https".equals(u.getScheme()) || "http".equals(u.getScheme())) { // les liens externes s'ouvrent dans le navigateur
                try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (RuntimeException e) { /* aucun navigateur */ }
            }
            return true;
        }
    }

    private static String typeDe(String p) {
        if (p.endsWith(".html")) return "text/html";
        if (p.endsWith(".js")) return "text/javascript";
        if (p.endsWith(".css")) return "text/css";
        if (p.endsWith(".svg")) return "image/svg+xml";
        if (p.endsWith(".woff2")) return "font/woff2";
        if (p.endsWith(".png")) return "image/png";
        if (p.endsWith(".jpg")) return "image/jpeg";
        if (p.endsWith(".gif")) return "image/gif";
        if (p.endsWith(".webp")) return "image/webp";
        return "application/octet-stream";
    }

    private class Fenetres extends WebChromeClient {
        @Override
        public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> retour, FileChooserParams p) {
            if (choixFichier != null) choixFichier.onReceiveValue(null);
            choixFichier = retour;
            boolean image = p.getAcceptTypes().length > 0 && p.getAcceptTypes()[0].startsWith("image");
            Intent i = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType(image ? "image/*" : "*/*");
            try { startActivityForResult(i, CHOISIR); } catch (RuntimeException e) { choixFichier = null; return false; }
            return true;
        }
    }

    @Override
    protected void onActivityResult(int demande, int resultat, Intent i) {
        super.onActivityResult(demande, resultat, i);
        if (demande == VERROU) { // appelé juste avant onResume
            deverrouille = resultat == RESULT_OK;
            montrerVerrou();
            web.post(new Runnable() { @Override public void run() { demandeEnCours = false; } });
            return;
        }
        Uri u = resultat == RESULT_OK && i != null ? i.getData() : null;
        if (demande == CHOISIR && choixFichier != null) {
            choixFichier.onReceiveValue(u == null ? null : new Uri[]{u});
            choixFichier = null;
        }
    }

    @Override
    public void onRequestPermissionsResult(int demande, String[] p, int[] r) {
        if (demande != MICRO) return;
        if (r.length > 0 && r[0] == PackageManager.PERMISSION_GRANTED) ecouterMaintenant();
        else signaler("ecoute", "erreur", "Micro refusé. Autorisez-le dans les réglages Android de Chat IA.");
    }

    /* ---------- Micro ---------- */

    private void ecouterMaintenant() {
        if (!SpeechRecognizer.isRecognitionAvailable(this)) {
            signaler("ecoute", "erreur", "Aucun service de reconnaissance vocale sur ce téléphone. Installez l’application Google.");
            return;
        }
        if (oreille != null) oreille.destroy();
        oreille = SpeechRecognizer.createSpeechRecognizer(this);
        oreille.setRecognitionListener(new RecognitionListener() {
            private String premier(Bundle b) {
                ArrayList<String> l = b.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
                return l == null || l.isEmpty() ? "" : l.get(0);
            }
            @Override public void onPartialResults(Bundle b) { signaler("ecoute", "partiel", premier(b)); }
            @Override public void onResults(Bundle b) { signaler("ecoute", "final", premier(b)); }
            @Override public void onError(int e) {
                if (e == SpeechRecognizer.ERROR_NO_MATCH || e == SpeechRecognizer.ERROR_SPEECH_TIMEOUT) signaler("ecoute", "final", "");
                else if (e == SpeechRecognizer.ERROR_NETWORK || e == SpeechRecognizer.ERROR_NETWORK_TIMEOUT) signaler("ecoute", "erreur", "La reconnaissance vocale a besoin d’Internet.");
                else signaler("ecoute", "erreur", "L’écoute n’a pas fonctionné (code " + e + ").");
            }
            @Override public void onReadyForSpeech(Bundle b) { }
            @Override public void onBeginningOfSpeech() { }
            @Override public void onRmsChanged(float v) { }
            @Override public void onBufferReceived(byte[] b) { }
            @Override public void onEndOfSpeech() { }
            @Override public void onEvent(int t, Bundle b) { }
        });
        Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE, "fr-FR")
            .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
        oreille.startListening(i);
    }

    /* ---------- Fonctions offertes à la page ---------- */

    private class Pont {
        /** Chemin dans le dossier privé de l'appli ; toute sortie du dossier est refusée. */
        private File f(String chemin) throws IOException {
            File x = new File(racine, chemin).getCanonicalFile();
            if (!x.equals(racine) && !x.getPath().startsWith(racine.getPath() + File.separator)) throw new IOException("Chemin refusé");
            return x;
        }

        private byte[] octets(File x) throws IOException {
            InputStream i = new FileInputStream(x);
            try { return tout(i); } finally { i.close(); }
        }

        @JavascriptInterface public String lire(String chemin, boolean binaire) {
            try {
                byte[] b = octets(f(chemin));
                return binaire ? Base64.encodeToString(b, Base64.NO_WRAP) : new String(b, "UTF-8");
            } catch (IOException e) { return null; }
        }

        @JavascriptInterface public String ecrire(String chemin, String contenu, boolean binaire) {
            try {
                FileOutputStream o = new FileOutputStream(f(chemin));
                try {
                    o.write(binaire ? Base64.decode(contenu, Base64.DEFAULT) : contenu.getBytes("UTF-8"));
                    o.getFD().sync();
                } finally { o.close(); }
                return "";
            } catch (IOException e) { return String.valueOf(e.getMessage()); }
        }

        @JavascriptInterface public String infos(String chemin) {
            try {
                File x = f(chemin);
                return x.exists() ? x.lastModified() + ":" + x.length() : "";
            } catch (IOException e) { return ""; }
        }

        @JavascriptInterface public String lister(String chemin) {
            try {
                String[] l = f(chemin).list();
                JSONArray a = new JSONArray();
                if (l != null) for (String n : l) a.put(n);
                return a.toString();
            } catch (IOException e) { return "[]"; }
        }

        @JavascriptInterface public boolean renommer(String a, String b) {
            try { return f(a).renameTo(f(b)); } catch (IOException e) { return false; }
        }

        @JavascriptInterface public boolean supprimer(String chemin) {
            try { return f(chemin).delete(); } catch (IOException e) { return false; }
        }

        @JavascriptInterface public boolean dossier(String chemin) {
            try { File x = f(chemin); return x.isDirectory() || x.mkdirs(); } catch (IOException e) { return false; }
        }

        /** Requête HTTP. La réponse revient par événements : tete, puis corps en morceaux, puis fin ou erreur. */
        @JavascriptInterface public void requete(final String id, final String methode, final String url, final String entetes, final String corps, final int delai) {
            reseau.execute(new Runnable() {
                @Override public void run() {
                    HttpURLConnection c = null;
                    try {
                        URL u = new URL(url);
                        if (!"https".equals(u.getProtocol()) && !"http".equals(u.getProtocol())) throw new IOException("Adresse refusée");
                        c = (HttpURLConnection) u.openConnection();
                        requetes.put(id, c);
                        c.setConnectTimeout(delai);
                        c.setReadTimeout(155000); // les images peuvent prendre 150 s
                        c.setRequestMethod(methode);
                        c.setUseCaches(false);
                        JSONObject e = new JSONObject(entetes);
                        for (Iterator<String> k = e.keys(); k.hasNext();) { String n = k.next(); c.setRequestProperty(n, e.getString(n)); }
                        if (corps != null && corps.length() > 0) {
                            byte[] b = Base64.decode(corps, Base64.DEFAULT);
                            c.setDoOutput(true);
                            c.setFixedLengthStreamingMode(b.length);
                            OutputStream o = c.getOutputStream();
                            o.write(b);
                            o.close();
                        }
                        int statut = c.getResponseCode();
                        JSONObject t = new JSONObject();
                        for (Map.Entry<String, List<String>> h : c.getHeaderFields().entrySet()) if (h.getKey() != null) t.put(h.getKey().toLowerCase(Locale.ROOT), h.getValue().get(0));
                        signaler("http", id, "T" + new JSONObject().put("statut", statut).put("entetes", t).toString());
                        InputStream i = statut >= 400 ? c.getErrorStream() : c.getInputStream();
                        if (i != null) {
                            byte[] b = new byte[65536];
                            for (int n; (n = i.read(b)) > 0;) signaler("http", id, "D" + Base64.encodeToString(b, 0, n, Base64.NO_WRAP));
                            i.close();
                        }
                        signaler("http", id, "F");
                    } catch (Exception e) {
                        signaler("http", id, "E" + e.getClass().getSimpleName() + ": " + e.getMessage());
                    } finally {
                        requetes.remove(id);
                        if (c != null) c.disconnect();
                    }
                }
            });
        }

        @JavascriptInterface public void annuler(String id) {
            final HttpURLConnection c = requetes.remove(id);
            if (c != null) reseau.execute(new Runnable() { @Override public void run() { c.disconnect(); } });
        }

        @JavascriptInterface public String voix() {
            JSONArray a = new JSONArray();
            try {
                if (parolePrete) for (Voice v : parole.getVoices()) if ("fr".equals(v.getLocale().getLanguage()) && !v.getFeatures().contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED)) a.put(v.getName());
            } catch (RuntimeException e) { /* moteur sans liste de voix */ }
            return a.toString();
        }

        @JavascriptInterface public void parler(String id, String texte, String nom, float ton, float vitesse) {
            if (!parolePrete) { signaler("parole", id, "fin"); return; }
            try {
                if (nom != null && nom.length() > 0) for (Voice v : parole.getVoices()) if (v.getName().equals(nom)) parole.setVoice(v);
            } catch (RuntimeException e) { /* voix absente : celle par défaut */ }
            parole.setPitch(ton);
            parole.setSpeechRate(vitesse);
            if (parole.speak(texte, TextToSpeech.QUEUE_ADD, null, id) != TextToSpeech.SUCCESS) signaler("parole", id, "fin");
        }

        @JavascriptInterface public void taire() { if (parolePrete) parole.stop(); }

        @JavascriptInterface public void ecouter() {
            runOnUiThread(new Runnable() {
                @Override public void run() {
                    if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) ecouterMaintenant();
                    else requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, MICRO);
                }
            });
        }

        @JavascriptInterface public void arreterEcoute() {
            runOnUiThread(new Runnable() { @Override public void run() { if (oreille != null) oreille.cancel(); } });
        }

        /** Petite vibration, si le téléphone n'est pas en silencieux total. */
        @JavascriptInterface public void vibrer() {
            try {
                Vibrator v = getSystemService(Vibrator.class);
                if (v == null || !v.hasVibrator()) return;
                v.vibrate(Build.VERSION.SDK_INT >= 29 ? VibrationEffect.createPredefined(VibrationEffect.EFFECT_CLICK) : VibrationEffect.createOneShot(18, 80));
            } catch (RuntimeException e) { /* sans importance */ }
        }

        /** Accorde les barres d'Android au thème. */
        @JavascriptInterface public void barres(final int couleur, final boolean clair) {
            runOnUiThread(new Runnable() {
                @Override public void run() {
                    getWindow().setStatusBarColor(couleur);
                    getWindow().setNavigationBarColor(couleur);
                    getWindow().getDecorView().setSystemUiVisibility(clair ? View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR : 0);
                }
            });
        }

        /** Garde l'écran allumé pendant une conversation mains libres. */
        @JavascriptInterface public void veiller(final boolean oui) {
            runOnUiThread(new Runnable() {
                @Override public void run() {
                    if (oui) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                    else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                }
            });
        }

        /** Écrit un fichier dans Téléchargements/Chat IA, sans rien demander. Un fichier du même nom est remplacé. */
        @JavascriptInterface public void deposer(final String id, final String nom, final String type, final String contenu) {
            depots.execute(new Runnable() {
                @Override public void run() {
                    try {
                        // Une image est désignée par son nom : elle est copiée depuis le dossier de l'appli.
                        byte[] b = type.startsWith("image/") ? octets(f("/data/images/" + contenu)) : contenu.getBytes("UTF-8");
                        OutputStream o;
                        if (Build.VERSION.SDK_INT >= 29) {
                            Uri u = trouverDepot(nom);
                            if (u == null) {
                                ContentValues v = new ContentValues();
                                v.put("_display_name", nom);
                                v.put("mime_type", type);
                                v.put("relative_path", DEPOTS);
                                u = getContentResolver().insert(TELECHARGEMENTS, v);
                            }
                            if (u == null) throw new IOException("dossier Téléchargements inaccessible");
                            o = getContentResolver().openOutputStream(u, "wt");
                        } else o = new FileOutputStream(new File(dossierAncien(), nom));
                        if (o == null) throw new IOException("fichier inaccessible");
                        try { o.write(b); } finally { o.close(); }
                        signaler("depot", id, "");
                    } catch (Exception e) { signaler("depot", id, "Sauvegarde impossible : " + e.getMessage()); }
                }
            });
        }

        /** Noms des fichiers déposés par cette installation. */
        @JavascriptInterface public String depots() {
            JSONArray a = new JSONArray();
            try {
                if (Build.VERSION.SDK_INT >= 29) {
                    Cursor c = getContentResolver().query(TELECHARGEMENTS, new String[]{"_display_name"}, "relative_path=?", new String[]{DEPOTS}, null);
                    if (c != null) try { while (c.moveToNext()) a.put(c.getString(0)); } finally { c.close(); }
                } else {
                    String[] l = dossierAncien().list();
                    if (l != null) for (String n : l) a.put(n);
                }
            } catch (RuntimeException e) { /* liste indisponible : rien ne sera retiré */ }
            return a.toString();
        }

        @JavascriptInterface public void retirerDepot(String nom) {
            try {
                if (Build.VERSION.SDK_INT >= 29) {
                    Uri u = trouverDepot(nom);
                    if (u != null) getContentResolver().delete(u, null, null);
                } else if (!nom.contains("/")) new File(dossierAncien(), nom).delete();
            } catch (RuntimeException e) { /* l'ancienne copie reste, sans gravité */ }
        }

        @JavascriptInterface public void ouvrirDepots() {
            runOnUiThread(new Runnable() {
                @Override public void run() {
                    try { startActivity(new Intent(DownloadManager.ACTION_VIEW_DOWNLOADS)); } catch (RuntimeException e) { /* aucune appli de fichiers */ }
                }
            });
        }

        /** Télécharge une nouvelle version, vérifie son empreinte, puis la confie à l'installateur d'Android. */
        @JavascriptInterface public void mettreAJour(final String url, final String empreinte) {
            reseau.execute(new Runnable() {
                @Override public void run() {
                    PackageInstaller.Session session = null;
                    try {
                        if (!url.startsWith("https://raw.githubusercontent.com/tyran600/chat-ia/")) throw new IOException("adresse refusée");
                        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
                        c.setConnectTimeout(15000);
                        c.setReadTimeout(60000);
                        if (c.getResponseCode() != 200) throw new IOException("GitHub a répondu " + c.getResponseCode());
                        byte[] apk;
                        InputStream e = c.getInputStream();
                        try { apk = tout(e); } finally { e.close(); c.disconnect(); }
                        StringBuilder s = new StringBuilder();
                        for (byte b : MessageDigest.getInstance("SHA-256").digest(apk)) s.append(String.format(Locale.ROOT, "%02x", b));
                        if (!s.toString().equals(empreinte)) throw new IOException("le fichier reçu est incomplet ou modifié");
                        PackageInstaller pi = getPackageManager().getPackageInstaller();
                        PackageInstaller.SessionParams p = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
                        p.setAppPackageName(getPackageName());
                        int id = pi.createSession(p);
                        session = pi.openSession(id);
                        OutputStream o = session.openWrite("ChatIA.apk", 0, apk.length);
                        try { o.write(apk); session.fsync(o); } finally { o.close(); }
                        int modifiable = 1 << 25; // FLAG_MUTABLE (Android 12+) : Android y ajoute le résultat
                        PendingIntent suite = PendingIntent.getBroadcast(MainActivity.this, id, new Intent(MainActivity.this, Installation.class), PendingIntent.FLAG_UPDATE_CURRENT | modifiable);
                        signaler("maj", "", "pret");
                        session.commit(suite.getIntentSender());
                    } catch (Exception e) {
                        if (session != null) session.abandon();
                        signaler("maj", "", "erreur Mise à jour impossible : " + e.getMessage());
                    }
                }
            });
        }

        /** Une réponse commence. La première fois, demande le droit d'afficher des notifications. */
        @JavascriptInterface public void occuper(final boolean notifier) {
            occupe = true;
            runOnUiThread(new Runnable() {
                @Override public void run() {
                    if (Build.VERSION.SDK_INT < 33 || !notifier || reglages.getBoolean("demande", false)) return;
                    reglages.edit().putBoolean("demande", true).apply();
                    if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, NOTIFICATIONS);
                }
            });
        }

        /** La réponse est finie. Prévient seulement si l'appli n'est pas à l'écran ; texte vide : ne prévient pas. */
        @JavascriptInterface public void finir(final String titre, final String texte, final String chat) {
            occupe = false;
            runOnUiThread(new Runnable() {
                @Override public void run() {
                    if (texte.length() > 0) notifier(titre, texte, chat);
                    Veille.arreter();
                }
            });
        }

        /** Conversation demandée en touchant une notification ; rendue une seule fois. */
        @JavascriptInterface public String aOuvrir() { String l = aOuvrir; aOuvrir = ""; return l == null ? "" : l; }

        @JavascriptInterface public boolean verrou() { return verrouille(); }

        /** Renvoie faux si le téléphone n'a ni code ni empreinte. */
        @JavascriptInterface public boolean verrouiller(final boolean oui) {
            if (oui && !getSystemService(KeyguardManager.class).isDeviceSecure()) return false;
            reglages.edit().putBoolean("verrou", oui).commit();
            deverrouille = true; // il vient d'activer l'option : on ne l'enferme pas dehors tout de suite
            runOnUiThread(new Runnable() { @Override public void run() { montrerVerrou(); } });
            return true;
        }

        /** Lien chatia:// qui a ouvert l'appli ; rendu une seule fois. */
        @JavascriptInterface public String lien() { String l = lien; lien = ""; return l; }
    }

    private static byte[] tout(InputStream i) throws IOException {
        ByteArrayOutputStream o = new ByteArrayOutputStream();
        byte[] b = new byte[65536];
        for (int n; (n = i.read(b)) > 0;) o.write(b, 0, n);
        return o.toByteArray();
    }
}
