import 'package:flutter_secure_storage/flutter_secure_storage.dart';

/// Where the long-lived refresh token is kept between app launches.
abstract class TokenStore {
  Future<String?> read();
  Future<void> write(String value);
  Future<void> delete();
}

/// Platform secure storage: Android Keystore, iOS/macOS Keychain, Windows/Linux credential stores. On the web the
/// plugin encrypts with the browser's WebCrypto before using localStorage, which is the best a browser offers.
class SecureTokenStore implements TokenStore {
  const SecureTokenStore();
  static const _key = 'nyaya_auth_v1';
  static const _s = FlutterSecureStorage();

  @override
  Future<String?> read() async {
    try {
      return await _s.read(key: _key);
    } catch (_) {
      return null; // unreadable (for example after a restore to a new device): the user simply signs in again
    }
  }

  @override
  Future<void> write(String value) => _s.write(key: _key, value: value);

  @override
  Future<void> delete() async {
    try {
      await _s.delete(key: _key);
    } catch (_) {}
  }
}

/// For tests.
class MemoryTokenStore implements TokenStore {
  String? value;
  @override
  Future<String?> read() async => value;
  @override
  Future<void> write(String v) async => value = v;
  @override
  Future<void> delete() async => value = null;
}
