import type { Metadata, Viewport } from 'next';
import Link from 'next/link';
import './globals.css';
import { apiBase, SHOW_CONFIG_DETAILS } from '@/lib/kx/server';

export const metadata: Metadata = {
  title: 'Convert Crypto',
  description: 'Example integration of the Kotova X API: quotes, orders and order tracking.',
  formatDetection: { email: false, address: false, telephone: false, date: false },
};

export const viewport: Viewport = { themeColor: '#ffffff', colorScheme: 'light' };

// The header badge (development only) follows KOTOVA_API_BASE at runtime, without a rebuild.
export const dynamic = 'force-dynamic';

export default function RootLayout({ children }: { children: React.ReactNode }) {
  // Which API this app calls is deployment configuration: shown only outside production.
  const base = SHOW_CONFIG_DETAILS ? apiBase() : null;
  return (
    <html lang="en">
      <body>
        <header className="site-header">
          <div className="site-header-inner">
            <Link href="/" className="brand">
              <svg className="brand-mark" viewBox="0 0 24 24" aria-hidden="true">
                <rect x="1" y="1" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" />
                <path d="M6 9h11l-3-3M18 15H7l3 3" fill="none" stroke="#2563eb" strokeWidth="2" />
              </svg>
              Convert Crypto
            </Link>
            {base && (
              <span className="badge" title={base.ok ? 'The API this app calls (KOTOVA_API_BASE); shown in development only' : base.problem}>
                API: {base.ok ? base.host : 'not configured'}
              </span>
            )}
          </div>
        </header>
        <main className="page">{children}</main>
        <footer className="site-footer">
          <div className="site-footer-inner">
            <span>Example integration of the Kotova X API.</span>
            <a href="https://docs.kotova.io/x/api" target="_blank" rel="noopener noreferrer">
              API docs
            </a>
            <a href="https://docs.kotova.io/x/api/display-requirements" target="_blank" rel="noopener noreferrer">
              Display requirements
            </a>
            <a href="https://kotova.io/terms/api" target="_blank" rel="noopener noreferrer">
              API Terms
            </a>
            {/* API Terms, Section 5: end users must be able to read these before they place an order. */}
            <a href="https://kotova.io/terms/service" target="_blank" rel="noopener noreferrer">
              Kotova Terms of Service
            </a>
            <a href="https://kotova.io/terms/privacy" target="_blank" rel="noopener noreferrer">
              Kotova Privacy Policy
            </a>
            {/* API Terms, Sections 5 and 7: tell users what is sent. README, "End-user IP". */}
            <p className="site-footer-note">
              Your order data goes to Kotova X and to the source that executes the order. So that SideShift and
              FixedFloat can be offered, this site also sends your IP address to Kotova X, which keeps it with your
              order and passes it on only to sources that use it themselves, currently SideShift. FixedFloat does not
              receive it.
            </p>
          </div>
        </footer>
      </body>
    </html>
  );
}
