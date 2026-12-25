import { Data } from "effect";

export class ManifestParseError extends Data.TaggedError("ManifestParseError")<{
  readonly message: string;
  readonly path?: string;
  readonly cause?: unknown;
}> {}

export class FileSystemError extends Data.TaggedError("FileSystemError")<{
  readonly message: string;
  readonly path?: string;
  readonly cause?: unknown;
}> {}

export class SoulLoadError extends Data.TaggedError("SoulLoadError")<{
  readonly message: string;
  readonly cause?: unknown;
}> {}
