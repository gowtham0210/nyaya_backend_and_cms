import 'package:flutter_animate/flutter_animate.dart';
import 'package:material_ui/material_ui.dart';

import '../core/theme/app_colors.dart';
import '../core/theme/app_text.dart';
import '../core/constants/assets.dart';
import '../core/widgets/buttons.dart';
import '../core/widgets/media.dart';
import '../core/widgets/pressable.dart';
import '../core/widgets/surfaces.dart';
import '../core/widgets/sym.dart';


/// Brand accent per subject / section, used for stripes, chips and charts.
abstract final class CmsAccent {
  static const questions = AppColors.primary;
  static const flashcards = AppColors.coral;
  static const tips = AppColors.coinGold;
  static const oldNew = AppColors.mint;
  static const laws = AppColors.constitutionBench;

  static Color subject(String id) => switch (id) {
        'coi' => AppColors.primary,
        'bns' => AppColors.coral,
        'bnss' => AppColors.mint,
        'bsa' => AppColors.coinGold,
        'ica' => AppColors.constitutionBench,
        'trt' => AppColors.tribunal,
        _ => AppColors.primary,
      };

  /// Readable text colour for a chip tinted with [c].
  static Color on(Color c) => HSLColor.fromColor(c).withLightness(0.26).withSaturation(0.6).toColor();
}

/// Rounded gradient icon badge.
class IconBadge extends StatelessWidget {
  const IconBadge(this.icon, {super.key, required this.color, this.size = 44});
  final String icon;
  final Color color;
  final double size;

  @override
  Widget build(BuildContext context) {
    final hsl = HSLColor.fromColor(color);
    final dark = hsl.withLightness((hsl.lightness - 0.08).clamp(0.0, 1.0)).toColor();
    final onYellow = color == AppColors.yellow || color == AppColors.coinGold;
    return Container(
      width: size,
      height: size,
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(size * 0.3),
        gradient: LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [color, dark]),
        boxShadow: [BoxShadow(color: color.withValues(alpha: 0.35), blurRadius: 12, offset: const Offset(0, 5))],
      ),
      child: Center(child: Sym(icon, size: size * 0.5, color: onYellow ? AppColors.ink : Colors.white, fill: true)),
    );
  }
}

/// Page title row with an icon badge, count pill and actions.
class CmsPageHeader extends StatelessWidget {
  const CmsPageHeader({super.key, required this.title, required this.subtitle, this.actions = const [], this.icon, this.accent = AppColors.primary, this.count});
  final String title;
  final String subtitle;
  final List<Widget> actions;
  final String? icon;
  final Color accent;
  final int? count;

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    return Padding(
      padding: const EdgeInsets.only(bottom: 24),
      child: Wrap(
        spacing: 16,
        runSpacing: 14,
        crossAxisAlignment: WrapCrossAlignment.center,
        alignment: WrapAlignment.spaceBetween,
        children: [
          ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 620),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                if (icon != null) ...[IconBadge(icon!, color: accent, size: 52), const SizedBox(width: 16)],
                Flexible(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Flexible(child: Text(title, style: AppText.heading(28, color: p.ink, height: 1.15))),
                          if (count != null) ...[
                            const SizedBox(width: 12),
                            Container(
                              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                              decoration: BoxDecoration(color: accent.withValues(alpha: 0.16), borderRadius: BorderRadius.circular(999)),
                              child: Text('$count', style: AppText.body(13, w: FontWeight.w800, color: p.dark ? accent : CmsAccent.on(accent))),
                            ),
                          ],
                        ],
                      ),
                      const SizedBox(height: 6),
                      Text(subtitle, style: AppText.bodyText(color: p.muted)),
                    ],
                  ),
                ),
              ],
            ),
          ),
          Wrap(spacing: 10, runSpacing: 10, children: actions),
        ],
      ),
    ).animate().fadeIn(duration: 300.ms).slideY(begin: -0.1, end: 0, duration: 300.ms, curve: Curves.easeOutCubic);
  }
}

/// Multi-line capable text field in the app's field style.
class CmsField extends StatelessWidget {
  const CmsField({super.key, required this.label, required this.controller, this.hint, this.lines = 1, this.error, this.keyboard, this.onChanged, this.obscure = false, this.onSubmit});
  final bool obscure;
  final ValueChanged<String>? onSubmit;
  final String label;
  final TextEditingController controller;
  final String? hint;
  final int lines;
  final String? error;
  final TextInputType? keyboard;
  final ValueChanged<String>? onChanged;

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    final err = error != null;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        if (label.isNotEmpty) Padding(padding: const EdgeInsets.only(bottom: 6), child: Text(label, style: AppText.small(color: p.ink, w: FontWeight.w600))),
        Container(
          padding: const EdgeInsets.symmetric(horizontal: 14),
          decoration: BoxDecoration(
            color: p.surface,
            borderRadius: BorderRadius.circular(14),
            border: Border.all(color: err ? AppColors.wrong : p.border, width: 1.5),
          ),
          child: TextField(
            controller: controller,
            obscureText: obscure,
            onSubmitted: onSubmit,
            minLines: lines,
            maxLines: lines == 1 ? 1 : lines + 4,
            keyboardType: keyboard ?? (lines > 1 ? TextInputType.multiline : TextInputType.text),
            onChanged: onChanged,
            cursorColor: p.primary,
            style: AppText.body(15, w: FontWeight.w500, color: p.ink),
            decoration: InputDecoration(
              border: InputBorder.none,
              isDense: true,
              contentPadding: const EdgeInsets.symmetric(vertical: 14),
              hintText: hint,
              hintStyle: AppText.body(15, color: p.iconMuted),
            ),
          ),
        ),
        if (err) Padding(padding: const EdgeInsets.only(top: 6, left: 4), child: Text(error!, style: AppText.caption(color: AppColors.wrongText))),
      ],
    );
  }
}

/// Pill-group single choice (used instead of a dropdown to stay on-theme).
class CmsChoice<T> extends StatelessWidget {
  const CmsChoice({super.key, required this.label, required this.options, required this.value, required this.onChanged});
  final String label;
  final Map<T, String> options;
  final T value;
  final ValueChanged<T> onChanged;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Padding(padding: const EdgeInsets.only(bottom: 8), child: Text(label, style: AppText.small(color: context.p.ink, w: FontWeight.w600))),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: [for (final e in options.entries) FilterPill(e.value, selected: e.key == value, onTap: () => onChanged(e.key))],
        ),
      ],
    );
  }
}

/// Modal editor: title, scrollable form body, Cancel / Save.
class CmsFormDialog extends StatelessWidget {
  const CmsFormDialog({super.key, required this.title, required this.children, required this.onSave, this.saveLabel = 'Save'});
  final String title;
  final List<Widget> children;
  final VoidCallback onSave;
  final String saveLabel;

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    return Dialog(
      insetPadding: const EdgeInsets.all(16),
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 720, maxHeight: 760),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(24, 14, 8, 10),
              child: Row(
                children: [
                  Container(width: 8, height: 28, margin: const EdgeInsets.only(right: 12), decoration: BoxDecoration(color: AppColors.primary, borderRadius: BorderRadius.circular(4))),
                  Expanded(child: Text(title, style: AppText.heading(20, color: p.ink))),
                  RoundIconButton('close', label: 'Close', onTap: () => Navigator.of(context).pop()),
                ],
              ),
            ),
            Divider(color: p.divider),
            Flexible(
              child: SingleChildScrollView(
                padding: const EdgeInsets.all(24),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [for (final c in children) Padding(padding: const EdgeInsets.only(bottom: 16), child: c)],
                ),
              ),
            ),
            Divider(color: p.divider),
            Padding(
              padding: const EdgeInsets.all(16),
              child: Row(
                mainAxisAlignment: MainAxisAlignment.end,
                children: [
                  CmsButton('Cancel', kind: BtnKind.outline, height: 48, fontSize: 15, onPressed: () => Navigator.of(context).pop()),
                  const SizedBox(width: 10),
                  CmsButton(saveLabel, height: 48, fontSize: 15, icon: 'check', onPressed: onSave),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

Future<bool> confirmDelete(BuildContext context, String what) async {
  final p = context.p;
  final ok = await showDialog<bool>(
    context: context,
    builder: (ctx) => Dialog(
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 420),
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text('Delete this item?', style: AppText.h2(color: p.ink)),
              const SizedBox(height: 8),
              Text('$what will be removed from the CMS. This cannot be undone.', style: AppText.bodyText(color: p.muted)),
              const SizedBox(height: 20),
              Row(
                mainAxisAlignment: MainAxisAlignment.end,
                children: [
                  CmsButton('Keep it', kind: BtnKind.outline, height: 48, fontSize: 15, onPressed: () => Navigator.pop(ctx, false)),
                  const SizedBox(width: 10),
                  CmsButton('Delete', kind: BtnKind.danger, height: 48, fontSize: 15, icon: 'delete', onPressed: () => Navigator.pop(ctx, true)),
                ],
              ),
            ],
          ),
        ),
      ),
    ),
  );
  return ok ?? false;
}

void showToast(BuildContext context, String msg) {
  ScaffoldMessenger.of(context)
    ..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(content: Text(msg), duration: const Duration(seconds: 2)));
}

/// One content row: accent stripe, tags, title, edit and delete. Lifts on hover.
class CmsRow extends StatefulWidget {
  const CmsRow({super.key, required this.title, this.subtitle, this.tags = const [], required this.onEdit, this.onDelete, this.onTap, this.accent = AppColors.primary, this.index = 0, this.extra = const []});
  final List<Widget> extra;
  final String title;
  final String? subtitle;
  final List<String> tags;
  final VoidCallback onEdit;
  final VoidCallback? onDelete;
  final VoidCallback? onTap;
  final Color accent;
  final int index;

  @override
  State<CmsRow> createState() => _CmsRowState();
}

class _CmsRowState extends State<CmsRow> {
  bool _hover = false;

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    final a = widget.accent;
    final tags = [for (final t in widget.tags) if (t.isNotEmpty) t];
    return MouseRegion(
      onEnter: (_) => setState(() => _hover = true),
      onExit: (_) => setState(() => _hover = false),
      cursor: SystemMouseCursors.click,
      child: Padding(
        padding: const EdgeInsets.only(bottom: 12),
        child: Pressable(
          onTap: widget.onTap ?? widget.onEdit,
          scale: 0.99,
          child: AnimatedContainer(
            duration: const Duration(milliseconds: 160),
            curve: Curves.easeOut,
            transform: Matrix4.translationValues(0, _hover ? -2 : 0, 0),
            decoration: BoxDecoration(
              color: p.surface,
              borderRadius: BorderRadius.circular(18),
              border: Border.all(color: _hover ? a.withValues(alpha: 0.55) : p.border, width: 1.5),
              boxShadow: [BoxShadow(color: (_hover ? a : const Color(0xFF1E1B3A)).withValues(alpha: _hover ? 0.16 : 0.04), blurRadius: _hover ? 22 : 8, offset: Offset(0, _hover ? 10 : 3))],
            ),
            child: ClipRRect(
              borderRadius: BorderRadius.circular(16.5),
              child: IntrinsicHeight(
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    AnimatedContainer(duration: const Duration(milliseconds: 160), width: _hover ? 7 : 5, color: a),
                    Expanded(
                      child: Padding(
                        padding: const EdgeInsets.fromLTRB(16, 14, 4, 14),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            if (tags.isNotEmpty)
                              Padding(
                                padding: const EdgeInsets.only(bottom: 10),
                                child: Wrap(spacing: 6, runSpacing: 6, children: [
                                  for (var i = 0; i < tags.length; i++)
                                    i == 0
                                        ? TagChip(tags[i], bg: a.withValues(alpha: 0.18), fg: p.dark ? a : CmsAccent.on(a))
                                        : TagChip(tags[i], bg: p.primaryTintLight, fg: p.muted),
                                ]),
                              ),
                            Text(widget.title, maxLines: 2, overflow: TextOverflow.ellipsis, style: AppText.cardTitle(color: p.ink)),
                            if (widget.subtitle != null && widget.subtitle!.isNotEmpty) ...[
                              const SizedBox(height: 5),
                              Text(widget.subtitle!, maxLines: 2, overflow: TextOverflow.ellipsis, style: AppText.small(color: p.muted)),
                            ],
                          ],
                        ),
                      ),
                    ),
                    Center(
                      child: AnimatedOpacity(
                        duration: const Duration(milliseconds: 160),
                        opacity: _hover ? 1 : 0.55,
                        child: Row(children: [
                          ...widget.extra,
                          RoundIconButton('edit', label: 'Edit', color: p.primary, onTap: widget.onEdit),
                          if (widget.onDelete != null) RoundIconButton('delete', label: 'Delete', color: AppColors.wrongText, onTap: widget.onDelete!),
                          const SizedBox(width: 4),
                        ]),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    ).animate(delay: (30 * widget.index.clamp(0, 12)).ms).fadeIn(duration: 260.ms).slideY(begin: 0.06, end: 0, duration: 260.ms, curve: Curves.easeOutCubic);
  }
}

class CmsEmpty extends StatelessWidget {
  const CmsEmpty(this.message, {super.key});
  final String message;

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 40),
      child: Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const Pic(Img.owlThink, size: 120),
            const SizedBox(height: 12),
            Text(message, style: AppText.h2(color: p.ink)),
            const SizedBox(height: 4),
            Text('Try a different search or filter.', style: AppText.small(color: p.muted)),
          ],
        ),
      ),
    ).animate().fadeIn(duration: 300.ms).scale(begin: const Offset(0.96, 0.96), duration: 300.ms);
  }
}

class CmsSearch extends StatelessWidget {
  const CmsSearch({super.key, required this.controller, required this.hint, required this.onChanged});
  final TextEditingController controller;
  final String hint;
  final ValueChanged<String> onChanged;

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    return Container(
      height: 52,
      padding: const EdgeInsets.symmetric(horizontal: 16),
      decoration: BoxDecoration(color: p.surface, borderRadius: BorderRadius.circular(16), border: Border.all(color: p.border, width: 1.5), boxShadow: [BoxShadow(color: AppColors.primary.withValues(alpha: 0.06), blurRadius: 14, offset: const Offset(0, 4))]),
      child: Row(
        children: [
          Sym('search', size: 20, color: p.iconMuted),
          const SizedBox(width: 10),
          Expanded(
            child: TextField(
              controller: controller,
              onChanged: onChanged,
              cursorColor: p.primary,
              style: AppText.body(15, w: FontWeight.w500, color: p.ink),
              decoration: InputDecoration(border: InputBorder.none, isDense: true, hintText: hint, hintStyle: AppText.body(15, color: p.iconMuted)),
            ),
          ),
        ],
      ),
    );
  }
}

/// Wrapper that keeps a search string and rebuilds children from it.
class SearchableList extends StatefulWidget {
  const SearchableList({super.key, required this.hint, required this.builder, this.filters});
  final String hint;
  final Widget Function(BuildContext context, String query) builder;
  final Widget Function(BuildContext context, VoidCallback refresh)? filters;

  @override
  State<SearchableList> createState() => _SearchableListState();
}

class _SearchableListState extends State<SearchableList> {
  final _c = TextEditingController();
  String _q = '';

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        CmsSearch(controller: _c, hint: widget.hint, onChanged: (v) => setState(() => _q = v.trim().toLowerCase())),
        if (widget.filters != null) ...[const SizedBox(height: 12), widget.filters!(context, () => setState(() {}))],
        const SizedBox(height: 16),
        widget.builder(context, _q),
      ],
    );
  }
}

/// Sidebar item with hover, active bar and optional count pill.
class NavTile extends StatefulWidget {
  const NavTile({super.key, required this.icon, required this.label, required this.selected, required this.onTap, this.compact = false, this.count, this.accent = AppColors.primary});
  final String icon;
  final String label;
  final bool selected;
  final VoidCallback onTap;
  final bool compact;
  final int? count;
  final Color accent;

  @override
  State<NavTile> createState() => _NavTileState();
}

class _NavTileState extends State<NavTile> {
  bool _hover = false;

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    final sel = widget.selected;
    final fg = sel ? (p.dark ? Colors.white : p.primaryText) : (_hover ? p.ink : p.muted);
    return MouseRegion(
      onEnter: (_) => setState(() => _hover = true),
      onExit: (_) => setState(() => _hover = false),
      cursor: SystemMouseCursors.click,
      child: Pressable(
        onTap: widget.onTap,
        semanticLabel: widget.label,
        scale: 0.98,
        child: AnimatedContainer(
          duration: const Duration(milliseconds: 160),
          height: 48,
          margin: const EdgeInsets.only(bottom: 4),
          padding: EdgeInsets.symmetric(horizontal: widget.compact ? 0 : 12),
          decoration: BoxDecoration(
            color: sel ? p.primaryTint : (_hover ? p.primaryTintLight : Colors.transparent),
            borderRadius: BorderRadius.circular(14),
          ),
          child: Row(
            mainAxisAlignment: widget.compact ? MainAxisAlignment.center : MainAxisAlignment.start,
            children: [
              if (!widget.compact)
                AnimatedContainer(duration: const Duration(milliseconds: 160), width: 4, height: sel ? 22 : 0, margin: const EdgeInsets.only(right: 8), decoration: BoxDecoration(color: AppColors.primary, borderRadius: BorderRadius.circular(4))),
              Sym(widget.icon, size: 22, color: sel ? widget.accent : fg, fill: sel),
              if (!widget.compact) ...[
                const SizedBox(width: 12),
                Expanded(child: Text(widget.label, style: AppText.body(14, w: sel ? FontWeight.w700 : FontWeight.w600, color: fg))),
                if (widget.count != null)
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                    decoration: BoxDecoration(color: sel ? p.surface : p.primaryTintLight, borderRadius: BorderRadius.circular(999)),
                    child: Text('${widget.count}', style: AppText.caption(color: sel ? p.primaryText : p.muted, w: FontWeight.w700)),
                  ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}


/// [AppButton] that hugs its content (AppButton stretches inside a Wrap).
class CmsButton extends StatelessWidget {
  const CmsButton(this.label, {super.key, this.onPressed, this.kind = BtnKind.primary, this.icon, this.height = 48, this.fontSize = 15, this.expand = false});
  final String label;
  final VoidCallback? onPressed;
  final BtnKind kind;
  final String? icon;
  final double height;
  final double fontSize;
  final bool expand;

  @override
  Widget build(BuildContext context) => IntrinsicWidth(child: AppButton(label, kind: kind, icon: icon, height: height, fontSize: fontSize, expand: true, onPressed: onPressed));
}
