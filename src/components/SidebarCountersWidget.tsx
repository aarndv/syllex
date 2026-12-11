import React, { useState, useEffect } from "react";
import { PlusIcon, CloseIcon, ResetIcon, MinusIcon, CounterIcon, ChevronDownIcon, ChevronRightIcon } from "./Icons";
import "./SidebarCountersWidget.css";

export interface CounterItem {
  id: string;
  name: string;
  count: number;
}

type CounterUndo =
  | { type: "reset"; id: string; name: string; previousCount: number }
  | { type: "delete"; item: CounterItem; index: number };

const COUNTERS_STORAGE_KEY = "syllex_sidebar_counters";

const DEFAULT_COUNTERS: CounterItem[] = [
  { id: "1", name: "Flashcards Reviewed", count: 0 },
  { id: "2", name: "Practice Problems", count: 0 },
];

export const SidebarCountersWidget: React.FC = () => {
  const [counters, setCounters] = useState<CounterItem[]>(() => {
    const saved = localStorage.getItem(COUNTERS_STORAGE_KEY);
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      } catch {
        // Fallback
      }
    }
    return DEFAULT_COUNTERS;
  });

  const [newName, setNewName] = useState<string>("");
  const [isAdding, setIsAdding] = useState<boolean>(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState<string>("");
  const [isExpanded, setIsExpanded] = useState(false);
  const [undoAction, setUndoAction] = useState<CounterUndo | null>(null);

  useEffect(() => {
    localStorage.setItem(COUNTERS_STORAGE_KEY, JSON.stringify(counters));
  }, [counters]);

  useEffect(() => {
    if (!undoAction) return;
    const timer = window.setTimeout(() => setUndoAction(null), 6000);
    return () => window.clearTimeout(timer);
  }, [undoAction]);

  function handleAddCounter() {
    const nameToUse = newName.trim() || `Counter ${counters.length + 1}`;
    const newCounter: CounterItem = {
      id: Date.now().toString(),
      name: nameToUse,
      count: 0,
    };
    setCounters((prev) => [...prev, newCounter]);
    setNewName("");
    setIsAdding(false);
  }

  function handleIncrement(id: string) {
    setCounters((prev) =>
      prev.map((c) => (c.id === id ? { ...c, count: c.count + 1 } : c))
    );
  }

  function handleDecrement(id: string) {
    setCounters((prev) =>
      prev.map((c) => (c.id === id ? { ...c, count: Math.max(0, c.count - 1) } : c))
    );
  }

  function handleReset(id: string) {
    const counter = counters.find((item) => item.id === id);
    if (!counter || counter.count === 0) return;
    setUndoAction({ type: "reset", id, name: counter.name, previousCount: counter.count });
    setCounters((prev) =>
      prev.map((c) => (c.id === id ? { ...c, count: 0 } : c))
    );
  }

  function handleDelete(id: string) {
    const index = counters.findIndex((item) => item.id === id);
    if (index < 0) return;
    setUndoAction({ type: "delete", item: counters[index], index });
    setCounters((prev) => prev.filter((c) => c.id !== id));
  }

  function handleUndo() {
    if (!undoAction) return;
    if (undoAction.type === "reset") {
      const { id, previousCount } = undoAction;
      setCounters((prev) => prev.map((item) => item.id === id ? { ...item, count: previousCount } : item));
    } else {
      const { item, index } = undoAction;
      setCounters((prev) => {
        if (prev.some((counter) => counter.id === item.id)) return prev;
        const restored = [...prev];
        restored.splice(Math.min(index, restored.length), 0, item);
        return restored;
      });
    }
    setUndoAction(null);
  }

  function handleStartEdit(counter: CounterItem) {
    setEditingId(counter.id);
    setEditingName(counter.name);
  }

  function handleSaveEdit(id: string) {
    if (editingName.trim()) {
      setCounters((prev) =>
        prev.map((c) => (c.id === id ? { ...c, name: editingName.trim() } : c))
      );
    }
    setEditingId(null);
  }

  function handleCancelEdit() {
    setEditingId(null);
  }

  return (
    <div className={`sidebar-counters-card ${isExpanded ? "is-expanded" : ""}`}>
      <header className="counters-header">
        <button
          type="button"
          className="counters-drawer-toggle"
          onClick={() => setIsExpanded((prev) => !prev)}
          aria-expanded={isExpanded}
        >
          <span className="counters-title">Counters</span>
          <span className="counters-heading-icons" aria-hidden="true">
            <CounterIcon size={13} />
            {isExpanded ? <ChevronDownIcon size={14} /> : <ChevronRightIcon size={14} />}
          </span>
        </button>
      </header>

      {isExpanded && <div className="counters-drawer-content">
      <div className="counters-add-row">
        <button
          type="button"
          className={`counters-add-toggle-btn ${isAdding ? "active" : ""}`}
          onClick={() => setIsAdding((prev) => !prev)}
          title={isAdding ? "Cancel adding" : "Add new counter"}
          aria-label={isAdding ? "Cancel adding counter" : "Add new counter"}
        >
          {isAdding ? <CloseIcon size={14} /> : <PlusIcon size={14} />}
        </button>
      </div>
      {/* Compact Add Counter Form */}
      {isAdding && (
        <form
          className="counter-input-row"
          onSubmit={(e) => {
            e.preventDefault();
            handleAddCounter();
          }}
        >
          <input
            type="text"
            className="counter-input"
            placeholder="Counter name…"
            aria-label="New counter name"
            value={newName}
            autoFocus
            onChange={(e) => setNewName(e.target.value)}
          />
          <button type="submit" className="counter-add-btn" title="Create Counter" aria-label="Create counter">
            <PlusIcon size={12} />
          </button>
        </form>
      )}

      {/* Compact Counters List */}
      <div className="counters-items-list">
        {counters.length === 0 ? (
          <p className="counters-empty-text">No counters yet. Click + to add one.</p>
        ) : (
          counters.map((counter) => {
            const isEditing = editingId === counter.id;
            return (
              <div key={counter.id} className="counter-item">
                <div className="counter-top-row">
                <div className="counter-left">
                  {isEditing ? (
                    <input
                      type="text"
                      className="counter-edit-input"
                      aria-label="Rename counter"
                      value={editingName}
                      autoFocus
                      onChange={(e) => setEditingName(e.target.value)}
                      onBlur={() => handleSaveEdit(counter.id)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") handleSaveEdit(counter.id);
                        if (e.key === "Escape") handleCancelEdit();
                      }}
                    />
                  ) : (
                    <button
                      type="button"
                      className="counter-name"
                      onClick={() => handleStartEdit(counter)}
                      title="Rename counter"
                    >
                      {counter.name}
                    </button>
                  )}
                </div>
                <div className="counter-item-actions">
                  <button
                    type="button"
                    disabled={counter.count === 0}
                    onClick={() => handleReset(counter.id)}
                    className="counter-tool-btn"
                    title="Reset to 0"
                    aria-label={`Reset ${counter.name} to 0`}
                  >
                    <ResetIcon size={12} />
                  </button>
                  <button type="button" onClick={() => handleDelete(counter.id)} className="counter-tool-btn delete" title="Delete counter" aria-label={`Delete ${counter.name}`}>
                    <CloseIcon size={12} />
                  </button>
                </div>
                </div>

                <div className="counter-controls">
                  <button
                    type="button"
                    className="counter-stepper-btn decrement"
                    disabled={counter.count <= 0}
                    onClick={() => handleDecrement(counter.id)}
                    title="Subtract 1"
                    aria-label={`Subtract 1 from ${counter.name}`}
                  >
                    <MinusIcon size={11} />
                  </button>

                  <output className="counter-count-btn" aria-label={`${counter.name} count`}>
                    {counter.count}
                  </output>

                  <button
                    type="button"
                    className="counter-stepper-btn increment"
                    onClick={() => handleIncrement(counter.id)}
                    title="Add 1 (+1)"
                    aria-label={`Add 1 to ${counter.name}`}
                  >
                    <PlusIcon size={11} />
                  </button>

                </div>
              </div>
            );
          })
        )}
      </div>
      {undoAction && (
        <div className="counter-undo-notice" role="status" aria-live="polite">
          <span>{undoAction.type === "reset" ? `Reset ${undoAction.name}` : `Deleted ${undoAction.item.name}`}</span>
          <button type="button" onClick={handleUndo}>Undo</button>
        </div>
      )}
      </div>}
    </div>
  );
};
