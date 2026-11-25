import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { newId } from "../lib/security.ts";

/**
 * Where uploaded files live (security design §4.4): a folder outside anything a web server serves, under
 * random names (`yyyy/mm/<uuid>.<ext>`), so a path can't be guessed and a file name can't carry anything in.
 * Nothing here checks permissions: the routes do that before they open a file.
 */
export interface FileStore {
  /** Writes the bytes and returns where they are, relative to the store, with their SHA-256. */
  save(bytes: Buffer, ext: "pdf" | "jpg", now: Date): Promise<{ storagePath: string; sha256: Buffer }>;
  /** A stream of a stored file, or null if it isn't there (deleted from disk, or purged). */
  open(storagePath: string): Promise<NodeJS.ReadableStream | null>;
  /** Removes a stored file, e.g. after the database refused its row. Missing files are fine. */
  remove(storagePath: string): Promise<void>;
}

export function fileStore(root: string): FileStore {
  const base = resolve(root);
  /** The absolute path, refusing anything that would land outside the store (a corrupted or forged row). */
  const inside = (storagePath: string) => {
    const full = resolve(base, storagePath);
    if (!full.startsWith(base + sep)) throw new Error("file path outside the store");
    return full;
  };
  return {
    async save(bytes, ext, now) {
      const month = String(now.getUTCMonth() + 1).padStart(2, "0");
      const storagePath = `${now.getUTCFullYear()}/${month}/${newId()}.${ext}`;
      const full = inside(storagePath);
      await mkdir(dirname(full), { recursive: true });
      // Written under a temporary name and then renamed, so a half-written file never has the real name.
      const temp = `${full}.part`;
      await writeFile(temp, bytes, { flag: "wx" });
      await rename(temp, full);
      return { storagePath, sha256: createHash("sha256").update(bytes).digest() };
    },
    async open(storagePath) {
      const full = inside(storagePath);
      try {
        if (!(await stat(full)).isFile()) return null;
      } catch {
        return null;
      }
      return createReadStream(full);
    },
    async remove(storagePath) {
      await rm(inside(storagePath), { force: true });
    },
  };
}

/** The repo's `data/files`, where development files go (decision Q4); production sets FILES_DIR. */
export const defaultFilesDir = () => fileURLToPath(new URL("../../../../data/files", import.meta.url));
