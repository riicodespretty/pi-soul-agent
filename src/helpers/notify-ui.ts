import type { ExtensionContext } from "@oh-my-pi/pi-coding-agent";
import { Cause } from "effect";

/** Renders each error of a cause with the stack frames above the first one inside Effect. */
export const describeCause = (cause: Cause.Cause<unknown>) =>
  Cause.prettyErrors(cause)
    .map(({ name, message, stack }) => {
      const text = String(stack);
      const frames = text.slice(text.lastIndexOf(message) + message.length);
      const [ownFrames] = frames.split(/\n.*node_modules[\\/]effect[\\/]/u, 1);

      return `${name}: ${message}${ownFrames}`;
    })
    .join("\n");

/** Removes the control characters that can command a terminal. Line breaks and tabs stay. */
export const printableText = (text: string) =>
  text.replaceAll(/(?![\n\t])\p{Cc}/gu, "");

/** Shows a notice without control characters, or nothing when the host has no UI. */
export const notifyUI = (
  ctx: ExtensionContext,
  message: string,
  level: Parameters<ExtensionContext["ui"]["notify"]>[1]
) => {
  if (ctx.hasUI) {
    ctx.ui.notify(printableText(message), level);
  }
};
