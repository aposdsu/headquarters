// The app's files name each other as its own build understands. This lets plain
// Node find them too. It has to be loaded before any of them is.

import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";

const APP = new URL("../../../../", import.meta.url);

registerHooks({
  resolve(name, context, next) {
    const { parentURL } = context;
    const file = name.startsWith("@/")
      ? new URL(name.slice(2), APP)
      : name.startsWith(".") && parentURL && !parentURL.includes("node_modules")
        ? new URL(name, parentURL)
        : null;
    if (!file || existsSync(fileURLToPath(file)))
      return next(file?.href ?? name, context);
    const found = [".ts", ".tsx", "/index.ts"].find((end) =>
      existsSync(fileURLToPath(file) + end),
    );
    return next(file.href + (found ?? ""), context);
  },
});
