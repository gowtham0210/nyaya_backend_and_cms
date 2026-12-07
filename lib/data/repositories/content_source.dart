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
      );
}
