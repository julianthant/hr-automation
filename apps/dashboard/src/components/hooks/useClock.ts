import { useNow } from "./useNow";

const timeFormat = new Intl.DateTimeFormat("en-US", {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

export function useClock(): string {
  return timeFormat.format(useNow());
}
