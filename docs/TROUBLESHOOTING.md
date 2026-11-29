# 🚑 Dépannage (Troubleshooting)

Ce guide recense les pannes les plus fréquentes (en local et sur le serveur `SMB-foyer`) ainsi que la marche à suivre pour les résoudre.

---

### 1. Le site affiche "502 Bad Gateway" ou "503 Service Unavailable"
- **Symptôme** : Apache répond, mais affiche une erreur 502 ou 503 à la place du site.
- **Cause** : Le serveur Node.js (`main.js`) est arrêté ou a planté. Apache ne reçoit plus de réponse sur le port interne `[PORT_INTERNE_NODE]`.
- **Solution** :
    1. Connecte-toi en SSH sur `SMB-foyer` (`ssh root@[IP_SERVEUR]`).
    2. Vérifie l'état de PM2 : `pm2 status`.
    3. Affiche les dernières erreurs pour comprendre le crash : `pm2 logs --err --lines 50`.
    4. Une fois le problème corrigé, relance l'application :
       ```bash
       pm2 reload all
       # Ou si la liste PM2 est vide :
       cd /home/site/ && pm2 start main.js --name foyer
       ```

---

### 2. Erreur `SQLITE_BUSY: database is locked`
- **Symptôme** : Les logs PM2 affichent `database is locked` et certaines actions ne s'enregistrent plus.
- **Cause** : SQLite est stocké dans un fichier unique et ne peut traiter qu'une seule écriture à la fois. Si deux écritures se chevauchent ou qu'une requête reste bloquée, la base se verrouille.
- **Solution** :
    1. Redémarre proprement le processus Node.js : `pm2 reload all`.
    2. *Conseil code* : Activer le mode **WAL** (*Write-Ahead Logging*) à l'ouverture de la base dans `main.js` (`PRAGMA journal_mode = WAL;`) permet à SQLite d'autoriser les lectures en même temps que les écritures.

---

### 3. Erreur `Error: listen EADDRINUSE: address already in use`
- **Symptôme** : Au lancement de `node main.js`, le programme s'arrête immédiatement avec `EADDRINUSE`.
- **Cause** : Le port utilisé par l'application est déjà occupé par une autre instance de Node.js restée ouverte.
- **Solution** :
    - **En local (Windows)** : Ferme tes anciens terminaux ou exécute `taskkill /F /IM node.exe`.
    - **En local (Linux/Mac)** : Exécute `killall node`.
    - **Sur le serveur `SMB-foyer`** : Ne fais **pas** `killall node` brutalement si PM2 tourne ; utilise plutôt `pm2 restart all`.

---

### 4. Erreur `Cannot find module './code.json'` ou `Cannot find module '...'`
- **Symptôme** : `node main.js` refuse de démarrer et affiche `MODULE_NOT_FOUND`.
- **Causes & Solutions** :
    - **`./code.json` manquant** : Tu n'as pas encore placé le fichier `code.json` à la racine de ton dossier `Web/` (voir [`INSTALL.md`](./INSTALL.md)).
    - **Bibliothèque manquante** (`express`, `socket.io`, etc.) : Exécute `npm install` dans le dossier `Web/`.

---

### 5. Mes modifications CSS ou JavaScript client ne s'affichent pas
- **Symptôme** : Tu as modifié un fichier dans `/sources`, mais le navigateur affiche toujours l'ancienne version.
- **Cause** : Le navigateur garde les fichiers statiques en mémoire (**cache**) pour accélérer le chargement.
- **Solution** : Force un rechargement complet sans cache avec **`Ctrl + Shift + R`** (ou **`Ctrl + F5`** sur Windows / **`Cmd + Shift + R`** sur Mac).

---

### 6. Socket.io ne fonctionne pas en production (Erreur WebSocket en console `F12`)
- **Symptôme** : Tout marche en local, mais sur `https://foyerlycee.stemariebeaucamps.fr/`, la console affiche `WebSocket connection failed`.
- **Cause** : Apache2 ne transfère pas correctement le protocole WebSocket vers Node.js.
- **Solution (sur `SMB-foyer` en `root`)** :
    1. Vérifie que le module tunnel WebSocket d'Apache est activé : `a2enmod proxy_wstunnel`
    2. Vérifie que le fichier `/etc/apache2/sites-available/001-foyerlycee.stemariebeaucamps.fr.conf` contient bien la redirection WebSocket vers le port interne.
    3. Teste et recharge Apache : `apache2ctl configtest && systemctl reload apache2`.

---

### 7. Conflit Git lors d'un `git pull` (`Merge conflict`)
- **Symptôme** : Git signale un conflit (`CONFLICT (content): Merge conflict in ...`).
- **Cause** : Deux développeurs ont modifié les mêmes lignes d'un même fichier.
- **Solution** :
    1. Ouvre le fichier concerné dans VS Code.
    2. Repère les marqueurs `<<<<<<< HEAD` et `>>>>>>>` et clique sur les boutons proposés par VS Code pour garder la bonne version.
    3. Sauvegarde, puis valide :
       ```bash
       git add .
       git commit -m "🔧 chore: résolution conflit merge"
       ```