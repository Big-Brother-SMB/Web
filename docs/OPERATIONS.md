# ⚙️ Guide d'Exploitation (Serveur de Production)

Ce document explique comment gérer le serveur Linux qui héberge le site **[https://foyerlycee.stemariebeaucamps.fr/](https://foyerlycee.stemariebeaucamps.fr/)**.

> ⚠️ **Attention (Accès `root`)** :  
> Les manipulations ci-dessous agissent directement sur le serveur en production. Relis toujours chaque commande avant de valider.

---

## 1. Fiche technique du serveur

- **Nom d'hôte (Hostname)** : `SMB-foyer`
- **Système d'exploitation** : Debian
- **Nom de domaine** : `foyerlycee.stemariebeaucamps.fr`
- **Adresse IP** : `[IP_SERVEUR]`
- **Version de Node.js** : `v20.3.1`
- **Version d'Apache2** : `Apache/2.4.67 (Debian)`
- **VirtualHost Apache actif** : `/etc/apache2/sites-available/001-foyerlycee.stemariebeaucamps.fr.conf`
- **Dossier du projet sur le serveur** : `/home/site/`

---

## 2. Connexion au serveur (SSH)

Pour ouvrir un terminal sur le serveur à distance :
```bash
ssh root@[IP_SERVEUR]
```
*(Demande l'IP et les identifiants à un responsable serveur).*

Une fois connecté (`root@SMB-foyer:~#`), rends-toi dans le dossier du projet :
```bash
cd /home/site/
```

---

## 3. Procédure de mise en ligne (Déploiement)

Après avoir validé et fusionné des modifications sur la branche `main` de GitHub :

Le compte de déploiement doit disposer de npm avec Node.js et d’une installation globale de PM2. Sur le serveur, vérifie leurs chemins avec `command -v npm` et `command -v pm2`. [Installation de PM2](https://pm2.keymetrics.io/docs/usage/quick-start/)

```bash
# 1. Aller dans le dossier du projet
cd /home/site/

# 2. Sauvegarder la base de données SQLite par sécurité
cp main.db main.db.bak

# 3. Récupérer les nouveautés depuis GitHub
pm2 deploy production

# 4. Rentrer le mot de passe plusieurs fois et c'est fini

```

---

## 4. Surveillance et gestion avec PM2

**PM2** maintient le processus Node.js (`main.js`) actif en arrière-plan.

| Objectif | Commande | Explication |
| :--- | :--- | :--- |
| **État de l'app** | `pm2 status` | Affiche la liste des processus et leur état (`online` ou `errored`) |
| **Détails d'un processus** | `pm2 show main` | Affiche le chemin exact du script exécuté et les logs associés |
| **Monitoring direct** | `pm2 monit` | Tableau de bord CPU / RAM / Logs en temps réel (`q` pour quitter) |
| **Logs complets** | `pm2 logs` | Affiche les sorties console et erreurs (`Ctrl + C` pour quitter) |
| **Logs d'erreurs** | `pm2 logs --err` | Affiche uniquement les erreurs Node.js |
| **Recharger le code** | `pm2 reload all` | Redémarre proprement l'application après un `git pull` |
| **Redémarrer à froid** | `pm2 restart all` | Coupe et relance immédiatement le processus |
| **Démarrer manuellement** | `pm2 start main.js --name foyer` | À utiliser uniquement si l'application n'est plus dans `pm2 status` |

### Mises à niveau majeures planifiées

Utiliser la branche `maintenance/high-07-major-upgrades` pour valider ces changements sur une instance isolée avant déploiement.

1. Tester Archiver 8 pour les deux avis modérés restants sur `minimatch`. Adapter les imports ESM, contrôler le contenu de l’export PyScan et lancer deux téléchargements simultanés de l’archive des photos. [Notes de version d’Archiver 8](https://github.com/archiverjs/node-archiver/releases/tag/8.0.0)
2. Tester PM2 7 comme outil global sur la version de Node.js prévue pour le serveur. Vérifier le démarrage et le rechargement avec `ecosystem.config.js`. [Documentation de PM2](https://pm2.keymetrics.io/docs/usage/whats-new/)
3. Traiter l’avis restant sur `tar` via SQLite. La mise à niveau de `sqlite3` proposée par l’audit exige au minimum Node.js 20.17.0. Vérifier l’installation du module natif, la migration d’une copie de la base et la compatibilité des données existantes. [Versions de node-sqlite3](https://github.com/TryGhost/node-sqlite3/releases)

Relancer `npm test` et `npm audit --omit=dev` après chaque mise à niveau applicative.

---

## 5. Gestion d'Apache 2.4.67 (Reverse Proxy & HTTPS)

Apache reçoit les requêtes externes sur `foyerlycee.stemariebeaucamps.fr` et les redirige vers Node.js.

- **Fichier de configuration du site** :  
  `/etc/apache2/sites-available/001-foyerlycee.stemariebeaucamps.fr.conf`
- **Vérifier l'état d'Apache** : `systemctl status apache2`
- **Tester la syntaxe avant redémarrage** : `apache2ctl configtest` *(Doit afficher `Syntax OK`)*
- **Recharger la configuration Apache** : `systemctl reload apache2`
- **Consulter les erreurs Apache** : `tail -f /var/log/apache2/error.log`
- **Vérifier le certificat HTTPS (SSL)** : `certbot certificates`
`