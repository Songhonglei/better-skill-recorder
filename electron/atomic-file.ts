import { randomUUID } from "node:crypto";
import { accessSync, constants, existsSync, renameSync, rmSync, writeFileSync } from "node:fs";

export function atomicFile(file: string, body: string): void {
  if (existsSync(file)) accessSync(file, constants.W_OK);
  const tmp = file + "." + randomUUID() + ".tmp";
  try {
    writeFileSync(tmp, body, { mode: 0o600, flag: "wx" });
    renameSync(tmp, file);
  } finally {
    rmSync(tmp, { force: true });
  }
}
