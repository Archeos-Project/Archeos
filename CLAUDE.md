# Instructions for Claude

Archeos is a tool for reading unknown files by hand, one layer at a time. The rules below apply to every contributor's Claude. They add to the contributing guide, which you must follow too:

@CONTRIBUTING.md

## Never do this

- **Never add knowledge of a format, an instruction set or a language to `src/`, `desktop/` or `scripts/`**, not even as a default, a suggestion, an example that applies itself, or a special case to go faster. If a request needs it, say so and offer a general tool that lets people write the rule themselves, or a file in `presets/`.
- Never add a runtime dependency, a network request or telemetry, and never loosen the content security policy. The studied file is read, never run.
- Never break existing projects, rules or presets. French and English syntax words must both keep working, and a new field needs a default for files saved without it.
- Never commit a studied file, a personal project, a secret or a personal path. Build test data in the test itself.

## Language

Write code, comments, tests, commit messages and pull requests in English, even when the person talks to you in another language. Answer the person in their own language.

A new interface text goes in the code in English, inside `tr('…')`, and in `src/locales/fr.js` in French. If the behaviour people see changes, update `docs/guide.md` and `docs/guide.fr.md` together, and `README.md` with `README.fr.md`.

## How the code works

- Files in `src/` are plain scripts, not modules. Each one wraps itself in a function and exposes one global object, except the page itself (`page/` and `app.js`) and `session.js` (the worker). The files of `page/` share their top-level names, loaded in the order of `index.html`: code that runs while loading may only use the files before it. No bundler or framework.
- The page only draws. `session.js` runs in a worker and does all the calculation, so a slow rule never freezes the interface. Do not calculate in `page/`.
- A new file in `src/` must be loaded where it is used: a `<script>` tag in `src/index.html` for the page, before `app.js`, and for the worker both `importScripts` in `src/session.js` and the list in `scripts/build.js`.
- In `page/`, change the project only inside `change(() => { … })`. It handles undo, saving and recalculation, and copies the project first: look up the rule or layer inside the callback, not before.
- Text from a file or a person goes through `esc()` before reaching `innerHTML`.
- The engine has shortcuts (decision tree, partial reading, several threads). They must give exactly what trying the rules one by one gives; `tests/speed.test.js` checks it.
- Files can reach 256 MB. Avoid work or memory that grows with the size of the file when it could follow what is on screen or what changed.

## Before saying it is done

1. Add a test that fails without your change.
2. Run `npm run format`, `npm run lint` and `npm test`, and `npm run test:ui` if you changed `src/page/`, `src/app.js`, `src/style.css`, `src/index.html` or `desktop/`, and report failures as they are. Do not skip, weaken or delete a test to make it pass.
3. If you changed the engine, compare `npm run bench -- <file> <rules.archeos.json>` before and after.
4. If you changed the interface, look at it with `npm start` or `npm run serve`: French and English, light and dark, and a narrow window.
5. Add a line under `[Unreleased]` in `CHANGELOG.md` if people will notice the change.

## Git

- Work on a branch, never directly on `main`. One subject per branch and per pull request, without unrelated rewrites.
- Ask before you commit, push, open a pull request, merge or publish, unless the person already asked for it.
- Do not rewrite published history, and do not change the version or push a tag unless a release was requested.
- Fill in the pull request template honestly: only check what was really done.
