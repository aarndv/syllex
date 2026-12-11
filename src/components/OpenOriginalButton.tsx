import { useErrorState } from "../utils/errorNotifications";
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ExternalLinkIcon } from "./Icons";

export function OpenOriginalButton({ relativePath, className = "toolbar-btn", iconOnly = false }: { relativePath: string; className?: string; iconOnly?: boolean }) {
  const [, setError] = useErrorState();
  const [opening, setOpening] = useState(false);
  useEffect(() => { setError(null); setOpening(false); }, [relativePath]);

  async function open() {
    setOpening(true);
    setError(null);
    try {
      await invoke("open_original", { relativePath });
    } catch (failure) {
      setError(typeof failure === "string" ? failure : "Could not open the file. Check that a system application is available.");
    } finally {
      setOpening(false);
    }
  }

  return <span className="open-original-action">
    <button type="button" className={className} onClick={() => { void open(); }} disabled={opening}
      aria-busy={opening}
      aria-label={iconOnly ? "Open Original" : undefined} title="Open Original in system application">
      {iconOnly ? <ExternalLinkIcon size={16} /> : (opening ? "Opening…" : "Open Original")}
    </button>
  </span>;
}
