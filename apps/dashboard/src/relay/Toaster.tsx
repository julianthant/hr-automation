import { X } from "lucide-react";
import { Toast as Primitive } from "@base-ui/react/toast";
import { toastManager } from "../lib/notify";
import { Toast, ToastContent, ToastDescription, ToastIcon, ToastTitle, ToastViewport } from "./base-toast";

function Stack() {
  const { toasts, close } = Primitive.useToastManager();
  return <ToastViewport aria-label="Notifications" data-ds-toast-viewport="default">
    {toasts.map(item => (
      <Toast key={item.id} toast={item} role={item.type === "error" ? "alert" : "status"}
        data-ds-toast-state="full" tabIndex={0}
        onClick={() => close(item.id)}
        onKeyDown={event => {
          if (event.target !== event.currentTarget && event.key !== "Escape") return;
          if (["Enter", "Escape", " "].includes(event.key)) {
            event.preventDefault();
            event.stopPropagation();
            close(item.id);
          }
        }}>
        <ToastContent>
          <ToastIcon type={item.type} />
          <div className="min-w-0 flex-1"><ToastTitle /><ToastDescription /></div>
          {item.actionProps && <Primitive.Action className="max-w-24 text-xs underline cursor-pointer wrap-anywhere focus-visible:outline-2 focus-visible:outline-ui-info" />}
          <button type="button" aria-label="Dismiss notification" className="grid size-6 shrink-0 cursor-pointer place-items-center rounded-md text-ui-secondary hover:bg-ui-hover focus-visible:outline-2 focus-visible:outline-ui-info">
            <X aria-hidden className="size-3.5" />
          </button>
        </ToastContent>
      </Toast>
    ))}
  </ToastViewport>;
}

export function Toaster() {
  return <Primitive.Provider toastManager={toastManager} limit={3}>
    <Stack />
  </Primitive.Provider>;
}
