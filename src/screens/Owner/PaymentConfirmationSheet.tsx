import { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { receiptCardLabel, receiptDate, receiptEmailStatus } from '@/owner/enrollReceipt';
import { moneyExact } from '@/owner/money';
import type { SignupForm } from '@/owner/types';
import { useOwnerPalette } from '@/theme/ownerTheme';
import { fontFamilies } from '@/theme';

import { Sheet } from './chrome';
import { PrimaryButton, QuietButton } from './moneyUi';

export function PaymentConfirmationSheet({
  confirmation,
  onBook,
  onEnrollAnother,
  onClose,
}: {
  confirmation: SignupForm['confirmation'];
  onBook: () => void;
  onEnrollAnother: () => void;
  onClose: () => void;
}) {
  const palette = useOwnerPalette();
  const styles = useMemo(() => StyleSheet.create({
    headline: { fontFamily: fontFamilies.interBold, fontSize: 20, color: palette.success },
    lead: { fontFamily: fontFamilies.interMedium, fontSize: 14, color: palette.secondary, marginTop: 4, marginBottom: 8 },
    row: { flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingVertical: 9, borderTopWidth: 1, borderTopColor: palette.hairline },
    label: { fontFamily: fontFamilies.interMedium, fontSize: 14, color: palette.secondary },
    value: { flex: 1, textAlign: 'right', fontFamily: fontFamilies.interSemiBold, fontSize: 14, color: palette.ink },
    actions: { gap: 8, marginTop: 14 },
  }), [palette]);

  const rows: Array<[string, string, string]> = confirmation ? [
    ['amount', 'Amount charged', moneyExact(confirmation.amount_cents)],
    ...(confirmation.tax_cents > 0 ? [['tax', 'Includes tax', moneyExact(confirmation.tax_cents)] as [string, string, string]] : []),
    ['card', 'Card', receiptCardLabel(confirmation) ?? 'Card'],
    ['plan', 'Membership', confirmation.plan_name],
    ['next-billing', 'Next billing', confirmation.plan_type === 'otc'
      ? 'One-time payment'
      : confirmation.next_billing_at ? receiptDate(confirmation.next_billing_at) : 'Monthly'],
    ['receipt-id', 'Receipt', confirmation.receipt_id],
    ['email', 'Email receipt', receiptEmailStatus(confirmation)],
  ] : [];

  return (
    <Sheet testID="payment-confirmation" visible={Boolean(confirmation)} title="Payment confirmation" onClose={onClose}>
      {confirmation ? (
        <>
          <Text testID="payment-confirmation-headline" style={styles.headline}>Payment successful</Text>
          <Text style={styles.lead}>
            The card was charged and {confirmation.memberName}’s member profile was created.
          </Text>
          {rows.map(([key, label, value]) => (
            <View key={key} style={styles.row}>
              <Text style={styles.label}>{label}</Text>
              <Text testID={`payment-confirmation-${key}`} style={styles.value}>{value}</Text>
            </View>
          ))}
          <View style={styles.actions}>
            <PrimaryButton testID="payment-confirmation-book" label="Book first session" onPress={onBook} />
            <QuietButton testID="payment-confirmation-another" label="Enroll another member" onPress={onEnrollAnother} />
          </View>
        </>
      ) : null}
    </Sheet>
  );
}
