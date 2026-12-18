import { describe, expect, it } from 'vitest';
import { shouldShowConfirmResponsibility } from '../../src/app/seller/change-sets/[id]/_components/confirm-responsibility';
import type { SellerChangeSetItemView } from '../../src/modules/seller-input/contracts/seller-change-set.contract';

type Action = SellerChangeSetItemView['action'];

const withActions = (...actions: Action[]) => actions.map((action) => ({ action }));

describe('shouldShowConfirmResponsibility (P1 §2.6)', () => {
  it('shows responsibility notice for single create, update, and activate actions', () => {
    expect(shouldShowConfirmResponsibility(withActions('create_offer'))).toBe(true);
    expect(shouldShowConfirmResponsibility(withActions('update_offer'))).toBe(true);
    expect(shouldShowConfirmResponsibility(withActions('activate_offer'))).toBe(true);
  });

  it('shows responsibility notice for mixed batches and price-list reviews with any publishing action', () => {
    expect(shouldShowConfirmResponsibility(withActions('deactivate_offer', 'update_offer'))).toBe(true);
    expect(shouldShowConfirmResponsibility(withActions('deactivate_offer', 'activate_offer'))).toBe(true);
    expect(shouldShowConfirmResponsibility(withActions('deactivate_offer', 'create_offer'))).toBe(true);
    expect(shouldShowConfirmResponsibility(withActions('update_offer', 'update_offer'))).toBe(true);
  });

  it('does not show responsibility notice for pure deactivation or reconfirm-only change sets', () => {
    expect(shouldShowConfirmResponsibility([])).toBe(false);
    expect(shouldShowConfirmResponsibility(withActions('deactivate_offer'))).toBe(false);
    expect(shouldShowConfirmResponsibility(withActions('deactivate_offer', 'deactivate_offer'))).toBe(false);
    expect(shouldShowConfirmResponsibility(withActions('reconfirm_offer'))).toBe(false);
    expect(shouldShowConfirmResponsibility(withActions('undo_reconfirm_offer'))).toBe(false);
  });
});
