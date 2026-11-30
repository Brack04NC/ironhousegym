import type { Metadata, Viewport } from 'next';
import { RegisterServiceWorker } from '@/components/register-service-worker';
import './globals.css';

export const viewport: Viewport = { themeColor: '#17191d' };
export const metadata: Metadata = {
  title: 'Iron House Gym Osimo | Schede e progressi',
  description: 'La tua area allenamento Iron House Gym Osimo. Schede ufficiali, carichi, record personali e progressioni.',
  robots: { index: false, follow: false },
  manifest: '/manifest.webmanifest',
  icons: { icon: '/favicon.svg', shortcut: '/favicon.svg', apple: '/icon-192.png' },
  appleWebApp: { capable: true, title: 'Iron House Gym' },
};
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="it" className="dark"><body><RegisterServiceWorker>{children}</RegisterServiceWorker></body></html>;
}
