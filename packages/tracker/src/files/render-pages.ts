import fs from "node:fs/promises";
import path from "node:path";
import { log } from "../log.js";

const PDFJS_INDEXING_WARNING = "Warning: Indexing all PDF objects";

function withSuppressedPdfjsIndexingWarning<T>(fn: () => Promise<T>): Promise<T> {
  const prevWarn = console.warn;
  const prevWrite = process.stderr.write.bind(process.stderr);
  console.warn = (...args: unknown[]) => {
    const msg = args.map(String).join(" ");
    if (msg.includes(PDFJS_INDEXING_WARNING)) return;
    prevWarn(...args);
  };
  process.stderr.write = ((
    chunk: string | Uint8Array,
    encodingOrCb?: BufferEncoding | ((err?: Error) => void),
    cb?: (err?: Error) => void,
  ): boolean => {
    const encoding =
      typeof encodingOrCb === "string" ? encodingOrCb : "utf8";
    const text =
      typeof chunk === "string"
        ? chunk
        : Buffer.from(chunk).toString(encoding);
    if (!text.includes(PDFJS_INDEXING_WARNING)) {
      return prevWrite(chunk, encodingOrCb as never, cb as never);
    }
    if (typeof encodingOrCb === "function") encodingOrCb();
    else if (cb) cb();
    return true;
  });
  return fn().finally(() => {
    console.warn = prevWarn;
    process.stderr.write = prevWrite;
  });
}

export async function renderPdfPagesToPngs(
  pdfPath: string,
  outDir: string,
  opts: { pad?: number } = {},
): Promise<string[]> {
  try {
    const pad = opts.pad ?? 2;
    await fs.mkdir(outDir, { recursive: true });
    const pdfBuffer = await fs.readFile(pdfPath);
    return await withSuppressedPdfjsIndexingWarning(async () => {
      const { pdf } = await import("pdf-to-img");

      const document = await pdf(pdfBuffer, { scale: 1.5 });

      const names: string[] = [];
      const pending: Promise<void>[] = [];
      let failure: Error | undefined;
      try {
        for await (const image of document) {
          if (failure) throw failure;
          const name = "page-" + String(names.length + 1).padStart(pad, "0") + ".png";
          names.push(name);
          pending.push(fs.writeFile(path.join(outDir, name), image).catch((err: unknown) => {
            failure = err instanceof Error ? err : new Error(String(err));
          }));
          if (pending.length >= 3) await pending.shift();
        }
      } finally {
        await Promise.all(pending);
      }
      if (failure) throw failure;
      return names;
    });
  } catch (err) {
    log.warn(
      `renderPdfPagesToPngs failed for ${pdfPath}: ${err instanceof Error ? err.message : String(err)}`,
    );
    return [];
  }
}
