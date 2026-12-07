import 'package:material_ui/material_ui.dart';

/// Colours from design-tokens.json. Brand colours that never change between
/// themes are static; surface/ink colours come from [Palette] (light + dark).
abstract final class AppColors {
  static const primary = Color(0xFF5B3FD9);
  static const primaryDark = Color(0xFF4329B8);
  static const primaryText = Color(0xFF2E1A8F);
  static const primaryTint = Color(0xFFE9E4FF);
  static const primaryTintLight = Color(0xFFF1EEFF);

  static const yellow = Color(0xFFFFC83D);
  static const coinGold = Color(0xFFF2B300);
  static const coral = Color(0xFFFF6B5B);
  static const mint = Color(0xFF2BC48A);
  static const mintText = Color(0xFF14915F);
  static const mintTextDark = Color(0xFF0E6B46);
  static const wrong = Color(0xFFFF4D6D);
  static const wrongText = Color(0xFFD62E4E);
  static const ink = Color(0xFF1E1B3A);

  // League tiers
  static const tribunal = Color(0xFFC98B5E);
  static const districtCourt = Color(0xFF9AA5B8);
  static const sessionsCourt = Color(0xFFFFC83D);
  static const highCourt = Color(0xFF2BC48A);
  static const supremeCourt = Color(0xFF5B3FD9);
  static const constitutionBench = Color(0xFF3EC6E0);

  // Soft feedback washes (quiz feedback sheets, banners).
  static const mintWash = Color(0xFFE3F7EF);
  static const wrongWash = Color(0xFFFFEAEE);
  static const coralWash = Color(0xFFFFEFEC);
  static const amberWash = Color(0xFFFFF4D6);
}

/// Theme-dependent colours.
@immutable
class Palette extends ThemeExtension<Palette> {
  const Palette({
    required this.bg,
    required this.surface,
    required this.raised,
    required this.ink,
    required this.muted,
    required this.iconMuted,
    required this.border,
    required this.divider,
    required this.outline,
    required this.primary,
    required this.primaryTint,
    required this.primaryTintLight,
    required this.primaryText,
    required this.dark,
  });

  final Color bg, surface, raised, ink, muted, iconMuted, border, divider, outline;
  final Color primary, primaryTint, primaryTintLight, primaryText;
  final bool dark;

  static const light = Palette(
    bg: Color(0xFFF6F5FF),
    surface: Color(0xFFFFFFFF),
    raised: Color(0xFFFFFFFF),
    ink: Color(0xFF1E1B3A),
    muted: Color(0xFF625E80),
    iconMuted: Color(0xFF8C88A8),
    border: Color(0xFFE2DFF2),
    divider: Color(0xFFEEECF8),
    outline: Color(0xFFC9C4E6),
    primary: Color(0xFF5B3FD9),
    primaryTint: Color(0xFFE9E4FF),
    primaryTintLight: Color(0xFFF1EEFF),
    primaryText: Color(0xFF2E1A8F),
    dark: false,
  );

  static const darkTheme = Palette(
    bg: Color(0xFF14122B),
    surface: Color(0xFF1E1B3A),
    raised: Color(0xFF2A2650),
    ink: Color(0xFFF1EFFF),
    muted: Color(0xFFA9A4C9),
    iconMuted: Color(0xFF8C88B0),
    border: Color(0xFF38336A),
    divider: Color(0xFF2A2650),
    outline: Color(0xFF4A4580),
    primary: Color(0xFF7C63FF),
    primaryTint: Color(0xFF2F2A66),
    primaryTintLight: Color(0xFF26214F),
    primaryText: Color(0xFFD9D2FF),
    dark: true,
  );

  @override
  Palette copyWith() => this;

  @override
  Palette lerp(ThemeExtension<Palette>? other, double t) => t < 0.5 ? this : (other as Palette? ?? this);
}

extension PaletteX on BuildContext {
  Palette get p => Theme.of(this).extension<Palette>() ?? Palette.light;
}
