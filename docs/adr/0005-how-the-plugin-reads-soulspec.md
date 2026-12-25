# How the plugin reads SoulSpec

Status: accepted, implemented for [#9](https://github.com/riicodespretty/pi-soul-agent/issues/9). 2026-12-24.

## Context

A soul is a folder with a `soul.json`, the manifest, and Markdown files. [SoulSpec](https://github.com/clawsouls/soulspec/tree/main/docs/spec) describes them. Three versions matter: 0.5, 0.5.3 with the avatar, and the draft of 0.6 with a rules file and packs. The specification leaves questions open that a reader of real souls has to answer:

- A soul comes from somebody else. Its manifest names files, and the plugin puts their text into the prompt, which goes to the provider.
- Many manifests do not name all files that lie in the folder.
- The folder name and the name in the manifest can differ, and two souls can have the same name.
- SoulSpec states safety laws twice: in `soul.json` for tools, and in `SOUL.md` for the model.
- The plugin must not lose a soul because of a field that it does not use.

## Decision

### Paths stay in the soul folder

Each path in `files` and `examples` is relative to the soul folder. An absolute path, a `..` segment, a backslash or a null byte makes the manifest invalid. Before the plugin reads one of these files, it follows all links, and the real file must lie in the real soul folder. Without this rule, a soul could put any file of the user into the prompt.

The plugin reads only regular files, also for `soul.json`. A read of a pipe or a device can wait forever, or take what the user types. OMP would then not start, although the user had never chosen that soul.

`files.avatar` is such a path or an `https://` URL. The plugin checks only the text and never opens the picture, so a missing one does no harm.

### Standard files count without an entry

When the manifest does not name them, the plugin reads `SOUL.md`, `IDENTITY.md`, `RULES.md`, `AGENTS.md`, `STYLE.md` and `HEARTBEAT.md` if they exist in the folder. It reads `USER_TEMPLATE.md` and the examples only when the manifest names them.

A file that the manifest names must be there. If it is missing, the load fails at the level that reads the file. `SOUL.md` must always be there from Level 2, because a soul without its text has nothing to say.

Two kinds of files do not stop a soul when they cannot be read. The plugin leaves them out and logs the reason:

- **A standard file that the manifest does not name**, except `SOUL.md`.
- **The file in `files.rules`.** Version 1.2.1 ignored this field, and a soul that it loaded must keep loading.

### The key comes first, then the name in the manifest

The key of a soul is its folder name in a search folder: `<name>`, or `<owner>/<name>` one level deeper. `/soul` compares the text that the user typed with the keys of all souls, and then with the names in their manifests. It never builds a path from that text.

The plugin searches eight folders, and the first one that has a key wins. A broken soul keeps its key, so a soul with the same key in a later folder does not take its place unnoticed. A soul whose key belongs to an earlier folder cannot be found by its manifest name, because `/soul` and `/soul-list` name a soul by its key, and that key means the other soul.

### The default soul loads only from its origin

A key alone does not say which soul the user chose. When the soul was gone, or the user opened another project, a project folder with the same key or manifest name could supply the default soul. The text of a cloned project then went into the prompt, although nobody had typed `/soul` there. See [#27](https://github.com/riicodespretty/pi-soul-agent/issues/27).

So the plugin saves the origin with the key: the absolute path where it found the soul. A new session reads the default soul only from there:

- **The origin must be the folder of the key in a search folder of this session.** The five home folders are the same in every project, so a soul in one of them loads everywhere. The three project folders belong to the working folder, so a soul of one project loads only there. The plugin refuses any other origin, also when the soul is still in it.
- **The key cannot lead out of a search folder.** A key with `..`, or an absolute path as a key, is refused.
- **The origin is the path as found, without following links.** The plugin follows a link at each load. So the default soul stays when the link gets a new target.
- **There is no second place to look.** When the soul cannot be read from its origin, the user sees a notice and the session has no soul. `/soul <name>` still searches all eight folders.

A file from before this rule has no origin. The plugin then looks for the soul in the five home folders only, by its key and then by its manifest name. It does not rewrite the file. The next `/soul <name>` or `/soul --heartbeat` adds the origin. A file with an empty or relative origin is not valid, and counts as no default soul.

### Rules load with the persona

`RULES.md` is part of the prompt from Level 2 on, right after the personality and the identity. Hard rules must hold whenever the persona does. If they came only with Level 3, the default Level 2 would leave them out.

### The laws of a virtual soul stay out of the prompt

A virtual soul acts only through text. SoulSpec advises its author to write the laws into `SOUL.md` too, where the model reads them. The laws in `soul.json` are the copy for tools. If the plugin added this copy to the prompt, the model would read each law twice, and the prompt of souls that work today would change. `/soul-info` shows the laws to the user.

A soul with any other environment can have a body. Its laws are part of the prompt at every level, sorted by priority with the lowest number first, even when `SOUL.md` repeats them.

### Odd values do not stop a soul

Version 1.2.1 ignored the newer fields, so an odd value in one of them must not make a soul disappear. The plugin drops the value, or takes the default in its place, and writes a warning to the log of OMP.

Most older fields stay as strict as they were. So an unknown `environment` still makes the manifest invalid. A guess would be wrong here, because the value decides whether the model reads the laws. The rule for paths is strict in every field, also in the new ones.

The prompt states a fact about hardware or safety only when the manifest does.

### The terminal gets no control characters

The list of souls and the tab completion show texts of souls that the user has only downloaded. A terminal takes some control characters as commands. With them, a description could write to the clipboard of the user. So the plugin removes all control characters but line breaks and tabs before OMP shows a text. The model still gets the text as it is.

### A pack loads like a persona

A pack of SoulSpec 0.6 must hold a `SOUL.md` too, so it loads like any other soul. The plugin reads the fields `includes`, `memory`, `rules` and `registry`, but does nothing with them, because 0.6 is still a draft.

## Considered options

- **Put the laws of every soul into the prompt** (rejected). The model of a virtual soul would read them twice.
- **Reject a manifest with any odd value** (rejected). A soul that loaded yesterday would be gone after an update.
- **Build the path of a soul from the typed name**, as 1.2.1 did (rejected). A name such as `../../other` could leave the search folders. It also made a lookup by manifest name impossible.
- **Keep the loaded souls in a cache**, as 1.2.1 did (rejected). After one `/soul x`, the list showed only `x`. The cache is not needed either: only the commands and the start of a session read souls from the disk, and a session keeps its own soul.

## Consequences

- Some souls that 1.2.1 loaded no longer load:
  - a soul with a path that is not allowed any more, such as an absolute path or one with `..`, also when 1.2.1 found the file inside the folder
  - a soul that needs a text file behind a link that leads out of its folder
  - at Levels 2 and 3, a soul with an empty `files.soul` and no `SOUL.md`
  - a soul that lies deeper than `<owner>/<name>`, or inside the folder of another soul
  - a soul outside the search folders, which `/soul` found by a path such as `../../other`
  - a soul whose key also belongs to a broken link in an earlier search folder
- `/soul` compares names exactly. On macOS, `/soul Coder` found the folder `coder` before. Now it does not. The same is true for a letter with an accent, when the typed name and the folder name have it in different Unicode forms.
- Hidden folders and the folder `_backup`, where ClawSouls keeps old copies, are not searched any more. Neither is a folder with control characters in its name, because tab completion would put them into the input line.
- Four search folders are new: `~/.omp/agent/souls`, `~/.clawsouls/souls`, `~/.openclaw/souls` and `.omp/souls`. Each comes before at least one older folder, and a soul in it wins over one with the same key there.
- The default soul of one project does not load in another project. The user sees a notice there, and can choose a soul with `/soul <name>`. A subfolder of the project and another checkout of it, such as a git worktree, count as another project, because the project folders belong to the working folder.
- When an old file without an origin names a soul in a project folder, the user must run `/soul <name>` once more.
- When the author of a virtual soul wrote the laws only into `soul.json`, the model does not know them. Only `/soul-info` shows them.
