import 'package:flutter_animate/flutter_animate.dart';
import 'package:confetti/confetti.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:intl/intl.dart';
import 'package:material_ui/material_ui.dart';

import '../../app/nav.dart';
import '../../app/routes.dart';
import '../../core/constants/assets.dart';
import '../../core/motion/motion.dart';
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
import '../../data/models/exam.dart';
import '../../state/app_state.dart';
import '../../state/exam_state.dart';
import '../../state/progress_state.dart';

String clock(int seconds) {
  final s = seconds < 0 ? 0 : seconds;
  final h = s ~/ 3600, m = (s % 3600) ~/ 60, x = s % 60;
  final mm = m.toString().padLeft(2, '0'), ss = x.toString().padLeft(2, '0');
  return h > 0 ? '$h:$mm:$ss' : '$mm:$ss';
}

String fmtMarks(double v) => v == v.roundToDouble() ? v.toStringAsFixed(0) : v.toStringAsFixed(2).replaceFirst(RegExp(r'0+$'), '');

/// Mock exam dashboard.
class MockDashboardScreen extends ConsumerStatefulWidget {
  const MockDashboardScreen({super.key});

  @override
  ConsumerState<MockDashboardScreen> createState() => _DashState();
}

class _DashState extends ConsumerState<MockDashboardScreen> {
  ExamKind? kind;

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    final c = ref.watch(contentProvider);
    final attempts = ref.watch(attemptsProvider);
    final isPro = ref.watch(userProvider.select((u) => u.isPro));
    final list = [for (final e in c.exams) if (kind == null || e.kind == kind) e];
    final best = attempts.isEmpty ? null : attempts.reduce((a, b) => a.percentile >= b.percentile ? a : b);
    final avg = attempts.isEmpty ? 0.0 : attempts.map((a) => a.accuracy).reduce((a, b) => a + b) / attempts.length;
    return PageScaffold(
      title: 'Mock exams',
      actions: [TextButton(onPressed: () => context.push(R.mockHistory), child: Text('History', style: AppText.heading(13, w: FontWeight.w700, color: p.primary)))],
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Container(
          padding: const EdgeInsets.all(16),
          decoration: BoxDecoration(color: AppColors.ink, borderRadius: BorderRadius.circular(20)),
          child: Row(children: [
            const Pic(Img.mockTest, size: 72),
            const SizedBox(width: 14),
            Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text('Your exam readiness', style: AppText.heading(17, color: Colors.white)),
              const SizedBox(height: 6),
              Row(children: [
                _Stat('${attempts.length}', 'Attempts'),
                _Stat(best == null ? '-' : '${best.percentile.round()}', 'Best %ile'),
                _Stat(attempts.isEmpty ? '-' : '${(avg * 100).round()}%', 'Accuracy'),
              ]),
            ])),
          ]),
        ),
        const SizedBox(height: 14),
        SingleChildScrollView(scrollDirection: Axis.horizontal, child: Row(children: [
          FilterPill('All', selected: kind == null, onTap: () => setState(() => kind = null)),
          for (final k in ExamKind.values) ...[const SizedBox(width: 8), FilterPill(k.label, selected: kind == k, onTap: () => setState(() => kind = k))],
        ])),
        const SizedBox(height: 14),
        if (list.isEmpty) const EmptyState(title: 'No exams yet', message: 'New papers are added every week.'),
        for (final e in list) Padding(
          padding: const EdgeInsets.only(bottom: 10),
          child: AppCard(
            onTap: () => (!e.freeToAttempt && !isPro) ? context.push(R.pro) : context.push(R.mockExam(e.id)),
            padding: const EdgeInsets.all(14),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [
                SubjectMark(e.kind.label, size: 46, bg: e.kind == ExamKind.clat ? AppColors.primary : (e.kind == ExamKind.aibe ? AppColors.ink : AppColors.mintTextDark)),
                const SizedBox(width: 12),
                Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(e.title, style: AppText.heading(16, color: p.ink, height: 1.25)), Text(e.subtitle, style: AppText.small(color: p.muted, w: FontWeight.w400))])),
                if (!e.freeToAttempt && !isPro) Sym('lock', size: 20, color: p.iconMuted),
              ]),
              const SizedBox(height: 12),
              Wrap(spacing: 14, runSpacing: 6, children: [
                _Meta('timer', '${e.durationMin} min'),
                _Meta('help', '${e.questionCount} Qs'),
                _Meta('star', '${fmtMarks(e.maxMarks)} marks'),
                if (e.participants > 0) _Meta('groups', '${NumberFormat.compact().format(e.participants)} taking'),
              ]),
              if (e.pastPaper) ...[const SizedBox(height: 8), const TagChip('Past paper')],
            ]),
          ),
        ),
      ]),
    );
  }
}

class _Stat extends StatelessWidget {
  const _Stat(this.v, this.l);
  final String v, l;

  @override
  Widget build(BuildContext context) => Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(v, style: AppText.heading(22, color: AppColors.yellow)), Text(l, style: AppText.caption(color: Colors.white.withValues(alpha: 0.75), w: FontWeight.w500))]));
}

class _Meta extends StatelessWidget {
  const _Meta(this.icon, this.text);
  final String icon, text;

  @override
  Widget build(BuildContext context) => Row(mainAxisSize: MainAxisSize.min, children: [Sym(icon, size: 16, color: context.p.iconMuted), const SizedBox(width: 4), Text(text, style: AppText.caption(color: context.p.muted, w: FontWeight.w600))]);
}

/// Instructions before the exam.
class MockInstructionsScreen extends ConsumerStatefulWidget {
  const MockInstructionsScreen({super.key, required this.id});
  final String id;

  @override
  ConsumerState<MockInstructionsScreen> createState() => _InstrState();
}

class _InstrState extends ConsumerState<MockInstructionsScreen> {
  bool agreed = false;

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    final c = ref.watch(contentProvider);
    final e = c.exam(widget.id);
    if (e == null) return Scaffold(body: EmptyState(title: 'Exam not found', action: 'Back', onAction: () => context.pop()));
    return PageScaffold(
      title: 'Instructions',
      bottom: Column(mainAxisSize: MainAxisSize.min, children: [
        Row(children: [
          Checkbox(value: agreed, onChanged: (v) => setState(() => agreed = v ?? false)),
          Expanded(child: Pressable(onTap: () => setState(() => agreed = !agreed), child: Padding(padding: const EdgeInsets.symmetric(vertical: 10), child: Text('I have read the instructions', style: AppText.body(14, w: FontWeight.w600, color: p.ink))))),
        ]),
        AppButton('Start exam', onPressed: agreed ? () {
          ref.read(examProvider.notifier).start(e);
          context.pushReplacement(R.mockAttempt(e.id));
        } : null),
      ]),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(e.title, style: AppText.h1(color: p.ink)),
        Text(e.subtitle, style: AppText.small(color: p.muted, w: FontWeight.w400)),
        const SizedBox(height: 16),
        Row(children: [
          Expanded(child: StatTile(value: '${e.durationMin}', label: 'Minutes')),
          const SizedBox(width: 10),
          Expanded(child: StatTile(value: '${e.questionCount}', label: 'Questions')),
          const SizedBox(width: 10),
          Expanded(child: StatTile(value: fmtMarks(e.maxMarks), label: 'Marks')),
        ]),
        const SizedBox(height: 18),
        Text('Marking', style: AppText.h2(color: p.ink)),
        const SizedBox(height: 8),
        GroupCard(children: [
          ListRow(icon: 'add_circle', iconColor: AppColors.mint, title: 'Correct answer', trailingText: '+${fmtMarks(e.correctMarks)}', chevron: false),
          ListRow(icon: 'do_not_disturb_on', iconColor: AppColors.wrong, title: 'Wrong answer', trailingText: '-${fmtMarks(e.negativeMarks)}', chevron: false),
          const ListRow(icon: 'do_not_disturb_on', title: 'Unanswered', trailingText: '0', chevron: false),
        ]),
        const SizedBox(height: 18),
        Text('Sections', style: AppText.h2(color: p.ink)),
        const SizedBox(height: 8),
        GroupCard(children: [for (final s in e.sections) ListRow(title: s.name, trailingText: '${s.questionIds.length} Qs', chevron: false)]),
        const SizedBox(height: 18),
        Text('Before you begin', style: AppText.h2(color: p.ink)),
        const SizedBox(height: 8),
        for (final (i, t) in e.instructions.indexed) Padding(
          padding: const EdgeInsets.only(bottom: 10),
          child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Container(width: 24, height: 24, alignment: Alignment.center, decoration: BoxDecoration(color: p.primaryTint, shape: BoxShape.circle), child: Text('${i + 1}', style: AppText.heading(12, color: p.primaryText))),
            const SizedBox(width: 10),
            Expanded(child: Text(t, style: AppText.bodyText(color: p.ink))),
          ]),
        ),
        const SizedBox(height: 8),
        const _Legend(),
      ]),
    );
  }
}

Color statusColor(BuildContext context, QStatus s) => switch (s) {
      QStatus.notVisited => context.p.border,
      QStatus.notAnswered => AppColors.wrong,
      QStatus.answered => AppColors.mint,
      QStatus.marked => AppColors.primary,
      QStatus.answeredMarked => AppColors.primary,
    };

class _Legend extends StatelessWidget {
  const _Legend();

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    Widget item(QStatus s, String t) => Row(mainAxisSize: MainAxisSize.min, children: [_Cell(label: '', status: s, size: 22, current: false), const SizedBox(width: 6), Text(t, style: AppText.caption(color: p.muted, w: FontWeight.w500))]);
    return Wrap(spacing: 14, runSpacing: 8, children: [
      item(QStatus.answered, 'Answered'),
      item(QStatus.notAnswered, 'Not answered'),
      item(QStatus.notVisited, 'Not visited'),
      item(QStatus.marked, 'Marked'),
      item(QStatus.answeredMarked, 'Answered + marked'),
    ]);
  }
}

class _Cell extends StatelessWidget {
  const _Cell({required this.label, required this.status, required this.current, this.onTap, this.size = 46});
  final String label;
  final QStatus status;
  final bool current;
  final VoidCallback? onTap;
  final double size;

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    final col = statusColor(context, status);
    final plain = status == QStatus.notVisited;
    final marked = status == QStatus.marked || status == QStatus.answeredMarked;
    return Pressable(
      onTap: onTap,
      semanticLabel: 'Question $label, ${status.name}',
      child: Container(
        width: size,
        height: size,
        alignment: Alignment.center,
        decoration: BoxDecoration(
          color: plain ? p.surface : col,
          borderRadius: BorderRadius.circular(marked ? size / 2 : 10),
          border: Border.all(color: current ? p.ink : (plain ? p.outline : col), width: current ? 2.5 : 1.5),
        ),
        child: Stack(alignment: Alignment.center, children: [
          Text(label, style: AppText.heading(size * 0.32, w: FontWeight.w700, color: plain ? p.ink : Colors.white)),
          if (status == QStatus.answeredMarked) Positioned(right: 2, bottom: 2, child: Container(width: 8, height: 8, decoration: const BoxDecoration(color: AppColors.mint, shape: BoxShape.circle))),
        ]),
      ),
    );
  }
}

/// The exam itself.
class MockAttemptScreen extends ConsumerStatefulWidget {
  const MockAttemptScreen({super.key, required this.id});
  final String id;

  @override
  ConsumerState<MockAttemptScreen> createState() => _AttemptState();
}

class _AttemptState extends ConsumerState<MockAttemptScreen> {
  @override
  void initState() {
    super.initState();
    Future.microtask(() {
      final s = ref.read(examProvider);
      if (s == null || s.exam.id != widget.id || s.submitted) {
        final e = ref.read(contentProvider).exam(widget.id);
        if (e != null) ref.read(examProvider.notifier).start(e);
      }
    });
  }

  Future<void> _exit() async {
    final ok = await confirmDialog(context, title: 'Leave the exam?', message: 'Your answers will be lost and this attempt will not be saved.', confirm: 'Leave', danger: true);
    if (ok && mounted) {
      ref.read(examProvider.notifier).clear();
      context.popOrGo(R.mock);
    }
  }

  void _palette() {
    showAppSheet(context, builder: (ctx) => const _PaletteSheet());
  }

  Future<void> _submit() async {
    final s = ref.read(examProvider);
    if (s == null) return;
    final ok = await showAppSheet<bool>(context, builder: (ctx) => _SubmitSheet(s));
    if (ok == true) ref.read(examProvider.notifier).submit();
  }

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    final s = ref.watch(examProvider);
    final c = ref.watch(contentProvider);
    ref.listen(examProvider, (prev, next) {
      if (next != null && next.submitted && !(prev?.submitted ?? false)) {
        if (next.timedOut) showToast(context, 'Time is up. Your exam was submitted.', icon: 'timer_off');
        context.pushReplacement(R.mockResult(next.attemptId!));
      }
    });
    if (s == null) return const Scaffold(body: Center(child: CircularProgressIndicator()));
    final q = c.question(s.currentId)!;
    final passage = c.passage(q.passageId);
    final low = s.remaining <= 300;
    final marked = s.marked.contains(q.id);
    final sectionName = s.exam.sections.firstWhere((x) => x.questionIds.contains(q.id), orElse: () => s.exam.sections.first).name;
    final last = s.index == s.total - 1;
    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) _exit();
      },
      child: Scaffold(
        body: SafeArea(
          child: Column(children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(4, 6, 8, 0),
              child: Row(children: [
                RoundIconButton('close', label: 'Exit exam', color: p.ink, onTap: _exit),
                Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(sectionName, maxLines: 1, overflow: TextOverflow.ellipsis, style: AppText.heading(14, color: p.ink)), Text('Question ${s.index + 1} of ${s.total}', style: AppText.caption(color: p.muted, w: FontWeight.w500))])),
                Semantics(
                  label: 'Time remaining ${clock(s.remaining)}',
                  child: Container(
                    padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                    decoration: BoxDecoration(color: low ? AppColors.wrongWash : p.primaryTint, borderRadius: BorderRadius.circular(999)),
                    child: Row(mainAxisSize: MainAxisSize.min, children: [Sym('timer', size: 18, color: low ? AppColors.wrongText : p.primaryText), const SizedBox(width: 4), Text(clock(s.remaining), style: AppText.heading(15, color: low ? AppColors.wrongText : p.primaryText).copyWith(fontFeatures: const [FontFeature.tabularFigures()]))]),
                  ),
                ),
                const SizedBox(width: 4),
                RoundIconButton('grid_view', label: 'Question palette', color: p.ink, onTap: _palette),
              ]),
            ),
            Padding(padding: const EdgeInsets.fromLTRB(16, 4, 16, 0), child: BarProgress(value: s.answeredCount / s.total, height: 5, color: AppColors.mint)),
            Expanded(
              child: ListView(padding: const EdgeInsets.fromLTRB(16, 14, 16, 16), children: [
                if (passage != null) ...[PassageCard(passage), const SizedBox(height: 14)],
                Text(q.stem, style: AppText.heading(18, w: FontWeight.w700, color: p.ink, height: 1.4)),
                const SizedBox(height: 16),
                for (final (i, o) in q.options.indexed) Padding(
                  padding: const EdgeInsets.only(bottom: 10),
                  child: OptionTile(
                    letter: String.fromCharCode(65 + i),
                    text: o,
                    state: s.answers[q.id] == i ? OptionState.selected : OptionState.idle,
                    onTap: () => ref.read(examProvider.notifier).answer(i),
                  ),
                ),
              ]),
            ),
            Container(
              padding: const EdgeInsets.fromLTRB(12, 8, 12, 12),
              decoration: BoxDecoration(color: p.bg, border: Border(top: BorderSide(color: p.divider))),
              child: Column(mainAxisSize: MainAxisSize.min, children: [
                Row(children: [
                  Expanded(child: _ToolBtn(icon: 'flag', label: marked ? 'Unmark' : 'Mark for review', active: marked, onTap: () => ref.read(examProvider.notifier).toggleMark())),
                  const SizedBox(width: 8),
                  Expanded(child: _ToolBtn(icon: 'backspace', label: 'Clear answer', active: false, onTap: s.answers.containsKey(q.id) ? () => ref.read(examProvider.notifier).clearAnswer() : null)),
                ]),
                const SizedBox(height: 8),
                Row(children: [
                  Expanded(child: AppButton('Previous', kind: BtnKind.outline, height: 48, icon: 'arrow_back', onPressed: s.index == 0 ? null : () => ref.read(examProvider.notifier).prev())),
                  const SizedBox(width: 8),
                  Expanded(child: last ? AppButton('Submit', kind: BtnKind.yellow, height: 48, onPressed: _submit) : AppButton('Next', height: 48, trailing: 'arrow_forward', onPressed: () => ref.read(examProvider.notifier).next())),
                ]),
              ]),
            ),
          ]),
        ),
      ),
    );
  }
}

class _ToolBtn extends StatelessWidget {
  const _ToolBtn({required this.icon, required this.label, required this.active, this.onTap});
  final String icon, label;
  final bool active;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    final fg = onTap == null ? p.iconMuted : (active ? Colors.white : p.ink);
    return Pressable(
      onTap: onTap,
      child: Container(
        height: 42,
        alignment: Alignment.center,
        decoration: BoxDecoration(color: active ? AppColors.primary : p.surface, borderRadius: BorderRadius.circular(12), border: Border.all(color: active ? AppColors.primary : p.border)),
        child: Row(mainAxisSize: MainAxisSize.min, children: [Sym(icon, size: 18, color: fg, fill: active), const SizedBox(width: 6), Flexible(child: Text(label, maxLines: 1, overflow: TextOverflow.ellipsis, style: AppText.heading(13, w: FontWeight.w700, color: fg)))]),
      ),
    );
  }
}

class _PaletteSheet extends ConsumerWidget {
  const _PaletteSheet();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final p = context.p;
    final s = ref.watch(examProvider);
    if (s == null) return const SizedBox.shrink();
    final c = ref.watch(contentProvider);
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 8, 16, 16),
      child: SingleChildScrollView(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
          Row(children: [Text('Question palette', style: AppText.h2(color: p.ink)), const Spacer(), Text('${s.answeredCount}/${s.total} answered', style: AppText.small(color: p.muted))]),
          const SizedBox(height: 12),
          for (final sec in s.exam.sections) ...[
            Text(sec.name.toUpperCase(), style: AppText.caption(color: p.muted).copyWith(letterSpacing: 0.8)),
            const SizedBox(height: 8),
            Wrap(spacing: 8, runSpacing: 8, children: [
              for (final qid in sec.questionIds)
                Builder(builder: (_) {
                  final i = s.order.indexOf(qid);
                  return _Cell(label: '${i + 1}', status: s.statusOf(qid), current: i == s.index, onTap: () {
                    ref.read(examProvider.notifier).goTo(i);
                    Navigator.pop(context);
                  });
                }),
            ]),
            const SizedBox(height: 14),
          ],
          const _Legend(),
          const SizedBox(height: 4),
          Text(c.exam(s.exam.id) == null ? '' : '${s.markedCount} marked for review', style: AppText.caption(color: p.muted, w: FontWeight.w500)),
        ]),
      ),
    );
  }
}

class _SubmitSheet extends StatelessWidget {
  const _SubmitSheet(this.s);
  final ExamState s;

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    return Padding(
      padding: const EdgeInsets.fromLTRB(20, 8, 20, 16),
      child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text('Submit exam?', style: AppText.h1(color: p.ink)),
        const SizedBox(height: 4),
        Text('Time left ${clock(s.remaining)}. You cannot change answers after submitting.', style: AppText.bodyText(color: p.muted)),
        const SizedBox(height: 16),
        Row(children: [
          Expanded(child: StatTile(value: '${s.answeredCount}', label: 'Answered', color: AppColors.mintWash)),
          const SizedBox(width: 8),
          Expanded(child: StatTile(value: '${s.unansweredCount}', label: 'Unanswered', color: AppColors.wrongWash)),
          const SizedBox(width: 8),
          Expanded(child: StatTile(value: '${s.markedCount}', label: 'Marked', color: p.primaryTint, fg: p.primaryText)),
        ]),
        if (s.unansweredCount > 0 || s.markedCount > 0) ...[
          const SizedBox(height: 12),
          Container(padding: const EdgeInsets.all(12), decoration: BoxDecoration(color: AppColors.amberWash, borderRadius: BorderRadius.circular(12)), child: Row(children: [const Sym('warning', size: 20, color: AppColors.coinGold, fill: true), const SizedBox(width: 8), Expanded(child: Text('Review your unanswered and marked questions first.', style: AppText.small(color: AppColors.ink)))])),
        ],
        const SizedBox(height: 16),
        Row(children: [
          Expanded(child: AppButton('Keep going', kind: BtnKind.outline, height: 50, onPressed: () => Navigator.pop(context, false))),
          const SizedBox(width: 10),
          Expanded(child: AppButton('Submit', height: 50, onPressed: () => Navigator.pop(context, true))),
        ]),
      ]),
    );
  }
}

/// Result with section analysis.
class MockResultScreen extends ConsumerStatefulWidget {
  const MockResultScreen({super.key, required this.id});
  final String id;

  @override
  ConsumerState<MockResultScreen> createState() => _ResultState();
}

class _ResultState extends ConsumerState<MockResultScreen> {
  final confetti = ConfettiController(duration: const Duration(seconds: 2));

  @override
  void initState() {
    super.initState();
    final a = ref.read(attemptsProvider.notifier).byId(widget.id);
    if (a != null && a.percentile >= 70) confetti.play();
  }

  @override
  void dispose() {
    confetti.dispose();
    super.dispose();
  }

  /// Fades and lifts [w] in at [ms] after the result opens (skipped under reduced motion).
  Widget _reveal(BuildContext context, int ms, Widget w) {
    if (reducedMotion(context)) return w;
    return w.animate(delay: Duration(milliseconds: ms)).fadeIn(duration: 320.ms).slideY(begin: 0.2, end: 0, curve: Curves.easeOutCubic);
  }

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    ref.watch(attemptsProvider);
    final a = ref.read(attemptsProvider.notifier).byId(widget.id);
    if (a == null) return Scaffold(body: EmptyState(title: 'Result not found', action: 'Mock exams', onAction: () => context.popOrGo(R.mock)));
    final ratio = a.maxScore == 0 ? 0.0 : (a.score / a.maxScore).clamp(0.0, 1.0);
    final good = a.percentile >= 70;
    return Stack(alignment: Alignment.topCenter, children: [
      PageScaffold(
        title: 'Result',
        showBack: false,
        actions: [RoundIconButton('close', label: 'Close', color: p.ink, onTap: () {
          ref.read(examProvider.notifier).clear();
          context.popOrGo(R.mock);
        })],
        bottom: Row(children: [
          Expanded(child: AppButton('Review answers', kind: BtnKind.outline, onPressed: () => context.push(R.mockReview(a.id)))),
          const SizedBox(width: 10),
          Expanded(child: AppButton('More exams', onPressed: () {
            ref.read(examProvider.notifier).clear();
            context.popOrGo(R.mock);
          })),
        ]),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Center(child: Text(a.title, textAlign: TextAlign.center, style: AppText.heading(16, w: FontWeight.w700, color: p.muted))),
          const SizedBox(height: 14),
          Center(child: Ring(value: ratio, size: 168, stroke: 14, duration: const Duration(milliseconds: 1300), color: good ? AppColors.mint : AppColors.primary, track: p.border, child: Column(mainAxisSize: MainAxisSize.min, children: [CountUp(to: double.parse(a.score.toStringAsFixed(2)), duration: const Duration(milliseconds: 1300), builder: (_, v) => Text(fmtMarks(double.parse((v as double).toStringAsFixed(2))), style: AppText.heading(44, color: p.ink))), Text('out of ${fmtMarks(a.maxScore)}', style: AppText.small(color: p.muted))]))),
          const SizedBox(height: 14),
          Center(child: _reveal(context, 1900, Text(good ? 'Strong performance' : (a.percentile >= 40 ? 'Decent start, keep going' : 'Room to grow'), style: AppText.h2(color: p.ink)))),
          const SizedBox(height: 16),
          Row(children: [
            Expanded(child: _reveal(context, 1400, StatTile(value: '${a.percentile.round()}', label: 'Percentile', countTo: a.percentile.round(), countDelay: const Duration(milliseconds: 1400)))),
            const SizedBox(width: 10),
            Expanded(child: _reveal(context, 1500, StatTile(value: '#${a.rank}', label: 'Rank', countTo: a.rank, prefix: '#', countDelay: const Duration(milliseconds: 1500)))),
            const SizedBox(width: 10),
            Expanded(child: _reveal(context, 1600, StatTile(value: '${(a.accuracy * 100).round()}%', label: 'Accuracy', countTo: (a.accuracy * 100).round(), suffix: '%', countDelay: const Duration(milliseconds: 1600)))),
          ]),
          const SizedBox(height: 10),
          Row(children: [
            Expanded(child: StatTile(value: '${a.correct}', label: 'Correct', color: AppColors.mintWash)),
            const SizedBox(width: 10),
            Expanded(child: StatTile(value: '${a.wrong}', label: 'Wrong', color: AppColors.wrongWash)),
            const SizedBox(width: 10),
            Expanded(child: StatTile(value: '${a.skipped}', label: 'Skipped', color: p.border, fg: p.ink)),
          ]),
          const SizedBox(height: 20),
          Text('Section analysis', style: AppText.h2(color: p.ink)),
          const SizedBox(height: 8),
          for (final e in a.sectionScores.entries) Padding(
            padding: const EdgeInsets.only(bottom: 10),
            child: AppCard(
              padding: const EdgeInsets.all(14),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Row(children: [Expanded(child: Text(e.key, style: AppText.heading(15, color: p.ink))), Text('${fmtMarks(double.parse(e.value.score.toStringAsFixed(2)))} / ${fmtMarks(e.value.max)}', style: AppText.heading(14, color: p.primaryText))]),
                const SizedBox(height: 8),
                BarProgress(value: e.value.max == 0 ? 0 : (e.value.score / e.value.max).clamp(0.0, 1.0), height: 8, color: e.value.score / (e.value.max == 0 ? 1 : e.value.max) >= 0.6 ? AppColors.mint : AppColors.coral),
                const SizedBox(height: 6),
                Text('${e.value.correct} correct · ${e.value.wrong} wrong · ${e.value.skipped} skipped', style: AppText.caption(color: p.muted, w: FontWeight.w500)),
              ]),
            ),
          ),
          const SizedBox(height: 4),
          Text('Time taken ${clock(a.secondsUsed)}', style: AppText.small(color: p.muted)),
        ]),
      ),
      ConfettiWidget(confettiController: confetti, blastDirectionality: BlastDirectionality.explosive, shouldLoop: false, numberOfParticles: 24, colors: const [AppColors.yellow, AppColors.primary, AppColors.mint, AppColors.coral]),
    ]);
  }
}

/// Question-by-question review of an attempt.
class MockReviewScreen extends ConsumerStatefulWidget {
  const MockReviewScreen({super.key, required this.id});
  final String id;

  @override
  ConsumerState<MockReviewScreen> createState() => _ReviewState();
}

class _ReviewState extends ConsumerState<MockReviewScreen> {
  String filter = 'all';

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    final c = ref.watch(contentProvider);
    final a = ref.read(attemptsProvider.notifier).byId(widget.id);
    if (a == null) return Scaffold(body: EmptyState(title: 'Attempt not found', action: 'Back', onAction: () => context.pop()));
    String statusOf(String id) {
      final x = a.answers[id];
      if (x == null) return 'skipped';
      return x == c.question(id)?.answer ? 'correct' : 'wrong';
    }
    final ids = [for (final id in a.questionIds) if (filter == 'all' || statusOf(id) == filter || (filter == 'marked' && a.marked.contains(id))) id];
    final counts = {'all': a.questionIds.length, 'wrong': a.wrong, 'skipped': a.skipped, 'correct': a.correct, 'marked': a.marked.length};
    return PageScaffold(
      title: 'Review answers',
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        SingleChildScrollView(scrollDirection: Axis.horizontal, child: Row(children: [
          for (final f in ['all', 'wrong', 'skipped', 'correct', 'marked']) ...[FilterPill('${f[0].toUpperCase()}${f.substring(1)}', count: counts[f], selected: filter == f, onTap: () => setState(() => filter = f)), const SizedBox(width: 8)],
        ])),
        const SizedBox(height: 14),
        if (ids.isEmpty) const EmptyState(title: 'Nothing here', message: 'No questions match this filter.', asset: Img.owlCelebrate),
        for (final id in ids)
          Builder(builder: (_) {
            final q = c.question(id)!;
            final st = statusOf(id);
            final n = a.questionIds.indexOf(id) + 1;
            final mine = a.answers[id];
            final col = st == 'correct' ? AppColors.mint : (st == 'wrong' ? AppColors.wrong : p.iconMuted);
            return Padding(
              padding: const EdgeInsets.only(bottom: 12),
              child: AppCard(
                padding: const EdgeInsets.all(14),
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Row(children: [
                    Container(width: 28, height: 28, alignment: Alignment.center, decoration: BoxDecoration(color: col, shape: BoxShape.circle), child: Text('$n', style: AppText.heading(12, color: Colors.white))),
                    const SizedBox(width: 8),
                    Text(st == 'skipped' ? 'Skipped' : (st == 'correct' ? 'Correct' : 'Wrong'), style: AppText.heading(13, color: col)),
                    if (a.marked.contains(id)) ...[const SizedBox(width: 8), const Sym('flag', size: 16, color: AppColors.primary, fill: true)],
                    const Spacer(),
                    BookmarkButton('q:$id'),
                  ]),
                  const SizedBox(height: 6),
                  Text(q.stem, style: AppText.body(15, w: FontWeight.w600, color: p.ink, height: 1.4)),
                  const SizedBox(height: 10),
                  for (final (i, o) in q.options.indexed) Padding(
                    padding: const EdgeInsets.only(bottom: 6),
                    child: OptionTile(
                      letter: String.fromCharCode(65 + i),
                      text: o,
                      state: i == q.answer ? OptionState.correct : (i == mine ? OptionState.wrong : OptionState.dim),
                      trailing: i == mine ? 'Your answer' : null,
                    ),
                  ),
                  const SizedBox(height: 4),
                  Container(
                    padding: const EdgeInsets.all(12),
                    decoration: BoxDecoration(color: AppColors.amberWash, borderRadius: BorderRadius.circular(12)),
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(q.explanation, style: AppText.body(14, color: AppColors.ink, height: 1.5)), if (q.refs.isNotEmpty) ...[const SizedBox(height: 8), RefChips(q.refs, onTap: (r) => openReference(context, ref, r))]]),
                  ),
                ]),
              ),
            );
          }),
      ]),
    );
  }
}

/// All past attempts.
class MockHistoryScreen extends ConsumerStatefulWidget {
  const MockHistoryScreen({super.key});

  @override
  ConsumerState<MockHistoryScreen> createState() => _HistoryState();
}

class _HistoryState extends ConsumerState<MockHistoryScreen> {
  ExamKind? kind;
  bool byScore = false;

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    final all = ref.watch(attemptsProvider);
    final list = [for (final a in all) if (kind == null || a.kind == kind) a];
    if (byScore) list.sort((a, b) => b.percentile.compareTo(a.percentile));
    final df = DateFormat('d MMM, h:mm a');
    return PageScaffold(
      title: 'Exam history',
      actions: [
        RoundIconButton(byScore ? 'sort' : 'schedule', label: byScore ? 'Sorted by score' : 'Sorted by date', color: p.ink, onTap: () => setState(() => byScore = !byScore)),
      ],
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        SingleChildScrollView(scrollDirection: Axis.horizontal, child: Row(children: [
          FilterPill('All', selected: kind == null, onTap: () => setState(() => kind = null)),
          for (final k in ExamKind.values) ...[const SizedBox(width: 8), FilterPill(k.label, selected: kind == k, onTap: () => setState(() => kind = k))],
        ])),
        const SizedBox(height: 6),
        Text(byScore ? 'Best percentile first' : 'Most recent first', style: AppText.caption(color: p.muted, w: FontWeight.w500)),
        const SizedBox(height: 10),
        if (list.isEmpty) EmptyState(title: 'No attempts yet', message: 'Take a mock exam and it will show up here.', asset: Img.mockTest, action: 'Browse exams', onAction: () => context.popOrGo(R.mock)),
        for (final a in list) Padding(
          padding: const EdgeInsets.only(bottom: 10),
          child: AppCard(
            onTap: () => context.push(R.mockResult(a.id)),
            padding: const EdgeInsets.all(14),
            child: Row(children: [
              Ring(value: a.maxScore == 0 ? 0 : (a.score / a.maxScore).clamp(0.0, 1.0), size: 52, stroke: 6, color: a.percentile >= 70 ? AppColors.mint : AppColors.primary, track: p.border, child: Text('${a.percentile.round()}', style: AppText.heading(14, color: p.ink))),
              const SizedBox(width: 12),
              Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(a.title, maxLines: 1, overflow: TextOverflow.ellipsis, style: AppText.heading(15, color: p.ink)),
                Text('${fmtMarks(double.parse(a.score.toStringAsFixed(2)))}/${fmtMarks(a.maxScore)} · ${(a.accuracy * 100).round()}% accuracy', style: AppText.small(color: p.muted, w: FontWeight.w400)),
                Text(df.format(a.finishedAt), style: AppText.caption(color: p.iconMuted, w: FontWeight.w500)),
              ])),
              Sym('chevron_right', size: 22, color: p.iconMuted),
            ]),
          ),
        ),
      ]),
    );
  }
}
