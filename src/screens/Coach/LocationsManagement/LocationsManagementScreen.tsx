/**
 * Mobile Locations Management screen.
 *
 * Role permissions:
 *   • super_admin (App Owner)       — Add & edit locations, toggle cross-location booking,
 *                                     assign/remove admins (`staff_locations`) & coaches (`coach_locations`).
 *   • owner       (Franchise Owner) — Toggle cross-location booking, assign/remove admins
 *                                     (`staff_locations`) & coaches (`coach_locations`).
 *   • admin       (Location Admin)  — View assigned locations, assign/remove coaches (`coach_locations`).
 *   • coach / parent                — Cannot access this screen.
 */

import {
  Building2,
  Edit3,
  Globe,
  Mail,
  MapPin,
  Phone,
  Plus,
  Shield,
  Users,
  X,
} from 'lucide-react-native';
import { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import type {
  CreateLocationInput,
  LocationRow,
  UpdateLocationInput,
} from '@/api/locations';
import { useToast } from '@/components/ui';
import { useAuth } from '@/hooks/useAuth';
import {
  useAssignAdminLocation,
  useAssignCoachLocation,
  useCoachLocationAssignments,
  useCreateLocation,
  useManagedLocations,
  useManagementCoaches,
  useRemoveAdminLocation,
  useRemoveCoachLocation,
  useStaffLocationAssignments,
  useSuperAdminTenants,
  useTenantAdminUsers,
  useTenantConfig,
  useToggleCrossLocationBooking,
  useUpdateLocation,
} from '@/hooks/useLocationManagement';
import { colors, fontFamilies, fontSizes, radius, spacing, tracking } from '@/theme';
import { errorMessage } from '@/utils/error';

import AssignmentPickerModal, {
  type AssignablePerson,
} from './components/AssignmentPickerModal';
import LocationFormModal from './components/LocationFormModal';

type PickerState =
  | { kind: 'coach'; location: LocationRow }
  | { kind: 'admin'; location: LocationRow }
  | null;

export default function LocationsManagementScreen() {
  const { rawAppRole, tenantId: jwtTenantId } = useAuth();
  const { showToast } = useToast();

  const isSuperAdmin = rawAppRole === 'super_admin';
  const isOwner = rawAppRole === 'owner';
  const isAdmin = rawAppRole === 'admin';
  const canManageCrossLocationAndAdmins = isOwner || isSuperAdmin;
  const canAccess = isAdmin || canManageCrossLocationAndAdmins;

  const {
    data: locations = [],
    isPending: locationsPending,
    isError: locationsError,
    error: locationsErrObj,
    refetch: refetchLocations,
  } = useManagedLocations();

  const { data: tenants = [] } = useSuperAdminTenants(isSuperAdmin);

  // Selected tenant for cross-location booking toggle (relevant when a
  // super_admin manages multiple tenants; owners always use their JWT tenantId).
  const [selectedConfigTenantId, setSelectedConfigTenantId] = useState<string | null>(
    null,
  );
  const effectiveConfigTenantId = useMemo(() => {
    if (!isSuperAdmin) return jwtTenantId;
    return (
      selectedConfigTenantId ??
      jwtTenantId ??
      locations[0]?.tenant_id ??
      tenants[0]?.id ??
      null
    );
  }, [isSuperAdmin, selectedConfigTenantId, jwtTenantId, locations, tenants]);

  const { data: tenantConfig, isPending: configPending } = useTenantConfig(
    canManageCrossLocationAndAdmins ? effectiveConfigTenantId : null,
  );
  const toggleCrossLocation = useToggleCrossLocationBooking();

  const locationIds = useMemo(() => locations.map((l) => l.id), [locations]);

  const { data: coaches = [], refetch: refetchCoaches } =
    useManagementCoaches(canAccess);
  const { data: coachAssignments = [], refetch: refetchCoachAssignments } =
    useCoachLocationAssignments(locationIds);

  const { data: adminUsers = [], refetch: refetchAdminUsers } =
    useTenantAdminUsers(
      isSuperAdmin ? null : jwtTenantId,
      canManageCrossLocationAndAdmins,
    );
  const { data: staffAssignments = [], refetch: refetchStaffAssignments } =
    useStaffLocationAssignments(locationIds, canManageCrossLocationAndAdmins);

  const assignCoach = useAssignCoachLocation();
  const removeCoach = useRemoveCoachLocation();
  const assignAdmin = useAssignAdminLocation();
  const removeAdmin = useRemoveAdminLocation();
  const createLoc = useCreateLocation();
  const updateLoc = useUpdateLocation();

  const [refreshing, setRefreshing] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [editingLocation, setEditingLocation] = useState<LocationRow | null>(null);
  const [picker, setPicker] = useState<PickerState>(null);
  const [busyAssignId, setBusyAssignId] = useState<string | null>(null);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await Promise.all([
        refetchLocations(),
        refetchCoaches(),
        refetchCoachAssignments(),
        ...(canManageCrossLocationAndAdmins
          ? [refetchAdminUsers(), refetchStaffAssignments()]
          : []),
      ]);
    } finally {
      setRefreshing(false);
    }
  }, [
    canManageCrossLocationAndAdmins,
    refetchAdminUsers,
    refetchCoachAssignments,
    refetchCoaches,
    refetchLocations,
    refetchStaffAssignments,
  ]);

  // Index coaches and admins for O(1) lookup per location card
  const coachById = useMemo(() => {
    const map = new Map<string, (typeof coaches)[number]>();
    for (const c of coaches) map.set(c.id, c);
    return map;
  }, [coaches]);

  const adminById = useMemo(() => {
    const map = new Map<string, (typeof adminUsers)[number]>();
    for (const a of adminUsers) map.set(a.user_id, a);
    return map;
  }, [adminUsers]);

  const coachesByLocation = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const row of coachAssignments) {
      const list = map.get(row.location_id) ?? [];
      list.push(row.coach_id);
      map.set(row.location_id, list);
    }
    return map;
  }, [coachAssignments]);

  const adminsByLocation = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const row of staffAssignments) {
      const list = map.get(row.location_id) ?? [];
      list.push(row.user_id);
      map.set(row.location_id, list);
    }
    return map;
  }, [staffAssignments]);

  const handleToggleCrossLocation = async (nextValue: boolean) => {
    if (!effectiveConfigTenantId) return;
    try {
      await toggleCrossLocation.mutateAsync({
        tenantId: effectiveConfigTenantId,
        allow: nextValue,
      });
      showToast(
        nextValue
          ? 'Cross-location booking enabled.'
          : 'Cross-location booking disabled.',
      );
    } catch (err) {
      Alert.alert('Update failed', errorMessage(err));
    }
  };

  const handleRemoveCoach = (
    location: LocationRow,
    coachId: string,
    coachLabel: string,
  ) => {
    Alert.alert(
      'Remove coach?',
      `Remove ${coachLabel} from ${location.name}?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove',
          style: 'destructive',
          onPress: async () => {
            try {
              await removeCoach.mutateAsync({
                coachId,
                locationId: location.id,
              });
              showToast(`Removed ${coachLabel} from ${location.name}.`);
            } catch (err) {
              Alert.alert('Remove failed', errorMessage(err));
            }
          },
        },
      ],
    );
  };

  const handleRemoveAdmin = (
    location: LocationRow,
    userId: string,
    adminLabel: string,
  ) => {
    Alert.alert(
      'Remove admin?',
      `Remove ${adminLabel} from ${location.name}?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove',
          style: 'destructive',
          onPress: async () => {
            try {
              await removeAdmin.mutateAsync({
                userId,
                locationId: location.id,
              });
              showToast(`Removed ${adminLabel} from ${location.name}.`);
            } catch (err) {
              Alert.alert('Remove failed', errorMessage(err));
            }
          },
        },
      ],
    );
  };

  const pickerCandidates: AssignablePerson[] = useMemo(() => {
    if (!picker) return [];
    if (picker.kind === 'coach') {
      const assignedSet = new Set(
        coachesByLocation.get(picker.location.id) ?? [],
      );
      return coaches
        .filter(
          (c) =>
            c.tenant_id === picker.location.tenant_id && !assignedSet.has(c.id),
        )
        .map((c) => ({
          id: c.id,
          label: [c.first_name, c.last_name].filter(Boolean).join(' ') || 'Coach',
          subtitle: c.specialty ?? null,
        }));
    }
    const assignedSet = new Set(adminsByLocation.get(picker.location.id) ?? []);
    return adminUsers
      .filter(
        (a) =>
          a.tenant_id === picker.location.tenant_id &&
          !assignedSet.has(a.user_id),
      )
      .map((a) => ({
        id: a.user_id,
        label: a.full_name || a.email || a.user_id.slice(0, 8),
        subtitle: a.full_name ? a.email : null,
      }));
  }, [picker, coaches, coachesByLocation, adminUsers, adminsByLocation]);

  const handlePickerSelect = async (personId: string) => {
    if (!picker) return;
    setBusyAssignId(personId);
    try {
      if (picker.kind === 'coach') {
        await assignCoach.mutateAsync({
          coachId: personId,
          locationId: picker.location.id,
        });
        showToast(`Coach assigned to ${picker.location.name}.`);
      } else {
        await assignAdmin.mutateAsync({
          userId: personId,
          tenantId: picker.location.tenant_id,
          locationId: picker.location.id,
        });
        showToast(`Admin assigned to ${picker.location.name}.`);
      }
      setPicker(null);
    } catch (err) {
      Alert.alert('Assignment failed', errorMessage(err));
    } finally {
      setBusyAssignId(null);
    }
  };

  const handleCreateLocation = async (input: CreateLocationInput) => {
    const created = await createLoc.mutateAsync(input);
    showToast(`Created ${created.name}.`);
  };

  const handleUpdateLocation = async (id: string, input: UpdateLocationInput) => {
    const updated = await updateLoc.mutateAsync({ id, input });
    showToast(`Updated ${updated.name}.`);
  };

  if (!canAccess) {
    return (
      <SafeAreaView style={styles.safe} edges={['bottom']}>
        <View style={styles.center}>
          <Text style={styles.emptyTitle}>Access Restricted</Text>
          <Text style={styles.emptySub}>
            Only owners, admins, and app owners can manage locations.
          </Text>
        </View>
      </SafeAreaView>
    );
  }

  const roleBadgeLabel = isSuperAdmin
    ? 'App Owner'
    : isOwner
      ? 'Franchise Owner'
      : 'Location Admin';

  return (
    <SafeAreaView style={styles.safe} edges={['bottom']}>
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={colors.gold}
            colors={[colors.gold]}
          />
        }
      >
        {/* Top bar: role badge + super_admin Add Location button */}
        <View style={styles.topBar}>
          <View style={styles.rolePill}>
            <Shield size={12} color={colors.gold} strokeWidth={2} />
            <Text style={styles.rolePillText}>{roleBadgeLabel}</Text>
          </View>
          {isSuperAdmin ? (
            <Pressable
              onPress={() => {
                setEditingLocation(null);
                setFormOpen(true);
              }}
              style={({ pressed }) => [
                styles.addLocBtn,
                pressed && styles.pressed,
              ]}
              accessibilityRole="button"
              accessibilityLabel="Add new location"
            >
              <Plus size={15} color={colors.darkest} strokeWidth={2.5} />
              <Text style={styles.addLocBtnText}>Add Location</Text>
            </Pressable>
          ) : null}
        </View>

        {/* Cross-location booking toggle (owners & super_admin only) */}
        {canManageCrossLocationAndAdmins && effectiveConfigTenantId ? (
          <View style={styles.card}>
            <View style={styles.cardHeaderRow}>
              <View style={styles.cardTitleRow}>
                <Globe size={16} color={colors.gold} strokeWidth={1.9} />
                <Text style={styles.cardSectionTitle}>
                  CROSS-LOCATION BOOKING
                </Text>
              </View>
            </View>

            {isSuperAdmin && tenants.length > 1 ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.tenantChips}
              >
                {tenants.map((t) => {
                  const active = t.id === effectiveConfigTenantId;
                  return (
                    <Pressable
                      key={t.id}
                      onPress={() => setSelectedConfigTenantId(t.id)}
                      style={[
                        styles.tenantChip,
                        active && styles.tenantChipActive,
                      ]}
                    >
                      <Text
                        style={[
                          styles.tenantChipText,
                          active && styles.tenantChipTextActive,
                        ]}
                      >
                        {t.name}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            ) : null}

            <View style={styles.toggleRow}>
              <View style={styles.toggleTextWrap}>
                <Text style={styles.toggleTitle}>
                  Allow cross-location booking
                </Text>
                <Text style={styles.toggleSub}>
                  Lets families book sessions at any active location in this
                  organization.
                </Text>
              </View>
              {configPending ? (
                <ActivityIndicator size="small" color={colors.gold} />
              ) : (
                <Switch
                  value={tenantConfig?.allow_cross_location_booking ?? false}
                  onValueChange={(v) => void handleToggleCrossLocation(v)}
                  disabled={toggleCrossLocation.isPending}
                  trackColor={{ false: colors.border, true: colors.gold }}
                  thumbColor={colors.textOnDark}
                  accessibilityLabel="Allow cross-location booking"
                />
              )}
            </View>
          </View>
        ) : null}

        {/* Locations list */}
        <Text style={styles.listHeading}>
          {isSuperAdmin
            ? `ALL LOCATIONS (${locations.length})`
            : `YOUR LOCATIONS (${locations.length})`}
        </Text>

        {locationsPending ? (
          <View style={styles.center}>
            <ActivityIndicator color={colors.gold} size="large" />
          </View>
        ) : locationsError ? (
          <View style={styles.center}>
            <Text style={styles.errorText}>
              {errorMessage(locationsErrObj)}
            </Text>
            <Pressable
              onPress={() => void refetchLocations()}
              style={styles.retryBtn}
            >
              <Text style={styles.retryText}>Retry</Text>
            </Pressable>
          </View>
        ) : locations.length === 0 ? (
          <View style={styles.emptyCard}>
            <Building2 size={28} color={colors.textMuted} strokeWidth={1.5} />
            <Text style={styles.emptyTitle}>No locations assigned</Text>
            <Text style={styles.emptySub}>
              {isSuperAdmin
                ? 'Tap "Add Location" above to provision a facility.'
                : 'Contact your franchise owner to be assigned to a location.'}
            </Text>
          </View>
        ) : (
          locations.map((loc) => {
            const assignedCoachIds = coachesByLocation.get(loc.id) ?? [];
            const assignedAdminIds = adminsByLocation.get(loc.id) ?? [];
            const cityStateZip = [
              [loc.city, loc.state].filter(Boolean).join(', '),
              loc.zip,
            ]
              .filter(Boolean)
              .join(' ');
            const fullAddress = [loc.address, cityStateZip]
              .filter(Boolean)
              .join(' · ');

            return (
              <View key={loc.id} style={styles.card}>
                {/* Location header */}
                <View style={styles.locHeader}>
                  <View style={styles.locTitleWrap}>
                    <View style={styles.locNameRow}>
                      <Text style={styles.locName}>{loc.name}</Text>
                      <View
                        style={[
                          styles.statusBadge,
                          loc.is_active
                            ? styles.statusActive
                            : styles.statusInactive,
                        ]}
                      >
                        <Text
                          style={[
                            styles.statusText,
                            loc.is_active
                              ? styles.statusTextActive
                              : styles.statusTextInactive,
                          ]}
                        >
                          {loc.is_active ? 'Active' : 'Inactive'}
                        </Text>
                      </View>
                    </View>
                    {fullAddress ? (
                      <View style={styles.metaRow}>
                        <MapPin size={12} color={colors.textMuted} />
                        <Text style={styles.metaText}>{fullAddress}</Text>
                      </View>
                    ) : null}
                    {loc.phone ? (
                      <View style={styles.metaRow}>
                        <Phone size={12} color={colors.textMuted} />
                        <Text style={styles.metaText}>{loc.phone}</Text>
                      </View>
                    ) : null}
                    {loc.email ? (
                      <View style={styles.metaRow}>
                        <Mail size={12} color={colors.textMuted} />
                        <Text style={styles.metaText}>{loc.email}</Text>
                      </View>
                    ) : null}
                    {loc.timezone ? (
                      <Text style={styles.tzText}>{loc.timezone}</Text>
                    ) : null}
                  </View>

                  {isSuperAdmin ? (
                    <Pressable
                      onPress={() => {
                        setEditingLocation(loc);
                        setFormOpen(true);
                      }}
                      style={({ pressed }) => [
                        styles.editBtn,
                        pressed && styles.pressed,
                      ]}
                      accessibilityRole="button"
                      accessibilityLabel={`Edit ${loc.name}`}
                    >
                      <Edit3 size={14} color={colors.gold} />
                      <Text style={styles.editBtnText}>Edit</Text>
                    </Pressable>
                  ) : null}
                </View>

                {/* Coaches section (owner, admin, super_admin) */}
                <View style={styles.subSection}>
                  <View style={styles.subHeader}>
                    <View style={styles.subTitleRow}>
                      <Users size={14} color={colors.gold} />
                      <Text style={styles.subTitle}>
                        COACHES ({assignedCoachIds.length})
                      </Text>
                    </View>
                    <Pressable
                      onPress={() => setPicker({ kind: 'coach', location: loc })}
                      style={styles.assignBtn}
                      accessibilityRole="button"
                      accessibilityLabel={`Assign coach to ${loc.name}`}
                    >
                      <Plus size={12} color={colors.gold} strokeWidth={2.3} />
                      <Text style={styles.assignBtnText}>Assign</Text>
                    </Pressable>
                  </View>

                  {assignedCoachIds.length === 0 ? (
                    <Text style={styles.noneText}>No coaches assigned yet.</Text>
                  ) : (
                    <View style={styles.chipWrap}>
                      {assignedCoachIds.map((cid) => {
                        const c = coachById.get(cid);
                        const label = c
                          ? [c.first_name, c.last_name]
                              .filter(Boolean)
                              .join(' ') || 'Coach'
                          : 'Coach';
                        return (
                          <View key={cid} style={styles.personChip}>
                            <Text style={styles.personChipText} numberOfLines={1}>
                              {label}
                            </Text>
                            <Pressable
                              onPress={() =>
                                handleRemoveCoach(loc, cid, label)
                              }
                              hitSlop={6}
                              accessibilityRole="button"
                              accessibilityLabel={`Remove ${label} from ${loc.name}`}
                            >
                              <X size={13} color={colors.textMuted} />
                            </Pressable>
                          </View>
                        );
                      })}
                    </View>
                  )}
                </View>

                {/* Admins section (owner & super_admin only) */}
                {canManageCrossLocationAndAdmins ? (
                  <View style={styles.subSection}>
                    <View style={styles.subHeader}>
                      <View style={styles.subTitleRow}>
                        <Shield size={14} color={colors.gold} />
                        <Text style={styles.subTitle}>
                          ADMINS ({assignedAdminIds.length})
                        </Text>
                      </View>
                      <Pressable
                        onPress={() =>
                          setPicker({ kind: 'admin', location: loc })
                        }
                        style={styles.assignBtn}
                        accessibilityRole="button"
                        accessibilityLabel={`Assign admin to ${loc.name}`}
                      >
                        <Plus size={12} color={colors.gold} strokeWidth={2.3} />
                        <Text style={styles.assignBtnText}>Assign</Text>
                      </Pressable>
                    </View>

                    {assignedAdminIds.length === 0 ? (
                      <Text style={styles.noneText}>
                        No admins assigned yet.
                      </Text>
                    ) : (
                      <View style={styles.chipWrap}>
                        {assignedAdminIds.map((uid) => {
                          const a = adminById.get(uid);
                          const label =
                            a?.full_name || a?.email || uid.slice(0, 8);
                          return (
                            <View key={uid} style={styles.personChip}>
                              <Text
                                style={styles.personChipText}
                                numberOfLines={1}
                              >
                                {label}
                              </Text>
                              <Pressable
                                onPress={() =>
                                  handleRemoveAdmin(loc, uid, label)
                                }
                                hitSlop={6}
                                accessibilityRole="button"
                                accessibilityLabel={`Remove ${label} from ${loc.name}`}
                              >
                                <X size={13} color={colors.textMuted} />
                              </Pressable>
                            </View>
                          );
                        })}
                      </View>
                    )}
                  </View>
                ) : null}
              </View>
            );
          })
        )}
      </ScrollView>

      {/* Super-admin-only Add/Edit Location modal */}
      {isSuperAdmin ? (
        <LocationFormModal
          visible={formOpen}
          location={editingLocation}
          tenants={tenants}
          defaultTenantId={effectiveConfigTenantId}
          saving={createLoc.isPending || updateLoc.isPending}
          onClose={() => setFormOpen(false)}
          onCreate={handleCreateLocation}
          onUpdate={handleUpdateLocation}
        />
      ) : null}

      {/* Coach / Admin assignment picker modal */}
      <AssignmentPickerModal
        visible={!!picker}
        title={picker?.kind === 'admin' ? 'Assign Admin' : 'Assign Coach'}
        subtitle={picker ? picker.location.name : ''}
        emptyText={
          picker?.kind === 'admin'
            ? 'All eligible admins are already assigned to this location.'
            : 'All active coaches are already assigned to this location.'
        }
        candidates={pickerCandidates}
        busyId={busyAssignId}
        onSelect={(id) => void handlePickerSelect(id)}
        onClose={() => setPicker(null)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.darkest },
  scroll: { flex: 1 },
  content: {
    paddingHorizontal: spacing['3xl'],
    paddingTop: spacing['2xl'],
    paddingBottom: spacing['5xl'],
    gap: spacing['2xl'],
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  rolePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.lg,
    paddingVertical: 6,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.darker,
  },
  rolePillText: {
    color: colors.gold,
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.xs,
    textTransform: 'uppercase',
    letterSpacing: tracking.wide,
  },
  addLocBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.gold,
    paddingHorizontal: spacing.lg,
    paddingVertical: 8,
    borderRadius: radius.md,
  },
  addLocBtnText: {
    color: colors.darkest,
    fontFamily: fontFamilies.interBold,
    fontSize: fontSizes.sm,
  },
  pressed: { opacity: 0.75 },
  card: {
    backgroundColor: colors.darker,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing['2xl'],
    gap: spacing.lg,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  cardTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  cardSectionTitle: {
    color: colors.gold,
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.sm,
    letterSpacing: tracking.wide,
  },
  tenantChips: {
    gap: spacing.sm,
  },
  tenantChip: {
    paddingHorizontal: spacing.lg,
    paddingVertical: 6,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.darkest,
  },
  tenantChipActive: {
    borderColor: colors.gold,
    backgroundColor: 'rgba(212, 175, 55, 0.14)',
  },
  tenantChipText: {
    color: colors.textLight,
    fontFamily: fontFamilies.interMedium,
    fontSize: fontSizes.xs,
  },
  tenantChipTextActive: {
    color: colors.gold,
    fontFamily: fontFamilies.interBold,
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.lg,
  },
  toggleTextWrap: { flex: 1 },
  toggleTitle: {
    color: colors.textOnDark,
    fontFamily: fontFamilies.interBold,
    fontSize: fontSizes.base,
  },
  toggleSub: {
    color: colors.textMuted,
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.xs,
    marginTop: 2,
  },
  listHeading: {
    color: colors.textMuted,
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.xs,
    letterSpacing: tracking.wider,
  },
  locHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  locTitleWrap: { flex: 1, gap: 4 },
  locNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  locName: {
    color: colors.textOnDark,
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.xl,
  },
  statusBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: radius.full,
    borderWidth: 1,
  },
  statusActive: {
    borderColor: '#065f46',
    backgroundColor: 'rgba(52, 211, 153, 0.12)',
  },
  statusInactive: {
    borderColor: colors.border,
    backgroundColor: colors.darkest,
  },
  statusText: {
    fontFamily: fontFamilies.oswaldBold,
    fontSize: 10,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  statusTextActive: { color: '#34D399' },
  statusTextInactive: { color: colors.textMuted },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  metaText: {
    color: colors.textLight,
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.xs,
    flex: 1,
  },
  tzText: {
    color: colors.textMuted,
    fontFamily: fontFamilies.interRegular,
    fontSize: 11,
  },
  editBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: spacing.md,
    paddingVertical: 7,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.gold,
    backgroundColor: 'rgba(212, 175, 55, 0.10)',
  },
  editBtnText: {
    color: colors.gold,
    fontFamily: fontFamilies.interBold,
    fontSize: fontSizes.xs,
  },
  subSection: {
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingTop: spacing.lg,
    gap: spacing.sm,
  },
  subHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  subTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  subTitle: {
    color: colors.gold,
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.xs,
    letterSpacing: tracking.wide,
  },
  assignBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: spacing.md,
    paddingVertical: 5,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: colors.gold,
    backgroundColor: 'rgba(212, 175, 55, 0.10)',
  },
  assignBtnText: {
    color: colors.gold,
    fontFamily: fontFamilies.interBold,
    fontSize: fontSizes.xs,
  },
  noneText: {
    color: colors.textMuted,
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.xs,
    fontStyle: 'italic',
  },
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  personChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.darkest,
    maxWidth: '100%',
  },
  personChipText: {
    color: colors.textOnDark,
    fontFamily: fontFamilies.interMedium,
    fontSize: fontSizes.xs,
    flexShrink: 1,
  },
  center: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing['5xl'],
    gap: spacing.lg,
  },
  emptyCard: {
    backgroundColor: colors.darker,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing['4xl'],
    alignItems: 'center',
    gap: spacing.sm,
  },
  emptyTitle: {
    color: colors.textOnDark,
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.lg,
  },
  emptySub: {
    color: colors.textMuted,
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.sm,
    textAlign: 'center',
  },
  errorText: {
    color: '#F87171',
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.sm,
    textAlign: 'center',
  },
  retryBtn: {
    paddingHorizontal: spacing['3xl'],
    paddingVertical: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.gold,
  },
  retryText: {
    color: colors.gold,
    fontFamily: fontFamilies.interBold,
    fontSize: fontSizes.sm,
    textTransform: 'uppercase',
  },
});
