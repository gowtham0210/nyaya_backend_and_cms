import '../cms_data.dart';
import '../mock/mock_discover.dart';
import '../mock/mock_exams.dart';
import '../mock/mock_laws.dart';
import '../mock/mock_learning.dart';
import '../mock/mock_questions.dart';
import '../mock/mock_user_arena.dart';
import '../models/arena.dart';
import '../models/discover.dart';
import '../models/exam.dart';
import '../models/laws.dart';
import '../models/learning.dart';
import '../models/user.dart';

/// Everything the UI reads, loaded once at start-up.
///
/// The UI never imports `data/mock/*`; it only reads this object through
/// `contentProvider`. To connect a backend or CMS later, write another
/// [ContentSource] that fills [AppContent] from the API and swap it in
/// `main.dart`. No screen needs to change.
class AppContent {
  AppContent({
    required this.goals,
    required this.subjects,
    required this.chapters,
    required this.questions,
    required this.passages,
    required this.flashcards,
    required this.oldNew,
    required this.tips,
    required this.acts,
    required this.judgments,
    required this.feed,
    required this.rightsPacks,
    required this.stories,
    required this.maxims,
    required this.achievements,
    required this.caseCards,
    required this.league,
    required this.opponents,
    required this.notifications,
    required this.exams,
    required this.seedAttempts,
    required this.clatSets,
    required this.aibeSets,
    required this.user,
    this.dailyQuizzes = const [],
    this.featuredJudgmentId = '',
  })  : _q = {for (final q in questions) q.id: q},
        _p = {for (final p in passages) p.id: p},
        _sub = {for (final s in subjects) s.id: s};

  final List<ExamGoal> goals;
  final List<Subject> subjects;
  final List<Chapter> chapters;
  final List<Question> questions;
  final List<Passage> passages;
  final List<Flashcard> flashcards;
  final List<OldNew> oldNew;
  final List<Tip> tips;
  final List<LawAct> acts;
  final List<Judgment> judgments;
  final List<FeedItem> feed;
  final List<RightsPack> rightsPacks;
  final List<CaseStory> stories;
  final List<Maxim> maxims;
  final List<Achievement> achievements;
  final List<CaseCard> caseCards;
  final List<LeagueEntry> league;
  final List<Opponent> opponents;
  final List<AppNotification> notifications;
  final List<MockExam> exams;
  final List<MockAttempt> seedAttempts;
  final List<PracticeSet> clatSets;
  final List<PracticeSet> aibeSets;
  final UserProfile user;
  final List<DailyQuiz> dailyQuizzes;

  /// Id of the "Judgment of the day"; empty means the first judgment.
  final String featuredJudgmentId;

  final Map<String, Question> _q;
  final Map<String, Passage> _p;
  final Map<String, Subject> _sub;

  Question? question(String id) => _q[id];
  Passage? passage(String? id) => id == null ? null : _p[id];
  Subject? subject(String id) => _sub[id];
  List<Question> questionsOf(Iterable<String> ids) => [for (final i in ids) if (_q[i] != null) _q[i]!];
  List<Question> subjectQuestions(String subjectId) => [for (final q in questions) if (q.subjectId == subjectId) q];

  Chapter? chapter(String id) {
    for (final c in chapters) {
      if (c.id == id) return c;
    }
    return null;
  }

  Chapter? chapterOfSubject(String subjectId) {
    for (final c in chapters) {
      if (c.subjectId == subjectId) return c;
    }
    return null;
  }

  Lesson? lesson(String id) {
    for (final c in chapters) {
      for (final l in c.lessons) {
        if (l.id == id) return l;
      }
    }
    return null;
  }

  LawAct? act(String id) {
    for (final a in acts) {
      if (a.id == id) return a;
    }
    return null;
  }

  Judgment? judgment(String id) {
    for (final j in judgments) {
      if (j.id == id) return j;
    }
    return null;
  }

  FeedItem? feedItem(String id) {
    for (final f in feed) {
      if (f.id == id) return f;
    }
    return null;
  }

  RightsPack? rightsPack(String id) {
    for (final r in rightsPacks) {
      if (r.id == id) return r;
    }
    return null;
  }

  MockExam? exam(String id) {
    for (final e in exams) {
      if (e.id == id) return e;
    }
    return null;
  }

  Tip? tip(String id) {
    for (final t in tips) {
      if (t.id == id) return t;
    }
    return null;
  }

  ExamGoal goal(String id) => goals.firstWhere((g) => g.id == id, orElse: () => goals.first);

  /// The judgment shown in the Discover "Judgment of the day" card.
  Judgment? get judgmentOfTheDay => judgment(featuredJudgmentId) ?? (judgments.isEmpty ? null : judgments.first);

  /// Today's quiz (see [pickDailyQuiz]).
  DailyQuiz? todaysDailyQuiz([DateTime? now]) => pickDailyQuiz(dailyQuizzes, now);

  /// This content with the CMS-managed collections swapped in.
  ///
  /// Built-in exams, lessons and practice sets point at questions by id, and
  /// several screens assume those ids exist. A built-in question the CMS no
  /// longer lists is therefore kept if something still references it.
  AppContent withCms(CmsData d) {
    // Exams: CMS list, plus any built-in exam an old attempt still points at.
    final cmsExamIds = {for (final e in d.exams) e.id};
    final attemptExamIds = {for (final a in seedAttempts) a.examId};
    var examList = d.hasExams ? [...d.exams, for (final e in exams) if (!cmsExamIds.contains(e.id) && attemptExamIds.contains(e.id)) e] : exams;

    // Questions: CMS list, plus built-in ones that something built-in (or a
    // CMS exam) still references, because several screens assume they exist.
    // The public document has no answers. A question this app ships with keeps its built-in answer and explanation;
    // a question only the CMS knows has no local answer and is scored by the backend (QuizServer).
    final builtIn = {for (final q in questions) q.id: q};
    final cmsQuestions = [
      for (final q in d.questions)
        if (q.hasAnswer || builtIn[q.id] == null || !builtIn[q.id]!.hasAnswer || builtIn[q.id]!.options.length != q.options.length)
          q
        else
          Question(
            id: q.id,
            subjectId: q.subjectId,
            topic: q.topic,
            stem: q.stem,
            options: q.options,
            answer: builtIn[q.id]!.answer,
            explanation: builtIn[q.id]!.explanation,
            refs: builtIn[q.id]!.refs,
            passageId: q.passageId,
            section: q.section,
            difficulty: q.difficulty,
            chosenPct: builtIn[q.id]!.chosenPct,
            memoryTrick: builtIn[q.id]!.memoryTrick,
          )
    ];
    final cmsIds = {for (final q in cmsQuestions) q.id};
    final referenced = <String>{
      for (final e in exams) ...e.questionIds,
      for (final e in examList) ...e.questionIds,
      for (final c in chapters) for (final l in c.lessons) ...l.questionIds,
      for (final a in seedAttempts) ...a.questionIds,
      for (final s in clatSets) ...s.questionIds,
      for (final s in aibeSets) ...s.questionIds,
    };
    final questionList = [...cmsQuestions, for (final q in questions) if (!cmsIds.contains(q.id) && referenced.contains(q.id)) q];
    final liveIds = {for (final q in questionList) q.id};
    // Exams are still scored on this device, so they only use questions whose answer it holds.
    final examIds = {for (final q in questionList) if (q.hasAnswer) q.id};

    // Drop question ids that no longer exist from CMS exams; skip empty ones.
    examList = [
      for (final e in examList)
        if (e.questionIds.every(examIds.contains))
          e
        else if (e.questionIds.any(examIds.contains))
          MockExam(
            id: e.id,
            kind: e.kind,
            title: e.title,
            subtitle: e.subtitle,
            durationMin: e.durationMin,
            sections: [
              for (final s in e.sections)
                if (s.questionIds.any(examIds.contains)) ExamSection(s.name, [for (final id in s.questionIds) if (examIds.contains(id)) id])
            ],
            instructions: e.instructions,
            correctMarks: e.correctMarks,
            negativeMarks: e.negativeMarks,
            freeToAttempt: e.freeToAttempt,
            pastPaper: e.pastPaper,
            participants: e.participants,
          )
    ];
    if (examList.isEmpty) examList = exams; // screens assume at least one exam

    // Case stories (and one hard-coded link) open judgments by id, so keep a
    // built-in judgment the CMS no longer lists while one of them points at it.
    final cmsJudgmentIds = {for (final j in d.judgments) j.id};
    final linked = <String>{'kesavananda', for (final s in stories) s.judgmentId};
    final mergedJudgments = [
      for (final j in [...d.judgments, for (final j in judgments) if (!cmsJudgmentIds.contains(j.id) && linked.contains(j.id)) j])
        Judgment(
          id: j.id,
          title: j.title,
          court: j.court,
          date: j.date,
          bench: j.bench,
          citation: j.citation,
          summary: j.summary,
          facts: j.facts,
          issue: j.issue,
          held: j.held,
          whyItMatters: j.whyItMatters,
          outcome: j.outcome,
          readSeconds: j.readSeconds,
          quizQs: j.quizQs,
          questionIds: [for (final id in j.questionIds) if (liveIds.contains(id)) id],
        )
    ];

    return AppContent(
      goals: goals,
      subjects: subjects,
      chapters: chapters,
      questions: questionList,
      passages: passages,
      flashcards: d.flashcards,
      oldNew: d.oldNew,
      tips: d.tips,
      acts: d.acts,
      judgments: d.hasJudgments ? mergedJudgments : judgments,
      feed: d.hasFeed ? d.feed : feed,
      rightsPacks: rightsPacks,
      stories: stories,
      maxims: maxims,
      achievements: achievements,
      caseCards: caseCards,
      league: d.hasLeague ? d.league : league,
      opponents: d.hasOpponents && d.opponents.isNotEmpty ? d.opponents : opponents, // battles pick one at random
      notifications: notifications,
      exams: examList,
      seedAttempts: seedAttempts,
      clatSets: clatSets,
      aibeSets: aibeSets,
      user: d.user ?? user,
      dailyQuizzes: d.dailyQuizzes.isEmpty ? dailyQuizzes : d.dailyQuizzes,
      featuredJudgmentId: d.hasJudgments ? d.featuredJudgmentId : featuredJudgmentId,
    );
  }

  /// A question testing the same rule, different from [q] (mistake review).
  Question similarTo(Question q) {
    final same = [for (final o in questions) if (o.id != q.id && o.subjectId == q.subjectId) o];
    final shared = [for (final o in same) if (o.refs.any(q.refs.contains)) o];
    final pool = shared.isNotEmpty ? shared : same;
    if (pool.isEmpty) return q;
    return pool[q.id.hashCode.abs() % pool.length];
  }
}

abstract class ContentSource {
  Future<AppContent> load();
}

/// Dummy data. Replace with an API-backed source later.
class MockContentSource implements ContentSource {
  const MockContentSource();

  @override
  Future<AppContent> load() async => loadSync();

  AppContent loadSync() => AppContent(
        goals: mockGoals,
        subjects: mockSubjects,
        chapters: mockChapters,
        questions: allMockQuestions,
        passages: mockPassages,
        flashcards: mockFlashcards,
        oldNew: mockOldNew,
        tips: mockTips,
        acts: mockLawActs,
        judgments: mockJudgments,
        feed: mockFeed,
        rightsPacks: mockRightsPacks,
        stories: mockStories,
        maxims: mockMaxims,
        achievements: mockAchievements,
        caseCards: mockCaseCards,
        league: mockLeague,
        opponents: mockOpponents,
        notifications: mockNotifications,
        exams: mockExams,
        seedAttempts: mockSeedAttempts,
        clatSets: clatPracticeSets,
        aibeSets: aibePracticeSets,
        user: mockUser,
        dailyQuizzes: mockDailyQuizzes,
      );
}
