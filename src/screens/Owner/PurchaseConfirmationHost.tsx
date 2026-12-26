import { useRef } from 'react';

import { useOwner } from '@/owner/workspace';

import { SuccessConfirmationModal } from './SuccessConfirmationModal';

/**
 * The single place owner sales, retries and membership purchases are confirmed,
 * so one transaction shows one pop-up whichever screen started it.
 */
export function PurchaseConfirmationHost() {
  const owner = useOwner();
  const last = useRef(owner.purchaseConfirmation);
  // Keep the text in place while the native window fades out.
  if (owner.purchaseConfirmation) last.current = owner.purchaseConfirmation;
  const shown = last.current;
  return (
    <SuccessConfirmationModal
      testID="purchase-confirmation"
      visible={Boolean(owner.purchaseConfirmation)}
      title={shown?.title ?? ''}
      subtitle={shown?.subtitle}
      details={shown?.details ?? []}
      dismissOnBackdrop={false}
      onPrimary={owner.closePurchaseConfirmation}
    />
  );
}
