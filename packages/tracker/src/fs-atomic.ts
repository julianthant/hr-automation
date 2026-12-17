import {
  closeSync,
  existsSync,
  fsyncSync,
  openSync,
  renameSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { randomBytes } from "node:crypto";

export function writeFileAtomic(path: string, content: string | Buffer): void {
  const dir = dirname(path);
  const tmp = join(
    dir,
    `.${basename(path)}.tmp-${process.pid}-${randomBytes(4).toString("hex")}`,
  );
  const data = typeof content === "string" ? Buffer.from(content, "utf8") : content;

  const fd = openSync(tmp, "w");
  try {
    let written = 0;
    while (written < data.length) {
      written += writeSync(fd, data, written, data.length - written);
    }
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }

  renameSync(tmp, path);

  fsyncDirectory(dir);
}

function fsyncDirectory(dir: string): void {
  if (process.platform === "win32") return;
  const dirFd = openSync(dir, "r");
  try {
    fsyncSync(dirFd);
  } finally {
    closeSync(dirFd);
  }
}

export function unlinkFileDurable(path: string): void {
  const dir = dirname(path);
  try {
    unlinkSync(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
  fsyncDirectory(dir);
}

export function appendFileDurable(path: string, content: string | Buffer): void {
  const existed = existsSync(path);
  const data = typeof content === "string" ? Buffer.from(content, "utf8") : content;
  const fd = openSync(path, "a", 0o600);
  try {
    let written = 0;
    while (written < data.length) {
      written += writeSync(fd, data, written, data.length - written);
    }
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  if (!existed) fsyncDirectory(dirname(path));
}
