
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "steward": {
          Tables: {
            "allowance_entries": {
                  Row: {
                    "amount": number,"budget_id": string,"created_at": string,"due_date": string,"household_id": string,"id": string,"received_by": string | null,"received_transaction_id": string | null,"schedule_id": string,"status": Database["steward"]['Enums']["allowance_entry_status"]
                  }
                  ComputedFields: never
                  Insert: {
                    "amount": number,"budget_id": string,"created_at"?: string,"due_date": string,"household_id": string,"id"?: string,"received_by"?: string | null,"received_transaction_id"?: string | null,"schedule_id": string,"status"?: Database["steward"]['Enums']["allowance_entry_status"]
                  }
                  Update: {
                    "amount"?: number,"budget_id"?: string,"created_at"?: string,"due_date"?: string,"household_id"?: string,"id"?: string,"received_by"?: string | null,"received_transaction_id"?: string | null,"schedule_id"?: string,"status"?: Database["steward"]['Enums']["allowance_entry_status"]
                  }
                  Relationships: [
                    {
      foreignKeyName: "allowance_entries_budget_in_household"
      columns: ["household_id","budget_id"]
isOneToOne: false
      referencedRelation: "budgets"
      referencedColumns: ["household_id","id"]
    },{
      foreignKeyName: "allowance_entries_received_by"
      columns: ["household_id","received_by"]
isOneToOne: false
      referencedRelation: "people"
      referencedColumns: ["household_id","id"]
    },{
      foreignKeyName: "allowance_entries_schedule_in_budget"
      columns: ["budget_id","schedule_id"]
isOneToOne: false
      referencedRelation: "allowance_schedules"
      referencedColumns: ["budget_id","id"]
    },{
      foreignKeyName: "allowance_entries_transaction_in_budget"
      columns: ["budget_id","received_transaction_id"]
isOneToOne: false
      referencedRelation: "transactions"
      referencedColumns: ["budget_id","id"]
    }
                  ]
                },"allowance_schedules": {
                  Row: {
                    "active": boolean,"amount": number,"budget_id": string,"child_person_id": string,"created_at": string,"day": number,"destination_record_id": string,"entries_from": string,"frequency": Database["steward"]['Enums']["allowance_frequency"],"household_id": string,"id": string,"start_date": string
                  }
                  ComputedFields: never
                  Insert: {
                    "active"?: boolean,"amount": number,"budget_id": string,"child_person_id": string,"created_at"?: string,"day": number,"destination_record_id": string,"entries_from": string,"frequency": Database["steward"]['Enums']["allowance_frequency"],"household_id": string,"id"?: string,"start_date": string
                  }
                  Update: {
                    "active"?: boolean,"amount"?: number,"budget_id"?: string,"child_person_id"?: string,"created_at"?: string,"day"?: number,"destination_record_id"?: string,"entries_from"?: string,"frequency"?: Database["steward"]['Enums']["allowance_frequency"],"household_id"?: string,"id"?: string,"start_date"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "allowance_schedules_budget_in_household"
      columns: ["household_id","budget_id"]
isOneToOne: false
      referencedRelation: "budgets"
      referencedColumns: ["household_id","id"]
    },{
      foreignKeyName: "allowance_schedules_child_in_household"
      columns: ["household_id","child_person_id"]
isOneToOne: false
      referencedRelation: "people"
      referencedColumns: ["household_id","id"]
    },{
      foreignKeyName: "allowance_schedules_record_in_budget"
      columns: ["budget_id","destination_record_id"]
isOneToOne: false
      referencedRelation: "balance_record_totals"
      referencedColumns: ["budget_id","balance_record_id"]
    },{
      foreignKeyName: "allowance_schedules_record_in_budget"
      columns: ["budget_id","destination_record_id"]
isOneToOne: false
      referencedRelation: "balance_records"
      referencedColumns: ["budget_id","id"]
    }
                  ]
                },"audit_events": {
                  Row: {
                    "actor_person_id": string | null,"after": Json | null,"before": Json | null,"budget_id": string | null,"created_at": string,"household_id": string,"id": string,"kind": Database["steward"]['Enums']["audit_kind"],"row_id": string,"table_name": string
                  }
                  ComputedFields: never
                  Insert: {
                    "actor_person_id"?: string | null,"after"?: Json | null,"before"?: Json | null,"budget_id"?: string | null,"created_at"?: string,"household_id": string,"id"?: string,"kind": Database["steward"]['Enums']["audit_kind"],"row_id": string,"table_name": string
                  }
                  Update: {
                    "actor_person_id"?: string | null,"after"?: Json | null,"before"?: Json | null,"budget_id"?: string | null,"created_at"?: string,"household_id"?: string,"id"?: string,"kind"?: Database["steward"]['Enums']["audit_kind"],"row_id"?: string,"table_name"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "audit_events_household_id_fkey"
      columns: ["household_id"]
isOneToOne: false
      referencedRelation: "households"
      referencedColumns: ["id"]
    }
                  ]
                },"balance_records": {
                  Row: {
                    "archived_at": string | null,"budget_id": string,"created_at": string,"currency": string,"deleted_at": string | null,"household_id": string,"id": string,"is_main_spending": boolean,"kind": Database["steward"]['Enums']["balance_record_kind"],"name": string,"opening_balance": number,"target_amount": number | null,"target_date": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "archived_at"?: string | null,"budget_id": string,"created_at"?: string,"currency": string,"deleted_at"?: string | null,"household_id": string,"id"?: string,"is_main_spending"?: boolean,"kind": Database["steward"]['Enums']["balance_record_kind"],"name": string,"opening_balance"?: number,"target_amount"?: number | null,"target_date"?: string | null
                  }
                  Update: {
                    "archived_at"?: string | null,"budget_id"?: string,"created_at"?: string,"currency"?: string,"deleted_at"?: string | null,"household_id"?: string,"id"?: string,"is_main_spending"?: boolean,"kind"?: Database["steward"]['Enums']["balance_record_kind"],"name"?: string,"opening_balance"?: number,"target_amount"?: number | null,"target_date"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "balance_records_budget"
      columns: ["household_id","budget_id"]
isOneToOne: false
      referencedRelation: "budgets"
      referencedColumns: ["household_id","id"]
    },{
      foreignKeyName: "balance_records_budget_currency"
      columns: ["budget_id","currency"]
isOneToOne: false
      referencedRelation: "budgets"
      referencedColumns: ["id","currency"]
    }
                  ]
                },"budget_lines": {
                  Row: {
                    "category_id": string,"household_id": string,"id": string,"period_id": string,"planned_amount": number
                  }
                  ComputedFields: never
                  Insert: {
                    "category_id": string,"household_id": string,"id"?: string,"period_id": string,"planned_amount": number
                  }
                  Update: {
                    "category_id"?: string,"household_id"?: string,"id"?: string,"period_id"?: string,"planned_amount"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "budget_lines_category_in_household"
      columns: ["household_id","category_id"]
isOneToOne: false
      referencedRelation: "categories"
      referencedColumns: ["household_id","id"]
    },{
      foreignKeyName: "budget_lines_period"
      columns: ["household_id","period_id"]
isOneToOne: false
      referencedRelation: "periods"
      referencedColumns: ["household_id","id"]
    }
                  ]
                },"budgets": {
                  Row: {
                    "archived_at": string | null,"created_at": string,"currency": string,"deleted_at": string | null,"household_id": string,"id": string,"kind": Database["steward"]['Enums']["budget_kind"],"name": string,"owner_person_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "archived_at"?: string | null,"created_at"?: string,"currency"?: string,"deleted_at"?: string | null,"household_id": string,"id"?: string,"kind": Database["steward"]['Enums']["budget_kind"],"name": string,"owner_person_id"?: string | null
                  }
                  Update: {
                    "archived_at"?: string | null,"created_at"?: string,"currency"?: string,"deleted_at"?: string | null,"household_id"?: string,"id"?: string,"kind"?: Database["steward"]['Enums']["budget_kind"],"name"?: string,"owner_person_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "budgets_currency_fkey"
      columns: ["currency"]
isOneToOne: false
      referencedRelation: "currency"
      referencedColumns: ["code"]
    },{
      foreignKeyName: "budgets_household_id_fkey"
      columns: ["household_id"]
isOneToOne: false
      referencedRelation: "households"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "budgets_owner_in_household"
      columns: ["household_id","owner_person_id"]
isOneToOne: false
      referencedRelation: "people"
      referencedColumns: ["household_id","id"]
    }
                  ]
                },"categories": {
                  Row: {
                    "created_at": string,"deleted_at": string | null,"household_id": string,"id": string,"kind": Database["steward"]['Enums']["category_kind"],"name": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"deleted_at"?: string | null,"household_id": string,"id"?: string,"kind"?: Database["steward"]['Enums']["category_kind"],"name": string
                  }
                  Update: {
                    "created_at"?: string,"deleted_at"?: string | null,"household_id"?: string,"id"?: string,"kind"?: Database["steward"]['Enums']["category_kind"],"name"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "categories_household_id_fkey"
      columns: ["household_id"]
isOneToOne: false
      referencedRelation: "households"
      referencedColumns: ["id"]
    }
                  ]
                },"category_memory": {
                  Row: {
                    "category_id": string,"direction": Database["steward"]['Enums']["transaction_direction"],"household_id": string,"match_key": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "category_id": string,"direction": Database["steward"]['Enums']["transaction_direction"],"household_id": string,"match_key": string,"updated_at"?: string
                  }
                  Update: {
                    "category_id"?: string,"direction"?: Database["steward"]['Enums']["transaction_direction"],"household_id"?: string,"match_key"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "category_memory_category_in_household"
      columns: ["household_id","category_id"]
isOneToOne: false
      referencedRelation: "categories"
      referencedColumns: ["household_id","id"]
    },{
      foreignKeyName: "category_memory_household_id_fkey"
      columns: ["household_id"]
isOneToOne: false
      referencedRelation: "households"
      referencedColumns: ["id"]
    }
                  ]
                },"currency": {
                  Row: {
                    "code": string,"minor_units": number,"name": string
                  }
                  ComputedFields: never
                  Insert: {
                    "code": string,"minor_units": number,"name": string
                  }
                  Update: {
                    "code"?: string,"minor_units"?: number,"name"?: string
                  }
                  Relationships: [
                    
                  ]
                },"daily_limits": {
                  Row: {
                    "amount": number,"child_person_id": string,"created_at": string,"household_id": string,"id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "amount": number,"child_person_id": string,"created_at"?: string,"household_id": string,"id"?: string
                  }
                  Update: {
                    "amount"?: number,"child_person_id"?: string,"created_at"?: string,"household_id"?: string,"id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "daily_limits_child_in_household"
      columns: ["household_id","child_person_id"]
isOneToOne: false
      referencedRelation: "people"
      referencedColumns: ["household_id","id"]
    }
                  ]
                },"default_categories": {
                  Row: {
                    "active": boolean,"created_at": string,"id": number,"kind": Database["steward"]['Enums']["category_kind"],"name": string,"sort_order": number
                  }
                  ComputedFields: never
                  Insert: {
                    "active"?: boolean,"created_at"?: string,"id"?: never,"kind"?: Database["steward"]['Enums']["category_kind"],"name": string,"sort_order": number
                  }
                  Update: {
                    "active"?: boolean,"created_at"?: string,"id"?: never,"kind"?: Database["steward"]['Enums']["category_kind"],"name"?: string,"sort_order"?: number
                  }
                  Relationships: [
                    
                  ]
                },"favourites": {
                  Row: {
                    "amount": number,"balance_record_id": string | null,"budget_id": string,"category_id": string | null,"created_at": string,"description": string,"direction": Database["steward"]['Enums']["transaction_direction"],"household_id": string,"id": string,"last_used_at": string,"match_key": string | null,"person_id": string,"use_count": number
                  }
                  ComputedFields: never
                  Insert: {
                    "amount": number,"balance_record_id"?: string | null,"budget_id": string,"category_id"?: string | null,"created_at"?: string,"description": string,"direction": Database["steward"]['Enums']["transaction_direction"],"household_id": string,"id"?: string,"last_used_at"?: string,"match_key"?: never,"person_id": string,"use_count"?: number
                  }
                  Update: {
                    "amount"?: number,"balance_record_id"?: string | null,"budget_id"?: string,"category_id"?: string | null,"created_at"?: string,"description"?: string,"direction"?: Database["steward"]['Enums']["transaction_direction"],"household_id"?: string,"id"?: string,"last_used_at"?: string,"match_key"?: never,"person_id"?: string,"use_count"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "favourites_budget"
      columns: ["household_id","budget_id"]
isOneToOne: false
      referencedRelation: "budgets"
      referencedColumns: ["household_id","id"]
    },{
      foreignKeyName: "favourites_category_in_household"
      columns: ["household_id","category_id"]
isOneToOne: false
      referencedRelation: "categories"
      referencedColumns: ["household_id","id"]
    },{
      foreignKeyName: "favourites_person"
      columns: ["household_id","person_id"]
isOneToOne: false
      referencedRelation: "people"
      referencedColumns: ["household_id","id"]
    },{
      foreignKeyName: "favourites_record_in_budget"
      columns: ["budget_id","balance_record_id"]
isOneToOne: false
      referencedRelation: "balance_record_totals"
      referencedColumns: ["budget_id","balance_record_id"]
    },{
      foreignKeyName: "favourites_record_in_budget"
      columns: ["budget_id","balance_record_id"]
isOneToOne: false
      referencedRelation: "balance_records"
      referencedColumns: ["budget_id","id"]
    }
                  ]
                },"households": {
                  Row: {
                    "billing_period": Database["steward"]['Enums']["billing_period"],"color_pair": string,"created_at": string,"currency": string,"id": string,"login_code": string,"name": string,"nickname": string | null,"owner_person_id": string,"parent_visibility": boolean,"plan": Database["steward"]['Enums']["plan_kind"],"subscription_status": Database["steward"]['Enums']["subscription_status"],"time_zone": string
                  }
                  ComputedFields: never
                  Insert: {
                    "billing_period"?: Database["steward"]['Enums']["billing_period"],"color_pair"?: string,"created_at"?: string,"currency"?: string,"id"?: string,"login_code": string,"name": string,"nickname"?: string | null,"owner_person_id": string,"parent_visibility"?: boolean,"plan"?: Database["steward"]['Enums']["plan_kind"],"subscription_status"?: Database["steward"]['Enums']["subscription_status"],"time_zone": string
                  }
                  Update: {
                    "billing_period"?: Database["steward"]['Enums']["billing_period"],"color_pair"?: string,"created_at"?: string,"currency"?: string,"id"?: string,"login_code"?: string,"name"?: string,"nickname"?: string | null,"owner_person_id"?: string,"parent_visibility"?: boolean,"plan"?: Database["steward"]['Enums']["plan_kind"],"subscription_status"?: Database["steward"]['Enums']["subscription_status"],"time_zone"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "households_currency_fkey"
      columns: ["currency"]
isOneToOne: false
      referencedRelation: "currency"
      referencedColumns: ["code"]
    },{
      foreignKeyName: "households_owner_in_household"
      columns: ["id","owner_person_id"]
isOneToOne: false
      referencedRelation: "people"
      referencedColumns: ["household_id","id"]
    }
                  ]
                },"import_rows": {
                  Row: {
                    "amount": number,"balance_record_id": string,"budget_id": string,"category_id": string | null,"created_at": string,"created_by": string | null,"description": string,"direction": Database["steward"]['Enums']["transaction_direction"],"household_id": string,"id": string,"occurred_on": string
                  }
                  ComputedFields: never
                  Insert: {
                    "amount": number,"balance_record_id": string,"budget_id": string,"category_id"?: string | null,"created_at"?: string,"created_by"?: string | null,"description": string,"direction"?: Database["steward"]['Enums']["transaction_direction"],"household_id": string,"id"?: string,"occurred_on": string
                  }
                  Update: {
                    "amount"?: number,"balance_record_id"?: string,"budget_id"?: string,"category_id"?: string | null,"created_at"?: string,"created_by"?: string | null,"description"?: string,"direction"?: Database["steward"]['Enums']["transaction_direction"],"household_id"?: string,"id"?: string,"occurred_on"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "import_rows_budget"
      columns: ["household_id","budget_id"]
isOneToOne: false
      referencedRelation: "budgets"
      referencedColumns: ["household_id","id"]
    },{
      foreignKeyName: "import_rows_category_in_household"
      columns: ["household_id","category_id"]
isOneToOne: false
      referencedRelation: "categories"
      referencedColumns: ["household_id","id"]
    },{
      foreignKeyName: "import_rows_created_by"
      columns: ["household_id","created_by"]
isOneToOne: false
      referencedRelation: "people"
      referencedColumns: ["household_id","id"]
    },{
      foreignKeyName: "import_rows_household_id_fkey"
      columns: ["household_id"]
isOneToOne: false
      referencedRelation: "households"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "import_rows_record_in_budget"
      columns: ["budget_id","balance_record_id"]
isOneToOne: false
      referencedRelation: "balance_record_totals"
      referencedColumns: ["budget_id","balance_record_id"]
    },{
      foreignKeyName: "import_rows_record_in_budget"
      columns: ["budget_id","balance_record_id"]
isOneToOne: false
      referencedRelation: "balance_records"
      referencedColumns: ["budget_id","id"]
    }
                  ]
                },"leftover_moves": {
                  Row: {
                    "amount": number,"budget_id": string,"created_at": string,"household_id": string,"id": string,"moved_by": string | null,"period_id": string,"transfer_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "amount": number,"budget_id": string,"created_at"?: string,"household_id": string,"id"?: string,"moved_by"?: string | null,"period_id": string,"transfer_id": string
                  }
                  Update: {
                    "amount"?: number,"budget_id"?: string,"created_at"?: string,"household_id"?: string,"id"?: string,"moved_by"?: string | null,"period_id"?: string,"transfer_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "leftover_moves_budget"
      columns: ["household_id","budget_id"]
isOneToOne: false
      referencedRelation: "budgets"
      referencedColumns: ["household_id","id"]
    },{
      foreignKeyName: "leftover_moves_period"
      columns: ["household_id","period_id"]
isOneToOne: false
      referencedRelation: "periods"
      referencedColumns: ["household_id","id"]
    }
                  ]
                },"notices": {
                  Row: {
                    "created_at": string,"household_id": string,"id": string,"kind": Database["steward"]['Enums']["notice_kind"],"payload": NonNullable<Json>,"read_at": string | null,"recipient_person_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"household_id": string,"id"?: string,"kind": Database["steward"]['Enums']["notice_kind"],"payload": NonNullable<Json>,"read_at"?: string | null,"recipient_person_id": string
                  }
                  Update: {
                    "created_at"?: string,"household_id"?: string,"id"?: string,"kind"?: Database["steward"]['Enums']["notice_kind"],"payload"?: NonNullable<Json>,"read_at"?: string | null,"recipient_person_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "notices_household_id_fkey"
      columns: ["household_id"]
isOneToOne: false
      referencedRelation: "households"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "notices_recipient_in_household"
      columns: ["household_id","recipient_person_id"]
isOneToOne: false
      referencedRelation: "people"
      referencedColumns: ["household_id","id"]
    }
                  ]
                },"people": {
                  Row: {
                    "auth_user_id": string | null,"birth_month": string | null,"body_font": string,"color_pair": string | null,"created_at": string,"deleted_at": string | null,"display_name": string,"first_signed_in_at": string | null,"household_id": string,"id": string,"idle_timeout_minutes": number,"role": Database["steward"]['Enums']["person_role"],"sign_in_type": Database["steward"]['Enums']["sign_in_type"],"status": Database["steward"]['Enums']["person_status"],"username": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "auth_user_id"?: string | null,"birth_month"?: string | null,"body_font"?: string,"color_pair"?: string | null,"created_at"?: string,"deleted_at"?: string | null,"display_name": string,"first_signed_in_at"?: string | null,"household_id": string,"id"?: string,"idle_timeout_minutes"?: number,"role": Database["steward"]['Enums']["person_role"],"sign_in_type": Database["steward"]['Enums']["sign_in_type"],"status"?: Database["steward"]['Enums']["person_status"],"username"?: string | null
                  }
                  Update: {
                    "auth_user_id"?: string | null,"birth_month"?: string | null,"body_font"?: string,"color_pair"?: string | null,"created_at"?: string,"deleted_at"?: string | null,"display_name"?: string,"first_signed_in_at"?: string | null,"household_id"?: string,"id"?: string,"idle_timeout_minutes"?: number,"role"?: Database["steward"]['Enums']["person_role"],"sign_in_type"?: Database["steward"]['Enums']["sign_in_type"],"status"?: Database["steward"]['Enums']["person_status"],"username"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "people_household_id_fkey"
      columns: ["household_id"]
isOneToOne: false
      referencedRelation: "households"
      referencedColumns: ["id"]
    }
                  ]
                },"periods": {
                  Row: {
                    "budget_id": string,"end_date": string,"household_id": string,"id": string,"start_date": string
                  }
                  ComputedFields: never
                  Insert: {
                    "budget_id": string,"end_date": string,"household_id": string,"id"?: string,"start_date": string
                  }
                  Update: {
                    "budget_id"?: string,"end_date"?: string,"household_id"?: string,"id"?: string,"start_date"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "periods_budget"
      columns: ["household_id","budget_id"]
isOneToOne: false
      referencedRelation: "budgets"
      referencedColumns: ["household_id","id"]
    }
                  ]
                },"purchase_requests": {
                  Row: {
                    "amount": number,"balance_record_id": string,"budget_id": string,"category_id": string | null,"child_person_id": string,"created_at": string,"decided_at": string | null,"decided_by": string | null,"description": string,"household_id": string,"id": string,"reason": string | null,"status": Database["steward"]['Enums']["purchase_request_status"]
                  }
                  ComputedFields: never
                  Insert: {
                    "amount": number,"balance_record_id": string,"budget_id": string,"category_id"?: string | null,"child_person_id": string,"created_at"?: string,"decided_at"?: string | null,"decided_by"?: string | null,"description": string,"household_id": string,"id"?: string,"reason"?: string | null,"status"?: Database["steward"]['Enums']["purchase_request_status"]
                  }
                  Update: {
                    "amount"?: number,"balance_record_id"?: string,"budget_id"?: string,"category_id"?: string | null,"child_person_id"?: string,"created_at"?: string,"decided_at"?: string | null,"decided_by"?: string | null,"description"?: string,"household_id"?: string,"id"?: string,"reason"?: string | null,"status"?: Database["steward"]['Enums']["purchase_request_status"]
                  }
                  Relationships: [
                    {
      foreignKeyName: "purchase_requests_budget_in_household"
      columns: ["household_id","budget_id"]
isOneToOne: false
      referencedRelation: "budgets"
      referencedColumns: ["household_id","id"]
    },{
      foreignKeyName: "purchase_requests_category_in_household"
      columns: ["household_id","category_id"]
isOneToOne: false
      referencedRelation: "categories"
      referencedColumns: ["household_id","id"]
    },{
      foreignKeyName: "purchase_requests_child_in_household"
      columns: ["household_id","child_person_id"]
isOneToOne: false
      referencedRelation: "people"
      referencedColumns: ["household_id","id"]
    },{
      foreignKeyName: "purchase_requests_decided_by"
      columns: ["household_id","decided_by"]
isOneToOne: false
      referencedRelation: "people"
      referencedColumns: ["household_id","id"]
    },{
      foreignKeyName: "purchase_requests_record_in_budget"
      columns: ["budget_id","balance_record_id"]
isOneToOne: false
      referencedRelation: "balance_record_totals"
      referencedColumns: ["budget_id","balance_record_id"]
    },{
      foreignKeyName: "purchase_requests_record_in_budget"
      columns: ["budget_id","balance_record_id"]
isOneToOne: false
      referencedRelation: "balance_records"
      referencedColumns: ["budget_id","id"]
    }
                  ]
                },"transaction_splits": {
                  Row: {
                    "amount": number,"budget_id": string,"category_id": string,"created_at": string,"household_id": string,"id": string,"position": number,"transaction_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "amount": number,"budget_id": string,"category_id": string,"created_at"?: string,"household_id": string,"id"?: string,"position": number,"transaction_id": string
                  }
                  Update: {
                    "amount"?: number,"budget_id"?: string,"category_id"?: string,"created_at"?: string,"household_id"?: string,"id"?: string,"position"?: number,"transaction_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "transaction_splits_category_in_household"
      columns: ["household_id","category_id"]
isOneToOne: false
      referencedRelation: "categories"
      referencedColumns: ["household_id","id"]
    },{
      foreignKeyName: "transaction_splits_entry"
      columns: ["household_id","budget_id","transaction_id"]
isOneToOne: false
      referencedRelation: "transactions"
      referencedColumns: ["household_id","budget_id","id"]
    }
                  ]
                },"transactions": {
                  Row: {
                    "amount": number,"approval_status": Database["steward"]['Enums']["approval_status"],"balance_record_id": string,"budget_id": string,"category_id": string | null,"created_at": string,"created_by": string | null,"deleted_at": string | null,"description": string,"direction": Database["steward"]['Enums']["transaction_direction"],"household_id": string,"id": string,"occurred_at_time": string | null,"occurred_on": string,"purchase_request_id": string | null,"reset_id": string | null,"source": Database["steward"]['Enums']["transaction_source"],"store": string | null,"transfer_id": string | null,"updated_at": string,"updated_by": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "amount": number,"approval_status"?: Database["steward"]['Enums']["approval_status"],"balance_record_id": string,"budget_id": string,"category_id"?: string | null,"created_at"?: string,"created_by"?: string | null,"deleted_at"?: string | null,"description": string,"direction"?: Database["steward"]['Enums']["transaction_direction"],"household_id": string,"id"?: string,"occurred_at_time"?: string | null,"occurred_on": string,"purchase_request_id"?: string | null,"reset_id"?: string | null,"source"?: Database["steward"]['Enums']["transaction_source"],"store"?: string | null,"transfer_id"?: string | null,"updated_at"?: string,"updated_by"?: string | null
                  }
                  Update: {
                    "amount"?: number,"approval_status"?: Database["steward"]['Enums']["approval_status"],"balance_record_id"?: string,"budget_id"?: string,"category_id"?: string | null,"created_at"?: string,"created_by"?: string | null,"deleted_at"?: string | null,"description"?: string,"direction"?: Database["steward"]['Enums']["transaction_direction"],"household_id"?: string,"id"?: string,"occurred_at_time"?: string | null,"occurred_on"?: string,"purchase_request_id"?: string | null,"reset_id"?: string | null,"source"?: Database["steward"]['Enums']["transaction_source"],"store"?: string | null,"transfer_id"?: string | null,"updated_at"?: string,"updated_by"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "transactions_budget"
      columns: ["household_id","budget_id"]
isOneToOne: false
      referencedRelation: "budgets"
      referencedColumns: ["household_id","id"]
    },{
      foreignKeyName: "transactions_category_in_household"
      columns: ["household_id","category_id"]
isOneToOne: false
      referencedRelation: "categories"
      referencedColumns: ["household_id","id"]
    },{
      foreignKeyName: "transactions_created_by"
      columns: ["household_id","created_by"]
isOneToOne: false
      referencedRelation: "people"
      referencedColumns: ["household_id","id"]
    },{
      foreignKeyName: "transactions_record_in_budget"
      columns: ["budget_id","balance_record_id"]
isOneToOne: false
      referencedRelation: "balance_record_totals"
      referencedColumns: ["budget_id","balance_record_id"]
    },{
      foreignKeyName: "transactions_record_in_budget"
      columns: ["budget_id","balance_record_id"]
isOneToOne: false
      referencedRelation: "balance_records"
      referencedColumns: ["budget_id","id"]
    },{
      foreignKeyName: "transactions_request_in_budget"
      columns: ["budget_id","purchase_request_id"]
isOneToOne: false
      referencedRelation: "purchase_requests"
      referencedColumns: ["budget_id","id"]
    },{
      foreignKeyName: "transactions_updated_by"
      columns: ["household_id","updated_by"]
isOneToOne: false
      referencedRelation: "people"
      referencedColumns: ["household_id","id"]
    }
                  ]
                }
          }
          Views: {
            "balance_record_totals": {
                  Row: {
                    "balance_record_id": string,"budget_id": string,"current_balance": number | null,"household_id": string,"opening_balance": number
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "balance_records_budget"
      columns: ["household_id","budget_id"]
isOneToOne: false
      referencedRelation: "budgets"
      referencedColumns: ["household_id","id"]
    }
                  ]
                },"import_review": {
                  Row: {
                    "amount": number,"balance_record_id": string,"budget_id": string,"category_id": string | null,"created_at": string,"description": string,"direction": Database["steward"]['Enums']["transaction_direction"],"household_id": string,"id": string,"looks_like_copy": boolean | null,"occurred_on": string
                  }
                  ComputedFields: never
                  Insert: {
                           "amount"?: number | null,"balance_record_id"?: string | null,"budget_id"?: string | null,"category_id"?: string | null,"created_at"?: string | null,"description"?: string | null,"direction"?: Database["steward"]['Enums']["transaction_direction"] | null,"household_id"?: string | null,"id"?: string | null,"looks_like_copy"?: never,"occurred_on"?: string | null
                         }
                        Update: {
                           "amount"?: number | null,"balance_record_id"?: string | null,"budget_id"?: string | null,"category_id"?: string | null,"created_at"?: string | null,"description"?: string | null,"direction"?: Database["steward"]['Enums']["transaction_direction"] | null,"household_id"?: string | null,"id"?: string | null,"looks_like_copy"?: never,"occurred_on"?: string | null
                         }
                        Relationships: [
                    {
      foreignKeyName: "import_rows_budget"
      columns: ["household_id","budget_id"]
isOneToOne: false
      referencedRelation: "budgets"
      referencedColumns: ["household_id","id"]
    },{
      foreignKeyName: "import_rows_category_in_household"
      columns: ["household_id","category_id"]
isOneToOne: false
      referencedRelation: "categories"
      referencedColumns: ["household_id","id"]
    },{
      foreignKeyName: "import_rows_household_id_fkey"
      columns: ["household_id"]
isOneToOne: false
      referencedRelation: "households"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "import_rows_record_in_budget"
      columns: ["budget_id","balance_record_id"]
isOneToOne: false
      referencedRelation: "balance_record_totals"
      referencedColumns: ["budget_id","balance_record_id"]
    },{
      foreignKeyName: "import_rows_record_in_budget"
      columns: ["budget_id","balance_record_id"]
isOneToOne: false
      referencedRelation: "balance_records"
      referencedColumns: ["budget_id","id"]
    }
                  ]
                },"period_received": {
                  Row: {
                    "budget_id": string,"category_id": string | null,"period_id": string,"received": number | null
                  }
                  ComputedFields: never
                  Relationships: [
                    
                  ]
                },"period_spending": {
                  Row: {
                    "budget_id": string,"category_id": string | null,"period_id": string,"spent": number | null
                  }
                  ComputedFields: never
                  Relationships: [
                    
                  ]
                }
          }
          Functions: {
            "accept_invite":
{ Args: { "p_auth_user_id": string,"p_token_hash": string }; Returns: string
                           },
"add_default_categories":
{ Args: { "p_names"?: (string)[] }; Returns: number
                           },
"apply_stripe_subscription":
{ Args: { "p_billing_period"?: string,"p_customer_id": string,"p_event_id": string,"p_event_type": string,"p_household_id": string,"p_period_end": string,"p_plan"?: string,"p_stripe_status": string,"p_subscription_id": string }; Returns: string
                           },
"approve_import_rows":
{ Args: { "p_row_ids": (string)[] }; Returns: number
                           },
"approve_purchase_request":
{ Args: { "p_balance_record_id": string,"p_category_id": string,"p_request_id": string }; Returns: Json
                           },
"budget_reset_preview":
{ Args: { "p_budget": string }; Returns: Json
                           },
"cancel_invite":
{ Args: { "p_invite_id": string }; Returns: undefined
                           },
"cancel_purchase_request":
{ Args: { "p_request_id": string }; Returns: Json
                           },
"change_child_birth_month":
{ Args: { "p_month": number,"p_person": string,"p_year": number }; Returns: string
                           },
"change_goal_move":
{ Args: { "p_amount": number,"p_note": string,"p_occurred_on": string,"p_transfer_id": string }; Returns: string
                           },
"create_adult":
{ Args: { "p_actor": string,"p_auth_user_id": string,"p_display_name": string,"p_role": Database["steward"]['Enums']["person_role"],"p_username": string }; Returns: string
                           },
"create_child":
{ Args: { "p_actor": string,"p_auth_user_id": string,"p_birth_month": number,"p_birth_year": number,"p_display_name": string,"p_sign_in_type": Database["steward"]['Enums']["sign_in_type"],"p_username": string }; Returns: string
                           },
"create_invite":
{ Args: { "p_birth_month": number,"p_birth_year": number,"p_display_name": string,"p_email": string,"p_role": Database["steward"]['Enums']["person_role"] }; Returns: {
              "expires_at": string,"invite_id": string,"token": string
            }[]
                           },
"decline_purchase_request":
{ Args: { "p_request_id": string }; Returns: Json
                           },
"delete_goal":
{ Args: { "p_fingerprint"?: string,"p_goal": string,"p_mode": string,"p_to"?: string }; Returns: Json
                           },
"delete_my_account":
{ Args: { "p_hand_off_to"?: string }; Returns: string
                           },
"delete_removed_person":
{ Args: { "p_person_id": string }; Returns: string
                           },
"ensure_period":
{ Args: { "p_budget_id": string }; Returns: {
              "end_date": string,"id": string,"start_date": string
            }[]
                           },
"finish_temporary_password":
{ Args: { "p_person_id": string }; Returns: undefined
                           },
"goal_delete_preview":
{ Args: { "p_goal": string }; Returns: Json
                           },
"hand_off_owner":
{ Args: { "p_person_id": string }; Returns: undefined
                           },
"household_budgets_left_out":
{ Args: Record<PropertyKey, never>; Returns: {
              "owner_display_name": string,"reason": string
            }[]
                           },
"household_do_over_status":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"household_invites":
{ Args: Record<PropertyKey, never>; Returns: {
              "display_name": string,"email": string,"expires_at": string,"id": string,"role": Database["steward"]['Enums']["person_role"]
            }[]
                           },
"household_people":
{ Args: Record<PropertyKey, never>; Returns: {
              "display_name": string,"id": string,"is_minor": boolean,"is_owner": boolean,"role": Database["steward"]['Enums']["person_role"],"sign_in_type": Database["steward"]['Enums']["sign_in_type"],"username": string
            }[]
                           },
"household_totals":
{ Args: { "p_month": string }; Returns: {
              "budget_id": string,"category_id": string,"planned": number,"spent": number
            }[]
                           },
"invite_lookup":
{ Args: { "p_token_hash": string }; Returns: {
              "display_name": string,"email": string,"expires_at": string,"household_name": string,"invite_id": string,"inviter_name": string,"role": Database["steward"]['Enums']["person_role"]
            }[]
                           },
"kid_sign_in_begin":
{ Args: { "p_login_code": string,"p_username": string }; Returns: {
              "allowed": boolean,"email": string,"paused_until": string,"person_id": string
            }[]
                           },
"kid_sign_in_succeeded":
{ Args: { "p_person_id": string }; Returns: undefined
                           },
"mark_allowance_received":
{ Args: { "p_entry_id": string }; Returns: Json
                           },
"member_login":
{ Args: { "p_person_id": string }; Returns: {
              "household_code": string,"username": string
            }[]
                           },
"move_goal_money":
{ Args: { "p_account_id": string,"p_amount": number,"p_direction": string,"p_goal_id": string }; Returns: string
                           },
"move_leftover":
{ Args: { "p_amount": number,"p_period_id": string,"p_to_id": string }; Returns: string
                           },
"move_money":
{ Args: { "p_amount": number,"p_from": string,"p_to": string }; Returns: string
                           },
"my_billing_customer":
{ Args: Record<PropertyKey, never>; Returns: string
                           },
"my_budgets":
{ Args: Record<PropertyKey, never>; Returns: {
              "archived_at": string,"can_edit": boolean,"currency": string,"id": string,"is_mine": boolean,"kind": Database["steward"]['Enums']["budget_kind"],"name": string,"owner_display_name": string,"owner_role": Database["steward"]['Enums']["person_role"]
            }[]
                           },
"my_household_currency":
{ Args: Record<PropertyKey, never>; Returns: {
              "can_change": boolean,"currency": string
            }[]
                           },
"my_idle_timeout":
{ Args: Record<PropertyKey, never>; Returns: number
                           },
"my_person":
{ Args: Record<PropertyKey, never>; Returns: {
              "body_font": string,"color_pair": string,"display_name": string,"is_minor": boolean,"is_owner": boolean,"person_id": string,"role": Database["steward"]['Enums']["person_role"]
            }[]
                           },
"my_two_step_ok":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"password_change_begin":
{ Args: { "p_auth_user_id": string }; Returns: {
              "allowed": boolean,"email": string,"paused_until": string,"person_id": string,"sign_in_type": Database["steward"]['Enums']["sign_in_type"]
            }[]
                           },
"password_change_finish":
{ Args: { "p_keep_session": string,"p_person_id": string }; Returns: undefined
                           },
"people_with_two_step":
{ Args: Record<PropertyKey, never>; Returns: {
              "person_id": string
            }[]
                           },
"prepare_add_adult":
{ Args: { "p_display_name": string,"p_role": Database["steward"]['Enums']["person_role"],"p_username": string }; Returns: string
                           },
"prepare_add_child":
{ Args: { "p_birth_month": number,"p_birth_year": number,"p_display_name": string,"p_sign_in_type": Database["steward"]['Enums']["sign_in_type"],"p_username": string }; Returns: string
                           },
"prepare_password_reset":
{ Args: { "p_person_id": string }; Returns: {
              "actor_person_id": string,"member_auth_user_id": string
            }[]
                           },
"prepare_pin_reset":
{ Args: { "p_person_id": string }; Returns: {
              "actor_person_id": string,"child_auth_user_id": string
            }[]
                           },
"prepare_two_step_removal":
{ Args: { "p_person_id": string }; Returns: {
              "actor_person_id": string,"member_auth_user_id": string
            }[]
                           },
"record_password_reset":
{ Args: { "p_actor": string,"p_person_id": string }; Returns: undefined
                           },
"record_pin_reset":
{ Args: { "p_actor": string,"p_person_id": string }; Returns: undefined
                           },
"record_two_step_removal":
{ Args: { "p_actor": string,"p_person_id": string }; Returns: undefined
                           },
"register_household":
{ Args: { "p_age_wording_version": string,"p_auth_user_id": string,"p_billing_period": Database["steward"]['Enums']["billing_period"],"p_currency"?: string,"p_first_name": string,"p_last_name": string,"p_plan": Database["steward"]['Enums']["plan_kind"],"p_time_zone": string }; Returns: string
                           },
"remove_person":
{ Args: { "p_person_id": string }; Returns: string
                           },
"removed_people":
{ Args: Record<PropertyKey, never>; Returns: {
              "can_delete": boolean,"can_restore": boolean,"display_name": string,"id": string,"role": Database["steward"]['Enums']["person_role"]
            }[]
                           },
"rename_person":
{ Args: { "p_name": string,"p_person": string }; Returns: string
                           },
"renew_invite_token":
{ Args: { "p_invite_id": string }; Returns: {
              "expires_at": string,"token": string
            }[]
                           },
"reset_budget":
{ Args: { "p_budget": string,"p_fingerprint": string }; Returns: Json
                           },
"restore_person":
{ Args: { "p_person_id": string }; Returns: string
                           },
"save_favourite":
{ Args: { "p_transaction_id": string }; Returns: Json
                           },
"save_plan":
{ Args: { "p_lines": Json,"p_period_id": string }; Returns: undefined
                           },
"save_split_entry":
{ Args: { "p_amount": number,"p_balance_record_id": string,"p_budget_id"?: string,"p_category_id"?: string,"p_description": string,"p_direction": Database["steward"]['Enums']["transaction_direction"],"p_entry_id"?: string,"p_occurred_on": string,"p_parts": Json }; Returns: string
                           },
"set_goal_move_deleted":
{ Args: { "p_deleted": boolean,"p_transfer_id": string }; Returns: string
                           },
"set_household_color_pair":
{ Args: { "p_pair": string }; Returns: string
                           },
"set_household_currency":
{ Args: { "p_currency": string }; Returns: string
                           },
"set_household_nickname":
{ Args: { "p_nickname": string }; Returns: string
                           },
"set_my_body_font":
{ Args: { "p_font": string }; Returns: string
                           },
"set_my_color_pair":
{ Args: { "p_pair": string }; Returns: string
                           },
"set_my_idle_timeout":
{ Args: { "p_minutes": number }; Returns: number
                           },
"set_up_budget":
{ Args: { "p_budget_id": string,"p_lines": Json }; Returns: {
              "end_date": string,"id": string,"start_date": string
            }[]
                           },
"sign_in_has_person":
{ Args: { "p_auth_user_id": string }; Returns: boolean
                           },
"sign_in_in_use":
{ Args: { "p_auth_user_id": string }; Returns: boolean
                           },
"sign_in_used_by_other_app":
{ Args: { "p_auth_user_id": string }; Returns: boolean
                           },
"undo_budget_reset":
{ Args: { "p_budget": string }; Returns: Json
                           },
"username_sign_in_begin":
{ Args: { "p_login_code": string,"p_username": string }; Returns: {
              "allowed": boolean,"email": string,"must_set_password": boolean,"paused_until": string,"person_id": string,"sign_in_type": Database["steward"]['Enums']["sign_in_type"]
            }[]
                           },
"username_sign_in_succeeded":
{ Args: { "p_person_id": string }; Returns: undefined
                           }
          }
          Enums: {
            "allowance_entry_status": "expected"|"received","allowance_frequency": "weekly"|"every_two_weeks"|"monthly","approval_status": "not_needed"|"not_approved"|"approved","audit_kind": "visibility_changed"|"owner_changed"|"role_changed"|"person_status_changed"|"child_budget_edit"|"request_decided"|"pin_reset"|"password_set"|"password_reset"|"two_step_removed"|"name_changed"|"birth_month_changed"|"budget_reset"|"budget_reset_undone","balance_record_kind": "account"|"savings"|"goal","billing_period": "monthly"|"yearly","budget_kind": "personal"|"household","category_kind": "expense"|"income","notice_kind": "visibility_changed"|"child_deleted_account"|"over_daily_limit"|"two_step_removed"|"goal_deleted"|"budget_reset"|"budget_reset_undone","person_role": "parent"|"child"|"other_adult","person_status": "active"|"removed"|"archived","plan_kind": "family"|"individual","purchase_request_status": "pending"|"approved"|"declined"|"cancelled","sign_in_type": "email"|"username_pin"|"none"|"username_password","subscription_status": "unpaid"|"active"|"lapsed"|"cancelled","transaction_direction": "expense"|"income","transaction_source": "manual"|"allowance"|"request"|"system"
          }
          CompositeTypes: {
            [_ in never]: never
          }
        }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "steward">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
      Row: infer R
    }
    ? R
    : never
  : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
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
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
  ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
  : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  "steward": {
          Enums: {
            "allowance_entry_status": ["expected", "received"],"allowance_frequency": ["weekly", "every_two_weeks", "monthly"],"approval_status": ["not_needed", "not_approved", "approved"],"audit_kind": ["visibility_changed", "owner_changed", "role_changed", "person_status_changed", "child_budget_edit", "request_decided", "pin_reset", "password_set", "password_reset", "two_step_removed", "name_changed", "birth_month_changed", "budget_reset", "budget_reset_undone"],"balance_record_kind": ["account", "savings", "goal"],"billing_period": ["monthly", "yearly"],"budget_kind": ["personal", "household"],"category_kind": ["expense", "income"],"notice_kind": ["visibility_changed", "child_deleted_account", "over_daily_limit", "two_step_removed", "goal_deleted", "budget_reset", "budget_reset_undone"],"person_role": ["parent", "child", "other_adult"],"person_status": ["active", "removed", "archived"],"plan_kind": ["family", "individual"],"purchase_request_status": ["pending", "approved", "declined", "cancelled"],"sign_in_type": ["email", "username_pin", "none", "username_password"],"subscription_status": ["unpaid", "active", "lapsed", "cancelled"],"transaction_direction": ["expense", "income"],"transaction_source": ["manual", "allowance", "request", "system"]
          }
        }
} as const
