import { useMemo } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';

import {
  CARD_CVC_MAX_LENGTH,
  CARD_EXP_MAX_LENGTH,
  cardNumberMaxLength,
  formatCardExp,
  formatCardNumber,
  formatCvc,
} from '@/owner/money';
import { type OwnerPalette } from '@/theme/ownerBright';
import { useOwnerPalette } from '@/theme/ownerTheme';
import { fontFamilies } from '@/theme';

export function CardFields({
  pan,
  exp,
  cvc,
  onPan,
  onExp,
  onCvc,
  panTestID,
  expTestID,
  cvcTestID,
}: {
  pan: string;
  exp: string;
  cvc: string;
  onPan: (value: string) => void;
  onExp: (value: string) => void;
  onCvc: (value: string) => void;
  panTestID: string;
  expTestID: string;
  cvcTestID: string;
}) {
  const palette = useOwnerPalette();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  return (
    <View>
      <Text style={styles.fieldLabel}>Card number</Text>
      <TextInput
        testID={panTestID}
        value={pan}
        onChangeText={(value) => onPan(formatCardNumber(value))}
        keyboardType="number-pad"
        placeholder="4242 4242 4242 4242"
        placeholderTextColor={palette.muted}
        maxLength={cardNumberMaxLength(pan || '4242')}
        autoCorrect={false}
        autoCapitalize="none"
        style={styles.input}
      />
      <View style={styles.pair}>
        <View style={styles.flex}>
          <Text style={styles.fieldLabel}>Expiry</Text>
          <TextInput
            testID={expTestID}
            value={exp}
            onChangeText={(value) => onExp(formatCardExp(value))}
            keyboardType="number-pad"
            placeholder="MM / YY"
            placeholderTextColor={palette.muted}
            maxLength={CARD_EXP_MAX_LENGTH}
            style={styles.input}
          />
        </View>
        <View style={styles.flex}>
          <Text style={styles.fieldLabel}>CVC</Text>
          <TextInput
            testID={cvcTestID}
            value={cvc}
            onChangeText={(value) => onCvc(formatCvc(value))}
            keyboardType="number-pad"
            placeholder="123"
            placeholderTextColor={palette.muted}
            maxLength={CARD_CVC_MAX_LENGTH}
            style={styles.input}
          />
        </View>
      </View>
    </View>
  );
}

function makeStyles(palette: OwnerPalette) {
  return StyleSheet.create({
    fieldLabel: { marginTop: 10, marginBottom: 6, fontFamily: fontFamilies.interSemiBold, fontSize: 13, color: palette.secondary },
    input: {
      minHeight: 48,
      borderRadius: 14,
      backgroundColor: palette.canvas,
      paddingHorizontal: 12,
      fontFamily: fontFamilies.interSemiBold,
      fontSize: 16,
      color: palette.ink,
    },
    pair: { flexDirection: 'row', gap: 8 },
    flex: { flex: 1 },
  });
}
