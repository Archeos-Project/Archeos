# Feuille de route d'Archeos

[English](roadmap.md)

Où Archeos pourrait aller, des petites réparations aux idées lointaines. C'est une direction, pas une promesse : il n'y a pas de dates, l'ordre peut changer, et plus on descend dans la page, moins c'est certain. Ce qui est déjà fait se trouve dans le [journal des versions](../CHANGELOG.md).

| Version | La question à laquelle elle aide à répondre |
| --- | --- |
| 2.8.x | Ce qui existe marche-t-il bien ? |
| 2.9 | Plus de personnes peuvent-elles utiliser Archeos ? |
| 3.0 | Comment ces fichiers fonctionnent-ils ensemble ? |
| 3.x | Qu'est-ce qui est caché dedans, et qui peut m'aider ? |
| 4.0 | Que se passe-t-il si je change cette valeur ? |
| 5.0 | Quelle était l'idée de l'auteur ? |

## Ce qui ne changera pas

- **Archeos ne connaît aucun format, aucune instruction, aucune langue.** Chaque nouvel outil reste général, et ce sont des personnes qui écrivent les règles. Les pré-réglages restent facultatifs.
- **Le fichier étudié n'est jamais exécuté ni modifié.**
- **Rien ne quitte votre ordinateur** sans que vous le demandiez.
- **Vos projets continuent de s'ouvrir**, même après une version majeure.
- **La vitesse fait partie du travail.** Ce qui est à l'écran passe d'abord, et un nouvel outil ne doit pas ralentir ceux qui ne s'en servent pas.

## 2.8.x : réparer

- Corriger ce que l'on nous signale, avant d'ajouter quoi que ce soit.
- Parcourir toute l'interface avec un vrai lecteur d'écran. Le nom des boutons et des champs est contrôlé automatiquement, mais pas le confort d'utilisation.
- Étudier deux groupes côte à côte : emploient-ils les mêmes symboles, de la même façon ?
- Comparer les fichiers dans le graphe aussi : quelles fonctions ont changé, et lesquelles ont seulement été déplacées.
- Des groupes dans des groupes, pour les formats construits en arbre.
- Des actions pour les instructions AVX du pré-réglage Windows x64. Dans six programmes de Windows (484 000 instructions), presque toutes celles qui arrêtent encore une exécution sont de ce genre ; les autres, FPU comprises, sont moins de 1 sur 1 000.
- Garder une exécution, et en comparer deux.

## 2.9 : s'ouvrir à plus de monde

- Des versions pour Linux et macOS, une fois vraiment essayées sur ces systèmes.
- D'autres langues pour l'interface, apportées par des personnes qui les parlent.
- D'autres leçons comme la première : les couches du dessus, les liens entre des endroits, une exécution.
- Un avis de nouvelle version, désactivé au départ, car il lui faut Internet.

## 3.0 : un projet de plusieurs fichiers

La façon d'enregistrer les projets change, c'est donc une version majeure. Les anciens projets seront convertis, et une copie de l'original gardée.

- **Plusieurs fichiers dans un projet** : un programme et ses bibliothèques, ou toutes les tablettes d'un même site. Un lien peut mener d'un fichier à l'autre, et les règles peuvent être partagées.
- **Un format de projet fait de fichiers texte lisibles**, que l'on peut suivre avec Git.
- **Des fichiers de plus de 256 Mo**, lus morceau par morceau. Tout lire prendra toujours un temps qui grandit avec la taille : seul ce qui est à l'écran peut être immédiat.
- **Sous le capot** : découper `engine.js`, et décrire le langage des règles dans un document à part.

## 3.x : couches cachées et travail partagé

- **Des couches qui fabriquent des octets** : quand un fichier contient des données compressées ou chiffrées, vos actions produisent les octets décodés, et une nouvelle pile de couches les lit. Sans la clé, un chiffrement bien fait reste fermé : aucun outil n'y peut rien.
- **Réunir le travail de deux personnes** sur un même fichier, et choisir quand elles ne sont pas d'accord.
- **Une ligne de commande** : appliquer des règles à un fichier, ou à mille, et exporter le résultat.
- **Une collection commune de pré-réglages**, à télécharger soi-même, chacun vérifié par une personne.

## 4.0 : écrire aussi bien que lire

- Changer une valeur dans la traduction, et voir quels octets changent.
- Enregistrer le résultat dans un **nouveau fichier**. L'original reste intact.
- Voir ce qui dépend de la valeur changée, comme une taille, une adresse ou une somme de contrôle, avant d'enregistrer.
- Une règle qui ne peut pas être suivie à l'envers le dit, au lieu de deviner.

## 5.0 : des instructions à l'intention

- **Des règles sur les formes** : reconnaître une boucle, un choix ou une série de cas dans un graphe, comme on reconnaît aujourd'hui des suites de symboles.
- **Suivre une valeur** dans une fonction, de l'endroit où elle naît à ceux où elle sert.
- Écrire des couches qui montent des instructions aux expressions, puis à un programme lisible.
- Ce que la compilation a effacé, comme les noms et les commentaires de l'auteur, ne peut pas être retrouvé. On ne peut que le comprendre et le renommer, à la main.

## Encore plus loin

- **Des signes sur des images** : repérer des signes sur la photographie d'une inscription, et en faire la couche 0. Une écriture ancienne s'étudierait alors avec les mêmes outils qu'un programme.
- **Des sons et des signaux**, découpés en symboles à la main.
- **Des preuves** : dire pourquoi l'on croit à chaque lecture et avec quelle certitude, et voir tout ce qui tombe si une hypothèse est fausse.
- **Un langage de règles qui survit à l'application**, assez bien décrit pour que d'autres outils puissent le lire.

## Participer

Une idée, un besoin, un désaccord sur l'ordre : [ouvrez un ticket](https://github.com/Archeos-Project/Archeos/issues), en anglais si possible. Pour écrire du code, commencez par [CONTRIBUTING.md](../CONTRIBUTING.md).
