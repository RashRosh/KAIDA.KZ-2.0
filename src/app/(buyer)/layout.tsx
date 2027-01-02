import '../seller/kaida.css';
import '../seller/kaida-app.css';
import { ServerTestModeBanner } from '../_components/ServerTestModeBanner';

// Shared legacy runtime support; new visual authority is docs/product/DESIGN_BASELINE.md, migrated per slice.
// No language screen intercepts a route: the language is the saved choice, else the
// browser's, else Russian (stage 6B).
export default function BuyerLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <ServerTestModeBanner />
      {children}
    </>
  );
}
