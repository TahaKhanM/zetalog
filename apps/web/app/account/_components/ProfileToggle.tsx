'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import { useViewer } from '@/app/_components/ViewerProvider';

const LABELS = {
  independent: { enable: "I'm not at a university", disable: 'Choose a university' },
  leaderboardOptOut: { enable: 'Keep my scores private', disable: 'Show me on the leaderboard' },
};

export function ProfileToggle({
  setting,
  enabled,
}: {
  setting: keyof typeof LABELS;
  enabled: boolean;
}): React.JSX.Element {
  const router = useRouter();
  const { refresh } = useViewer();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState(false);

  async function toggle(): Promise<void> {
    setError(false);
    try {
      const response = await fetch('/api/profile', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ [setting]: !enabled }),
      });
      if (!response.ok) {
        setError(true);
        return;
      }
      if (setting === 'independent') {
        if (enabled) {
          window.location.assign('/verify');
          return;
        }
        refresh();
      }
      router.refresh();
    } catch {
      setError(true);
    }
  }

  return (
    <span className="conn__confirm">
      <button
        type="button"
        className={enabled ? 'btn btn--primary btn--sm' : 'btn btn--ghost btn--sm'}
        disabled={pending}
        onClick={() => {
          startTransition(toggle);
        }}
      >
        {enabled ? LABELS[setting].disable : LABELS[setting].enable}
      </button>
      {error ? (
        <span role="alert" className="text-danger">
          Failed. Try again.
        </span>
      ) : null}
    </span>
  );
}
