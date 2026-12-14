import type { JSX } from 'react';

export interface LinkUiState {
  readonly phase: 'idle' | 'linking' | 'success' | 'error';
  readonly message?: string;
}

interface FooterProps {
  readonly savingPrivacy?: boolean;
  readonly linked: boolean;
  readonly needsRelink?: boolean;
  readonly optedOut: boolean | null;
  readonly onSync: () => void;
  readonly onUnlink: () => void;
  readonly onSetPrivacy: (optOut: boolean) => void;
  readonly linkState?: LinkUiState;
}

export function Footer({
  linked,
  savingPrivacy = false,
  needsRelink = false,
  optedOut,
  onSync,
  onUnlink,
  onSetPrivacy,
  linkState = { phase: 'idle' },
}: FooterProps): JSX.Element {
  const linking = linkState.phase === 'linking';
  const failed = linkState.phase === 'error';
  const hint = needsRelink
    ? 'Your session expired. Relink once to resume automatic syncing.'
    : 'Works without an account';
  const note = linkState.message ?? (linked ? null : hint);

  return (
    <footer className="zl-footer">
      {linked ? (
        <>
          <div className="zl-account">
            <span className="zl-account__status">
              <span className="zl-account__dot" aria-hidden="true" />
              {optedOut === true ? 'Linked, scores private' : 'Linked to leaderboard'}
            </span>
            <button className="zl-btn" type="button" onClick={onUnlink}>
              Unlink
            </button>
          </div>
          {optedOut !== null ? (
            <label className="zl-privacy">
              <input
                type="checkbox"
                className="zl-privacy__box"
                checked={optedOut}
                disabled={savingPrivacy}
                onChange={(event) => {
                  onSetPrivacy(event.target.checked);
                }}
              />
              <span>Keep my scores off the leaderboard</span>
            </label>
          ) : null}
        </>
      ) : (
        <button
          className="zl-sync"
          type="button"
          onClick={onSync}
          disabled={linking}
          aria-busy={linking}
        >
          {linking
            ? 'Opening secure sign-in…'
            : needsRelink
              ? 'Relink ZetaLog'
              : 'Sync to leaderboard'}
        </button>
      )}
      {note !== null && (
        <p
          className={failed ? 'zl-footer__note zl-footer__note--error' : 'zl-footer__note'}
          role={failed ? 'alert' : 'status'}
        >
          {note}
        </p>
      )}
    </footer>
  );
}
