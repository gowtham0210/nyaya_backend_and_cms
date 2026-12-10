/// Supabase project the app and CMS talk to.
///
/// The publishable key is designed to be public: what it can do is limited by
/// the Row Level Security rules in supabase/schema.sql. Never put the secret
/// (service-role) key in this app.
class SupabaseConfig {
  static const url = String.fromEnvironment('SUPABASE_URL', defaultValue: 'https://xfbsamrnyhmfyiixjghm.supabase.co');
  static const publishableKey = String.fromEnvironment('SUPABASE_KEY', defaultValue: 'sb_publishable_xy5ZbazZc6ZkSSCwk1vGVA_iMGejd_8');
}
