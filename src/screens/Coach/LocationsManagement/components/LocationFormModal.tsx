/**
 * Add / Edit Location modal — rendered exclusively for app owners (`super_admin`).
 */

import { X } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Keyboard,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type {
  CreateLocationInput,
  LocationRow,
  TenantSummary,
  UpdateLocationInput,
} from '@/api/locations';
import { useKeyboardHeight } from '@/hooks/useKeyboardHeight';
import { colors, fontFamilies, fontSizes, radius, spacing, tracking } from '@/theme';
import { computeSheetKeyboardLayout } from '@/utils/sheetKeyboard';

const COMMON_TIMEZONES = [
  { label: 'Eastern', value: 'America/New_York' },
  { label: 'Central', value: 'America/Chicago' },
  { label: 'Mountain', value: 'America/Denver' },
  { label: 'Pacific', value: 'America/Los_Angeles' },
];

type Props = {
  visible: boolean;
  /** When provided, edits this location; when null, creates a new location. */
  location: LocationRow | null;
  tenants: TenantSummary[];
  defaultTenantId: string | null;
  saving: boolean;
  onClose: () => void;
  onCreate: (input: CreateLocationInput) => Promise<void>;
  onUpdate: (id: string, input: UpdateLocationInput) => Promise<void>;
};

export default function LocationFormModal({
  visible,
  location,
  tenants,
  defaultTenantId,
  saving,
  onClose,
  onCreate,
  onUpdate,
}: Props) {
  const isEdit = !!location;

  const [tenantId, setTenantId] = useState<string>('');
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [city, setCity] = useState('');
  const [stateCode, setStateCode] = useState('');
  const [zip, setZip] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [timezone, setTimezone] = useState('America/New_York');
  const [isActive, setIsActive] = useState(true);
  const [formError, setFormError] = useState('');
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const keyboardHeight = useKeyboardHeight(visible);
  const layout = computeSheetKeyboardLayout({
    windowHeight: height,
    insetTop: insets.top,
    insetBottom: insets.bottom,
    keyboardHeight,
    maxHeightRatio: 0.9,
    baseBottomPadding: spacing['4xl'],
    keyboardBottomPadding: spacing.lg,
  });

  const handleClose = () => {
    Keyboard.dismiss();
    onClose();
  };

  useEffect(() => {
    if (!visible) return;
    setFormError('');
    if (location) {
      setTenantId(location.tenant_id);
      setName(location.name ?? '');
      setAddress(location.address ?? '');
      setCity(location.city ?? '');
      setStateCode(location.state ?? '');
      setZip(location.zip ?? '');
      setPhone(location.phone ?? '');
      setEmail(location.email ?? '');
      setTimezone(location.timezone || 'America/New_York');
      setIsActive(location.is_active);
    } else {
      setTenantId(defaultTenantId ?? tenants[0]?.id ?? '');
      setName('');
      setAddress('');
      setCity('');
      setStateCode('');
      setZip('');
      setPhone('');
      setEmail('');
      setTimezone('America/New_York');
      setIsActive(true);
    }
  }, [visible, location, defaultTenantId, tenants]);

  const handleSubmit = async () => {
    const trimmedName = name.trim();
    if (!trimmedName) {
      setFormError('Location name is required.');
      return;
    }
    if (!isEdit && !tenantId) {
      setFormError('Select an organization for this location.');
      return;
    }
    setFormError('');
    try {
      if (isEdit && location) {
        await onUpdate(location.id, {
          name: trimmedName,
          address: address.trim() || null,
          city: city.trim() || null,
          state: stateCode.trim() || null,
          zip: zip.trim() || null,
          phone: phone.trim() || null,
          email: email.trim() || null,
          timezone: timezone.trim() || 'America/New_York',
          is_active: isActive,
        });
      } else {
        await onCreate({
          tenant_id: tenantId,
          name: trimmedName,
          address: address.trim() || null,
          city: city.trim() || null,
          state: stateCode.trim() || null,
          zip: zip.trim() || null,
          phone: phone.trim() || null,
          email: email.trim() || null,
          timezone: timezone.trim() || 'America/New_York',
          is_active: isActive,
        });
      }
      onClose();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save location.');
    }
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={handleClose}
    >
      <View
        style={[styles.backdrop, { paddingBottom: layout.backdropPaddingBottom }]}
      >
        <View style={[styles.sheet, { maxHeight: layout.sheetMaxHeight }]}>
          <View style={styles.header}>
            <Text style={styles.title}>
              {isEdit ? 'EDIT LOCATION' : 'ADD LOCATION'}
            </Text>
            <Pressable
              onPress={handleClose}
              disabled={saving}
              style={styles.closeBtn}
              accessibilityRole="button"
              accessibilityLabel="Close location form"
            >
              <X size={20} color={colors.textLight} />
            </Pressable>
          </View>

          <ScrollView
            style={styles.scroll}
            contentContainerStyle={styles.form}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            {!isEdit && tenants.length > 1 ? (
              <View style={styles.field}>
                <Text style={styles.label}>ORGANIZATION</Text>
                <View style={styles.chipRow}>
                  {tenants.map((t) => {
                    const selected = t.id === tenantId;
                    return (
                      <Pressable
                        key={t.id}
                        onPress={() => setTenantId(t.id)}
                        style={[styles.chip, selected && styles.chipActive]}
                        accessibilityRole="radio"
                        accessibilityState={{ checked: selected }}
                      >
                        <Text
                          style={[
                            styles.chipText,
                            selected && styles.chipTextActive,
                          ]}
                        >
                          {t.name}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            ) : null}

            <View style={styles.field}>
              <Text style={styles.label}>LOCATION NAME *</Text>
              <TextInput
                value={name}
                onChangeText={setName}
                placeholder="e.g. Clearwater Facility"
                placeholderTextColor={colors.textMuted}
                style={styles.input}
                editable={!saving}
              />
            </View>

            <View style={styles.field}>
              <Text style={styles.label}>STREET ADDRESS</Text>
              <TextInput
                value={address}
                onChangeText={setAddress}
                placeholder="123 Main St"
                placeholderTextColor={colors.textMuted}
                style={styles.input}
                editable={!saving}
              />
            </View>

            <View style={styles.row}>
              <View style={[styles.field, styles.flex2]}>
                <Text style={styles.label}>CITY</Text>
                <TextInput
                  value={city}
                  onChangeText={setCity}
                  placeholder="Clearwater"
                  placeholderTextColor={colors.textMuted}
                  style={styles.input}
                  editable={!saving}
                />
              </View>
              <View style={[styles.field, styles.flex1]}>
                <Text style={styles.label}>STATE</Text>
                <TextInput
                  value={stateCode}
                  onChangeText={setStateCode}
                  placeholder="FL"
                  placeholderTextColor={colors.textMuted}
                  style={styles.input}
                  autoCapitalize="characters"
                  maxLength={10}
                  editable={!saving}
                />
              </View>
              <View style={[styles.field, styles.flex1]}>
                <Text style={styles.label}>ZIP</Text>
                <TextInput
                  value={zip}
                  onChangeText={setZip}
                  placeholder="33755"
                  placeholderTextColor={colors.textMuted}
                  style={styles.input}
                  keyboardType="numbers-and-punctuation"
                  maxLength={12}
                  editable={!saving}
                />
              </View>
            </View>

            <View style={styles.row}>
              <View style={[styles.field, styles.flex1]}>
                <Text style={styles.label}>PHONE</Text>
                <TextInput
                  value={phone}
                  onChangeText={setPhone}
                  placeholder="(555) 123-4567"
                  placeholderTextColor={colors.textMuted}
                  style={styles.input}
                  keyboardType="phone-pad"
                  editable={!saving}
                />
              </View>
              <View style={[styles.field, styles.flex1]}>
                <Text style={styles.label}>CONTACT EMAIL</Text>
                <TextInput
                  value={email}
                  onChangeText={setEmail}
                  placeholder="info@facility.com"
                  placeholderTextColor={colors.textMuted}
                  style={styles.input}
                  keyboardType="email-address"
                  autoCapitalize="none"
                  autoCorrect={false}
                  editable={!saving}
                />
              </View>
            </View>

            <View style={styles.field}>
              <Text style={styles.label}>TIMEZONE</Text>
              <View style={styles.chipRow}>
                {COMMON_TIMEZONES.map((tz) => {
                  const selected = timezone === tz.value;
                  return (
                    <Pressable
                      key={tz.value}
                      onPress={() => setTimezone(tz.value)}
                      style={[styles.chip, selected && styles.chipActive]}
                    >
                      <Text
                        style={[
                          styles.chipText,
                          selected && styles.chipTextActive,
                        ]}
                      >
                        {tz.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              <TextInput
                value={timezone}
                onChangeText={setTimezone}
                placeholder="America/New_York"
                placeholderTextColor={colors.textMuted}
                style={[styles.input, { marginTop: spacing.sm }]}
                autoCapitalize="none"
                autoCorrect={false}
                editable={!saving}
              />
            </View>

            <View style={styles.switchRow}>
              <View style={styles.switchText}>
                <Text style={styles.switchTitle}>Active Location</Text>
                <Text style={styles.switchSub}>
                  Inactive locations are hidden from staff switchers and booking.
                </Text>
              </View>
              <Switch
                value={isActive}
                onValueChange={setIsActive}
                disabled={saving}
                trackColor={{ false: colors.border, true: colors.gold }}
                thumbColor={colors.textOnDark}
              />
            </View>

            {formError ? (
              <Text accessibilityRole="alert" style={styles.errorText}>
                {formError}
              </Text>
            ) : null}
          </ScrollView>

          <View style={[styles.footer, { paddingBottom: layout.sheetPaddingBottom }]}>
            <Pressable
              onPress={handleClose}
              disabled={saving}
              style={styles.cancelBtn}
              accessibilityRole="button"
            >
              <Text style={styles.cancelText}>Cancel</Text>
            </Pressable>
            <Pressable
              onPress={() => void handleSubmit()}
              disabled={saving}
              style={[styles.saveBtn, saving && styles.saveBtnDisabled]}
              accessibilityRole="button"
            >
              {saving ? (
                <ActivityIndicator size="small" color={colors.darkest} />
              ) : (
                <Text style={styles.saveText}>
                  {isEdit ? 'Save Changes' : 'Create Location'}
                </Text>
              )}
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.78)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: colors.darker,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    borderTopWidth: 1,
    borderColor: colors.border,
    maxHeight: '90%',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing['3xl'],
    paddingTop: spacing['2xl'],
    paddingBottom: spacing.lg,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  title: {
    color: colors.gold,
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.xl,
    letterSpacing: tracking.wide,
  },
  closeBtn: { padding: spacing.xs },
  scroll: { flexGrow: 0 },
  form: {
    paddingHorizontal: spacing['3xl'],
    paddingVertical: spacing['2xl'],
    gap: spacing.lg,
  },
  field: { gap: spacing.xs },
  label: {
    color: colors.gold,
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.xs,
    letterSpacing: tracking.wide,
  },
  input: {
    backgroundColor: colors.darkest,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    color: colors.textOnDark,
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.base,
  },
  row: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  flex1: { flex: 1 },
  flex2: { flex: 2 },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
    marginTop: 2,
  },
  chip: {
    paddingHorizontal: spacing.lg,
    paddingVertical: 6,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.darkest,
  },
  chipActive: {
    borderColor: colors.gold,
    backgroundColor: 'rgba(212, 175, 55, 0.14)',
  },
  chipText: {
    color: colors.textLight,
    fontFamily: fontFamilies.interMedium,
    fontSize: fontSizes.xs,
  },
  chipTextActive: {
    color: colors.gold,
    fontFamily: fontFamilies.interBold,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.lg,
    paddingVertical: spacing.md,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  switchText: { flex: 1 },
  switchTitle: {
    color: colors.textOnDark,
    fontFamily: fontFamilies.interBold,
    fontSize: fontSizes.base,
  },
  switchSub: {
    color: colors.textMuted,
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.xs,
    marginTop: 2,
  },
  errorText: {
    color: '#F87171',
    fontFamily: fontFamilies.interMedium,
    fontSize: fontSizes.sm,
  },
  footer: {
    flexDirection: 'row',
    gap: spacing.md,
    paddingHorizontal: spacing['3xl'],
    paddingTop: spacing.lg,
    paddingBottom: spacing['4xl'],
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  cancelBtn: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing.lg,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.darkest,
  },
  cancelText: {
    color: colors.textLight,
    fontFamily: fontFamilies.interBold,
    fontSize: fontSizes.base,
  },
  saveBtn: {
    flex: 2,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing.lg,
    borderRadius: radius.md,
    backgroundColor: colors.gold,
  },
  saveBtnDisabled: {
    opacity: 0.6,
  },
  saveText: {
    color: colors.darkest,
    fontFamily: fontFamilies.interBold,
    fontSize: fontSizes.base,
  },
});
