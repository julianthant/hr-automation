const SETTINGS_KEY = "dashboard.notifySettings";

export interface NotifySettings {
  failure: boolean;
  awaitingReview: boolean;
}

const DEFAULT_SETTINGS: NotifySettings = { failure: true, awaitingReview: true };

export function readNotifySettings(): NotifySettings {
  if (typeof localStorage === "undefined") return { ...DEFAULT_SETTINGS };
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<NotifySettings>;
    return {
      failure: parsed.failure !== false,
      awaitingReview: parsed.awaitingReview !== false,
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function writeNotifySettings(settings: NotifySettings): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch (ignored) { void ignored; }
}

export function notificationsSupported(): boolean {
  return typeof window !== "undefined" && "Notification" in window;
}

export function notificationPermission(): NotificationPermission {
  return notificationsSupported() ? Notification.permission : "denied";
}

export async function requestNotificationPermission(): Promise<NotificationPermission> {
  if (!notificationsSupported()) return "denied";
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

export function fireDesktopNotification(opts: {
  title: string;
  body: string;
  tag?: string;
  onClick?: () => void;
}): void {
  if (!notificationsSupported() || Notification.permission !== "granted") return;
  if (typeof document !== "undefined" && !document.hidden) return;
  try {
    const n = new Notification(opts.title, { body: opts.body, tag: opts.tag });
    n.onclick = () => {
      window.focus();
      opts.onClick?.();
      n.close();
    };
  } catch (ignored) { void ignored; }
}
