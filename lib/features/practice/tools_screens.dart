import 'dart:math' as math;

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../app/routes.dart';
import '../../core/constants/assets.dart';
import '../../core/l10n/strings.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_text.dart';
import '../../core/widgets/buttons.dart';
import '../../core/widgets/feedback.dart';
import '../../core/widgets/media.dart';
import '../../core/widgets/pressable.dart';
import '../../core/widgets/progress.dart';
import '../../core/widgets/scaffolds.dart';
import '../../core/widgets/surfaces.dart';
import '../../core/widgets/sym.dart';
import '../../data/mock/mock_exams.dart';
import '../../data/models/exam.dart';
import '../../state/app_state.dart';
import '../../data/models/discover.dart';
import '../quiz/quiz_plans.dart';

/// Flashcards with flip and Again / Got it.
class FlashcardsScreen extends ConsumerStatefulWidget {
  const FlashcardsScreen({super.key});

  @override
  ConsumerState<FlashcardsScreen> createState() => _FlashcardsState();
}

class _FlashcardsState extends ConsumerState<FlashcardsScreen> {
  String subject = 'all';
  late List<String> queue;
  int known = 0;
  bool flipped = false;
  bool initialised = false;

  void _reset() {
    final c = ref.read(contentProvider);
    queue = [for (final f in c.flashcards) if (subject == 'all' || f.subjectId == subject) f.id]..shuffle();
    known = 0;
    flipped = false;
  }

  @override
  Widget build(BuildContext context) {
    final c = ref.watch(contentProvider);
    final p = context.p;
    if (!initialised) {
      initialised = true;
      _reset();
    }
    final ids = {for (final f in c.flashcards) f.subjectId};
    final total = c.flashcards.where((f) => subject == 'all' || f.subjectId == subject).length;
    final card = queue.isEmpty ? null : c.flashcards.firstWhere((f) => f.id == queue.first);
    return PageScaffold(
      title: context.t('Flashcards'),
      scroll: false,
      child: Column(
        children: [
          SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            child: Row(children: [
              FilterPill('All', selected: subject == 'all', onTap: () => setState(() {
                    subject = 'all';
                    _reset();
                  })),
              for (final s in ids) ...[
                const SizedBox(width: 8),
                FilterPill(c.subject(s)?.code ?? s, selected: subject == s, onTap: () => setState(() {
                      subject = s;
                      _reset();
                    })),
              ],
            ]),
          ),
          const SizedBox(height: 14),
          Row(children: [
            Expanded(child: BarProgress(value: total == 0 ? 0 : known / total, height: 8, color: AppColors.mint)),
            const SizedBox(width: 10),
            Text('$known of $total', style: AppText.small(color: p.muted)),
          ]),
          const SizedBox(height: 16),
          Expanded(
            child: card == null
                ? Column(mainAxisAlignment: MainAxisAlignment.center, children: [
                    const Pic(Img.owlCelebrate, size: 140),
                    Text('Deck complete!', style: AppText.h1(color: p.ink)),
                    const SizedBox(height: 6),
                    Text('You knew $known of $total cards.', style: AppText.bodyText(color: p.muted)),
                    const SizedBox(height: 16),
                    AppButton('Study again', expand: false, onPressed: () => setState(_reset)),
                  ])
                : Pressable(
                    onTap: () => setState(() => flipped = !flipped),
                    scale: 0.99,
                    child: TweenAnimationBuilder<double>(
                      key: ValueKey('${card.id}$flipped'),
                      tween: Tween(begin: 0, end: 1),
                      duration: const Duration(milliseconds: 280),
                      builder: (_, t, child) => Transform(alignment: Alignment.center, transform: Matrix4.identity()..setEntry(3, 2, 0.001)..rotateY((1 - t) * math.pi / 2), child: child),
                      child: Container(
                        width: double.infinity,
                        padding: const EdgeInsets.all(24),
                        decoration: BoxDecoration(color: flipped ? AppColors.primary : p.surface, borderRadius: BorderRadius.circular(24), border: flipped ? null : Border.all(color: p.border, width: 1.5)),
                        child: Column(
                          mainAxisAlignment: MainAxisAlignment.center,
                          children: [
                            TagChip(c.subject(card.subjectId)?.code ?? '', bg: flipped ? Colors.white.withValues(alpha: 0.2) : null, fg: flipped ? Colors.white : null),
                            const SizedBox(height: 18),
                            Text(flipped ? card.back : card.front, textAlign: TextAlign.center, style: AppText.heading(flipped ? 19 : 24, w: flipped ? FontWeight.w600 : FontWeight.w800, color: flipped ? Colors.white : p.ink, height: 1.35)),
                            if (flipped && card.ref.isNotEmpty) ...[const SizedBox(height: 14), Text(card.ref, style: AppText.caption(color: AppColors.yellow))],
                            const SizedBox(height: 22),
                            Text(flipped ? '' : 'Tap to reveal', style: AppText.small(color: p.muted)),
                          ],
                        ),
                      ),
                    ),
                  ),
          ),
          if (card != null) ...[
            const SizedBox(height: 14),
            Row(children: [
              Expanded(child: AppButton('Again', kind: BtnKind.outline, height: 52, icon: 'replay', onPressed: () => setState(() {
                    final first = queue.removeAt(0);
                    queue.add(first);
                    flipped = false;
                  }))),
              const SizedBox(width: 10),
              Expanded(child: AppButton('Got it', height: 52, icon: 'check', onPressed: () => setState(() {
                    queue.removeAt(0);
                    known++;
                    flipped = false;
                  }))),
            ]),
          ],
        ],
      ),
    );
  }
}

/// Old law -> new law mapping and drill.
class OldNewScreen extends ConsumerStatefulWidget {
  const OldNewScreen({super.key});

  @override
  ConsumerState<OldNewScreen> createState() => _OldNewState();
}

class _OldNewState extends ConsumerState<OldNewScreen> {
  int tab = 0;
  String q = '';
  int? open;

  @override
  Widget build(BuildContext context) {
    final c = ref.watch(contentProvider);
    final p = context.p;
    final prefixes = ['IPC', 'CrPC', 'Evidence'];
    final rows = [
      for (final o in c.oldNew)
        if (o.oldRef.startsWith(prefixes[tab]) && (q.isEmpty || '${o.oldRef} ${o.newRef} ${o.topic}'.toLowerCase().contains(q.toLowerCase()))) o
    ];
    return PageScaffold(
      title: context.t('Old → New law'),
      bottom: AppButton('Drill me: 5 questions', icon: 'bolt', onPressed: () => launchQuiz(context, ref, QuizPlans.subject(c, c.subject('bns')!, count: 5, label: 'Old to new'))),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(children: [
            const Pic(Img.oldNewLaw, size: 56),
            const SizedBox(width: 12),
            Expanded(child: Text('Three new laws replaced three old ones on 1 July 2024. Learn the new numbers.', style: AppText.small(color: p.muted, w: FontWeight.w400))),
          ]),
          const SizedBox(height: 14),
          SegTabs(labels: const ['IPC → BNS', 'CrPC → BNSS', 'Evidence → BSA'], index: tab, onChanged: (i) => setState(() {
                tab = i;
                open = null;
              })),
          const SizedBox(height: 12),
          AppField(hint: 'Search a section or topic', icon: 'search', onChanged: (v) => setState(() => q = v)),
          const SizedBox(height: 14),
          if (rows.isEmpty) const EmptyState(title: 'No match', message: 'Try another section number or topic.'),
          for (final (i, o) in rows.indexed) ...[
            AppCard(
              onTap: () => setState(() => open = open == i ? null : i),
              padding: const EdgeInsets.all(14),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Row(children: [
                  Expanded(child: Text(o.oldRef, style: AppText.heading(15, w: FontWeight.w700, color: p.muted).copyWith(decoration: TextDecoration.lineThrough, decorationColor: p.iconMuted))),
                  Sym('arrow_forward', size: 18, color: p.primary),
                  const SizedBox(width: 8),
                  Text(o.newRef, style: AppText.heading(16, color: p.primaryText)),
                ]),
                const SizedBox(height: 4),
                Text(o.topic, style: AppText.body(14, w: FontWeight.w600, color: p.ink)),
                if (open == i) ...[
                  const SizedBox(height: 8),
                  Text(o.change, style: AppText.small(color: p.muted, w: FontWeight.w400)),
                  const SizedBox(height: 10),
                  TextLink('Open ${o.newRef.split(' ').first} sections', size: 13, onTap: () => context.push(R.act(o.newRef.split(' ').first.toLowerCase()))),
                ],
              ]),
            ),
            const SizedBox(height: 8),
          ],
        ],
      ),
    );
  }
}

/// CLAT and AIBE practice hubs.
class ExamHubScreen extends ConsumerWidget {
  const ExamHubScreen({super.key, required this.kind});
  final ExamKind kind;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final c = ref.watch(contentProvider);
    final p = context.p;
    final clat = kind == ExamKind.clat;
    final sets = clat ? c.clatSets : c.aibeSets;
    final mocks = [for (final e in c.exams) if (e.kind == kind) e];
    return PageScaffold(
      title: clat ? 'CLAT practice' : 'AIBE practice',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Container(
            padding: const EdgeInsets.all(16),
            decoration: BoxDecoration(color: AppColors.primary, borderRadius: BorderRadius.circular(22)),
            child: Row(children: [
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(clat ? 'Passage-based, like the real paper' : 'Subject-wise, bar exam style', style: AppText.heading(19, color: Colors.white, height: 1.25)),
                  const SizedBox(height: 6),
                  Text(clat ? '+1 for correct, −0.25 for wrong in mocks' : 'No negative marking in mocks', style: AppText.small(color: Colors.white.withValues(alpha: 0.85), w: FontWeight.w500)),
                  const SizedBox(height: 12),
                  AppButton('Take a full mock', kind: BtnKind.yellow, height: 46, expand: false, onPressed: () => context.push(R.mockExam(mocks.first.id))),
                ]),
              ),
              const Pic(Img.mockTest, size: 80),
            ]),
          ),
          const SizedBox(height: 22),
          const SectionHeader('Practice sets'),
          const SizedBox(height: 8),
          for (final s in sets) ...[
            AppCard(
              onTap: () => launchQuiz(context, ref, QuizPlans.fromSet(s, back: clat ? R.clatHub : R.aibeHub)),
              padding: const EdgeInsets.all(14),
              child: Row(children: [
                Container(width: 44, height: 44, decoration: BoxDecoration(color: p.primaryTint, borderRadius: BorderRadius.circular(12)), child: Sym(s.icon, size: 24, color: p.primary)),
                const SizedBox(width: 12),
                Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(s.title, style: AppText.heading(15, color: p.ink)), Text('${s.subtitle} · ${s.minutes} min', style: AppText.small(color: p.muted, w: FontWeight.w400))])),
                Sym('chevron_right', size: 22, color: p.iconMuted),
              ]),
            ),
            const SizedBox(height: 8),
          ],
          const SizedBox(height: 14),
          SectionHeader('Mock tests', action: 'All mocks', onAction: () => context.push(R.mock)),
          const SizedBox(height: 8),
          for (final m in mocks) ...[
            AppCard(
              onTap: () => context.push(R.mockExam(m.id)),
              padding: const EdgeInsets.all(14),
              child: Row(children: [
                const Pic(Img.mockTest, size: 44),
                const SizedBox(width: 12),
                Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(m.title, style: AppText.heading(15, color: p.ink)), Text('${m.questionCount} questions · ${m.durationMin} min', style: AppText.small(color: p.muted, w: FontWeight.w400))])),
                if (!m.freeToAttempt) Sym('lock', size: 20, color: p.iconMuted) else Sym('chevron_right', size: 22, color: p.iconMuted),
              ]),
            ),
            const SizedBox(height: 8),
          ],
        ],
      ),
    );
  }
}

/// Global search across laws, subjects, questions, judgments and updates.
class SearchScreen extends ConsumerStatefulWidget {
  const SearchScreen({super.key});

  @override
  ConsumerState<SearchScreen> createState() => _SearchState();
}

class _SearchState extends ConsumerState<SearchScreen> {
  String q = '';
  final recents = ['Article 21', 'BNS 103', 'anticipatory bail', 'Kesavananda'];

  @override
  Widget build(BuildContext context) {
    final c = ref.watch(contentProvider);
    final p = context.p;
    final term = q.trim().toLowerCase();
    final laws = <Widget>[], subs = <Widget>[], judg = <Widget>[], feed = <Widget>[], qs = <Widget>[];
    if (term.length >= 2) {
      for (final a in c.acts) {
        for (final s in a.sections) {
          if ('${a.code} ${s.number} ${s.title} ${s.plain} ${s.keywords.join(' ')}'.toLowerCase().contains(term) || '${a.code} ${s.number}'.toLowerCase() == term) {
            laws.add(_Hit(icon: 'menu_book', title: '${a.code} ${s.number.length > 8 ? '' : 'Sec. '}${s.number} · ${s.title}', sub: s.plain, onTap: () => context.push(R.section(a.id, s.id))));
          }
        }
      }
      for (final s in c.subjects) {
        if ('${s.code} ${s.title}'.toLowerCase().contains(term)) subs.add(_Hit(icon: 'school', title: s.title, sub: s.subtitle, onTap: () => context.push(R.subject(s.id))));
      }
      for (final j in c.judgments) {
        if ('${j.title} ${j.summary}'.toLowerCase().contains(term)) judg.add(_Hit(icon: 'gavel', title: j.title, sub: '${j.court} · ${j.date}', onTap: () => context.push(R.judgment(j.id))));
      }
      for (final f in c.feed) {
        if ('${f.title} ${f.summary} ${f.tags.join(' ')}'.toLowerCase().contains(term)) feed.add(_Hit(icon: 'article', title: f.title, sub: '${f.court.isEmpty ? f.kind.label : f.court} · ${f.date}', onTap: () => context.push(R.article(f.id))));
      }
      for (final x in c.questions.where((x) => '${x.stem} ${x.topic}'.toLowerCase().contains(term)).take(5)) {
        qs.add(_Hit(icon: 'quiz', title: x.topic, sub: x.stem, onTap: () => showToast(context, 'Open ${c.subject(x.subjectId)?.code ?? ''} practice to try this question', icon: 'quiz')));
      }
    }
    final empty = term.length >= 2 && laws.isEmpty && subs.isEmpty && judg.isEmpty && feed.isEmpty && qs.isEmpty;
    Widget group(String t, List<Widget> w) => w.isEmpty ? const SizedBox.shrink() : Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Padding(padding: const EdgeInsets.fromLTRB(0, 14, 0, 8), child: Text(t, style: AppText.heading(14, color: p.muted))), ...w.take(6)]);
    return PageScaffold(
      title: 'Search',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          AppField(autofocus: true, hint: 'Sections, Articles, cases, topics', icon: 'search', onChanged: (v) => setState(() => q = v), suffix: q.isEmpty ? null : RoundIconButton('close', size: 18, label: 'Clear', onTap: () => setState(() => q = ''))),
          if (term.length < 2) ...[
            const SizedBox(height: 18),
            Text('Recent', style: AppText.heading(14, color: p.muted)),
            const SizedBox(height: 8),
            Wrap(spacing: 8, runSpacing: 8, children: [for (final r in recents) Pressable(onTap: () => setState(() => q = r), child: Container(padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8), decoration: BoxDecoration(color: p.surface, borderRadius: BorderRadius.circular(999), border: Border.all(color: p.border)), child: Row(mainAxisSize: MainAxisSize.min, children: [Sym('history', size: 16, color: p.muted), const SizedBox(width: 6), Text(r, style: AppText.small(color: p.ink))])))]),
          ],
          if (empty) const EmptyState(title: 'No results', message: 'Try a section number like "103" or a topic like "bail".'),
          group('Laws and Articles', laws),
          group('Subjects', subs),
          group('Judgments', judg),
          group('Updates and articles', feed),
          group('Questions', qs),
        ],
      ),
    );
  }
}

class _Hit extends StatelessWidget {
  const _Hit({required this.icon, required this.title, required this.sub, required this.onTap});
  final String icon;
  final String title;
  final String sub;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) {
    final p = context.p;
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: AppCard(
        onTap: onTap,
        padding: const EdgeInsets.all(12),
        child: Row(children: [
          Container(width: 40, height: 40, decoration: BoxDecoration(color: p.primaryTint, borderRadius: BorderRadius.circular(10)), child: Sym(icon, size: 22, color: p.primary)),
          const SizedBox(width: 12),
          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(title, maxLines: 2, overflow: TextOverflow.ellipsis, style: AppText.body(14, w: FontWeight.w700, color: p.ink)), Text(sub, maxLines: 2, overflow: TextOverflow.ellipsis, style: AppText.caption(color: p.muted, w: FontWeight.w400))])),
        ]),
      ),
    );
  }
}

// Used by tests and re-exported helpers.
List<PracticeSet> practiceSetsFor(ExamKind k) => k == ExamKind.clat ? clatPracticeSets : aibePracticeSets;
