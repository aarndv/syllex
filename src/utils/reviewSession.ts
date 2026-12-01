export interface ReviewCard { id: string; question: string; answer: string; tag: string | null }
export interface ReviewSession<T extends ReviewCard = ReviewCard> {
  cards: T[];
  index: number;
  revealed: boolean;
  missed: T[];
  complete: boolean;
}

export function startReview<T extends ReviewCard>(cards: T[], shuffle = false, random = Math.random): ReviewSession<T> {
  const ordered = [...cards];
  if (shuffle) for (let i = ordered.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [ordered[i], ordered[j]] = [ordered[j], ordered[i]];
  }
  return { cards: ordered, index: 0, revealed: false, missed: [], complete: ordered.length === 0 };
}

export function reveal<T extends ReviewCard>(session: ReviewSession<T>): ReviewSession<T> {
  return { ...session, revealed: true };
}

export function mark<T extends ReviewCard>(session: ReviewSession<T>, known: boolean): ReviewSession<T> {
  if (session.complete || !session.revealed) return session;
  const next = session.index + 1;
  return { ...session, index: next, revealed: false, missed: known ? session.missed : [...session.missed, session.cards[session.index]], complete: next >= session.cards.length };
}

export function restart<T extends ReviewCard>(session: ReviewSession<T>): ReviewSession<T> {
  return startReview(session.cards);
}

export function retakeMissed<T extends ReviewCard>(session: ReviewSession<T>): ReviewSession<T> {
  return startReview(session.missed);
}
