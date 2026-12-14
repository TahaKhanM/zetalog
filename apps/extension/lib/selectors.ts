// An import of init can appear in a separate module from the call with game settings.
export function settingsScript(doc: Document): string | undefined {
  for (const script of doc.querySelectorAll('script[type="module"]')) {
    if (script.textContent.includes('init(')) return script.textContent;
  }
  return undefined;
}

export function gameElements(doc: Document) {
  const gameRoot = doc.querySelector('#game');
  if (!gameRoot) return null;

  const problemEl = gameRoot.querySelector('span.problem');
  const answerEl = gameRoot.querySelector('input.answer');
  // The end banner also has a .correct element. Only the direct child is live.
  const scoreEl = gameRoot.querySelector(':scope > span.correct');
  const timer = gameRoot.querySelector('span.left');
  if (
    !(problemEl instanceof HTMLElement) ||
    !(answerEl instanceof HTMLInputElement) ||
    !(scoreEl instanceof HTMLElement) ||
    !(timer instanceof HTMLElement)
  ) {
    return null;
  }
  return { gameRoot, problemEl, answerEl, scoreEl };
}
