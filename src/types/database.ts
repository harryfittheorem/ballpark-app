export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.5"
  }
  graphql_public: {
    Tables: {
      [_ in never]: never
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      graphql: {
        Args: {
          extensions?: Json
          operationName?: string
          query?: string
          variables?: Json
        }
        Returns: Json
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
  public: {
    Tables: {
      achievements: {
        Row: {
          created_at: string
          description: string
          icon: string
          id: string
          key: string
          name: string
          points_bonus: number
          sort_order: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          description: string
          icon: string
          id?: string
          key: string
          name: string
          points_bonus?: number
          sort_order?: number
        }
        Update: {
          created_at?: string
          description?: string
          icon?: string
          id?: string
          key?: string
          name?: string
          points_bonus?: number
          sort_order?: number
        }
        Relationships: []
      }
      agent_auth_codes: {
        Row: {
          client_id: string
          code_challenge: string
          code_hash: string
          expires_at: string
          grant_id: string
          redirect_uri: string
          resource: string
          used_at: string | null
        }
        ComputedFields: never
        Insert: {
          client_id: string
          code_challenge: string
          code_hash: string
          expires_at: string
          grant_id: string
          redirect_uri: string
          resource: string
          used_at?: string | null
        }
        Update: {
          client_id?: string
          code_challenge?: string
          code_hash?: string
          expires_at?: string
          grant_id?: string
          redirect_uri?: string
          resource?: string
          used_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "agent_auth_codes_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "agent_clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_auth_codes_grant_id_fkey"
            columns: ["grant_id"]
            isOneToOne: false
            referencedRelation: "agent_grants"
            referencedColumns: ["id"]
          },
        ]
      }
      agent_clients: {
        Row: {
          client_name: string
          created_at: string
          id: string
          redirect_uris: string[]
          software_id: string | null
        }
        ComputedFields: never
        Insert: {
          client_name: string
          created_at?: string
          id?: string
          redirect_uris: string[]
          software_id?: string | null
        }
        Update: {
          client_name?: string
          created_at?: string
          id?: string
          redirect_uris?: string[]
          software_id?: string | null
        }
        Relationships: []
      }
      agent_grants: {
        Row: {
          capability_groups: string[] | null
          client_id: string
          created_at: string
          expires_at: string
          id: string
          label: string
          last_used_at: string | null
          limits: NonNullable<Json>
          location_ids: string[] | null
          revoke_reason: string | null
          revoked_at: string | null
          revoked_by: string | null
          stopped_at: string | null
          stopped_by: string | null
          tenant_id: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          capability_groups?: string[] | null
          client_id: string
          created_at?: string
          expires_at?: string
          id?: string
          label: string
          last_used_at?: string | null
          limits?: NonNullable<Json>
          location_ids?: string[] | null
          revoke_reason?: string | null
          revoked_at?: string | null
          revoked_by?: string | null
          stopped_at?: string | null
          stopped_by?: string | null
          tenant_id?: string | null
          user_id: string
        }
        Update: {
          capability_groups?: string[] | null
          client_id?: string
          created_at?: string
          expires_at?: string
          id?: string
          label?: string
          last_used_at?: string | null
          limits?: NonNullable<Json>
          location_ids?: string[] | null
          revoke_reason?: string | null
          revoked_at?: string | null
          revoked_by?: string | null
          stopped_at?: string | null
          stopped_by?: string | null
          tenant_id?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "agent_grants_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "agent_clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_grants_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      agent_operations: {
        Row: {
          actor_user_id: string
          attempts: number
          authorization_basis: NonNullable<Json>
          client_label: string | null
          command: string
          completed_at: string | null
          created_at: string
          error: string | null
          grant_id: string | null
          id: string
          idempotency_key: string
          lease_until: string | null
          reported_approval: Json | null
          request: NonNullable<Json>
          result: Json | null
          status: string
          summary: NonNullable<Json>
          target_key: string | null
          tenant_id: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          actor_user_id: string
          attempts?: number
          authorization_basis?: NonNullable<Json>
          client_label?: string | null
          command: string
          completed_at?: string | null
          created_at?: string
          error?: string | null
          grant_id?: string | null
          id?: string
          idempotency_key: string
          lease_until?: string | null
          reported_approval?: Json | null
          request?: NonNullable<Json>
          result?: Json | null
          status?: string
          summary?: NonNullable<Json>
          target_key?: string | null
          tenant_id?: string | null
          updated_at?: string
        }
        Update: {
          actor_user_id?: string
          attempts?: number
          authorization_basis?: NonNullable<Json>
          client_label?: string | null
          command?: string
          completed_at?: string | null
          created_at?: string
          error?: string | null
          grant_id?: string | null
          id?: string
          idempotency_key?: string
          lease_until?: string | null
          reported_approval?: Json | null
          request?: NonNullable<Json>
          result?: Json | null
          status?: string
          summary?: NonNullable<Json>
          target_key?: string | null
          tenant_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "agent_operations_grant_id_fkey"
            columns: ["grant_id"]
            isOneToOne: false
            referencedRelation: "agent_grants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_operations_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      agent_tokens: {
        Row: {
          audience: string
          created_at: string
          expires_at: string
          grant_id: string
          kind: string
          replaced_at: string | null
          revoked_at: string | null
          token_hash: string
        }
        ComputedFields: never
        Insert: {
          audience: string
          created_at?: string
          expires_at: string
          grant_id: string
          kind: string
          replaced_at?: string | null
          revoked_at?: string | null
          token_hash: string
        }
        Update: {
          audience?: string
          created_at?: string
          expires_at?: string
          grant_id?: string
          kind?: string
          replaced_at?: string | null
          revoked_at?: string | null
          token_hash?: string
        }
        Relationships: [
          {
            foreignKeyName: "agent_tokens_grant_id_fkey"
            columns: ["grant_id"]
            isOneToOne: false
            referencedRelation: "agent_grants"
            referencedColumns: ["id"]
          },
        ]
      }
      assignments: {
        Row: {
          coach_user_id: string
          created_at: string
          description: string | null
          drill_video_id: string | null
          due_date: string | null
          duration_estimate_minutes: number | null
          family_id: string
          feedback: string | null
          id: string
          kid_id: string
          point_reward: number
          rating: number | null
          reviewed_at: string | null
          status: string
          submitted_at: string | null
          submitted_video_url: string | null
          tenant_id: string
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          coach_user_id: string
          created_at?: string
          description?: string | null
          drill_video_id?: string | null
          due_date?: string | null
          duration_estimate_minutes?: number | null
          family_id: string
          feedback?: string | null
          id?: string
          kid_id: string
          point_reward?: number
          rating?: number | null
          reviewed_at?: string | null
          status?: string
          submitted_at?: string | null
          submitted_video_url?: string | null
          tenant_id: string
          title: string
          updated_at?: string
        }
        Update: {
          coach_user_id?: string
          created_at?: string
          description?: string | null
          drill_video_id?: string | null
          due_date?: string | null
          duration_estimate_minutes?: number | null
          family_id?: string
          feedback?: string | null
          id?: string
          kid_id?: string
          point_reward?: number
          rating?: number | null
          reviewed_at?: string | null
          status?: string
          submitted_at?: string | null
          submitted_video_url?: string | null
          tenant_id?: string
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "assignments_drill_video_id_fkey"
            columns: ["drill_video_id"]
            isOneToOne: false
            referencedRelation: "videos"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "assignments_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "assignments_kid_id_fkey"
            columns: ["kid_id"]
            isOneToOne: false
            referencedRelation: "kids"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "assignments_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      assistant_interactions: {
        Row: {
          answer: string | null
          created_at: string
          id: string
          outcome: string
          question: string
          rating: number | null
          review_status: string
          role: string
          tenant_id: string | null
          tools: string[]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          answer?: string | null
          created_at?: string
          id?: string
          outcome: string
          question: string
          rating?: number | null
          review_status?: string
          role: string
          tenant_id?: string | null
          tools?: string[]
          user_id: string
        }
        Update: {
          answer?: string | null
          created_at?: string
          id?: string
          outcome?: string
          question?: string
          rating?: number | null
          review_status?: string
          role?: string
          tenant_id?: string | null
          tools?: string[]
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "assistant_interactions_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      assistant_knowledge: {
        Row: {
          active: boolean
          answer: string
          created_at: string
          created_by: string
          id: string
          question: string
          source_interaction_id: string | null
          tenant_id: string | null
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          answer: string
          created_at?: string
          created_by: string
          id?: string
          question: string
          source_interaction_id?: string | null
          tenant_id?: string | null
        }
        Update: {
          active?: boolean
          answer?: string
          created_at?: string
          created_by?: string
          id?: string
          question?: string
          source_interaction_id?: string | null
          tenant_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "assistant_knowledge_source_interaction_id_fkey"
            columns: ["source_interaction_id"]
            isOneToOne: false
            referencedRelation: "assistant_interactions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "assistant_knowledge_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      booking_creation_requests: {
        Row: {
          actor_id: string
          booking_id: string
          payload: NonNullable<Json>
          request_id: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          actor_id: string
          booking_id: string
          payload: NonNullable<Json>
          request_id: string
          tenant_id: string
        }
        Update: {
          actor_id?: string
          booking_id?: string
          payload?: NonNullable<Json>
          request_id?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "booking_creation_requests_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "booking_instructor_attribution"
            referencedColumns: ["booking_id"]
          },
          {
            foreignKeyName: "booking_creation_requests_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "booking_creation_requests_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      booking_friend_requests: {
        Row: {
          actor_id: string
          payload: NonNullable<Json>
          request_id: string
          result: NonNullable<Json>
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          actor_id: string
          payload: NonNullable<Json>
          request_id: string
          result: NonNullable<Json>
          tenant_id: string
        }
        Update: {
          actor_id?: string
          payload?: NonNullable<Json>
          request_id?: string
          result?: NonNullable<Json>
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "booking_friend_requests_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      booking_instructor_history: {
        Row: {
          actor_id: string
          actual_coach_id: string | null
          booking_id: string
          id: string
          location_id: string
          previous_coach_id: string | null
          reason: string
          recorded_at: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          actor_id: string
          actual_coach_id?: string | null
          booking_id: string
          id?: string
          location_id: string
          previous_coach_id?: string | null
          reason: string
          recorded_at?: string
          tenant_id: string
        }
        Update: {
          actor_id?: string
          actual_coach_id?: string | null
          booking_id?: string
          id?: string
          location_id?: string
          previous_coach_id?: string | null
          reason?: string
          recorded_at?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "booking_instructor_history_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "booking_instructor_attribution"
            referencedColumns: ["booking_id"]
          },
          {
            foreignKeyName: "booking_instructor_history_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "booking_instructor_history_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "locations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "booking_instructor_history_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      booking_reminder_log: {
        Row: {
          booking_id: string
          created_at: string
          id: string
          reminder_type: string
          sent_at: string
        }
        ComputedFields: never
        Insert: {
          booking_id: string
          created_at?: string
          id?: string
          reminder_type: string
          sent_at?: string
        }
        Update: {
          booking_id?: string
          created_at?: string
          id?: string
          reminder_type?: string
          sent_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "booking_reminder_log_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "booking_instructor_attribution"
            referencedColumns: ["booking_id"]
          },
          {
            foreignKeyName: "booking_reminder_log_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
        ]
      }
      booking_series: {
        Row: {
          created_at: string
          created_by: string
          id: string
          kid_id: string
          location_id: string
          request_id: string
          session_type_id: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by: string
          id?: string
          kid_id: string
          location_id: string
          request_id: string
          session_type_id: string
          tenant_id: string
        }
        Update: {
          created_at?: string
          created_by?: string
          id?: string
          kid_id?: string
          location_id?: string
          request_id?: string
          session_type_id?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "booking_series_kid_id_fkey"
            columns: ["kid_id"]
            isOneToOne: false
            referencedRelation: "kids"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "booking_series_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "locations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "booking_series_session_type_id_fkey"
            columns: ["session_type_id"]
            isOneToOne: false
            referencedRelation: "session_types"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "booking_series_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      booking_series_occurrences: {
        Row: {
          booking_id: string
          location_id: string
          occurrence_number: number
          original_start: string
          series_id: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          booking_id: string
          location_id: string
          occurrence_number: number
          original_start: string
          series_id: string
          tenant_id: string
        }
        Update: {
          booking_id?: string
          location_id?: string
          occurrence_number?: number
          original_start?: string
          series_id?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "booking_series_occurrences_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: true
            referencedRelation: "booking_instructor_attribution"
            referencedColumns: ["booking_id"]
          },
          {
            foreignKeyName: "booking_series_occurrences_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: true
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "booking_series_occurrences_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "locations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "booking_series_occurrences_series_id_fkey"
            columns: ["series_id"]
            isOneToOne: false
            referencedRelation: "booking_series"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "booking_series_occurrences_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      booking_waitlist: {
        Row: {
          claim_deadline: string | null
          claimed_booking_id: string | null
          coach_id: string
          created_at: string
          family_id: string
          id: string
          kid_id: string
          location_id: string
          notified_at: string | null
          position: number
          scheduled_end: string
          scheduled_start: string
          session_slot_key: string
          session_type_id: string
          status: string
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          claim_deadline?: string | null
          claimed_booking_id?: string | null
          coach_id: string
          created_at?: string
          family_id: string
          id?: string
          kid_id: string
          location_id: string
          notified_at?: string | null
          position: number
          scheduled_end: string
          scheduled_start: string
          session_slot_key: string
          session_type_id: string
          status?: string
          tenant_id: string
          updated_at?: string
        }
        Update: {
          claim_deadline?: string | null
          claimed_booking_id?: string | null
          coach_id?: string
          created_at?: string
          family_id?: string
          id?: string
          kid_id?: string
          location_id?: string
          notified_at?: string | null
          position?: number
          scheduled_end?: string
          scheduled_start?: string
          session_slot_key?: string
          session_type_id?: string
          status?: string
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "booking_waitlist_claimed_booking_id_fkey"
            columns: ["claimed_booking_id"]
            isOneToOne: false
            referencedRelation: "booking_instructor_attribution"
            referencedColumns: ["booking_id"]
          },
          {
            foreignKeyName: "booking_waitlist_claimed_booking_id_fkey"
            columns: ["claimed_booking_id"]
            isOneToOne: false
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "booking_waitlist_coach_id_fkey"
            columns: ["coach_id"]
            isOneToOne: false
            referencedRelation: "coaches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "booking_waitlist_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "booking_waitlist_kid_id_fkey"
            columns: ["kid_id"]
            isOneToOne: false
            referencedRelation: "kids"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "booking_waitlist_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "locations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "booking_waitlist_session_type_id_fkey"
            columns: ["session_type_id"]
            isOneToOne: false
            referencedRelation: "session_types"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "booking_waitlist_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      bookings: {
        Row: {
          actual_coach_id: string | null
          attended_at: string | null
          cage_number: string | null
          cancellation_reason: string | null
          cancelled_at: string | null
          coach_id: string | null
          created_at: string
          crm_prospect_id: string | null
          guest_email: string | null
          guest_name: string | null
          guest_phone: string | null
          id: string
          is_guest: boolean
          kid_id: string | null
          lead_appointment_id: string | null
          location_id: string
          notes: string | null
          scheduled_end: string
          scheduled_start: string
          session_credit_restored: boolean
          session_type_id: string
          status: string
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          actual_coach_id?: string | null
          attended_at?: string | null
          cage_number?: string | null
          cancellation_reason?: string | null
          cancelled_at?: string | null
          coach_id?: string | null
          created_at?: string
          crm_prospect_id?: string | null
          guest_email?: string | null
          guest_name?: string | null
          guest_phone?: string | null
          id?: string
          is_guest?: boolean
          kid_id?: string | null
          lead_appointment_id?: string | null
          location_id: string
          notes?: string | null
          scheduled_end: string
          scheduled_start: string
          session_credit_restored?: boolean
          session_type_id: string
          status?: string
          tenant_id: string
          updated_at?: string
        }
        Update: {
          actual_coach_id?: string | null
          attended_at?: string | null
          cage_number?: string | null
          cancellation_reason?: string | null
          cancelled_at?: string | null
          coach_id?: string | null
          created_at?: string
          crm_prospect_id?: string | null
          guest_email?: string | null
          guest_name?: string | null
          guest_phone?: string | null
          id?: string
          is_guest?: boolean
          kid_id?: string | null
          lead_appointment_id?: string | null
          location_id?: string
          notes?: string | null
          scheduled_end?: string
          scheduled_start?: string
          session_credit_restored?: boolean
          session_type_id?: string
          status?: string
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "bookings_coach_id_fkey"
            columns: ["coach_id"]
            isOneToOne: false
            referencedRelation: "coaches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bookings_crm_prospect_id_fkey"
            columns: ["crm_prospect_id"]
            isOneToOne: false
            referencedRelation: "crm_threads"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bookings_kid_id_fkey"
            columns: ["kid_id"]
            isOneToOne: false
            referencedRelation: "kids"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bookings_lead_appointment_id_fkey"
            columns: ["lead_appointment_id"]
            isOneToOne: false
            referencedRelation: "crm_lead_appointments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bookings_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "locations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bookings_session_type_id_fkey"
            columns: ["session_type_id"]
            isOneToOne: false
            referencedRelation: "session_types"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bookings_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      camp_draft_receipts: {
        Row: {
          actor_id: string
          event_id: string
          payload: NonNullable<Json>
          request_id: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          actor_id: string
          event_id: string
          payload: NonNullable<Json>
          request_id: string
          tenant_id: string
        }
        Update: {
          actor_id?: string
          event_id?: string
          payload?: NonNullable<Json>
          request_id?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "camp_draft_receipts_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "camp_events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "camp_draft_receipts_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      camp_enrollments: {
        Row: {
          confirmation_id: string
          event_id: string
          fulfilled_at: string
          id: string
          kid_id: string
          location_id: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          confirmation_id: string
          event_id: string
          fulfilled_at?: string
          id?: string
          kid_id: string
          location_id: string
          tenant_id: string
        }
        Update: {
          confirmation_id?: string
          event_id?: string
          fulfilled_at?: string
          id?: string
          kid_id?: string
          location_id?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "camp_enrollments_confirmation_id_fkey"
            columns: ["confirmation_id"]
            isOneToOne: true
            referencedRelation: "camp_purchase_confirmations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "camp_enrollments_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "camp_events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "camp_enrollments_kid_id_fkey"
            columns: ["kid_id"]
            isOneToOne: false
            referencedRelation: "kids"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "camp_enrollments_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "locations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "camp_enrollments_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      camp_event_days: {
        Row: {
          cage_number: string | null
          day_number: number
          ends_at: string
          event_id: string
          id: string
          location_id: string
          starts_at: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          cage_number?: string | null
          day_number: number
          ends_at: string
          event_id: string
          id?: string
          location_id: string
          starts_at: string
          tenant_id: string
        }
        Update: {
          cage_number?: string | null
          day_number?: number
          ends_at?: string
          event_id?: string
          id?: string
          location_id?: string
          starts_at?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "camp_event_days_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "camp_events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "camp_event_days_location_id_cage_number_fkey"
            columns: ["location_id", "cage_number"]
            isOneToOne: false
            referencedRelation: "scheduling_resources"
            referencedColumns: ["location_id", "cage_number"]
          },
          {
            foreignKeyName: "camp_event_days_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "locations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "camp_event_days_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      camp_events: {
        Row: {
          capacity: number
          created_at: string
          created_by: string
          financial_policy_approved_at: string | null
          financial_policy_approved_by: string | null
          financial_policy_reference: string | null
          id: string
          location_id: string
          name: string
          offering_category: string
          sales_enabled: boolean
          session_type_id: string
          status: string
          tenant_id: string
          updated_at: string
          updated_by: string
          version: number
        }
        ComputedFields: never
        Insert: {
          capacity: number
          created_at?: string
          created_by: string
          financial_policy_approved_at?: string | null
          financial_policy_approved_by?: string | null
          financial_policy_reference?: string | null
          id?: string
          location_id: string
          name: string
          offering_category: string
          sales_enabled?: boolean
          session_type_id: string
          status?: string
          tenant_id: string
          updated_at?: string
          updated_by: string
          version?: number
        }
        Update: {
          capacity?: number
          created_at?: string
          created_by?: string
          financial_policy_approved_at?: string | null
          financial_policy_approved_by?: string | null
          financial_policy_reference?: string | null
          id?: string
          location_id?: string
          name?: string
          offering_category?: string
          sales_enabled?: boolean
          session_type_id?: string
          status?: string
          tenant_id?: string
          updated_at?: string
          updated_by?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "camp_events_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "locations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "camp_events_session_type_id_fkey"
            columns: ["session_type_id"]
            isOneToOne: false
            referencedRelation: "session_types"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "camp_events_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      camp_purchase_confirmations: {
        Row: {
          confirmed_at: string
          event_id: string
          external_reference: string
          id: string
          kid_id: string
          status: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          confirmed_at?: string
          event_id: string
          external_reference: string
          id?: string
          kid_id: string
          status: string
          tenant_id: string
        }
        Update: {
          confirmed_at?: string
          event_id?: string
          external_reference?: string
          id?: string
          kid_id?: string
          status?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "camp_purchase_confirmations_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "camp_events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "camp_purchase_confirmations_kid_id_fkey"
            columns: ["kid_id"]
            isOneToOne: false
            referencedRelation: "kids"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "camp_purchase_confirmations_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      camp_roster_entries: {
        Row: {
          booking_id: string
          day_id: string
          enrollment_id: string
          location_id: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          booking_id: string
          day_id: string
          enrollment_id: string
          location_id: string
          tenant_id: string
        }
        Update: {
          booking_id?: string
          day_id?: string
          enrollment_id?: string
          location_id?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "camp_roster_entries_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: true
            referencedRelation: "booking_instructor_attribution"
            referencedColumns: ["booking_id"]
          },
          {
            foreignKeyName: "camp_roster_entries_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: true
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "camp_roster_entries_day_id_fkey"
            columns: ["day_id"]
            isOneToOne: false
            referencedRelation: "camp_event_days"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "camp_roster_entries_enrollment_id_fkey"
            columns: ["enrollment_id"]
            isOneToOne: false
            referencedRelation: "camp_enrollments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "camp_roster_entries_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "locations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "camp_roster_entries_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      coach_availability: {
        Row: {
          coach_id: string
          created_at: string
          day_of_week: number
          effective_from: string | null
          effective_until: string | null
          end_time: string
          id: string
          is_recurring: boolean
          location_id: string
          start_time: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          coach_id: string
          created_at?: string
          day_of_week: number
          effective_from?: string | null
          effective_until?: string | null
          end_time: string
          id?: string
          is_recurring?: boolean
          location_id: string
          start_time: string
          tenant_id: string
        }
        Update: {
          coach_id?: string
          created_at?: string
          day_of_week?: number
          effective_from?: string | null
          effective_until?: string | null
          end_time?: string
          id?: string
          is_recurring?: boolean
          location_id?: string
          start_time?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "coach_availability_coach_id_fkey"
            columns: ["coach_id"]
            isOneToOne: false
            referencedRelation: "coaches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "coach_availability_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "locations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "coach_availability_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      coach_locations: {
        Row: {
          coach_id: string
          created_at: string
          id: string
          is_primary: boolean
          location_id: string
        }
        ComputedFields: never
        Insert: {
          coach_id: string
          created_at?: string
          id?: string
          is_primary?: boolean
          location_id: string
        }
        Update: {
          coach_id?: string
          created_at?: string
          id?: string
          is_primary?: boolean
          location_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "coach_locations_coach_id_fkey"
            columns: ["coach_id"]
            isOneToOne: false
            referencedRelation: "coaches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "coach_locations_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "locations"
            referencedColumns: ["id"]
          },
        ]
      }
      coach_messages: {
        Row: {
          created_at: string
          id: string
          label: string | null
          message_text: string | null
          recipient_coach_user_id: string | null
          recipient_family_id: string
          recipient_kid_id: string
          sender_display: string | null
          sender_user_id: string
          tenant_id: string
          updated_at: string
          video_id: string | null
          viewed_at: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          label?: string | null
          message_text?: string | null
          recipient_coach_user_id?: string | null
          recipient_family_id: string
          recipient_kid_id: string
          sender_display?: string | null
          sender_user_id: string
          tenant_id: string
          updated_at?: string
          video_id?: string | null
          viewed_at?: string | null
        }
        Update: {
          created_at?: string
          id?: string
          label?: string | null
          message_text?: string | null
          recipient_coach_user_id?: string | null
          recipient_family_id?: string
          recipient_kid_id?: string
          sender_display?: string | null
          sender_user_id?: string
          tenant_id?: string
          updated_at?: string
          video_id?: string | null
          viewed_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "coach_messages_recipient_family_id_fkey"
            columns: ["recipient_family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "coach_messages_recipient_kid_id_fkey"
            columns: ["recipient_kid_id"]
            isOneToOne: false
            referencedRelation: "kids"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "coach_messages_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "coach_messages_video_id_fkey"
            columns: ["video_id"]
            isOneToOne: false
            referencedRelation: "videos"
            referencedColumns: ["id"]
          },
        ]
      }
      coaches: {
        Row: {
          avatar_url: string | null
          bio: string | null
          capabilities: NonNullable<Json>
          created_at: string
          first_name: string
          id: string
          is_active: boolean
          last_name: string
          original_hire_date: string | null
          primary_location_id: string | null
          specialty: string | null
          tenant_id: string
          updated_at: string
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          avatar_url?: string | null
          bio?: string | null
          capabilities?: NonNullable<Json>
          created_at?: string
          first_name: string
          id?: string
          is_active?: boolean
          last_name: string
          original_hire_date?: string | null
          primary_location_id?: string | null
          specialty?: string | null
          tenant_id: string
          updated_at?: string
          user_id?: string | null
        }
        Update: {
          avatar_url?: string | null
          bio?: string | null
          capabilities?: NonNullable<Json>
          created_at?: string
          first_name?: string
          id?: string
          is_active?: boolean
          last_name?: string
          original_hire_date?: string | null
          primary_location_id?: string | null
          specialty?: string | null
          tenant_id?: string
          updated_at?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "coaches_primary_location_id_fkey"
            columns: ["primary_location_id"]
            isOneToOne: false
            referencedRelation: "locations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "coaches_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      coaching_audit: {
        Row: {
          action: string
          actor_id: string
          created_at: string
          id: string
          record_id: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          action: string
          actor_id: string
          created_at?: string
          id?: string
          record_id: string
          tenant_id: string
        }
        Update: {
          action?: string
          actor_id?: string
          created_at?: string
          id?: string
          record_id?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "coaching_audit_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      coaching_measurements: {
        Row: {
          average_ev: number
          booking_id: string
          correction_reason: string | null
          created_at: string
          id: string
          kid_id: string
          location_id: string
          peak_ev: number
          recorded_by: string
          recorded_on: string
          replaces_id: string | null
          source: string
          tenant_id: string
          unit: string
        }
        ComputedFields: never
        Insert: {
          average_ev: number
          booking_id: string
          correction_reason?: string | null
          created_at?: string
          id?: string
          kid_id: string
          location_id: string
          peak_ev: number
          recorded_by: string
          recorded_on: string
          replaces_id?: string | null
          source?: string
          tenant_id: string
          unit: string
        }
        Update: {
          average_ev?: number
          booking_id?: string
          correction_reason?: string | null
          created_at?: string
          id?: string
          kid_id?: string
          location_id?: string
          peak_ev?: number
          recorded_by?: string
          recorded_on?: string
          replaces_id?: string | null
          source?: string
          tenant_id?: string
          unit?: string
        }
        Relationships: [
          {
            foreignKeyName: "coaching_measurements_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "booking_instructor_attribution"
            referencedColumns: ["booking_id"]
          },
          {
            foreignKeyName: "coaching_measurements_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "coaching_measurements_kid_id_fkey"
            columns: ["kid_id"]
            isOneToOne: false
            referencedRelation: "kids"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "coaching_measurements_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "locations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "coaching_measurements_replaces_id_fkey"
            columns: ["replaces_id"]
            isOneToOne: true
            referencedRelation: "coaching_measurements"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "coaching_measurements_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      coaching_write_receipts: {
        Row: {
          actor_id: string
          kind: string
          payload: NonNullable<Json>
          request_id: string
          result: NonNullable<Json>
          subject: string
        }
        ComputedFields: never
        Insert: {
          actor_id: string
          kind: string
          payload: NonNullable<Json>
          request_id: string
          result: NonNullable<Json>
          subject: string
        }
        Update: {
          actor_id?: string
          kind?: string
          payload?: NonNullable<Json>
          request_id?: string
          result?: NonNullable<Json>
          subject?: string
        }
        Relationships: []
      }
      crm_actions: {
        Row: {
          actor: string | null
          created_at: string
          key: string
          location_id: string
          payload: NonNullable<Json>
          result: Json | null
          state: string
          tenant_id: string
          thread_id: string | null
        }
        ComputedFields: never
        Insert: {
          actor?: string | null
          created_at?: string
          key: string
          location_id: string
          payload: NonNullable<Json>
          result?: Json | null
          state?: string
          tenant_id: string
          thread_id?: string | null
        }
        Update: {
          actor?: string | null
          created_at?: string
          key?: string
          location_id?: string
          payload?: NonNullable<Json>
          result?: Json | null
          state?: string
          tenant_id?: string
          thread_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "crm_actions_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "crm_locations"
            referencedColumns: ["location_id"]
          },
          {
            foreignKeyName: "crm_actions_thread_id_fkey"
            columns: ["thread_id"]
            isOneToOne: false
            referencedRelation: "crm_threads"
            referencedColumns: ["id"]
          },
        ]
      }
      crm_activity: {
        Row: {
          actor: string | null
          created_at: string
          evidence: NonNullable<Json>
          id: string
          kind: string
          location_id: string
          tenant_id: string
          thread_id: string | null
        }
        ComputedFields: never
        Insert: {
          actor?: string | null
          created_at?: string
          evidence: NonNullable<Json>
          id?: string
          kind: string
          location_id: string
          tenant_id: string
          thread_id?: string | null
        }
        Update: {
          actor?: string | null
          created_at?: string
          evidence?: NonNullable<Json>
          id?: string
          kind?: string
          location_id?: string
          tenant_id?: string
          thread_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "crm_activity_thread_id_fkey"
            columns: ["thread_id"]
            isOneToOne: false
            referencedRelation: "crm_threads"
            referencedColumns: ["id"]
          },
        ]
      }
      crm_channel_connection_leases: {
        Row: {
          expires_at: string
          lease_id: string
          location_id: string
        }
        ComputedFields: never
        Insert: {
          expires_at: string
          lease_id: string
          location_id: string
        }
        Update: {
          expires_at?: string
          lease_id?: string
          location_id?: string
        }
        Relationships: []
      }
      crm_channel_connections: {
        Row: {
          encrypted_credential: string
          info: NonNullable<Json>
          location_id: string
          revision: number
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          encrypted_credential: string
          info: NonNullable<Json>
          location_id: string
          revision?: number
          tenant_id: string
          updated_at?: string
        }
        Update: {
          encrypted_credential?: string
          info?: NonNullable<Json>
          location_id?: string
          revision?: number
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "crm_channel_connections_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: true
            referencedRelation: "crm_locations"
            referencedColumns: ["location_id"]
          },
          {
            foreignKeyName: "crm_channel_connections_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      crm_channel_diagnostics: {
        Row: {
          action: string
          actor_id: string | null
          category: string
          channel: string
          correlation_id: string
          created_at: string
          evidence_id: string | null
          id: string
          location_id: string
          outcome: string
          stage: string
          system_identity: string | null
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          action: string
          actor_id?: string | null
          category: string
          channel: string
          correlation_id: string
          created_at?: string
          evidence_id?: string | null
          id?: string
          location_id: string
          outcome: string
          stage: string
          system_identity?: string | null
          tenant_id: string
        }
        Update: {
          action?: string
          actor_id?: string | null
          category?: string
          channel?: string
          correlation_id?: string
          created_at?: string
          evidence_id?: string | null
          id?: string
          location_id?: string
          outcome?: string
          stage?: string
          system_identity?: string | null
          tenant_id?: string
        }
        Relationships: []
      }
      crm_contact_lists: {
        Row: {
          filters: NonNullable<Json>
          id: string
          location_id: string
          name: string
          scope: string
          tenant_id: string
          updated_at: string
          user_id: string
          version: number
        }
        ComputedFields: never
        Insert: {
          filters: NonNullable<Json>
          id: string
          location_id: string
          name: string
          scope?: string
          tenant_id: string
          updated_at?: string
          user_id: string
          version?: number
        }
        Update: {
          filters?: NonNullable<Json>
          id?: string
          location_id?: string
          name?: string
          scope?: string
          tenant_id?: string
          updated_at?: string
          user_id?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "crm_contact_lists_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "crm_locations"
            referencedColumns: ["location_id"]
          },
          {
            foreignKeyName: "crm_contact_lists_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      crm_contact_profiles: {
        Row: {
          contact_id: string
          data: NonNullable<Json>
          location_id: string
          updated_at: string
          updated_by: string | null
          version: number
        }
        ComputedFields: never
        Insert: {
          contact_id: string
          data?: NonNullable<Json>
          location_id: string
          updated_at?: string
          updated_by?: string | null
          version?: number
        }
        Update: {
          contact_id?: string
          data?: NonNullable<Json>
          location_id?: string
          updated_at?: string
          updated_by?: string | null
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "crm_contact_profiles_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "crm_locations"
            referencedColumns: ["location_id"]
          },
        ]
      }
      crm_evaluation_openings: {
        Row: {
          cage_number: string
          coach_id: string
          ends_at: string
          id: string
          location_id: string
          session_type_id: string
          starts_at: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          cage_number: string
          coach_id: string
          ends_at: string
          id?: string
          location_id: string
          session_type_id: string
          starts_at: string
          tenant_id: string
        }
        Update: {
          cage_number?: string
          coach_id?: string
          ends_at?: string
          id?: string
          location_id?: string
          session_type_id?: string
          starts_at?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "crm_evaluation_openings_coach_id_fkey"
            columns: ["coach_id"]
            isOneToOne: false
            referencedRelation: "coaches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "crm_evaluation_openings_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "crm_locations"
            referencedColumns: ["location_id"]
          },
          {
            foreignKeyName: "crm_evaluation_openings_session_type_id_fkey"
            columns: ["session_type_id"]
            isOneToOne: false
            referencedRelation: "session_types"
            referencedColumns: ["id"]
          },
        ]
      }
      crm_evaluation_services: {
        Row: {
          location_id: string
          session_type_id: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          location_id: string
          session_type_id: string
          tenant_id: string
        }
        Update: {
          location_id?: string
          session_type_id?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "crm_evaluation_services_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "crm_locations"
            referencedColumns: ["location_id"]
          },
          {
            foreignKeyName: "crm_evaluation_services_session_type_id_fkey"
            columns: ["session_type_id"]
            isOneToOne: false
            referencedRelation: "session_types"
            referencedColumns: ["id"]
          },
        ]
      }
      crm_google_mailboxes: {
        Row: {
          busy_until: string | null
          encrypted_grant: string | null
          epoch: string
          info: NonNullable<Json>
          lease_id: string | null
          location_id: string
          revision: number
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          busy_until?: string | null
          encrypted_grant?: string | null
          epoch?: string
          info?: NonNullable<Json>
          lease_id?: string | null
          location_id: string
          revision?: number
          tenant_id: string
          updated_at?: string
        }
        Update: {
          busy_until?: string | null
          encrypted_grant?: string | null
          epoch?: string
          info?: NonNullable<Json>
          lease_id?: string | null
          location_id?: string
          revision?: number
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "crm_google_mailboxes_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: true
            referencedRelation: "crm_locations"
            referencedColumns: ["location_id"]
          },
          {
            foreignKeyName: "crm_google_mailboxes_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      crm_google_oauth_states: {
        Row: {
          actor_id: string
          correlation_id: string
          encrypted_verifier: string
          expires_at: string
          id: string
          location_id: string
          redirect_uri: string
          revision: number
          session_hash: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          actor_id: string
          correlation_id?: string
          encrypted_verifier: string
          expires_at?: string
          id: string
          location_id: string
          redirect_uri: string
          revision: number
          session_hash: string
          tenant_id: string
        }
        Update: {
          actor_id?: string
          correlation_id?: string
          encrypted_verifier?: string
          expires_at?: string
          id?: string
          location_id?: string
          redirect_uri?: string
          revision?: number
          session_hash?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "crm_google_oauth_states_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "crm_google_mailboxes"
            referencedColumns: ["location_id"]
          },
          {
            foreignKeyName: "crm_google_oauth_states_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      crm_google_send_attempts: {
        Row: {
          actor_id: string
          created_at: string
          epoch: string
          id: string
          location_id: string
          message_id: string
          payload_hash: string
          provider_id: string | null
          rfc_message_id: string
          status: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          actor_id: string
          created_at?: string
          epoch: string
          id: string
          location_id: string
          message_id: string
          payload_hash: string
          provider_id?: string | null
          rfc_message_id: string
          status: string
          tenant_id: string
        }
        Update: {
          actor_id?: string
          created_at?: string
          epoch?: string
          id?: string
          location_id?: string
          message_id?: string
          payload_hash?: string
          provider_id?: string | null
          rfc_message_id?: string
          status?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "crm_google_send_attempts_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "crm_google_mailboxes"
            referencedColumns: ["location_id"]
          },
          {
            foreignKeyName: "crm_google_send_attempts_message_id_fkey"
            columns: ["message_id"]
            isOneToOne: false
            referencedRelation: "crm_suite_records"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "crm_google_send_attempts_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      crm_ingress_events: {
        Row: {
          event_id: string
          history: NonNullable<Json>
          location_id: string | null
          payload: NonNullable<Json>
          provider: string
          reason: string | null
          received_at: string
          source_id: string | null
          status: string
          thread_id: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          event_id: string
          history?: NonNullable<Json>
          location_id?: string | null
          payload: NonNullable<Json>
          provider: string
          reason?: string | null
          received_at?: string
          source_id?: string | null
          status?: string
          thread_id?: string | null
          updated_at?: string
        }
        Update: {
          event_id?: string
          history?: NonNullable<Json>
          location_id?: string | null
          payload?: NonNullable<Json>
          provider?: string
          reason?: string | null
          received_at?: string
          source_id?: string | null
          status?: string
          thread_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "crm_ingress_events_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "crm_locations"
            referencedColumns: ["location_id"]
          },
          {
            foreignKeyName: "crm_ingress_events_source_id_fkey"
            columns: ["source_id"]
            isOneToOne: false
            referencedRelation: "crm_suite_records"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "crm_ingress_events_thread_id_fkey"
            columns: ["thread_id"]
            isOneToOne: false
            referencedRelation: "crm_threads"
            referencedColumns: ["id"]
          },
        ]
      }
      crm_internal_tasks: {
        Row: {
          completed_at: string | null
          due_at: string
          id: string
          kid_id: string
          kind: string
          location_id: string
          reason: string
          status: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          completed_at?: string | null
          due_at: string
          id?: string
          kid_id: string
          kind?: string
          location_id: string
          reason: string
          status?: string
          tenant_id: string
        }
        Update: {
          completed_at?: string | null
          due_at?: string
          id?: string
          kid_id?: string
          kind?: string
          location_id?: string
          reason?: string
          status?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "crm_internal_tasks_kid_id_fkey"
            columns: ["kid_id"]
            isOneToOne: false
            referencedRelation: "kids"
            referencedColumns: ["id"]
          },
        ]
      }
      crm_lead_appointments: {
        Row: {
          after_minutes: number
          before_minutes: number
          booking_id: string
          calendar_id: string
          calendar_snapshot: NonNullable<Json>
          id: string
          payload: NonNullable<Json>
          request_key: string
          thread_id: string
          token_hash: string
        }
        ComputedFields: never
        Insert: {
          after_minutes: number
          before_minutes: number
          booking_id: string
          calendar_id: string
          calendar_snapshot: NonNullable<Json>
          id: string
          payload: NonNullable<Json>
          request_key: string
          thread_id: string
          token_hash: string
        }
        Update: {
          after_minutes?: number
          before_minutes?: number
          booking_id?: string
          calendar_id?: string
          calendar_snapshot?: NonNullable<Json>
          id?: string
          payload?: NonNullable<Json>
          request_key?: string
          thread_id?: string
          token_hash?: string
        }
        Relationships: [
          {
            foreignKeyName: "crm_lead_appointments_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: true
            referencedRelation: "booking_instructor_attribution"
            referencedColumns: ["booking_id"]
          },
          {
            foreignKeyName: "crm_lead_appointments_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: true
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "crm_lead_appointments_calendar_id_fkey"
            columns: ["calendar_id"]
            isOneToOne: false
            referencedRelation: "crm_lead_calendars"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "crm_lead_appointments_thread_id_fkey"
            columns: ["thread_id"]
            isOneToOne: false
            referencedRelation: "crm_threads"
            referencedColumns: ["id"]
          },
        ]
      }
      crm_lead_booking_limits: {
        Row: {
          attempts: number
          bucket: string
          created_at: string
          day: string
          id: string
          subject_hash: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          bucket: string
          created_at?: string
          day: string
          id?: string
          subject_hash: string
          updated_at?: string
        }
        Update: {
          attempts?: number
          bucket?: string
          created_at?: string
          day?: string
          id?: string
          subject_hash?: string
          updated_at?: string
        }
        Relationships: []
      }
      crm_lead_calendars: {
        Row: {
          data: NonNullable<Json>
          id: string
          location_id: string
          slug: string
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          data: NonNullable<Json>
          id?: string
          location_id: string
          slug: string
          tenant_id: string
          updated_at?: string
        }
        Update: {
          data?: NonNullable<Json>
          id?: string
          location_id?: string
          slug?: string
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "crm_lead_calendars_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "crm_locations"
            referencedColumns: ["location_id"]
          },
          {
            foreignKeyName: "crm_lead_calendars_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      crm_lead_receipts: {
        Row: {
          appointment_id: string
          key: string
          payload: NonNullable<Json>
          result: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          appointment_id: string
          key: string
          payload: NonNullable<Json>
          result: NonNullable<Json>
        }
        Update: {
          appointment_id?: string
          key?: string
          payload?: NonNullable<Json>
          result?: NonNullable<Json>
        }
        Relationships: [
          {
            foreignKeyName: "crm_lead_receipts_appointment_id_fkey"
            columns: ["appointment_id"]
            isOneToOne: false
            referencedRelation: "crm_lead_appointments"
            referencedColumns: ["id"]
          },
        ]
      }
      crm_locations: {
        Row: {
          account_sid: string | null
          callback_owner: string | null
          connection: string
          credential_ref: string | null
          dispatch_policy: Json | null
          location_id: string
          sender: string | null
          tenant_id: string
          timezone: string
          webhook_url: string | null
          workflow: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          account_sid?: string | null
          callback_owner?: string | null
          connection?: string
          credential_ref?: string | null
          dispatch_policy?: Json | null
          location_id: string
          sender?: string | null
          tenant_id: string
          timezone: string
          webhook_url?: string | null
          workflow?: NonNullable<Json>
        }
        Update: {
          account_sid?: string | null
          callback_owner?: string | null
          connection?: string
          credential_ref?: string | null
          dispatch_policy?: Json | null
          location_id?: string
          sender?: string | null
          tenant_id?: string
          timezone?: string
          webhook_url?: string | null
          workflow?: NonNullable<Json>
        }
        Relationships: [
          {
            foreignKeyName: "crm_locations_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: true
            referencedRelation: "locations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "crm_locations_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      crm_messaging_actions: {
        Row: {
          action: string
          actor_id: string
          channel: string
          created_at: string
          fingerprint: string
          id: string
          location_id: string
        }
        ComputedFields: never
        Insert: {
          action: string
          actor_id: string
          channel: string
          created_at?: string
          fingerprint: string
          id: string
          location_id: string
        }
        Update: {
          action?: string
          actor_id?: string
          channel?: string
          created_at?: string
          fingerprint?: string
          id?: string
          location_id?: string
        }
        Relationships: []
      }
      crm_messaging_attempts: {
        Row: {
          actor_id: string
          attempted_at: string | null
          body: string
          callback_url: string | null
          channel: string
          created_at: string
          endpoint: string
          fingerprint: string
          generation: string
          id: string
          lifecycle_revision: number
          location_id: string
          mode: string
          provider_id: string | null
          provider_thread: string | null
          rfc_message_id: string | null
          sender: string
          status: string
          subject: string | null
          tenant_id: string
          thread_id: string
        }
        ComputedFields: never
        Insert: {
          actor_id: string
          attempted_at?: string | null
          body: string
          callback_url?: string | null
          channel: string
          created_at?: string
          endpoint: string
          fingerprint: string
          generation: string
          id: string
          lifecycle_revision: number
          location_id: string
          mode: string
          provider_id?: string | null
          provider_thread?: string | null
          rfc_message_id?: string | null
          sender: string
          status: string
          subject?: string | null
          tenant_id: string
          thread_id: string
        }
        Update: {
          actor_id?: string
          attempted_at?: string | null
          body?: string
          callback_url?: string | null
          channel?: string
          created_at?: string
          endpoint?: string
          fingerprint?: string
          generation?: string
          id?: string
          lifecycle_revision?: number
          location_id?: string
          mode?: string
          provider_id?: string | null
          provider_thread?: string | null
          rfc_message_id?: string | null
          sender?: string
          status?: string
          subject?: string | null
          tenant_id?: string
          thread_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "crm_messaging_attempts_location_id_channel_fkey"
            columns: ["location_id", "channel"]
            isOneToOne: false
            referencedRelation: "crm_messaging_channels"
            referencedColumns: ["location_id", "channel"]
          },
          {
            foreignKeyName: "crm_messaging_attempts_thread_id_fkey"
            columns: ["thread_id"]
            isOneToOne: false
            referencedRelation: "crm_threads"
            referencedColumns: ["id"]
          },
        ]
      }
      crm_messaging_channels: {
        Row: {
          callback_url: string | null
          channel: string
          enabled_after: string
          evidence_after: string
          expires_at: string | null
          generation: string
          location_id: string
          mode: string
          number_sid: string | null
          policy: NonNullable<Json>
          resume_mode: string | null
          revision: number
          sender: string
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          callback_url?: string | null
          channel: string
          enabled_after?: string
          evidence_after?: string
          expires_at?: string | null
          generation: string
          location_id: string
          mode?: string
          number_sid?: string | null
          policy?: NonNullable<Json>
          resume_mode?: string | null
          revision?: number
          sender: string
          tenant_id: string
          updated_at?: string
        }
        Update: {
          callback_url?: string | null
          channel?: string
          enabled_after?: string
          evidence_after?: string
          expires_at?: string | null
          generation?: string
          location_id?: string
          mode?: string
          number_sid?: string | null
          policy?: NonNullable<Json>
          resume_mode?: string | null
          revision?: number
          sender?: string
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "crm_messaging_channels_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "crm_locations"
            referencedColumns: ["location_id"]
          },
          {
            foreignKeyName: "crm_messaging_channels_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      crm_messaging_receipts: {
        Row: {
          channel: string
          created_at: string
          event_kind: string
          location_id: string
          provider_id: string
        }
        ComputedFields: never
        Insert: {
          channel: string
          created_at?: string
          event_kind: string
          location_id: string
          provider_id: string
        }
        Update: {
          channel?: string
          created_at?: string
          event_kind?: string
          location_id?: string
          provider_id?: string
        }
        Relationships: []
      }
      crm_messaging_test_recipients: {
        Row: {
          approved_at: string
          approved_by: string
          channel: string
          endpoint: string
          generation: string
          location_id: string
          thread_id: string
          timezone: string
        }
        ComputedFields: never
        Insert: {
          approved_at?: string
          approved_by: string
          channel: string
          endpoint: string
          generation: string
          location_id: string
          thread_id: string
          timezone: string
        }
        Update: {
          approved_at?: string
          approved_by?: string
          channel?: string
          endpoint?: string
          generation?: string
          location_id?: string
          thread_id?: string
          timezone?: string
        }
        Relationships: [
          {
            foreignKeyName: "crm_messaging_test_recipients_location_id_channel_fkey"
            columns: ["location_id", "channel"]
            isOneToOne: false
            referencedRelation: "crm_messaging_channels"
            referencedColumns: ["location_id", "channel"]
          },
          {
            foreignKeyName: "crm_messaging_test_recipients_thread_id_fkey"
            columns: ["thread_id"]
            isOneToOne: false
            referencedRelation: "crm_threads"
            referencedColumns: ["id"]
          },
        ]
      }
      crm_operators: {
        Row: {
          access_role: string
          can_export: boolean
          location_id: string
          tenant_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          access_role: string
          can_export?: boolean
          location_id: string
          tenant_id: string
          user_id: string
        }
        Update: {
          access_role?: string
          can_export?: boolean
          location_id?: string
          tenant_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "crm_operators_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "crm_locations"
            referencedColumns: ["location_id"]
          },
          {
            foreignKeyName: "crm_operators_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      crm_outbox: {
        Row: {
          attempted_at: string | null
          author: string
          body: string
          created_at: string
          id: string
          location_id: string
          logical_key: string
          provider_sid: string | null
          purpose: string
          reason: string | null
          revision: number
          scheduled_at: string | null
          status: string
          tenant_id: string
          thread_id: string
        }
        ComputedFields: never
        Insert: {
          attempted_at?: string | null
          author: string
          body: string
          created_at?: string
          id?: string
          location_id: string
          logical_key: string
          provider_sid?: string | null
          purpose?: string
          reason?: string | null
          revision: number
          scheduled_at?: string | null
          status?: string
          tenant_id: string
          thread_id: string
        }
        Update: {
          attempted_at?: string | null
          author?: string
          body?: string
          created_at?: string
          id?: string
          location_id?: string
          logical_key?: string
          provider_sid?: string | null
          purpose?: string
          reason?: string | null
          revision?: number
          scheduled_at?: string | null
          status?: string
          tenant_id?: string
          thread_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "crm_outbox_thread_id_fkey"
            columns: ["thread_id"]
            isOneToOne: false
            referencedRelation: "crm_threads"
            referencedColumns: ["id"]
          },
        ]
      }
      crm_pilot_attempts: {
        Row: {
          finished_at: string | null
          id: string
          location_id: string
          outbox_id: string
          phase: string
          policy_revision: number
          request: NonNullable<Json>
          result: Json | null
          started_at: string | null
        }
        ComputedFields: never
        Insert: {
          finished_at?: string | null
          id?: string
          location_id: string
          outbox_id: string
          phase?: string
          policy_revision: number
          request: NonNullable<Json>
          result?: Json | null
          started_at?: string | null
        }
        Update: {
          finished_at?: string | null
          id?: string
          location_id?: string
          outbox_id?: string
          phase?: string
          policy_revision?: number
          request?: NonNullable<Json>
          result?: Json | null
          started_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "crm_pilot_attempts_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "crm_locations"
            referencedColumns: ["location_id"]
          },
          {
            foreignKeyName: "crm_pilot_attempts_outbox_id_fkey"
            columns: ["outbox_id"]
            isOneToOne: true
            referencedRelation: "crm_outbox"
            referencedColumns: ["id"]
          },
        ]
      }
      crm_pilot_config: {
        Row: {
          active: boolean
          approval: string
          approved_numbers: string[]
          last_worker_at: string | null
          location_id: string
          operator_id: string
          paused: boolean
          revision: number
          staff_handset: string | null
          updated_at: string
          updated_by: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          approval?: string
          approved_numbers?: string[]
          last_worker_at?: string | null
          location_id: string
          operator_id: string
          paused?: boolean
          revision?: number
          staff_handset?: string | null
          updated_at?: string
          updated_by: string
        }
        Update: {
          active?: boolean
          approval?: string
          approved_numbers?: string[]
          last_worker_at?: string | null
          location_id?: string
          operator_id?: string
          paused?: boolean
          revision?: number
          staff_handset?: string | null
          updated_at?: string
          updated_by?: string
        }
        Relationships: [
          {
            foreignKeyName: "crm_pilot_config_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: true
            referencedRelation: "crm_locations"
            referencedColumns: ["location_id"]
          },
        ]
      }
      crm_provider_events: {
        Row: {
          event_key: string
          evidence: NonNullable<Json>
          kind: string
          location_id: string
          provider_sid: string
          received_at: string
          status: string | null
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          event_key: string
          evidence: NonNullable<Json>
          kind: string
          location_id: string
          provider_sid: string
          received_at?: string
          status?: string | null
          tenant_id: string
        }
        Update: {
          event_key?: string
          evidence?: NonNullable<Json>
          kind?: string
          location_id?: string
          provider_sid?: string
          received_at?: string
          status?: string | null
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "crm_provider_events_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "crm_locations"
            referencedColumns: ["location_id"]
          },
        ]
      }
      crm_reminder_intents: {
        Row: {
          booking_id: string
          due_at: string
          location_id: string
          reason: string
          revision: number
          status: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          booking_id: string
          due_at: string
          location_id: string
          reason?: string
          revision?: number
          status?: string
          tenant_id: string
        }
        Update: {
          booking_id?: string
          due_at?: string
          location_id?: string
          reason?: string
          revision?: number
          status?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "crm_reminder_intents_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: true
            referencedRelation: "booking_instructor_attribution"
            referencedColumns: ["booking_id"]
          },
          {
            foreignKeyName: "crm_reminder_intents_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: true
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
        ]
      }
      crm_suite_records: {
        Row: {
          created_at: string
          data: NonNullable<Json>
          external_key: string | null
          id: string
          kind: string
          location_id: string
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          data: NonNullable<Json>
          external_key?: string | null
          id?: string
          kind: string
          location_id: string
          tenant_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          data?: NonNullable<Json>
          external_key?: string | null
          id?: string
          kind?: string
          location_id?: string
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "crm_suite_records_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "crm_locations"
            referencedColumns: ["location_id"]
          },
          {
            foreignKeyName: "crm_suite_records_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      crm_threads: {
        Row: {
          created_at: string | null
          data: NonNullable<Json>
          family_id: string | null
          id: string
          kid_id: string | null
          location_id: string
          phone: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          data: NonNullable<Json>
          family_id?: string | null
          id?: string
          kid_id?: string | null
          location_id: string
          phone: string
          tenant_id: string
        }
        Update: {
          created_at?: string | null
          data?: NonNullable<Json>
          family_id?: string | null
          id?: string
          kid_id?: string | null
          location_id?: string
          phone?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "crm_threads_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "crm_threads_kid_id_fkey"
            columns: ["kid_id"]
            isOneToOne: false
            referencedRelation: "kids"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "crm_threads_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "crm_locations"
            referencedColumns: ["location_id"]
          },
          {
            foreignKeyName: "crm_threads_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      device_tokens: {
        Row: {
          created_at: string
          expo_push_token: string
          id: string
          last_seen_at: string
          platform: string
          tenant_id: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          expo_push_token: string
          id?: string
          last_seen_at?: string
          platform: string
          tenant_id: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          expo_push_token?: string
          id?: string
          last_seen_at?: string
          platform?: string
          tenant_id?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "device_tokens_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      families: {
        Row: {
          card_brand: string | null
          card_exp_month: number | null
          card_exp_year: number | null
          card_last4: string | null
          created_at: string
          id: string
          last_active_at: string | null
          parent_email: string
          parent_first_name: string
          parent_last_name: string
          parent_phone: string | null
          parent_user_id: string | null
          primary_location_id: string | null
          role: string
          stripe_connected_customer_id: string | null
          stripe_customer_id: string | null
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          card_brand?: string | null
          card_exp_month?: number | null
          card_exp_year?: number | null
          card_last4?: string | null
          created_at?: string
          id?: string
          last_active_at?: string | null
          parent_email: string
          parent_first_name: string
          parent_last_name: string
          parent_phone?: string | null
          parent_user_id?: string | null
          primary_location_id?: string | null
          role?: string
          stripe_connected_customer_id?: string | null
          stripe_customer_id?: string | null
          tenant_id: string
          updated_at?: string
        }
        Update: {
          card_brand?: string | null
          card_exp_month?: number | null
          card_exp_year?: number | null
          card_last4?: string | null
          created_at?: string
          id?: string
          last_active_at?: string | null
          parent_email?: string
          parent_first_name?: string
          parent_last_name?: string
          parent_phone?: string | null
          parent_user_id?: string | null
          primary_location_id?: string | null
          role?: string
          stripe_connected_customer_id?: string | null
          stripe_customer_id?: string | null
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "families_primary_location_id_fkey"
            columns: ["primary_location_id"]
            isOneToOne: false
            referencedRelation: "locations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "families_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      family_waivers: {
        Row: {
          app_version: string | null
          family_id: string
          id: string
          ip_address: string | null
          signature_image_path: string | null
          signed_at: string
          waiver_id: string
        }
        ComputedFields: never
        Insert: {
          app_version?: string | null
          family_id: string
          id?: string
          ip_address?: string | null
          signature_image_path?: string | null
          signed_at?: string
          waiver_id: string
        }
        Update: {
          app_version?: string | null
          family_id?: string
          id?: string
          ip_address?: string | null
          signature_image_path?: string | null
          signed_at?: string
          waiver_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "family_waivers_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "family_waivers_waiver_id_fkey"
            columns: ["waiver_id"]
            isOneToOne: false
            referencedRelation: "waivers"
            referencedColumns: ["id"]
          },
        ]
      }
      hq_audit_log: {
        Row: {
          action: string
          actor_user_id: string | null
          created_at: string
          id: string
          ip: string | null
          metadata: Json | null
          target_email: string | null
        }
        ComputedFields: never
        Insert: {
          action: string
          actor_user_id?: string | null
          created_at?: string
          id?: string
          ip?: string | null
          metadata?: Json | null
          target_email?: string | null
        }
        Update: {
          action?: string
          actor_user_id?: string | null
          created_at?: string
          id?: string
          ip?: string | null
          metadata?: Json | null
          target_email?: string | null
        }
        Relationships: []
      }
      hq_invites: {
        Row: {
          claimed_at: string | null
          claimed_by_user_id: string | null
          created_at: string
          email: string
          expires_at: string
          id: string
          invited_by: string | null
          role: string
          status: string
          token_hash: string
        }
        ComputedFields: never
        Insert: {
          claimed_at?: string | null
          claimed_by_user_id?: string | null
          created_at?: string
          email: string
          expires_at?: string
          id?: string
          invited_by?: string | null
          role?: string
          status?: string
          token_hash: string
        }
        Update: {
          claimed_at?: string | null
          claimed_by_user_id?: string | null
          created_at?: string
          email?: string
          expires_at?: string
          id?: string
          invited_by?: string | null
          role?: string
          status?: string
          token_hash?: string
        }
        Relationships: []
      }
      kid_achievements: {
        Row: {
          achievement_id: string
          earned_at: string
          id: string
          kid_id: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          achievement_id: string
          earned_at?: string
          id?: string
          kid_id: string
          tenant_id: string
        }
        Update: {
          achievement_id?: string
          earned_at?: string
          id?: string
          kid_id?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "kid_achievements_achievement_id_fkey"
            columns: ["achievement_id"]
            isOneToOne: false
            referencedRelation: "achievements"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "kid_achievements_kid_id_fkey"
            columns: ["kid_id"]
            isOneToOne: false
            referencedRelation: "kids"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "kid_achievements_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      kid_capture_links: {
        Row: {
          associated_at: string | null
          association_status: string
          capture_source: string
          created_at: string
          external_user_id: string | null
          hittrax_registration_status: boolean | null
          hittrax_release_status: boolean | null
          id: string
          kid_id: string
          last_poll_error: string | null
          last_polled_at: string | null
          last_polled_through: string | null
          next_poll_at: string | null
          removed_at: string | null
          retry_count: number
          tenant_id: string
          third_party_user_id: string
          third_party_user_password: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          associated_at?: string | null
          association_status?: string
          capture_source: string
          created_at?: string
          external_user_id?: string | null
          hittrax_registration_status?: boolean | null
          hittrax_release_status?: boolean | null
          id?: string
          kid_id: string
          last_poll_error?: string | null
          last_polled_at?: string | null
          last_polled_through?: string | null
          next_poll_at?: string | null
          removed_at?: string | null
          retry_count?: number
          tenant_id: string
          third_party_user_id: string
          third_party_user_password?: string | null
          updated_at?: string
        }
        Update: {
          associated_at?: string | null
          association_status?: string
          capture_source?: string
          created_at?: string
          external_user_id?: string | null
          hittrax_registration_status?: boolean | null
          hittrax_release_status?: boolean | null
          id?: string
          kid_id?: string
          last_poll_error?: string | null
          last_polled_at?: string | null
          last_polled_through?: string | null
          next_poll_at?: string | null
          removed_at?: string | null
          retry_count?: number
          tenant_id?: string
          third_party_user_id?: string
          third_party_user_password?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "kid_capture_links_kid_id_fkey"
            columns: ["kid_id"]
            isOneToOne: false
            referencedRelation: "kids"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "kid_capture_links_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      kid_referral_tracking: {
        Row: {
          id: string
          kid_id: string
          referral_asked: boolean
          referral_asked_at: string | null
          referral_given: boolean
          referral_given_at: string | null
          tenant_id: string
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          id?: string
          kid_id: string
          referral_asked?: boolean
          referral_asked_at?: string | null
          referral_given?: boolean
          referral_given_at?: string | null
          tenant_id: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          id?: string
          kid_id?: string
          referral_asked?: boolean
          referral_asked_at?: string | null
          referral_given?: boolean
          referral_given_at?: string | null
          tenant_id?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "kid_referral_tracking_kid_id_fkey"
            columns: ["kid_id"]
            isOneToOne: false
            referencedRelation: "kids"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "kid_referral_tracking_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      kid_review_tracking: {
        Row: {
          id: string
          kid_id: string
          review_asked: boolean
          review_asked_at: string | null
          review_left: boolean
          review_left_at: string | null
          tenant_id: string
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          id?: string
          kid_id: string
          review_asked?: boolean
          review_asked_at?: string | null
          review_left?: boolean
          review_left_at?: string | null
          tenant_id: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          id?: string
          kid_id?: string
          review_asked?: boolean
          review_asked_at?: string | null
          review_left?: boolean
          review_left_at?: string | null
          tenant_id?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "kid_review_tracking_kid_id_fkey"
            columns: ["kid_id"]
            isOneToOne: false
            referencedRelation: "kids"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "kid_review_tracking_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      kid_swing_favorites: {
        Row: {
          created_at: string
          id: string
          kid_id: string
          parent_user_id: string
          swing_id: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          kid_id: string
          parent_user_id: string
          swing_id: string
          tenant_id: string
        }
        Update: {
          created_at?: string
          id?: string
          kid_id?: string
          parent_user_id?: string
          swing_id?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "kid_swing_favorites_kid_id_fkey"
            columns: ["kid_id"]
            isOneToOne: false
            referencedRelation: "kids"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "kid_swing_favorites_swing_id_fkey"
            columns: ["swing_id"]
            isOneToOne: false
            referencedRelation: "swings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "kid_swing_favorites_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      kids: {
        Row: {
          age_group: string | null
          avatar_url: string | null
          birthday: string | null
          competition_level: string | null
          created_at: string
          current_streak_days: number
          date_of_birth: string | null
          family_id: string
          first_name: string
          id: string
          jersey_number: number | null
          last_name: string | null
          points_balance: number
          primary_position: string | null
          sport_type: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          age_group?: string | null
          avatar_url?: string | null
          birthday?: string | null
          competition_level?: string | null
          created_at?: string
          current_streak_days?: number
          date_of_birth?: string | null
          family_id: string
          first_name: string
          id?: string
          jersey_number?: number | null
          last_name?: string | null
          points_balance?: number
          primary_position?: string | null
          sport_type?: string | null
          updated_at?: string
        }
        Update: {
          age_group?: string | null
          avatar_url?: string | null
          birthday?: string | null
          competition_level?: string | null
          created_at?: string
          current_streak_days?: number
          date_of_birth?: string | null
          family_id?: string
          first_name?: string
          id?: string
          jersey_number?: number | null
          last_name?: string | null
          points_balance?: number
          primary_position?: string | null
          sport_type?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "kids_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
        ]
      }
      lesson_ratings: {
        Row: {
          booking_id: string
          comment: string
          created_at: string
          kid_id: string
          recorded_by: string
          score: number
          submitted_coach_id: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          booking_id: string
          comment?: string
          created_at?: string
          kid_id: string
          recorded_by: string
          score: number
          submitted_coach_id: string
          tenant_id: string
        }
        Update: {
          booking_id?: string
          comment?: string
          created_at?: string
          kid_id?: string
          recorded_by?: string
          score?: number
          submitted_coach_id?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "lesson_ratings_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: true
            referencedRelation: "booking_instructor_attribution"
            referencedColumns: ["booking_id"]
          },
          {
            foreignKeyName: "lesson_ratings_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: true
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lesson_ratings_kid_id_fkey"
            columns: ["kid_id"]
            isOneToOne: false
            referencedRelation: "kids"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lesson_ratings_submitted_coach_id_fkey"
            columns: ["submitted_coach_id"]
            isOneToOne: false
            referencedRelation: "coaches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lesson_ratings_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      locations: {
        Row: {
          address: string | null
          cage_rental_enabled: boolean
          city: string | null
          created_at: string
          email: string | null
          id: string
          is_active: boolean
          name: string
          phone: string | null
          state: string | null
          stripe_account_id: string | null
          stripe_account_name: string | null
          stripe_onboarding_status: string
          stripe_payout_interval: string | null
          tenant_id: string
          timezone: string
          updated_at: string
          zip: string | null
        }
        ComputedFields: never
        Insert: {
          address?: string | null
          cage_rental_enabled?: boolean
          city?: string | null
          created_at?: string
          email?: string | null
          id?: string
          is_active?: boolean
          name: string
          phone?: string | null
          state?: string | null
          stripe_account_id?: string | null
          stripe_account_name?: string | null
          stripe_onboarding_status?: string
          stripe_payout_interval?: string | null
          tenant_id: string
          timezone?: string
          updated_at?: string
          zip?: string | null
        }
        Update: {
          address?: string | null
          cage_rental_enabled?: boolean
          city?: string | null
          created_at?: string
          email?: string | null
          id?: string
          is_active?: boolean
          name?: string
          phone?: string | null
          state?: string | null
          stripe_account_id?: string | null
          stripe_account_name?: string | null
          stripe_onboarding_status?: string
          stripe_payout_interval?: string | null
          tenant_id?: string
          timezone?: string
          updated_at?: string
          zip?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "locations_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      marketing_ad_account_links: {
        Row: {
          ad_account_id: string
          ad_account_name: string | null
          allow_shared: boolean
          created_at: string
          id: string
          linked_by: string | null
          location_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          ad_account_id: string
          ad_account_name?: string | null
          allow_shared?: boolean
          created_at?: string
          id?: string
          linked_by?: string | null
          location_id: string
          updated_at?: string
        }
        Update: {
          ad_account_id?: string
          ad_account_name?: string | null
          allow_shared?: boolean
          created_at?: string
          id?: string
          linked_by?: string | null
          location_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "marketing_ad_account_links_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: true
            referencedRelation: "locations"
            referencedColumns: ["id"]
          },
        ]
      }
      marketing_report_snapshots: {
        Row: {
          account_id: string
          attempts: number
          cache_key: string
          kind: string
          last_error: string | null
          last_requested_at: string | null
          last_success_at: string | null
          last_viewed_at: string
          lease_token: string | null
          lease_until: string | null
          next_attempt_at: string
          parent_id: string | null
          payload: Json | null
          range_from: string | null
          range_to: string | null
          state: string
        }
        ComputedFields: never
        Insert: {
          account_id: string
          attempts?: number
          cache_key: string
          kind: string
          last_error?: string | null
          last_requested_at?: string | null
          last_success_at?: string | null
          last_viewed_at?: string
          lease_token?: string | null
          lease_until?: string | null
          next_attempt_at?: string
          parent_id?: string | null
          payload?: Json | null
          range_from?: string | null
          range_to?: string | null
          state?: string
        }
        Update: {
          account_id?: string
          attempts?: number
          cache_key?: string
          kind?: string
          last_error?: string | null
          last_requested_at?: string | null
          last_success_at?: string | null
          last_viewed_at?: string
          lease_token?: string | null
          lease_until?: string | null
          next_attempt_at?: string
          parent_id?: string | null
          payload?: Json | null
          range_from?: string | null
          range_to?: string | null
          state?: string
        }
        Relationships: []
      }
      marketing_sync_control: {
        Row: {
          id: boolean
          pause_until: string
        }
        ComputedFields: never
        Insert: {
          id?: boolean
          pause_until?: string
        }
        Update: {
          id?: boolean
          pause_until?: string
        }
        Relationships: []
      }
      membership_admin_events: {
        Row: {
          created_at: string
          created_by: string
          event_type: string
          id: string
          membership_id: string
          note: string | null
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by: string
          event_type: string
          id?: string
          membership_id: string
          note?: string | null
          tenant_id: string
        }
        Update: {
          created_at?: string
          created_by?: string
          event_type?: string
          id?: string
          membership_id?: string
          note?: string | null
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "membership_admin_events_membership_id_fkey"
            columns: ["membership_id"]
            isOneToOne: false
            referencedRelation: "memberships"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "membership_admin_events_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      membership_billing_date_changes: {
        Row: {
          change_type: string
          changed_by_user_id: string
          created_at: string
          effective_date: string
          id: string
          membership_id: string
          new_anchor_day: number
          old_anchor_day: number
          reverted_at: string | null
        }
        ComputedFields: never
        Insert: {
          change_type: string
          changed_by_user_id: string
          created_at?: string
          effective_date: string
          id?: string
          membership_id: string
          new_anchor_day: number
          old_anchor_day: number
          reverted_at?: string | null
        }
        Update: {
          change_type?: string
          changed_by_user_id?: string
          created_at?: string
          effective_date?: string
          id?: string
          membership_id?: string
          new_anchor_day?: number
          old_anchor_day?: number
          reverted_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "membership_billing_date_changes_membership_id_fkey"
            columns: ["membership_id"]
            isOneToOne: false
            referencedRelation: "memberships"
            referencedColumns: ["id"]
          },
        ]
      }
      membership_plans: {
        Row: {
          amount_cents: number
          created_at: string
          description: string | null
          id: string
          is_active: boolean
          name: string
          plan_type: string
          sessions_per_week: number | null
          sort_order: number
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          amount_cents: number
          created_at?: string
          description?: string | null
          id?: string
          is_active?: boolean
          name: string
          plan_type: string
          sessions_per_week?: number | null
          sort_order?: number
          tenant_id: string
          updated_at?: string
        }
        Update: {
          amount_cents?: number
          created_at?: string
          description?: string | null
          id?: string
          is_active?: boolean
          name?: string
          plan_type?: string
          sessions_per_week?: number | null
          sort_order?: number
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "membership_plans_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      membership_upgrade_requests: {
        Row: {
          created_at: string
          family_id: string
          id: string
          membership_id: string
          requested_plan_id: string
          status: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          family_id: string
          id?: string
          membership_id: string
          requested_plan_id: string
          status?: string
          tenant_id: string
        }
        Update: {
          created_at?: string
          family_id?: string
          id?: string
          membership_id?: string
          requested_plan_id?: string
          status?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "membership_upgrade_requests_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "membership_upgrade_requests_membership_id_fkey"
            columns: ["membership_id"]
            isOneToOne: false
            referencedRelation: "memberships"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "membership_upgrade_requests_requested_plan_id_fkey"
            columns: ["requested_plan_id"]
            isOneToOne: false
            referencedRelation: "membership_plans"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "membership_upgrade_requests_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      memberships: {
        Row: {
          amount_cents: number
          billing_anchor_day: number | null
          cancel_at: string | null
          cancel_effective_at: string | null
          cancel_requested_at: string | null
          cancellation_reason: string | null
          cancelled_at: string | null
          competitor_name: string | null
          contract_url: string | null
          created_at: string
          exit_interview_requested: boolean
          exit_interview_requested_at: string | null
          expires_at: string | null
          family_id: string
          id: string
          kid_id: string
          next_billing_at: string | null
          pause_end: string | null
          pause_start: string | null
          paused_at: string | null
          payment_failed_at: string | null
          payment_failure_count: number
          payment_pause_scheduled_at: string | null
          payment_paused_reason: string | null
          plan_name: string
          plan_type: string
          sessions_per_week: number | null
          sessions_remaining: number | null
          sessions_total: number | null
          staff_enrollment_request_id: string | null
          started_at: string
          status: string
          stripe_price_id: string | null
          stripe_subscription_id: string | null
          tenant_id: string
          updated_at: string
          waiver_authorized: boolean
          waiver_authorized_at: string | null
          waiver_authorized_by: string | null
          weekly_period_start: string | null
          weekly_sessions_used: number
        }
        ComputedFields: never
        Insert: {
          amount_cents: number
          billing_anchor_day?: number | null
          cancel_at?: string | null
          cancel_effective_at?: string | null
          cancel_requested_at?: string | null
          cancellation_reason?: string | null
          cancelled_at?: string | null
          competitor_name?: string | null
          contract_url?: string | null
          created_at?: string
          exit_interview_requested?: boolean
          exit_interview_requested_at?: string | null
          expires_at?: string | null
          family_id: string
          id?: string
          kid_id: string
          next_billing_at?: string | null
          pause_end?: string | null
          pause_start?: string | null
          paused_at?: string | null
          payment_failed_at?: string | null
          payment_failure_count?: number
          payment_pause_scheduled_at?: string | null
          payment_paused_reason?: string | null
          plan_name: string
          plan_type: string
          sessions_per_week?: number | null
          sessions_remaining?: number | null
          sessions_total?: number | null
          staff_enrollment_request_id?: string | null
          started_at?: string
          status?: string
          stripe_price_id?: string | null
          stripe_subscription_id?: string | null
          tenant_id: string
          updated_at?: string
          waiver_authorized?: boolean
          waiver_authorized_at?: string | null
          waiver_authorized_by?: string | null
          weekly_period_start?: string | null
          weekly_sessions_used?: number
        }
        Update: {
          amount_cents?: number
          billing_anchor_day?: number | null
          cancel_at?: string | null
          cancel_effective_at?: string | null
          cancel_requested_at?: string | null
          cancellation_reason?: string | null
          cancelled_at?: string | null
          competitor_name?: string | null
          contract_url?: string | null
          created_at?: string
          exit_interview_requested?: boolean
          exit_interview_requested_at?: string | null
          expires_at?: string | null
          family_id?: string
          id?: string
          kid_id?: string
          next_billing_at?: string | null
          pause_end?: string | null
          pause_start?: string | null
          paused_at?: string | null
          payment_failed_at?: string | null
          payment_failure_count?: number
          payment_pause_scheduled_at?: string | null
          payment_paused_reason?: string | null
          plan_name?: string
          plan_type?: string
          sessions_per_week?: number | null
          sessions_remaining?: number | null
          sessions_total?: number | null
          staff_enrollment_request_id?: string | null
          started_at?: string
          status?: string
          stripe_price_id?: string | null
          stripe_subscription_id?: string | null
          tenant_id?: string
          updated_at?: string
          waiver_authorized?: boolean
          waiver_authorized_at?: string | null
          waiver_authorized_by?: string | null
          weekly_period_start?: string | null
          weekly_sessions_used?: number
        }
        Relationships: [
          {
            foreignKeyName: "memberships_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "memberships_kid_id_fkey"
            columns: ["kid_id"]
            isOneToOne: false
            referencedRelation: "kids"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "memberships_staff_enrollment_request_id_fkey"
            columns: ["staff_enrollment_request_id"]
            isOneToOne: true
            referencedRelation: "staff_enrollment_requests"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "memberships_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      notification_log: {
        Row: {
          event_type: string
          id: string
          kid_id: string | null
          period_key: string
          sent_at: string
          tenant_id: string
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          event_type: string
          id?: string
          kid_id?: string | null
          period_key: string
          sent_at?: string
          tenant_id: string
          user_id?: string | null
        }
        Update: {
          event_type?: string
          id?: string
          kid_id?: string | null
          period_key?: string
          sent_at?: string
          tenant_id?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "notification_log_kid_id_fkey"
            columns: ["kid_id"]
            isOneToOne: false
            referencedRelation: "kids"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notification_log_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      orders: {
        Row: {
          amount_paid_cents: number | null
          amount_paid_points: number | null
          created_at: string
          family_id: string
          fulfilled_at: string | null
          fulfilled_by_user_id: string | null
          id: string
          kid_id: string
          payment_method: string
          product_id: string
          redemption_code: string
          status: string
          stripe_payment_intent_id: string | null
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          amount_paid_cents?: number | null
          amount_paid_points?: number | null
          created_at?: string
          family_id: string
          fulfilled_at?: string | null
          fulfilled_by_user_id?: string | null
          id?: string
          kid_id: string
          payment_method: string
          product_id: string
          redemption_code: string
          status?: string
          stripe_payment_intent_id?: string | null
          tenant_id: string
          updated_at?: string
        }
        Update: {
          amount_paid_cents?: number | null
          amount_paid_points?: number | null
          created_at?: string
          family_id?: string
          fulfilled_at?: string | null
          fulfilled_by_user_id?: string | null
          id?: string
          kid_id?: string
          payment_method?: string
          product_id?: string
          redemption_code?: string
          status?: string
          stripe_payment_intent_id?: string | null
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "orders_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_kid_id_fkey"
            columns: ["kid_id"]
            isOneToOne: false
            referencedRelation: "kids"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      owner_notifications: {
        Row: {
          body: string
          created_at: string
          cta_href: string | null
          cta_label: string | null
          dismissed: boolean
          dismissed_at: string | null
          dismissed_by: string | null
          expires_at: string | null
          id: string
          kind: string
          severity: string
          tenant_id: string
          title: string
        }
        ComputedFields: never
        Insert: {
          body: string
          created_at?: string
          cta_href?: string | null
          cta_label?: string | null
          dismissed?: boolean
          dismissed_at?: string | null
          dismissed_by?: string | null
          expires_at?: string | null
          id?: string
          kind: string
          severity?: string
          tenant_id: string
          title: string
        }
        Update: {
          body?: string
          created_at?: string
          cta_href?: string | null
          cta_label?: string | null
          dismissed?: boolean
          dismissed_at?: string | null
          dismissed_by?: string | null
          expires_at?: string | null
          id?: string
          kind?: string
          severity?: string
          tenant_id?: string
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "owner_notifications_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      payment_events: {
        Row: {
          amount_cents: number
          created_at: string
          error_code: string | null
          family_id: string
          id: string
          membership_id: string | null
          payment_method: string
          status: string
          stripe_invoice_id: string | null
          stripe_payment_intent_id: string | null
          tenant_id: string
          waived_at: string | null
          waived_by: string | null
        }
        ComputedFields: never
        Insert: {
          amount_cents: number
          created_at?: string
          error_code?: string | null
          family_id: string
          id?: string
          membership_id?: string | null
          payment_method: string
          status: string
          stripe_invoice_id?: string | null
          stripe_payment_intent_id?: string | null
          tenant_id: string
          waived_at?: string | null
          waived_by?: string | null
        }
        Update: {
          amount_cents?: number
          created_at?: string
          error_code?: string | null
          family_id?: string
          id?: string
          membership_id?: string | null
          payment_method?: string
          status?: string
          stripe_invoice_id?: string | null
          stripe_payment_intent_id?: string | null
          tenant_id?: string
          waived_at?: string | null
          waived_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "payment_events_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payment_events_membership_id_fkey"
            columns: ["membership_id"]
            isOneToOne: false
            referencedRelation: "memberships"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payment_events_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      personal_bests: {
        Row: {
          achieved_at: string
          created_at: string
          id: string
          kid_id: string
          metric: string
          swing_id: string | null
          tenant_id: string
          updated_at: string
          value: number
        }
        ComputedFields: never
        Insert: {
          achieved_at: string
          created_at?: string
          id?: string
          kid_id: string
          metric: string
          swing_id?: string | null
          tenant_id: string
          updated_at?: string
          value: number
        }
        Update: {
          achieved_at?: string
          created_at?: string
          id?: string
          kid_id?: string
          metric?: string
          swing_id?: string | null
          tenant_id?: string
          updated_at?: string
          value?: number
        }
        Relationships: [
          {
            foreignKeyName: "personal_bests_kid_id_fkey"
            columns: ["kid_id"]
            isOneToOne: false
            referencedRelation: "kids"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "personal_bests_swing_id_fkey"
            columns: ["swing_id"]
            isOneToOne: false
            referencedRelation: "swings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "personal_bests_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      platform_init: {
        Row: {
          id: number
          initialized_at: string
          initialized_by_user_id: string | null
        }
        ComputedFields: never
        Insert: {
          id?: number
          initialized_at?: string
          initialized_by_user_id?: string | null
        }
        Update: {
          id?: number
          initialized_at?: string
          initialized_by_user_id?: string | null
        }
        Relationships: []
      }
      points_ledger: {
        Row: {
          balance_after: number
          created_at: string
          delta: number
          id: string
          kid_id: string
          note: string | null
          reason: string
          reference_id: string | null
          reference_type: string | null
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          balance_after: number
          created_at?: string
          delta: number
          id?: string
          kid_id: string
          note?: string | null
          reason: string
          reference_id?: string | null
          reference_type?: string | null
          tenant_id: string
        }
        Update: {
          balance_after?: number
          created_at?: string
          delta?: number
          id?: string
          kid_id?: string
          note?: string | null
          reason?: string
          reference_id?: string | null
          reference_type?: string | null
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "points_ledger_kid_id_fkey"
            columns: ["kid_id"]
            isOneToOne: false
            referencedRelation: "kids"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "points_ledger_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      private_lesson_notes: {
        Row: {
          body: string
          booking_id: string
          created_at: string
          id: string
          kid_id: string
          lesson_number: number
          location_id: string
          recorded_by: string
          recorded_on: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          body: string
          booking_id: string
          created_at?: string
          id?: string
          kid_id: string
          lesson_number: number
          location_id: string
          recorded_by: string
          recorded_on: string
          tenant_id: string
        }
        Update: {
          body?: string
          booking_id?: string
          created_at?: string
          id?: string
          kid_id?: string
          lesson_number?: number
          location_id?: string
          recorded_by?: string
          recorded_on?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "private_lesson_notes_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "booking_instructor_attribution"
            referencedColumns: ["booking_id"]
          },
          {
            foreignKeyName: "private_lesson_notes_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "private_lesson_notes_kid_id_fkey"
            columns: ["kid_id"]
            isOneToOne: false
            referencedRelation: "kids"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "private_lesson_notes_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "locations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "private_lesson_notes_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      products: {
        Row: {
          category: string
          created_at: string
          description: string | null
          dollar_price_cents: number | null
          id: string
          image_url: string | null
          inventory_count: number | null
          is_active: boolean
          is_purchasable: boolean
          is_redeemable: boolean
          name: string
          points_cost: number | null
          sort_order: number
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          category: string
          created_at?: string
          description?: string | null
          dollar_price_cents?: number | null
          id?: string
          image_url?: string | null
          inventory_count?: number | null
          is_active?: boolean
          is_purchasable?: boolean
          is_redeemable?: boolean
          name: string
          points_cost?: number | null
          sort_order?: number
          tenant_id: string
          updated_at?: string
        }
        Update: {
          category?: string
          created_at?: string
          description?: string | null
          dollar_price_cents?: number | null
          id?: string
          image_url?: string | null
          inventory_count?: number | null
          is_active?: boolean
          is_purchasable?: boolean
          is_redeemable?: boolean
          name?: string
          points_cost?: number | null
          sort_order?: number
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "products_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      promo_codes: {
        Row: {
          applicable_plan_names: string[]
          code: string
          created_at: string
          discount_type: string
          discount_value: number
          expires_at: string | null
          id: string
          is_active: boolean
          max_redemptions: number | null
          redemptions_used: number
          stripe_coupon_id: string | null
          stripe_promotion_code_id: string | null
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          applicable_plan_names?: string[]
          code: string
          created_at?: string
          discount_type: string
          discount_value: number
          expires_at?: string | null
          id?: string
          is_active?: boolean
          max_redemptions?: number | null
          redemptions_used?: number
          stripe_coupon_id?: string | null
          stripe_promotion_code_id?: string | null
          tenant_id: string
        }
        Update: {
          applicable_plan_names?: string[]
          code?: string
          created_at?: string
          discount_type?: string
          discount_value?: number
          expires_at?: string | null
          id?: string
          is_active?: boolean
          max_redemptions?: number | null
          redemptions_used?: number
          stripe_coupon_id?: string | null
          stripe_promotion_code_id?: string | null
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "promo_codes_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      retention_coverage: {
        Row: {
          started_at: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          started_at?: string
          tenant_id: string
        }
        Update: {
          started_at?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "retention_coverage_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      retention_membership_history: {
        Row: {
          actor_id: string | null
          effective_at: string
          id: string
          kid_id: string
          membership_id: string
          recorded_at: string
          source: string
          state: NonNullable<Json>
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          actor_id?: string | null
          effective_at?: string
          id?: string
          kid_id: string
          membership_id: string
          recorded_at?: string
          source: string
          state: NonNullable<Json>
          tenant_id: string
        }
        Update: {
          actor_id?: string | null
          effective_at?: string
          id?: string
          kid_id?: string
          membership_id?: string
          recorded_at?: string
          source?: string
          state?: NonNullable<Json>
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "retention_membership_history_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      retention_policies: {
        Row: {
          id: string
          policy: NonNullable<Json>
          recorded_at: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          id?: string
          policy: NonNullable<Json>
          recorded_at?: string
          tenant_id: string
        }
        Update: {
          id?: string
          policy?: NonNullable<Json>
          recorded_at?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "retention_policies_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      retention_reporting_locations: {
        Row: {
          id: string
          name: string
          recorded_at: string
          tenant_id: string
          timezone: string
        }
        ComputedFields: never
        Insert: {
          id: string
          name: string
          recorded_at?: string
          tenant_id: string
          timezone: string
        }
        Update: {
          id?: string
          name?: string
          recorded_at?: string
          tenant_id?: string
          timezone?: string
        }
        Relationships: [
          {
            foreignKeyName: "retention_reporting_locations_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      retention_segment_history: {
        Row: {
          actor_id: string | null
          effective_at: string
          id: string
          kid_id: string
          location_id: string | null
          recorded_at: string
          source: string
          state: NonNullable<Json>
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          actor_id?: string | null
          effective_at?: string
          id?: string
          kid_id: string
          location_id?: string | null
          recorded_at?: string
          source: string
          state: NonNullable<Json>
          tenant_id: string
        }
        Update: {
          actor_id?: string | null
          effective_at?: string
          id?: string
          kid_id?: string
          location_id?: string | null
          recorded_at?: string
          source?: string
          state?: NonNullable<Json>
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "retention_segment_history_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      scheduled_charges: {
        Row: {
          amount_cents: number
          charge_date: string
          created_at: string
          failure_reason: string | null
          family_id: string
          id: string
          membership_id: string
          status: string
          stripe_payment_intent_id: string | null
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          amount_cents: number
          charge_date: string
          created_at?: string
          failure_reason?: string | null
          family_id: string
          id?: string
          membership_id: string
          status?: string
          stripe_payment_intent_id?: string | null
          tenant_id: string
          updated_at?: string
        }
        Update: {
          amount_cents?: number
          charge_date?: string
          created_at?: string
          failure_reason?: string | null
          family_id?: string
          id?: string
          membership_id?: string
          status?: string
          stripe_payment_intent_id?: string | null
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "scheduled_charges_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "scheduled_charges_membership_id_fkey"
            columns: ["membership_id"]
            isOneToOne: false
            referencedRelation: "memberships"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "scheduled_charges_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      scheduling_capacity_history: {
        Row: {
          actor_id: string
          changed_at: string
          id: string
          lesson_capacity: number
          location_id: string
          previous_lesson_capacity: number | null
          previous_rental_capacity: number | null
          rental_capacity: number
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          actor_id: string
          changed_at?: string
          id?: string
          lesson_capacity: number
          location_id: string
          previous_lesson_capacity?: number | null
          previous_rental_capacity?: number | null
          rental_capacity: number
          tenant_id: string
        }
        Update: {
          actor_id?: string
          changed_at?: string
          id?: string
          lesson_capacity?: number
          location_id?: string
          previous_lesson_capacity?: number | null
          previous_rental_capacity?: number | null
          rental_capacity?: number
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "scheduling_capacity_history_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "locations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "scheduling_capacity_history_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      scheduling_capacity_overrides: {
        Row: {
          capacity: number
          category: string
          ends_at: string
          id: string
          is_active: boolean
          location_id: string
          reason: string
          starts_at: string
          tenant_id: string
          updated_at: string
          updated_by: string
        }
        ComputedFields: never
        Insert: {
          capacity: number
          category: string
          ends_at: string
          id?: string
          is_active?: boolean
          location_id: string
          reason: string
          starts_at: string
          tenant_id: string
          updated_at?: string
          updated_by: string
        }
        Update: {
          capacity?: number
          category?: string
          ends_at?: string
          id?: string
          is_active?: boolean
          location_id?: string
          reason?: string
          starts_at?: string
          tenant_id?: string
          updated_at?: string
          updated_by?: string
        }
        Relationships: [
          {
            foreignKeyName: "scheduling_capacity_overrides_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "locations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "scheduling_capacity_overrides_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      scheduling_location_rules: {
        Row: {
          approved_at: string | null
          approved_by: string | null
          capacity_source: string
          correction_roles: string[]
          instructor_corrections_approved: boolean
          lesson_capacity: number | null
          location_id: string
          rental_capacity: number | null
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          approved_at?: string | null
          approved_by?: string | null
          capacity_source?: string
          correction_roles?: string[]
          instructor_corrections_approved?: boolean
          lesson_capacity?: number | null
          location_id: string
          rental_capacity?: number | null
          tenant_id: string
        }
        Update: {
          approved_at?: string | null
          approved_by?: string | null
          capacity_source?: string
          correction_roles?: string[]
          instructor_corrections_approved?: boolean
          lesson_capacity?: number | null
          location_id?: string
          rental_capacity?: number | null
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "scheduling_location_rules_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: true
            referencedRelation: "locations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "scheduling_location_rules_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      scheduling_override_history: {
        Row: {
          actor_id: string
          category: string
          changed_at: string
          ends_at: string
          id: string
          location_id: string
          new_capacity: number | null
          override_id: string
          previous_capacity: number | null
          reason: string
          starts_at: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          actor_id: string
          category: string
          changed_at?: string
          ends_at: string
          id?: string
          location_id: string
          new_capacity?: number | null
          override_id: string
          previous_capacity?: number | null
          reason: string
          starts_at: string
          tenant_id: string
        }
        Update: {
          actor_id?: string
          category?: string
          changed_at?: string
          ends_at?: string
          id?: string
          location_id?: string
          new_capacity?: number | null
          override_id?: string
          previous_capacity?: number | null
          reason?: string
          starts_at?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "scheduling_override_history_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "locations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "scheduling_override_history_override_id_fkey"
            columns: ["override_id"]
            isOneToOne: false
            referencedRelation: "scheduling_capacity_overrides"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "scheduling_override_history_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      scheduling_resource_history: {
        Row: {
          actor_id: string
          changed_at: string
          id: string
          is_active: boolean
          location_id: string
          previous_active: boolean | null
          previous_purpose: string | null
          purpose: string
          reason: string
          resource_id: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          actor_id: string
          changed_at?: string
          id?: string
          is_active: boolean
          location_id: string
          previous_active?: boolean | null
          previous_purpose?: string | null
          purpose: string
          reason: string
          resource_id: string
          tenant_id: string
        }
        Update: {
          actor_id?: string
          changed_at?: string
          id?: string
          is_active?: boolean
          location_id?: string
          previous_active?: boolean | null
          previous_purpose?: string | null
          purpose?: string
          reason?: string
          resource_id?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "scheduling_resource_history_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "locations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "scheduling_resource_history_resource_id_fkey"
            columns: ["resource_id"]
            isOneToOne: false
            referencedRelation: "scheduling_resources"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "scheduling_resource_history_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      scheduling_resources: {
        Row: {
          cage_number: string
          id: string
          is_active: boolean
          location_id: string
          purpose: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          cage_number: string
          id?: string
          is_active?: boolean
          location_id: string
          purpose: string
          tenant_id: string
        }
        Update: {
          cage_number?: string
          id?: string
          is_active?: boolean
          location_id?: string
          purpose?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "scheduling_resources_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "locations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "scheduling_resources_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      self_reported_games: {
        Row: {
          at_bats: number | null
          avg_exit_velo: number | null
          created_at: string
          doubles: number
          game_date: string
          hits: number | null
          home_runs: number | null
          id: string
          kid_id: string
          notes: string | null
          opponent: string | null
          peak_exit_velo: number | null
          rbi: number | null
          rbis: number
          recorded_by: string | null
          reported_by: string | null
          result: string | null
          singles: number
          source: string
          strikeouts: number
          tenant_id: string
          triples: number
          walks: number
        }
        ComputedFields: never
        Insert: {
          at_bats?: number | null
          avg_exit_velo?: number | null
          created_at?: string
          doubles?: number
          game_date: string
          hits?: number | null
          home_runs?: number | null
          id?: string
          kid_id: string
          notes?: string | null
          opponent?: string | null
          peak_exit_velo?: number | null
          rbi?: number | null
          rbis?: number
          recorded_by?: string | null
          reported_by?: string | null
          result?: string | null
          singles?: number
          source?: string
          strikeouts?: number
          tenant_id: string
          triples?: number
          walks?: number
        }
        Update: {
          at_bats?: number | null
          avg_exit_velo?: number | null
          created_at?: string
          doubles?: number
          game_date?: string
          hits?: number | null
          home_runs?: number | null
          id?: string
          kid_id?: string
          notes?: string | null
          opponent?: string | null
          peak_exit_velo?: number | null
          rbi?: number | null
          rbis?: number
          recorded_by?: string | null
          reported_by?: string | null
          result?: string | null
          singles?: number
          source?: string
          strikeouts?: number
          tenant_id?: string
          triples?: number
          walks?: number
        }
        Relationships: [
          {
            foreignKeyName: "self_reported_games_kid_id_fkey"
            columns: ["kid_id"]
            isOneToOne: false
            referencedRelation: "kids"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "self_reported_games_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      session_types: {
        Row: {
          base_price_cents: number
          capacity: number
          created_at: string
          description: string | null
          duration_minutes: number
          id: string
          is_active: boolean
          name: string
          tenant_id: string
          type_category: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          base_price_cents?: number
          capacity?: number
          created_at?: string
          description?: string | null
          duration_minutes: number
          id?: string
          is_active?: boolean
          name: string
          tenant_id: string
          type_category: string
          updated_at?: string
        }
        Update: {
          base_price_cents?: number
          capacity?: number
          created_at?: string
          description?: string | null
          duration_minutes?: number
          id?: string
          is_active?: boolean
          name?: string
          tenant_id?: string
          type_category?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "session_types_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      sessions: {
        Row: {
          avg_exit_velocity_mph: number | null
          best_exit_velocity_mph: number | null
          booking_id: string | null
          capture_session_id: string | null
          capture_source: string
          coach_id: string | null
          created_at: string
          ended_at: string | null
          facility_id: string | null
          id: string
          kid_id: string
          max_distance_ft: number | null
          notes: string | null
          started_at: string
          swing_count: number
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          avg_exit_velocity_mph?: number | null
          best_exit_velocity_mph?: number | null
          booking_id?: string | null
          capture_session_id?: string | null
          capture_source: string
          coach_id?: string | null
          created_at?: string
          ended_at?: string | null
          facility_id?: string | null
          id?: string
          kid_id: string
          max_distance_ft?: number | null
          notes?: string | null
          started_at: string
          swing_count?: number
          tenant_id: string
          updated_at?: string
        }
        Update: {
          avg_exit_velocity_mph?: number | null
          best_exit_velocity_mph?: number | null
          booking_id?: string | null
          capture_session_id?: string | null
          capture_source?: string
          coach_id?: string | null
          created_at?: string
          ended_at?: string | null
          facility_id?: string | null
          id?: string
          kid_id?: string
          max_distance_ft?: number | null
          notes?: string | null
          started_at?: string
          swing_count?: number
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "sessions_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "booking_instructor_attribution"
            referencedColumns: ["booking_id"]
          },
          {
            foreignKeyName: "sessions_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sessions_coach_id_fkey"
            columns: ["coach_id"]
            isOneToOne: false
            referencedRelation: "coaches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sessions_kid_id_fkey"
            columns: ["kid_id"]
            isOneToOne: false
            referencedRelation: "kids"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sessions_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      staff_enrollment_requests: {
        Row: {
          billing_intent: Json | null
          completed: boolean
          created_at: string
          id: string
          intent: Json | null
          locked_until: string | null
          operation_lock: string | null
          parent_user_id: string
          payload_hash: string
          staff_user_id: string | null
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          billing_intent?: Json | null
          completed?: boolean
          created_at?: string
          id: string
          intent?: Json | null
          locked_until?: string | null
          operation_lock?: string | null
          parent_user_id?: string
          payload_hash: string
          staff_user_id?: string | null
          tenant_id: string
        }
        Update: {
          billing_intent?: Json | null
          completed?: boolean
          created_at?: string
          id?: string
          intent?: Json | null
          locked_until?: string | null
          operation_lock?: string | null
          parent_user_id?: string
          payload_hash?: string
          staff_user_id?: string | null
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "staff_enrollment_requests_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      staff_locations: {
        Row: {
          created_at: string
          id: string
          location_id: string
          tenant_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          location_id: string
          tenant_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          location_id?: string
          tenant_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "staff_locations_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "locations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "staff_locations_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      super_admins: {
        Row: {
          created_at: string
          email: string
          id: string
          name: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          email: string
          id?: string
          name: string
          user_id: string
        }
        Update: {
          created_at?: string
          email?: string
          id?: string
          name?: string
          user_id?: string
        }
        Relationships: []
      }
      swings: {
        Row: {
          capture_event_id: string
          capture_source: string
          contact_quality: string | null
          created_at: string
          distance_ft: number | null
          exit_velocity_mph: number | null
          id: string
          is_personal_best: boolean
          kid_id: string
          launch_angle_deg: number | null
          occurred_at: string
          pitch_speed_mph: number | null
          raw: Json | null
          result: string | null
          session_id: string | null
          spray_angle_deg: number | null
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          capture_event_id: string
          capture_source: string
          contact_quality?: string | null
          created_at?: string
          distance_ft?: number | null
          exit_velocity_mph?: number | null
          id?: string
          is_personal_best?: boolean
          kid_id: string
          launch_angle_deg?: number | null
          occurred_at: string
          pitch_speed_mph?: number | null
          raw?: Json | null
          result?: string | null
          session_id?: string | null
          spray_angle_deg?: number | null
          tenant_id: string
        }
        Update: {
          capture_event_id?: string
          capture_source?: string
          contact_quality?: string | null
          created_at?: string
          distance_ft?: number | null
          exit_velocity_mph?: number | null
          id?: string
          is_personal_best?: boolean
          kid_id?: string
          launch_angle_deg?: number | null
          occurred_at?: string
          pitch_speed_mph?: number | null
          raw?: Json | null
          result?: string | null
          session_id?: string | null
          spray_angle_deg?: number | null
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "swings_kid_id_fkey"
            columns: ["kid_id"]
            isOneToOne: false
            referencedRelation: "kids"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "swings_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "sessions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "swings_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      tenant_config: {
        Row: {
          allow_cross_location_booking: boolean
          booking_cancel_fee_cents: number
          booking_cancel_window_hours: number
          created_at: string
          id: string
          membership_cancel_notice_days: number
          notification_config: NonNullable<Json>
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          allow_cross_location_booking?: boolean
          booking_cancel_fee_cents?: number
          booking_cancel_window_hours?: number
          created_at?: string
          id?: string
          membership_cancel_notice_days?: number
          notification_config?: NonNullable<Json>
          tenant_id: string
          updated_at?: string
        }
        Update: {
          allow_cross_location_booking?: boolean
          booking_cancel_fee_cents?: number
          booking_cancel_window_hours?: number
          created_at?: string
          id?: string
          membership_cancel_notice_days?: number
          notification_config?: NonNullable<Json>
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "tenant_config_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      tenant_settings: {
        Row: {
          created_at: string
          id: string
          key: string
          tenant_id: string
          updated_at: string
          value: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          key: string
          tenant_id: string
          updated_at?: string
          value: string
        }
        Update: {
          created_at?: string
          id?: string
          key?: string
          tenant_id?: string
          updated_at?: string
          value?: string
        }
        Relationships: [
          {
            foreignKeyName: "tenant_settings_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      tenants: {
        Row: {
          brand_colors: NonNullable<Json>
          brand_logo_url: string | null
          contact_email: string | null
          created_at: string
          id: string
          name: string
          royalty_config: NonNullable<Json>
          slug: string
          staff_access_config: Json | null
          stripe_account_id: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          brand_colors?: NonNullable<Json>
          brand_logo_url?: string | null
          contact_email?: string | null
          created_at?: string
          id?: string
          name: string
          royalty_config?: NonNullable<Json>
          slug: string
          staff_access_config?: Json | null
          stripe_account_id?: string | null
          updated_at?: string
        }
        Update: {
          brand_colors?: NonNullable<Json>
          brand_logo_url?: string | null
          contact_email?: string | null
          created_at?: string
          id?: string
          name?: string
          royalty_config?: NonNullable<Json>
          slug?: string
          staff_access_config?: Json | null
          stripe_account_id?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      training_assets: {
        Row: {
          checksum: string | null
          created_at: string
          filename: string
          id: string
          mime: string
          mux_asset_id: string | null
          mux_playback_id: string | null
          mux_upload_id: string | null
          path: string
          provider: string
          size: number
          status: string
          tenant_id: string
          uploaded_by: string
        }
        ComputedFields: never
        Insert: {
          checksum?: string | null
          created_at?: string
          filename: string
          id?: string
          mime: string
          mux_asset_id?: string | null
          mux_playback_id?: string | null
          mux_upload_id?: string | null
          path: string
          provider?: string
          size: number
          status?: string
          tenant_id: string
          uploaded_by: string
        }
        Update: {
          checksum?: string | null
          created_at?: string
          filename?: string
          id?: string
          mime?: string
          mux_asset_id?: string | null
          mux_playback_id?: string | null
          mux_upload_id?: string | null
          path?: string
          provider?: string
          size?: number
          status?: string
          tenant_id?: string
          uploaded_by?: string
        }
        Relationships: [
          {
            foreignKeyName: "training_assets_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      training_assignments: {
        Row: {
          acknowledged_at: string | null
          acknowledged_name: string | null
          assigned_by: string
          completed_at: string | null
          course_id: string
          created_at: string
          cycle: number
          due_at: string | null
          id: string
          path_id: string | null
          prerequisite_ids: string[]
          source: string
          tenant_id: string
          user_id: string
          version: number
        }
        ComputedFields: never
        Insert: {
          acknowledged_at?: string | null
          acknowledged_name?: string | null
          assigned_by: string
          completed_at?: string | null
          course_id: string
          created_at?: string
          cycle?: number
          due_at?: string | null
          id?: string
          path_id?: string | null
          prerequisite_ids?: string[]
          source?: string
          tenant_id: string
          user_id: string
          version: number
        }
        Update: {
          acknowledged_at?: string | null
          acknowledged_name?: string | null
          assigned_by?: string
          completed_at?: string | null
          course_id?: string
          created_at?: string
          cycle?: number
          due_at?: string | null
          id?: string
          path_id?: string | null
          prerequisite_ids?: string[]
          source?: string
          tenant_id?: string
          user_id?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "training_assignments_course_id_version_fkey"
            columns: ["course_id", "version"]
            isOneToOne: false
            referencedRelation: "training_revisions"
            referencedColumns: ["course_id", "version"]
          },
          {
            foreignKeyName: "training_assignments_path_id_fkey"
            columns: ["path_id"]
            isOneToOne: false
            referencedRelation: "training_paths"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "training_assignments_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      training_attempts: {
        Row: {
          answers: NonNullable<Json>
          assignment_id: string
          created_at: string
          id: string
          passed: boolean
          score: number
        }
        ComputedFields: never
        Insert: {
          answers: NonNullable<Json>
          assignment_id: string
          created_at?: string
          id?: string
          passed: boolean
          score: number
        }
        Update: {
          answers?: NonNullable<Json>
          assignment_id?: string
          created_at?: string
          id?: string
          passed?: boolean
          score?: number
        }
        Relationships: [
          {
            foreignKeyName: "training_attempts_assignment_id_fkey"
            columns: ["assignment_id"]
            isOneToOne: false
            referencedRelation: "training_assignments"
            referencedColumns: ["id"]
          },
        ]
      }
      training_audit: {
        Row: {
          action: string
          actor_id: string
          created_at: string
          detail: NonNullable<Json>
          entity_id: string | null
          id: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          action: string
          actor_id: string
          created_at?: string
          detail?: NonNullable<Json>
          entity_id?: string | null
          id?: string
          tenant_id: string
        }
        Update: {
          action?: string
          actor_id?: string
          created_at?: string
          detail?: NonNullable<Json>
          entity_id?: string | null
          id?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "training_audit_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      training_courses: {
        Row: {
          archived: boolean
          created_at: string
          created_by: string
          draft: NonNullable<Json>
          editors: string[]
          id: string
          import_batch_id: string | null
          position: number | null
          published_version: number | null
          source_id: string | null
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          archived?: boolean
          created_at?: string
          created_by: string
          draft: NonNullable<Json>
          editors?: string[]
          id?: string
          import_batch_id?: string | null
          position?: number | null
          published_version?: number | null
          source_id?: string | null
          tenant_id: string
          updated_at?: string
        }
        Update: {
          archived?: boolean
          created_at?: string
          created_by?: string
          draft?: NonNullable<Json>
          editors?: string[]
          id?: string
          import_batch_id?: string | null
          position?: number | null
          published_version?: number | null
          source_id?: string | null
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "training_courses_import_batch_id_fkey"
            columns: ["import_batch_id"]
            isOneToOne: false
            referencedRelation: "training_import_batches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "training_courses_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      training_history: {
        Row: {
          batch_id: string
          created_at: string
          id: string
          record: NonNullable<Json>
          source_id: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          batch_id: string
          created_at?: string
          id?: string
          record: NonNullable<Json>
          source_id: string
          tenant_id: string
        }
        Update: {
          batch_id?: string
          created_at?: string
          id?: string
          record?: NonNullable<Json>
          source_id?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "training_history_batch_id_fkey"
            columns: ["batch_id"]
            isOneToOne: false
            referencedRelation: "training_import_batches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "training_history_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      training_import_batches: {
        Row: {
          checksum: string
          created_at: string
          created_by: string
          id: string
          imported_at: string | null
          manifest: NonNullable<Json>
          rolled_back_at: string | null
          source: string
          status: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          checksum: string
          created_at?: string
          created_by: string
          id?: string
          imported_at?: string | null
          manifest: NonNullable<Json>
          rolled_back_at?: string | null
          source: string
          status?: string
          tenant_id: string
        }
        Update: {
          checksum?: string
          created_at?: string
          created_by?: string
          id?: string
          imported_at?: string | null
          manifest?: NonNullable<Json>
          rolled_back_at?: string | null
          source?: string
          status?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "training_import_batches_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      training_paths: {
        Row: {
          course_ids: string[]
          created_at: string
          description: string
          id: string
          tenant_id: string
          title: string
        }
        ComputedFields: never
        Insert: {
          course_ids: string[]
          created_at?: string
          description?: string
          id?: string
          tenant_id: string
          title: string
        }
        Update: {
          course_ids?: string[]
          created_at?: string
          description?: string
          id?: string
          tenant_id?: string
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "training_paths_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      training_progress: {
        Row: {
          assignment_id: string
          completed_at: string
          lesson_id: string
          signed_off_by: string | null
        }
        ComputedFields: never
        Insert: {
          assignment_id: string
          completed_at?: string
          lesson_id: string
          signed_off_by?: string | null
        }
        Update: {
          assignment_id?: string
          completed_at?: string
          lesson_id?: string
          signed_off_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "training_progress_assignment_id_fkey"
            columns: ["assignment_id"]
            isOneToOne: false
            referencedRelation: "training_assignments"
            referencedColumns: ["id"]
          },
        ]
      }
      training_revisions: {
        Row: {
          content: NonNullable<Json>
          course_id: string
          published_at: string
          published_by: string
          version: number
        }
        ComputedFields: never
        Insert: {
          content: NonNullable<Json>
          course_id: string
          published_at?: string
          published_by: string
          version: number
        }
        Update: {
          content?: NonNullable<Json>
          course_id?: string
          published_at?: string
          published_by?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "training_revisions_course_id_fkey"
            columns: ["course_id"]
            isOneToOne: false
            referencedRelation: "training_courses"
            referencedColumns: ["id"]
          },
        ]
      }
      training_rules: {
        Row: {
          audience: string
          course_id: string | null
          created_at: string
          due_days: number
          enabled: boolean
          id: string
          path_id: string | null
          repeat_days: number | null
          starts_at: string
          tenant_id: string
          title: string
        }
        ComputedFields: never
        Insert: {
          audience: string
          course_id?: string | null
          created_at?: string
          due_days?: number
          enabled?: boolean
          id?: string
          path_id?: string | null
          repeat_days?: number | null
          starts_at?: string
          tenant_id: string
          title: string
        }
        Update: {
          audience?: string
          course_id?: string | null
          created_at?: string
          due_days?: number
          enabled?: boolean
          id?: string
          path_id?: string | null
          repeat_days?: number | null
          starts_at?: string
          tenant_id?: string
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "training_rules_course_id_fkey"
            columns: ["course_id"]
            isOneToOne: false
            referencedRelation: "training_courses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "training_rules_path_id_fkey"
            columns: ["path_id"]
            isOneToOne: false
            referencedRelation: "training_paths"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "training_rules_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      training_video_views: {
        Row: {
          id: string
          kid_id: string
          tenant_id: string
          training_video_id: string
          viewed_at: string
        }
        ComputedFields: never
        Insert: {
          id?: string
          kid_id: string
          tenant_id: string
          training_video_id: string
          viewed_at?: string
        }
        Update: {
          id?: string
          kid_id?: string
          tenant_id?: string
          training_video_id?: string
          viewed_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "training_video_views_kid_id_fkey"
            columns: ["kid_id"]
            isOneToOne: false
            referencedRelation: "kids"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "training_video_views_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "training_video_views_training_video_id_fkey"
            columns: ["training_video_id"]
            isOneToOne: false
            referencedRelation: "training_videos"
            referencedColumns: ["id"]
          },
        ]
      }
      training_videos: {
        Row: {
          category: string
          coach_name: string | null
          created_at: string
          created_by: string | null
          description: string | null
          duration_sec: number | null
          featured: boolean
          id: string
          level: string
          mux_playback_id: string
          published_at: string | null
          tenant_id: string
          title: string
          updated_at: string
          view_count: number
        }
        ComputedFields: never
        Insert: {
          category: string
          coach_name?: string | null
          created_at?: string
          created_by?: string | null
          description?: string | null
          duration_sec?: number | null
          featured?: boolean
          id?: string
          level?: string
          mux_playback_id: string
          published_at?: string | null
          tenant_id: string
          title: string
          updated_at?: string
          view_count?: number
        }
        Update: {
          category?: string
          coach_name?: string | null
          created_at?: string
          created_by?: string | null
          description?: string | null
          duration_sec?: number | null
          featured?: boolean
          id?: string
          level?: string
          mux_playback_id?: string
          published_at?: string | null
          tenant_id?: string
          title?: string
          updated_at?: string
          view_count?: number
        }
        Relationships: [
          {
            foreignKeyName: "training_videos_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      videos: {
        Row: {
          created_at: string
          duration_seconds: number | null
          id: string
          mux_asset_id: string
          mux_playback_id: string | null
          purpose: string
          status: string
          tenant_id: string
          title: string | null
          updated_at: string
          uploaded_by_user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          duration_seconds?: number | null
          id?: string
          mux_asset_id: string
          mux_playback_id?: string | null
          purpose?: string
          status?: string
          tenant_id: string
          title?: string | null
          updated_at?: string
          uploaded_by_user_id: string
        }
        Update: {
          created_at?: string
          duration_seconds?: number | null
          id?: string
          mux_asset_id?: string
          mux_playback_id?: string | null
          purpose?: string
          status?: string
          tenant_id?: string
          title?: string | null
          updated_at?: string
          uploaded_by_user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "videos_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      waivers: {
        Row: {
          body_text: string
          created_at: string
          effective_date: string
          id: string
          is_active: boolean
          tenant_id: string
          version: number
        }
        ComputedFields: never
        Insert: {
          body_text: string
          created_at?: string
          effective_date?: string
          id?: string
          is_active?: boolean
          tenant_id: string
          version: number
        }
        Update: {
          body_text?: string
          created_at?: string
          effective_date?: string
          id?: string
          is_active?: boolean
          tenant_id?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "waivers_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      booking_instructor_attribution: {
        Row: {
          actual_coach_id: string | null
          attended_at: string | null
          booking_id: string | null
          kid_id: string | null
          location_id: string | null
          scheduled_coach_id: string | null
          scheduled_end: string | null
          scheduled_start: string | null
          session_type_id: string | null
          status: string | null
          tenant_id: string | null
        }
        ComputedFields: never
        Insert: {
          actual_coach_id?: string | null
          attended_at?: string | null
          booking_id?: string | null
          kid_id?: string | null
          location_id?: string | null
          scheduled_coach_id?: string | null
          scheduled_end?: string | null
          scheduled_start?: string | null
          session_type_id?: string | null
          status?: string | null
          tenant_id?: string | null
        }
        Update: {
          actual_coach_id?: string | null
          attended_at?: string | null
          booking_id?: string | null
          kid_id?: string | null
          location_id?: string | null
          scheduled_coach_id?: string | null
          scheduled_end?: string | null
          scheduled_start?: string | null
          session_type_id?: string | null
          status?: string | null
          tenant_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "bookings_coach_id_fkey"
            columns: ["scheduled_coach_id"]
            isOneToOne: false
            referencedRelation: "coaches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bookings_kid_id_fkey"
            columns: ["kid_id"]
            isOneToOne: false
            referencedRelation: "kids"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bookings_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "locations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bookings_session_type_id_fkey"
            columns: ["session_type_id"]
            isOneToOne: false
            referencedRelation: "session_types"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bookings_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Functions: {
      _get_caller_tenant_family_ids: {
        Args: Record<PropertyKey, never>
        Returns: string[]
      }
      _grant_achievement: {
        Args: { p_key: string; p_kid_id: string }
        Returns: undefined
      }
      _video_in_tenant: {
        Args: { p_tenant_id: string; p_video_id: string }
        Returns: boolean
      }
      _video_is_parent_upload: {
        Args: { p_tenant_id: string; p_user_id: string; p_video_id: string }
        Returns: boolean
      }
      activate_membership_with_scheduled_charge: {
        Args: {
          p_amount_cents: number
          p_charge_date: string
          p_family_id: string
          p_membership_id: string
          p_tenant_id: string
        }
        Returns: undefined
      }
      archive_camp_draft: { Args: { p_event_id: string }; Returns: undefined }
      assign_booking_cage: {
        Args: { p_booking_id: string; p_cage_number: string }
        Returns: undefined
      }
      book_session_with_friend: {
        Args: {
          p_coach_id: string
          p_guest_email?: string
          p_guest_name: string
          p_guest_phone?: string
          p_kid_id: string
          p_location_id: string
          p_request_id?: string
          p_scheduled_end: string
          p_scheduled_start: string
          p_session_type_id: string
          p_tenant_id: string
        }
        Returns: Json
      }
      book_session_with_friend_internal: {
        Args: {
          p_coach_id: string
          p_guest_email?: string
          p_guest_name: string
          p_guest_phone?: string
          p_kid_id: string
          p_location_id: string
          p_scheduled_end: string
          p_scheduled_start: string
          p_session_type_id: string
          p_tenant_id: string
        }
        Returns: Json
      }
      booking_capacity_has_room: {
        Args: {
          p_add?: number
          p_end: string
          p_exclude?: string
          p_location: string
          p_rental: boolean
          p_start: string
          p_tenant: string
        }
        Returns: boolean
      }
      calendar_events: {
        Args: { p_end: string; p_location: string[]; p_start: string }
        Returns: Json
      }
      can_access_coaching_booking: {
        Args: { p_booking: string }
        Returns: boolean
      }
      can_correct_booking_instructor: {
        Args: { p_location_id: string; p_tenant_id: string }
        Returns: boolean
      }
      can_manage_booking_location: {
        Args: { p_location_id: string; p_tenant_id: string }
        Returns: boolean
      }
      can_override_booking_capacity: {
        Args: { p_location_id: string; p_tenant_id: string }
        Returns: boolean
      }
      cancel_assignment_for_coach: {
        Args: { p_assignment_id: string }
        Returns: string
      }
      cancel_booking: {
        Args: { p_booking_id: string; p_override?: boolean; p_reason?: string }
        Returns: Json
      }
      cancel_booking_authorized_internal: {
        Args: { p_booking_id: string; p_override?: boolean; p_reason?: string }
        Returns: Json
      }
      cancel_booking_policy_internal: {
        Args: { p_booking_id: string; p_override?: boolean; p_reason?: string }
        Returns: Json
      }
      cancel_membership: {
        Args: { p_membership_id: string; p_override?: boolean }
        Returns: Json
      }
      check_in_booking: { Args: { p_booking_id: string }; Returns: Json }
      check_session_credits: {
        Args: { p_kid_id: string; p_tenant_id: string }
        Returns: number
      }
      claim_marketing_report: {
        Args: Record<PropertyKey, never>
        Returns: {
          account_id: string
          attempts: number
          cache_key: string
          kind: string
          last_error: string | null
          last_requested_at: string | null
          last_success_at: string | null
          last_viewed_at: string
          lease_token: string | null
          lease_until: string | null
          next_attempt_at: string
          parent_id: string | null
          payload: Json | null
          range_from: string | null
          range_to: string | null
          state: string
        }[]
        SetofOptions: {
          from: "*"
          to: "marketing_report_snapshots"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      claim_waitlist_spot: { Args: { p_waitlist_id: string }; Returns: Json }
      complete_assignment_for_kid: {
        Args: { p_assignment_id: string }
        Returns: {
          assignment_id: string
          new_balance: number
          points_credited: number
        }[]
      }
      consume_promo_code: {
        Args: { p_code: string; p_plan_name?: string }
        Returns: Json
      }
      create_customer_booking: {
        Args: {
          p_coach_id?: string
          p_kid_id: string
          p_location_id: string
          p_request_id: string
          p_scheduled_start: string
          p_session_type_id: string
        }
        Returns: Json
      }
      create_public_booking: {
        Args: {
          p_coach_id: string
          p_kid_id: string
          p_location_id: string
          p_request_id?: string
          p_scheduled_start: string
          p_session_type_id: string
          p_tenant_slug: string
        }
        Returns: {
          booking_id: string
        }[]
      }
      create_staff_booking: {
        Args: {
          p_cage_number?: string
          p_coach_id?: string
          p_kid_id: string
          p_location_id: string
          p_notes?: string
          p_request_id?: string
          p_scheduled_end: string
          p_scheduled_start: string
          p_session_type_id: string
        }
        Returns: Json
      }
      create_staff_booking_series: {
        Args: {
          p_cage_number?: string
          p_kid_id: string
          p_location_id: string
          p_notes?: string
          p_request_id?: string
          p_session_type_id: string
          p_starts: string[]
        }
        Returns: Json
      }
      create_staff_walkin: {
        Args: {
          p_cage_number?: string
          p_kid_id: string
          p_location_id: string
          p_notes?: string
          p_request_id?: string
          p_session_type_id: string
        }
        Returns: Json
      }
      crm_authorized_locations: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      crm_calendar_booking_context: { Args: { p_slug: string }; Returns: Json }
      crm_calendar_hosts: {
        Args: { p_calendar: string; p_exclude?: string; p_start: string }
        Returns: string[]
      }
      crm_calendar_outcome: {
        Args: { p_id: string; p_location: string; p_status: string }
        Returns: Json
      }
      crm_calendar_outcome_reservation: {
        Args: { p_id: string; p_location: string; p_status: string }
        Returns: Json
      }
      crm_calendar_public: {
        Args: { p_date: string; p_slug: string }
        Returns: Json
      }
      crm_calendar_reschedule: {
        Args: {
          p_id: string
          p_key: string
          p_location: string
          p_start: string
        }
        Returns: Json
      }
      crm_calendar_save: {
        Args: { p_data: Json; p_location: string }
        Returns: Json
      }
      crm_calendar_set_evaluation_service: {
        Args: { p_location: string; p_session_type: string }
        Returns: Json
      }
      crm_calendar_snapshot: { Args: { p_location: string }; Returns: Json }
      crm_can_access: {
        Args: { p_location: string; p_tenant: string }
        Returns: boolean
      }
      crm_channel_connection_lease: {
        Args: { p_lease: string; p_location: string; p_release?: boolean }
        Returns: boolean
      }
      crm_channel_diagnostics_cleanup: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      crm_channel_internal: {
        Args: {
          p_actor: string
          p_args?: Json
          p_location: string
          p_operation: string
          p_role: string
          p_tenant: string
        }
        Returns: Json
      }
      crm_channel_release_readiness: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      crm_connection_operators: { Args: { p_location: string }; Returns: Json }
      crm_connection_setup: {
        Args: { p_binding: Json; p_config: Json; p_location: string }
        Returns: Json
      }
      crm_connection_setup_version: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      crm_contact_attempt_count: {
        Args: {
          p_email?: string
          p_location: string
          p_phone: string
          p_thread: string
        }
        Returns: number
      }
      crm_contact_experience_version: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      crm_contacts_execute: {
        Args: { p_command: Json; p_location: string }
        Returns: Json
      }
      crm_contacts_execute_base: {
        Args: { p_command: Json; p_location: string }
        Returns: Json
      }
      crm_contacts_smart_lists_version: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      crm_contacts_snapshot: { Args: { p_location: string }; Returns: Json }
      crm_contacts_snapshot_base: {
        Args: { p_location: string }
        Returns: Json
      }
      crm_contacts_tag_target: {
        Args: { c: Json; p_kid?: string; p_location: string; p_scope: string }
        Returns: string
      }
      crm_contacts_timestamp: { Args: { value: string }; Returns: string }
      crm_contacts_validate_filters: { Args: { f: Json }; Returns: undefined }
      crm_event: {
        Args: {
          p_author: string
          p_body: string
          p_kind: string
          p_sim: boolean
          p_status: string
        }
        Returns: Json
      }
      crm_execute: {
        Args: { p_command: Json; p_location: string }
        Returns: Json
      }
      crm_execute_before_experience: {
        Args: { p_command: Json; p_location: string }
        Returns: Json
      }
      crm_execute_core: {
        Args: { p_command: Json; p_location: string }
        Returns: Json
      }
      crm_execute_inquiry: {
        Args: { p_command: Json; p_location: string }
        Returns: Json
      }
      crm_google_reply_reason: {
        Args: {
          p_email: string
          p_location: string
          p_policy: Json
          p_thread: string
        }
        Returns: string
      }
      crm_ingress: {
        Args: {
          p_event_id: string
          p_payload: Json
          p_provider: string
          p_source: string
        }
        Returns: Json
      }
      crm_lead_booking_allow: {
        Args: { p_phone: string; p_slug: string }
        Returns: undefined
      }
      crm_lead_execute: {
        Args: { p_cmd: Json; p_hash: string; p_slug: string }
        Returns: Json
      }
      crm_lead_execute_reservation: {
        Args: { p_cmd: Json; p_hash: string; p_slug: string }
        Returns: Json
      }
      crm_lead_summary: { Args: { p_id: string }; Returns: Json }
      crm_message_status: { Args: { p_location: string }; Returns: Json }
      crm_messaging_control: {
        Args: {
          p_action: string
          p_actor: string
          p_args?: Json
          p_channel: string
          p_location: string
          p_role: string
          p_tenant: string
        }
        Returns: Json
      }
      crm_messaging_generation: {
        Args: { p_channel: string; p_location: string }
        Returns: string
      }
      crm_messaging_policy_reason: {
        Args: {
          p_channel: string
          p_endpoint: string
          p_location: string
          p_thread: string
        }
        Returns: string
      }
      crm_messaging_receive: {
        Args: {
          p_attempt: string
          p_body: string
          p_channel: string
          p_endpoint: string
          p_location: string
          p_provider_id: string
          p_status: string
        }
        Returns: Json
      }
      crm_normal_mailbox: {
        Args: {
          p_actor: string
          p_args?: Json
          p_location: string
          p_operation: string
          p_role: string
          p_tenant: string
        }
        Returns: Json
      }
      crm_pilot_begin: { Args: { p_attempt: string }; Returns: Json }
      crm_pilot_finish: {
        Args: { p_attempt: string; p_result: Json }
        Returns: undefined
      }
      crm_pilot_inbound: {
        Args: { p_account: string; p_event: Json }
        Returns: Json
      }
      crm_pilot_manage: {
        Args: { p_action: string; p_location: string; p_payload: Json }
        Returns: Json
      }
      crm_pilot_operator_allowed: {
        Args: { p_location: string; p_operator: string; p_tenant: string }
        Returns: boolean
      }
      crm_pilot_prepare: {
        Args: { p_location: string; p_thread?: string; p_worker?: boolean }
        Returns: Json
      }
      crm_pilot_reason: {
        Args: {
          l: Omit<
            Database["public"]["Tables"]["crm_locations"]["Row"],
            Database["public"]["Tables"]["crm_locations"]["ComputedFields"]
          >
          o: Omit<
            Database["public"]["Tables"]["crm_outbox"]["Row"],
            Database["public"]["Tables"]["crm_outbox"]["ComputedFields"]
          >
          p: Omit<
            Database["public"]["Tables"]["crm_pilot_config"]["Row"],
            Database["public"]["Tables"]["crm_pilot_config"]["ComputedFields"]
          >
          t: Omit<
            Database["public"]["Tables"]["crm_threads"]["Row"],
            Database["public"]["Tables"]["crm_threads"]["ComputedFields"]
          >
        }
        Returns: string
      }
      crm_pilot_receipt: {
        Args: { p_attempt: string; p_event: Json; p_leg: string }
        Returns: Json
      }
      crm_pilot_status: { Args: { p_location: string }; Returns: Json }
      crm_pilot_status_inquiry: { Args: { p_location: string }; Returns: Json }
      crm_provider_event: {
        Args: { p_account: string; p_destination: string; p_event: Json }
        Returns: Json
      }
      crm_provider_event_inquiry: {
        Args: { p_account: string; p_destination: string; p_event: Json }
        Returns: Json
      }
      crm_reevaluate: {
        Args: { p_complete?: string; p_location: string }
        Returns: Json
      }
      crm_reply_identity_allowed: { Args: { d: Json }; Returns: boolean }
      crm_snapshot: { Args: { p_location: string }; Returns: Json }
      crm_suite_advance: { Args: { p_location: string }; Returns: undefined }
      crm_suite_command: {
        Args: { p_command: Json; p_location: string }
        Returns: Json
      }
      crm_suite_corporate: { Args: { p_location: string }; Returns: boolean }
      crm_suite_emit: {
        Args: {
          p_event: string
          p_key: string
          p_location: string
          p_thread: string
        }
        Returns: undefined
      }
      crm_suite_enroll: {
        Args: {
          p_event: string
          p_location: string
          p_thread: string
          p_workflow: string
        }
        Returns: string
      }
      crm_suite_entity: {
        Args: { p_id: string; p_location: string; p_type: string }
        Returns: string
      }
      crm_suite_execute: {
        Args: { p_command: Json; p_location: string }
        Returns: Json
      }
      crm_suite_import_details: {
        Args: {
          p_batch: string
          p_location: string
          p_raw: Json
          p_thread: string
        }
        Returns: undefined
      }
      crm_suite_intake: {
        Args: { p_data: Json; p_location: string }
        Returns: string
      }
      crm_suite_manager: { Args: { p_location: string }; Returns: boolean }
      crm_suite_record: {
        Args: {
          p_data: Json
          p_key: string
          p_kind: string
          p_location: string
        }
        Returns: string
      }
      crm_suite_reports: {
        Args: { p_filter?: Json; p_location: string }
        Returns: Json
      }
      crm_suite_snapshot: {
        Args: { p_filter?: Json; p_location: string }
        Returns: Json
      }
      crm_suite_validate: { Args: { p_steps: Json }; Returns: undefined }
      custom_access_token_hook: { Args: { event: Json }; Returns: Json }
      deduct_session_credit: { Args: { p_booking_id: string }; Returns: number }
      deduct_session_credits: {
        Args: { p_kid_id: string; p_n: number }
        Returns: number
      }
      expire_stale_waitlist_entries: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      finish_marketing_report: {
        Args: {
          p_error?: string
          p_key: string
          p_lease: string
          p_payload: Json
        }
        Returns: boolean
      }
      fulfill_confirmed_camp_purchase: {
        Args: { p_confirmation_id: string }
        Returns: Json
      }
      gen_redemption_code: { Args: Record<PropertyKey, never>; Returns: string }
      get_bookings_staff_checkin_roster: {
        Args: { p_end: string; p_start: string }
        Returns: Json
      }
      get_checkin_instructors: {
        Args: { p_location_id: string }
        Returns: {
          first_name: string
          id: string
          last_name: string
        }[]
      }
      get_coach_hours: {
        Args: { p_end_date: string; p_start_date: string; p_tenant_id: string }
        Returns: {
          cancelled_count: number
          coach_id: string
          coach_name: string
          completed_count: number
          confirmed_count: number
          no_show_count: number
          total_hours: number
        }[]
      }
      get_coaching_report: {
        Args: { p_end: string; p_start: string }
        Returns: Json
      }
      get_day_slot_availability: {
        Args: {
          p_end: string
          p_session_type_id: string
          p_start: string
          p_tenant_id: string
        }
        Returns: {
          capacity: number
          confirmed_count: number
          session_slot_key: string
          waitlist_count: number
        }[]
      }
      get_family_coaching_records: { Args: { p_kid: string }; Returns: Json }
      get_hittrax_leaderboard:
        | {
            Args: {
              p_age_group?: string
              p_location_id?: string
              p_metric: string
              p_scope?: string
            }
            Returns: {
              age_group: string
              first_name: string
              kid_id: string
              last_name: string
              rank: number
              value: number
            }[]
          }
        | {
            Args: {
              p_age_group?: string
              p_location_id?: string
              p_metric: string
              p_scope?: string
              p_sport_type?: string
            }
            Returns: {
              age_group: string
              first_name: string
              kid_id: string
              last_name: string
              rank: number
              value: number
            }[]
          }
      get_kid_weekly_rank_delta: { Args: { p_kid_id: string }; Returns: number }
      get_lesson_count_leaderboard: {
        Args: { p_location_id?: string }
        Returns: {
          first_name: string
          kid_id: string
          last_name: string
          lesson_count: number
          rank: number
        }[]
      }
      get_my_coach_id: { Args: Record<PropertyKey, never>; Returns: string }
      get_my_coach_preset: { Args: Record<PropertyKey, never>; Returns: string }
      get_player_coaching_history: {
        Args: { p_kid: string; p_page?: number }
        Returns: Json
      }
      get_public_availability: {
        Args: {
          p_date_range_end: string
          p_date_range_start: string
          p_duration_minutes?: number
          p_tenant_slug: string
        }
        Returns: {
          coach_first_name: string
          coach_id: string
          coach_last_name: string
          end_time: string
          is_available: boolean
          location_id: string
          location_name: string
          slot_date: string
          start_time: string
        }[]
      }
      get_public_session_types: {
        Args: { p_tenant_slug: string }
        Returns: {
          base_price_cents: number
          description: string
          duration_minutes: number
          id: string
          name: string
          type_category: string
        }[]
      }
      get_public_tenant_info: {
        Args: { p_tenant_slug: string }
        Returns: {
          brand_colors: Json
          brand_logo_url: string
          id: string
          name: string
          slug: string
        }[]
      }
      get_scoped_staff_checkin_roster: {
        Args: { p_end: string; p_start: string }
        Returns: Json
      }
      get_staff_checkin_roster: {
        Args: { p_end: string; p_start: string }
        Returns: Json
      }
      get_staff_coaching_records: { Args: { p_booking: string }; Returns: Json }
      is_scheduling_resource_free: {
        Args: {
          p_cage: string
          p_end: string
          p_exclude_booking?: string
          p_exclude_camp_day?: string
          p_location: string
          p_start: string
          p_tenant: string
        }
        Returns: boolean
      }
      is_scheduling_resource_free_without_lead_buffers: {
        Args: {
          p_cage: string
          p_end: string
          p_exclude_booking?: string
          p_exclude_camp_day?: string
          p_location: string
          p_start: string
          p_tenant: string
        }
        Returns: boolean
      }
      join_waitlist: {
        Args: {
          p_coach_id: string
          p_location_id: string
          p_scheduled_end: string
          p_scheduled_start: string
          p_session_slot_key: string
          p_session_type_id: string
        }
        Returns: {
          claim_deadline: string | null
          claimed_booking_id: string | null
          coach_id: string
          created_at: string
          family_id: string
          id: string
          kid_id: string
          location_id: string
          notified_at: string | null
          position: number
          scheduled_end: string
          scheduled_start: string
          session_slot_key: string
          session_type_id: string
          status: string
          tenant_id: string
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "booking_waitlist"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      leave_waitlist: { Args: { p_waitlist_id: string }; Returns: undefined }
      mark_coach_message_viewed: {
        Args: { p_message_id: string }
        Returns: undefined
      }
      mark_no_show: { Args: { p_booking_id: string }; Returns: Json }
      mark_redemption_fulfilled: {
        Args: { p_code: string }
        Returns: {
          amount_paid_cents: number | null
          amount_paid_points: number | null
          created_at: string
          family_id: string
          fulfilled_at: string | null
          fulfilled_by_user_id: string | null
          id: string
          kid_id: string
          payment_method: string
          product_id: string
          redemption_code: string
          status: string
          stripe_payment_intent_id: string | null
          tenant_id: string
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "orders"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      mark_redemption_fulfilled_staff: {
        Args: { p_code: string }
        Returns: {
          amount_paid_cents: number | null
          amount_paid_points: number | null
          created_at: string
          family_id: string
          fulfilled_at: string | null
          fulfilled_by_user_id: string | null
          id: string
          kid_id: string
          payment_method: string
          product_id: string
          redemption_code: string
          status: string
          stripe_payment_intent_id: string | null
          tenant_id: string
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "orders"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      marketing_ad_account_can_manage: {
        Args: { p_location: string }
        Returns: boolean
      }
      owns_coaching_athlete: { Args: { p_kid: string }; Returns: boolean }
      pause_marketing_sync: { Args: { p_seconds: number }; Returns: undefined }
      pause_membership: {
        Args: { p_membership_id: string; p_pause_end: string }
        Returns: Json
      }
      publish_waiver_version: {
        Args: {
          p_body_text: string
          p_effective_date: string
          p_tenant_id: string
        }
        Returns: {
          new_effective_date: string
          new_id: string
          new_version: number
        }[]
      }
      queue_due_marketing_reports: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      rate_coaching_lesson: {
        Args: { p_booking: string; p_comment?: string; p_score: number }
        Returns: Json
      }
      record_booking_attendance: {
        Args: {
          p_action: string
          p_actual_coach_id?: string
          p_booking_id: string
          p_reason?: string
        }
        Returns: Json
      }
      record_training_view: {
        Args: { p_kid_id: string; p_video_id: string }
        Returns: boolean
      }
      redeem_reward_for_kid: {
        Args: { p_kid_id: string; p_product_id: string }
        Returns: {
          new_balance: number
          order_id: string
          redemption_code: string
        }[]
      }
      register_device_token: {
        Args: { p_expo_push_token: string; p_platform: string }
        Returns: undefined
      }
      remove_booking_capacity_override: {
        Args: { p_override_id: string; p_reason: string }
        Returns: undefined
      }
      request_marketing_report: {
        Args: {
          p_account: string
          p_from?: string
          p_key: string
          p_kind: string
          p_parent?: string
          p_refresh?: boolean
          p_to?: string
        }
        Returns: {
          account_id: string
          attempts: number
          cache_key: string
          kind: string
          last_error: string | null
          last_requested_at: string | null
          last_success_at: string | null
          last_viewed_at: string
          lease_token: string | null
          lease_until: string | null
          next_attempt_at: string
          parent_id: string | null
          payload: Json | null
          range_from: string | null
          range_to: string | null
          state: string
        }
        SetofOptions: {
          from: "*"
          to: "marketing_report_snapshots"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      restore_session_credit: {
        Args: { p_booking_id: string }
        Returns: number
      }
      resume_membership: { Args: { p_membership_id: string }; Returns: Json }
      retention_membership_state: { Args: { j: Json }; Returns: Json }
      retention_segment_state: { Args: { j: Json }; Returns: Json }
      review_assignment: {
        Args: { p_assignment_id: string; p_feedback: string; p_rating: number }
        Returns: {
          coach_user_id: string
          created_at: string
          description: string | null
          drill_video_id: string | null
          due_date: string | null
          duration_estimate_minutes: number | null
          family_id: string
          feedback: string | null
          id: string
          kid_id: string
          point_reward: number
          rating: number | null
          reviewed_at: string | null
          status: string
          submitted_at: string | null
          submitted_video_url: string | null
          tenant_id: string
          title: string
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "assignments"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      save_camp_draft: {
        Args: {
          p_capacity: number
          p_category: string
          p_days: Json
          p_event_id: string
          p_expected_version?: number
          p_location_id: string
          p_name: string
          p_request_id: string
          p_session_type_id: string
        }
        Returns: string
      }
      save_coaching_record: {
        Args: {
          p_data: Json
          p_kind: string
          p_request: string
          p_subject: string
        }
        Returns: Json
      }
      set_booking_capacity_override: {
        Args: {
          p_capacity: number
          p_category: string
          p_end: string
          p_location_id: string
          p_reason: string
          p_start: string
        }
        Returns: string
      }
      set_manual_location_capacity: {
        Args: {
          p_lesson_capacity: number
          p_location_id: string
          p_rental_capacity: number
        }
        Returns: undefined
      }
      set_scheduling_resource: {
        Args: {
          p_active: boolean
          p_cage_number: string
          p_location_id: string
          p_purpose: string
          p_reason: string
        }
        Returns: string
      }
      sign_waiver: {
        Args: { p_app_version?: string; p_waiver_id: string }
        Returns: undefined
      }
      toggle_swing_favorite: { Args: { p_swing_id: string }; Returns: boolean }
      training_apply_rules: {
        Args: { p_tenant: string; p_user?: string }
        Returns: number
      }
      training_mutate: {
        Args: {
          p_action: string
          p_actor: string
          p_data?: Json
          p_id: string
          p_tenant: string
        }
        Returns: Json
      }
      undo_check_in: { Args: { p_booking_id: string }; Returns: Json }
      update_assignment_for_coach: {
        Args: {
          p_assignment_id: string
          p_description: string
          p_drill_video_id: string
          p_due_date: string
          p_title: string
        }
        Returns: {
          coach_user_id: string
          created_at: string
          description: string | null
          drill_video_id: string | null
          due_date: string | null
          duration_estimate_minutes: number | null
          family_id: string
          feedback: string | null
          id: string
          kid_id: string
          point_reward: number
          rating: number | null
          reviewed_at: string | null
          status: string
          submitted_at: string | null
          submitted_video_url: string | null
          tenant_id: string
          title: string
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "assignments"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      validate_promo_code: {
        Args: { p_code: string; p_plan_name?: string }
        Returns: Json
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  graphql_public: {
    Enums: {},
  },
  public: {
    Enums: {},
  },
} as const
