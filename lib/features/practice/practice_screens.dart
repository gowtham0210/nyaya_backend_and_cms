import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../app/routes.dart';
import '../../core/constants/assets.dart';
import '../../core/l10n/strings.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_text.dart';
import '../../core/widgets/buttons.dart';
import '../../core/widgets/domain_widgets.dart';
import '../../core/widgets/feedback.dart';
import '../../core/widgets/media.dart';
import '../../core/widgets/pressable.dart';
import '../../core/widgets/progress.dart';
import '../../core/widgets/scaffolds.dart';
import '../../core/widgets/surfaces.dart';
import '../../core/widgets/sym.dart';
import '../../state/app_state.dart';
import '../../state/progress_state.dart';
import '../home/home_widgets.dart' show QuickTile;
import '../quiz/quiz_plans.dart';

/// Practice tab.
class PracticeScreen extends ConsumerWidget {
  const PracticeScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final p = context.p;
    final c = ref.watch(contentProvider);
    final prog = ref.watch(progressProvider);
    final lib = ref.watch(libraryProvider);
    final s = ref.watch(settingsProvider);
    final goal = c.goal(s.goalId);
    final attempts = ref.watch(attemptsProvider);
    final last = attempts.isEmpty ? null : attempts.first;
    final subjects = [...c.subjects]..sort((a, b) {
        final ra = a.examRelevance.contains(s.goalId) ? 0 : 1;
        final rb = b.examRelevance.contains(s.goalId) ? 0 : 1;
        return ra != rb ? ra.compareTo(rb) : b.mastery.compareTo(a.mastery);
      });
    final mock = c.exams.first;
    return Scaffold(
      body: SafeArea(
        bottom: false,
        child: ListView(
          padding: const EdgeInsets.fromLTRB(16, 0, 16, 24),
          children: [
            TabTitle(context.t('Practice')),
            Pressable(
              onTap: () => context.push(R.search),
              child: Container(
                height: 52,
                padding: const EdgeInsets.symmetric(horizontal: 14),
                decoration: BoxDecoration(color: p.surface, borderRadius: BorderRadius.circular(14), border: Border.all(color: p.border, width: 1.5)),
                child: Row(children: [Sym('search', size: 22, color: p.iconMuted), const SizedBox(width: 10), Expanded(child: Text(context.t('Search sections, cases or topics'), maxLines: 1, overflow: TextOverflow.ellipsis, style: AppText.body(15, color: p.iconMuted)))]),
              ),
            ),
            const SizedBox(height: 14),
            Container(
              padding: const EdgeInsets.all(16),
              decoration: BoxDecoration(color: AppColors.primary, borderRadius: BorderRadius.circular(22)),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text('${goal.code == 'ME' ? 'CLAT' : goal.code} EXAM PREP', style: AppText.caption(color: Colors.white.withValues(alpha: 0.8)).copyWith(letterSpacing: 1)),
                  const SizedBox(height: 8),
                  Row(
                    children: [
                      const Pic(Img.mockTest, size: 52),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                          Text(mock.title.replaceFirst('CLAT ', ''), style: AppText.heading(20, color: Colors.white)),
                          Text('${mock.questionCount} questions · ${mock.durationMin} min · exam pattern', style: AppText.small(color: Colors.white.withValues(alpha: 0.85), w: FontWeight.w500)),
                        ]),
                      ),
                    ],
                  ),
                  const SizedBox(height: 14),
                  Row(children: [
                    Expanded(child: AppButton(context.t('Start mock'), kind: BtnKind.yellow, height: 48, onPressed: () => context.push(R.mockExam(mock.id)))),
                    const SizedBox(width: 10),
                    Expanded(child: _GhostBtn(context.t('Past papers'), onTap: () => context.push(R.mock))),
                  ]),
                  const SizedBox(height: 10),
                  Text(last == null ? 'No mock attempted yet' : 'Last mock: ${_f(last.score)} of ${_f(last.maxScore)} · rank ${_n(last.rank)} this week', style: AppText.caption(color: Colors.white.withValues(alpha: 0.8), w: FontWeight.w500)),
                ],
              ),
            ),
            const SizedBox(height: 22),
            SectionHeader(context.t('Study tools')),
            const SizedBox(height: 8),
            GridView.count(
              crossAxisCount: 2,
              shrinkWrap: true,
              physics: const NeverScrollableScrollPhysics(),
              mainAxisSpacing: 12,
              crossAxisSpacing: 12,
              childAspectRatio: 1.32,
              children: [
                QuickTile(asset: Img.reviewMistakes, title: context.t('Mistakes notebook'), subtitle: '${prog.toReview} to review', onTap: () => context.push(R.mistakes)),
                QuickTile(asset: Img.oldNewLaw, title: context.t('Old → New law'), subtitle: 'IPC, CrPC, Evidence Act', onTap: () => context.push(R.oldNew)),
                _ToolTile(icon: 'style', title: context.t('Flashcards'), subtitle: '${c.flashcards.length} cards', onTap: () => context.push(R.flashcards)),
                _ToolTile(icon: 'bookmark', title: context.t('Bookmarks'), subtitle: '${lib.saved.length} saved', onTap: () => context.push(R.saved)),
              ],
            ),
            const SizedBox(height: 22),
            const SectionHeader('Exam practice'),
            const SizedBox(height: 8),
            Row(children: [
              Expanded(child: _HubTile(code: 'CLAT', title: 'CLAT practice', subtitle: 'Passage-based sets', onTap: () => context.push(R.clatHub))),
              const SizedBox(width: 12),
              Expanded(child: _HubTile(code: 'AIBE', title: 'AIBE practice', subtitle: 'Subject-wise sets', onTap: () => context.push(R.aibeHub))),
            ]),
            const SizedBox(height: 10),
            AppCard(
              onTap: () => context.push(R.laws),
              padding: const EdgeInsets.all(14),
              child: Row(children: [
                const SubjectMark('LAW', size: 44),
                const SizedBox(width: 12),
                Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text('Constitution and Indian laws', style: AppText.heading(15, color: p.ink)), Text('Read Articles and sections in plain words', style: AppText.small(color: p.muted, w: FontWeight.w400))])),
                Sym('chevron_right', size: 22, color: p.iconMuted),
              ]),
            ),
            const SizedBox(height: 22),
            SectionHeader(context.t('Subjects'), trailingText: 'Sorted for ${goal.code == 'ME' ? 'you' : goal.code}'),
            const SizedBox(height: 8),
            for (final sub in subjects) ...[
              AppCard(
                onTap: () => context.push(R.subject(sub.id)),
                padding: const EdgeInsets.all(12),
                child: Row(children: [
                  SubjectMark(sub.code, size: 44),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text(sub.title, style: AppText.heading(15, color: p.ink)),
                      const SizedBox(height: 6),
                      Row(children: [
                        Expanded(child: BarProgress(value: sub.mastery, height: 6, color: sub.mastery >= 0.7 ? AppColors.mint : AppColors.yellow)),
                        const SizedBox(width: 10),
                        Text('${(sub.mastery * 100).round()}%', style: AppText.caption(color: p.muted)),
                      ]),
                    ]),
                  ),
                  const SizedBox(width: 6),
                  Sym('chevron_right', size: 22, color: p.iconMuted),
                ]),
              ),
              const SizedBox(height: 8),
            ],
          ],
        ),
      ),
    );
  }
}

String _f(double v) => v == v.roundToDouble() ? v.round().toString() : v.toStringAsFixed(2).replaceAll(RegExp(r'0+$'), '');
String _n(int v) => v.toString().replaceAllMapped(RegExp(r'(\d)(?=(\d{3})+$)'), (m) => '${m[1]},');
String fmtScore(double v) => _f(v);

class _GhostBtn extends StatelessWidget {
  const _GhostBtn(this.label, {required this.onTap});
  final String label;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) => Pressable(
        onTap: onTap,
        child: Container(height: 48, alignment: Alignment.center, decoration: BoxDecoration(borderRadius: BorderRadius.circular(12), border: Border.all(color: Colors.white.withValues(alpha: 0.6), width: 1.5)), child: Text(label, style: AppText.heading(15, w: FontWeight.w700, color: Colors.white))),
      );
}

class _ToolTile extends StatelessWidget {
  const _ToolTile({required this.icon, required this.title, required this.subtitle, required this.onTap});
  final String icon;
  final String title;
  final String subtitle;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) {
    final p = context.p;
    return AppCard(
      onTap: onTap,
      padding: const EdgeInsets.all(14),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Container(width: 48, height: 48, decoration: BoxDecoration(color: p.primaryTint, borderRadius: BorderRadius.circular(12)), child: Sym(icon, size: 26, color: p.primary)),
        const SizedBox(height: 10),
        Text(title, style: AppText.heading(15, color: p.ink)),
        Text(subtitle, style: AppText.small(color: p.muted, w: FontWeight.w400)),
      ]),
    );
  }
}

class _HubTile extends StatelessWidget {
  const _HubTile({required this.code, required this.title, required this.subtitle, required this.onTap});
  final String code;
  final String title;
  final String subtitle;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) {
    final p = context.p;
    return AppCard(
      onTap: onTap,
      padding: const EdgeInsets.all(14),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        SubjectMark(code, size: 40),
        const SizedBox(height: 10),
        Text(title, style: AppText.heading(15, color: p.ink)),
        Text(subtitle, style: AppText.small(color: p.muted, w: FontWeight.w400)),
      ]),
    );
  }
}

/// Subject detail (BNS etc.).
class SubjectScreen extends ConsumerWidget {
  const SubjectScreen({super.key, required this.subjectId});
  final String subjectId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final c = ref.watch(contentProvider);
    final p = context.p;
    final sub = c.subject(subjectId);
    if (sub == null) return Scaffold(body: EmptyState(title: 'Subject not found', action: 'Back', onAction: () => context.pop()));
    final qs = c.subjectQuestions(sub.id);
    final doneUnits = sub.units.where((u) => u.complete).length;
    final act = c.act(sub.id);
    final full = qs.length;
    return PageScaffold(
      title: '',
      titleWidget: const SizedBox.shrink(),
      actions: [BookmarkButton('subj:${sub.id}')],
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(children: [
            SubjectMark(sub.code, size: 56),
            const SizedBox(width: 14),
            Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(sub.title, style: AppText.h1(color: p.ink).copyWith(fontSize: 22)), Text(sub.subtitle, style: AppText.small(color: p.muted, w: FontWeight.w400))])),
          ]),
          const SizedBox(height: 16),
          AppCard(
            child: Row(children: [
              Ring(value: sub.mastery, size: 64, stroke: 7, color: sub.mastery >= 0.7 ? AppColors.mint : AppColors.yellow, track: p.border, child: Text('${(sub.mastery * 100).round()}%', style: AppText.heading(15, color: p.ink))),
              const SizedBox(width: 14),
              Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text('$doneUnits of ${sub.units.length} units complete', style: AppText.heading(15, color: p.ink)),
                Text('$full questions in this set · ${(sub.accuracy * 100).round()}% accuracy', style: AppText.small(color: p.muted, w: FontWeight.w400)),
              ])),
            ]),
          ),
          const SizedBox(height: 20),
          SectionHeader('Practise ${sub.code}'),
          const SizedBox(height: 8),
          Row(children: [
            Expanded(child: _Mode(title: 'Quick 5', sub: 'Mixed topics', primary: true, onTap: () => launchQuiz(context, ref, QuizPlans.subject(c, sub, count: 5, label: 'Quick 5')))),
            const SizedBox(width: 8),
            Expanded(child: _Mode(title: 'Full set', sub: '$full questions', onTap: () => launchQuiz(context, ref, QuizPlans.subject(c, sub, count: full, label: 'Full set')))),
            const SizedBox(width: 8),
            Expanded(child: _Mode(title: 'Weak spots', sub: '${(full / 3).ceil()} topics', warn: true, onTap: () => launchQuiz(context, ref, QuizPlans.subject(c, sub, count: (full / 3).ceil().clamp(3, 8), weak: true, label: 'Weak spots')))),
          ]),
          const SizedBox(height: 22),
          const SectionHeader('Units'),
          const SizedBox(height: 8),
          for (final u in sub.units) ...[
            AppCard(
              onTap: () {
                final ch = c.chapterOfSubject(sub.id);
                if (ch != null) {
                  context.push(R.chapter(ch.id));
                } else {
                  launchQuiz(context, ref, QuizPlans.subject(c, sub, count: 5, label: u.title));
                }
              },
              borderColor: u.current ? p.primary : null,
              borderWidth: u.current ? 2 : 1,
              padding: const EdgeInsets.all(12),
              child: Row(children: [
                u.complete ? Container(width: 32, height: 32, decoration: const BoxDecoration(color: AppColors.mint, shape: BoxShape.circle), child: const Sym('check', size: 20, color: Colors.white)) : Container(width: 32, height: 32, decoration: BoxDecoration(shape: BoxShape.circle, border: Border.all(color: u.current ? p.primary : p.outline, width: 2)), child: u.current ? Center(child: StatusDot(p.primary, size: 10)) : null),
                const SizedBox(width: 12),
                Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(u.title, style: AppText.body(15, w: FontWeight.w600, color: p.ink)), Text('${u.chapter}${u.complete ? ' · Complete' : (u.current ? ' · In progress' : '')}', style: AppText.caption(color: p.muted, w: FontWeight.w500))])),
                Sym('chevron_right', size: 22, color: p.iconMuted),
              ]),
            ),
            const SizedBox(height: 8),
          ],
          if (act != null) ...[
            const SizedBox(height: 10),
            AppButton('Browse ${sub.code} sections', kind: BtnKind.outline, icon: 'menu_book', onPressed: () => context.push(R.act(act.id))),
          ],
        ],
      ),
    );
  }
}

class _Mode extends StatelessWidget {
  const _Mode({required this.title, required this.sub, required this.onTap, this.primary = false, this.warn = false});
  final String title;
  final String sub;
  final VoidCallback onTap;
  final bool primary;
  final bool warn;
  @override
  Widget build(BuildContext context) {
    final p = context.p;
    return Pressable(
      onTap: onTap,
      child: Container(
        height: 72,
        decoration: BoxDecoration(color: primary ? AppColors.primary : p.surface, borderRadius: BorderRadius.circular(14), border: primary ? null : Border.all(color: p.border, width: 1.5)),
        child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
          Text(title, style: AppText.heading(15, color: primary ? Colors.white : p.ink)),
          const SizedBox(height: 2),
          Text(sub, style: AppText.caption(color: primary ? Colors.white.withValues(alpha: 0.85) : (warn ? AppColors.wrongText : p.muted), w: FontWeight.w500)),
        ]),
      ),
    );
  }
}

/// Mistakes notebook.
class MistakesScreen extends ConsumerStatefulWidget {
  const MistakesScreen({super.key});

  @override
  ConsumerState<MistakesScreen> createState() => _MistakesState();
}

class _MistakesState extends ConsumerState<MistakesScreen> {
  String filter = 'all';

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    final c = ref.watch(contentProvider);
    final prog = ref.watch(progressProvider);
    final all = prog.mistakes;
    final nw = all.where((m) => m.status == 'needsWork').length;
    final ck = all.where((m) => m.status == 'checking').length;
    final fx = all.where((m) => m.status == 'fixed').length;
    final shown = [for (final m in all) if (filter == 'all' ? m.status != 'fixed' || true : m.status == filter) m];
    final bySubject = <String, List<MistakeEntry>>{};
    for (final m in shown) {
      final q = c.question(m.questionId);
      if (q != null && q.hasAnswer) bySubject.putIfAbsent(q.subjectId, () => []).add(m);
    }
    return PageScaffold(
      title: context.t('Mistakes notebook'),
      bottom: prog.toReview == 0 ? null : AppButton('Review ${prog.toReview > 3 ? 3 : prog.toReview} now', onPressed: () => context.push(R.review)),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          AppCard(
            child: Column(children: [
              Row(children: [
                const Pic(Img.reviewMistakes, size: 60),
                const SizedBox(width: 12),
                Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text('${prog.toReview} to review', style: AppText.heading(22, color: p.ink)), Text('${prog.mistakes.where((m) => m.when == 'today' || m.when.contains('days')).length.clamp(0, 99)} this week · each fix earns +5 XP', style: AppText.small(color: p.muted, w: FontWeight.w400))])),
              ]),
            ]),
          ),
          const SizedBox(height: 14),
          SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            child: Row(children: [
              FilterPill('All ${all.length}', selected: filter == 'all', onTap: () => setState(() => filter = 'all')),
              const SizedBox(width: 8),
              FilterPill('Needs work $nw', selected: filter == 'needsWork', onTap: () => setState(() => filter = 'needsWork')),
              const SizedBox(width: 8),
              FilterPill('Checking $ck', selected: filter == 'checking', onTap: () => setState(() => filter = 'checking')),
              const SizedBox(width: 8),
              FilterPill('Fixed $fx', selected: filter == 'fixed', onTap: () => setState(() => filter = 'fixed')),
            ]),
          ),
          const SizedBox(height: 14),
          if (bySubject.isEmpty) const Padding(padding: EdgeInsets.only(top: 40), child: EmptyState(title: 'Nothing here', message: 'Wrong answers from quizzes are saved here automatically.', asset: Img.owlCelebrate)),
          for (final e in bySubject.entries) ...[
            Padding(
              padding: const EdgeInsets.only(bottom: 8, top: 6),
              child: Row(children: [
                SubjectMark(c.subject(e.key)?.code ?? '', size: 28),
                const SizedBox(width: 8),
                Expanded(child: Text(c.subject(e.key)?.title ?? e.key, style: AppText.heading(14, color: p.ink))),
                Text('${e.value.length}', style: AppText.small(color: p.muted)),
              ]),
            ),
            for (final m in e.value) _MistakeRow(m, onTap: () => _detail(context, m)),
          ],
          const SizedBox(height: 12),
        ],
      ),
    );
  }

  void _detail(BuildContext context, MistakeEntry m) {
    final c = ref.read(contentProvider);
    final q = c.question(m.questionId);
    if (q == null || !q.hasAnswer) return;
    showAppSheet<void>(
      context,
      builder: (ctx) => SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(20, 8, 20, 20),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            TagChip(q.topic),
            const SizedBox(height: 10),
            Text(q.stem, style: AppText.heading(17, w: FontWeight.w700, color: ctx.p.ink, height: 1.4)),
            const SizedBox(height: 12),
            OptionTile(letter: String.fromCharCode(65 + q.answer), text: q.options[q.answer], state: OptionState.correct),
            const SizedBox(height: 12),
            Text(q.explanation, style: AppText.body(14, color: ctx.p.ink, height: 1.5)),
            if (q.refs.isNotEmpty) ...[const SizedBox(height: 10), RefChips(q.refs, onTap: (r) {
              Navigator.pop(ctx);
              openReference(context, ref, r);
            })],
            const SizedBox(height: 16),
            Row(children: [
              Expanded(child: AppButton('Remove', kind: BtnKind.outline, height: 48, onPressed: () {
                ref.read(progressProvider.notifier).removeMistake(q.id);
                Navigator.pop(ctx);
                showToast(context, 'Removed from notebook', icon: 'delete');
              })),
              const SizedBox(width: 10),
              Expanded(child: AppButton(m.status == 'fixed' ? 'Mark as needs work' : 'Mark as fixed', height: 48, onPressed: () {
                ref.read(progressProvider.notifier).setMistakeStatus(q.id, m.status == 'fixed' ? 'needsWork' : 'fixed');
                Navigator.pop(ctx);
              })),
            ]),
          ],
        ),
      ),
    );
  }
}

class _MistakeRow extends ConsumerWidget {
  const _MistakeRow(this.m, {required this.onTap});
  final MistakeEntry m;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final p = context.p;
    final q = ref.watch(contentProvider).question(m.questionId);
    if (q == null) return const SizedBox.shrink();
    final (label, color) = switch (m.status) {
      'needsWork' => ('Needs work', AppColors.wrongText),
      'checking' => ('Checking in 3 days', p.primary),
      _ => ('Fixed', AppColors.mintText),
    };
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: AppCard(
        onTap: onTap,
        padding: const EdgeInsets.all(14),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            StatusDot(m.status == 'fixed' ? AppColors.mint : (m.status == 'checking' ? p.primary : AppColors.wrong)),
            const SizedBox(width: 6),
            Text(label, style: AppText.caption(color: color)),
            const Spacer(),
            Text(m.when, style: AppText.caption(color: p.muted, w: FontWeight.w500)),
          ]),
          const SizedBox(height: 6),
          Text(q.stem, maxLines: 2, overflow: TextOverflow.ellipsis, style: AppText.body(15, w: FontWeight.w600, color: p.ink, height: 1.35)),
          if (q.refs.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 6), child: Text(q.refs.take(2).join(' · '), style: AppText.caption(color: p.muted, w: FontWeight.w500))),
        ]),
      ),
    );
  }
}
