# Archeos guide

[Français](guide.fr.md)

![The translation of a function, with clickable calls and arrows](images/translation-en.png)

![The graph of a function: blocks joined by conditions](images/graph-en.png)

## First steps

On the home screen, “Learn with a small file” opens a file made up for this, and a lesson of six short steps. You do everything yourself, the lesson only looks at what is on screen; you can skip a step, or leave at any time. It is also in the `Ctrl+K` list.

## Concepts

- **Layer 0**: the raw symbols of the file (bytes or characters).
- **Layer n**: reads layer n-1 again and replaces sequences of symbols with new characters.
- **Order**: within a layer, rules either compete or apply one after the other. In the second case, each rule sees the characters created by the earlier ones.
- **In sequence**: another possible order. Each sequence starts where the previous one ends. Where no rule fits, reading stops and the place is reported; it resumes after a pattern of your choice, or at the next group. Reading can be limited to a group from a layer below.
- **Stops**: grouped by their first symbols, from the most frequent beginning to the rarest. Each one leads to its examples, or to a new rule.
- **Masked rule**: a rule that was never used, although it would fit where a higher rule was chosen, is reported with an example.
- **Rule**: a name, a *spelling* (the sequence), a *grammar* (what must or must not surround it), and an optional *translation*, which can contain calculations: `{*.end + d.sle :hex}`.
- **Condition**: a rule can depend on a value, even a distant one: `<Type> == 2`, or `<+Type> == 2` in the current group.
- **Group**: a rule can mark out an area without replacing anything. Rules in the layers above can be limited to that group; `^`, `$` and `@+3C` then refer to it.
- **Reusable piece**: a text written once and inserted with `#Name` in patterns, conditions and translations. `{#Name}` shows the value of the calculation it contains.
- **Clickable position**: `{*.end + d.sle :place}` says that this number is a position in the file. It becomes a link in the translation, and "What leads here?" finds everything that leads to it.
- **Kind of link**: instead of `:place`, a rule can say what is found at that position. `:call`: a function that is called, then reading goes on. `:jump`: what follows is there. `:if`: what follows is there or right after, depending on a condition. `:function`: a function starts there, as a table in the file says. The "Nothing continues after" box marks the rules that end a function, for example a return. Archeos guesses none of this: your rules say it.
- **Function graph**: the "Graph" view splits the function that contains the selected symbol into blocks, and joins them. Green, the condition is met; red, it is not; blue, a jump; gray, simply what comes next. A condition ends a block, a call does not. A jump to the start of another function leaves this one: it leads to a dashed box.
- **Call graph**: the "Calls" button of that view shows the functions that lead to this one and the ones it calls, up to three calls away. Click a function to put it in the center.
- **Moving in a graph**: drag the background, or scroll; `Ctrl` and the wheel change the size; click a line to see its other end; ◀ and ▶ go from one function to the next. With the keyboard, up and down go from symbol to symbol, then to the block that follows or leads here; left and right go to the block beside; `Alt+Enter` follows a jump; `Shift` and the arrows scroll. A jump whose destination cannot be calculated, such as a `switch` that goes through a table, ends its block: what follows it is not in the graph.
- **Arrows**: in the margin, an arrow joins each symbol to the positions its translation shows. Blue goes down, red goes up, green is a call, dashes are a condition, dots lead into the middle of a symbol. A hook means a target outside the page, a lone arrowhead a place targeted from elsewhere. Click an arrow to follow it, hover over it for a preview.
- **Page**: a rule can ask for the next page of the translation, for example after a function returns. Several such characters in a row close only one page; a page holds at most 2,000 symbols.
- **Named place**: a name given to a position. It replaces the address wherever a rule shows it with `:place`, and is the heading of that place in the translation. “Browse the list”, in the left column, shows all named places, to filter by name or position.
- **Comment**: what you understood at one position, written in the panel of the selected symbol or with `;`. It appears after the symbol in the translation, after `//`, in the graph and in the exported text; a corner marks the symbol. A comment written on a byte stays with the character this byte becomes part of.
- **Bookmark**: `Ctrl+B` keeps the selected symbol within reach, `F2` goes to the next bookmark. The list of places shows names, comments and bookmarks, together or apart. Comments and bookmarks belong to the studied file, so presets do not contain them.
- **Name in a function**: the same text, such as a register or a slot of the stack, means different things from one function to another. Select it in the translation or the graph, for example with a double click, and press `N`: it is shown under the name you choose, in this function only. The original text appears when you hover over the name. Only a whole text is replaced: naming `R1` leaves `R12` alone. Your rules must say where functions start, with `:call` or `:function`.
- **Naming rule**: an advanced rule can name a place itself ("Name a place"), for example every function listed in a table of the file. A name you wrote yourself always takes precedence.
- **Memory**: a scratchpad filled in by hand, next to the translation. Give values to registers (`A = 5`), push, pop, reserve and free on a stack, write to an address (`[Top + 8].4 = 1 // counter`). One line per step, and you can return to any of them. A value never given stays unknown. The same line is a calculator, and `file[0x3C].4` reads from the file.
- **Part of a cell**: `part AX = RAX.2` makes `AX` the 2 low bytes of `RAX`; `part AH = (RAX >> 8).1` takes the next byte. With `clear` at the end, writing the part sets the rest of the cell to 0.
- **Study**: this button counts and compares symbols before you know what they mean, in the whole file, in the selection or in a group. It only makes remarks: you decide what they are worth.
- **Neighbours**: in the study of symbols, choosing one shows what comes right before and right after it. `×12` means twelve times more often than if the symbols were shuffled: this is often the trace of a rule of writing.
- **Repeats**: the sequences found at least twice. Their occurrences do not overlap, and a piece of a listed sequence that is hardly ever found elsewhere is not listed.
- **Examples**: select a sequence, "Add to the examples", then do the same with others that look alike. Archeos writes the pattern that fits them all. What changes from one to another is written with the symbols seen there, `["a" "o"]`, or with `.` if you allow any symbol.
- **Hypotheses**: several translations of the same character, compared on passages of the file. The one you keep becomes its translation, and the previous one stays in the list. They are saved with the rules.
- **Comparing two files**: "Study", "Another file", then choose a project or a file. Your rules read both, up to the displayed layer, and what they read is compared: a function that moved is not a new function, and an instruction whose target changed is "read alike with another content". On layer 0, raw symbols are compared. The other file is not changed.
- **Bringing work over**: when the other file has a project, its names, comments and bookmarks can be brought to the open file, for example to its new version. Those that are found again are already ticked. "To be checked" means that something corresponds, but that what surrounds it changed. What you already wrote here is never replaced, and undo removes everything at once.
- **Data**: this view shows the copies of a group as a table, one row for each copy, one column for each character found in them. Its cells are the translations given by your rules. Click a header to sort, a cell to select its symbols, a position to go there. Words found at the start of every cell of a column, such as "Size:", are only shown when you hover over its header.
- **Left to read**: in the study panel, the longest stretches that no rule reads in the displayed layer. "Dense" means that nearly all symbols are as frequent as one another, as in compressed or encrypted data: there is little to read there as it is. "Repetitive" means the opposite, as in a table of small numbers.
- **Exporting a table**: as CSV for a spreadsheet, or as JSON for another program. The export follows the filter and the order of the view.
- **Comparisons**: in the memory, `==`, `!=`, `<`, `>`, `<=` and `>=` give 1 or 0, without taking signs into account; `&&`, `||` and `!` combine them.
- **Action**: what a character does to the memory when it is run, for example `A = {n}` or `go {*.end + d.sle} when Z == 0`. Calculations go between braces, as in a translation; orders are separated by new lines or `;`. If the piece `n` holds raw bytes, `{n}` is their number, low byte first; if it holds characters, it is their translation. `go` says where to continue, `stop` ends the run, `stop "too large" when A > 9` also says why, `nothing` is for a character without effect. Archeos never runs the file itself: it only follows your actions.
- **Run**: this button opens a panel that follows the actions from the selected symbol. `F10` does one step, `Shift+F10` undoes it, `Ctrl+F10` steps over a call, `F8` continues to a breakpoint, `Shift+F8` goes back to one, `F9` puts a breakpoint on the selected symbol. The current symbol is outlined; green is what the step read, yellow what it wrote. Next to each value, a position says which symbol wrote it: click to go there. When something is not known, the run waits: answer, skip the symbol, or give a value (`A = 5`, `go 0x400`). “Before the start” holds starting values and parts of registers, one line after another:
  - `load 0x400, 0x200, 0x1000` says that 512 bytes of the file, from the position `0x400`, are found in memory at the address `0x1000`. A fourth number gives the total size, completed with zeros. `position(A)` then turns an address into a position in the file, and `address(P)` does the opposite; without any `load`, they are the same.
  - `each Name : ORDERS` does these orders for each symbol with this name. Between braces, they calculate like the action of its rule: `each Place_in_file : load {*.le}, {<+Size>}, {<+Address>}`. As in this rule, only the names of the rules above it can be used.
  - `at Name : ORDERS` says what a named place does, instead of its symbol. When a run reaches a named place without an action, such as a function outside the file, the panel asks for it and writes this line for you. `at * : ORDERS` is for all of them. `A = ?` puts an unknown value in `A`, different from all the others.
  - `known(A)` is 1 if the value of `A` is known, otherwise 0. A condition such as `known(A) && A > 9` never waits for an answer.
  - `A = float8(B * 2 + root(C))` reads cells as numbers with a point, in the IEEE 754 format of 8 bytes, or of 4 bytes with `float4`. Inside, `+ - * /` and comparisons calculate on these numbers, with `root`, `floor`, `ceil`, `trunc` and `nearest`. `int(B)` takes a whole number, `bits(B >> 32)` a calculation on bits, and `float8(float4(B))` goes from one size to the other. Outside, `int(float8(B))` gives the whole part. The panel shows such a number next to its bits. Watch `float8(A)` to read a register this way.

  With the complete Windows x64 preset, all this is already written: open an `.exe`, select the first symbol of a function, and press `F10`. SSE instructions on floating-point numbers are calculated; those of the FPU (`FLD`, `FADD`…), those of AVX and some others (`PSRLW`, `SHLD` on 16 bits…) have no action yet: the run stops there and asks.

  A run starts over when the project is opened again; breakpoints are kept.
- **Breakpoint with a condition**: in the list of breakpoints, write a condition such as `A == 0 && [Top].4 > 2`, to stop only when it is true. "pass" only stops the nth time it is true, counted from the last "Continue". If an unknown value prevents an answer, the run stops and says so.
- **Watched value**: a calculation, such as `A + 2` or `[Top + 8].4`, whose result stays displayed at each step. It stands out when it changes.
- **Stopping at a place, and its history**: when a watched value is a place, such as `A` or `[Top + 8]`, the run can stop when this place is written, or also when it is read. The address is calculated when the run continues, and stays the same until it stops. "Go back" stops at the step that wrote the place: this is how to find where a value comes from. "History" lists every step that wrote it, and ↶ goes back to just before one of them. Names given in the current function are shown next to their registers and slots of the stack.
- **Table**: a "number = text" list filled in by hand, read in a translation with `{Table[n & 7]}`.
- **Flags**: `{Table[n] :flags}` writes the text of each bit that is set, separated by commas.
- **Following an address**: `read(position, n)` and `read_be(position, n)` read n bytes elsewhere in the file. `map(v, <Start>, <Size>, <Target>)` converts v from one numbering to another, using a list of ranges read from the file. `{position :text}` and `{position :text16}` show the text found there.
- **Sign**: `[A{d.sle :sign}]` writes ` + 40`, ` - 8`, or nothing for zero.
- **Simple rule**: a form (where the sequence starts, how far it goes, how to show it) that writes the pattern for you. **Advanced rule**: the full pattern.
- **Splitting a group into fields**: one line per field, `Name size display`, and each line becomes a simple rule.
- **Once for each group**: a rule can search the whole file, once per instance of a group. `<+Name>` is then the field of that instance, and the match stays linked to it: rules placed inside also read its fields with `<+Name>`.
- **Note**: free text attached to a rule: what the result is, what it is for. It is shown when the result is selected, and when the rule names the selected place. The panel also says which rule gave a place its name, and from which symbol.
- **Tags**: words of your choice to sort your rules, written in the editor. They are shown at the top of the left column: click one or more to see only the rules that carry all of them, or “No tag” to find the others. When rules are filtered, by tag or by text, “Tag”, “Turn on” and “Turn off” act on all those left.
- **Preset**: rules kept for other files. Save them from a project or add them from an `.archeos.json` file, then choose them when importing a file, or apply them to the open project. Names of places are not part of them.
- **Compare**: in the list of presets, this button shows what a preset has that the open project lacks, or has differently. Check what you want to take, the rest does not move. Rules only you have are always kept, and nothing that would replace your work is checked in advance. A rule you deleted is offered as missing.
- **Nth value**: in a calculation, `<Name[3]>` is the value of the third character of that name, or 0 if there are not that many.

## Two languages

The words of the syntax exist in English and in French. Both are accepted at all times, whatever the language of the application:

| English | French |
| --- | --- |
| `read`, `read_be`, `map` | `lire`, `lire_be`, `carte` |
| `.end`, `.count` | `.fin`, `.nb` |
| `:place`, `:text`, `:sign`, `:flags` | `:lieu`, `:texte`, `:signe`, `:drapeaux` |
| `:function`, `:call`, `:jump`, `:if` | `:fonction`, `:appel`, `:saut`, `:si` |
| `push`, `pop`, `reserve`, `free`, `file[…]` | `poser`, `reprendre`, `réserver`, `libérer`, `fichier[…]` |
| `go`, `stop`, `nothing`, `when`, `known(…)`, `part … clear` | `aller`, `arrêter`, `rien`, `quand`, `connu(…)`, `morceau … efface` |

## Shortcuts

| Keys | Action |
| --- | --- |
| `Ctrl+K` | Go to a rule, a layer, a place or an action |
| `Ctrl+F` | Search |
| `Ctrl+Z`, `Ctrl+Y` | Undo, redo |
| `Enter`, `Shift+Enter` | Mark the selected content, or its location |
| `Ctrl+Enter`, `Ctrl+Shift+Enter` | Save the rule, or save it and write the next one |
| Arrow keys | Go from one symbol to another, in the symbols, in the translation and in the graph |
| `Alt+Enter` | Go where the chosen symbol leads |
| `Alt+←`, `Alt+→` | Back, forward |
| `Ctrl+Space` | Suggest names |
| `;` | Comment the selected symbol |
| `N` | Name the selected text in its function |
| `Ctrl+B` | Add or remove a bookmark |
| `F2`, `Shift+F2` | Next or previous bookmark |

## Speed

`npm run bench -- file rules.archeos.json` times each action on a real file. What makes the application fast:

- **Decision tree**: the questions rules ask about bytes, and the answers, are remembered. A beginning seen before leads straight to its rule.
- **Partial reading**: changing a rule only re-reads the places where the result can change.
- **Helpers**: reading, links and searches are shared between several threads that read the file in the same memory. This needs the application or `npm run serve`. `Archeos.html`, opened from disk, calculates on a single thread.
- **What you look at comes first**: on opening, the displayed place is read before the rest.

None of these shortcuts knows any format or instruction, and `tests/speed.test.js` checks that they give the same result as trying the rules one by one.
