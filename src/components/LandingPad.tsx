import React, { useEffect, useMemo, useState, useRef } from "react";
import logoWithText from "../assets/syllex-icon-with-text.png";
import logoWithTextDark from "../assets/syllex-icon-with-text-dark.png";
import {
  FolderIcon,
  SettingsIcon,
  ArrowRightIcon,
} from "./Icons";
import "./LandingPad.css";

interface LandingPadProps {
  onEnter: () => void;
  vaultPath: string | null;
  vaultUnavailable: boolean;
  courseCount?: number;
  fileCount?: number;
  onOpenVaultManager: () => void;
  onOpenSettings: () => void;
}

const MOTIVATIONAL_SENTENCES = [
  "Small daily efforts compound into extraordinary mastery over time.",
  "Focus on progress, not perfection; every page read is a victory.",
  "Consistency is the secret bridge between ambition and achievement.",
  "Knowledge builds quiet confidence that lasts a lifetime.",
  "Your future self will thank you for the focus you invest today.",
  "Curiosity fuels understanding—keep asking questions as you read.",
  "Great scholars are simply dedicated learners who refused to give up.",
  "One concept at a time, you are constructing your foundation.",
  "The effort you put in today lights the path for your success tomorrow.",
  "Deep focus transforms complex topics into familiar knowledge.",
];

export const LandingPad: React.FC<LandingPadProps> = ({
  onEnter,
  vaultPath,
  vaultUnavailable,
  courseCount,
  fileCount,
  onOpenVaultManager,
  onOpenSettings,
}) => {
  const [isSettingsMenuOpen, setIsSettingsMenuOpen] = useState(false);
  const motivationalSentence = useMemo(() => MOTIVATIONAL_SENTENCES[Math.floor(Math.random() * MOTIVATIONAL_SENTENCES.length)], []);
  const settingsMenuRef = useRef<HTMLDivElement>(null);

  // Extract vault folder name from full path
  const vaultName = useMemo(() => {
    if (!vaultPath) return null;
    const parts = vaultPath.split(/[/\\]/).filter(Boolean);
    return parts[parts.length - 1] || vaultPath;
  }, [vaultPath]);

  // Close settings menu on outside click or Escape
  useEffect(() => {
    if (!isSettingsMenuOpen) return;
    const handleOutsideClick = (e: MouseEvent) => {
      if (settingsMenuRef.current && !settingsMenuRef.current.contains(e.target as Node)) {
        setIsSettingsMenuOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setIsSettingsMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutsideClick);
    document.addEventListener("keydown", handleEsc);
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      document.removeEventListener("keydown", handleEsc);
    };
  }, [isSettingsMenuOpen]);

  // Keyboard shortcut listener for Enter or Space key
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Don't intercept if an input or modal is focused or settings menu is open
      if (isSettingsMenuOpen || document.querySelector('[role="dialog"], [role="alertdialog"], .modal-backdrop')) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.closest("button") !== null ||
          target.isContentEditable)
      ) {
        return;
      }

      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        onEnter();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onEnter, isSettingsMenuOpen]);

  // Format clean stats line
  const statsSummary = useMemo(() => {
    if (courseCount === undefined && fileCount === undefined) return null;
    const parts: string[] = [];
    if (courseCount !== undefined) {
      parts.push(`${courseCount} ${courseCount === 1 ? "course" : "courses"}`);
    }
    if (fileCount !== undefined) {
      parts.push(`${fileCount} ${fileCount === 1 ? "module" : "modules"}`);
    }
    return parts.join(" · ");
  }, [courseCount, fileCount]);

  return (
    <div className="landing-pad-container" role="region" aria-label="Syllex Landing Pad">
      <div className="landing-pad-backdrop-pattern" />

      <div className="landing-book">
      <span className="landing-bookmark" aria-hidden="true">
        <span className="landing-bookmark-paper" />
        <span className="landing-bookmark-hole" />
      </span>
      <div className="landing-pad-card">
        {/* Syllex wordmark */}
        <div className="landing-logo-wrapper">
          <h1 className="landing-app-title">
            <img className="landing-wordmark-dark" src={logoWithTextDark} alt="Syllex" width="4500" height="1500" />
            <img className="landing-wordmark-light" src={logoWithText} alt="Syllex" width="6000" height="2000" />
          </h1>
        </div>

        {/* Tagline */}
        <div className="landing-header-section">
          <p className="landing-motivational-subtitle">{motivationalSentence}</p>
        </div>

        {/* Vault Status Indicator */}
        <div className="landing-vault-status-box">
          {vaultPath && vaultUnavailable ? (
            <div className="landing-vault-unselected">
              <div className="landing-vault-unselected-label">
                <span className="landing-vault-icon unconfigured">
                  <FolderIcon size={14} />
                </span>
                <span className="landing-vault-unselected-text">
                  Saved vault unavailable
                </span>
              </div>
              <button type="button" onClick={onOpenVaultManager} className="landing-mini-action-btn">
                Choose Vault
              </button>
            </div>
          ) : vaultPath ? (
            <button
              type="button"
              className="landing-vault-active landing-vault-trigger"
              onClick={onOpenVaultManager}
              title={`Manage vaults — ${vaultPath}`}
              aria-label={`Manage vaults: ${vaultName}`}
            >
              <span className="landing-vault-icon" aria-hidden="true">
                <FolderIcon size={18} />
              </span>
              <span className="landing-vault-text-group">
                <span className="landing-vault-name">{vaultName}</span>
                {statsSummary && (
                  <span className="landing-vault-stats">{statsSummary}</span>
                )}
              </span>
            </button>
          ) : (
            <button
              type="button"
              className="landing-vault-unselected landing-vault-trigger"
              onClick={onOpenVaultManager}
              title="Select or create a study vault"
              aria-label="Select or create a study vault"
            >
              <span className="landing-vault-unselected-label">
                <span className="landing-vault-icon unconfigured" aria-hidden="true">
                  <FolderIcon size={18} />
                </span>
                <span className="landing-vault-unselected-text">
                  No active vault loaded
                </span>
              </span>
            </button>
          )}
        </div>

        {/* Primary Action Button */}
        <div className="landing-actions-section">
          <button
            type="button"
            className="landing-enter-btn"
            onClick={onEnter}
            autoFocus
            aria-label="Enter Syllex"
          >
            <span className="enter-btn-text">Enter Syllex</span>
            <ArrowRightIcon size={16} className="enter-btn-icon" />
          </button>
        </div>

        {/* Secondary Settings & Vault Action */}
        <div className="landing-footer-links" ref={settingsMenuRef}>
          <button
            type="button"
            className={`landing-settings-trigger-btn ${isSettingsMenuOpen ? "active" : ""}`}
            onClick={() => setIsSettingsMenuOpen((prev) => !prev)}
            title="Settings & Options"
            aria-label="Settings and Vault Options"
            aria-haspopup="true"
            aria-expanded={isSettingsMenuOpen}
          >
            <SettingsIcon size={18} />
          </button>

          {isSettingsMenuOpen && (
            <div className="landing-settings-dropdown" role="menu">
              <button
                type="button"
                className="landing-dropdown-item"
                role="menuitem"
                onClick={() => {
                  setIsSettingsMenuOpen(false);
                  onOpenVaultManager();
                }}
              >
                <FolderIcon size={16} />
                <span>Manage Vaults</span>
              </button>
              <button
                type="button"
                className="landing-dropdown-item"
                role="menuitem"
                onClick={() => {
                  setIsSettingsMenuOpen(false);
                  onOpenSettings();
                }}
              >
                <SettingsIcon size={14} />
                <span>Preferences</span>
              </button>
            </div>
          )}
        </div>
      </div>
      </div>
    </div>
  );
};
