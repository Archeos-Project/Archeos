# Archeos

[![CI](https://github.com/Archeos-Project/Archeos/actions/workflows/ci.yml/badge.svg)](https://github.com/Archeos-Project/Archeos/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

[Français](README.fr.md)

Read an unknown file by hand, one layer at a time.

You select symbols, name them, and Archeos recognizes them everywhere else. The next layer then reads the characters you created, until the file can be read as plain text. It works for a program, a file format, a cipher or a forgotten script.

**Archeos knows no format and no instruction.** It starts empty and applies nothing on its own: every rule is yours.

![A file of 37 unknown bytes: a signature is named, one rule finds the four records, and the fields become a table](docs/images/demo-en.gif)

## Features

- Layers of rules, with a simple form or a full pattern language: groups, conditions, calculations, tables, reusable pieces, tags.
- A clickable translation, with arrows for jumps, named places, names in a function, comments, bookmarks and "What leads here?".
- Graphs of functions and calls, drawn from what your rules say about jumps, conditions and calls.
- A memory scratchpad: stack, registers and calculator, filled in by hand.
- A debugger that never runs the file: your rules say what each symbol does, and you follow them step by step, forward and back, on a simulated memory, with conditional breakpoints and watched values.
- Tools to study unknown symbols: what they are next to, what repeats, what examples have in common, and hypotheses to compare.
- The copies of a group as a table, to sort, filter and export as CSV or JSON.
- Comparison of two files by what your rules read, and names and comments brought over to a new version.
- Presets you choose to keep and reuse, never imposed.
- Automatic saving, undo history, light and dark themes, English and French.
- The studied file is read, never run. Nothing leaves your computer.

## In pictures

**Layers of rules** turn raw bytes into characters you named. Here, a Windows program read with the optional preset.

![Layers of rules on the left, marked symbols in the middle, details of the selection on the right](docs/images/symbols-en.png)

**The translation**: the same file, read as text, with its jumps and its calls.

![Instructions of a function, with arrows for its jumps](docs/images/translation-en.png)

**The graph** of a function, drawn from what the rules say about jumps and conditions.

![Blocks of instructions linked by arrows, yes and no](docs/images/graph-en.png)

**The run** follows the rules step by step on a simulated memory. The file itself is never run.

![Registers and stack next to the current instruction](docs/images/run-en.png)

## Install

**Windows (64-bit)**: download the installer from the [latest release](https://github.com/Archeos-Project/Archeos/releases/latest). It is not signed, so Windows SmartScreen may warn you: choose "More info", then "Run anyway". Each release lists the SHA-256 checksums of its files.

**Browser**: download `Archeos.html` from the same page and open it. Projects are then kept by that browser. It is slower than the application on large files.

Files can be up to 256 MB. Only Windows has been tested for the application.

## First steps

1. Import a file, as bytes or as text.
2. Select a sequence you recognize, press `Enter`, and give it a name.
3. Add a layer to write rules about the characters you created.

The [guide](docs/guide.md) explains every concept, the syntax and the shortcuts. The [roadmap](docs/roadmap.md) shows where the project could go.

## Presets

Optional presets for 64-bit Windows programs are in [`presets/`](presets). Add them from **Rules > Presets**.

- `windows-x64-executable-complete`: headers, sections, imports, exports, functions, resources, strings and x86-64 instructions, with readable names and explanatory notes.
- `executable-windows-x64-complet`: the same one in French.
- `executable-windows-64-bits`: a lighter version of the same subject, in French.

`archeos-suite.archeos.json` is a larger set of rules written while studying one program, as an example, in French.

## Development

Node.js 22.12 or later is needed.

```sh
npm install
npm run electron:install
npm start
```

| Command | What it does |
| --- | --- |
| `npm start` | Runs the application from source |
| `npm run serve` | Serves the page at `http://localhost:4173` |
| `npm test`, `npm run lint` | Tests, code checks |
| `npm run test:ui` | Tests of the real application, with its window hidden |
| `npm run format` | Lays out the code |
| `npm run build` | Builds `Archeos.html`, a single standalone file |
| `npm run dist` | Builds `release/Archeos-win32-x64/Archeos.exe` |
| `npm run dist -- --installer` | Also builds the installer and the archive |

The application has no runtime dependency. See [CONTRIBUTING.md](CONTRIBUTING.md) for how the code is organized and how to add a language.

## License

[MIT](LICENSE)
