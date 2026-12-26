-- Catalog snapshot for isolated parity and rollback, never a standalone migration.
CREATE POLICY "achievements_select_all" ON public."achievements" FOR SELECT TO authenticated USING (true);
CREATE POLICY "announcements_family_read" ON public."announcements" FOR SELECT TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND (is_published = true) AND (published_at <= now()) AND ((expires_at IS NULL) OR (expires_at > now())) AND ((location_id IS NULL) OR (EXISTS ( SELECT 1
   FROM families f
  WHERE ((f.parent_user_id = auth.uid()) AND (f.tenant_id = announcements.tenant_id) AND (f.primary_location_id = announcements.location_id)))))));
CREATE POLICY "announcements_staff_delete" ON public."announcements" FOR DELETE TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND (COALESCE((auth.jwt() ->> 'app_role'::text), ''::text) = ANY (ARRAY['owner'::text, 'admin'::text, 'super_admin'::text])) AND ((location_id IS NULL) OR can_manage_booking_location(tenant_id, location_id))));
CREATE POLICY "announcements_staff_insert" ON public."announcements" FOR INSERT TO authenticated WITH CHECK (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND (COALESCE((auth.jwt() ->> 'app_role'::text), ''::text) = ANY (ARRAY['owner'::text, 'admin'::text, 'super_admin'::text])) AND ((location_id IS NULL) OR can_manage_booking_location(tenant_id, location_id)) AND (created_by = auth.uid()) AND (updated_by = auth.uid())));
CREATE POLICY "announcements_staff_read" ON public."announcements" FOR SELECT TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND (COALESCE((auth.jwt() ->> 'app_role'::text), ''::text) = ANY (ARRAY['owner'::text, 'admin'::text, 'coach'::text, 'super_admin'::text])) AND ((location_id IS NULL) OR can_manage_booking_location(tenant_id, location_id))));
CREATE POLICY "announcements_staff_update" ON public."announcements" FOR UPDATE TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND (COALESCE((auth.jwt() ->> 'app_role'::text), ''::text) = ANY (ARRAY['owner'::text, 'admin'::text, 'super_admin'::text])) AND ((location_id IS NULL) OR can_manage_booking_location(tenant_id, location_id)))) WITH CHECK (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND (COALESCE((auth.jwt() ->> 'app_role'::text), ''::text) = ANY (ARRAY['owner'::text, 'admin'::text, 'super_admin'::text])) AND ((location_id IS NULL) OR can_manage_booking_location(tenant_id, location_id)) AND (updated_by = auth.uid())));
CREATE POLICY "assignments_insert_own_coach" ON public."assignments" FOR INSERT TO authenticated WITH CHECK (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND (coach_user_id = auth.uid()) AND ((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['coach'::text, 'admin'::text, 'owner'::text, 'super_admin'::text])) AND (EXISTS ( SELECT 1
   FROM (kids k
     JOIN families f ON ((f.id = k.family_id)))
  WHERE ((k.id = assignments.kid_id) AND (f.id = assignments.family_id) AND (f.tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid)))) AND ((drill_video_id IS NULL) OR _video_in_tenant(drill_video_id, ((auth.jwt() ->> 'tenant_id'::text))::uuid))));
CREATE POLICY "assignments_owner_select" ON public."assignments" FOR SELECT TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = 'owner'::text)));
CREATE POLICY "assignments_select_coach" ON public."assignments" FOR SELECT TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = 'coach'::text)));
CREATE POLICY "assignments_select_own_family" ON public."assignments" FOR SELECT TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND (EXISTS ( SELECT 1
   FROM families f
  WHERE ((f.id = assignments.family_id) AND (f.parent_user_id = auth.uid()) AND (f.tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid))))));
CREATE POLICY "billing_adjustments_owner_select" ON public."billing_adjustments" FOR SELECT TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = 'owner'::text)));
CREATE POLICY "billing_adjustments_parent_select" ON public."billing_adjustments" FOR SELECT TO authenticated USING ((((auth.jwt() ->> 'app_role'::text) = 'parent'::text) AND (payment_event_id IN ( SELECT pe.id
   FROM (payment_events pe
     JOIN families f ON ((f.id = pe.family_id)))
  WHERE (f.parent_user_id = auth.uid())))));
CREATE POLICY "billing_adjustments_service_all" ON public."billing_adjustments" FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "billing_provider_inputs_service_all" ON public."billing_provider_inputs" FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "instructor_history_staff_read" ON public."booking_instructor_history" FOR SELECT TO authenticated USING (can_manage_booking_location(tenant_id, location_id));
CREATE POLICY "series_staff_read" ON public."booking_series" FOR SELECT TO authenticated USING (can_manage_booking_location(tenant_id, location_id));
CREATE POLICY "occurrences_staff_read" ON public."booking_series_occurrences" FOR SELECT TO authenticated USING (can_manage_booking_location(tenant_id, location_id));
CREATE POLICY "bw_select_admin" ON public."booking_waitlist" FOR SELECT TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['admin'::text, 'super_admin'::text, 'coach'::text]))));
CREATE POLICY "bw_select_own_family" ON public."booking_waitlist" FOR SELECT TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND (family_id IN ( SELECT families.id
   FROM families
  WHERE (families.parent_user_id = auth.uid())))));
CREATE POLICY "bookings_admin_select_staff_locations" ON public."bookings" FOR SELECT TO authenticated USING ((((auth.jwt() ->> 'app_role'::text) = 'admin'::text) AND (tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND (location_id IN ( SELECT sl.location_id
   FROM staff_locations sl
  WHERE (sl.user_id = auth.uid())))));
CREATE POLICY "bookings_admin_update_staff_locations" ON public."bookings" FOR UPDATE TO authenticated USING ((((auth.jwt() ->> 'app_role'::text) = 'admin'::text) AND (tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND (location_id IN ( SELECT sl.location_id
   FROM staff_locations sl
  WHERE (sl.user_id = auth.uid()))))) WITH CHECK ((((auth.jwt() ->> 'app_role'::text) = 'admin'::text) AND (tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND (location_id IN ( SELECT sl.location_id
   FROM staff_locations sl
  WHERE (sl.user_id = auth.uid())))));
CREATE POLICY "bookings_coach_update_own" ON public."bookings" FOR UPDATE TO authenticated USING ((((auth.jwt() ->> 'app_role'::text) = 'coach'::text) AND (tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND (coach_id IN ( SELECT coaches.id
   FROM coaches
  WHERE (coaches.user_id = auth.uid()))))) WITH CHECK ((((auth.jwt() ->> 'app_role'::text) = 'coach'::text) AND (tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND (coach_id IN ( SELECT coaches.id
   FROM coaches
  WHERE (coaches.user_id = auth.uid())))));
CREATE POLICY "bookings_delete_own_family" ON public."bookings" FOR DELETE TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND (kid_id IN ( SELECT k.id
   FROM (kids k
     JOIN families f ON ((f.id = k.family_id)))
  WHERE (f.parent_user_id = auth.uid())))));
CREATE POLICY "bookings_insert_own_family" ON public."bookings" FOR INSERT TO authenticated WITH CHECK (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND (kid_id IN ( SELECT k.id
   FROM (kids k
     JOIN families f ON ((f.id = k.family_id)))
  WHERE (f.parent_user_id = auth.uid()))) AND (EXISTS ( SELECT 1
   FROM coaches c
  WHERE ((c.id = bookings.coach_id) AND (c.tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid)))) AND (EXISTS ( SELECT 1
   FROM locations l
  WHERE ((l.id = bookings.location_id) AND (l.tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid)))) AND (EXISTS ( SELECT 1
   FROM session_types st
  WHERE ((st.id = bookings.session_type_id) AND (st.tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid))))));
CREATE POLICY "bookings_owner_select" ON public."bookings" FOR SELECT TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = 'owner'::text)));
CREATE POLICY "bookings_owner_update" ON public."bookings" FOR UPDATE TO authenticated USING ((((auth.jwt() ->> 'app_role'::text) = 'owner'::text) AND (tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid))) WITH CHECK ((((auth.jwt() ->> 'app_role'::text) = 'owner'::text) AND (tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid)));
CREATE POLICY "bookings_select_coach" ON public."bookings" FOR SELECT TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = 'coach'::text) AND (coach_id IN ( SELECT coaches.id
   FROM coaches
  WHERE (coaches.user_id = auth.uid())))));
CREATE POLICY "bookings_select_own_family" ON public."bookings" FOR SELECT TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND (kid_id IN ( SELECT k.id
   FROM (kids k
     JOIN families f ON ((f.id = k.family_id)))
  WHERE (f.parent_user_id = auth.uid())))));
CREATE POLICY "bookings_select_staff_coach" ON public."bookings" FOR SELECT TO authenticated USING ((((auth.jwt() ->> 'app_role'::text) = 'coach'::text) AND (tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND (get_my_coach_preset() = 'staff'::text)));
CREATE POLICY "bookings_select_unassigned_instructor" ON public."bookings" FOR SELECT TO authenticated USING (((coach_id IS NULL) AND can_manage_booking_location(tenant_id, location_id)));
CREATE POLICY "bookings_update_own_family" ON public."bookings" FOR UPDATE TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND (kid_id IN ( SELECT k.id
   FROM (kids k
     JOIN families f ON ((f.id = k.family_id)))
  WHERE (f.parent_user_id = auth.uid()))))) WITH CHECK (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND (kid_id IN ( SELECT k.id
   FROM (kids k
     JOIN families f ON ((f.id = k.family_id)))
  WHERE (f.parent_user_id = auth.uid()))) AND (EXISTS ( SELECT 1
   FROM coaches c
  WHERE ((c.id = bookings.coach_id) AND (c.tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid)))) AND (EXISTS ( SELECT 1
   FROM locations l
  WHERE ((l.id = bookings.location_id) AND (l.tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid)))) AND (EXISTS ( SELECT 1
   FROM session_types st
  WHERE ((st.id = bookings.session_type_id) AND (st.tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid))))));
CREATE POLICY "camp_cancellations_staff_read" ON public."camp_cancellations" FOR SELECT TO authenticated USING (can_manage_booking_location(tenant_id, location_id));
CREATE POLICY "camp_checkout_intents_family_read" ON public."camp_checkout_intents" FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM families f
  WHERE ((f.id = camp_checkout_intents.family_id) AND (f.parent_user_id = auth.uid())))));
CREATE POLICY "camp_enrollments_family_read" ON public."camp_enrollments" FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM (kids k
     JOIN families f ON ((f.id = k.family_id)))
  WHERE ((k.id = camp_enrollments.kid_id) AND (f.parent_user_id = auth.uid())))));
CREATE POLICY "camp_enrollments_staff_read" ON public."camp_enrollments" FOR SELECT TO authenticated USING (can_manage_booking_location(tenant_id, location_id));
CREATE POLICY "camp_days_family_read" ON public."camp_event_days" FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM (camp_events e
     JOIN families f ON (((f.tenant_id = e.tenant_id) AND (f.primary_location_id = e.location_id))))
  WHERE ((e.id = camp_event_days.event_id) AND (e.status = 'ready'::text) AND (e.sales_enabled = true) AND (e.price_cents IS NOT NULL) AND (f.parent_user_id = auth.uid())))));
CREATE POLICY "camp_days_staff_read" ON public."camp_event_days" FOR SELECT TO authenticated USING (can_manage_booking_location(tenant_id, location_id));
CREATE POLICY "camp_events_family_read" ON public."camp_events" FOR SELECT TO authenticated USING (((status = 'ready'::text) AND (sales_enabled = true) AND (price_cents IS NOT NULL) AND (EXISTS ( SELECT 1
   FROM families f
  WHERE ((f.parent_user_id = auth.uid()) AND (f.tenant_id = camp_events.tenant_id) AND (f.primary_location_id = camp_events.location_id))))));
CREATE POLICY "camp_events_staff_read" ON public."camp_events" FOR SELECT TO authenticated USING (can_manage_booking_location(tenant_id, location_id));
CREATE POLICY "camp_roster_staff_read" ON public."camp_roster_entries" FOR SELECT TO authenticated USING (can_manage_booking_location(tenant_id, location_id));
CREATE POLICY "coach_availability_owner_select" ON public."coach_availability" FOR SELECT TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = 'owner'::text)));
CREATE POLICY "coach_availability_select_tenant" ON public."coach_availability" FOR SELECT TO authenticated USING ((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid));
CREATE POLICY "coach_locations_admin_select" ON public."coach_locations" FOR SELECT TO authenticated USING ((((auth.jwt() ->> 'app_role'::text) = 'admin'::text) AND (location_id IN ( SELECT locations.id
   FROM locations
  WHERE (locations.tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid)))));
CREATE POLICY "coach_locations_owner_manage" ON public."coach_locations" FOR ALL TO authenticated USING ((((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['owner'::text, 'admin'::text])) AND (location_id IN ( SELECT locations.id
   FROM locations
  WHERE (locations.tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid))))) WITH CHECK ((((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['owner'::text, 'admin'::text])) AND (location_id IN ( SELECT locations.id
   FROM locations
  WHERE (locations.tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid)))));
CREATE POLICY "coach_locations_owner_select" ON public."coach_locations" FOR SELECT TO authenticated USING ((((auth.jwt() ->> 'app_role'::text) = 'owner'::text) AND (location_id IN ( SELECT locations.id
   FROM locations
  WHERE (locations.tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid)))));
CREATE POLICY "coach_locations_select_own" ON public."coach_locations" FOR SELECT TO authenticated USING ((coach_id = get_my_coach_id()));
CREATE POLICY "coach_locations_select_parent" ON public."coach_locations" FOR SELECT TO authenticated USING ((((auth.jwt() ->> 'app_role'::text) = 'parent'::text) AND (location_id IN ( SELECT locations.id
   FROM locations
  WHERE (locations.tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid)))));
CREATE POLICY "coach_messages_insert_own_coach" ON public."coach_messages" FOR INSERT TO authenticated WITH CHECK (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND (sender_user_id = auth.uid()) AND ((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['coach'::text, 'admin'::text, 'owner'::text, 'super_admin'::text])) AND (EXISTS ( SELECT 1
   FROM (kids k
     JOIN families f ON ((f.id = k.family_id)))
  WHERE ((k.id = coach_messages.recipient_kid_id) AND (f.id = coach_messages.recipient_family_id) AND (f.tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND (((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['owner'::text, 'super_admin'::text])) OR ((f.primary_location_id IS NOT NULL) AND is_location_gm(auth.uid(), f.primary_location_id, ((auth.jwt() ->> 'tenant_id'::text))::uuid)))))) AND ((video_id IS NULL) OR _video_in_tenant(video_id, ((auth.jwt() ->> 'tenant_id'::text))::uuid))));
CREATE POLICY "coach_messages_insert_own_parent" ON public."coach_messages" FOR INSERT TO authenticated WITH CHECK (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND (sender_user_id = auth.uid()) AND ((auth.jwt() ->> 'app_role'::text) = 'parent'::text) AND (recipient_coach_user_id IS NOT NULL) AND (EXISTS ( SELECT 1
   FROM (kids k
     JOIN families f ON ((f.id = k.family_id)))
  WHERE ((k.id = coach_messages.recipient_kid_id) AND (f.id = coach_messages.recipient_family_id) AND (f.parent_user_id = auth.uid()) AND (f.tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND (f.primary_location_id IS NOT NULL) AND is_location_gm(coach_messages.recipient_coach_user_id, f.primary_location_id, ((auth.jwt() ->> 'tenant_id'::text))::uuid)))) AND ((video_id IS NULL) OR _parent_video_in_tenant(video_id, auth.uid(), ((auth.jwt() ->> 'tenant_id'::text))::uuid))));
CREATE POLICY "coach_messages_select_location_gm" ON public."coach_messages" FOR SELECT TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['coach'::text, 'admin'::text, 'owner'::text, 'super_admin'::text])) AND ((sender_user_id = auth.uid()) OR (recipient_coach_user_id = auth.uid()) OR ((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['owner'::text, 'super_admin'::text])) OR (EXISTS ( SELECT 1
   FROM families f
  WHERE ((f.id = coach_messages.recipient_family_id) AND (f.tenant_id = coach_messages.tenant_id) AND (f.primary_location_id IS NOT NULL) AND is_location_gm(auth.uid(), f.primary_location_id, coach_messages.tenant_id)))))));
CREATE POLICY "coach_messages_select_own_coach" ON public."coach_messages" FOR SELECT TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND (sender_user_id = auth.uid()) AND ((auth.jwt() ->> 'app_role'::text) = 'coach'::text)));
CREATE POLICY "coach_messages_select_parent_sender" ON public."coach_messages" FOR SELECT TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND (sender_user_id = auth.uid()) AND ((auth.jwt() ->> 'app_role'::text) = 'parent'::text)));
CREATE POLICY "coach_messages_select_recipient_coach" ON public."coach_messages" FOR SELECT TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = 'coach'::text) AND (recipient_coach_user_id = auth.uid())));
CREATE POLICY "coach_messages_select_recipient_parent" ON public."coach_messages" FOR SELECT TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND (recipient_family_id IN ( SELECT families.id
   FROM families
  WHERE (families.parent_user_id = auth.uid())))));
CREATE POLICY "coach_messages_update_coach_recipient" ON public."coach_messages" FOR UPDATE TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = 'coach'::text) AND (recipient_coach_user_id = auth.uid()))) WITH CHECK (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = 'coach'::text) AND (recipient_coach_user_id = auth.uid())));
CREATE POLICY "coach_messages_update_location_gm" ON public."coach_messages" FOR UPDATE TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['coach'::text, 'admin'::text, 'owner'::text, 'super_admin'::text])) AND (recipient_coach_user_id IS NOT NULL) AND ((recipient_coach_user_id = auth.uid()) OR ((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['owner'::text, 'super_admin'::text])) OR (EXISTS ( SELECT 1
   FROM families f
  WHERE ((f.id = coach_messages.recipient_family_id) AND (f.tenant_id = coach_messages.tenant_id) AND (f.primary_location_id IS NOT NULL) AND is_location_gm(auth.uid(), f.primary_location_id, coach_messages.tenant_id))))))) WITH CHECK (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['coach'::text, 'admin'::text, 'owner'::text, 'super_admin'::text])) AND (recipient_coach_user_id IS NOT NULL) AND ((recipient_coach_user_id = auth.uid()) OR ((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['owner'::text, 'super_admin'::text])) OR (EXISTS ( SELECT 1
   FROM families f
  WHERE ((f.id = coach_messages.recipient_family_id) AND (f.tenant_id = coach_messages.tenant_id) AND (f.primary_location_id IS NOT NULL) AND is_location_gm(auth.uid(), f.primary_location_id, coach_messages.tenant_id)))))));
CREATE POLICY "coach_messages_update_recipient_parent" ON public."coach_messages" FOR UPDATE TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND (recipient_family_id IN ( SELECT families.id
   FROM families
  WHERE (families.parent_user_id = auth.uid()))))) WITH CHECK (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND (recipient_family_id IN ( SELECT families.id
   FROM families
  WHERE (families.parent_user_id = auth.uid())))));
CREATE POLICY "coaches_admin_select_staff_locations" ON public."coaches" FOR SELECT TO authenticated USING ((((auth.jwt() ->> 'app_role'::text) = 'admin'::text) AND (tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND (id IN ( SELECT cl.coach_id
   FROM coach_locations cl
  WHERE (cl.location_id IN ( SELECT sl.location_id
           FROM staff_locations sl
          WHERE (sl.user_id = auth.uid())))))));
CREATE POLICY "coaches_owner_admin_update" ON public."coaches" FOR UPDATE TO authenticated USING ((((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['owner'::text, 'admin'::text])) AND (tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid))) WITH CHECK ((((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['owner'::text, 'admin'::text])) AND (tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid)));
CREATE POLICY "coaches_owner_select" ON public."coaches" FOR SELECT TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = 'owner'::text)));
CREATE POLICY "coaches_select_active_in_tenant" ON public."coaches" FOR SELECT TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND (is_active = true) AND ((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['parent'::text, 'coach'::text]))));
CREATE POLICY "coaches_select_super_admin" ON public."coaches" FOR SELECT TO authenticated USING (((auth.jwt() ->> 'app_role'::text) = 'super_admin'::text));
CREATE POLICY "coaches_update_own" ON public."coaches" FOR UPDATE TO authenticated USING (((user_id = auth.uid()) AND (tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid))) WITH CHECK (((user_id = auth.uid()) AND (tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid)));
CREATE POLICY "measurement_read" ON public."coaching_measurements" FOR SELECT TO authenticated USING (can_access_coaching_booking(booking_id));
CREATE POLICY "tenant_crm_actions" ON public."crm_action_items" FOR ALL TO authenticated USING ((tenant_id IN ( SELECT staff_locations.tenant_id
   FROM staff_locations
  WHERE (staff_locations.user_id = auth.uid())))) WITH CHECK ((tenant_id IN ( SELECT staff_locations.tenant_id
   FROM staff_locations
  WHERE (staff_locations.user_id = auth.uid()))));
CREATE POLICY "crm_staff_read" ON public."crm_actions" FOR SELECT TO authenticated USING (crm_can_access(tenant_id, location_id));
CREATE POLICY "crm_staff_read" ON public."crm_activity" FOR SELECT TO authenticated USING (crm_can_access(tenant_id, location_id));
CREATE POLICY "crm_calendar_connections_select" ON public."crm_calendar_connections" FOR SELECT TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND (user_id = auth.uid())));
CREATE POLICY "crm_contact_list_read" ON public."crm_contact_lists" FOR SELECT TO authenticated USING ((((user_id = auth.uid()) OR (scope = 'location'::text)) AND crm_can_access(tenant_id, location_id)));
CREATE POLICY "crm_staff_read" ON public."crm_evaluation_openings" FOR SELECT TO authenticated USING (crm_can_access(tenant_id, location_id));
CREATE POLICY "crm_staff_read" ON public."crm_evaluation_services" FOR SELECT TO authenticated USING (crm_can_access(tenant_id, location_id));
CREATE POLICY "internal_tasks_staff_read" ON public."crm_internal_tasks" FOR SELECT TO authenticated USING (crm_can_access(tenant_id, location_id));
CREATE POLICY "tenant_crm_notes" ON public."crm_lead_notes" FOR ALL TO authenticated USING ((tenant_id IN ( SELECT staff_locations.tenant_id
   FROM staff_locations
  WHERE (staff_locations.user_id = auth.uid())))) WITH CHECK ((tenant_id IN ( SELECT staff_locations.tenant_id
   FROM staff_locations
  WHERE (staff_locations.user_id = auth.uid()))));
CREATE POLICY "crm_operator_self" ON public."crm_operators" FOR SELECT TO authenticated USING (((user_id = auth.uid()) AND (tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid)));
CREATE POLICY "crm_staff_read" ON public."crm_outbox" FOR SELECT TO authenticated USING (crm_can_access(tenant_id, location_id));
CREATE POLICY "crm_staff_read" ON public."crm_provider_events" FOR SELECT TO authenticated USING (crm_can_access(tenant_id, location_id));
CREATE POLICY "reminder_staff_read" ON public."crm_reminder_intents" FOR SELECT TO authenticated USING (crm_can_access(tenant_id, location_id));
CREATE POLICY "crm_suite_read" ON public."crm_suite_records" FOR SELECT TO authenticated USING ((crm_can_access(tenant_id, location_id) OR ((kind = ANY (ARRAY['template'::text, 'proposal'::text])) AND crm_suite_corporate(location_id))));
CREATE POLICY "crm_staff_read" ON public."crm_threads" FOR SELECT TO authenticated USING (crm_can_access(tenant_id, location_id));
CREATE POLICY "crm_workflow_folders_service_all" ON public."crm_workflow_folders" FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "device_tokens_delete_own" ON public."device_tokens" FOR DELETE TO authenticated USING (((user_id = auth.uid()) AND (tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid)));
CREATE POLICY "device_tokens_insert_own" ON public."device_tokens" FOR INSERT TO authenticated WITH CHECK (((user_id = auth.uid()) AND (tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid)));
CREATE POLICY "device_tokens_select_own" ON public."device_tokens" FOR SELECT TO authenticated USING (((user_id = auth.uid()) AND (tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid)));
CREATE POLICY "device_tokens_update_own" ON public."device_tokens" FOR UPDATE TO authenticated USING (((user_id = auth.uid()) AND (tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid))) WITH CHECK (((user_id = auth.uid()) AND (tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid)));
CREATE POLICY "families_admin_select_staff_locations" ON public."families" FOR SELECT TO authenticated USING ((((auth.jwt() ->> 'app_role'::text) = 'admin'::text) AND (tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND (primary_location_id IN ( SELECT sl.location_id
   FROM staff_locations sl
  WHERE (sl.user_id = auth.uid())))));
CREATE POLICY "families_owner_select" ON public."families" FOR SELECT TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = 'owner'::text)));
CREATE POLICY "families_select_coach_stub" ON public."families" FOR SELECT TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = 'coach'::text)));
CREATE POLICY "families_select_own" ON public."families" FOR SELECT TO authenticated USING ((parent_user_id = auth.uid()));
CREATE POLICY "families_select_super_admin" ON public."families" FOR SELECT TO authenticated USING (((auth.jwt() ->> 'app_role'::text) = 'super_admin'::text));
CREATE POLICY "families_staff_role_tenant_select" ON public."families" FOR SELECT TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['admin'::text, 'owner'::text, 'super_admin'::text]))));
CREATE POLICY "families_update_own" ON public."families" FOR UPDATE TO authenticated USING (((parent_user_id = auth.uid()) AND (tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid))) WITH CHECK (((parent_user_id = auth.uid()) AND (tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid)));
CREATE POLICY "service_role_only_inactivity_alerts" ON public."family_inactivity_alerts" FOR ALL TO public USING (false);
CREATE POLICY "family_waivers_no_direct_insert" ON public."family_waivers" FOR INSERT TO authenticated WITH CHECK (false);
CREATE POLICY "family_waivers_select_own" ON public."family_waivers" FOR SELECT TO authenticated USING ((family_id IN ( SELECT families.id
   FROM families
  WHERE (families.parent_user_id = auth.uid()))));
CREATE POLICY "homework_prompt_drills_select_tenant" ON public."homework_prompt_drills" FOR SELECT TO authenticated USING ((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid));
CREATE POLICY "homework_prompt_drills_staff_delete" ON public."homework_prompt_drills" FOR DELETE TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['owner'::text, 'admin'::text, 'super_admin'::text]))));
CREATE POLICY "homework_prompt_drills_staff_insert" ON public."homework_prompt_drills" FOR INSERT TO authenticated WITH CHECK (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['owner'::text, 'admin'::text, 'super_admin'::text])) AND (EXISTS ( SELECT 1
   FROM homework_prompt_options o
  WHERE ((o.id = homework_prompt_drills.option_id) AND (o.tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid))))));
CREATE POLICY "homework_prompt_drills_staff_update" ON public."homework_prompt_drills" FOR UPDATE TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['owner'::text, 'admin'::text, 'super_admin'::text])))) WITH CHECK (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['owner'::text, 'admin'::text, 'super_admin'::text])) AND (EXISTS ( SELECT 1
   FROM homework_prompt_options o
  WHERE ((o.id = homework_prompt_drills.option_id) AND (o.tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid))))));
CREATE POLICY "homework_prompt_options_select_tenant" ON public."homework_prompt_options" FOR SELECT TO authenticated USING ((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid));
CREATE POLICY "homework_prompt_options_staff_delete" ON public."homework_prompt_options" FOR DELETE TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['owner'::text, 'admin'::text, 'super_admin'::text]))));
CREATE POLICY "homework_prompt_options_staff_insert" ON public."homework_prompt_options" FOR INSERT TO authenticated WITH CHECK (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['owner'::text, 'admin'::text, 'super_admin'::text]))));
CREATE POLICY "homework_prompt_options_staff_update" ON public."homework_prompt_options" FOR UPDATE TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['owner'::text, 'admin'::text, 'super_admin'::text])))) WITH CHECK (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['owner'::text, 'admin'::text, 'super_admin'::text]))));
CREATE POLICY "homework_session_rules_select_tenant" ON public."homework_session_rules" FOR SELECT TO authenticated USING ((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid));
CREATE POLICY "homework_session_rules_staff_delete" ON public."homework_session_rules" FOR DELETE TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['owner'::text, 'admin'::text, 'super_admin'::text]))));
CREATE POLICY "homework_session_rules_staff_insert" ON public."homework_session_rules" FOR INSERT TO authenticated WITH CHECK (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['owner'::text, 'admin'::text, 'super_admin'::text]))));
CREATE POLICY "homework_session_rules_staff_update" ON public."homework_session_rules" FOR UPDATE TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['owner'::text, 'admin'::text, 'super_admin'::text])))) WITH CHECK (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['owner'::text, 'admin'::text, 'super_admin'::text]))));
CREATE POLICY "hq_audit_log_select_super_admin" ON public."hq_audit_log" FOR SELECT TO authenticated USING (((auth.jwt() ->> 'app_role'::text) = 'super_admin'::text));
CREATE POLICY "hq_invites_select_super_admin" ON public."hq_invites" FOR SELECT TO authenticated USING (((auth.jwt() ->> 'app_role'::text) = 'super_admin'::text));
CREATE POLICY "hq_royalty_config_service_all" ON public."hq_royalty_config" FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "kid_achievements_select_own_family" ON public."kid_achievements" FOR SELECT TO authenticated USING ((kid_id IN ( SELECT k.id
   FROM (kids k
     JOIN families f ON ((f.id = k.family_id)))
  WHERE (f.parent_user_id = auth.uid()))));
CREATE POLICY "kid_achievements_select_tenant_staff" ON public."kid_achievements" FOR SELECT TO authenticated USING ((((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['coach'::text, 'admin'::text])) AND (tenant_id = (NULLIF((auth.jwt() ->> 'tenant_id'::text), ''::text))::uuid)));
CREATE POLICY "kid_capture_links_select_coach" ON public."kid_capture_links" FOR SELECT TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = 'coach'::text)));
CREATE POLICY "kid_capture_links_select_own_family" ON public."kid_capture_links" FOR SELECT TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND (kid_id IN ( SELECT k.id
   FROM (kids k
     JOIN families f ON ((f.id = k.family_id)))
  WHERE ((f.parent_user_id = auth.uid()) AND (f.tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid))))));
CREATE POLICY "kid_homework_checkins_select_own" ON public."kid_homework_checkins" FOR SELECT TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((family_id IN ( SELECT families.id
   FROM families
  WHERE (families.parent_user_id = auth.uid()))) OR ((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['coach'::text, 'admin'::text, 'owner'::text, 'super_admin'::text])))));
CREATE POLICY "referral_tracking_read" ON public."kid_referral_tracking" FOR SELECT TO authenticated USING (true);
CREATE POLICY "referral_tracking_write" ON public."kid_referral_tracking" FOR ALL TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "review_tracking_read" ON public."kid_review_tracking" FOR SELECT TO authenticated USING (true);
CREATE POLICY "review_tracking_write" ON public."kid_review_tracking" FOR ALL TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "kid_swing_favorites_delete_own" ON public."kid_swing_favorites" FOR DELETE TO authenticated USING (((parent_user_id = auth.uid()) AND (tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid)));
CREATE POLICY "kid_swing_favorites_insert_own" ON public."kid_swing_favorites" FOR INSERT TO authenticated WITH CHECK (((parent_user_id = auth.uid()) AND (tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND (kid_id IN ( SELECT k.id
   FROM (kids k
     JOIN families f ON ((f.id = k.family_id)))
  WHERE ((f.parent_user_id = auth.uid()) AND (f.tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid)))) AND (swing_id IN ( SELECT s.id
   FROM swings s
  WHERE ((s.tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND (s.kid_id IN ( SELECT k.id
           FROM (kids k
             JOIN families f ON ((f.id = k.family_id)))
          WHERE ((f.parent_user_id = auth.uid()) AND (f.tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid)))))))));
CREATE POLICY "kid_swing_favorites_select_own" ON public."kid_swing_favorites" FOR SELECT TO authenticated USING (((parent_user_id = auth.uid()) AND (tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid)));
CREATE POLICY "kids_delete_own_family" ON public."kids" FOR DELETE TO authenticated USING ((family_id IN ( SELECT families.id
   FROM families
  WHERE (families.parent_user_id = auth.uid()))));
CREATE POLICY "kids_insert_own_family" ON public."kids" FOR INSERT TO authenticated WITH CHECK ((family_id IN ( SELECT f.id
   FROM families f
  WHERE ((f.parent_user_id = auth.uid()) AND (f.tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid)))));
CREATE POLICY "kids_owner_select" ON public."kids" FOR SELECT TO authenticated USING ((((auth.jwt() ->> 'app_role'::text) = 'owner'::text) AND (family_id IN ( SELECT _get_caller_tenant_family_ids() AS _get_caller_tenant_family_ids))));
CREATE POLICY "kids_select_admin" ON public."kids" FOR SELECT TO authenticated USING ((((auth.jwt() ->> 'app_role'::text) = 'admin'::text) AND (family_id IN ( SELECT _get_caller_tenant_family_ids() AS _get_caller_tenant_family_ids))));
CREATE POLICY "kids_select_coach_stub" ON public."kids" FOR SELECT TO authenticated USING ((((auth.jwt() ->> 'app_role'::text) = 'coach'::text) AND (family_id IN ( SELECT families.id
   FROM families
  WHERE (families.tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid)))));
CREATE POLICY "kids_select_own_family" ON public."kids" FOR SELECT TO authenticated USING ((family_id IN ( SELECT families.id
   FROM families
  WHERE (families.parent_user_id = auth.uid()))));
CREATE POLICY "kids_select_super_admin" ON public."kids" FOR SELECT TO authenticated USING ((((auth.jwt() ->> 'app_role'::text) = 'super_admin'::text) AND (family_id IN ( SELECT _get_caller_tenant_family_ids() AS _get_caller_tenant_family_ids))));
CREATE POLICY "kids_select_tenant_for_parent" ON public."kids" FOR SELECT TO public USING ((family_id IN ( SELECT f2.id
   FROM families f2
  WHERE (f2.tenant_id = ( SELECT f1.tenant_id
           FROM families f1
          WHERE (f1.parent_user_id = auth.uid())
         LIMIT 1)))));
CREATE POLICY "kids_update_own_family" ON public."kids" FOR UPDATE TO authenticated USING ((family_id IN ( SELECT f.id
   FROM families f
  WHERE ((f.parent_user_id = auth.uid()) AND (f.tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid))))) WITH CHECK ((family_id IN ( SELECT f.id
   FROM families f
  WHERE ((f.parent_user_id = auth.uid()) AND (f.tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid)))));
CREATE POLICY "lesson_rating_read" ON public."lesson_ratings" FOR SELECT TO authenticated USING ((owns_coaching_athlete(kid_id) OR can_access_coaching_booking(booking_id)));
CREATE POLICY "location_royalty_pm_owner_select" ON public."location_royalty_payment_methods" FOR SELECT TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['owner'::text, 'admin'::text]))));
CREATE POLICY "location_royalty_pm_service_all" ON public."location_royalty_payment_methods" FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "anon can read locations" ON public."locations" FOR SELECT TO anon USING (true);
CREATE POLICY "locations_admin_select_staff_locations" ON public."locations" FOR SELECT TO authenticated USING ((((auth.jwt() ->> 'app_role'::text) = 'admin'::text) AND (tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND (id IN ( SELECT sl.location_id
   FROM staff_locations sl
  WHERE (sl.user_id = auth.uid())))));
CREATE POLICY "locations_insert_super_admin" ON public."locations" FOR INSERT TO authenticated WITH CHECK (((auth.jwt() ->> 'app_role'::text) = 'super_admin'::text));
CREATE POLICY "locations_owner_select" ON public."locations" FOR SELECT TO authenticated USING ((((auth.jwt() ->> 'app_role'::text) = 'owner'::text) AND (tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid)));
CREATE POLICY "locations_owner_update_stripe" ON public."locations" FOR UPDATE TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['owner'::text, 'admin'::text])))) WITH CHECK (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['owner'::text, 'admin'::text]))));
CREATE POLICY "locations_select_parent_coach" ON public."locations" FOR SELECT TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['parent'::text, 'coach'::text]))));
CREATE POLICY "locations_select_super_admin" ON public."locations" FOR SELECT TO authenticated USING (((auth.jwt() ->> 'app_role'::text) = 'super_admin'::text));
CREATE POLICY "locations_service_all" ON public."locations" FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "locations_update_super_admin" ON public."locations" FOR UPDATE TO authenticated USING (((auth.jwt() ->> 'app_role'::text) = 'super_admin'::text)) WITH CHECK (((auth.jwt() ->> 'app_role'::text) = 'super_admin'::text));
CREATE POLICY "marketing_ad_account_links_delete" ON public."marketing_ad_account_links" FOR DELETE TO authenticated USING (marketing_ad_account_can_manage(location_id));
CREATE POLICY "marketing_ad_account_links_insert" ON public."marketing_ad_account_links" FOR INSERT TO authenticated WITH CHECK ((marketing_ad_account_can_manage(location_id) AND ((COALESCE((auth.jwt() ->> 'app_role'::text), ''::text) = ANY (ARRAY['super_admin'::text, 'admin'::text])) OR (allow_shared = false))));
CREATE POLICY "marketing_ad_account_links_select" ON public."marketing_ad_account_links" FOR SELECT TO authenticated USING (marketing_ad_account_can_manage(location_id));
CREATE POLICY "marketing_ad_account_links_update" ON public."marketing_ad_account_links" FOR UPDATE TO authenticated USING (marketing_ad_account_can_manage(location_id)) WITH CHECK ((marketing_ad_account_can_manage(location_id) AND ((COALESCE((auth.jwt() ->> 'app_role'::text), ''::text) = ANY (ARRAY['super_admin'::text, 'admin'::text])) OR (allow_shared = false))));
CREATE POLICY "owners can read their tenant admin events" ON public."membership_admin_events" FOR SELECT TO authenticated USING ((tenant_id = ( SELECT (((auth.jwt() -> 'app_metadata'::text) ->> 'tenant_id'::text))::uuid AS uuid)));
CREATE POLICY "owner_read_billing_date_changes" ON public."membership_billing_date_changes" FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM memberships m
  WHERE ((m.id = membership_billing_date_changes.membership_id) AND (m.tenant_id = (((current_setting('request.jwt.claims'::text, true))::jsonb ->> 'tenant_id'::text))::uuid)))));
CREATE POLICY "admins_all_plans" ON public."membership_plans" FOR ALL TO public USING ((((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['admin'::text, 'owner'::text])) AND (tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid))) WITH CHECK ((((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['admin'::text, 'owner'::text])) AND (tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid)));
CREATE POLICY "members_select_active_plans" ON public."membership_plans" FOR SELECT TO public USING (((is_active = true) AND (tenant_id = ( SELECT t.id
   FROM tenants t
  WHERE (t.id = ((auth.jwt() ->> 'tenant_id'::text))::uuid)))));
CREATE POLICY "admins_all_upgrade_requests" ON public."membership_upgrade_requests" FOR ALL TO public USING ((((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['admin'::text, 'owner'::text])) AND (tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid))) WITH CHECK ((((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['admin'::text, 'owner'::text])) AND (tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid)));
CREATE POLICY "parents_insert_own_upgrade_requests" ON public."membership_upgrade_requests" FOR INSERT TO public WITH CHECK ((family_id IN ( SELECT f.id
   FROM families f
  WHERE (f.parent_user_id = auth.uid()))));
CREATE POLICY "parents_select_own_upgrade_requests" ON public."membership_upgrade_requests" FOR SELECT TO public USING ((family_id IN ( SELECT f.id
   FROM families f
  WHERE (f.parent_user_id = auth.uid()))));
CREATE POLICY "memberships_admin_select" ON public."memberships" FOR SELECT TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['admin'::text, 'owner'::text]))));
CREATE POLICY "memberships_owner_select" ON public."memberships" FOR SELECT TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = 'owner'::text)));
CREATE POLICY "memberships_parent_select" ON public."memberships" FOR SELECT TO authenticated USING ((family_id IN ( SELECT families.id
   FROM families
  WHERE (families.parent_user_id = auth.uid()))));
CREATE POLICY "memberships_select_super_admin" ON public."memberships" FOR SELECT TO authenticated USING (((auth.jwt() ->> 'app_role'::text) = 'super_admin'::text));
CREATE POLICY "memberships_service_all" ON public."memberships" FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "orders_owner_select" ON public."orders" FOR SELECT TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = 'owner'::text)));
CREATE POLICY "orders_select_admin" ON public."orders" FOR SELECT TO authenticated USING ((((auth.jwt() ->> 'app_role'::text) = 'admin'::text) AND (tenant_id = (NULLIF((auth.jwt() ->> 'tenant_id'::text), ''::text))::uuid)));
CREATE POLICY "orders_select_coach" ON public."orders" FOR SELECT TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = 'coach'::text)));
CREATE POLICY "orders_select_own_family" ON public."orders" FOR SELECT TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND (family_id IN ( SELECT families.id
   FROM families
  WHERE (families.parent_user_id = auth.uid())))));
CREATE POLICY "payment_events_admin_select" ON public."payment_events" FOR SELECT TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['admin'::text, 'owner'::text]))));
CREATE POLICY "payment_events_owner_select" ON public."payment_events" FOR SELECT TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = 'owner'::text)));
CREATE POLICY "payment_events_parent_self" ON public."payment_events" FOR SELECT TO authenticated USING ((((auth.jwt() ->> 'app_role'::text) = 'parent'::text) AND (family_id IN ( SELECT families.id
   FROM families
  WHERE (families.parent_user_id = auth.uid())))));
CREATE POLICY "payment_events_select_super_admin" ON public."payment_events" FOR SELECT TO authenticated USING (((auth.jwt() ->> 'app_role'::text) = 'super_admin'::text));
CREATE POLICY "payment_events_service_all" ON public."payment_events" FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "personal_bests_select_coach" ON public."personal_bests" FOR SELECT TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = 'coach'::text)));
CREATE POLICY "personal_bests_select_own_family" ON public."personal_bests" FOR SELECT TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND (kid_id IN ( SELECT k.id
   FROM (kids k
     JOIN families f ON ((f.id = k.family_id)))
  WHERE ((f.parent_user_id = auth.uid()) AND (f.tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid))))));
CREATE POLICY "player_videos_delete_staff" ON public."player_videos" FOR DELETE TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['owner'::text, 'admin'::text, 'coach'::text, 'super_admin'::text]))));
CREATE POLICY "player_videos_insert_staff" ON public."player_videos" FOR INSERT TO authenticated WITH CHECK (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['owner'::text, 'admin'::text, 'coach'::text, 'super_admin'::text])) AND (EXISTS ( SELECT 1
   FROM (kids k
     JOIN families f ON ((f.id = k.family_id)))
  WHERE ((k.id = player_videos.kid_id) AND (f.tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid)))) AND (EXISTS ( SELECT 1
   FROM videos v
  WHERE ((v.id = player_videos.video_id) AND (v.tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid))))));
CREATE POLICY "player_videos_select_staff" ON public."player_videos" FOR SELECT TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['owner'::text, 'admin'::text, 'coach'::text, 'super_admin'::text]))));
CREATE POLICY "player_videos_update_staff" ON public."player_videos" FOR UPDATE TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['owner'::text, 'admin'::text, 'coach'::text, 'super_admin'::text])))) WITH CHECK (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['owner'::text, 'admin'::text, 'coach'::text, 'super_admin'::text]))));
CREATE POLICY "points_ledger_owner_select" ON public."points_ledger" FOR SELECT TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = 'owner'::text)));
CREATE POLICY "points_ledger_select_coach" ON public."points_ledger" FOR SELECT TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = 'coach'::text)));
CREATE POLICY "points_ledger_select_own_family" ON public."points_ledger" FOR SELECT TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND (kid_id IN ( SELECT k.id
   FROM (kids k
     JOIN families f ON ((f.id = k.family_id)))
  WHERE (f.parent_user_id = auth.uid())))));
CREATE POLICY "points_rules_select_tenant" ON public."points_rules" FOR SELECT TO authenticated USING (((tenant_id = (NULLIF((auth.jwt() ->> 'tenant_id'::text), ''::text))::uuid) OR ((auth.jwt() ->> 'app_role'::text) = 'super_admin'::text)));
CREATE POLICY "points_rules_write_admin" ON public."points_rules" FOR ALL TO authenticated USING ((((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['admin'::text, 'owner'::text, 'super_admin'::text])) AND (((auth.jwt() ->> 'app_role'::text) = 'super_admin'::text) OR (tenant_id = (NULLIF((auth.jwt() ->> 'tenant_id'::text), ''::text))::uuid)))) WITH CHECK ((((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['admin'::text, 'owner'::text, 'super_admin'::text])) AND (((auth.jwt() ->> 'app_role'::text) = 'super_admin'::text) OR (tenant_id = (NULLIF((auth.jwt() ->> 'tenant_id'::text), ''::text))::uuid))));
CREATE POLICY "pos_order_items_service_all" ON public."pos_order_items" FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "pos_order_items_staff_select" ON public."pos_order_items" FOR SELECT TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['owner'::text, 'admin'::text]))));
CREATE POLICY "pos_orders_service_all" ON public."pos_orders" FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "pos_orders_staff_select" ON public."pos_orders" FOR SELECT TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['owner'::text, 'admin'::text]))));
CREATE POLICY "private_note_author_read" ON public."private_lesson_notes" FOR SELECT TO authenticated USING (((recorded_by = auth.uid()) AND can_access_coaching_booking(booking_id)));
CREATE POLICY "products_owner_select" ON public."products" FOR SELECT TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = 'owner'::text)));
CREATE POLICY "products_select_tenant" ON public."products" FOR SELECT TO authenticated USING ((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid));
CREATE POLICY "products_staff_manage" ON public."products" FOR ALL TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['owner'::text, 'admin'::text])))) WITH CHECK (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['owner'::text, 'admin'::text]))));
CREATE POLICY "promo_codes_admin_insert" ON public."promo_codes" FOR INSERT TO authenticated WITH CHECK (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['admin'::text, 'owner'::text]))));
CREATE POLICY "promo_codes_admin_select" ON public."promo_codes" FOR SELECT TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['admin'::text, 'owner'::text]))));
CREATE POLICY "promo_codes_admin_update" ON public."promo_codes" FOR UPDATE TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['admin'::text, 'owner'::text])))) WITH CHECK (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['admin'::text, 'owner'::text]))));
CREATE POLICY "promo_codes_service_all" ON public."promo_codes" FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "coaches_read_write_re_evaluations" ON public."re_evaluations" FOR ALL TO authenticated USING ((tenant_id IN ( SELECT c.tenant_id
   FROM coaches c
  WHERE (c.user_id = auth.uid())))) WITH CHECK ((tenant_id IN ( SELECT c.tenant_id
   FROM coaches c
  WHERE (c.user_id = auth.uid()))));
CREATE POLICY "parents_read_own_re_evaluations" ON public."re_evaluations" FOR SELECT TO authenticated USING ((kid_id IN ( SELECT k.id
   FROM (kids k
     JOIN families f ON ((f.id = k.family_id)))
  WHERE (f.parent_user_id = auth.uid()))));
CREATE POLICY "staff_read_write_re_evaluations" ON public."re_evaluations" FOR ALL TO authenticated USING ((tenant_id IN ( SELECT sl.tenant_id
   FROM staff_locations sl
  WHERE (sl.user_id = auth.uid())))) WITH CHECK ((tenant_id IN ( SELECT sl.tenant_id
   FROM staff_locations sl
  WHERE (sl.user_id = auth.uid()))));
CREATE POLICY "retention_authorized_read" ON public."retention_coverage" FOR SELECT TO authenticated USING (((((auth.jwt() ->> 'app_role'::text) = 'owner'::text) AND (tenant_id = (NULLIF((auth.jwt() ->> 'tenant_id'::text), ''::text))::uuid)) OR (EXISTS ( SELECT 1
   FROM super_admins
  WHERE (super_admins.user_id = auth.uid())))));
CREATE POLICY "retention_authorized_read" ON public."retention_membership_history" FOR SELECT TO authenticated USING (((((auth.jwt() ->> 'app_role'::text) = 'owner'::text) AND (tenant_id = (NULLIF((auth.jwt() ->> 'tenant_id'::text), ''::text))::uuid)) OR (EXISTS ( SELECT 1
   FROM super_admins
  WHERE (super_admins.user_id = auth.uid())))));
CREATE POLICY "retention_authorized_read" ON public."retention_policies" FOR SELECT TO authenticated USING (((((auth.jwt() ->> 'app_role'::text) = 'owner'::text) AND (tenant_id = (NULLIF((auth.jwt() ->> 'tenant_id'::text), ''::text))::uuid)) OR (EXISTS ( SELECT 1
   FROM super_admins
  WHERE (super_admins.user_id = auth.uid())))));
CREATE POLICY "retention_authorized_read" ON public."retention_reporting_locations" FOR SELECT TO authenticated USING (((((auth.jwt() ->> 'app_role'::text) = 'owner'::text) AND (tenant_id = (NULLIF((auth.jwt() ->> 'tenant_id'::text), ''::text))::uuid)) OR (EXISTS ( SELECT 1
   FROM super_admins
  WHERE (super_admins.user_id = auth.uid())))));
CREATE POLICY "retention_authorized_read" ON public."retention_segment_history" FOR SELECT TO authenticated USING (((((auth.jwt() ->> 'app_role'::text) = 'owner'::text) AND (tenant_id = (NULLIF((auth.jwt() ->> 'tenant_id'::text), ''::text))::uuid)) OR (EXISTS ( SELECT 1
   FROM super_admins
  WHERE (super_admins.user_id = auth.uid())))));
CREATE POLICY "royalty_attempts_owner_select" ON public."royalty_collection_attempts" FOR SELECT TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['owner'::text, 'admin'::text]))));
CREATE POLICY "royalty_attempts_service_all" ON public."royalty_collection_attempts" FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "royalty_adjustments_owner_select" ON public."royalty_statement_adjustments" FOR SELECT TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['owner'::text, 'admin'::text]))));
CREATE POLICY "royalty_adjustments_service_all" ON public."royalty_statement_adjustments" FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "royalty_statements_owner_select" ON public."royalty_statements" FOR SELECT TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['owner'::text, 'admin'::text]))));
CREATE POLICY "royalty_statements_service_all" ON public."royalty_statements" FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "owner reads scheduled_charges for tenant" ON public."scheduled_charges" FOR SELECT TO authenticated USING (((tenant_id = (((current_setting('request.jwt.claims'::text, true))::jsonb ->> 'tenant_id'::text))::uuid) AND (((current_setting('request.jwt.claims'::text, true))::jsonb ->> 'app_role'::text) = ANY (ARRAY['owner'::text, 'admin'::text]))));
CREATE POLICY "parent reads own scheduled_charges" ON public."scheduled_charges" FOR SELECT TO authenticated USING ((family_id IN ( SELECT families.id
   FROM families
  WHERE (families.parent_user_id = auth.uid()))));
CREATE POLICY "capacity_history_read" ON public."scheduling_capacity_history" FOR SELECT TO authenticated USING (can_manage_booking_location(tenant_id, location_id));
CREATE POLICY "overrides_staff_read" ON public."scheduling_capacity_overrides" FOR SELECT TO authenticated USING (can_manage_booking_location(tenant_id, location_id));
CREATE POLICY "rules_read" ON public."scheduling_location_rules" FOR SELECT TO authenticated USING (can_manage_booking_location(tenant_id, location_id));
CREATE POLICY "override_history_staff_read" ON public."scheduling_override_history" FOR SELECT TO authenticated USING (can_manage_booking_location(tenant_id, location_id));
CREATE POLICY "resource_history_read" ON public."scheduling_resource_history" FOR SELECT TO authenticated USING (can_manage_booking_location(tenant_id, location_id));
CREATE POLICY "resources_read" ON public."scheduling_resources" FOR SELECT TO authenticated USING (can_manage_booking_location(tenant_id, location_id));
CREATE POLICY "self_reported_games_read" ON public."self_reported_games" FOR SELECT TO authenticated USING (true);
CREATE POLICY "self_reported_games_write" ON public."self_reported_games" FOR INSERT TO authenticated WITH CHECK (true);
CREATE POLICY "session_types_owner_select" ON public."session_types" FOR SELECT TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = 'owner'::text)));
CREATE POLICY "session_types_select_tenant" ON public."session_types" FOR SELECT TO authenticated USING ((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid));
CREATE POLICY "sessions_select_coach" ON public."sessions" FOR SELECT TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = 'coach'::text)));
CREATE POLICY "sessions_select_own_family" ON public."sessions" FOR SELECT TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND (kid_id IN ( SELECT k.id
   FROM (kids k
     JOIN families f ON ((f.id = k.family_id)))
  WHERE ((f.parent_user_id = auth.uid()) AND (f.tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid))))));
CREATE POLICY "staff_invites_owner_insert" ON public."staff_invites" FOR INSERT TO authenticated WITH CHECK ((((auth.jwt() ->> 'app_role'::text) = 'owner'::text) AND (tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid)));
CREATE POLICY "staff_invites_owner_select" ON public."staff_invites" FOR SELECT TO authenticated USING ((((auth.jwt() ->> 'app_role'::text) = 'owner'::text) AND (tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid)));
CREATE POLICY "staff_invites_owner_update" ON public."staff_invites" FOR UPDATE TO authenticated USING ((((auth.jwt() ->> 'app_role'::text) = 'owner'::text) AND (tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid))) WITH CHECK ((((auth.jwt() ->> 'app_role'::text) = 'owner'::text) AND (tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid)));
CREATE POLICY "staff_invites_super_admin" ON public."staff_invites" FOR SELECT TO authenticated USING (((auth.jwt() ->> 'app_role'::text) = 'super_admin'::text));
CREATE POLICY "staff_locations_admin_select_own" ON public."staff_locations" FOR SELECT TO authenticated USING ((((auth.jwt() ->> 'app_role'::text) = 'admin'::text) AND (user_id = auth.uid())));
CREATE POLICY "staff_locations_owner_manage" ON public."staff_locations" FOR ALL TO authenticated USING ((((auth.jwt() ->> 'app_role'::text) = 'owner'::text) AND (tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid))) WITH CHECK ((((auth.jwt() ->> 'app_role'::text) = 'owner'::text) AND (tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND (EXISTS ( SELECT 1
   FROM locations l
  WHERE ((l.id = staff_locations.location_id) AND (l.tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid))))));
CREATE POLICY "staff_locations_owner_select" ON public."staff_locations" FOR SELECT TO authenticated USING ((((auth.jwt() ->> 'app_role'::text) = 'owner'::text) AND (tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid)));
CREATE POLICY "staff_locations_super_admin" ON public."staff_locations" FOR SELECT TO authenticated USING (((auth.jwt() ->> 'app_role'::text) = 'super_admin'::text));
CREATE POLICY "super_admins_select" ON public."super_admins" FOR SELECT TO authenticated USING (((auth.jwt() ->> 'app_role'::text) = 'super_admin'::text));
CREATE POLICY "swings_select_coach" ON public."swings" FOR SELECT TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = 'coach'::text)));
CREATE POLICY "swings_select_own_family" ON public."swings" FOR SELECT TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND (kid_id IN ( SELECT k.id
   FROM (kids k
     JOIN families f ON ((f.id = k.family_id)))
  WHERE ((f.parent_user_id = auth.uid()) AND (f.tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid))))));
CREATE POLICY "tenant_config_select_anon" ON public."tenant_config" FOR SELECT TO anon USING (true);
CREATE POLICY "tenant_config_select_own" ON public."tenant_config" FOR SELECT TO authenticated USING ((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid));
CREATE POLICY "tenant_config_super_admin" ON public."tenant_config" FOR ALL TO authenticated USING (((auth.jwt() ->> 'app_role'::text) = 'super_admin'::text)) WITH CHECK (((auth.jwt() ->> 'app_role'::text) = 'super_admin'::text));
CREATE POLICY "tenant_config_update_owner" ON public."tenant_config" FOR UPDATE TO authenticated USING ((((auth.jwt() ->> 'app_role'::text) = 'owner'::text) AND (tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid))) WITH CHECK ((((auth.jwt() ->> 'app_role'::text) = 'owner'::text) AND (tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid)));
CREATE POLICY "tenant_settings_admin_all" ON public."tenant_settings" FOR ALL TO authenticated USING ((((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['admin'::text, 'super_admin'::text])) AND (tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid))) WITH CHECK ((((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['admin'::text, 'super_admin'::text])) AND (tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid)));
CREATE POLICY "tenant_settings_select" ON public."tenant_settings" FOR SELECT TO authenticated USING ((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid));
CREATE POLICY "anon can read tenants" ON public."tenants" FOR SELECT TO anon USING (true);
CREATE POLICY "tenants_insert_super_admin" ON public."tenants" FOR INSERT TO authenticated WITH CHECK (((auth.jwt() ->> 'app_role'::text) = 'super_admin'::text));
CREATE POLICY "tenants_select_own" ON public."tenants" FOR SELECT TO authenticated USING ((id = ((auth.jwt() ->> 'tenant_id'::text))::uuid));
CREATE POLICY "tenants_select_super_admin" ON public."tenants" FOR SELECT TO authenticated USING (((auth.jwt() ->> 'app_role'::text) = 'super_admin'::text));
CREATE POLICY "tenants_update_super_admin" ON public."tenants" FOR UPDATE TO authenticated USING (((auth.jwt() ->> 'app_role'::text) = 'super_admin'::text)) WITH CHECK (((auth.jwt() ->> 'app_role'::text) = 'super_admin'::text));
CREATE POLICY "training_video_views_select_own" ON public."training_video_views" FOR SELECT TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND (((auth.jwt() ->> 'app_role'::text) = 'admin'::text) OR (kid_id IN ( SELECT k.id
   FROM (kids k
     JOIN families f ON ((f.id = k.family_id)))
  WHERE ((f.parent_user_id = auth.uid()) AND (f.tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid)))))));
CREATE POLICY "training_videos_admin_write_delete" ON public."training_videos" FOR DELETE TO authenticated USING ((((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['admin'::text, 'owner'::text, 'super_admin'::text])) AND (tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid)));
CREATE POLICY "training_videos_admin_write_insert" ON public."training_videos" FOR INSERT TO authenticated WITH CHECK ((((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['admin'::text, 'owner'::text, 'super_admin'::text])) AND (tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid)));
CREATE POLICY "training_videos_admin_write_update" ON public."training_videos" FOR UPDATE TO authenticated USING ((((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['admin'::text, 'owner'::text, 'super_admin'::text])) AND (tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid))) WITH CHECK ((((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['admin'::text, 'owner'::text, 'super_admin'::text])) AND (tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid)));
CREATE POLICY "training_videos_select_published" ON public."training_videos" FOR SELECT TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((published_at IS NOT NULL) OR ((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['admin'::text, 'owner'::text, 'super_admin'::text])))));
CREATE POLICY "video_annotations_delete_staff" ON public."video_annotations" FOR DELETE TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['owner'::text, 'admin'::text, 'coach'::text, 'super_admin'::text]))));
CREATE POLICY "video_annotations_insert_staff" ON public."video_annotations" FOR INSERT TO authenticated WITH CHECK (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['owner'::text, 'admin'::text, 'coach'::text, 'super_admin'::text])) AND (EXISTS ( SELECT 1
   FROM player_videos pv
  WHERE ((pv.id = video_annotations.player_video_id) AND (pv.tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid))))));
CREATE POLICY "video_annotations_select_staff" ON public."video_annotations" FOR SELECT TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['owner'::text, 'admin'::text, 'coach'::text, 'super_admin'::text]))));
CREATE POLICY "video_annotations_update_staff" ON public."video_annotations" FOR UPDATE TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['owner'::text, 'admin'::text, 'coach'::text, 'super_admin'::text])))) WITH CHECK (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['owner'::text, 'admin'::text, 'coach'::text, 'super_admin'::text]))));
CREATE POLICY "videos_insert_own_coach" ON public."videos" FOR INSERT TO authenticated WITH CHECK (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND (uploaded_by_user_id = auth.uid()) AND ((auth.jwt() ->> 'app_role'::text) = 'coach'::text)));
CREATE POLICY "videos_insert_own_parent_to_coach" ON public."videos" FOR INSERT TO authenticated WITH CHECK (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND (uploaded_by_user_id = auth.uid()) AND ((auth.jwt() ->> 'app_role'::text) = 'parent'::text) AND (purpose = 'parent_to_coach'::text)));
CREATE POLICY "videos_owner_select" ON public."videos" FOR SELECT TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = 'owner'::text)));
CREATE POLICY "videos_select_admin_training" ON public."videos" FOR SELECT TO authenticated USING ((((auth.jwt() ->> 'app_role'::text) = 'admin'::text) AND (tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND (purpose = 'training'::text)));
CREATE POLICY "videos_select_assignment_parent" ON public."videos" FOR SELECT TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND (EXISTS ( SELECT 1
   FROM (assignments a
     JOIN families f ON ((f.id = a.family_id)))
  WHERE ((a.drill_video_id = videos.id) AND (a.tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND (f.parent_user_id = auth.uid()) AND (f.tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid))))));
CREATE POLICY "videos_select_coach_thread" ON public."videos" FOR SELECT TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = 'coach'::text) AND (EXISTS ( SELECT 1
   FROM coach_messages cm
  WHERE ((cm.video_id = videos.id) AND (cm.tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((cm.sender_user_id = auth.uid()) OR (cm.recipient_coach_user_id = auth.uid())))))));
CREATE POLICY "videos_select_location_gm" ON public."videos" FOR SELECT TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND _gm_can_view_video(id, auth.uid(), (auth.jwt() ->> 'app_role'::text), ((auth.jwt() ->> 'tenant_id'::text))::uuid)));
CREATE POLICY "videos_select_own_coach" ON public."videos" FOR SELECT TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND (uploaded_by_user_id = auth.uid()) AND ((auth.jwt() ->> 'app_role'::text) = 'coach'::text)));
CREATE POLICY "videos_select_own_parent_upload" ON public."videos" FOR SELECT TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND (uploaded_by_user_id = auth.uid()) AND (purpose = 'parent_to_coach'::text)));
CREATE POLICY "videos_select_player_video_staff" ON public."videos" FOR SELECT TO authenticated USING (((purpose = 'player_video'::text) AND (tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'app_role'::text) = ANY (ARRAY['owner'::text, 'admin'::text, 'coach'::text, 'super_admin'::text]))));
CREATE POLICY "videos_select_recipient_parent" ON public."videos" FOR SELECT TO authenticated USING (((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid) AND (EXISTS ( SELECT 1
   FROM (coach_messages cm
     JOIN families f ON ((f.id = cm.recipient_family_id)))
  WHERE ((cm.video_id = videos.id) AND (f.parent_user_id = auth.uid()))))));
CREATE POLICY "waivers_select_own_tenant" ON public."waivers" FOR SELECT TO authenticated USING ((tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid));
