/**
 * Applies a theme: <html data-theme="id"> plus its stylesheet (/themes/<id>/theme.css), loaded
 * after Lucarne's own CSS so its variables win. The choice is remembered on the device so the
 * next load starts in the right colors instead of flashing the default.
 */
const LINK_ID = 'lucarne-theme';
const STORAGE_KEY = 'lucarne.theme';

export function applyTheme(id: string | null | undefined): void {
  const themeId = id && /^[a-z0-9][a-z0-9-]{0,39}$/.test(id) ? id : 'classic';
  const root = document.documentElement;
  root.dataset.theme = themeId;
  let link = document.getElementById(LINK_ID) as HTMLLinkElement | null;
  if (themeId === 'classic') {
    link?.remove();
  } else {
    const href = `/themes/${themeId}/theme.css`;
    if (!link) {
      link = document.createElement('link');
      link.id = LINK_ID;
      link.rel = 'stylesheet';
      document.head.appendChild(link);
    }
    if (link.getAttribute('href') !== href) link.setAttribute('href', href);
  }
  try {
    localStorage.setItem(STORAGE_KEY, themeId);
  } catch {
    // private mode etc.
  }
}

/** The theme this device used last (before settings have loaded). */
export function rememberedTheme(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}
