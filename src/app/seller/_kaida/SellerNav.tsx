'use client';

import Link from 'next/link';
import { useEffect, useState, type MouseEvent } from 'react';
import { useI18n } from '../../../i18n/I18nProvider';
import { useSellerI18n } from '../../../i18n/SellerI18nProvider';
import { BrandMark } from '../../_components/BrandMark';
import { SellerIcon, type SellerIconName } from './SellerIcon';
import { InputMethodCards, useSellerNav } from './SellerNavContext';
import frame from './seller-screen.module.css';
import { Sheet, type NavSection } from './ui';

export type { NavSection };

function useIsDesktopSidebar(): boolean {
  const [desktop, setDesktop] = useState(false);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(min-width: 1024px)');
    const sync = () => setDesktop(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);
  return desktop;
}

function NavAddSheet({ onClose }: { onClose: () => void }) {
  const { t } = useSellerI18n();
  const { methods, selectAddMethod } = useSellerNav();
  return (
    <Sheet title={t('source.addTitle')} onClose={onClose} closeLabel={t('showcase.closeNotice')}>
      <div className={frame.sourceList}>
        <InputMethodCards
          methods={methods}
          onSelect={selectAddMethod}
          testIds={{
            manual: 'source-manual-input',
            batch: 'source-batch-input',
            text: 'source-text-input',
            voice: 'source-voice-input',
            photo: 'source-photo-input',
          }}
        />
      </div>
    </Sheet>
  );
}

export function Nav({ active, onAdd }: { active: NavSection; onAdd?: () => void }) {
  const { t } = useI18n();
  const isDesktop = useIsDesktopSidebar();
  const { methods, addOpen, setAddOpen, interceptNav, requestAddProduct } = useSellerNav();
  const canChooseMethod = methods.length > 1;
  const leading: { key: NavSection; href: string; icon: SellerIconName; label: string }[] = [
    { key: 'showcase', href: '/seller', icon: 'grid', label: t('cabinet.showcase') },
    { key: 'prices', href: '/seller/price-list', icon: 'price-list', label: t('cabinet.prices') },
  ];
  const trailing: { key: NavSection; href: string; icon: SellerIconName; label: string }[] = [
    { key: 'points', href: '/seller/points', icon: 'storefront', label: t('cabinet.points') },
    { key: 'more', href: '/seller/more', icon: 'more', label: t('cabinet.more') },
  ];

  function handleNavClick(event: MouseEvent<HTMLAnchorElement>, item: { key: NavSection; href: string }) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (active === item.key) return;
    if (interceptNav({ kind: 'href', href: item.href })) {
      event.preventDefault();
    }
  }

  function handleBuyerModeClick(event: MouseEvent<HTMLAnchorElement>) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (interceptNav({ kind: 'href', href: '/' })) {
      event.preventDefault();
    }
  }

  function handleAddClick() {
    if (onAdd) {
      if (interceptNav({ kind: 'add' })) return;
      onAdd();
      return;
    }
    requestAddProduct();
  }

  const renderLink = (item: { key: NavSection; href: string; icon: SellerIconName; label: string }) => (
    <Link
      key={item.key}
      href={item.href}
      className={active === item.key ? 'on' : undefined}
      aria-current={active === item.key ? 'page' : undefined}
      onClick={(event) => handleNavClick(event, item)}
    >
      <span data-part="nav-pill"><SellerIcon name={item.icon} /></span>
      <span data-part="nav-label">{item.label}</span>
    </Link>
  );

  return (
    <>
      <nav className="nav" aria-label={t('cabinet.nav')}>
        <div className={frame.sidebarBrand} data-part="sidebar-brand">
          <BrandMark variant="tile" className={frame.sidebarMark} />
          <span className={frame.sidebarBrandText}>
            <span className={frame.sidebarBrandName}>ASTAP</span>
            <span className={frame.sidebarBrandSub}>{t('cabinet.label')}</span>
          </span>
        </div>
        {leading.map(renderLink)}
        <button
          type="button"
          data-testid="nav-add-product"
          data-part="nav-add"
          aria-haspopup={canChooseMethod ? 'dialog' : undefined}
          aria-expanded={canChooseMethod && addOpen ? true : undefined}
          onClick={handleAddClick}
        >
          <span data-part="nav-add-pill"><SellerIcon name="plus" size={isDesktop ? 20 : 22} /></span>
          <span data-part="nav-label">{isDesktop ? t('cabinet.addProduct') : t('cabinet.add')}</span>
        </button>
        {trailing.map(renderLink)}
        <div className={frame.sidebarFoot} data-part="sidebar-foot">
          <Link
            href="/"
            className={frame.sidebarRoleLink}
            data-testid="seller-sidebar-buyer-mode"
            onClick={handleBuyerModeClick}
          >
            <SellerIcon name="switch-role" size={18} />
            <span>{t('cabinet.buyerMode')}</span>
          </Link>
        </div>
      </nav>
      {addOpen && canChooseMethod && <NavAddSheet onClose={() => setAddOpen(false)} />}
    </>
  );
}
