/// Where the Nyaya Kural backend (Express API) lives. Set it at build time:
///   flutter run --dart-define=API_BASE_URL=https://api.example.com/api/v1
/// The default suits a desktop/web build next to a local backend. Android emulators reach the host machine at
/// http://10.0.2.2:5000/api/v1. Never put a secret in the app: it only needs this public address.
class ApiConfig {
  static const baseUrl = String.fromEnvironment('API_BASE_URL', defaultValue: 'http://localhost:5000/api/v1');
}
