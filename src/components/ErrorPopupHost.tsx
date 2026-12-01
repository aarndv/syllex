import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { reportError, subscribeToErrors } from "../utils/errorNotifications";
import "./ErrorPopupHost.css";

type Notice = { id: number; message: string };
let nextId = 0;

export function ErrorPopupHost() {
  const [notices, setNotices] = useState<Notice[]>([]);

  useEffect(() => subscribeToErrors((message) => {
    setNotices((current) => [...current, { id: ++nextId, message }]);
  }), []);

  useEffect(() => {
    const onError = (event: ErrorEvent) => reportError(event.message || "An unexpected error occurred.");
    const onRejection = (event: PromiseRejectionEvent) => {
      const reason = event.reason;
      reportError(reason instanceof Error ? reason.message : typeof reason === "string" ? reason : "An unexpected error occurred.");
    };
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, []);

  return createPortal(
    <div className="syllex-error-stack" aria-label="Error messages">
      {notices.map(({ id, message }) => <div className="syllex-error-popup" role="alert" key={id}>
        <div className="syllex-error-heading">Syllex couldn’t complete that</div>
        <p>{message}</p>
        <button type="button" aria-label="Dismiss error" onClick={() => setNotices((current) => current.filter((notice) => notice.id !== id))}>Dismiss</button>
      </div>)}
    </div>,
    document.body,
  );
}
