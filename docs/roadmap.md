# Archeos roadmap

[Français](roadmap.fr.md)

Where Archeos could go, from small repairs to distant ideas. It is a direction, not a promise: there are no dates, the order can change, and the further down the page, the less certain it is. What is already done is in the [changelog](../CHANGELOG.md).

| Version | The question it helps answer |
| --- | --- |
| 2.8.x | Does what exists work well? |
| 2.9 | Can more people use Archeos? |
| 3.0 | How do these files work together? |
| 3.x | What is hidden inside, and who can help me? |
| 4.0 | What happens if I change this value? |
| 5.0 | What was the author's idea? |

## What will not change

- **Archeos knows no format, no instruction and no language.** Every new tool stays general, and rules are written by people. Presets stay optional.
- **The studied file is never run and never modified.**
- **Nothing leaves your computer** unless you ask for it.
- **Your projects keep opening**, even after a major version.
- **Speed is part of the work.** What is on screen comes first, and a new tool must not slow down those who do not use it.

## 2.8.x: repairs

- Fix what people report, before adding anything.
- Go through the whole interface with a real screen reader. The names of the controls are checked automatically, but not how it feels to use.
- Study two groups side by side: do they use the same symbols, in the same way?
- Compare files with the graph too: which functions changed, and which only moved.
- Groups inside groups, for formats built like trees.
- Actions for the AVX instructions of the Windows x64 preset. In six Windows programs (484,000 instructions), almost all those that still stop a run are of this kind; the others, FPU included, are fewer than 1 in 1,000.
- Save a run, and compare two of them.

## 2.9: open to more people

- Linux and macOS versions, once they have really been tried on these systems.
- Other languages for the interface, contributed by people who speak them.
- More lessons like the first one: layers above, links between places, a run.
- Notice of a new version, off by default, because it needs the Internet.

## 3.0: a project with several files

This changes how projects are saved, so it is a major version. Earlier projects will be converted, and a copy of the original kept.

- **Several files in one project**: a program and its libraries, or all the tablets of one site. A link can lead from one file to another, and rules can be shared.
- **A project format made of readable text files**, which can be followed with Git.
- **Files larger than 256 MB**, read piece by piece. Reading everything will still take time that grows with the size: only what is on screen can be immediate.
- **Under the hood**: split `engine.js`, and describe the rule language in a document of its own.

## 3.x: hidden layers and shared work

- **Layers that make bytes**: when a file contains compressed or encrypted data, your actions produce the decoded bytes, and a new stack of layers reads them. Without the key, encryption that is well made stays closed: no tool can change that.
- **Merge the work of two people** on the same file, and choose when they disagree.
- **Command line**: apply rules to a file, or to a thousand, and export the result.
- **A shared collection of presets**, downloaded by hand, each one checked by a person.

## 4.0: write as well as read

- Change a value in the translation, and see which bytes change.
- Save the result as a **new file**. The original stays untouched.
- See what depends on the changed value, such as a size, an address or a checksum, before saving.
- A rule that cannot be followed backwards says so, instead of guessing.

## 5.0: from instructions to intent

- **Rules on shapes**: recognize a loop, a choice or a series of cases in a graph, as sequences of symbols are recognized today.
- **Follow a value** through a function, from where it is born to where it is used.
- Write layers that go up from instructions to expressions, then to a readable program.
- What compilation erased, such as the author's names and comments, cannot be recovered. It can only be understood and named again, by hand.

## Even further

- **Signs on images**: mark signs on the photograph of an inscription, and make them layer 0. An ancient writing would then be studied with the same tools as a program.
- **Sounds and signals**, cut by hand into symbols.
- **Evidence**: say why you believe each reading and how sure you are, and see everything that falls if one hypothesis is wrong.
- **A language of rules that outlives the application**, documented well enough for other tools to read it.

## Take part

An idea, a need or a disagreement on the order: [open an issue](https://github.com/Archeos-Project/Archeos/issues). To write code, start with [CONTRIBUTING.md](../CONTRIBUTING.md).
