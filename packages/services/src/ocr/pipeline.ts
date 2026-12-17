import type { ZodType } from "zod/v4";
import { log } from "@hr-automation/tracker/log";
import { ocrDocument, type OcrRequest, type OcrResult } from "./index.js";
import { renderPdfPagesToPngs } from "@hr-automation/tracker/files/render-pages";
import { runOcrPerPage } from "./per-page.js";
import { buildVisionPool, summarizePool, type PoolKey } from "./per-page-pool.js";

export interface OcrPipelineInput<T> {
  pdfPath: string;
  pageImagesDir: string;
  recordSchema: ZodType<T>;
  prompt: string;
  schemaName: string;
  _renderOverride?: (pdfPath: string, pageImagesDir: string) => Promise<string[]>;
  _poolOverride?: PoolKey[];
  signal?: AbortSignal;
}

export interface OcrPipelineResult<T> {
  data: T[];
  provider: string;
  attempts: number;
  cached: boolean;
  pageImagesDir: string;
  pages: Array<{
    page: number;
    success: boolean;
    error?: string;
    attemptedKeys: string[];
    poolKeyId?: string;
    attempts?: number;
  }>;
}

export async function runOcrPipeline<T>(
  input: OcrPipelineInput<T>,
): Promise<OcrPipelineResult<T>> {
  const render = input._renderOverride ?? renderPdfPagesToPngs;
  const pool = input._poolOverride ?? buildVisionPool();

  const pageFilenames = await render(input.pdfPath, input.pageImagesDir);
  if (pageFilenames.length === 0) {
    throw new Error(
      "PDF page render failed — re-upload or use Re-OCR whole PDF",
    );
  }
  if (pool.length === 0) {
    throw new Error(
      "no vision API keys configured (set GEMINI_API_KEY*, MISTRAL_API_KEY*, GROQ_API_KEY*, OPEN_ROUTER_API_KEY*, or SAMBANOVA_API_KEY*)",
    );
  }

  log.step(
    `[ocr] per-page: ${pageFilenames.length} page(s) across pool ${summarizePool(pool)}`,
  );
  const perPage = await runOcrPerPage({
    pageImagesDir: input.pageImagesDir,
    pagesAsImages: pageFilenames,
    prompt: input.prompt,
    schema: input.recordSchema,
    pool,
    signal: input.signal,
  });

  return {
    data: perPage.records,
    provider: `per-page (${perPage.poolSummary})`,
    attempts: perPage.pages.length,
    cached: false,
    pageImagesDir: input.pageImagesDir,
    pages: perPage.pages.map((p) => ({
      page: p.page,
      success: p.success,
      error: p.error,
      attemptedKeys: p.attemptedKeys ?? (p.poolKeyId ? [p.poolKeyId] : []),
      poolKeyId: p.poolKeyId,
      attempts: p.attempts,
    })),
  };
}

export async function runOcrSecondOpinionPage<T>(input: {
  pageImagesDir: string;
  pageFilename: string;
  pageNum?: number;
  recordSchema: ZodType<T>;
  prompt: string;
  excludeModels: string[];
  _poolOverride?: PoolKey[];
  signal?: AbortSignal;
}): Promise<{ records: T[]; poolKeyId?: string } | null> {
  const pool = input._poolOverride ?? buildVisionPool();
  if (pool.length === 0) {
    log.step(`[ocr/second-opinion] no vision keys configured — skipping re-read for ${input.pageFilename}`);
    return null;
  }
  try {
    const perPage = await runOcrPerPage({
      pageImagesDir: input.pageImagesDir,
      pagesAsImages: [input.pageFilename],
      ...(input.pageNum !== undefined ? { pageNumbers: [input.pageNum] } : {}),
      prompt: input.prompt,
      schema: input.recordSchema,
      pool,
      candidateFilter: (c) =>
        (c.tier ?? 1) === 1 && !input.excludeModels.includes(c.model),
      signal: input.signal,
    });
    const page = perPage.pages[0];
    if (!page?.success) {
      log.warn(`[ocr/second-opinion] re-read failed for ${input.pageFilename}: ${page?.error ?? "no page outcome"}`);
      return null;
    }
    return { records: perPage.records, poolKeyId: page.poolKeyId };
  } catch (err) {
    if (input.signal?.aborted) input.signal.throwIfAborted();
    log.warn(`[ocr/second-opinion] re-read threw for ${input.pageFilename}: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
}

export async function runOcrWholePdf<T>(input: {
  pdfPath: string;
  arraySchema: ZodType<T[]>;
  prompt: string;
  schemaName: string;
  _override?: <U>(req: OcrRequest<U>) => Promise<OcrResult<U>>;
}): Promise<{ data: T[]; provider: string; attempts: number; cached: boolean }> {
  const fn = input._override ?? ocrDocument;
  const result = await fn({
    pdfPath: input.pdfPath,
    schema: input.arraySchema,
    prompt: input.prompt,
    schemaName: input.schemaName,
  });
  return {
    data: result.data,
    provider: result.provider,
    attempts: result.attempts,
    cached: result.cached,
  };
}
