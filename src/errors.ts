import { Data } from "effect";

/** A JSON file has a syntax error or does not fit its schema. */
export class ManifestParseError extends Data.TaggedError("ManifestParseError")<{
  readonly message: string;
  readonly path?: string;
  readonly cause?: unknown;
}> {}

/** A file cannot be read or written. */
export class FileSystemError extends Data.TaggedError("FileSystemError")<{
  readonly message: string;
  readonly path?: string;
  readonly cause?: unknown;
}> {}

/** A soul was not found, or one of its files stopped the load. */
export class SoulLoadError extends Data.TaggedError("SoulLoadError")<{
  readonly message: string;
  readonly cause?: unknown;
}> {}
