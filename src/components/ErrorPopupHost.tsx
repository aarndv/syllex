import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { reportError, subscribeToErrors } from "../utils/errorNotifications";
import "./ErrorPopupHost.css";

type Notice = { id: number; message: string; expanded: boolean };
let nextId = 0;

export function ErrorPopupHost() {
  const [notices, setNotices] = useState<Notice[]>([]);

  useEffect(() => subscribeToErrors((message) => {
    setNotices((current) => [...current, { id: ++nextId, message, expanded: false }]);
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
    <div className="syllex-error-stack" role="region" aria-label="Error messages">
      {notices.map(({ id, message, expanded }) => {
        const previewLimit = 96;
        const showMore = message.length > previewLimit;
        const lastSpace = message.lastIndexOf(" ", previewLimit);
        const preview = message.slice(0, lastSpace > 56 ? lastSpace : previewLimit).trimEnd();

        return <div className="syllex-error-popup" role="alert" key={id}>
          <div className="syllex-error-heading-row">
            <div className="syllex-error-heading">Syllex couldn’t complete that</div>
            <button
              className="syllex-error-dismiss"
              type="button"
              aria-label="Dismiss error"
              title="Dismiss"
              onClick={() => setNotices((current) => current.filter((notice) => notice.id !== id))}
            >
              ×
            </button>
          </div>
          <p>{showMore && !expanded ? `${preview}…` : message}</p>
          {showMore && <button
            className="syllex-error-details-toggle"
            type="button"
            aria-expanded={expanded}
            onClick={() => setNotices((current) => current.map((notice) => notice.id === id ? { ...notice, expanded: !notice.expanded } : notice))}
          >
            {expanded ? "See less" : "See more"}
          </button>}
        </div>;
      })}
    </div>,
    document.body,
  );
}
