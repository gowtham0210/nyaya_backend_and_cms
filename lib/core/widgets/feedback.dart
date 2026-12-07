import 'package:material_ui/material_ui.dart';

import '../theme/app_colors.dart';
import '../theme/app_text.dart';
import 'sym.dart';

/// Floating snackbar in the app style.
void showToast(BuildContext context, String message, {String? icon}) {
  final m = ScaffoldMessenger.of(context);
  m.hideCurrentSnackBar();
  m.showSnackBar(
    SnackBar(
      duration: const Duration(milliseconds: 2200),
      margin: const EdgeInsets.fromLTRB(16, 0, 16, 16),
      content: Row(
        children: [
          if (icon != null) ...[Sym(icon, size: 20, color: AppColors.yellow, fill: true), const SizedBox(width: 10)],
          Expanded(child: Text(message, style: AppText.small(color: Colors.white, w: FontWeight.w600))),
        ],
      ),
    ),
  );
}

/// Modal bottom sheet with the drag handle.
Future<T?> showAppSheet<T>(
  BuildContext context, {
  required WidgetBuilder builder,
  bool scroll = true,
  bool dismissible = true,
  Color? barrier,
}) {
  return showModalBottomSheet<T>(
    context: context,
    isScrollControlled: scroll,
    isDismissible: dismissible,
    enableDrag: dismissible,
    useSafeArea: true,
    barrierColor: barrier ?? AppColors.ink.withValues(alpha: 0.5),
    constraints: const BoxConstraints(maxWidth: 560),
    builder: (ctx) => SafeArea(
      top: false,
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Padding(
            padding: const EdgeInsets.only(top: 8, bottom: 4),
            child: Container(width: 40, height: 4, decoration: BoxDecoration(color: ctx.p.outline, borderRadius: BorderRadius.circular(2))),
          ),
          Flexible(child: builder(ctx)),
        ],
      ),
    ),
  );
}

/// Confirmation dialog. Returns true when confirmed.
Future<bool> confirmDialog(
  BuildContext context, {
  required String title,
  required String message,
  String confirm = 'Confirm',
  String cancel = 'Cancel',
  bool danger = false,
}) async {
  final r = await showDialog<bool>(
    context: context,
    builder: (ctx) => AlertDialog(
      title: Text(title, style: AppText.h2(color: ctx.p.ink)),
      content: Text(message, style: AppText.bodyText(color: ctx.p.muted)),
      actions: [
        TextButton(onPressed: () => Navigator.pop(ctx, false), child: Text(cancel, style: AppText.heading(14, w: FontWeight.w700, color: ctx.p.muted))),
        TextButton(
          onPressed: () => Navigator.pop(ctx, true),
          child: Text(confirm, style: AppText.heading(14, w: FontWeight.w700, color: danger ? AppColors.wrongText : ctx.p.primary)),
        ),
      ],
    ),
  );
  return r ?? false;
}
