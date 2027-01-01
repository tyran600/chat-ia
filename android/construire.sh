#!/bin/sh
# Construit ../ChatIA.apk. Outils (Ubuntu) : openjdk-21, aapt, dalvik-exchange, zipalign, apksigner,
# curl. Gardez chatia.keystore et son mot de passe : sans eux, Android refuse
# les mises à jour. Le mot de passe vient de CHATIA_MOTDEPASSE ou de chatia.motdepasse.
set -e
cd "$(dirname "$0")"
# SDK Android 14, téléchargé la première fois.
JAR=${JAR:-$HOME/.cache/chatia-android-34.jar}
[ -f "$JAR" ] || { mkdir -p "$(dirname "$JAR")"; curl -fsSL -o "$JAR" https://raw.githubusercontent.com/Sable/android-platforms/master/android-34/android.jar; }
export CHATIA_MOTDEPASSE="${CHATIA_MOTDEPASSE:-$(cat chatia.motdepasse)}"
VERSION=$(node -p "require('../lib/version').VERSION")
CODE=$(node -p "require('../lib/version').CODE")
rm -rf bati && mkdir -p bati/classes bati/assets/public
cp ../public/* bati/assets/public/
node - <<'JS'
// Réunit lib dans pont.js, et charge pont.js avant le reste de l'interface.
const fs = require('fs');
const modules = fs.readdirSync('../lib').filter((f) => f !== 'qr.js').map((f) =>
  `${f.replace('.js', '')}(module, exports, require, Buffer, process, fetch, __dirname) {\n${fs.readFileSync(`../lib/${f}`, 'utf8')}\n}`).join(',\n');
fs.writeFileSync('bati/assets/public/pont.js', fs.readFileSync('pont.js', 'utf8').replace('/*MODULES*/', () => modules));
const page = 'bati/assets/public/index.html';
fs.writeFileSync(page, fs.readFileSync(page, 'utf8').replace('<script src="/voix.js">', '<script src="/pont.js"></script>\n<script src="/voix.js">').replace(/<link rel="manifest".*\n/, ''));
JS
javac -nowarn -source 8 -target 8 -bootclasspath "$JAR" -encoding UTF-8 -d bati/classes $(find src -name '*.java')
dalvik-exchange --dex --min-sdk-version=26 --output=bati/classes.dex bati/classes
aapt package -f --version-code "$CODE" --version-name "$VERSION" -M AndroidManifest.xml -S res -A bati/assets -I "$JAR" -F bati/brut.apk
(cd bati && aapt add brut.apk classes.dex >/dev/null)
zipalign -f 4 bati/brut.apk bati/aligne.apk
[ -f chatia.keystore ] || keytool -genkeypair -keystore chatia.keystore -storepass:env CHATIA_MOTDEPASSE -alias chatia -keyalg RSA -keysize 2048 -validity 20000 -dname "CN=Chat IA" 
apksigner sign --ks chatia.keystore --ks-pass env:CHATIA_MOTDEPASSE --out ../ChatIA.apk bati/aligne.apk
rm -f ../ChatIA.apk.idsig
echo "ChatIA.apk construit."
