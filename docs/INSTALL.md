# Installation locale

[Sommaire](README.md)

## 1. Installer les outils

Installe [Git](https://git-scm.com/downloads), [Node.js 24 LTS](https://nodejs.org/en/download) (npm est inclus) et un éditeur, par exemple VS Code ou WebStorm. Sous Windows, ouvre **Git Bash** pour suivre les commandes de ce guide.

```bash
git --version
node --version
npm --version
```

## 2. Cloner le dépôt

Ouvre un terminal dans un dossier de travail dédié, dans lequel tu peux créer des fichiers. Pour envoyer des branches sur le dépôt de l’équipe, demande un accès en écriture. Si tu contribues depuis ton propre fork, suis les [étapes pour cloner et configurer le fork](DEVELOPMENT.md#contribuer-depuis-un-fork).

```bash
git clone https://github.com/Big-Brother-SMB/Web.git
cd Web
git config user.name "TonPseudo"
git config user.email "ADRESSE_NOREPLY_GITHUB"
npm ci
```

Remplace `ADRESSE_NOREPLY_GITHUB` par l’adresse fournie dans **Settings → Emails** de ton compte GitHub. Les commandes `git config` ci-dessus s’appliquent à ce dépôt. Si tu as déjà configuré ton identité dans le fork, tu peux passer ces commandes. [Identité Git et adresse e-mail](https://docs.github.com/fr/account-and-profile/how-tos/email-preferences/setting-your-commit-email-address)

`npm ci` installe les versions du fichier `package-lock.json`. Exécute la commande à nouveau quand ce fichier change après une mise à jour. [Documentation npm ci](https://docs.npmjs.com/cli/ci.html/)

## 3. Créer une configuration locale

Depuis le dossier `Web`, crée le fichier **`../code.json`** avec ton éditeur. Il se trouve à côté du dossier `Web`. Pour afficher les pages publiques en local, ce contenu suffit.

```json
{
  "address": "http://localhost:3000/"
}
```

```text
mon-dossier-de-travail/
├── code.json
├── main.db          (créé au premier démarrage)
└── Web/
    ├── main.js
    └── package.json
```

Pour tester la connexion Google, les notifications ou PyScan, demande aux mainteneurs une configuration de développement adaptée et les comptes de test autorisés. Utilise une base locale avec des données fictives. Deux clones placés dans le même dossier parent partageraient `code.json` et `main.db`. Donne-leur des dossiers parents distincts si tu veux isoler leurs données.

## 4. Démarrer et vérifier

Depuis `Web`, lance le serveur.

```bash
node main.js
```

Ouvre [http://localhost:3000/](http://localhost:3000/). Garde le terminal ouvert pendant que tu testes et utilise `Ctrl+C` pour arrêter le serveur. Relance la commande après une modification du code serveur.

Pour lancer les tests automatisés, utilise un nouveau terminal dans `Web`. La suite utilise ses propres données de test et peut tourner sans serveur local déjà démarré.

```bash
npm test
```

Sous Windows, lance plutôt la commande suivante dans **Git Bash**. Elle contourne la syntaxe de variable d’environnement du script npm, que le shell Windows par défaut ne comprend pas.

```bash
NODE_ENV=test node --test "tests/*.test.js"
```

En cas d’erreur, consulte le [dépannage](TROUBLESHOOTING.md). Pour ta première contribution, poursuis avec le [guide Git et GitHub](DEVELOPMENT.md).
