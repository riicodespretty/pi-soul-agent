# Rationale: src/errors.ts

There are three error types, because callers treat three cases differently:

- `ManifestParseError`: a JSON file is not valid JSON, or a `soul.json` does not fit the schema.
- `FileSystemError`: a file cannot be read, or the default soul cannot be read, saved or removed.
- `SoulLoadError`: a soul cannot be loaded.

## Why the loader has only one error

Reading a soul can fail in both of the first two ways. `load` turns each of them into a `SoulLoadError` with the same message and the original error as its `cause`. A caller has to know only one type, and the message still names the file and the reason. A soul that does not exist is a `SoulLoadError` too.

`list` has no error at all. It logs a broken soul and leaves it out, so that one broken soul does not hide the others.

## Where the types help

Each failure is a part of the type of its Effect. So TypeScript knows that `load` can fail and that `list` cannot. The session state can fail in two ways, `FileSystemError` and `SoulLoadError`, because it also saves the default soul.

A manifest that does not fit the schema is such a failure and not a thrown exception. Version 1.2.1 threw it inside an Effect. An exception like that skips the code that handles errors, and no type shows it.
