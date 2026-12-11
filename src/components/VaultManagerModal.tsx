import { useErrorState } from "../utils/errorNotifications";
import React, { useState, useEffect, useRef } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { invoke } from "@tauri-apps/api/core";
import { VaultSummary } from "../types/vault";
import { FolderIcon, CloseIcon, PlusIcon } from "./Icons";
import { toUserFacingError } from "../utils/userFacingError";
import { useDialogA11y } from "../utils/useDialogA11y";
import "./VaultManagerModal.css";

interface VaultManagerModalProps {
  currentVaultPath: string | null;
  defaultVaultsRoot: string | null;
  onSelectVaultPath: (path: string) => Promise<void>;
  onSetDefaultVaultsRoot: (path: string) => void;
  onClose: () => void;
}

export const VaultManagerModal: React.FC<VaultManagerModalProps> = ({
  currentVaultPath,
  defaultVaultsRoot,
  onSelectVaultPath,
  onSetDefaultVaultsRoot,
  onClose,
}) => {
  const [subvaults, setSubvaults] = useState<VaultSummary[]>([]);
  const [loadingSubvaults, setLoadingSubvaults] = useState<boolean>(false);
  const [, setError] = useErrorState();
  const dialogRef = useRef<HTMLDivElement>(null);

  useDialogA11y({
    isOpen: true,
    onClose,
    containerRef: dialogRef,
  });

  useEffect(() => {
    if (defaultVaultsRoot) {
      loadSubvaults(defaultVaultsRoot);
    } else {
      setSubvaults([]);
    }
  }, [defaultVaultsRoot]);

  async function loadSubvaults(rootPath: string) {
    setLoadingSubvaults(true);
    setError(null);
    try {
      const list = await invoke<VaultSummary[]>("list_subvaults", { parentDir: rootPath });
      setSubvaults(list);
    } catch (err: unknown) {
      setError(toUserFacingError(err, "scan this folder"));
      setSubvaults([]);
    } finally {
      setLoadingSubvaults(false);
    }
  }

  async function handleSetDefaultFolder() {
    try {
      const selected = await open({
        directory: true,
        multiple: false,
        title: "Select Default Folder to Store All Vaults",
      });

      if (selected && typeof selected === "string") {
        onSetDefaultVaultsRoot(selected);
        await loadSubvaults(selected);
      }
    } catch (err: unknown) {
      setError(toUserFacingError(err, "select this folder"));
    }
  }

  async function handleCreateNewVault() {
    let parentFolder = defaultVaultsRoot;

    if (!parentFolder) {
      setError("Please select a default parent folder where your new vault will be created.");
      const selected = await open({
        directory: true,
        multiple: false,
        title: "Select Parent Folder for New Vault",
      });

      if (!selected || typeof selected !== "string") return;
      parentFolder = selected;
      onSetDefaultVaultsRoot(selected);
    }

    const vaultName = window.prompt("Enter name for the new vault (e.g. CS101 Vault or Fall 2026):");
    if (!vaultName || !vaultName.trim()) return;

    setError(null);
    try {
      const newVaultPath = await invoke<string>("create_vault", {
        parentDir: parentFolder,
        vaultName: vaultName.trim(),
      });

      await onSelectVaultPath(newVaultPath);
      onClose();
    } catch (err: unknown) {
      setError(toUserFacingError(err, "create this vault"));
    }
  }

  async function handleOpenExternalFolder() {
    try {
      const selected = await open({
        directory: true,
        multiple: false,
        title: "Open Course Vault Directory",
      });

      if (selected && typeof selected === "string") {
        await onSelectVaultPath(selected);
        onClose();
      }
    } catch (err: unknown) {
      setError(toUserFacingError(err, "open this folder"));
    }
  }

  async function handleSelectExistingVault(path: string) {
    setError(null);
    try {
      await onSelectVaultPath(path);
      onClose();
    } catch (err: unknown) {
      setError(toUserFacingError(err, "open this vault"));
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        ref={dialogRef}
        className="vault-manager-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="vault-manager-title"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="vault-manager-header">
          <h2 id="vault-manager-title">Vault Manager</h2>
          <button
            type="button"
            onClick={onClose}
            className="modal-close-btn"
            title="Close vault manager"
            aria-label="Close vault manager"
          >
            <CloseIcon size={16} />
          </button>
        </header>

        <div className="vault-manager-body">

          {/* Default Storage Location Section */}
          <section className="manager-section default-root-section">
            <div className="section-title-row">
              <h3>Default Vaults Folder</h3>
              <button type="button" onClick={handleSetDefaultFolder} className="default-folder-text-btn">
                {defaultVaultsRoot ? "Change Folder" : "Select Default Folder"}
              </button>
            </div>
            <div className="default-path-box">
              <span className="path-icon">
                <FolderIcon size={16} />
              </span>
              <span className="path-text">
                {defaultVaultsRoot ? defaultVaultsRoot : "No default storage location configured"}
              </span>
            </div>
          </section>

          {/* Create New Vault Button */}
          <section className="manager-section create-section">
            <button type="button" onClick={handleCreateNewVault} className="primary-btn vault-manager-action-btn">
              <PlusIcon size={16} />
              <span>Create New Vault</span>
            </button>
          </section>

          {/* Existing Vaults in Default Directory */}
          {defaultVaultsRoot && (
            <section className="manager-section subvaults-section">
              <h3>Vaults in Default Storage</h3>

              {loadingSubvaults ? (
                <p className="loading-subtext">Scanning default directory…</p>
              ) : subvaults.length === 0 ? (
                <p className="empty-subtext">No subvault folders found in default directory yet.</p>
              ) : (
                <div className="subvaults-list">
                  {subvaults.map((vault) => {
                    const isActive = currentVaultPath === vault.path;
                    return (
                      <button
                        type="button"
                        key={vault.path}
                        className={`subvault-item ${isActive ? "active" : ""}`}
                        onClick={() => {
                          void handleSelectExistingVault(vault.path);
                        }}
                      >
                        <div className="subvault-info">
                          <span className="subvault-name" title={vault.name}>
                            <FolderIcon size={14} /> <span className="subvault-name-text">{vault.name}</span>
                          </span>
                          <span className="subvault-count">
                            {vault.file_count} {vault.file_count === 1 ? "module" : "modules"}
                          </span>
                        </div>
                        <span className={`subvault-open-btn ${isActive ? "current" : ""}`}>
                          {isActive ? "Active" : "Open"}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {/* Open External Vault */}
          <section className="manager-section external-section">
            <button type="button" onClick={handleOpenExternalFolder} className="secondary-btn vault-manager-action-btn">
              Open Other Folder Directory…
            </button>
          </section>
        </div>
      </div>
    </div>
  );
};

