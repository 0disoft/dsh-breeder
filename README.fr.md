<p align="center">
  <img src="icon.png" alt="Breeder" width="72" />
</p>

<h1 align="center">Breeder</h1>

<p align="center">
  <a href="https://www.npmjs.com/package/dsh-breeder"><img src="https://img.shields.io/npm/v/dsh-breeder" alt="npm version" /></a>
</p>

[English](README.md) · [한국어](README.ko.md) · [简体中文](README.zh-Hans.md) · [हिन्दी](README.hi.md) · [Español](README.es.md) · [Français](README.fr.md)

Breeder (`dsh-breeder`) apporte à DeepSeek Harness des instructions testées par benchmark. Il applique automatiquement des consignes vérifiées intégrées au paquet dans les conversations compatibles, afin de profiter des comparaisons de flux sans lancer d'expériences vous-même. Seules les instructions validées par une évaluation indépendante sont incluses dans la distribution.

## Fonctionnalités clés

- **Consignes intégrées automatiques** : ajoute une instruction système vérifiée sans appel modèle supplémentaire.
- **Sans configuration ni clé API** : opérationnel immédiatement après installation avec les valeurs par défaut fournies.
- **Contrôle utilisateur** : activez ou désactivez l'application automatique globalement ou par projet et choisissez votre objectif dans **Settings → Breeder**.
- **Révision de texte optionnelle** : lancez à la demande un brouillon seul, une révision conditionnelle ou une comparaison complète avec votre compte DeepSeek.

## Installation

Installez `dsh-breeder` depuis npm sans cloner le dépôt ni compiler manuellement.

1. **Interface DeepSeek Harness** : ouvrez **Settings → Plugins** (ou le Plugin Market), ajoutez le paquet npm `dsh-breeder`, cliquez sur **Install** puis activez-le.
2. **CLI Harness** :
   ```sh
   dsh plugin --profile web add dsh-breeder
   ```
3. Redémarrez DeepSeek Harness et ouvrez une session de projet.
4. Vérifiez dans **Settings → Breeder** que l'application automatique est active.

Les instructions intégrées, **Settings → Breeder**, `/breeder doctor` et `/breeder review` ne nécessitent pas Bun. Bun sert uniquement à l'interface du gestionnaire de flux, aux commandes `/breeder demo`/`race`/`status`/`migrate`, à la compilation depuis les sources et aux scripts de benchmark.

## Application automatique

Les consignes automatiques sont **activées par défaut**. Elles s'appliquent lorsqu'une session dispose d'un répertoire de projet en chemin absolu, d'un modèle correspondant à `deepseek-v4.1-flash-1214` (également partagé avec l'alias `deepseek-flash` sur `deepseek` ou `deepseek-account`) et qu'aucune règle prioritaire ne les remplace :

1. Comparaison en direct ou expérience routée active
2. Politique par modèle approuvée pour le projet ou le type de tâche
3. Pile de stratégies approuvée pour le projet
4. État de retour arrière conservé ou variable `BREEDER_GOAL`
5. Interrupteur automatique (`Off` désactive l'injection)
6. Instruction par défaut intégrée correspondante

Pour la désactiver, ouvrez **Settings → Breeder** et passez **Automatically apply built-in instructions across projects** ou **This project** sur **Off** (effet au tour suivant). **Restore recommended settings** réactive le réglage partagé et supprime la dérogation du projet tout en conservant les approbations.

## Qualité, équilibre et économie

Dans **Settings → Breeder**, **Quality**, **Balanced** et **Economy** classent les instructions candidates lorsque plusieurs correspondent à une tâche :

- **Quality** : réussites → plus faible pic de jetons par tâche → jetons totaux.
- **Balanced** : réussites → jetons totaux.
- **Economy** : jetons totaux → réussites.

Le paquet actuel inclut **une seule** instruction `general` vérifiée (`doc:baseline:~planning3`) : les trois objectifs sélectionnent donc cette même instruction.

## Évolution et vérification

Les instructions sont élaborées hors de vos conversations selon un cycle contrôlé :

`Génération de candidates → Comparaison de référence → Validation indépendante → Répétitions et anti-régression → Sélection gagnante → Revue et intégration → Application automatique`

Les outils de recherche (`src/strategy.ts`, `src/tool-evolution.ts`, `src/design-study.ts`, `scripts/`) explorent la comparaison A/B de conceptions, la révision conditionnelle, le regroupement d'appels d'outils et la préservation des comportements existants. Ces candidats restent distincts de la consigne intégrée (`doc:baseline:~planning3`). Breeder ne fait aucun appel non autorisé, ne modifie pas son propre code et ne se réentraîne pas sur votre machine.

## Résultats de benchmark

Instruction intégrée `doc:baseline:~planning3` (`deepseek-v4.1-flash-1214`) :

> Preserve existing behavior; make the smallest change and emit minimal output.

| Métrique (18 tâches appariées) | Référence (sans instruction) | `doc:baseline:~planning3` | Variation |
| --- | --- | --- | --- |
| Réussites | 18 / 18 | 18 / 18 | Maintenu |
| Jetons totaux | 9,245 | 7,424 | −19.7% |
| Temps total | 28,451 ms | 25,476 ms | −10.5% |

**Limites** : mesures issues d'une évaluation interne sur 18 tâches réservées (`benchmarks/3.25.0/`) face à la référence. Il ne s'agit pas d'un classement externe et les mêmes gains ne sont pas garantis sur tous les projets réels. Un taux de 100 % sur ce petit ensemble ne reflète pas la capacité générale de programmation, et certains candidats testés ont fait moins bien que la référence.

## Révision de texte optionnelle

Lancez des révisions ponctuelles avec votre compte DeepSeek. Les commandes qui appellent le modèle demandent une confirmation via `/breeder review confirm <code>` dans les 2 minutes.

| Commande | Usage |
| --- | --- |
| `/breeder` | Renvoie vers la gestion de flux dans **Settings → Breeder**. |
| `/breeder doctor` | Vérifie la session et la connexion du client Settings. |
| `/breeder review <request>` | Brouillon, révision indépendante et une correction si besoin (2–3 appels). |
| `/breeder review --auto <request>` | Ignore la révision pour les transformations sur une ligne ≤300 caractères (1–3 appels). |
| `/breeder review --compare <request>` | Compare révision complète et chemin conditionnel sur un brouillon (2–3 appels). |

```text
/breeder review --auto Raccourcis cette phrase : Enregistrez votre travail puis rouvrez la fenêtre.
```

Les commandes locales comme `/breeder review --stats`, `--rate` et `cancel` ne font aucun appel au modèle. Consultez [docs/commands.md](docs/commands.md) pour la référence complète, incluant `/breeder demo` et `/breeder migrate` (qui renvoie un plan et une signature sans migrer immédiatement).

## Confidentialité et coût

| Mode | Appels extra | Impact contexte / coût | Clé API |
| --- | --- | --- | --- |
| Consigne intégrée | 0 | Ajoute le texte au prompt système (pas 0 jeton d'entrée ; aucun appel séparé) | Non |
| `/breeder review` optionnel | 1–3 par exécution | Consomme le quota du compte DeepSeek | Non (compte) |
| Benchmarks en direct | Plafond du script | API payante uniquement avec flags d'approbation | Oui (`DEEPSEEK_API_KEY`) |

Uniquement pour `/breeder review` : requêtes limitées à 4,000 caractères sur un modèle de compte vérifié DeepSeek V4.1 Flash 1214 ; ni l'historique ni les fichiers du projet ne sont lus, modifiés ou testés. Les statistiques ne stockent ni requêtes ni réponses (en mémoire uniquement, jusqu'à 100 paires session/projet × 100 entrées, effacées à la fermeture). Les conversations Harness normales suivent l'accès fichiers habituel de Harness.

## Documentation développeur et licence

- Référence complète des commandes : [docs/commands.md](docs/commands.md)
- Compilation depuis les sources (`bun install --frozen-lockfile`, `bun run pack:plugin`), scripts hors ligne et benchmarks : [docs/development.md](docs/development.md)
- Licence : non spécifiée (aucun fichier `LICENSE` ni champ `license` dans `package.json`).
