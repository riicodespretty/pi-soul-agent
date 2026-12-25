import type { ExtensionContext } from "@oh-my-pi/pi-coding-agent";
import { Cause } from "effect";

/** Renders each error of a cause with the stack frames above the first one inside Effect. */
export function describeCause(cause: Cause.Cause<unknown>): string {
  return Cause.prettyErrors(cause)
    .map(({ name, message, stack = "" }) => {
      const frames = stack.slice(stack.lastIndexOf(message) + message.length);
      const [ownFrames] = frames.split(/\n.*node_modules[\\/]effect[\\/]/, 1);
      return `${name}: ${message}${ownFrames}`;
    })
    .join("\n");
}

/** Removes the control characters that can command a terminal. Line breaks and tabs stay. */
export const printableText = (text: string) =>
  text.replace(/(?![\n\t])\p{Cc}/gu, "");

export function notifyUI(
  ctx: ExtensionContext,
  message: string,
  level?: Parameters<ExtensionContext["ui"]["notify"]>[1]
): void {
  if (ctx.hasUI) {
    ctx.ui.notify(printableText(message), level ?? "info");
  }
}
