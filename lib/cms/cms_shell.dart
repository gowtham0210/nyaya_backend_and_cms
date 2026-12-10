import 'package:flutter/services.dart';
import 'package:flutter_animate/flutter_animate.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:intl/intl.dart';
import 'package:material_ui/material_ui.dart';

import '../core/constants/assets.dart';
import '../core/theme/app_colors.dart';
import '../core/theme/app_text.dart';
import '../core/widgets/buttons.dart';
import '../core/widgets/media.dart';
import '../core/widgets/pressable.dart';
import '../core/widgets/sym.dart';
import 'cms_content_screens.dart';
import 'cms_judgments_screen.dart';
import 'cms_laws_screen.dart';
import 'cms_more_screens.dart';
import '../data/cms_data.dart';
import 'cms_store.dart';
import 'cms_widgets.dart';

class _Section {
  const _Section(this.icon, this.label, this.accent);
  final String icon;
  final String label;
  final Color accent;
}

const _sections = [
  _Section('grid_view', 'Dashboard', AppColors.primary),
  _Section('quiz', 'Questions', CmsAccent.questions),
  _Section('style', 'Flashcards', CmsAccent.flashcards),
  _Section('lightbulb', 'Daily tips', CmsAccent.tips),
  _Section('swap_horiz', 'Old → New law', CmsAccent.oldNew),
  _Section('balance', 'Laws library', CmsAccent.laws),
  _Section('today', 'Daily quiz', CmsAccent.tips),
  _Section('gavel', 'Judgments', AppColors.tribunal),
  _Section('newspaper', 'Updates', AppColors.mint),
  _Section('assignment', 'Mock tests', AppColors.primary),
  _Section('swords', 'Battle opponents', AppColors.coral),
  _Section('trophy', 'Weekly league', AppColors.coinGold),
  _Section('person', 'Learners', AppColors.primary),
  _Section('settings', 'Data & export', AppColors.primary),
];

class CmsShell extends ConsumerStatefulWidget {
  const CmsShell({super.key, required this.dark, required this.onToggleTheme, required this.onSignOut});
  final VoidCallback onSignOut;
  final bool dark;
  final VoidCallback onToggleTheme;

  @override
  ConsumerState<CmsShell> createState() => _CmsShellState();
}

class _CmsShellState extends ConsumerState<CmsShell> {
  int _i = 0;

  int? _count(CmsData d, int i) => switch (i) {
        1 => d.questions.length,
        2 => d.flashcards.length,
        3 => d.tips.length,
        4 => d.oldNew.length,
        5 => d.acts.length,
        6 => d.dailyQuizzes.length,
        7 => d.judgments.length,
        8 => d.feed.length,
        9 => d.exams.length,
        10 => d.opponents.length,
        11 => d.league.length,
        _ => null,
      };

  Widget _page() => switch (_i) {
        0 => DashboardScreen(onOpen: (i) => setState(() => _i = i)),
        1 => const QuestionsScreen(),
        2 => const FlashcardsScreen(),
        3 => const TipsScreen(),
        4 => const OldNewScreen(),
        5 => const LawsScreen(),
        6 => const DailyQuizScreen(),
        7 => const JudgmentsScreen(),
        8 => const UpdatesScreen(),
        9 => const ExamsScreen(),
        10 => const OpponentsScreen(),
        11 => const LeagueScreen(),
        12 => const LearnersScreen(),
        _ => const DataScreen(),
      };

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    final data = ref.watch(cmsStoreProvider);
    final sync = ref.watch(cmsSyncProvider);
    final wide = MediaQuery.sizeOf(context).width >= 1000;
    final compact = !wide;
    final sidebar = Container(
      width: compact ? 80 : 276,
      decoration: BoxDecoration(
        color: p.surface,
        border: Border(right: BorderSide(color: p.border)),
        boxShadow: [BoxShadow(color: AppColors.primary.withValues(alpha: 0.06), blurRadius: 30, offset: const Offset(6, 0))],
      ),
      padding: EdgeInsets.fromLTRB(compact ? 12 : 18, 22, compact ? 12 : 18, 18),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            mainAxisAlignment: compact ? MainAxisAlignment.center : MainAxisAlignment.start,
            children: [
              Container(
                width: 46,
                height: 46,
                decoration: BoxDecoration(
                  borderRadius: BorderRadius.circular(15),
                  gradient: const LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [AppColors.primary, AppColors.primaryDark]),
                  boxShadow: [BoxShadow(color: AppColors.primary.withValues(alpha: 0.4), blurRadius: 14, offset: const Offset(0, 6))],
                ),
                child: const Center(child: Pic(Img.owlAvatar, size: 34)),
              ),
              if (!compact) ...[
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text('Nyaya Kural', style: AppText.heading(18, color: p.ink)),
                      Text('Content studio', style: AppText.caption(color: p.muted)),
                    ],
                  ),
                ),
              ],
            ],
          ),
          const SizedBox(height: 30),
          if (!compact) Padding(padding: const EdgeInsets.only(left: 12, bottom: 10), child: Text('MANAGE', style: AppText.caption(color: p.iconMuted, w: FontWeight.w800).copyWith(letterSpacing: 1.4))),
          Expanded(
            child: ListView(
              padding: EdgeInsets.zero,
              children: [
                for (var i = 0; i < _sections.length; i++)
                  NavTile(icon: _sections[i].icon, label: _sections[i].label, accent: _sections[i].accent, selected: _i == i, compact: compact, count: _count(data, i), onTap: () => setState(() => _i = i)),
              ],
            ),
          ),
          if (!compact && MediaQuery.sizeOf(context).height >= 820)
            Container(
              padding: const EdgeInsets.fromLTRB(16, 14, 8, 14),
              margin: const EdgeInsets.only(bottom: 12),
              decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(18),
                gradient: LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [p.primaryTint, p.primaryTintLight]),
                border: Border.all(color: p.border),
              ),
              child: Row(
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text('Ready to ship?', style: AppText.heading(14, color: p.primaryText)),
                        const SizedBox(height: 4),
                        Text('Export your content as JSON.', style: AppText.caption(color: p.muted, w: FontWeight.w500)),
                        const SizedBox(height: 8),
                        TextLink('Export →', size: 13, onTap: () => setState(() => _i = 13)),
                      ],
                    ),
                  ),
                  const Pic(Img.owlPoint, size: 64),
                ],
              ),
            ),
          _SyncPill(state: sync, compact: compact),
          const SizedBox(height: 8),
          NavTile(icon: 'contrast', label: widget.dark ? 'Light mode' : 'Dark mode', selected: false, compact: compact, onTap: widget.onToggleTheme),
          NavTile(icon: 'logout', label: 'Sign out', selected: false, compact: compact, onTap: widget.onSignOut),
        ],
      ),
    );
    return Scaffold(
      backgroundColor: p.bg,
      body: Row(
        children: [
          sidebar,
          Expanded(
            child: Stack(
              children: [
                // Soft brand glows behind the content.
                Positioned(
                  top: -160,
                  right: -120,
                  child: IgnorePointer(child: Container(width: 520, height: 520, decoration: BoxDecoration(shape: BoxShape.circle, gradient: RadialGradient(colors: [AppColors.primary.withValues(alpha: p.dark ? 0.22 : 0.12), Colors.transparent])))),
                ),
                Positioned(
                  bottom: -200,
                  left: -100,
                  child: IgnorePointer(child: Container(width: 460, height: 460, decoration: BoxDecoration(shape: BoxShape.circle, gradient: RadialGradient(colors: [AppColors.mint.withValues(alpha: 0.10), Colors.transparent])))),
                ),
                SingleChildScrollView(
                  padding: EdgeInsets.all(wide ? 44 : 20),
                  child: Center(
                    child: ConstrainedBox(
                      constraints: const BoxConstraints(maxWidth: 1000),
                      child: Align(
                        alignment: Alignment.topLeft,
                        child: KeyedSubtree(key: ValueKey(_i), child: _page()).animate().fadeIn(duration: 220.ms),
                      ),
                    ),
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

// ───────────────────────────── Dashboard ─────────────────────────────

class DashboardScreen extends ConsumerWidget {
  const DashboardScreen({super.key, required this.onOpen});
  final ValueChanged<int> onOpen;

  static String _greeting() {
    final h = DateTime.now().hour;
    return h < 12 ? 'Good morning' : (h < 17 ? 'Good afternoon' : 'Good evening');
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final p = context.p;
    final d = ref.watch(cmsStoreProvider);
    final total = d.questions.length + d.flashcards.length + d.tips.length + d.oldNew.length + d.sectionCount;
    final tiles = <(String, int, String, Color, int)>[
      ('Questions', d.questions.length, 'quiz', CmsAccent.questions, 1),
      ('Flashcards', d.flashcards.length, 'style', CmsAccent.flashcards, 2),
      ('Daily tips', d.tips.length, 'lightbulb', CmsAccent.tips, 3),
      ('Daily quizzes', d.dailyQuizzes.length, 'today', AppColors.supremeCourt, 6),
      ('Judgments', d.judgments.length, 'gavel', AppColors.tribunal, 7),
      ('Updates', d.feed.length, 'newspaper', AppColors.mint, 8),
      ('Mock tests', d.exams.length, 'assignment', AppColors.primary, 9),
      ('Battle opponents', d.opponents.length, 'swords', AppColors.coral, 10),
      ('Weekly league', d.league.length, 'trophy', AppColors.coinGold, 11),
      ('Old → New law', d.oldNew.length, 'swap_horiz', CmsAccent.oldNew, 4),
      ('Laws library', d.acts.length, 'balance', CmsAccent.laws, 5),
      ('Law sections', d.sectionCount, 'menu_book', AppColors.constitutionBench, 5),
    ];
    final bySubject = [for (final s in d.subjects) (s, d.questions.where((q) => q.subjectId == s.id).length)];
    final maxCount = bySubject.fold<int>(1, (a, b) => a > b.$2 ? a : b.$2);
    final recent = d.questions.take(4).toList();

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        // Hero
        Container(
          width: double.infinity,
          clipBehavior: Clip.antiAlias,
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(28),
            gradient: const LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [Color(0xFF6D52F0), AppColors.primary, AppColors.primaryDark]),
            boxShadow: [BoxShadow(color: AppColors.primary.withValues(alpha: 0.35), blurRadius: 34, offset: const Offset(0, 16))],
          ),
          child: Stack(
            children: [
              Positioned(right: -40, top: -50, child: Container(width: 220, height: 220, decoration: BoxDecoration(shape: BoxShape.circle, color: Colors.white.withValues(alpha: 0.07)))),
              Positioned(right: 120, bottom: -70, child: Container(width: 150, height: 150, decoration: BoxDecoration(shape: BoxShape.circle, color: AppColors.yellow.withValues(alpha: 0.12)))),
              Padding(
                padding: const EdgeInsets.fromLTRB(32, 30, 24, 30),
                child: Row(
                  children: [
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Container(
                            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
                            decoration: BoxDecoration(color: Colors.white.withValues(alpha: 0.16), borderRadius: BorderRadius.circular(999)),
                            child: Text(DateFormat('EEEE, d MMMM').format(DateTime.now()), style: AppText.caption(color: Colors.white)),
                          ),
                          const SizedBox(height: 16),
                          Text('${_greeting()}, editor', style: AppText.heading(30, color: Colors.white, height: 1.15)),
                          const SizedBox(height: 8),
                          Text('You are looking after $total pieces of content that learners see across Nyaya Kural.', style: AppText.bodyText(color: Colors.white.withValues(alpha: 0.85))),
                          const SizedBox(height: 22),
                          Wrap(spacing: 10, runSpacing: 10, children: [
                            CmsButton('New question', kind: BtnKind.yellow, height: 48, fontSize: 15, icon: 'add', onPressed: () => onOpen(1)),
                            CmsButton('Export JSON', kind: BtnKind.tint, height: 48, fontSize: 15, icon: 'download', onPressed: () => onOpen(13)),
                          ]),
                        ],
                      ),
                    ),
                    if (MediaQuery.sizeOf(context).width > 760)
                      const Pic(Img.owlCelebrate, size: 170).animate(onPlay: (c) => c.repeat(reverse: true)).moveY(begin: -4, end: 6, duration: 1800.ms, curve: Curves.easeInOut),
                  ],
                ),
              ),
            ],
          ),
        ).animate().fadeIn(duration: 350.ms).slideY(begin: 0.05, end: 0, duration: 350.ms, curve: Curves.easeOutCubic),
        const SizedBox(height: 26),
        // Stat tiles
        LayoutBuilder(builder: (context, c) {
          final cols = c.maxWidth >= 860 ? 3 : (c.maxWidth >= 560 ? 2 : 1);
          final w = (c.maxWidth - 16 * (cols - 1)) / cols;
          return Wrap(
            spacing: 16,
            runSpacing: 16,
            children: [
              for (final (i, t) in tiles.indexed)
                SizedBox(
                  width: w,
                  child: _StatCard(label: t.$1, value: t.$2, icon: t.$3, color: t.$4, onTap: () => onOpen(t.$5))
                      .animate(delay: (60 * i).ms)
                      .fadeIn(duration: 300.ms)
                      .slideY(begin: 0.1, end: 0, duration: 300.ms, curve: Curves.easeOutCubic),
                ),
            ],
          );
        }),
        const SizedBox(height: 28),
        LayoutBuilder(builder: (context, c) {
          final twoCol = c.maxWidth >= 820;
          final chart = _Panel(
            title: 'Questions by subject',
            trailing: '${d.questions.length} total',
            child: Column(
              children: [
                for (final (i, e) in bySubject.indexed)
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 7),
                    child: Row(
                      children: [
                        SizedBox(width: 58, child: Text(e.$1.code, style: AppText.body(13, w: FontWeight.w800, color: p.ink))),
                        Expanded(
                          child: ClipRRect(
                            borderRadius: BorderRadius.circular(999),
                            child: Stack(children: [
                              Container(height: 12, color: p.primaryTintLight),
                              FractionallySizedBox(
                                widthFactor: (e.$2 / maxCount).clamp(0.02, 1.0),
                                child: Container(
                                  height: 12,
                                  decoration: BoxDecoration(gradient: LinearGradient(colors: [CmsAccent.subject(e.$1.id).withValues(alpha: 0.7), CmsAccent.subject(e.$1.id)])),
                                ).animate(delay: (80 * i).ms).scaleX(begin: 0, end: 1, alignment: Alignment.centerLeft, duration: 600.ms, curve: Curves.easeOutCubic),
                              ),
                            ]),
                          ),
                        ),
                        SizedBox(width: 40, child: Text('${e.$2}', textAlign: TextAlign.right, style: AppText.body(13, w: FontWeight.w700, color: p.muted))),
                      ],
                    ),
                  ),
              ],
            ),
          );
          final recentPanel = _Panel(
            title: 'Recently added',
            trailing: 'See all',
            onTrailing: () => onOpen(1),
            child: Column(
              children: [
                for (final q in recent)
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 8),
                    child: Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Container(width: 4, height: 38, margin: const EdgeInsets.only(right: 12, top: 2), decoration: BoxDecoration(color: CmsAccent.subject(q.subjectId), borderRadius: BorderRadius.circular(4))),
                        Expanded(child: Text(q.stem, maxLines: 2, overflow: TextOverflow.ellipsis, style: AppText.small(color: p.ink, w: FontWeight.w600))),
                      ],
                    ),
                  ),
              ],
            ),
          );
          return twoCol
              ? Row(crossAxisAlignment: CrossAxisAlignment.start, children: [Expanded(flex: 6, child: chart), const SizedBox(width: 16), Expanded(flex: 5, child: recentPanel)])
              : Column(children: [chart, const SizedBox(height: 16), recentPanel]);
        }),
      ],
    );
  }
}

class _StatCard extends StatefulWidget {
  const _StatCard({required this.label, required this.value, required this.icon, required this.color, required this.onTap});
  final String label;
  final int value;
  final String icon;
  final Color color;
  final VoidCallback onTap;

  @override
  State<_StatCard> createState() => _StatCardState();
}

class _StatCardState extends State<_StatCard> {
  bool _hover = false;

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    final c = widget.color;
    final link = p.dark ? c : CmsAccent.on(c);
    return MouseRegion(
      onEnter: (_) => setState(() => _hover = true),
      onExit: (_) => setState(() => _hover = false),
      cursor: SystemMouseCursors.click,
      child: Pressable(
        onTap: widget.onTap,
        scale: 0.985,
        child: AnimatedContainer(
          duration: const Duration(milliseconds: 180),
          curve: Curves.easeOut,
          transform: Matrix4.translationValues(0, _hover ? -4 : 0, 0),
          padding: const EdgeInsets.all(20),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(22),
            color: p.surface,
            border: Border.all(color: _hover ? c.withValues(alpha: 0.6) : p.border, width: 1.5),
            boxShadow: [BoxShadow(color: c.withValues(alpha: _hover ? 0.22 : 0.07), blurRadius: _hover ? 30 : 14, offset: Offset(0, _hover ? 14 : 6))],
          ),
          child: Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(widget.label, style: AppText.small(color: p.muted, w: FontWeight.w600)),
                    const SizedBox(height: 6),
                    TweenAnimationBuilder<double>(
                      tween: Tween(begin: 0, end: widget.value.toDouble()),
                      duration: const Duration(milliseconds: 800),
                      curve: Curves.easeOutCubic,
                      builder: (_, v, _) => Text('${v.round()}', style: AppText.heading(38, color: p.ink, height: 1.05)),
                    ),
                    const SizedBox(height: 10),
                    Row(mainAxisSize: MainAxisSize.min, children: [
                      Text('Manage', style: AppText.caption(color: link, w: FontWeight.w700)),
                      const SizedBox(width: 4),
                      Sym('arrow_forward', size: 14, color: link),
                    ]),
                  ],
                ),
              ),
              IconBadge(widget.icon, color: c, size: 56),
            ],
          ),
        ),
      ),
    );
  }
}

class _Panel extends StatelessWidget {
  const _Panel({required this.title, required this.child, this.trailing, this.onTrailing});
  final String title;
  final Widget child;
  final String? trailing;
  final VoidCallback? onTrailing;

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    return Container(
      padding: const EdgeInsets.all(22),
      decoration: BoxDecoration(
        color: p.surface,
        borderRadius: BorderRadius.circular(22),
        border: Border.all(color: p.border, width: 1.5),
        boxShadow: [BoxShadow(color: const Color(0xFF1E1B3A).withValues(alpha: 0.04), blurRadius: 14, offset: const Offset(0, 6))],
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(child: Text(title, style: AppText.heading(18, w: FontWeight.w700, color: p.ink))),
              if (trailing != null)
                onTrailing == null ? Text(trailing!, style: AppText.caption(color: p.muted)) : TextLink(trailing!, size: 13, onTap: onTrailing),
            ],
          ),
          const SizedBox(height: 14),
          child,
        ],
      ),
    );
  }
}

// ───────────────────────────── Data & export ─────────────────────────────

class DataScreen extends ConsumerWidget {
  const DataScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final p = context.p;
    final store = ref.read(cmsStoreProvider.notifier);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const CmsPageHeader(title: 'Data & export', icon: 'settings', subtitle: 'Edits are saved in this browser. Export the JSON to hand to the backend.'),
        _Panel(
          title: 'Export content',
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text('Questions, flashcards, tips, Old → New law mappings and the laws library as one JSON document.', style: AppText.small(color: p.muted)),
              const SizedBox(height: 18),
              Wrap(spacing: 10, runSpacing: 10, children: [
                CmsButton('Copy JSON', height: 48, fontSize: 15, icon: 'content_copy', onPressed: () async {
                  await Clipboard.setData(ClipboardData(text: store.exportJson()));
                  if (context.mounted) showToast(context, 'Content JSON copied to clipboard');
                }),
                CmsButton('Preview', height: 48, fontSize: 15, kind: BtnKind.outline, icon: 'visibility', onPressed: () {
                  showDialog<void>(context: context, builder: (_) => _JsonPreview(json: store.exportJson()));
                }),
              ]),
            ],
          ),
        ),
        const SizedBox(height: 16),
        Container(
          padding: const EdgeInsets.all(22),
          decoration: BoxDecoration(color: p.dark ? AppColors.wrong.withValues(alpha: 0.08) : AppColors.wrongWash, borderRadius: BorderRadius.circular(22), border: Border.all(color: AppColors.wrong.withValues(alpha: 0.35), width: 1.5)),
          child: Row(
            children: [
              const IconBadge('warning', color: AppColors.wrong, size: 48),
              const SizedBox(width: 16),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text('Reset to built-in content', style: AppText.cardTitle(color: p.ink)),
                    const SizedBox(height: 4),
                    Text('Throws away every edit made in this CMS and restores the app’s original sample content.', style: AppText.small(color: p.muted)),
                  ],
                ),
              ),
              const SizedBox(width: 16),
              CmsButton('Reset', height: 48, fontSize: 15, kind: BtnKind.danger, icon: 'restart_alt', onPressed: () async {
                if (await confirmDelete(context, 'All CMS edits')) {
                  store.resetToSeed();
                  if (context.mounted) showToast(context, 'Content reset');
                }
              }),
            ],
          ),
        ),
      ],
    );
  }
}

class _JsonPreview extends StatelessWidget {
  const _JsonPreview({required this.json});
  final String json;

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    return Dialog(
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 760, maxHeight: 640),
        child: Column(
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(24, 12, 8, 4),
              child: Row(children: [
                Expanded(child: Text('Content JSON', style: AppText.heading(20, color: p.ink))),
                RoundIconButton('close', label: 'Close', onTap: () => Navigator.pop(context)),
              ]),
            ),
            Expanded(
              child: Container(
                width: double.infinity,
                margin: const EdgeInsets.fromLTRB(16, 4, 16, 16),
                decoration: BoxDecoration(color: p.dark ? const Color(0xFF14122B) : AppColors.ink, borderRadius: BorderRadius.circular(16)),
                child: SingleChildScrollView(
                  padding: const EdgeInsets.all(20),
                  child: SelectableText(json, style: const TextStyle(fontFamily: 'monospace', fontSize: 12, height: 1.5, color: Color(0xFFD9D2FF))),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _SyncPill extends StatelessWidget {
  const _SyncPill({required this.state, required this.compact});
  final SyncState state;
  final bool compact;

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    final (label, color) = switch (state) {
      SyncState.connecting => ('Connecting…', p.iconMuted),
      SyncState.synced => ('Live in the app', AppColors.mint),
      SyncState.saving => ('Saving…', AppColors.coinGold),
      SyncState.offline => ('Server offline · saved locally', AppColors.wrong),
    };
    final dot = Container(width: 10, height: 10, decoration: BoxDecoration(color: color, shape: BoxShape.circle, boxShadow: [BoxShadow(color: color.withValues(alpha: 0.5), blurRadius: 8)]));
    return Tooltip(
      message: label,
      child: Container(
        padding: EdgeInsets.symmetric(horizontal: compact ? 0 : 14, vertical: 12),
        decoration: BoxDecoration(color: p.primaryTintLight, borderRadius: BorderRadius.circular(14)),
        child: Row(
          mainAxisAlignment: compact ? MainAxisAlignment.center : MainAxisAlignment.start,
          children: [dot, if (!compact) ...[const SizedBox(width: 10), Expanded(child: Text(label, maxLines: 1, overflow: TextOverflow.ellipsis, style: AppText.caption(color: p.muted, w: FontWeight.w700)))]],
        ),
      ),
    );
  }
}
