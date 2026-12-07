import 'package:material_ui/material_ui.dart';

import '../theme/app_colors.dart';
import '../theme/app_text.dart';
import 'buttons.dart';
import 'sym.dart';

/// Screen with the standard back-arrow header and a scrollable body.
class PageScaffold extends StatelessWidget {
  const PageScaffold({
    super.key,
    required this.title,
    required this.child,
    this.actions = const [],
    this.bottom,
    this.onBack,
    this.scroll = true,
    this.padding = const EdgeInsets.fromLTRB(16, 4, 16, 24),
    this.showBack = true,
    this.titleWidget,
    this.bg,
  });

  final String title;
  final Widget? titleWidget;
  final Widget child;
  final List<Widget> actions;
  final Widget? bottom;
  final VoidCallback? onBack;
  final bool scroll;
  final EdgeInsetsGeometry padding;
  final bool showBack;
  final Color? bg;

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    return Scaffold(
      backgroundColor: bg ?? p.bg,
      body: SafeArea(
        child: Column(
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(4, 8, 4, 4),
              child: Row(
                children: [
                  if (showBack)
                    RoundIconButton('arrow_back', label: 'Back', color: p.ink, onTap: onBack ?? () => Navigator.of(context).maybePop())
                  else
                    const SizedBox(width: 12),
                  Expanded(
                    child: titleWidget ??
                        Semantics(
                          header: true,
                          child: Text(title, maxLines: 1, overflow: TextOverflow.ellipsis, style: AppText.heading(20, color: p.ink)),
                        ),
                  ),
                  ...actions,
                ],
              ),
            ),
            Expanded(child: scroll ? SingleChildScrollView(padding: padding, child: child) : Padding(padding: padding, child: child)),
            if (bottom != null)
              Container(
                padding: const EdgeInsets.fromLTRB(16, 10, 16, 14),
                decoration: BoxDecoration(color: p.bg, border: Border(top: BorderSide(color: p.divider))),
                child: bottom,
              ),
          ],
        ),
      ),
    );
  }
}

/// Large screen title used in tab roots ("Practice", "Arena").
class TabTitle extends StatelessWidget {
  const TabTitle(this.title, {super.key, this.actions = const []});
  final String title;
  final List<Widget> actions;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 12, 4, 6),
      child: Row(
        children: [
          Expanded(child: Semantics(header: true, child: Text(title, style: AppText.h1(color: context.p.ink)))),
          ...actions,
        ],
      ),
    );
  }
}

/// Text field in the app style (search, auth, edit profile).
class AppField extends StatelessWidget {
  const AppField({
    super.key,
    this.controller,
    this.hint,
    this.label,
    this.icon,
    this.obscure = false,
    this.keyboard,
    this.onChanged,
    this.onSubmitted,
    this.suffix,
    this.error,
    this.autofocus = false,
    this.maxLength,
    this.prefixText,
    this.textInputAction,
  });

  final TextEditingController? controller;
  final String? hint;
  final String? label;
  final String? icon;
  final bool obscure;
  final TextInputType? keyboard;
  final ValueChanged<String>? onChanged;
  final ValueChanged<String>? onSubmitted;
  final Widget? suffix;
  final String? error;
  final bool autofocus;
  final int? maxLength;
  final String? prefixText;
  final TextInputAction? textInputAction;

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    final hasErr = error != null;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        if (label != null)
          Padding(padding: const EdgeInsets.only(bottom: 6), child: Text(label!, style: AppText.small(color: p.ink, w: FontWeight.w600))),
        Container(
          constraints: const BoxConstraints(minHeight: 52),
          padding: const EdgeInsets.symmetric(horizontal: 14),
          decoration: BoxDecoration(
            color: p.surface,
            borderRadius: BorderRadius.circular(14),
            border: Border.all(color: hasErr ? AppColors.wrong : p.border, width: 1.5),
          ),
          child: Row(
            children: [
              if (icon != null) ...[Sym(icon!, size: 20, color: p.iconMuted), const SizedBox(width: 10)],
              if (prefixText != null) Padding(padding: const EdgeInsets.only(right: 8), child: Text(prefixText!, style: AppText.body(15, w: FontWeight.w600, color: p.ink))),
              Expanded(
                child: TextField(
                  controller: controller,
                  obscureText: obscure,
                  keyboardType: keyboard,
                  autofocus: autofocus,
                  maxLength: maxLength,
                  textInputAction: textInputAction,
                  onChanged: onChanged,
                  onSubmitted: onSubmitted,
                  cursorColor: p.primary,
                  style: AppText.body(15, w: FontWeight.w500, color: p.ink),
                  decoration: InputDecoration(
                    border: InputBorder.none,
                    isDense: true,
                    counterText: '',
                    contentPadding: const EdgeInsets.symmetric(vertical: 14),
                    hintText: hint,
                    hintStyle: AppText.body(15, color: p.iconMuted),
                  ),
                ),
              ),
              ?suffix,
            ],
          ),
        ),
        if (hasErr)
          Padding(padding: const EdgeInsets.only(top: 6, left: 4), child: Text(error!, style: AppText.caption(color: AppColors.wrongText))),
      ],
    );
  }
}
