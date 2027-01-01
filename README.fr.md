# Archeos

[![CI](https://github.com/Archeos-Project/Archeos/actions/workflows/ci.yml/badge.svg)](https://github.com/Archeos-Project/Archeos/actions/workflows/ci.yml)
[![Licence : MIT](https://img.shields.io/badge/licence-MIT-blue.svg)](LICENSE)

[English](README.md)

Lire un fichier inconnu à la main, couche par couche.

Vous sélectionnez des symboles, vous les nommez, et Archeos les reconnaît partout ailleurs. La couche suivante lit alors les caractères que vous avez créés, jusqu'à ce que le fichier se lise comme un texte. Cela vaut pour un programme, un format de fichier, un code secret ou une écriture oubliée.

**Archeos ne connaît aucun format ni aucune instruction.** Il démarre vide et n'applique rien de lui-même : chaque règle est la vôtre.

![Un fichier de 37 octets inconnus : une signature reçoit un nom, une règle trouve les quatre articles, et les champs deviennent un tableau](docs/images/demo-fr.gif)

## Fonctions

- Des couches de règles, avec un formulaire simple ou un langage de motifs complet : groupes, conditions, calculs, tables, morceaux réutilisables, étiquettes.
- Une traduction cliquable, avec des flèches pour les sauts, des endroits nommés, des noms propres à une fonction, des commentaires, des signets et « Qui mène ici ? ».
- Des graphes de fonctions et d'appels, tirés de ce que vos règles disent des sauts, des conditions et des appels.
- Un brouillon de mémoire : pile, registres et calculatrice, à remplir à la main.
- Un débogueur qui n'exécute jamais le fichier : vos règles disent ce que fait chaque symbole, et vous les suivez pas à pas, en avant et en arrière, sur une mémoire simulée, avec des points d'arrêt à condition et des valeurs surveillées.
- Des outils pour étudier des symboles inconnus : ce qui les entoure, ce qui se répète, ce que des exemples ont en commun, et des hypothèses à comparer.
- Les exemplaires d'un groupe sous forme de tableau, à trier, à filtrer et à exporter en CSV ou en JSON.
- La comparaison de deux fichiers d'après ce que vos règles y lisent, et la reprise des noms et des commentaires dans une nouvelle version.
- Des pré-réglages que l'on choisit de garder et de réutiliser, jamais imposés.
- Enregistrement automatique, historique d'annulation, thèmes clair et sombre, français et anglais.
- Le fichier étudié est lu, jamais exécuté. Rien ne quitte votre ordinateur.

## En images

**Les couches de règles** transforment les octets bruts en caractères que vous avez nommés. Ici, un programme Windows lu avec le pré-réglage facultatif.

![Les couches de règles à gauche, les symboles marqués au centre, le détail de la sélection à droite](docs/images/symbols-fr.png)

**La traduction** : le même fichier, lu comme un texte, avec ses sauts et ses appels.

![Les instructions d’une fonction, avec des flèches pour ses sauts](docs/images/translation-fr.png)

**Le graphe** d’une fonction, tracé d’après ce que les règles disent des sauts et des conditions.

![Des blocs d’instructions reliés par des flèches, oui et non](docs/images/graph-fr.png)

**L’exécution** suit les règles pas à pas, sur une mémoire simulée. Le fichier lui-même n’est jamais exécuté.

![Les registres et la pile à côté de l’instruction en cours](docs/images/run-fr.png)

## Installation

**Windows (64 bits)** : téléchargez l'installeur de la [dernière version](https://github.com/Archeos-Project/Archeos/releases/latest). Il n'est pas signé, Windows SmartScreen peut donc vous avertir : choisissez « Informations complémentaires », puis « Exécuter quand même ». Chaque version donne les sommes SHA-256 de ses fichiers.

**Navigateur** : téléchargez `Archeos.html` sur la même page et ouvrez-le. Les projets sont alors gardés par ce navigateur. Il est plus lent que l'application sur les gros fichiers.

Un fichier peut peser jusqu'à 256 Mo. L'application n'a été essayée que sous Windows.

## Premiers pas

1. Importez un fichier, en octets ou en texte.
2. Sélectionnez une suite que vous reconnaissez, appuyez sur `Entrée` et donnez-lui un nom.
3. Ajoutez une couche pour écrire des règles sur les caractères que vous avez créés.

Le [guide](docs/guide.fr.md) explique chaque notion, la syntaxe et les raccourcis. La [feuille de route](docs/roadmap.fr.md) montre où le projet pourrait aller.

## Pré-réglages

Des pré-réglages facultatifs pour les programmes Windows 64 bits se trouvent dans [`presets/`](presets). Ajoutez-les depuis **Règles > Pré-réglages**.

- `executable-windows-x64-complet` : en-têtes, sections, imports, exports, fonctions, ressources, textes et instructions x86-64, avec des noms parlants et des notes qui expliquent.
- `windows-x64-executable-complete` : le même, en anglais.
- `executable-windows-64-bits` : une version plus légère du même sujet.

`archeos-suite.archeos.json` est un ensemble de règles plus long, écrit en étudiant un programme, à titre d'exemple.

## Développement

Il faut Node.js 22.12 ou plus récent. Les commandes sont dans le [README anglais](README.md#development), l'organisation du code et l'ajout d'une langue dans [CONTRIBUTING.md](CONTRIBUTING.md).

## Licence

[MIT](LICENSE)
