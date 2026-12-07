import 'package:material_ui/material_ui.dart';

import '../theme/app_colors.dart';
import '../theme/app_text.dart';
import 'pressable.dart';
import 'sym.dart';

enum BtnKind { primary, yellow, dark, outline, tint, danger }

/// Primary action button (56 px) from the design system.
class AppButton extends StatelessWidget {
  const AppButton(
    this.label, {
    super.key,
    this.onPressed,
    this.kind = BtnKind.primary,
    this.icon,
    this.iconWidget,
    this.trailing,
    this.height = 56,
    this.expand = true,
    this.fontSize = 16,
  });

  final String label;
  final VoidCallback? onPressed;
  final BtnKind kind;
  final String? icon;
  final Widget? iconWidget;
  final String? trailing;
  final double height;
  final bool expand;
  final double fontSize;

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    late Color bg, fg;
    Color? border;
    switch (kind) {
      case BtnKind.primary:
        bg = AppColors.primary;
        fg = Colors.white;
      case BtnKind.yellow:
        bg = AppColors.yellow;
        fg = AppColors.ink;
      case BtnKind.dark:
        bg = p.dark ? const Color(0xFF3A3570) : AppColors.ink;
        fg = Colors.white;
      case BtnKind.outline:
        bg = p.surface;
        fg = p.ink;
        border = p.border;
      case BtnKind.tint:
        bg = p.primaryTint;
        fg = p.primaryText;
      case BtnKind.danger:
        bg = AppColors.wrong;
        fg = Colors.white;
    }
    final enabled = onPressed != null;
    if (!enabled) {
      bg = kind == BtnKind.outline ? p.surface : p.border;
      fg = p.iconMuted;
    }
    final child = Row(
      mainAxisSize: expand ? MainAxisSize.max : MainAxisSize.min,
      mainAxisAlignment: MainAxisAlignment.center,
      children: [
        if (iconWidget != null) ...[iconWidget!, const SizedBox(width: 10)] else if (icon != null) ...[Sym(icon!, size: 20, color: fg), const SizedBox(width: 8)],
        Flexible(
          child: Text(
            label,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: AppText.heading(fontSize, w: FontWeight.w700, color: fg),
          ),
        ),
        if (trailing != null) ...[const SizedBox(width: 8), Sym(trailing!, size: 20, color: fg)],
      ],
    );
    return Pressable(
      onTap: onPressed,
      semanticLabel: label,
      child: Container(
        height: height,
        constraints: const BoxConstraints(minWidth: 44),
        padding: EdgeInsets.symmetric(horizontal: expand ? 16 : 22),
        decoration: BoxDecoration(
          color: bg,
          borderRadius: BorderRadius.circular(height >= 56 ? 16 : 12),
          border: border == null ? null : Border.all(color: border, width: 1.5),
        ),
        alignment: Alignment.center,
        child: child,
      ),
    );
  }
}

/// Plain text link button ("Not now", "Maybe later").
class TextLink extends StatelessWidget {
  const TextLink(this.label, {super.key, this.onTap, this.color, this.size = 14});

  final String label;
  final VoidCallback? onTap;
  final Color? color;
  final double size;

  @override
  Widget build(BuildContext context) {
    return Pressable(
      onTap: onTap,
      child: ConstrainedBox(
        constraints: const BoxConstraints(minHeight: 44, minWidth: 44),
        child: Center(
          widthFactor: 1,
          child: Text(label, style: AppText.heading(size, w: FontWeight.w700, color: color ?? context.p.primary)),
        ),
      ),
    );
  }
}

/// 44 px round icon button.
class RoundIconButton extends StatelessWidget {
  const RoundIconButton(this.icon, {super.key, this.onTap, this.size = 24, this.color, this.label, this.fill = false});

  final String icon;
  final VoidCallback? onTap;
  final double size;
  final Color? color;
  final String? label;
  final bool fill;

  @override
  Widget build(BuildContext context) {
    return Pressable(
      onTap: onTap,
      semanticLabel: label ?? icon,
      child: SizedBox(
        width: 44,
        height: 44,
        child: Center(child: Sym(icon, size: size, color: color ?? context.p.muted, fill: fill)),
      ),
    );
  }
}
