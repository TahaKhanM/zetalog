export interface OwnRowDecoration {
  readonly row: HTMLElement | null;
  readonly badgeMount: HTMLElement | null;
}

// Public tables expose unique display names and omit account IDs.
export function applyOwnRowHighlight(
  container: HTMLElement | Document,
  displayName: string | null,
  showAddBadge: boolean,
): OwnRowDecoration {
  if (displayName === null) return { row: null, badgeMount: null };
  for (const name of container.querySelectorAll('.player__name')) {
    if (name.textContent !== displayName) continue;
    const row = name.closest('tr');
    if (!row) continue;
    row.classList.add('row-self');
    const offerBadge = showAddBadge && !row.querySelector('.chip--badge, .uni-badge, .chip--add');
    return { row, badgeMount: offerBadge ? row.querySelector<HTMLElement>('.player') : null };
  }
  return { row: null, badgeMount: null };
}
