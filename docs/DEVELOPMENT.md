# 🛠️ Guide de Développement

Ce guide définit les règles de travail en équipe et les bonnes pratiques de programmation pour maintenir un code propre, lisible et sécurisé.

---

## 1. Workflow Git (Cycle de travail)

Pour éviter de casser le site ou de créer des conflits entre développeurs, suis toujours ces **5 étapes** :

1. **Synchroniser la branche `main`** : Avant de commencer à coder, récupère les dernières modifications de l'équipe :
   ```bash
   git checkout main
   git pull origin main
   ```
2. **Créer une branche dédiée** : Ne travaille **jamais** directement sur `main`. Crée une branche selon les [conventions de nommage](#conventions-de-nommage) :
   ```bash
   git checkout -b feature/nom-de-ta-fonction
   ```
3. **Tester en local** : Lance `node main.js` et teste ta modification sur `http://localhost:3000`. Ouvre l'inspecteur du navigateur (`F12` ➔ onglet *Console*) pour vérifier qu'il n'y a aucune erreur.
4. **Enregistrer (Commit) et Envoyer (Push)** :
   ```bash
   git add .
   git commit -m "✨ feat: description claire de la modification"
   git push -u origin feature/nom-de-ta-fonction
   ```
5. **Fusionner et Versionner** :
   - Crée une **Pull Request (PR)** sur GitHub vers `main` pour faire relire ton code.
   - Une fois la PR fusionnée sur `main`, mets à jour le numéro de version du projet :
     ```bash
     git checkout main
     git pull origin main
     npm version patch # 1.1.1 --> 1.1.2 (Correction de bug)
     npm version minor # 1.1.1 --> 1.2.0 (Nouvelle fonctionnalité)
     npm version major # 1.1.1 --> 2.0.0 (Changement majeur)
     git push --follow-tags
     ```

---

## 2. Structure et Standards du Code

### Organisation des fichiers
- **`main.js`** : Point d'entrée principal (Serveur Express, événements Socket.io et accès SQLite).
- **`/sources`** : Contient les assets publics (HTML, CSS, JS client, Images).
- **`code.json`** : Contient les clés d'API et configurations sensibles (**Non versionné**).

### Règles de programmation
- **JavaScript moderne (ES6+)** : Privilégie `const` et `let` (évite `var`), les fonctions fléchées `() => {}` et `async/await`.
- **Commentaires clairs** : Commente les fonctions complexes, en particulier celles qui interagissent avec la base de données SQLite ou les événements Socket.io.
- **Protection contre les injections SQL** : N'insère **jamais** une variable utilisateur directement dans une chaîne SQL. Utilise toujours des paramètres préparés (`?`) :
  ```javascript
  // ❌ DANGER : Faille de sécurité (Injection SQL)
  db.run(`INSERT INTO users (pseudo) VALUES ('${pseudo}')`);

  // ✅ SÉCURISÉ : Paramètre préparé
  db.run(`INSERT INTO users (pseudo) VALUES (?)`, [pseudo]);
  ```
- **Validation côté serveur** : Un élève peut toujours modifier le JavaScript dans son navigateur (`F12`). Vérifie donc systématiquement dans `main.js` que les données reçues (via formulaire ou Socket.io) sont valides et autorisées.

---

## 3. Conventions de nommage

### 🌿 Gestion des Branches
Utilise des slashs `/` pour catégoriser tes branches :

| Préfixe | Description | Exemple |
| :--- | :--- | :--- |
| **`feature/`** | Nouvelle fonctionnalité | `feature/login-page` |
| **`bugfix/`** | Correction d'un bug standard | `bugfix/header-spacing` |
| **`hotfix/`** | Correction urgente (Production) | `hotfix/security-patch` |
| **`docs/`** | Mise à jour de la documentation | `docs/update-readme` |
| **`refactor/`** | Amélioration du code existant | `refactor/api-logic` |

---

### 💬 Conventions de Commits
Nous suivons la norme **Conventional Commits** : `type: description`.  
Tu peux ajouter un [Gitmoji](https://gitmoji.dev/) au début du message pour rendre l'historique GitHub plus lisible :

| Préfixe | Gitmoji | Description | Exemple |
| :--- | :---: | :--- | :--- |
| **`feat:`** | ✨ | Ajout d'une fonctionnalité | `✨ feat: add contact form` |
| **`fix:`** | 🐛 | Correction d'un bug | `🐛 fix: resolve validation error` |
| **`docs:`** | 📝 | Modification de la documentation | `📝 docs: add installation steps` |
| **`style:`** | 🎨 | Changement de formatage (espaces, CSS...) | `🎨 style: fix indentation` |
| **`refactor:`** | ♻️ | Nettoyage de code (sans nouvelle fonction) | `♻️ refactor: simplify user function` |
| **`perf:`** | ⚡ | Amélioration des performances | `⚡ perf: lazy load images` |
| **`build:`** | 📦 | Système de build ou dépendances | `📦 build: update express version` |
| **`ci:`** | 👷 | Configuration CI/CD (GitHub Actions) | `👷 ci: add test workflow` |
| **`chore:`** | 🔧 | Tâches diverses (ex: `.gitignore`) | `🔧 chore: update .gitignore` |
