# Contributing to Archeos

Issues are welcome in English or French. Code and pull requests are in English, so that everyone can read them.

## The one rule that never bends

Archeos knows no file format, no instruction set and no language. Nothing in `src/` or `desktop/` may contain such knowledge, suggest a rule based on it, or apply a preset without being asked. That knowledge belongs in rules people write, or in the optional files of `presets/`.

## Setup

Install Node.js 22.12 or later, then follow [Development](README.md#development) in the README. Before opening a pull request, run:

```sh
npm run format
npm run lint
npm test
npm run test:ui
```

`npm run test:ui` drives the real application, with its window hidden, and needs Electron (`npm run electron:install`). Set `ARCHEOS_VISIBLE=1` to watch it, or `ARCHEOS_APP` to the path of a built `Archeos.exe` to test that one instead of the source code.

Add a test for each fix or feature. If you touch the engine, `npm run bench -- file rules.archeos.json` tells you whether it got slower.

## Where things are

| Path | Role |
| --- | --- |
| `src/engine.js` | Rule engine. A layer only keeps its marked characters, the rest is read from the file |
| `src/session.js` | Separate calculation thread, which only redoes what changed |
| `src/graph.js` | Function graph and call graph |
| `src/page/`, `src/app.js`, `src/style.css` | Interface, one file per part of the window |
| `src/forms.js` | Simple rules and completion |
| `src/compare.js` | Comparison of a project's rules with a preset |
| `src/memory.js`, `src/run.js` | Memory scratchpad, and the simulated run that uses it |
| `src/study.js`, `src/align.js` | Counting, repeats and examples; comparison of two files |
| `src/records.js` | Groups as tables |
| `src/arrows.js` | Arrows in the margin |
| `src/notes.js`, `src/locals.js` | Comments and bookmarks, names in a function |
| `src/storage.js` | Storage of projects in a browser |
| `src/i18n.js`, `src/locales/` | Languages |
| `desktop/` | Windows application |
| `tests/`, `tests/ui/` | Tests of the code, and of the real application |
| `scripts/` | Build, packaging, local server, benchmark |

The code has no runtime dependency and no build step for development.

[CLAUDE.md](CLAUDE.md) gives these rules, and some technical ones, to contributors who work with Claude Code. Keep it up to date, and put your personal instructions in `CLAUDE.local.md`, which Git ignores.

## Language and style

- Everything in the repository is in English: code, comments, names of tests, commit messages and pull requests. French only lives in `src/locales/fr.js`, in the files whose name ends in `.fr.md`, in the French presets, and in the French words the rule syntax accepts. `npm test` looks for French left in the code.
- `npm run format` lays out the code with Prettier; the checks fail if it was not run.
- Write commit messages in the imperative: "Add the call graph". Keep one subject per commit, and explain why in the body when it is not obvious.

## Translations

The English texts in the code are the translation keys, written in place: `tr('Layer {0}', k)`. `{0}` marks a value, and `plural(n, 'rule')` handles plurals. A text without a translation is shown in English.

If you change or add a text:

1. Write it in English in the code, inside `tr('…')`.
2. Run `npm run texts -- fr` to list what is missing, and add it to `src/locales/fr.js`.

`npm test` fails if a translation is missing, unused, or lost one of its values.

To add a language:

1. Create `src/locales/<code>.js` on the model of `fr.js`.
2. Add its name and number format in `src/i18n.js`, and its `<script>` tag in `src/index.html`.
3. Words of the rule syntax are listed under `words`. The engine only accepts French and English ones, so leave `words` empty unless you also teach them to `engine.js`, `forms.js` and `memory.js`.

## Releasing

1. Choose the number with the [roadmap](docs/roadmap.md): a repair, even with a small addition it needed, only changes the third one.
2. Update the version in `package.json` and `VERSION` in `src/app.js`, and move the entries of `CHANGELOG.md` under it.
3. Push a tag such as `v1.0.1`. The release workflow runs the checks, builds the files and prepares a draft release to review and publish.
