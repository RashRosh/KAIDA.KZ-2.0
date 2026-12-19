import type { SellerChangeSetItemView } from '@/modules/seller-input/contracts/seller-change-set.contract';

// P1 §2.6: show the immediate-publication responsibility notice on every change set
// that creates, updates, or activates at least one offer (not pure deactivation/reconfirm).
export function shouldShowConfirmResponsibility(
  items: ReadonlyArray<Pick<SellerChangeSetItemView, 'action'>>,
): boolean {
  return items.some(
    (item) =>
      item.action === 'create_offer'
      || item.action === 'update_offer'
      || item.action === 'activate_offer',
  );
}
