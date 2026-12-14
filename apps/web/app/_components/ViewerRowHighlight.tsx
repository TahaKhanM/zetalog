'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

import { applyOwnRowHighlight } from '@/lib/own-row';

import { useViewer } from './ViewerProvider';

export function ViewerRowHighlight({
  showAddBadge,
}: {
  showAddBadge: boolean;
}): React.JSX.Element | null {
  const [badgeMount, setBadgeMount] = useState<HTMLElement | null>(null);

  const { viewer } = useViewer();
  const displayName = viewer.status === 'signed-in' ? viewer.displayName : null;
  const offerBadge = showAddBadge && viewer.status === 'signed-in' && !viewer.independent;

  useEffect(() => {
    const { row, badgeMount } = applyOwnRowHighlight(document, displayName, offerBadge);
    setBadgeMount(badgeMount);
    return () => {
      row?.classList.remove('row-self');
    };
  }, [displayName, offerBadge]);

  if (badgeMount === null) return null;
  return createPortal(
    <Link href="/verify" className="chip chip--add">
      ＋ add badge
    </Link>,
    badgeMount,
  );
}
