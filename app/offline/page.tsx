import GymApp from '../gym-app';

// This page is fetched anonymously and cached by the service worker. All
// athlete data is read from the account-scoped device store after hydration.
export default function OfflinePage() {
  return <GymApp signedIn chatgptEnabled={false} offlineShell />;
}
