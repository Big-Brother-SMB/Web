# 📥 Guide d'Installation (Environnement Local)

Ce guide t'explique pas à pas comment installer le projet du **Foyer Lycéen SMB** sur ton ordinateur personnel afin de coder et tester tes modifications en local avant de les publier.

---

## 1. Prérequis et outils à installer

1. **Accès au dépôt GitHub** : Demande à un responsable ou un ancien développeur de t'ajouter à l'organisation **`Big-Brother-SMB`** sur GitHub.
2. **Un éditeur de code (IDE)** au choix :
   - [Visual Studio Code](https://code.visualstudio.com) *(Gratuit, léger et recommandé)*
   - [WebStorm](https://www.jetbrains.com/webstorm/download) *(Gratuit avec une adresse mail scolaire/étudiante)*
3. **Node.js** (Version **20 LTS** recommandée, pour correspondre à la version `v20.3.1` du serveur) : [Télécharger Node.js](https://nodejs.org/en/download).
4. **Git** : [Télécharger Git](https://git-scm.com/downloads).

> 💡 **Vérification** : Ouvre un terminal et tape `node -v` puis `git -v`. Si des numéros de version s'affichent, les outils sont bien installés.

---

## 2. Configuration de Git et de la clé SSH

Pour communiquer avec GitHub de manière sécurisée sans retaper ton mot de passe à chaque envoi :

1. Crée un dossier **`SMB`** sur ton ordinateur (par exemple dans `Documents/SMB`).
2. Ouvre un terminal dans ce dossier et configure ton identité Git :
   ```bash
   git config --global user.name "[TonPseudoGithub]"
   git config --global user.email "[ton.email@exemple.com]"
   ```
3. Génère ta paire de clés SSH :
   ```bash
   ssh-keygen -t rsa -b 4096 -C "[ton.email@exemple.com]"
   ```
   - Indique le chemin de ton dossier `SMB` suivi de `/Key` (ou appuie sur `Entrée` pour utiliser l'emplacement par défaut `~/.ssh/id_rsa`).
   - Choisis une phrase secrète (mot de passe de clé) ou appuie sur `Entrée` pour laisser vide.
4. **Enregistrer la clé sur GitHub** :
   - Ouvre le fichier public `Key.pub` (ou `id_rsa.pub`) avec le Bloc-notes ou VS Code et copie tout son contenu.
   - Sur GitHub, va dans **Settings ➔ SSH and GPG keys ➔ New SSH key**, colle la clé et valide.

> ⚠️ **Utilisateurs Windows (PowerShell)** :  
> Si PowerShell bloque l'exécution de commandes `npm` ou de scripts avec une erreur de sécurité, ouvre PowerShell en **Administrateur** et exécute :
> ```powershell
> Set-ExecutionPolicy RemoteSigned
> ```
> *(Réponds `O` pour Oui. Si cela ne suffit pas, tu peux utiliser `Set-ExecutionPolicy Bypass`).*

---

## 3. Récupération du code (Clonage)

1. Ouvre un terminal dans ton dossier **`SMB`**.
2. Clone le dépôt GitHub :
   ```bash
   git clone https://github.com/Big-Brother-SMB/Web.git
   ```
   *(Ou via SSH : `git clone git@github.com:Big-Brother-SMB/Web.git`)*
3. Ouvre le dossier **`Web`** créé dans **VS Code** ou **WebStorm**.

---

## 4. Ajout du fichier de configuration (`code.json`)

Le serveur a besoin du fichier `code.json` pour démarrer. Comme il contient des clés secrètes, il n'est pas présent sur GitHub.

1. Récupère le fichier **`code.json`** depuis un **Développeur**.
2. Place-le à la racine du projet **`Web/`** (au même niveau que `main.js` et `package.json`).

---

## 5. Installation des dépendances et démarrage

1. Dans le terminal intégré de ton éditeur (ouvert dans le dossier `Web`), installe les modules Node.js :
   ```bash
   npm install
   ```
2. Lance le serveur local :
   ```bash
   node main.js
   ```
3. Ouvre ton navigateur web à l'adresse :  
   👉 **`http://localhost:3000`**

🎉 **Ton environnement local est prêt !** Lis maintenant le [`DEVELOPMENT.md`](./docs/DEVELOPMENT.md) pour connaître les règles de contribution.