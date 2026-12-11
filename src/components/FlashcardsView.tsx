import { useErrorState } from "../utils/errorNotifications";
import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import type { VaultNode } from "../types/vault";
import { startReview, reveal, mark, restart, retakeMissed, type ReviewSession } from "../utils/reviewSession";
import "./FlashcardsView.css";

export interface Card { id: string; question: string; answer: string; tag: string | null }
export interface Deck { id: string; name: string; cards: Card[] }
interface Snapshot { data: { decks: Deck[] }; revision: string | null }
interface PreviewRow { line: number; question: string; answer: string; tag: string | null; error: string | null }

function suggestedTags(nodes: VaultNode[]): string[] {
  const names = new Set<string>();
  function visit(items: VaultNode[]) {
    for (const item of items) { names.add(item.name); visit(item.children); }
  }
  visit(nodes);
  return [...names].sort((a, b) => a.localeCompare(b));
}

export function FlashcardsView({ vaultRoot, nodes, searchTarget }: { vaultRoot: string; nodes: VaultNode[]; searchTarget?: { deckId: string; cardId: string } | null }) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Card | null>(null);
  const [deckName, setDeckName] = useState("");
  const [renameName, setRenameName] = useState("");
  const [renamingDeck, setRenamingDeck] = useState(false);
  const [error, setError] = useErrorState();
  const [saving, setSaving] = useState(false);
  const [loadVersion, setLoadVersion] = useState(0);
  const [separator, setSeparator] = useState("|");
  const [preview, setPreview] = useState<PreviewRow[] | null>(null);
  const [review, setReview] = useState<ReviewSession<Card> | null>(null);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [shuffle, setShuffle] = useState(false);
  const cardFormRef = useRef<HTMLFormElement | null>(null);
  const cardQuestionRef = useRef<HTMLTextAreaElement | null>(null);
  const tags = useMemo(() => suggestedTags(nodes), [nodes]);
  const selected = snapshot?.data.decks.find((deck) => deck.id === selectedId);
  const allCards = snapshot?.data.decks.flatMap((deck) => deck.cards) ?? [];
  const savedTags = [...new Set(allCards.map((card) => card.tag).filter((tag): tag is string => !!tag))].sort();

  useEffect(() => {
    let live = true;
    setSnapshot(null); setSelectedId(null); setDraft(null); setReview(null); setError(null);
    invoke<Snapshot>("get_cards").then((value) => {
      if (live) { setSnapshot(value); setSelectedId(value.data.decks.some((deck) => deck.id === searchTarget?.deckId) ? searchTarget!.deckId : value.data.decks[0]?.id ?? null); }
    }).catch((err) => { if (live) setError(String(err)); });
    return () => { live = false; };
  }, [vaultRoot, loadVersion]);

  useEffect(() => {
    if (!snapshot || !searchTarget) return;
    if (snapshot.data.decks.some((deck) => deck.id === searchTarget.deckId)) setSelectedId(searchTarget.deckId);
    const target = document.getElementById(`search-card-${searchTarget.cardId}`);
    target?.scrollIntoView({ block: "center" });
  }, [snapshot, searchTarget, selectedId]);

  useEffect(() => {
    if (!draft) return;
    const prefersReducedMotion = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    cardFormRef.current?.scrollIntoView({ block: "nearest", behavior: prefersReducedMotion ? "auto" : "smooth" });
    cardQuestionRef.current?.focus();
  }, [draft?.id]);

  async function persist(decks: Deck[]) {
    if (!snapshot || saving) return false;
    setSaving(true); setError(null);
    try {
      const revision = await invoke<string>("save_cards", { data: { decks }, expectedRevision: snapshot.revision });
      setSnapshot({ data: { decks }, revision });
      return true;
    } catch (err) { setError(String(err)); return false; }
    finally { setSaving(false); }
  }

  async function addDeck() {
    const name = deckName.trim();
    if (!name || !snapshot) { setError("Enter a deck name."); return; }
    const deck = { id: crypto.randomUUID(), name, cards: [] };
    if (await persist([...snapshot.data.decks, deck])) { setSelectedId(deck.id); setDeckName(""); setRenamingDeck(false); }
  }

  async function renameDeck() {
    if (!selected || !snapshot) return;
    const name = renameName.trim();
    if (!name) { setError("Enter a deck name."); return; }
    if (await persist(snapshot.data.decks.map((deck) => deck.id === selected.id ? { ...deck, name } : deck))) {
      setRenamingDeck(false);
      setRenameName("");
    }
  }

  async function deleteDeck() {
    if (!selected || !snapshot || !window.confirm(`Delete deck “${selected.name}” and its ${selected.cards.length} cards?`)) return;
    const decks = snapshot.data.decks.filter((deck) => deck.id !== selected.id);
    if (await persist(decks)) { setSelectedId(decks[0]?.id ?? null); setDraft(null); setRenamingDeck(false); }
  }

  async function saveCard() {
    if (!selected || !snapshot || !draft) return;
    if (!draft.question.trim() || !draft.answer.trim()) { setError("Question and answer are required."); return; }
    const normalized = { ...draft, question: draft.question.trim(), answer: draft.answer.trim(), tag: draft.tag?.trim() || null };
    const decks = snapshot.data.decks.map((deck) => deck.id === selected.id
      ? { ...deck, cards: deck.cards.some((card) => card.id === draft.id) ? deck.cards.map((card) => card.id === draft.id ? normalized : card) : [...deck.cards, normalized] }
      : deck);
    if (await persist(decks)) setDraft(null);
  }

  async function deleteCard(card: Card) {
    if (!selected || !snapshot || !window.confirm("Delete this card?")) return;
    if (await persist(snapshot.data.decks.map((deck) => deck.id === selected.id ? { ...deck, cards: deck.cards.filter((item) => item.id !== card.id) } : deck))) setDraft(null);
  }

  async function importFile() {
    if (!selected) return;
    try {
      const path = await open({ multiple: false, directory: false });
      if (!path) return;
      const rows = await invoke<PreviewRow[]>("preview_card_import", { path, separator });
      const seen = new Set(selected.cards.map((card) => `${card.question}\u0000${card.answer}`));
      const checkedRows = rows.map((row) => {
        const key = `${row.question}\u0000${row.answer}`;
        const duplicate = !row.error && seen.has(key);
        if (!row.error) seen.add(key);
        return { ...row, error: row.error || (duplicate ? "Duplicate question and answer" : null) };
      });
      setPreview(checkedRows);
      const invalidRows = checkedRows.filter((row) => row.error);
      if (invalidRows.length) setError(invalidRows.map((row) => `Line ${row.line}: ${row.error}`).join("\n"));
      else setError(null);
    } catch (err) { setError(String(err)); }
  }

  async function confirmImport() {
    if (!selected || !snapshot || !preview || preview.some((row) => row.error) || preview.length === 0) return;
    const cards = preview.map((row) => ({ id: crypto.randomUUID(), question: row.question, answer: row.answer, tag: row.tag }));
    if (await persist(snapshot.data.decks.map((deck) => deck.id === selected.id ? { ...deck, cards: [...deck.cards, ...cards] } : deck))) setPreview(null);
  }

  async function exportDeck() {
    if (!selected) return;
    try {
      const path = await save({ defaultPath: `${selected.name}.txt` });
      if (!path) return;
      await invoke("export_deck_cards", { deckId: selected.id, path, separator });
      setError(null);
    } catch (err) { setError(String(err)); }
  }

  return <section className="flashcards-view" aria-label="Flashcards">
    <h2>Flashcards</h2>
    {!snapshot ? <div><p>{error ? "Cards could not be loaded. The saved file remains available for recovery." : "Loading cards…"}</p>{Boolean(error) && <button type="button" onClick={() => setLoadVersion((value) => value + 1)}>Retry loading cards</button>}</div> : <>
      <div className="flashcards-layout">
        <aside className="flashcards-decks" aria-label="Decks">
          <h3>Decks</h3>
          {snapshot.data.decks.length === 0 && <p>No decks yet. Create one to start adding cards.</p>}
          <div className="flashcards-deck-list" role="group" aria-label="Choose a deck">
            {snapshot.data.decks.map((deck) => <button type="button" className="flashcards-deck-button" key={deck.id} aria-current={selectedId === deck.id ? "true" : undefined}
              onClick={() => { setSelectedId(deck.id); setDraft(null); setRenamingDeck(false); setRenameName(""); }}>
              <span>{deck.name}</span><small>{deck.cards.length}</small>
            </button>)}
          </div>
          <form className="flashcards-deck-form" onSubmit={(event) => { event.preventDefault(); void addDeck(); }}>
            <h4>Create a deck</h4>
            <label htmlFor="deck-name">Deck name</label>
            <input id="deck-name" maxLength={120} value={deckName} placeholder="e.g. Biology review" onChange={(e) => setDeckName(e.target.value)} />
            <button type="submit" className="flashcards-primary" disabled={saving || !deckName.trim()}>Create deck</button>
          </form>
          {selected && <div className="flashcards-deck-manage">
            {renamingDeck ? <form onSubmit={(event) => { event.preventDefault(); void renameDeck(); }}>
              <label htmlFor="rename-deck-name">Rename {selected.name}</label>
              <input id="rename-deck-name" maxLength={120} value={renameName} onChange={(event) => setRenameName(event.target.value)} />
              <div className="flashcards-actions"><button type="submit" className="flashcards-primary" disabled={saving || !renameName.trim()}>Save name</button><button type="button" onClick={() => setRenamingDeck(false)}>Cancel</button></div>
            </form> : <button type="button" onClick={() => { setRenameName(selected.name); setRenamingDeck(true); }}>Rename deck</button>}
            <button type="button" className="flashcards-danger" disabled={saving} onClick={deleteDeck}>Delete deck</button>
          </div>}
        </aside>
        <div className="flashcards-main">
          {!selected && <div className="flashcards-empty"><h3>No deck selected</h3><p>Create a deck to add cards and start a review.</p></div>}
          {review && <section className="flashcards-review" aria-label="Review session">
            <h3>Review</h3>
            {review.complete ? <><p>Pass complete. {review.missed.length} missed of {review.cards.length}.</p>
              <button type="button" onClick={() => setReview(null)}>End</button>
              <button type="button" onClick={() => setReview(restart(review))}>Restart all</button>
              <button type="button" disabled={review.missed.length === 0} onClick={() => setReview(retakeMissed(review))}>Retake missed</button>
              {review.missed.length === 0 && <p>No missed questions to retake.</p>}
            </> : <><p>Card {review.index + 1} of {review.cards.length}</p>
              <p className="review-text">{review.cards[review.index].question}</p>
              {review.revealed ? <><p className="review-text" aria-label="Answer">{review.cards[review.index].answer}</p>
                <button type="button" onClick={() => setReview(mark(review, true))}>Known</button>
                <button type="button" onClick={() => setReview(mark(review, false))}>Unknown</button>
              </> : <button type="button" onClick={() => setReview(reveal(review))}>Reveal answer</button>}
              <button type="button" onClick={() => setReview(null)}>End session</button>
            </>}
          </section>}
          {selected && <><div className="flashcards-deck-heading"><div><h3>{selected.name}</h3><p>{selected.cards.length} {selected.cards.length === 1 ? "card" : "cards"}</p></div>
            <button type="button" className="flashcards-primary" onClick={() => setDraft({ id: crypto.randomUUID(), question: "", answer: "", tag: null })}>Add card</button>
          </div>
            <div className="flashcards-review-options"><button type="button" disabled={selected.cards.length === 0} onClick={() => setReview(startReview(selected.cards, shuffle))}>Review this deck</button>
              <label><input type="checkbox" checked={shuffle} onChange={(e) => setShuffle(e.target.checked)} /> Shuffle questions</label></div>
            {selected.cards.length === 0 && <p>This deck has no cards.</p>}
            <ul className="flashcards-card-list">{selected.cards.map((card) => <li key={card.id} id={`search-card-${card.id}`} className={searchTarget?.cardId === card.id ? "search-card-target" : undefined}><strong>{card.question}</strong><span>{searchTarget?.cardId === card.id ? card.answer : card.tag || "No tag"}</span><button type="button" aria-label={`Edit card: ${card.question}`} onClick={() => setDraft({ ...card })}>Edit</button><button type="button" className="flashcards-danger" aria-label={`Delete card: ${card.question}`} disabled={saving} onClick={() => void deleteCard(card)}>Delete</button></li>)}</ul>
            <div className="flashcards-import">
              <h4>Import and export</h4>
              <label htmlFor="card-separator">Question/answer separator</label>
              <input id="card-separator" value={separator} maxLength={8} onChange={(e) => { setSeparator(e.target.value); setPreview(null); }} />
              <p>One card per line: question{separator}answer{separator}optional tag. Use <code>\n</code> for a line break within text and <code>\\</code> for a backslash.</p>
              <button type="button" onClick={() => void importFile()}>Choose file and preview</button>
              <button type="button" onClick={() => void exportDeck()}>Export this deck</button>
              {preview && <div role="region" aria-label="Import preview"><h5>Import preview: {preview.length} cards</h5>
                <ul>{preview.map((row) => <li key={row.line}>Line {row.line}: {row.question} → {row.answer}{row.tag ? ` [${row.tag}]` : ""}</li>)}</ul>
                <button type="button" disabled={saving || preview.length === 0 || preview.some((row) => row.error)} onClick={() => void confirmImport()}>Import into {selected.name}</button>
                <button type="button" onClick={() => setPreview(null)}>Cancel import</button>
              </div>}
            </div>
          </>}
          {savedTags.length > 0 && <section aria-label="Review by tags"><h4>Review by tags across decks</h4>
            {savedTags.map((tag) => <label key={tag}><input type="checkbox" checked={selectedTags.includes(tag)} onChange={(e) => setSelectedTags(e.target.checked ? [...selectedTags, tag] : selectedTags.filter((item) => item !== tag))} /> {tag}</label>)}
            <button type="button" disabled={selectedTags.length === 0 || !allCards.some((card) => card.tag && selectedTags.includes(card.tag))}
              onClick={() => setReview(startReview(allCards.filter((card) => card.tag && selectedTags.includes(card.tag)), shuffle))}>Review selected tags</button>
            {selectedTags.length > 0 && !allCards.some((card) => card.tag && selectedTags.includes(card.tag)) && <p>No cards match those tags.</p>}
          </section>}
          {draft && selected && <form ref={cardFormRef} className="flashcards-card-form" onSubmit={(e) => { e.preventDefault(); void saveCard(); }}>
            <h4>{selected.cards.some((card) => card.id === draft.id) ? "Edit card" : "New card"}</h4>
            <label htmlFor="card-question">Question</label><textarea ref={cardQuestionRef} id="card-question" required maxLength={10000} value={draft.question} onChange={(e) => setDraft({ ...draft, question: e.target.value })} />
            <label htmlFor="card-answer">Answer</label><textarea id="card-answer" required maxLength={10000} value={draft.answer} onChange={(e) => setDraft({ ...draft, answer: e.target.value })} />
            <label htmlFor="card-tag">Tag (optional)</label><input id="card-tag" list="card-tag-suggestions" maxLength={120} value={draft.tag ?? ""} onChange={(e) => setDraft({ ...draft, tag: e.target.value })} />
            <datalist id="card-tag-suggestions">{tags.map((tag) => <option key={tag} value={tag} />)}</datalist>
            <p>Tags are plain text. Changing a course or module name will not change saved tags.</p>
            <div className="flashcards-actions"><button type="submit" className="flashcards-primary" disabled={saving}>Save card</button><button type="button" onClick={() => setDraft(null)}>Cancel</button></div>
          </form>}
        </div>
      </div>
    </>}
  </section>;
}
