enum ExamKind { clat, aibe, judiciary }

extension ExamKindX on ExamKind {
  String get label => switch (this) {
        ExamKind.clat => 'CLAT',
        ExamKind.aibe => 'AIBE',
        ExamKind.judiciary => 'Judiciary',
      };
  String get long => switch (this) {
        ExamKind.clat => 'CLAT / AILET',
        ExamKind.aibe => 'AIBE (Bar exam)',
        ExamKind.judiciary => 'Judiciary exams',
      };
}

class ExamSection {
  const ExamSection(this.name, this.questionIds);
  final String name;
  final List<String> questionIds;
}

class MockExam {
  const MockExam({
    required this.id,
    required this.kind,
    required this.title,
    required this.subtitle,
    required this.durationMin,
    required this.sections,
    required this.instructions,
    this.correctMarks = 1,
    this.negativeMarks = 0.25,
    this.freeToAttempt = true,
    this.pastPaper = false,
    this.participants = 0,
  });

  final String id;
  final ExamKind kind;
  final String title;
  final String subtitle;
  final int durationMin;
  final List<ExamSection> sections;
  final List<String> instructions;
  final double correctMarks;
  final double negativeMarks;
  final bool freeToAttempt;
  final bool pastPaper;
  final int participants;

  List<String> get questionIds => [for (final s in sections) ...s.questionIds];
  int get questionCount => questionIds.length;
  double get maxMarks => questionCount * correctMarks;
}

/// A finished (or in-progress) attempt of a mock exam.
class MockAttempt {
  const MockAttempt({
    required this.id,
    required this.examId,
    required this.title,
    required this.kind,
    required this.finishedAt,
    required this.answers,
    required this.marked,
    required this.secondsUsed,
    required this.correct,
    required this.wrong,
    required this.skipped,
    required this.score,
    required this.maxScore,
    required this.rank,
    required this.percentile,
    required this.sectionScores,
    required this.questionIds,
  });

  final String id;
  final String examId;
  final String title;
  final ExamKind kind;
  final DateTime finishedAt;

  /// questionId -> selected option index.
  final Map<String, int> answers;
  final Set<String> marked;
  final int secondsUsed;
  final int correct;
  final int wrong;
  final int skipped;
  final double score;
  final double maxScore;
  final int rank;
  final double percentile;
  final Map<String, SectionScore> sectionScores;
  final List<String> questionIds;

  double get accuracy => correct + wrong == 0 ? 0 : correct / (correct + wrong);
}

class SectionScore {
  const SectionScore({required this.correct, required this.wrong, required this.skipped, required this.score, required this.max});
  final int correct;
  final int wrong;
  final int skipped;
  final double score;
  final double max;
}
