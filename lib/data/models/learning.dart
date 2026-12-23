class Subject {
  const Subject({
    required this.id,
    required this.code,
    required this.title,
    required this.subtitle,
    required this.units,
    required this.totalQuestions,
    required this.mastery,
    required this.accuracy,
    this.examRelevance = const [],
  });

  final String id;
  final String code;
  final String title;
  final String subtitle;
  final List<StudyUnit> units;
  final int totalQuestions;
  final double mastery;
  final double accuracy;
  final List<String> examRelevance;
}

class StudyUnit {
  const StudyUnit(this.id, this.title, this.chapter, {this.complete = false, this.current = false});
  final String id;
  final String title;
  final String chapter;
  final bool complete;
  final bool current;
}

/// One multiple-choice question (practice, lessons, battles and mock exams).
class Question {
  const Question({
    required this.id,
    required this.subjectId,
    required this.topic,
    required this.stem,
    required this.options,
    required this.answer,
    required this.explanation,
    this.refs = const [],
    this.passageId,
    this.section = '',
    this.difficulty = 1,
    this.chosenPct = 0,
    this.memoryTrick,
  });

  final String id;
  final String subjectId;
  final String topic;
  final String stem;
  final List<String> options;
  final int answer;
  final String explanation;
  final List<String> refs;
  final String? passageId;

  /// Exam section the question belongs to (e.g. "Legal Reasoning").
  final String section;
  final int difficulty;
  final int chosenPct;
  final String? memoryTrick;

  /// False for a question whose answer this device does not hold: the public content document carries no answers,
  /// so such a question is scored by the backend (see QuizServer).
  bool get hasAnswer => answer >= 0 && answer < options.length;
}

/// Reading passage shared by several questions (CLAT-style).
class Passage {
  const Passage({required this.id, required this.title, required this.section, required this.text, this.source = ''});
  final String id;
  final String title;
  final String section;
  final String text;
  final String source;
}

class Lesson {
  const Lesson({
    required this.id,
    required this.chapterId,
    required this.number,
    required this.title,
    required this.minutes,
    required this.questionIds,
    this.xp = 20,
  });

  final String id;
  final String chapterId;
  final int number;
  final String title;
  final int minutes;
  final List<String> questionIds;
  final int xp;
}

class Chapter {
  const Chapter({required this.id, required this.subjectId, required this.title, required this.part, required this.lessons});
  final String id;
  final String subjectId;
  final String title;
  final String part;
  final List<Lesson> lessons;
}

class Flashcard {
  const Flashcard({required this.id, required this.front, required this.back, required this.subjectId, this.ref = ''});
  final String id;
  final String front;
  final String back;
  final String subjectId;
  final String ref;
}

/// Old criminal-law provision and its replacement ("IPC 302 -> BNS 103").
class OldNew {
  const OldNew({required this.oldRef, required this.newRef, required this.topic, required this.change});
  final String oldRef;
  final String newRef;
  final String topic;
  final String change;
}

class Tip {
  const Tip({required this.id, required this.title, required this.body, required this.ref, required this.category, required this.date, this.example = ''});
  final String id;
  final String title;
  final String body;
  final String ref;
  final String category;
  final String date;
  final String example;
}

class ChatMsg {
  const ChatMsg({required this.fromUser, required this.text, this.sources = const [], this.followUps = const [], this.id, this.isNotice = false, this.partial = false});
  final bool fromUser;
  final String text;

  /// Source chips as shown to the learner ("BNS Sec. 103").
  final List<String> sources;
  final List<String> followUps;

  /// The server's id for an answer (needed to report it). Null for the learner's own messages and local notices.
  final String? id;

  /// A message from the app, not from Senior: a limit, a network problem. Shown muted, never reportable.
  final bool isNotice;

  /// Senior removed parts of this answer that it could not check against its sources.
  final bool partial;
}

/// The quiz behind the Home "Today's daily quiz" card.
///
/// [date] is `yyyy-MM-dd`. An empty date marks the everyday default, used on
/// days that have no quiz of their own.
class DailyQuiz {
  const DailyQuiz({
    required this.id,
    required this.title,
    required this.chip,
    required this.questionIds,
    this.date = '',
    this.minutes = 4,
    this.xp = 50,
  });

  final String id;
  final String date;

  /// Headline on the Home card ("5 questions on BNS and Constitution").
  final String title;

  /// Small label above each question while playing.
  final String chip;
  final List<String> questionIds;
  final int minutes;
  final int xp;
}

String ymd(DateTime d) => '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';

/// Today's quiz: one scheduled for today, else the undated everyday default,
/// else the most recent past one. Null when the list is empty.
DailyQuiz? pickDailyQuiz(Iterable<DailyQuiz> all, [DateTime? now]) {
  final today = ymd(now ?? DateTime.now());
  DailyQuiz? exact, fallback, past;
  for (final q in all) {
    if (q.date.isEmpty) {
      fallback ??= q;
    } else if (q.date == today) {
      exact ??= q;
    } else if (q.date.compareTo(today) < 0 && (past == null || q.date.compareTo(past.date) > 0)) {
      past = q;
    }
  }
  return exact ?? fallback ?? past;
}
