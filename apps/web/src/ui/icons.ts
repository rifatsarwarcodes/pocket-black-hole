const icon = (body: string) =>
  `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

export const ICONS = {
  /** A dark disc with gas round it, seen from a little above. */
  gas: icon(
    '<circle cx="12" cy="12" r="4" fill="currentColor" stroke="none"/><path d="M8 10.5C4.5 11.2 2 12.4 2 13.7c0 1.8 4.5 3 10 3s10-1.2 10-3c0-1.3-2.5-2.5-6-3.2"/>',
  ),
  /** One ray that arrives bent, one that was never seen. */
  truth: icon('<path d="M3 6c8 0 8 12 18 12"/><path d="M3 18h1.5M8 18h1M15 6h1M19.5 6H21"/>'),
  sound: icon(
    '<path d="M4 9.5v5h3.5l4.5 4v-13l-4.5 4z"/><path d="M15.5 9.5a4 4 0 0 1 0 5M18 7a8 8 0 0 1 0 10"/>',
  ),
  flip: icon('<path d="M5 9a8 8 0 0 1 14 0M19 4.5V9h-4.5M19 15a8 8 0 0 1-14 0M5 19.5V15h4.5"/>'),
};
