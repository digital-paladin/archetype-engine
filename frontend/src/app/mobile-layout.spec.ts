import { isMobileLayout, MOBILE_LAYOUT_QUERY, watchMobileLayout } from './mobile-layout';

describe('mobile layout helpers', () => {
  const original = window.matchMedia;

  afterEach(() => {
    Object.defineProperty(window, 'matchMedia', { configurable: true, writable: true, value: original });
  });

  it('treats a missing matchMedia as desktop so unit tests keep the wide layout', () => {
    Object.defineProperty(window, 'matchMedia', { configurable: true, writable: true, value: undefined });
    expect(isMobileLayout()).toBe(false);
    const stop = watchMobileLayout(() => undefined);
    expect(typeof stop).toBe('function');
    stop();
  });

  it('reads the 940px breakpoint from matchMedia', () => {
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: (query: string) => ({
        matches: query === MOBILE_LAYOUT_QUERY,
        media: query,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        addListener: () => undefined,
        removeListener: () => undefined,
        dispatchEvent: () => false,
        onchange: null,
      }),
    });

    expect(isMobileLayout()).toBe(true);
  });
});
