# dsh-breeder

[English](README.md) · [한국어](README.ko.md) · [简体中文](README.zh-Hans.md) · [हिन्दी](README.hi.md) · [Español](README.es.md) · [Français](README.fr.md)

`dsh-breeder` est un plugin expérimental DeepSeek Harness permettant de comparer des instructions de tâche et des stratégies de révision sur une même requête avant de les utiliser dans un projet.

## Fonctionnalités

- **Révision et comparaison de texte dans le chat** : exécutez des flux brouillon seul, révision conditionnelle ou révision avec correction dans une session de projet, comparez-les sur un brouillon partagé et enregistrez des évaluations utilisateur.
- **Instruction par défaut intégrée** : inclut une instruction système vérifiée pour `deepseek-v4.1-flash-1214` (portée `general`) avec des préférences configurables dans **Settings → Breeder**.
- **Interface de gestion des flux** : consultez les sessions, exécutions, approbations et paramètres projet depuis Harness ou depuis le gestionnaire local autonome (`bun run ui`).
- **Benchmarks et scripts d'évolution hors ligne** : rejouez localement des jeux de test fixes et des tâches isolées dans QuickJS. Les appels payants restent désactivés sans approbation explicite en CLI.

## Installation

Nécessite [Bun](https://bun.sh) et une version de bureau compatible de DeepSeek Harness.

```sh
bun install --frozen-lockfile
bun run pack:plugin
```

Installez l'archive `.cache/dsh-breeder-<version>.tgz` générée en tant que plugin local dans DeepSeek Harness, redémarrez l'application et ouvrez une session de projet.

## Utilisation

### Commandes Harness

Exécutez `/breeder` dans une session de projet ouverte. `/breeder doctor` et `/breeder lang <code>` fonctionnent sans répertoire de projet actif.

| Commande | Comportement |
| --- | --- |
| `/breeder` | Renvoie vers **Settings → Breeder** pour ouvrir la gestion des flux. |
| `/breeder demo` | Rejoue des données de flux hors ligne intégrées (pas un benchmark réel). |
| `/breeder race` | Lance une comparaison de flux pour le répertoire de projet actif. |
| `/breeder status` | Affiche l'état de flux enregistré pour le répertoire de projet actif. |
| `/breeder migrate` | Exécute la migration de flux pour le répertoire de projet actif. |
| `/breeder run <arg>` | Met en file une demande d'exécution pour le gestionnaire dans **Settings → Breeder**. |
| `/breeder compare <arg>` | Met en file une demande de comparaison pour le gestionnaire dans **Settings → Breeder**. |
| `/breeder verify <arg>` | Met en file une demande de vérification pour le gestionnaire dans **Settings → Breeder**. |
| `/breeder review ...` | Exécute les commandes de révision et de comparaison de texte (voir ci-dessous). |
| `/breeder doctor` | Indique l'état de connexion de la session et du client Settings. |
| `/breeder lang <code>` | Définit la langue de sortie de la session (`en`, `ko`, `zh-Hans`, `hi`, `es`, `fr`). |
| `/breeder stop` | Demande l'arrêt du serveur gestionnaire actif pour la session. |

### Commandes de révision de texte

Les commandes de révision s'exécutent uniquement après confirmation dans les 2 minutes, dans la même session et le même projet.

| Commande | Comportement | Appels au modèle |
| --- | --- | --- |
| `/breeder review <request>` | Génère un brouillon, effectue une révision indépendante, puis corrige une fois si nécessaire. | 2–3 |
| `/breeder review --single <request>` | Génère uniquement un brouillon, sans révision. | 1 |
| `/breeder review --auto <request>` | Applique des règles locales : ignore la révision pour les transformations sur une ligne de 300 caractères maximum ; l'exécute en présence de chiffres, de code, de contraintes ou d'incertitude. | 1–3 |
| `/breeder review --compare <request>` | Exécute la révision complète et la compare au chemin conditionnel sur le même brouillon. | 2–3 |
| `/breeder review confirm <code>` | Confirme et exécute la demande de révision en attente. | Selon l'aperçu |
| `/breeder review cancel` | Annule la demande de révision en attente ou en cours. | 0 |
| `/breeder review --rate <code> <rating>` | Note une comparaison avec `both`, `full`, `auto` ou `neither` (si les réponses sont identiques, seuls `both` et `neither` sont acceptés). | 0 |
| `/breeder review --draft <code> <pass\|fail>` | Note le brouillon avant correction lorsque la révision complète a modifié la réponse et que `--auto` a aussi exécuté la révision. | 0 |
| `/breeder review --stats` | Affiche les statistiques de comparaisons terminées, les notes utilisateur et les interruptions récentes pour la session et le projet courants. | 0 |
| `/breeder review --clear` | Efface les statistiques de comparaison et d'interruption pour la session et le projet courants. | 0 |

### Panneau Settings

Ouvrez **Settings → Breeder** pour consulter :

- La dernière instruction système appliquée à la session courante (conservée en mémoire jusqu'à 100 sessions).
- Les instructions par défaut intégrées et les préférences de tâche/objectif par session (les changements s'appliquent au tour suivant).
- Les comparaisons de révision de la session et du projet courants, par lots de 10, avec les contrôles d'évaluation.

Consulter ou noter des comparaisons dans Settings n'appelle aucun modèle et ne transmet pas le texte des réponses à l'écran des paramètres.

### Interface autonome et CLI

Exécutez `bun run ui` (ou `Breeder.cmd` / `Breeder.sh`) pour démarrer le gestionnaire local autonome.

| Commande | Usage |
| --- | --- |
| `bun run build` | Compile les bundles du plugin et le script client dans `dist/`. |
| `bun run doctor` | Vérifie l'isolation QuickJS WASM et exécute une tâche de rejeu hors ligne. |
| `bun run benchmark` | Lance le benchmark hors ligne sur fixtures (`scripts/benchmark.ts`). |
| `bun run benchmark:policies` | Compare les politiques de prompt et de regroupement d'appels d'outils sur des corrections de bugs du dépôt. |
| `bun run benchmark:repository` | Évalue les politiques de comparaison de conceptions sur des régressions Git figées. |
| `bun run evolve:tools` | Évalue les variantes de politiques d'utilisation d'outils. |
| `bun run evolve:design` | Compare une planification simple et une comparaison A/B avant implémentation. |
| `bun run evolve:adaptive` | Oriente la comparaison de conceptions selon la complexité de la tâche avec des sondes isolées. |
| `bun run check:release` | Vérifie `VERSION`, l'intégrité du catalogue intégré, le contenu de l'archive et le chargement hors ligne. |

Les scripts de benchmark et d'évolution rejouent hors ligne par défaut. L'exécution sur l'API réelle exige `DEEPSEEK_API_KEY`, `--approve-paid` et `--max-cost <USD>`. `benchmark:policies` et `benchmark:repository` exigent aussi `--approve-sources <suite-hash>` avant d'envoyer des extraits du dépôt.

## Instruction par défaut intégrée

`src/default-catalog.json` contient une instruction `general` vérifiée (`doc:baseline:~planning3`) pour `deepseek-v4.1-flash-1214` :

> Preserve existing behavior; make the smallest change and emit minimal output.

| Métrique (18 paired tasks) | Référence (Baseline) | Candidate |
| --- | --- | --- |
| Réussites | 18 / 18 | 18 / 18 |
| Jetons totaux | 9,245 | 7,424 |
| Temps écoulé | 28,451 ms | 25,476 ms |

## Confidentialité et limites

- **Exigence de modèle** : la révision dans le chat accepte uniquement les modèles `deepseek-account` vérifiés comme DeepSeek V4.1 Flash 1214 (l'ID figé `deepseek-v4.1-flash-1214` ou l'alias `deepseek-flash` doté des métadonnées `DeepSeek-V4.1-Flash` / `1214`), en donnant la priorité à l'ID figé.
- **Portée des requêtes** : les prompts de révision sont limités à 4 000 caractères. La révision ne lit ni les conversations précédentes ni les fichiers du projet, ne modifie aucun fichier et n'exécute aucun test. Le prompt et le brouillon sont envoyés au modèle ; les commentaires de révision le sont aussi lors d'une correction. Une correction n'est pas révisée une seconde fois.
- **Stockage en mémoire** : le texte des requêtes et les réponses ne sont pas stockés dans les statistiques. Les comparaisons terminées et les exécutions interrompues restent uniquement en mémoire pour jusqu'à 100 paires session/projet (100 dernières entrées chacune) et disparaissent à la fermeture.
- **Métriques et facturation** : les appels interrompus ou échoués sont exclus des moyennes de jetons et de latence, bien que les appels déjà lancés puissent consommer le quota du compte. Le taux de réussite ne porte que sur les entrées notées directement. Si les deux chemins produisent la même réponse, le résultat est réutilisé.
- **Pas d'approbation automatique** : le routage par mots-clés est heuristique et peut mal classer la difficulté réelle. Le plugin n'évalue pas automatiquement la qualité des réponses et n'approuve aucune politique de déploiement.
