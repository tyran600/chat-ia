# Chat IA

Parlez avec des personnages qui se souviennent, sur votre PC et votre téléphone. Aucune dépendance hormis [Node.js](https://nodejs.org) 18 ou plus récent, aucun compte, aucune télémétrie.

## Démarrer

- **L'application** : double-cliquez sur l'icône **Chat IA** du Bureau (ou `outils\Chat-IA.exe`). Fermer la fenêtre ferme l'application, sauf si la connexion du téléphone par le Wi-Fi est autorisée : elle reste alors en arrière-plan. En cas de souci, lisez `data\journal.txt`. `ui.bat` marche toujours et montre les messages du moteur.
- **La ligne de commande** : double-cliquez sur `lancer.bat`. Elle partage les mêmes personnages et conversations.

### Mettre à jour

Quand une nouvelle version existe, l'accueil propose « Mettre à jour ». Le bouton est aussi dans Réglages, Version. Le programme est remplacé, jamais vos données. Si la nouvelle version ne démarre pas, l'ancienne revient seule.

Sur le téléphone, Android demande une confirmation, et la première fois l'autorisation d'installer des applications.

À l'ouverture, Chat IA demande à GitHub le numéro de la dernière version, et rien d'autre.

Depuis une version antérieure à la 4.1, décompressez [Chat-IA.zip](maj/Chat-IA.zip) une dernière fois par-dessus l'ancien dossier.

## Ajouter une clé gratuite

Réglages, Service d'IA : choisissez Groq, Google Gemini ou OpenRouter, cliquez sur « Obtenir une clé », collez-la, enregistrez, puis « Tester le service ». Si le modèle n'existe plus, effacez le champ Modèle pour voir la liste à jour.

**Aller plus vite** : enregistrez deux ou trois clés. Quand un service atteint sa limite, un autre prend le relais. « Trouver le plus rapide » les chronomètre tous.

Votre texte est envoyé au service choisi, ou à celui qui prend le relais. Les offres gratuites peuvent autoriser le service à réutiliser vos messages : lisez leurs conditions.

## Téléphone

1. Sur le PC : Réglages, Téléphone, activez la connexion. Si Windows pose la question, autorisez Node.js sur les réseaux privés.
2. Sur le téléphone, connecté au même Wi-Fi, scannez le QR code.
3. Touchez « Installer », téléchargez `ChatIA.apk` et ouvrez-le. Android demande d'autoriser l'installation : c'est normal pour une application hors du Play Store.
4. Revenez à la page et touchez « Relier l'application ».

L'application marche ensuite sans le PC, avec Internet pour joindre le service d'IA. Elle se synchronise seule quand elle retrouve le PC sur le Wi-Fi. Si la même conversation a changé des deux côtés, la plus récente est gardée et l'autre devient « (autre version) ».

- Le QR code donne accès à vos conversations et à vos clés : ne le partagez pas. « Déconnecter tous les téléphones » le remplace.
- La liaison avec le PC n'est pas chiffrée (http) : laissez l'option éteinte sur un Wi-Fi public.
- **Style d'histoire** (Réglages, Écriture et mémoire) : domination et soumission, romance, ou aventure. Chaque fiche peut avoir le sien.
- **Compte en ligne** (Réglages) : les mêmes discussions partout, même PC éteint. Elles sont chiffrées sur l'appareil puis rangées dans un dépôt GitHub privé, `chat-ia-donnees`. Gardez le code de liaison : sans lui, personne ne peut relire le coffre. Les réglages et clés d'IA y sont aussi, chiffrés ; décochez « Mêmes réglages d'IA » pour garder ceux d'un appareil à part. L'historique du dépôt garde d'anciennes versions chiffrées ; pour tout effacer, supprimez le dépôt.
- Si la synchronisation s'arrête, l'adresse du PC a pu changer : scannez à nouveau le code.

## Mémoire

À chaque réplique, l'IA reçoit, dans l'ordre : la consigne, le personnage, la situation, son humeur et votre relation, l'univers, les souvenirs, la chronique, le résumé, les derniers messages, et un rappel de qui elle est et de qui vous êtes. « Coulisses », puis « Ce que l'IA reçoit » montre le contenu exact.

- **Chronique** : une phrase par étape de l'histoire, jamais réécrite. C'est elle qui garde le début.
- **Souvenirs importants** (identité, relation, promesse) : vous les confirmez sous la conversation. Les autres sont gardés automatiquement.
- **Univers** : une entrée est toujours rappelée, ou seulement quand un de ses mots-clés apparaît.
- **Résumé** : un message ne quitte le contexte qu'une fois résumé.

## Nouvelles conversations et style des réponses

Par défaut, l'IA invente une situation et parle la première. Réglages, Écriture et mémoire permet de revenir à la première réplique de la fiche. À chaque réponse, l'application signale à l'IA ses débuts et ses tournures répétés pour qu'elle les évite.

Le personnage connaît l'heure et le temps passé depuis votre dernier échange. L'émotion et cette option se règlent au même endroit.

Expressions : dans la fiche, « Créer les expressions » fait cinq visages (content, triste, fâché, troublé, surpris). L'IA indique celui qui convient à chaque réplique.

Session libre : écrivez entre `*astérisques*` ce que vous êtes, voulez ou refusez ; l'IA crée le monde, ses lieux et ses habitants. Pendant la partie, ce que vous écrivez entre astérisques change le monde aussitôt.

Sur Android : notification quand une réponse arrive en arrière-plan.

## Fichiers

| Emplacement | Contenu |
| --- | --- |
| `config.json` | réglages et clés, en clair : ne le partagez pas |
| `data/personnages`, `data/conversations`, `data/images` | vos données |
| `ChatIA.apk`, `android` | l'application Android et ses sources. |
| `data/corbeille` | les conversations supprimées ; « Vider la corbeille » est dans Réglages, Sauvegarde. Les personnages sont effacés définitivement |

Chaque écriture est atomique et garde la version précédente en `.bak`. 

### Copies de sécurité

Après chaque message, une copie part toute seule hors de l'application : `Documents\Chat IA` sur le PC, `Téléchargements/Chat IA` sur Android. Les 7 derniers jours sont gardés. Au-delà de 5 Mo d'images, celles-ci vont dans une copie complète faite une fois par jour. « Tout sauvegarder », dans Réglages, refait la copie complète tout de suite, au même endroit. Pour récupérer une copie : Réglages, Sauvegarde, Importer.

## Créer les .exe

Avec [Bun](https://bun.sh), dans le dossier du projet :

```
bun build --compile serveur.js --outfile ChatIA.exe
bun build --compile chat.js --outfile chat.exe
```

Une version `.exe` ne se met pas à jour toute seule. Laissez les `.exe` à côté de `public`, `data` et `config.json`. `ui.bat` utilise `ChatIA.exe` s'il existe ; Node n'est alors plus nécessaire.

## Épingler à la barre des tâches

1. Clic droit sur le Bureau, Nouveau, Raccourci.
2. Emplacement, en adaptant le chemin : `cmd /c "C:\chemin\vers\chat-memoire\ui.bat"`
3. Nommez-le « Chat IA ». Dans ses Propriétés, choisissez Exécuter : « Réduite ».
4. Clic droit sur le raccourci, Afficher d'autres options, Épingler à la barre des tâches.

## Dépannage

- **« Le port 8787 est utilisé »** : changez `port` dans `config.json`.
- **Le téléphone n'ouvre rien** : même Wi-Fi (pas un réseau invité), pare-feu Windows, puis essayez un autre réseau dans la liste sous le QR code.
- **Limite atteinte** : l'application attend et réessaie seule si le délai est court. Sinon, changez de service ou de modèle.

## Publier une version

1. Modifiez le code, augmentez `CODE` et `VERSION` dans `lib/version.js`, écrivez les nouveautés dans `NOUVEAUTES.md`.
2. Lancez `sh android/construire.sh`, puis `node outils/publier.js` : le dossier `maj` est refait.
3. Envoyez le tout sur `main`. Le bouton voit la nouvelle version au bout de quelques minutes.

La clé de signature Android n'est pas dans le dépôt : il faut `android/chatia.keystore` et `android/chatia.motdepasse`, à garder en lieu sûr. N'ajoutez jamais `config.json`, `data` ou une clé au dépôt.
