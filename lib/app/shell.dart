import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../core/l10n/strings.dart';
import '../core/theme/app_colors.dart';
import '../core/theme/app_text.dart';
import '../core/widgets/pressable.dart';
import '../core/widgets/sym.dart';

/// Five-tab shell with the design's bottom navigation (80 px).
class AppShell extends StatelessWidget {
  const AppShell({super.key, required this.shell});

  final StatefulNavigationShell shell;

  static const _tabs = [
    ('Home', 'home'),
    ('Practice', 'menu_book'),
    ('Arena', 'trophy'),
    ('Discover', 'explore'),
    ('Profile', 'person'),
  ];

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    // Back on Practice / Arena / Discover / Profile returns to Home; only Back
    // on Home leaves the app. (Pages pushed above a tab handle Back themselves.)
    return PopScope(
      canPop: shell.currentIndex == 0,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) shell.goBranch(0);
      },
      child: Scaffold(
      backgroundColor: p.bg,
      body: shell,
      bottomNavigationBar: Container(
        decoration: BoxDecoration(
          color: p.surface,
          border: Border(top: BorderSide(color: p.divider)),
        ),
        child: SafeArea(
          top: false,
          child: SizedBox(
            height: 72,
            child: Row(
              children: [
                for (var i = 0; i < _tabs.length; i++)
                  Expanded(
                    child: _NavItem(
                      label: context.t(_tabs[i].$1),
                      icon: _tabs[i].$2,
                      active: shell.currentIndex == i,
                      onTap: () => shell.goBranch(i, initialLocation: i == shell.currentIndex),
                    ),
                  ),
              ],
            ),
          ),
        ),
      ),
      ),
    );
  }
}

/// Keeps every tab alive (like an IndexedStack) but fades and lifts the tab
/// that becomes active, so switching tabs is not an instant cut.
class FadeThroughBranches extends StatefulWidget {
  const FadeThroughBranches({super.key, required this.index, required this.children});
  final int index;
  final List<Widget> children;

  @override
  State<FadeThroughBranches> createState() => _FadeThroughBranchesState();
}

class _FadeThroughBranchesState extends State<FadeThroughBranches> with SingleTickerProviderStateMixin {
  late final AnimationController _c = AnimationController(vsync: this, duration: const Duration(milliseconds: 220), value: 1);
  late final Animation<double> _fade = CurvedAnimation(parent: _c, curve: Curves.easeOut);
  late final Animation<Offset> _lift = Tween<Offset>(begin: const Offset(0, 0.012), end: Offset.zero).animate(CurvedAnimation(parent: _c, curve: Curves.easeOutCubic));

  @override
  void didUpdateWidget(FadeThroughBranches old) {
    super.didUpdateWidget(old);
    if (old.index != widget.index) {
      if (MediaQuery.disableAnimationsOf(context)) {
        _c.value = 1;
      } else {
        _c.forward(from: 0);
      }
    }
  }

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Stack(
      fit: StackFit.expand,
      children: [
        for (var i = 0; i < widget.children.length; i++)
          Offstage(
            offstage: i != widget.index,
            child: TickerMode(
              enabled: i == widget.index,
              child: FadeTransition(
                opacity: i == widget.index ? _fade : const AlwaysStoppedAnimation(1.0),
                child: SlideTransition(position: i == widget.index ? _lift : const AlwaysStoppedAnimation(Offset.zero), child: widget.children[i]),
              ),
            ),
          ),
      ],
    );
  }
}

class _NavItem extends StatelessWidget {
  const _NavItem({required this.label, required this.icon, required this.active, required this.onTap});

  final String label;
  final String icon;
  final bool active;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    final color = active ? p.primary : p.iconMuted;
    return Semantics(
      selected: active,
      button: true,
      label: label,
      child: Pressable(
        onTap: onTap,
        scale: 0.94,
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            AnimatedContainer(
              duration: const Duration(milliseconds: 240),
              curve: Curves.easeOutCubic,
              width: active ? 56 : 34,
              height: 32,
              decoration: BoxDecoration(
                color: active ? p.primaryTint : Colors.transparent,
                borderRadius: BorderRadius.circular(16),
              ),
              child: Center(child: AnimatedScale(scale: active ? 1.08 : 1.0, duration: const Duration(milliseconds: 220), curve: Curves.easeOutBack, child: Sym(icon, size: 24, color: color, fill: active))),
            ),
            const SizedBox(height: 2),
            Text(label, maxLines: 1, style: AppText.nav(color: active ? p.primary : p.muted).copyWith(fontWeight: active ? FontWeight.w700 : FontWeight.w500)),
          ],
        ),
      ),
    );
  }
}
