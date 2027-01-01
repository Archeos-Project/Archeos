# Changelog

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow the [roadmap](docs/roadmap.md): the first number changes with a new direction, the second with a new step, and the third with repairs and the small additions that go with them. Projects keep opening in every one.

## [Unreleased]

## [2.8.3] - 2027-01-01

### Added

- In an action, `stop "too large" when A > 9` stops the run and says why in the panel; `known(A)` is 1 if the value of `A` is known, otherwise 0.

### Fixed

Errors of the complete Windows x64 preset, found by running the same instructions in Archeos and on a real processor. To update an earlier project, use "Compare" in the list of presets, and take the changed rules, pieces and tables together.

- `PSRLQ` and `PSLLQ` by a constant shift by bits: a run shifted eight times too far.
- `XCHG` with the accumulator (codes `91` to `97`, and `90` with `R8`) is read and run; `XCHG R8, RAX` was shown as `NOP`.
- `XADD` writes to the right place when the same register gives the address and the value.
- Shifts of 8-bit values with a useless REX.W count on 5 bits.
- `BSF` and `BSR` on 32 bits leave the whole register alone when the value is zero.
- A run of the preset stops, and says why, where a processor refuses to go on: a division whose result is too large, an SSE instruction at an address that is not a multiple of 16, and `LOCK` where it is not allowed. `LDDQU` between two registers, which does not exist, is no longer read.

## [2.8.2] - 2027-01-01

### Fixed

Three reading errors of the complete Windows x64 preset, found by comparing it with Microsoft's `dumpbin`. A project made earlier keeps its own rules: the "Compare" button of the preset list shows what changed; take the changed rules, pieces and tables together.

- An address calculated on 32 bits (prefix `67`) is shown with 32-bit registers: `LEA EAX, [EDX+ECX*1]`. A run now calculates such an address and cuts it to 32 bits, instead of stopping. `JECXZ` is no longer shown as `JRCXZ`.
- `CMOV`, `CMPXCHG` and `XADD` on 64 bits are no longer shown with 16-bit registers when a useless `66` comes first. `UMONITOR` shows a 64-bit register.
- Reading no longer stops for a while after a jump table that is not aligned, that leads far away, or that leads to two parts of the program.

## [2.8.1] - 2027-01-01

### Changed

- The Windows application has a new identifier. Uninstall an earlier version before you install this one; your projects stay in place.

## 2.8.0 - 2026-12-31

### Added

- **A first lesson**, on a small invented file: six short steps to select, name, group, split into fields and read the result as a table. You do everything yourself, and can leave at any time. It starts from the home screen or from `Ctrl+K`.
- **The graph with the keyboard**: the arrow keys go from symbol to symbol, then from block to block. `Shift` and the arrows scroll.

## 2.7.0 - 2026-12-31

### Added

- **Numbers with a point in actions**: `float8(A * 2 + root(B))` calculates on the bits of the cells, in 8 or 4 bytes, and `int(float8(A))` gives a whole number. The run and the memory show such a number next to its bits.
- The complete Windows x64 presets follow the SSE instructions on floating-point numbers (calculations, comparisons, conversions, roundings), and those that mix, compare and gather the bytes of a vector.

### Fixed

- The guide still said that the parity flag was not calculated.

## 2.6.0 - 2026-12-31

### Added

- **A run stops when a place is used**: a watched register, or a watched place in memory, can stop the run when it is written, or also when it is read. Going back, the run stops at the step that wrote it.
- **History of a value**: every step that wrote a watched place, with what it left there, and a way back to just before each one.
- The names you gave in a function are shown in its run too, next to the registers and the slots of the stack they stand for.
- The complete Windows x64 presets calculate the parity flag. Conditions that depend on it no longer stop the run.

## 2.5.0 - 2026-12-31

### Added

- **Data view**, next to the graph: the copies of a group as a table, with one row for each copy and one column for each of its characters. Rows can be sorted and filtered, a cell selects its symbols, and a position leads to the file.
- **Left to read**, in the study panel: the longest stretches that no rule reads yet, with the group they are in, and whether their symbols are varied, repetitive or dense.
- Export of this table as CSV, for a spreadsheet, or as JSON, for another program. A text of the file that looks like a formula is written so that a spreadsheet does not run it.

## 2.4.0 - 2026-12-31

### Added

- **Comparison of two files**, in the study panel, "Another file". Your rules read both files, and what they read is compared: what changed, what is only in one of them, what moved, and what is read alike with another content. Each difference shows the passage in both files.
- **Bringing work over**: the names, comments, bookmarks and names in functions given in another project are brought to the open file, each at the place that corresponds. Those whose surroundings changed are left for you to check, and what you already wrote here is kept.

## 2.3.0 - 2026-12-31

### Added

- **Study panel**, for symbols whose meaning is unknown. It works on any layer, in the whole file, in the selection or in a group:
  - **Symbols**: how many times each one is there, which ones start or end groups, and what comes right before and after them.
  - **Repeats**: the sequences that are there several times, from those that cover the most text, the most frequent or the longest. Each one leads to its occurrences and to a new rule.
  - **Examples**: gather sequences that seem to be of the same kind, and Archeos writes the pattern that fits them all, ready to become a rule.
  - **Hypotheses**: several translations of a character, shown side by side on passages of the file, before keeping one.

### Changed

- Changing the note or the tags of a rule no longer reads the file again.

## 2.2.0 - 2026-12-31

### Added

- **Names in a function**: select a text of the translation or the graph, for example with a double click, and press `N`. It is shown under its name in this function only, in the translation, the graph and the export. The panel lists the names of the current function, and `Ctrl+K` finds them.
- **Breakpoints with a condition**, such as `A == 0`, or that only stop on a later pass. A condition that cannot be answered stops the run and says why.
- **Watched values**: calculations whose result stays displayed at each step, and stands out when it changes.

### Changed

- Names in a function belong to the studied file, like comments: they are exported with the rules, but are not part of presets. Earlier versions open such projects, but lose these names when saving.
- The interface is split into smaller files, one per part of the window.

## 2.1.1 - 2026-12-31

### Fixed

- The translation can be read without a mouse: once it has the focus, the arrow keys go from one symbol to another, and from one page to the next.
- Screen readers announce the highlighted choice in the "Go to" window and in the suggested names.

### Changed

- The published installer and archive are now started and tested before each release, not only the source code.

## 2.1.0 - 2026-12-30

### Added

- **Comments** on a position of the file: select a symbol and press `;`. They appear in the translation, the graph, the exported text and the preview of a link, and a corner marks their symbol. They follow it from layer to layer.
- **Bookmarks**: `Ctrl+B` adds or removes one, `F2` and `Shift+F2` go from one to the next.
- The list of named places also shows comments and bookmarks, and filters them. `Ctrl+K` finds the text of a comment.

### Changed

- Comments and bookmarks belong to the studied file: they are exported with the rules, but are not part of presets. Earlier versions open such projects, but lose their comments when saving.

### Fixed

- Undoing the name of a place updates the displayed translation and graph at once.

## 2.0.0 - 2026-12-30

### Added

- A rule can have an **action**: what its character does to the memory when it is run. It is written with the calculations of a translation and the orders of the memory scratchpad, plus `go`, `stop`, `nothing` and `when`. The editor shows the action of the first sequence recognized.
- **Run** panel: follow these actions from any symbol, one step at a time, on a simulated memory. Steps can be undone, up to 200,000 of them. Breakpoints, step over a call, run to the selection. What a step reads and writes is colored, and each value leads to the symbol that wrote it. The current symbol is outlined in the symbols, the translation and the graph. The file itself is never run.
- What memory holds before a run is kept with the rules, and in presets.
- The parts of the file can be placed in the simulated memory at their real addresses (`load`), for each symbol with a given name (`each Section : load …`). `position(…)` and `address(…)` convert between the two.
- A named place without an action, such as a function of Windows, stops the run and asks what it does; the answer is kept (`at Name : …`) and used for all its calls. `?` is a new unknown value.
- The complete Windows x64 preset can be run: 162 of its rules have an action (moves, calculations and their flags, shifts, multiplications, divisions, bits, repeated strings, jumps, calls, vector copies and logic), checked against a separate description of the processor. The file is placed in memory at its addresses, and functions of Windows are recognized. An instruction without an action, such as those on floating-point numbers, stops the run and asks.
- **Compare** offers the actions your rules do not have, and what memory holds before a run.
- Memory scratchpad: comparisons (`==`, `!=`, `<`, `>`, `<=`, `>=`), `&&`, `||` and `!`, and parts of cells (`part EAX = RAX.4 clear`). A part written into an unknown cell is known.

### Changed

- Earlier versions open rules that have actions, but ignore the actions and lose them when saving.

## 1.3.0 - 2026-12-29

### Added

- Rules can say what is found at a position: `:function`, `:call`, `:jump` or `:if`, next to the plain `:place`. A new box, "Nothing continues after", marks the rules that end a function. Simple rules offer the same choice.
- **Graph** view of a function: its blocks, joined by jumps and by the two outcomes of each condition. A call does not end a block, and a jump to another function leaves the graph.
- Call graph: the functions that lead to the selected one and the ones it calls, up to three calls away.
- Arrows in the margin tell calls and conditions apart from other links.
- The presets for 64-bit Windows programs use these kinds of links. The complete one has a new rule for `INT 41`, which stops the program at once.
- All 665 rules of the complete Windows x64 preset have tags, in French and English: parts of the file, kinds of instructions, and memory operands. **Compare** adds them to a project that already uses this preset.

### Changed

- Presets saved with the new kinds of links need version 1.3.0 or later.
- The source code is now in English, translation keys included, and laid out by Prettier. Files, projects and rules written with French words still open as before.

### Fixed

- An example in the field splitter stayed in French when the application was in English.

## 1.2.0 - 2026-12-29

### Added

- **Rules > Presets > Compare** shows what a preset has that the project does not, and takes only what you choose. Your own rules are kept, and nothing that would replace your work is checked in advance. A renamed rule is recognized.
- Tags on rules: click tags to filter the rules, then tag, turn on or turn off everything shown at once. Tags follow the rules into exports and presets.
- List of named places, to filter by name or position and sort, from the left column or `Ctrl+K`. It stays open while you go from one place to the next.

### Fixed

- Undoing a change made before version 1.1.0 no longer breaks the panel of the selected symbol.

## 1.1.0 - 2026-12-29

### Added

- When a named place is selected, the panel says which rule named it and from which symbol, with a link to each.
- Rules can carry a note, shown when their result is selected and when they name the selected place.
- The complete Windows x64 preset has notes on 85 rules, and now exists in English: `windows-x64-executable-complete`.

## 1.0.0 - 2026-12-29

First public version.

### Added

- English interface, chosen from the system language or in the settings. Words of the rule syntax are accepted in English and French.
- Settings: language, light or dark theme, shortcuts, version, projects folder.
- Filter and folding for long lists of rules, resizable columns.
- Windows installer and portable archive.

### Changed

- Clearer header and toolbar, save buttons always in view, more visible field borders.
- Messages are shown in front of dialogs.
- The source is now in `src/`, and presets in `presets/`.

[Unreleased]: https://github.com/Archeos-Project/Archeos/compare/v2.8.3...HEAD
[2.8.3]: https://github.com/Archeos-Project/Archeos/compare/v2.8.2...v2.8.3
[2.8.2]: https://github.com/Archeos-Project/Archeos/compare/v2.8.1...v2.8.2
[2.8.1]: https://github.com/Archeos-Project/Archeos/releases/tag/v2.8.1
