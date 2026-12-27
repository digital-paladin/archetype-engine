/** Narrow layout: the character stacks above tab content instead of a side rail. */
export const MOBILE_LAYOUT_QUERY = '(max-width: 940px)';

export function isMobileLayout(): boolean {
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia(MOBILE_LAYOUT_QUERY).matches;
}

/** Subscribe to the mobile breakpoint. Returns an unsubscribe function. */
export function watchMobileLayout(onChange: (mobile: boolean) => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return () => undefined;
  }
  const query = window.matchMedia(MOBILE_LAYOUT_QUERY);
  const handler = () => onChange(query.matches);
  if (typeof query.addEventListener === 'function') {
    query.addEventListener('change', handler);
    return () => query.removeEventListener('change', handler);
  }
  query.addListener(handler);
  return () => query.removeListener(handler);
}
