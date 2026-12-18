import { cn } from "@/lib/utils";
import { Kbd, SectionLabel, dsText } from "./demo-ui";

export type DemoShortcutScope = "Anywhere" | "The queue" | "The detail panel";

export interface DemoShortcut {
  keys: string[];
  join?: string;
  what: string;
  where: DemoShortcutScope;
}

export const DEMO_SHORTCUTS: DemoShortcut[] = [
  { keys: ["r"], what: "start a run — any workflow, from any view", where: "Anywhere" },
  { keys: ["j", "k"], what: "move down / up the queue", where: "The queue" },
  { keys: ["n"], what: "jump to the next row waiting on you", where: "The queue" },
  { keys: ["Enter"], what: "open the selected group", where: "The queue" },
  { keys: ["m"], what: "every command on the selected row", where: "The queue" },
  { keys: ["Esc"], what: "back out of a group", where: "The queue" },
  { keys: ["c"], what: "mark the selected member checked", where: "The queue" },
  { keys: ["1", "4"], join: "–", what: "switch the detail panel's tab", where: "The detail panel" },
  { keys: ["w"], what: "cycle the Workflow Panel — floating, icon, sidebar", where: "Anywhere" },
];

export function shortcutsByScope(
  shortcuts: readonly DemoShortcut[] = DEMO_SHORTCUTS,
): { scope: DemoShortcutScope; shortcuts: DemoShortcut[] }[] {
  const order: DemoShortcutScope[] = ["Anywhere", "The queue", "The detail panel"];
  return order
    .map((scope) => ({ scope, shortcuts: shortcuts.filter((s) => s.where === scope) }))
    .filter((group) => group.shortcuts.length > 0);
}

export function ShortcutKeys({ shortcut }: { shortcut: DemoShortcut }) {
  return (
    <span className="flex shrink-0 items-center gap-[var(--ds-space-tight)]">
      {shortcut.keys.map((key, index) => (
        <span key={key} className="inline-flex items-center gap-[var(--ds-space-tight)]">
          {index > 0 && shortcut.join && (
            <span aria-hidden className={cn(dsText.meta, "text-[color:var(--ds-fg-faint)]")}>
              {shortcut.join}
            </span>
          )}
          <Kbd>{key}</Kbd>
        </span>
      ))}
    </span>
  );
}

export function DemoShortcutsLegend({
  grouped = false,
  className,
}: {
  grouped?: boolean;
  className?: string;
}) {
  if (!grouped) {
    return (
      <dl className={cn("flex flex-col gap-[var(--ds-space-snug)]", className)}>
        {DEMO_SHORTCUTS.map((shortcut) => (
          <ShortcutRow key={shortcut.what} shortcut={shortcut} />
        ))}
      </dl>
    );
  }

  return (
    <div className={cn("flex flex-col gap-[var(--ds-space-loose)]", className)}>
      {shortcutsByScope().map((group) => (
        <div key={group.scope} className="flex min-w-0 flex-col gap-[var(--ds-space-snug)]">
          <SectionLabel>{group.scope}</SectionLabel>
          <dl className="flex flex-col gap-[var(--ds-space-snug)]">
            {group.shortcuts.map((shortcut) => (
              <ShortcutRow key={shortcut.what} shortcut={shortcut} />
            ))}
          </dl>
        </div>
      ))}
    </div>
  );
}

function ShortcutRow({ shortcut }: { shortcut: DemoShortcut }) {
  return (
    <div className="flex items-baseline gap-[var(--ds-space-base)]">
      <dt className="flex shrink-0 items-center gap-[var(--ds-space-tight)]">
        <ShortcutKeys shortcut={shortcut} />
      </dt>
      <dd className={cn(dsText.body, "min-w-0 text-[color:var(--ds-fg-secondary)]")}>{shortcut.what}</dd>
    </div>
  );
}
