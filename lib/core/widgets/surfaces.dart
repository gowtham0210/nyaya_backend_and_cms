import 'package:material_ui/material_ui.dart';

import '../motion/motion.dart';
import '../theme/app_colors.dart';
import '../theme/app_text.dart';
import 'pressable.dart';
import 'sym.dart';

/// White card with a hairline border (radius 18).
class AppCard extends StatelessWidget {
  const AppCard({
    super.key,
    required this.child,
    this.padding = const EdgeInsets.all(16),
    this.onTap,
    this.color,
    this.borderColor,
    this.radius = 18,
    this.margin,
    this.borderWidth = 1,
  });

  final Widget child;
  final EdgeInsetsGeometry padding;
  final VoidCallback? onTap;
  final Color? color;
  final Color? borderColor;
  final double radius;
  final EdgeInsetsGeometry? margin;
  final double borderWidth;

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    final box = Container(
      margin: margin,
      padding: padding,
      decoration: BoxDecoration(
        color: color ?? p.surface,
        borderRadius: BorderRadius.circular(radius),
        border: Border.all(color: borderColor ?? p.border, width: borderWidth),
      ),
      child: child,
    );
    return onTap == null ? box : Pressable(onTap: onTap, scale: 0.985, child: box);
  }
}

/// Section heading with an optional trailing link ("Full path", "See all").
class SectionHeader extends StatelessWidget {
  const SectionHeader(this.title, {super.key, this.action, this.onAction, this.trailingText, this.padding});

  final String title;
  final String? action;
  final VoidCallback? onAction;
  final String? trailingText;
  final EdgeInsetsGeometry? padding;

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    return Padding(
      padding: padding ?? EdgeInsets.zero,
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.center,
        children: [
          Expanded(child: Semantics(header: true, child: Text(title, style: AppText.h2(color: p.ink)))),
          if (trailingText != null) Text(trailingText!, style: AppText.small(color: p.muted)),
          if (action != null)
            Pressable(
              onTap: onAction,
              child: ConstrainedBox(
                constraints: const BoxConstraints(minHeight: 44),
                child: Center(
                  child: Text(action!, style: AppText.heading(13, w: FontWeight.w700, color: p.primary)),
                ),
              ),
            ),
        ],
      ),
    );
  }
}

/// Small solid label ("BNS · Murder vs culpable homicide").
class TagChip extends StatelessWidget {
  const TagChip(this.label, {super.key, this.bg, this.fg, this.size = 12});

  final String label;
  final Color? bg;
  final Color? fg;
  final double size;

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
      decoration: BoxDecoration(color: bg ?? p.primaryTint, borderRadius: BorderRadius.circular(999)),
      child: Text(label, style: AppText.body(size, w: FontWeight.w700, color: fg ?? p.primaryText)),
    );
  }
}

/// Selectable pill (filters, topics).
class FilterPill extends StatelessWidget {
  const FilterPill(this.label, {super.key, required this.selected, this.onTap, this.icon, this.count});

  final String label;
  final bool selected;
  final VoidCallback? onTap;
  final String? icon;
  final int? count;

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    final fg = selected ? Colors.white : p.ink;
    return Pressable(
      onTap: onTap,
      semanticLabel: label,
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 160),
        constraints: const BoxConstraints(minHeight: 40),
        padding: const EdgeInsets.symmetric(horizontal: 14),
        decoration: BoxDecoration(
          color: selected ? (p.dark ? p.primary : AppColors.ink) : p.surface,
          borderRadius: BorderRadius.circular(999),
          border: Border.all(color: selected ? Colors.transparent : p.border, width: 1.5),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            if (icon != null) ...[Sym(icon!, size: 16, color: fg), const SizedBox(width: 6)],
            Text(
              count == null ? label : '$label $count',
              style: AppText.body(13, w: FontWeight.w600, color: fg),
            ),
          ],
        ),
      ),
    );
  }
}

/// Segmented tabs ("This week | All leagues | Battles").
class SegTabs extends StatelessWidget {
  const SegTabs({super.key, required this.labels, required this.index, required this.onChanged});

  final List<String> labels;
  final int index;
  final ValueChanged<int> onChanged;

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    return Container(
      padding: const EdgeInsets.all(4),
      decoration: BoxDecoration(color: p.primaryTint.withValues(alpha: p.dark ? 0.5 : 0.7), borderRadius: BorderRadius.circular(14)),
      child: Row(
        children: [
          for (var i = 0; i < labels.length; i++)
            Expanded(
              child: Pressable(
                onTap: () => onChanged(i),
                scale: 0.98,
                child: AnimatedContainer(
                  duration: const Duration(milliseconds: 180),
                  height: 40,
                  alignment: Alignment.center,
                  decoration: BoxDecoration(
                    color: i == index ? p.surface : Colors.transparent,
                    borderRadius: BorderRadius.circular(11),
                    boxShadow: i == index
                        ? [BoxShadow(color: AppColors.ink.withValues(alpha: 0.08), blurRadius: 6, offset: const Offset(0, 2))]
                        : null,
                  ),
                  child: Text(
                    labels[i],
                    style: AppText.heading(13, w: FontWeight.w700, color: i == index ? p.ink : p.muted),
                  ),
                ),
              ),
            ),
        ],
      ),
    );
  }
}

/// Row inside grouped lists: leading icon, title/subtitle, trailing text or chevron.
class ListRow extends StatelessWidget {
  const ListRow({
    super.key,
    required this.title,
    this.subtitle,
    this.icon,
    this.leading,
    this.trailing,
    this.trailingText,
    this.onTap,
    this.chevron = true,
    this.titleColor,
    this.iconColor,
  });

  final String title;
  final String? subtitle;
  final String? icon;
  final Widget? leading;
  final Widget? trailing;
  final String? trailingText;
  final VoidCallback? onTap;
  final bool chevron;
  final Color? titleColor;
  final Color? iconColor;

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    return Pressable(
      onTap: onTap,
      scale: 0.99,
      child: ConstrainedBox(
        constraints: const BoxConstraints(minHeight: 56),
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
          child: Row(
            children: [
              if (leading != null) ...[leading!, const SizedBox(width: 12)],
              if (leading == null && icon != null) ...[
                Sym(icon!, size: 22, color: iconColor ?? p.primary),
                const SizedBox(width: 14),
              ],
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(title, style: AppText.body(15, w: FontWeight.w600, color: titleColor ?? p.ink)),
                    if (subtitle != null)
                      Padding(
                        padding: const EdgeInsets.only(top: 2),
                        child: Text(subtitle!, style: AppText.caption(color: p.muted, w: FontWeight.w500)),
                      ),
                  ],
                ),
              ),
              if (trailingText != null)
                Padding(
                  padding: const EdgeInsets.only(left: 8),
                  child: Text(trailingText!, style: AppText.small(color: p.muted)),
                ),
              if (trailing != null) Padding(padding: const EdgeInsets.only(left: 8), child: trailing),
              if (chevron && onTap != null) ...[
                const SizedBox(width: 4),
                Sym('chevron_right', size: 22, color: p.iconMuted),
              ],
            ],
          ),
        ),
      ),
    );
  }
}

/// Grouped card of rows separated by hairlines.
class GroupCard extends StatelessWidget {
  const GroupCard({super.key, required this.children, this.margin});

  final List<Widget> children;
  final EdgeInsetsGeometry? margin;

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    return Container(
      margin: margin,
      decoration: BoxDecoration(
        color: p.surface,
        borderRadius: BorderRadius.circular(18),
        border: Border.all(color: p.border),
      ),
      child: Column(
        children: [
          for (var i = 0; i < children.length; i++) ...[
            if (i > 0) Divider(height: 1, indent: 14, endIndent: 14, color: p.divider),
            children[i],
          ],
        ],
      ),
    );
  }
}

/// Row with a switch (Settings).
class ToggleRow extends StatelessWidget {
  const ToggleRow({super.key, required this.title, required this.value, required this.onChanged, this.icon, this.subtitle});

  final String title;
  final String? subtitle;
  final String? icon;
  final bool value;
  final ValueChanged<bool> onChanged;

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    return Pressable(
      onTap: () => onChanged(!value),
      scale: 0.99,
      child: ConstrainedBox(
        constraints: const BoxConstraints(minHeight: 56),
        child: Padding(
          padding: const EdgeInsets.fromLTRB(14, 6, 10, 6),
          child: Row(
            children: [
              if (icon != null) ...[Sym(icon!, size: 22, color: p.primary), const SizedBox(width: 14)],
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(title, style: AppText.body(15, w: FontWeight.w600, color: p.ink)),
                    if (subtitle != null) Text(subtitle!, style: AppText.caption(color: p.muted, w: FontWeight.w500)),
                  ],
                ),
              ),
              Semantics(
                toggled: value,
                label: title,
                child: Switch(value: value, onChanged: onChanged),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// Solid stat tile ("+20 XP earned").
class StatTile extends StatelessWidget {
  const StatTile({super.key, required this.value, required this.label, this.color, this.fg, this.icon, this.border = true, this.countTo, this.countFrom = 0, this.prefix = '', this.suffix = '', this.countDelay = Duration.zero, this.roll = false});

  final String value;
  final String label;
  final Color? color;
  final Color? fg;
  final Widget? icon;
  final bool border;

  /// When set, the value animates to this number (formatted as prefix + n + suffix).
  final int? countTo;
  final int countFrom;
  final String prefix, suffix;
  final Duration countDelay;

  /// Roll the digits vertically (used for streaks) instead of counting up.
  final bool roll;

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    final f = fg ?? (color == null ? p.primary : AppColors.ink);
    return Container(
      padding: const EdgeInsets.symmetric(vertical: 14, horizontal: 8),
      decoration: BoxDecoration(
        color: color ?? p.surface,
        borderRadius: BorderRadius.circular(16),
        border: color == null && border ? Border.all(color: p.border) : null,
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Row(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              if (icon != null) ...[icon!, const SizedBox(width: 4)],
              Flexible(
                child: countTo == null
                    ? Text(value, maxLines: 1, overflow: TextOverflow.ellipsis, style: AppText.heading(26, color: f))
                    : roll
                        ? RollingNumber(from: countFrom, to: countTo!, delay: countDelay, style: AppText.heading(26, color: f))
                        : CountUp(to: countTo!, from: countFrom, delay: countDelay, builder: (_, v) => Text('$prefix$v$suffix', maxLines: 1, overflow: TextOverflow.ellipsis, style: AppText.heading(26, color: f))),
              ),
            ],
          ),
          const SizedBox(height: 2),
          Text(label, textAlign: TextAlign.center, style: AppText.caption(color: color == null ? p.muted : f.withValues(alpha: 0.8), w: FontWeight.w600)),
        ],
      ),
    );
  }
}
