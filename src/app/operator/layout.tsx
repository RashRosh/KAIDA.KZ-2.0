import '../seller/kaida.css';
import '../seller/kaida-app.css';
import { ServerTestModeBanner } from '../_components/ServerTestModeBanner';

// operator-post-check + admin-rbac-test-mode: shared operator shell with server-verified TEST MODE banner.
export default function OperatorLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <ServerTestModeBanner />
      {children}
    </>
  );
}
