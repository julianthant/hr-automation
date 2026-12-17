import { X } from "lucide-react";
import { RunList } from "../run-modal/LaunchLayout";
import type { parseRunEntries } from "@hr-automation/contracts/input-run-registry";

interface InputRunPanelProps {
  text: string;
  setText: (next: string) => void;
  placeholder?: string;
  masked: boolean;
  preview: ReturnType<typeof parseRunEntries> | { error: string };
}

export function InputRunPanel({ text, setText, placeholder, masked, preview }: InputRunPanelProps) {
  const entries = "entries" in preview ? preview.entries : [];
  const runs = entries.length === 1 ? "1 run" : `${entries.length} runs`;
  return <>
    <label className="block space-y-2"><span className="font-medium text-sm">Input</span>
      <textarea className="block w-full min-h-24 rounded-lg border border-border bg-background p-2.5 resize-y placeholder:text-muted-foreground"
        placeholder={placeholder} value={text} onChange={e => setText(e.target.value)}
        onBlur={() => { if (!masked && "normalized" in preview) setText(preview.normalized); }} />
    </label>
    {"error" in preview && <p role="alert" className="text-destructive">{preview.error}</p>}
    {entries.length > 0 && <RunList title="Parsed input" aside={<span role="status" className="text-muted-foreground">{runs}</span>}>
      {entries.map((entry, i) => {
        const display = masked ? entry.split(",").slice(0, -2).join(",") + " · Masked" : entry;
        return <div className="flex items-center justify-between px-3 py-1.5 font-mono" key={i}>
          <span className="break-all">{display}</span>
          <button type="button" aria-label={`Remove ${display}`} className="p-1.5 hover:bg-muted rounded-lg cursor-pointer"
            onClick={() => setText(entries.filter((_, j) => i !== j).join("\n"))}><X aria-hidden className="size-3.5" /></button>
        </div>;
      })}
    </RunList>}
  </>;
}
