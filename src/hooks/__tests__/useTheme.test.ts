import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useTheme } from '../useTheme';
import { useProfileStore } from '../../store/useProfileStore';

const PREFS_KEY = 'spine-scanner-preferences';

// jsdom 31.1+ implements window.matchMedia and defaults prefers-color-scheme
// to light. Pin the query result so system-theme tests do not follow that default.
let prefersLight = false;
const schemeListeners = new Set<() => void>();

function stubMatchMedia(): void {
  window.matchMedia = ((query: string) => ({
    get matches() {
      return query.includes('prefers-color-scheme: light') ? prefersLight : false;
    },
    media: query,
    addEventListener: (_event: string, listener: () => void) => {
      schemeListeners.add(listener);
    },
    removeEventListener: (_event: string, listener: () => void) => {
      schemeListeners.delete(listener);
    },
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
    onchange: null,
  })) as typeof window.matchMedia;
}

function emitSchemeChange(): void {
  for (const listener of schemeListeners) listener();
}

describe('useTheme', () => {
  beforeEach(() => {
    prefersLight = false;
    schemeListeners.clear();
    stubMatchMedia();
    localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
    useProfileStore.setState({ preferences: { ...useProfileStore.getState().preferences, theme: 'dark' } });
  });

  afterEach(() => {
    Reflect.deleteProperty(window, 'matchMedia');
  });

  it('defaults to dark when no stored preference', () => {
    const { result } = renderHook(() => useTheme());
    expect(result.current.theme).toBe('dark');
  });

  it('reads stored light preference from profile store', () => {
    useProfileStore.setState({ preferences: { ...useProfileStore.getState().preferences, theme: 'light' } });
    const { result } = renderHook(() => useTheme());
    expect(result.current.theme).toBe('light');
  });

  it('reads stored dark preference from profile store', () => {
    prefersLight = true;
    useProfileStore.setState({ preferences: { ...useProfileStore.getState().preferences, theme: 'dark' } });
    const { result } = renderHook(() => useTheme());
    expect(result.current.theme).toBe('dark');
  });

  it('reads stored high-contrast preference from profile store', () => {
    useProfileStore.setState({ preferences: { ...useProfileStore.getState().preferences, theme: 'high-contrast' } });
    const { result } = renderHook(() => useTheme());
    expect(result.current.theme).toBe('high-contrast');
  });

  it('resolves system preference to dark when the OS does not prefer light', () => {
    prefersLight = false;
    useProfileStore.setState({ preferences: { ...useProfileStore.getState().preferences, theme: 'system' } });
    const { result } = renderHook(() => useTheme());
    expect(result.current.theme).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
  });

  it('resolves system preference to light when the OS prefers light', () => {
    prefersLight = true;
    useProfileStore.setState({ preferences: { ...useProfileStore.getState().preferences, theme: 'system' } });
    const { result } = renderHook(() => useTheme());
    expect(result.current.theme).toBe('light');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
  });

  it('follows OS color-scheme changes while the preference is system', () => {
    useProfileStore.setState({ preferences: { ...useProfileStore.getState().preferences, theme: 'system' } });
    renderHook(() => useTheme());
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');

    prefersLight = true;
    act(() => emitSchemeChange());
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');

    prefersLight = false;
    act(() => emitSchemeChange());
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
  });

  it('toggle cycles light → dark → system → high-contrast → light', () => {
    useProfileStore.setState({ preferences: { ...useProfileStore.getState().preferences, theme: 'light' } });
    const { result } = renderHook(() => useTheme());

    expect(result.current.themePreference).toBe('light');

    act(() => result.current.toggleTheme());
    expect(useProfileStore.getState().preferences.theme).toBe('dark');

    act(() => result.current.toggleTheme());
    expect(useProfileStore.getState().preferences.theme).toBe('system');

    act(() => result.current.toggleTheme());
    expect(useProfileStore.getState().preferences.theme).toBe('high-contrast');

    act(() => result.current.toggleTheme());
    expect(useProfileStore.getState().preferences.theme).toBe('light');
  });

  it('persists to localStorage via zustand persist', () => {
    const { result } = renderHook(() => useTheme());
    act(() => result.current.toggleTheme());
    const stored = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}');
    expect(stored.state?.preferences?.theme).toBeTruthy();
  });

  it('sets data-theme attribute on document element', () => {
    const { result } = renderHook(() => useTheme());
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');

    act(() => result.current.setTheme('light'));
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
  });

  it('sets data-theme to "high-contrast" when high-contrast is selected', () => {
    const { result } = renderHook(() => useTheme());
    act(() => result.current.setTheme('high-contrast'));
    expect(document.documentElement.getAttribute('data-theme')).toBe('high-contrast');
  });

  it('setTheme applies the given theme', () => {
    const { result } = renderHook(() => useTheme());
    act(() => result.current.setTheme('light'));
    expect(result.current.theme).toBe('light');
    expect(useProfileStore.getState().preferences.theme).toBe('light');

    act(() => result.current.setTheme('system'));
    expect(result.current.themePreference).toBe('system');
    expect(result.current.theme).toBe('dark');

    act(() => result.current.setTheme('high-contrast'));
    expect(result.current.themePreference).toBe('high-contrast');
    expect(result.current.theme).toBe('high-contrast');
  });
});
