import './kaida.css';
import './kaida-app.css';
import { SellerI18nProvider } from '@/i18n/SellerI18nProvider';
import frame from './_kaida/seller-screen.module.css';

// Shared legacy runtime support; new visual authority is docs/product/DESIGN_BASELINE.md, migrated per slice.
// Existing stylesheet/icons/fonts remain until their surface migrates. No language screen intercepts a route
// (stage 6B): the language is the saved choice, else the browser's, else Russian.
// E1 (design-seller-showcase): the new design frame (tokens, top bar, bottom navigation) is scoped to /seller/** here.
// O-PERF-I18N: the Seller-only texts load here, on top of the buyer ones from the root layout.
export default function SellerLayout({ children }: { children: React.ReactNode }) {
  return <div className={frame.screen}><SellerI18nProvider>{children}</SellerI18nProvider></div>;
}
