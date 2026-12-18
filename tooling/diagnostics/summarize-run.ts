import { readFileSync } from "node:fs";
import { summarizeRun } from "@hr-automation/services/llm/summarize-run";

interface ParsedArgs {
  file?: string;
  workflow?: string;
}

function parseArgs(argv: string[]): ParsedArgs {
  let file: string | undefined;
  let workflow: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--workflow") workflow = argv[++i];
    else if (!a.startsWith("--")) file = a;
  }
  return { file, workflow };
}

async function readStdin(): Promise<string> {
  if (process.stdin.isTTY) return "";
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8").trim();
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const logText = args.file ? readFileSync(args.file, "utf8") : await readStdin();
  if (!logText.trim()) {
    console.log("Usage: tsx --env-file=.env tooling/diagnostics/summarize-run.ts <run.log> [--workflow W]   (or pipe log lines on stdin)");
    process.exitCode = 2;
    return;
  }

  const result = await summarizeRun({ logText, workflow: args.workflow });
  if (!result) {
    console.log("No summary — the LLM pool is exhausted / returned an unusable answer, or no provider keys are configured.");
    process.exitCode = 1;
    return;
  }
  console.log("");
  console.log(`Outcome:  ${result.outcome}`);
  console.log(`Summary:  ${result.summary}`);
  if (result.highlights.length > 0) {
    console.log("Highlights:");
    for (const h of result.highlights) console.log(`  • ${h}`);
  }
  console.log("");
}

main().catch((err) => {
  console.log(`summarize-run error: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
});
