# Guide d'Archeos

[English](guide.md)

![La traduction d'une fonction, avec des appels cliquables et des flèches](images/translation-fr.png)

![Le graphe d'une fonction : des blocs reliés par des conditions](images/graph-fr.png)

## Premiers pas

Sur l'écran d'accueil, « Apprendre sur un petit fichier » ouvre un fichier inventé pour cela, et une leçon de six étapes courtes. Vous faites tout vous-même, la leçon regarde seulement ce qui est à l'écran ; vous pouvez passer une étape, ou partir quand vous voulez. Elle est aussi dans la liste de `Ctrl+K`.

## Notions

- **Couche 0** : les symboles bruts du fichier (octets ou caractères).
- **Couche n** : relit la couche n-1 et y remplace des suites de symboles par de nouveaux caractères.
- **Ordre** : dans une couche, les règles sont en concurrence, ou s'appliquent l'une après l'autre. Dans ce cas, chacune voit les caractères créés par les précédentes.
- **À la suite** : autre ordre possible d'une couche. Chaque suite commence là où finit la précédente. Là où aucune règle ne convient, la lecture s'arrête et l'endroit est signalé ; elle reprend après un motif au choix, ou au groupe suivant. La lecture peut se limiter à un groupe d'une couche du dessous.
- **Arrêts** : ils se regroupent selon leurs premiers symboles, du début le plus fréquent au plus rare. Chacun mène à ses exemples, ou à une nouvelle règle.
- **Règle masquée** : une règle qui n'a jamais servi, alors qu'elle conviendrait là où une règle placée plus haut a été retenue, est signalée avec un exemple.
- **Règle** : un nom, une *orthographe* (la suite), une *grammaire* (ce qui doit ou ne doit pas l'entourer), une *traduction* facultative, qui peut contenir des calculs : `{*.fin + d.sle :hex}`.
- **Condition** : une règle peut dépendre d'une valeur, même éloignée : `<Type> == 2`, ou `<+Type> == 2` dans le groupe en cours.
- **Groupe** : une règle peut délimiter une zone sans rien remplacer. Les règles des couches du dessus peuvent être réservées à ce groupe ; `^`, `$` et `@+3C` s'y rapportent alors.
- **Morceau réutilisable** : un texte écrit une fois et inséré par `#Nom` dans les motifs, les conditions et les traductions. `{#Nom}` affiche la valeur du calcul qu'il contient.
- **Position cliquable** : `{*.fin + d.sle :lieu}` dit que ce nombre est une position du fichier. Elle devient un lien dans la traduction, et « Qui mène ici ? » retrouve tout ce qui y mène.
- **Sorte de lien** : à la place de `:lieu`, une règle peut dire ce que l'on trouve à cette position. `:appel` : une fonction qui est appelée, puis la lecture continue. `:saut` : la suite est là-bas. `:si` : la suite est là-bas ou juste après, selon une condition. `:fonction` : une fonction commence là, comme l'annonce une table du fichier. La case « Rien ne continue après » marque les règles qui finissent une fonction, par exemple un retour. Archeos ne devine rien de tout cela : ce sont vos règles qui le disent.
- **Graphe d'une fonction** : la vue « Graphe » découpe en blocs la fonction qui contient le symbole choisi, et les relie. Vert, la condition est remplie ; rouge, elle ne l'est pas ; bleu, un saut ; gris, la simple suite. Une condition coupe un bloc, un appel non. Un saut vers le début d'une autre fonction quitte celle-ci : il mène à une boîte en pointillés.
- **Graphe des appels** : le bouton « Appels » de cette vue montre les fonctions qui mènent à celle-ci et celles qu'elle appelle, jusqu'à trois appels de distance. Un clic sur une fonction la place au centre.
- **Se déplacer dans un graphe** : tirez le fond, ou faites défiler ; `Ctrl` et la molette changent la taille ; un clic sur une ligne montre son autre bout ; ◀ et ▶ passent d'une fonction à l'autre. Au clavier, haut et bas vont de symbole en symbole, puis au bloc qui suit ou qui mène ici ; gauche et droite vont au bloc d'à côté ; `Alt+Entrée` suit un saut ; `Maj` et les flèches font défiler. Un saut dont la destination ne se calcule pas, comme un `switch` qui passe par une table, finit son bloc : ce qui le suit n'est pas dans le graphe.
- **Flèches** : dans la marge, une flèche relie chaque symbole aux positions que sa traduction affiche. Bleue, elle descend ; rouge, elle remonte ; verte, c'est un appel ; en tirets, une condition ; en pointillés, elle mène au milieu d'un symbole. Un crochet indique une cible hors de la page, une pointe seule un endroit visé depuis ailleurs. Cliquer sur une flèche y mène, et la survoler montre un aperçu de l'endroit.
- **Page** : une règle peut demander de passer à la page suivante de la traduction, par exemple après un retour de fonction. Plusieurs de ces caractères à la suite ne ferment qu'une page ; une page compte 2 000 symboles au plus.
- **Endroit nommé** : un nom donné à une position. Il remplace l'adresse partout où une règle l'affiche avec `:lieu`, et titre l'endroit dans la traduction. « Parcourir la liste », dans la colonne de gauche, montre tous les endroits nommés, à filtrer par nom ou par position.
- **Commentaire** : ce que vous avez compris à une position, écrit dans le panneau du symbole choisi ou avec `;`. Il s'affiche après le symbole dans la traduction, derrière `//`, dans le graphe et dans le texte exporté ; un coin marque le symbole. Un commentaire écrit sur un octet reste avec le caractère dont cet octet fait partie.
- **Signet** : `Ctrl+B` garde le symbole choisi à portée de main, `F2` va au signet suivant. La liste des endroits montre les noms, les commentaires et les signets, ensemble ou séparément. Commentaires et signets appartiennent au fichier étudié : les pré-réglages n'en contiennent pas.
- **Nom dans une fonction** : un même texte, comme un registre ou une case de la pile, ne veut pas dire la même chose d'une fonction à l'autre. Sélectionnez-le dans la traduction ou le graphe, par exemple d'un double clic, et appuyez sur `N` : il s'affiche sous le nom choisi, dans cette fonction seulement. Le texte d'origine apparaît quand on survole le nom. Seul un texte entier est remplacé : nommer `R1` ne touche pas à `R12`. Vos règles doivent dire où les fonctions commencent, avec `:appel` ou `:fonction`.
- **Règle qui nomme** : une règle avancée peut nommer un endroit elle-même (« Nommer un endroit »), par exemple chaque fonction d'après une table du fichier. Un nom donné à la main l'emporte toujours.
- **Mémoire** : un brouillon à remplir à la main, à côté de la traduction. On y donne des valeurs à des registres (`A = 5`), on pose, reprend, réserve et libère sur une pile, on écrit à une adresse (`[Sommet + 8].4 = 1 // compteur`). Une ligne par étape, et l'on peut revenir à n'importe laquelle. Une valeur jamais donnée reste inconnue. La même ligne sert de calculatrice, et `fichier[0x3C].4` lit dans le fichier.
- **Morceau de case** : `morceau AX = RAX.2` fait de `AX` les 2 octets de poids faible de `RAX` ; `morceau AH = (RAX >> 8).1` prend l'octet suivant. Avec `efface` à la fin, écrire le morceau met à 0 le reste de la case.
- **Étude** : ce bouton compte et compare les symboles avant que vous sachiez ce qu'ils veulent dire, dans tout le fichier, dans la sélection ou dans un groupe. Il ne fait que des remarques : c'est vous qui jugez ce qu'elles valent.
- **Voisins** : dans l'étude des symboles, en choisir un montre ce qui le précède et ce qui le suit. `×12` veut dire douze fois plus souvent que si les symboles étaient mélangés : c'est souvent la trace d'une règle d'écriture.
- **Répétitions** : les suites trouvées au moins deux fois. Leurs exemplaires ne se chevauchent pas, et un morceau d'une suite de la liste qu'on ne trouve presque jamais ailleurs n'y est pas.
- **Exemples** : sélectionnez une suite, « Ajouter aux exemples », puis faites de même avec d'autres qui se ressemblent. Archeos écrit le motif qui convient à toutes. Ce qui change de l'une à l'autre est écrit avec les symboles qu'on y a vus, `["a" "o"]`, ou avec `.` si vous acceptez n'importe quel symbole.
- **Hypothèses** : plusieurs traductions d'un même caractère, comparées sur des passages du fichier. Celle que vous gardez devient sa traduction, et la précédente reste dans la liste. Elles sont enregistrées avec les règles.
- **Comparer deux fichiers** : « Étude », « Un autre fichier », puis choisissez un projet ou un fichier. Vos règles lisent les deux, jusqu'à la couche affichée, et c'est ce qu'elles lisent qui est comparé : une fonction déplacée n'est pas une nouvelle fonction, et une instruction dont la cible a changé est « lue pareil, avec un autre contenu ». Sur la couche 0, ce sont les symboles bruts qui sont comparés. L'autre fichier n'est pas modifié.
- **Reprendre un travail** : quand l'autre fichier a un projet, ses noms, ses commentaires et ses signets peuvent être repris dans le fichier ouvert, par exemple dans sa nouvelle version. Ceux qui sont retrouvés sont déjà cochés. « À vérifier » veut dire que quelque chose y correspond, mais que ce qui l'entoure a changé. Ce que vous avez déjà écrit ici n'est jamais remplacé, et Annuler retire tout d'un coup.
- **Données** : cette vue montre les exemplaires d'un groupe sous forme de tableau, une ligne par exemplaire, une colonne par caractère qu'on y trouve. Ses cellules sont les traductions données par vos règles. Cliquez sur un en-tête pour trier, sur une cellule pour sélectionner ses symboles, sur une position pour y aller. Les mots présents au début de toutes les cellules d'une colonne, comme « Taille : », ne sont montrés qu'au survol de son en-tête.
- **Reste à lire** : dans le panneau d'étude, les plus longs passages qu'aucune règle ne lit dans la couche affichée. « Dense » veut dire que presque tous les symboles sont aussi fréquents les uns que les autres, comme dans des données compressées ou chiffrées : il y a peu à y lire en l'état. « Répétitif » veut dire le contraire, comme dans une table de petits nombres.
- **Exporter un tableau** : en CSV pour un tableur, ou en JSON pour un autre programme. L'export suit le filtre et l'ordre de la vue.
- **Comparaisons** : dans la mémoire, `==`, `!=`, `<`, `>`, `<=` et `>=` donnent 1 ou 0, sans tenir compte des signes ; `&&`, `||` et `!` les combinent.
- **Action** : ce qu'un caractère fait à la mémoire quand on l'exécute, par exemple `A = {n}` ou `aller {*.fin + d.sle} quand Z == 0`. Les calculs vont entre accolades, comme dans une traduction ; les ordres se séparent par des retours à la ligne ou des `;`. Si le morceau `n` contient des octets bruts, `{n}` est leur nombre, octet de poids faible en premier ; s'il contient des caractères, c'est leur traduction. `aller` dit où continuer, `arrêter` finit l'exécution, `arrêter "trop grand" quand A > 9` dit aussi pourquoi, `rien` est pour un caractère sans effet. Archeos n'exécute jamais le fichier lui-même : il ne suit que vos actions.
- **Exécution** : ce bouton ouvre un panneau qui suit les actions à partir du symbole choisi. `F10` fait un pas, `Maj+F10` l'annule, `Ctrl+F10` passe par-dessus un appel, `F8` continue jusqu'à un point d'arrêt, `Maj+F8` remonte au précédent, `F9` met un point d'arrêt sur le symbole choisi. Le symbole en cours est encadré ; en vert ce que le pas a lu, en jaune ce qu'il a écrit. À côté de chaque valeur, une position dit quel symbole l'a écrite : cliquez pour y aller. Quand quelque chose est inconnu, l'exécution attend : répondez, passez le symbole, ou donnez une valeur (`A = 5`, `aller 0x400`). « Avant le départ » contient les valeurs de départ et les morceaux de registres, une ligne après l'autre :
  - `charger 0x400, 0x200, 0x1000` dit que 512 octets du fichier, à partir de la position `0x400`, se trouvent en mémoire à l'adresse `0x1000`. Un quatrième nombre donne la taille totale, complétée par des zéros. `position(A)` change alors une adresse en position dans le fichier, et `adresse(P)` fait l'inverse ; sans aucun `charger`, les deux sont identiques.
  - `chaque Nom : ORDRES` fait ces ordres pour chaque symbole de ce nom. Entre accolades, ils calculent comme l'action de sa règle : `chaque Place_fichier : charger {*.le}, {<+Taille>}, {<+Adresse>}`. Comme dans cette règle, seuls les noms des règles placées au-dessus sont utilisables.
  - `à Nom : ORDRES` dit ce que fait un endroit nommé, à la place de son symbole. Quand l'exécution arrive à un endroit nommé sans action, comme une fonction extérieure au fichier, le panneau vous le demande et écrit cette ligne pour vous. `à * : ORDRES` vaut pour tous. `A = ?` met dans `A` une valeur inconnue, différente de toutes les autres.
  - `connu(A)` vaut 1 si la valeur de `A` est connue, sinon 0. Une condition comme `connu(A) && A > 9` n'attend jamais de réponse.
  - `A = float8(B * 2 + racine(C))` lit les cases comme des nombres à virgule, au format IEEE 754 de 8 octets, ou de 4 octets avec `float4`. Dedans, `+ - * /` et les comparaisons calculent sur ces nombres, avec `racine`, `plancher`, `plafond`, `tronquer` et `proche`. `entier(B)` prend un nombre entier, `bits(B >> 32)` un calcul sur les bits, et `float8(float4(B))` passe d'une taille à l'autre. Dehors, `entier(float8(B))` donne la partie entière. Le panneau montre un tel nombre à côté de ses bits. Surveillez `float8(A)` pour lire ainsi un registre. `float` peut aussi s'écrire `flottant`.

  Avec le pré-réglage complet Windows x64, tout cela est déjà écrit : ouvrez un `.exe`, choisissez le premier symbole d'une fonction, et appuyez sur `F10`. Les instructions SSE sur les nombres à virgule sont calculées ; celles du FPU (`FLD`, `FADD`…), celles d'AVX et quelques autres (`PSRLW`, `SHLD` sur 16 bits…) n'ont pas encore d'action : l'exécution s'y arrête et vous demande.

  L'exécution recommence quand on rouvre le projet ; les points d'arrêt sont gardés.
- **Point d'arrêt avec condition** : dans la liste des points d'arrêt, écrivez une condition, par exemple `A == 0 && [Sommet].4 > 2`, pour ne s'arrêter que si elle est vraie. « passage » ne s'arrête qu'au énième passage où elle est vraie, compté depuis le dernier « Continuer ». Si une valeur inconnue empêche de répondre, l'exécution s'arrête et le dit.
- **Valeur surveillée** : un calcul, comme `A + 2` ou `[Sommet + 8].4`, dont le résultat reste affiché à chaque pas. Il est mis en valeur quand il change.
- **S'arrêter à un emplacement, et son historique** : quand une valeur surveillée est un emplacement, comme `A` ou `[Sommet + 8]`, l'exécution peut s'arrêter quand cet emplacement est écrit, ou aussi quand il est lu. L'adresse est calculée quand l'exécution continue, et reste la même jusqu'à l'arrêt. « Remonter » s'arrête au pas qui a écrit l'emplacement : c'est ainsi que l'on trouve d'où vient une valeur. « Historique » donne tous les pas qui l'ont écrit, et ↶ ramène juste avant l'un d'eux. Les noms donnés dans la fonction en cours s'affichent à côté de leurs registres et de leurs cases de la pile.
- **Table** : une liste « nombre = texte » remplie à la main, lue dans une traduction par `{Table[n & 7]}`.
- **Drapeaux** : `{Table[n] :drapeaux}` écrit le texte de chaque bit présent, séparés par des virgules.
- **Suivre une adresse** : `lire(position, n)` et `lire_be(position, n)` lisent n octets ailleurs dans le fichier. `carte(v, <Début>, <Taille>, <Arrivée>)` convertit v d'une numérotation à une autre, d'après une liste de plages lues dans le fichier. `{position :texte}` et `{position :texte16}` montrent le texte qui s'y trouve.
- **Signe** : `[A{d.sle :signe}]` écrit ` + 40`, ` - 8`, ou rien pour zéro.
- **Règle simple** : un formulaire (où commence la suite, jusqu'où elle va, comment l'afficher) qui écrit le motif à votre place. **Règle avancée** : le motif complet.
- **Découper un groupe en champs** : une ligne par champ, `Nom taille affichage`, et chaque ligne devient une règle simple.
- **Une fois pour chaque groupe** : une règle peut chercher dans tout le fichier, une fois par exemplaire d'un groupe. `<+Nom>` est alors le champ de cet exemplaire, et la suite trouvée lui reste reliée : les règles placées dedans lisent aussi ses champs avec `<+Nom>`.
- **Note** : un texte libre attaché à une règle : ce que c'est, à quoi cela sert. Elle s'affiche quand le résultat est sélectionné, et quand la règle nomme l'endroit choisi. Le panneau dit aussi quelle règle a nommé un endroit, et d'après quel symbole.
- **Étiquettes** : des mots de votre choix pour ranger vos règles, à écrire dans l'éditeur. Elles s'affichent en haut de la colonne de gauche : cliquez sur une ou plusieurs pour ne voir que les règles qui les portent toutes, ou sur « Sans étiquette » pour trouver les autres. Quand les règles sont filtrées, par étiquette ou par texte, « Étiqueter », « Activer » et « Désactiver » agissent sur toutes celles qui restent.
- **Pré-réglage** : des règles gardées pour d'autres fichiers. On les enregistre depuis un projet ou on les ajoute depuis un fichier `.archeos.json`, puis on les choisit en important un fichier, ou on les applique au projet ouvert. Les noms d'endroits n'en font pas partie.
- **Comparer** : dans la liste des pré-réglages, ce bouton montre ce qu'un pré-réglage a de plus que le projet ouvert, ou de différent. Vous cochez ce que vous reprenez, le reste ne bouge pas. Les règles que vous seul avez sont toujours gardées, et ce qui remplacerait votre travail n'est jamais coché d'avance. Une règle que vous avez supprimée est proposée comme absente.
- **Énième valeur** : dans un calcul, `<Nom[3]>` est la valeur du troisième caractère de ce nom, ou 0 s'il n'y en a pas autant.

## Deux langues

Les mots de la syntaxe existent en français et en anglais, et les deux sont acceptés à tout moment, quelle que soit la langue de l'application :

| Français | Anglais |
| --- | --- |
| `lire`, `lire_be`, `carte` | `read`, `read_be`, `map` |
| `.fin`, `.nb` | `.end`, `.count` |
| `:lieu`, `:texte`, `:signe`, `:drapeaux` | `:place`, `:text`, `:sign`, `:flags` |
| `:fonction`, `:appel`, `:saut`, `:si` | `:function`, `:call`, `:jump`, `:if` |
| `poser`, `reprendre`, `réserver`, `libérer`, `fichier[…]` | `push`, `pop`, `reserve`, `free`, `file[…]` |
| `aller`, `arrêter`, `rien`, `quand`, `connu(…)`, `morceau … efface` | `go`, `stop`, `nothing`, `when`, `known(…)`, `part … clear` |

## Raccourcis

`Ctrl+K` aller à une règle, une couche ou une position ; `Ctrl+F` chercher ; `Ctrl+Z` et `Ctrl+Y` annuler et rétablir ;
`Entrée` marquer le contenu sélectionné, `Maj+Entrée` son emplacement ; `Ctrl+Entrée` enregistrer la règle, `Ctrl+Maj+Entrée` puis écrire la suivante ;
les flèches vont d'un symbole à l'autre, dans les symboles, la traduction et le graphe ;
`Alt+Entrée` aller où mène le symbole choisi, `Alt+←` revenir, `Alt+→` avancer ;
`Ctrl+Espace` proposer des noms ;
`;` commenter le symbole choisi, `N` nommer un texte dans sa fonction, `Ctrl+B` y mettre un signet ou le retirer, `F2` et `Maj+F2` signet suivant ou précédent.

## Vitesse

`npm run bench -- fichier règles.archeos.json` mesure chaque action sur un vrai fichier. Ce qui rend l'application rapide :

- **Arbre de décision** : les questions que les règles posent aux octets, et leurs réponses, sont retenues. Un début déjà rencontré mène directement à sa règle.
- **Relecture partielle** : une règle modifiée ne fait relire que les endroits où le résultat peut changer.
- **Renforts** : lecture, liens et recherches sont partagés entre plusieurs fils, qui lisent le fichier dans la même mémoire. Cela demande l'application ou `npm run serve`. `Archeos.html`, ouvert depuis le disque, calcule sur un seul fil.
- **Ce que l'on regarde d'abord** : à l'ouverture, l'endroit affiché est lu avant le reste.

Aucun de ces raccourcis ne connaît de format ni d'instruction, et `tests/speed.test.js` vérifie qu'ils donnent le même résultat que les règles essayées une à une.
