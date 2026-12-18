export type RosterMode = "download" | "existing" | "wait" | "none";
export type RosterChoice = { mode: RosterMode; source: "user" | "auto" };

export function resolveRosterChoice(
  choice: RosterChoice, count: number | undefined, canWait: boolean,
): RosterChoice {
  if (count === undefined) return choice;
  if (count === 0 && choice.mode === "existing") {
    return { mode: canWait ? "wait" : "download", source: "auto" };
  }
  if (choice.mode === "wait" && !canWait) {
    return { mode: count ? "existing" : "download", source: "auto" };
  }
  if (count && choice.source === "auto" && choice.mode !== "existing") {
    return { mode: "existing", source: "auto" };
  }
  return choice;
}
