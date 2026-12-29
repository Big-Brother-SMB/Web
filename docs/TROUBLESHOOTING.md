# Dépannage

[Sommaire](README.md) · [Installation](INSTALL.md)

## Le serveur local ne démarre pas

| Symptôme | Vérification |
| --- | --- |
| Fichier `code.json` introuvable | Vérifie que le fichier est dans le [dossier parent de `Web`](INSTALL.md#3-créer-une-configuration-locale). Sous Windows, affiche les extensions pour vérifier que le fichier ne s’appelle pas `code.json.txt`. |
| Erreur de syntaxe JSON ou URL invalide | Compare le contenu avec l’exemple du guide d’installation. L’adresse locale complète est `http://localhost:3000/`. |
| Module introuvable | Depuis `Web`, vérifie la version de Node.js avec `node --version` et lance `npm ci`. Si l’erreur concerne `sqlite3`, relève le premier message d’erreur de l’installation. |
| `EADDRINUSE` | Le port 3000 est déjà utilisé. Si le projet tourne dans un autre terminal, arrête-le avec `Ctrl+C`, puis relance `node main.js`. |
| `SQLITE_BUSY` | Vérifie qu’un autre serveur ou un éditeur SQLite ne garde pas une transaction ouverte sur la même base. Ferme l’outil concerné, puis réessaie. |

## Modifications invisibles dans le navigateur

Pour un changement côté serveur, redémarre `node main.js`. Pour un changement HTML, CSS ou JavaScript client, recharge la page. Si elle reste ancienne, dans les outils de développement du navigateur, ouvre **Network** et désactive temporairement le cache. Vérifie aussi la section **Service Workers**, où tu peux désinscrire le service worker du site local.

## Connexion Google en local

La configuration minimale sert à afficher les pages publiques. Pour tester la connexion, demande une configuration OAuth de développement et utilise un compte de test autorisé. Si Google affiche `redirect_uri_mismatch`, vérifie avec un mainteneur que l’URL de retour autorisée correspond à l’adresse de développement.

## GitHub refuse le push

Utilise `git remote -v` pour identifier le dépôt associé à `origin` et vérifie le compte connecté à ton gestionnaire d’identifiants. Si tu ne disposes pas d’un accès en écriture au dépôt de l’équipe, utilise un [fork](DEVELOPMENT.md#contribuer-depuis-un-fork). Si ta branche distante a reçu d’autres commits, récupère les modifications avec `git pull --ff-only`. Si Git indique une divergence, vérifie avec la personne qui a modifié la branche avant de fusionner ses changements.

## Conflit avec main

Un conflit signifie que Git a besoin de ton aide pour combiner des modifications. Place-toi sur ta branche de travail et vérifie avec `git status` que tes changements sont enregistrés. Pour récupérer `main` dans ta branche, lance les commandes suivantes. Depuis un fork, remplace `origin` par `upstream` dans les deux lignes.

```bash
git fetch origin
git merge origin/main
```

Si Git signale un conflit, ouvre les fichiers listés par `git status`. Les marqueurs `<<<<<<<`, `=======` et `>>>>>>>` délimitent les versions en conflit. Édite les fichiers pour obtenir le résultat voulu, enlève les marqueurs, puis teste. Ajoute les fichiers corrigés avec `git add` suivi de leurs chemins, lance `git commit`, puis `git push`. Si tu veux interrompre la fusion avant le commit, utilise `git merge --abort`.

## Site en ligne indisponible

Pour une erreur **502** ou **503**, note l’heure et vérifie si le problème touche plusieurs pages. Si les pages se chargent mais que les actions interactives échouent, précise quelle action et quel écran sont concernés. Les mainteneurs habilités peuvent comparer l’état du processus Node.js dans PM2 et les journaux de l’application et du proxy, puis vérifier le passage des connexions Socket.IO. [Guide d’exploitation](OPERATIONS.md)
