import 'package:material_ui/material_ui.dart';

/// Type scale from design-tokens.json. Headings: Plus Jakarta Sans. Body: Inter.
/// Hindi text falls back to Noto Sans Devanagari.
abstract final class AppText {
  static const _fallback = ['NotoSansDevanagari'];

  static TextStyle heading(double size, {FontWeight w = FontWeight.w800, Color? color, double? height}) => TextStyle(
        fontFamily: 'PlusJakartaSans',
        fontFamilyFallback: _fallback,
        fontSize: size,
        fontWeight: w,
        color: color,
        height: height,
      );

  static TextStyle body(double size, {FontWeight w = FontWeight.w400, Color? color, double? height}) => TextStyle(
        fontFamily: 'Inter',
        fontFamilyFallback: _fallback,
        fontSize: size,
        fontWeight: w,
        color: color,
        height: height,
      );

  static TextStyle display({Color? color}) => heading(32, color: color, height: 1.15);
  static TextStyle h1({Color? color}) => heading(24, color: color, height: 1.2);
  static TextStyle h2({Color? color}) => heading(18, w: FontWeight.w700, color: color, height: 1.25);
  static TextStyle cardTitle({Color? color}) => heading(16, w: FontWeight.w700, color: color, height: 1.25);
  static TextStyle bodyText({Color? color}) => body(15, color: color, height: 1.5);
  static TextStyle small({Color? color, FontWeight w = FontWeight.w500}) => body(13, w: w, color: color, height: 1.35);
  static TextStyle caption({Color? color, FontWeight w = FontWeight.w600}) => body(12, w: w, color: color, height: 1.3);
  static TextStyle nav({Color? color}) => body(11, w: FontWeight.w500, color: color);
}
