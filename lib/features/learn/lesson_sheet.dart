import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import '../../core/constants/assets.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_text.dart';
import '../../core/widgets/buttons.dart';
import '../../core/widgets/feedback.dart';
import '../../core/widgets/media.dart';
import '../../core/widgets/sym.dart';
import '../../data/models/learning.dart';
import '../../state/app_state.dart';
import '../../state/progress_state.dart';
import '../quiz/quiz_plans.dart';

/// Bottom sheet with lesson details and a Start button.
void showLessonSheet(BuildContext context, WidgetRef ref, Lesson lesson) {
  final c = ref.read(contentProvider);
  final chapter = c.chapter(lesson.chapterId)!;
  final subject = c.subject(chapter.subjectId)!;
  final done = ref.read(progressProvider).completedLessons.contains(lesson.id);
  showAppSheet<void>(
    context,
    builder: (ctx) => Padding(
      padding: const EdgeInsets.fromLTRB(20, 8, 20, 20),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              SubjectMark(subject.code, size: 48),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text('${chapter.title} · Lesson ${lesson.number}', style: AppText.small(color: ctx.p.muted)),
                    Text(lesson.title, style: AppText.h2(color: ctx.p.ink)),
                  ],
                ),
              ),
              if (done) const Sym('check_circle', size: 28, color: AppColors.mint, fill: true),
            ],
          ),
          const SizedBox(height: 16),
          Row(
            children: [
              _Fact(icon: 'quiz', text: '${lesson.questionIds.length} questions'),
              const SizedBox(width: 18),
              _Fact(icon: 'schedule', text: '${lesson.minutes} min'),
              const SizedBox(width: 18),
              _Fact(icon: 'bolt', text: '+${lesson.xp} XP', color: AppColors.coinGold),
            ],
          ),
          const SizedBox(height: 14),
          Container(
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(color: ctx.p.primaryTintLight, borderRadius: BorderRadius.circular(14)),
            child: Row(
              children: [
                const Pic(Img.owlPoint, size: 44),
                const SizedBox(width: 10),
                Expanded(child: Text('Each answer comes with the section it is based on. Wrong answers go to your Mistakes notebook.', style: AppText.small(color: ctx.p.ink, w: FontWeight.w400))),
              ],
            ),
          ),
          const SizedBox(height: 18),
          AppButton(done ? 'Practise again' : 'Start lesson ${lesson.number}', onPressed: () {
            Navigator.pop(ctx);
            launchQuiz(context, ref, QuizPlans.lesson(c, lesson));
          }),
        ],
      ),
    ),
  );
}

class _Fact extends StatelessWidget {
  const _Fact({required this.icon, required this.text, this.color});
  final String icon;
  final String text;
  final Color? color;

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    return Row(mainAxisSize: MainAxisSize.min, children: [
      Sym(icon, size: 18, color: color ?? p.muted),
      const SizedBox(width: 5),
      Text(text, style: AppText.small(color: p.ink, w: FontWeight.w600)),
    ]);
  }
}
