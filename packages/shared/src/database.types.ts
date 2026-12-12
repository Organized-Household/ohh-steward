
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "public": {
          Tables: {
            "balance_records": {
                  Row: {
                    "archived_at": string | null,"budget_id": string,"created_at": string,"currency": string,"deleted_at": string | null,"household_id": string,"id": string,"is_main_spending": boolean,"kind": Database["public"]['Enums']["balance_record_kind"],"name": string,"opening_balance": number,"target_amount": number | null,"target_date": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "archived_at"?: string | null,"budget_id": string,"created_at"?: string,"currency": string,"deleted_at"?: string | null,"household_id": string,"id"?: string,"is_main_spending"?: boolean,"kind": Database["public"]['Enums']["balance_record_kind"],"name": string,"opening_balance"?: number,"target_amount"?: number | null,"target_date"?: string | null
                  }
                  Update: {
                    "archived_at"?: string | null,"budget_id"?: string,"created_at"?: string,"currency"?: string,"deleted_at"?: string | null,"household_id"?: string,"id"?: string,"is_main_spending"?: boolean,"kind"?: Database["public"]['Enums']["balance_record_kind"],"name"?: string,"opening_balance"?: number,"target_amount"?: number | null,"target_date"?: string | null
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
                    "archived_at": string | null,"created_at": string,"currency": string,"deleted_at": string | null,"household_id": string,"id": string,"kind": Database["public"]['Enums']["budget_kind"],"name": string,"owner_person_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "archived_at"?: string | null,"created_at"?: string,"currency"?: string,"deleted_at"?: string | null,"household_id": string,"id"?: string,"kind": Database["public"]['Enums']["budget_kind"],"name": string,"owner_person_id"?: string | null
                  }
                  Update: {
                    "archived_at"?: string | null,"created_at"?: string,"currency"?: string,"deleted_at"?: string | null,"household_id"?: string,"id"?: string,"kind"?: Database["public"]['Enums']["budget_kind"],"name"?: string,"owner_person_id"?: string | null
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
                    "created_at": string,"deleted_at": string | null,"household_id": string,"id": string,"name": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"deleted_at"?: string | null,"household_id": string,"id"?: string,"name": string
                  }
                  Update: {
                    "created_at"?: string,"deleted_at"?: string | null,"household_id"?: string,"id"?: string,"name"?: string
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
                },"households": {
                  Row: {
                    "created_at": string,"id": string,"login_code": string,"name": string,"owner_person_id": string,"parent_visibility": boolean,"subscription_status": Database["public"]['Enums']["subscription_status"],"time_zone": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"login_code": string,"name": string,"owner_person_id": string,"parent_visibility"?: boolean,"subscription_status"?: Database["public"]['Enums']["subscription_status"],"time_zone": string
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"login_code"?: string,"name"?: string,"owner_person_id"?: string,"parent_visibility"?: boolean,"subscription_status"?: Database["public"]['Enums']["subscription_status"],"time_zone"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "households_owner_in_household"
      columns: ["id","owner_person_id"]
isOneToOne: false
      referencedRelation: "people"
      referencedColumns: ["household_id","id"]
    }
                  ]
                },"people": {
                  Row: {
                    "auth_user_id": string | null,"birth_date": string | null,"created_at": string,"deleted_at": string | null,"display_name": string,"first_signed_in_at": string | null,"household_id": string,"id": string,"role": Database["public"]['Enums']["person_role"],"sign_in_type": Database["public"]['Enums']["sign_in_type"],"status": Database["public"]['Enums']["person_status"],"username": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "auth_user_id"?: string | null,"birth_date"?: string | null,"created_at"?: string,"deleted_at"?: string | null,"display_name": string,"first_signed_in_at"?: string | null,"household_id": string,"id"?: string,"role": Database["public"]['Enums']["person_role"],"sign_in_type": Database["public"]['Enums']["sign_in_type"],"status"?: Database["public"]['Enums']["person_status"],"username"?: string | null
                  }
                  Update: {
                    "auth_user_id"?: string | null,"birth_date"?: string | null,"created_at"?: string,"deleted_at"?: string | null,"display_name"?: string,"first_signed_in_at"?: string | null,"household_id"?: string,"id"?: string,"role"?: Database["public"]['Enums']["person_role"],"sign_in_type"?: Database["public"]['Enums']["sign_in_type"],"status"?: Database["public"]['Enums']["person_status"],"username"?: string | null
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
                },"transactions": {
                  Row: {
                    "amount": number,"balance_record_id": string,"budget_id": string,"category_id": string | null,"created_at": string,"created_by": string | null,"deleted_at": string | null,"description": string,"direction": Database["public"]['Enums']["transaction_direction"],"household_id": string,"id": string,"occurred_at_time": string | null,"occurred_on": string,"store": string | null,"updated_at": string,"updated_by": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "amount": number,"balance_record_id": string,"budget_id": string,"category_id"?: string | null,"created_at"?: string,"created_by"?: string | null,"deleted_at"?: string | null,"description": string,"direction"?: Database["public"]['Enums']["transaction_direction"],"household_id": string,"id"?: string,"occurred_at_time"?: string | null,"occurred_on": string,"store"?: string | null,"updated_at"?: string,"updated_by"?: string | null
                  }
                  Update: {
                    "amount"?: number,"balance_record_id"?: string,"budget_id"?: string,"category_id"?: string | null,"created_at"?: string,"created_by"?: string | null,"deleted_at"?: string | null,"description"?: string,"direction"?: Database["public"]['Enums']["transaction_direction"],"household_id"?: string,"id"?: string,"occurred_at_time"?: string | null,"occurred_on"?: string,"store"?: string | null,"updated_at"?: string,"updated_by"?: string | null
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
                }
          }
          Functions: {
            [_ in never]: never
          }
          Enums: {
            "balance_record_kind": "account"|"savings"|"goal","budget_kind": "personal"|"household","person_role": "parent"|"child"|"other_adult","person_status": "active"|"removed"|"archived","sign_in_type": "email"|"username_pin"|"none","subscription_status": "unpaid"|"active"|"lapsed"|"cancelled","transaction_direction": "expense"|"income"
          }
          CompositeTypes: {
            [_ in never]: never
          }
        }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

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
  "public": {
          Enums: {
            "balance_record_kind": ["account", "savings", "goal"],"budget_kind": ["personal", "household"],"person_role": ["parent", "child", "other_adult"],"person_status": ["active", "removed", "archived"],"sign_in_type": ["email", "username_pin", "none"],"subscription_status": ["unpaid", "active", "lapsed", "cancelled"],"transaction_direction": ["expense", "income"]
          }
        }
} as const
