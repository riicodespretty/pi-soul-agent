# Rationale: src/loader.ts and src/services/soul-fs.ts

`src/loader.ts` finds the souls in the search folders and reads them. `src/services/soul-fs.ts` reads and checks single files. [ADR 0005](../adr/0005-how-the-plugin-reads-soulspec.md) has the rules for both. This page explains the details that look odd in the code.

## The search sorts the names

When two folders hold a soul with the same key or the same manifest name, the first match wins. Bun does not sort the names that `readDirectory` returns, so the first match could be another one on another disk. `namesIn` sorts them, and the same folders always give the same soul.

## An unreadable entry keeps its key

`kindOfEntry` says if an entry holds a key, and if it is a folder that can hold other souls. An entry that the plugin cannot look at holds its key, for example a broken link or a folder without the right to open it. If it left the key out, a soul with the same key in a later folder would take its place, and the user would get another soul without a notice. Now the load fails and names the problem.

## Some names are skipped

`SKIPPED_NAME` leaves out hidden entries and `_backup`, where ClawSouls keeps old copies. It also leaves out names with control characters, because tab completion would put them into the input line, where they can command the terminal.

## Only regular files are read

`readRegularFile` asks for the type of a file before it reads it. A read of anything else, such as a pipe or a device, can wait forever. OMP waits for the souls when it starts, so one such file in a downloaded soul would block it.

## A file that cannot be read

`logAndLeaveOut` writes the reason to the log and goes on without the file. It is used only for a standard file that the manifest does not name, and for the file in `files.rules`. Every other failure stops the load.
