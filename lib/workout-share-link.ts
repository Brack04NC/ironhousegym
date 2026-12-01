export const workoutShareToken = /^[A-Za-z0-9_-]{43}$/;
const returnKey = 'iron-house:shared-workout-login';

export function consumeShareFragment(key: string) {
  const values = new URLSearchParams(location.hash.slice(1));
  const value = values.get(key);
  if (value === null) return;
  values.delete(key);
  history.replaceState(history.state,'',location.pathname+location.search+(values.size ? '#'+values.toString() : ''));
  return value;
}

export function rememberWorkoutShare() {
  const token = consumeShareFragment('scheda-condivisa');
  if (!token || !workoutShareToken.test(token)) return;
  try {
    sessionStorage.setItem(returnKey,JSON.stringify({token,expiresAt:Date.now()+30*60_000}));
  } catch {
    // The user can reopen the shared page after sign-in.
  }
  return token;
}

export function takeWorkoutShareReturn() {
  const fragment = rememberWorkoutShare();
  try {
    const raw = sessionStorage.getItem(returnKey);
    sessionStorage.removeItem(returnKey);
    if (fragment) return fragment;
    if (!raw) return;
    const saved = JSON.parse(raw) as {token?:unknown; expiresAt?:unknown};
    if (typeof saved.token==='string' && workoutShareToken.test(saved.token) &&
        typeof saved.expiresAt==='number' && saved.expiresAt>Date.now()) return saved.token;
  } catch {
    return fragment;
  }
}
