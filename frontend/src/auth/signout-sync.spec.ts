import { afterEach, describe, expect, it, vi } from 'vitest';
import { getAccessToken, setAccessToken } from '../api/token.ts';
import {
  announceSignOut,
  signOutHere,
  watchForSignOut,
} from './signout-sync.ts';

function fakeWindow(pathname = '/admin/users') {
  const target = new EventTarget();
  return {
    location: { pathname, assign: vi.fn(), reload: vi.fn() },
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
    dispatchEvent: target.dispatchEvent.bind(target),
  };
}

// Messages between tabs arrive a moment later. Wait until they do (at most 2 s)
// instead of a fixed time, so a slow CI machine does not fail the tests.
const WAIT = { timeout: 2000 };

let stop: (() => void) | undefined;
afterEach(() => {
  stop?.();
  stop = undefined;
  setAccessToken(null);
});

describe('signOutHere', () => {
  it('forgets the token and opens the login page', () => {
    setAccessToken('token');
    const win = fakeWindow();

    signOutHere(win.location);

    expect(getAccessToken()).toBeNull();
    expect(win.location.assign).toHaveBeenCalledWith('/login');
  });

  it('stays put when already on the login page', () => {
    const win = fakeWindow('/login');

    signOutHere(win.location);

    expect(win.location.assign).not.toHaveBeenCalled();
  });
});

describe('watchForSignOut', () => {
  it('reloads a page the Back button restored from the cache', () => {
    const win = fakeWindow();
    stop = watchForSignOut(win);

    win.dispatchEvent(
      Object.assign(new Event('pageshow'), { persisted: true }),
    );

    expect(win.location.reload).toHaveBeenCalledOnce();
  });

  it('does not reload a normal page load', () => {
    const win = fakeWindow();
    stop = watchForSignOut(win);

    win.dispatchEvent(
      Object.assign(new Event('pageshow'), { persisted: false }),
    );

    expect(win.location.reload).not.toHaveBeenCalled();
  });

  it('signs this tab out when another tab signs out', async () => {
    setAccessToken('token');
    const win = fakeWindow();
    stop = watchForSignOut(win);

    const otherTab = new BroadcastChannel('devtrack-auth');
    otherTab.postMessage('signed-out');
    otherTab.close();

    await vi.waitFor(
      () => expect(win.location.assign).toHaveBeenCalledWith('/login'),
      WAIT,
    );
    expect(getAccessToken()).toBeNull();
  });

  it('does not sign the signing-out tab out a second time', async () => {
    const win = fakeWindow();
    stop = watchForSignOut(win);
    const otherTab = new BroadcastChannel('devtrack-auth');
    const heard = vi.fn();
    otherTab.onmessage = heard;

    announceSignOut();

    // Once the other tab has the message, this tab would have it too if it could.
    await vi.waitFor(() => expect(heard).toHaveBeenCalledOnce(), WAIT);
    otherTab.close();
    expect(win.location.assign).not.toHaveBeenCalled();
  });
});
