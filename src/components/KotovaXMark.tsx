'use client';

import ApiIcon from './ApiIcon';

/** Where the Kotova X name and icon link to: the Kotova X app. */
const KOTOVA_X_URL = 'https://app.kotova.io';

/** The Kotova X icon, from the display requirements. */
const KOTOVA_X_ICON = {
  url: 'https://cdn.kotova.io/images/brand/kotova-x/icon.svg',
  fallback_url: 'https://assets.kotova.io/images/brand/kotova-x/icon.svg',
};

/**
 * Display requirement: "Kotova X" by name and icon wherever a quote or an
 * order is shown. The icon is unmodified at 24 px; both link to the Kotova X
 * app. https://docs.kotova.io/x/api/display-requirements
 */
export default function KotovaXMark({ prefix }: { prefix?: string }) {
  return (
    <span className="kx-mark">
      {prefix && <span className="muted">{prefix}</span>}
      <a className="kx-mark-link" href={KOTOVA_X_URL} target="_blank" rel="noopener noreferrer">
        <ApiIcon icon={KOTOVA_X_ICON} size={24} />
        <span>Kotova X</span>
      </a>
    </span>
  );
}
