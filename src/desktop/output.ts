import { randomUUID } from "node:crypto";
import { closeSync, fsyncSync, linkSync, openSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, parse } from "node:path";
import { checkPathParts } from "./profile.js";

export function publishFile(temp: string, destination: string, numberDuplicates = false) {
  const { name, ext, dir } = parse(destination);
  checkPathParts(destination);
  for (let i = 1; i <= 1000; i++) {
    const target = i === 1 ? destination : join(dir, name + " (" + i + ")" + ext);
    try {
      linkSync(temp, target);
      return target;
    } catch (err) {
      if (!numberDuplicates || (err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    }
  }
  throw new Error("Too many copies of this file.");
}

export function saveOutput(destination: string, bytes: Buffer | string, numberDuplicates = false) {
  const temp = join(dirname(destination), ".hr-output-" + randomUUID());
  const fd = openSync(temp, "wx");
  try {
    try {
      writeFileSync(fd, bytes);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    return publishFile(temp, destination, numberDuplicates);
  } finally {
    unlinkSync(temp);
  }
}
