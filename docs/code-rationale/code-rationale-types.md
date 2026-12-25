# Rationale: src/types.ts

## A heartbeat mode is a word or a whole number

`HeartbeatModeSchema` accepts `off`, `lite`, `full` or a whole number from 1 on. A number N means every N turns ([ADR 0001](../adr/0001-heartbeat-anchors-to-activation.md)). The schema refuses 0, negative numbers and fractions, because the schedule divides by N. The mode is saved with the default soul, so a number comes back as the same number in the next session.

## New fields are lenient

Version 1.2.1 ignored the newer fields of SoulSpec. A soul with an odd value in one of them loaded before, and it must go on loading. So these fields use `lenient` or `lenientList`: they drop the value that does not fit and write a warning to the log. In a list, only the items that do not fit are dropped. In most older fields, an odd value still makes the manifest invalid. [ADR 0005](../adr/0005-how-the-plugin-reads-soulspec.md) has the rules.

## An empty path counts as not given

`SoulPathSchema` treats an empty text such as `"style": ""` as a missing field, as version 1.2.1 did. So the standard file name applies.

An empty list in `interactionMode` counts as not given too, so the default `text` applies.

## Paths are checked with the rules of Windows too

`staysInSoulFolder` uses `win32.isAbsolute`. This function finds `/etc/x` as well as `C:/x`. So the same manifest is valid or invalid on every system.

## Laws are sorted here

The schema sorts the safety laws by priority when it reads them. So the prompt and `/soul-info` show the same order, and no other code has to sort. Laws with the same priority keep their order in the file.

## No `enum`

The lists of words use `Schema.Literals`. `erasableSyntaxOnly` in `tsconfig.json` forbids `enum`, because an `enum` is more than a type: a tool that only removes the types from a file cannot run it.
