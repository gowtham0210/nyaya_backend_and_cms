import 'models/arena.dart';
import 'models/discover.dart';
import 'models/exam.dart';
import 'models/user.dart';
import 'models/laws.dart';
import 'models/learning.dart';

/// Everything the CMS can edit. Seeded from the app's mock content the first
/// time, then persisted locally (shared_preferences) as JSON.
class CmsData {
  const CmsData({
    required this.subjects,
    required this.questions,
    required this.flashcards,
    required this.tips,
    required this.oldNew,
    required this.acts,
    this.dailyQuizzes = const [],
    this.hasDailyQuizzes = true,
    this.judgments = const [],
    this.featuredJudgmentId = '',
    this.hasJudgments = true,
    this.feed = const [],
    this.exams = const [],
    this.opponents = const [],
    this.league = const [],
    this.user,
    this.presentKeys = const {'feed', 'exams', 'opponents', 'league', 'user'},
  });

  final List<Subject> subjects; // read-only reference list
  final List<Question> questions;
  final List<Flashcard> flashcards;
  final List<Tip> tips;
  final List<OldNew> oldNew;
  final List<LawAct> acts;
  final List<DailyQuiz> dailyQuizzes;

  /// False when decoded from JSON saved before daily quizzes existed.
  final bool hasDailyQuizzes;
  final List<Judgment> judgments;
  final String featuredJudgmentId;

  /// False when decoded from JSON saved before judgments existed.
  final bool hasJudgments;
  final List<FeedItem> feed;
  final List<MockExam> exams;
  final List<Opponent> opponents;
  final List<LeagueEntry> league;
  final UserProfile? user;

  /// Top-level keys present in the decoded JSON (new data sets are absent in
  /// older saves, which then keep the built-in content).
  final Set<String> presentKeys;
  bool get hasFeed => presentKeys.contains('feed');
  bool get hasExams => presentKeys.contains('exams');
  bool get hasLeague => presentKeys.contains('league');
  bool get hasUser => presentKeys.contains('user');
  bool get hasOpponents => presentKeys.contains('opponents');

  int get sectionCount => acts.fold(0, (n, a) => n + a.sections.length);

  CmsData copyWith({
    List<Question>? questions,
    List<Flashcard>? flashcards,
    List<Tip>? tips,
    List<OldNew>? oldNew,
    List<LawAct>? acts,
    List<DailyQuiz>? dailyQuizzes,
    List<Judgment>? judgments,
    String? featuredJudgmentId,
    List<FeedItem>? feed,
    List<MockExam>? exams,
    List<Opponent>? opponents,
    List<LeagueEntry>? league,
    UserProfile? user,
  }) =>
      CmsData(
        subjects: subjects,
        questions: questions ?? this.questions,
        flashcards: flashcards ?? this.flashcards,
        tips: tips ?? this.tips,
        oldNew: oldNew ?? this.oldNew,
        acts: acts ?? this.acts,
        dailyQuizzes: dailyQuizzes ?? this.dailyQuizzes,
        judgments: judgments ?? this.judgments,
        featuredJudgmentId: featuredJudgmentId ?? this.featuredJudgmentId,
        feed: feed ?? this.feed,
        exams: exams ?? this.exams,
        opponents: opponents ?? this.opponents,
        league: league ?? this.league,
        user: user ?? this.user,
        presentKeys: presentKeys,
        hasDailyQuizzes: hasDailyQuizzes,
        hasJudgments: hasJudgments,
      );

  Map<String, dynamic> toJson() => {
        'questions': [for (final q in questions) _qJson(q)],
        'flashcards': [for (final f in flashcards) {'id': f.id, 'front': f.front, 'back': f.back, 'subjectId': f.subjectId, 'ref': f.ref}],
        'tips': [for (final t in tips) {'id': t.id, 'title': t.title, 'body': t.body, 'ref': t.ref, 'category': t.category, 'date': t.date, 'example': t.example}],
        'oldNew': [for (final o in oldNew) {'oldRef': o.oldRef, 'newRef': o.newRef, 'topic': o.topic, 'change': o.change}],
        'acts': [for (final a in acts) _actJson(a)],
        'feed': [
          for (final f in feed)
            {'id': f.id, 'kind': f.kind.name, 'title': f.title, 'summary': f.summary, 'body': f.body, 'date': f.date, 'readMin': f.readMin, 'source': f.source, 'court': f.court, 'tags': f.tags, 'takeaway': f.takeaway}
        ],
        'exams': [
          for (final e in exams)
            {
              'id': e.id,
              'kind': e.kind.name,
              'title': e.title,
              'subtitle': e.subtitle,
              'durationMin': e.durationMin,
              'sections': [for (final x in e.sections) {'name': x.name, 'questionIds': x.questionIds}],
              'instructions': e.instructions,
              'correctMarks': e.correctMarks,
              'negativeMarks': e.negativeMarks,
              'freeToAttempt': e.freeToAttempt,
              'pastPaper': e.pastPaper,
              'participants': e.participants,
            }
        ],
        'opponents': [for (final o in opponents) {'name': o.name, 'city': o.city, 'xp': o.xp, 'won': o.won, 'lost': o.lost}],
        'league': [for (final e in league) {'name': e.name, 'city': e.city, 'xp': e.xp}],
        'user': user == null
            ? null
            : {
                'name': user!.name, 'handle': user!.handle, 'city': user!.city, 'goalId': user!.goalId, 'joined': user!.joined,
                'bio': user!.bio, 'college': user!.college, 'following': user!.following, 'followers': user!.followers,
                'lifetimeXp': user!.lifetimeXp, 'weeklyXp': user!.weeklyXp, 'streak': user!.streak, 'bestStreak': user!.bestStreak,
                'coins': user!.coins, 'accuracy': user!.accuracy, 'questionsAnswered': user!.questionsAnswered,
                'battlesWon': user!.battlesWon, 'battlesLost': user!.battlesLost, 'isPro': user!.isPro, 'leagueIndex': user!.leagueIndex,
                'email': user!.email, 'phone': user!.phone,
              },
        'featuredJudgmentId': featuredJudgmentId,
        'judgments': [for (final j in judgments) _judgmentJson(j)],
        'dailyQuizzes': [
          for (final d in dailyQuizzes) {'id': d.id, 'date': d.date, 'title': d.title, 'chip': d.chip, 'questionIds': d.questionIds, 'minutes': d.minutes, 'xp': d.xp}
        ],
      };

  static Map<String, dynamic> _qJson(Question q) => {
        'id': q.id,
        'subjectId': q.subjectId,
        'topic': q.topic,
        'stem': q.stem,
        'options': q.options,
        'answer': q.answer,
        'explanation': q.explanation,
        'refs': q.refs,
        'passageId': q.passageId,
        'section': q.section,
        'difficulty': q.difficulty,
        'chosenPct': q.chosenPct,
        'memoryTrick': q.memoryTrick,
      };

  static Map<String, dynamic> _judgmentJson(Judgment j) => {
        'id': j.id,
        'title': j.title,
        'court': j.court,
        'date': j.date,
        'bench': j.bench,
        'citation': j.citation,
        'summary': j.summary,
        'facts': j.facts,
        'issue': j.issue,
        'held': j.held,
        'whyItMatters': j.whyItMatters,
        'outcome': j.outcome,
        'readSeconds': j.readSeconds,
        'questionIds': j.questionIds,
      };

  static Map<String, dynamic> _actJson(LawAct a) => {
        'id': a.id,
        'code': a.code,
        'title': a.title,
        'subtitle': a.subtitle,
        'year': a.year,
        'replaces': a.replaces,
        'kind': a.kind,
        'sections': [
          for (final s in a.sections)
            {
              'id': s.id,
              'number': s.number,
              'title': s.title,
              'plain': s.plain,
              'part': s.part,
              'text': s.text,
              'oldRef': s.oldRef,
              'example': s.example,
              'keywords': s.keywords,
            }
        ],
      };

  static List<String> _strs(Object? v) => [for (final e in (v as List? ?? const [])) e as String];

  static CmsData fromJson(Map<String, dynamic> j, List<Subject> subjects) => CmsData(
        subjects: subjects,
        questions: [
          for (final m in (j['questions'] as List).cast<Map<String, dynamic>>())
            Question(
              id: m['id'] as String,
              subjectId: m['subjectId'] as String,
              topic: m['topic'] as String,
              stem: m['stem'] as String,
              options: _strs(m['options']),
              answer: m['answer'] as int? ?? -1,
              explanation: m['explanation'] as String? ?? '',
              refs: _strs(m['refs']),
              passageId: m['passageId'] as String?,
              section: m['section'] as String? ?? '',
              difficulty: m['difficulty'] as int? ?? 1,
              chosenPct: m['chosenPct'] as int? ?? 0,
              memoryTrick: m['memoryTrick'] as String?,
            )
        ],
        flashcards: [
          for (final m in (j['flashcards'] as List).cast<Map<String, dynamic>>())
            Flashcard(id: m['id'] as String, front: m['front'] as String, back: m['back'] as String, subjectId: m['subjectId'] as String, ref: m['ref'] as String? ?? '')
        ],
        tips: [
          for (final m in (j['tips'] as List).cast<Map<String, dynamic>>())
            Tip(
              id: m['id'] as String,
              title: m['title'] as String,
              body: m['body'] as String,
              ref: m['ref'] as String,
              category: m['category'] as String,
              date: m['date'] as String,
              example: m['example'] as String? ?? '',
            )
        ],
        oldNew: [
          for (final m in (j['oldNew'] as List).cast<Map<String, dynamic>>())
            OldNew(oldRef: m['oldRef'] as String, newRef: m['newRef'] as String, topic: m['topic'] as String, change: m['change'] as String)
        ],
        presentKeys: j.keys.toSet(),
        feed: [
          for (final m in (j['feed'] as List? ?? const []).cast<Map<String, dynamic>>())
            FeedItem(
              id: m['id'] as String,
              kind: FeedKind.values.firstWhere((k) => k.name == m['kind'], orElse: () => FeedKind.news),
              title: m['title'] as String,
              summary: m['summary'] as String? ?? '',
              body: _strs(m['body']),
              date: m['date'] as String? ?? '',
              readMin: m['readMin'] as int? ?? 2,
              source: m['source'] as String? ?? '',
              court: m['court'] as String? ?? '',
              tags: _strs(m['tags']),
              takeaway: m['takeaway'] as String? ?? '',
            )
        ],
        exams: [
          for (final m in (j['exams'] as List? ?? const []).cast<Map<String, dynamic>>())
            MockExam(
              id: m['id'] as String,
              kind: ExamKind.values.firstWhere((k) => k.name == m['kind'], orElse: () => ExamKind.clat),
              title: m['title'] as String,
              subtitle: m['subtitle'] as String? ?? '',
              durationMin: m['durationMin'] as int? ?? 60,
              sections: [
                for (final x in (m['sections'] as List? ?? const []).cast<Map<String, dynamic>>()) ExamSection(x['name'] as String, _strs(x['questionIds']))
              ],
              instructions: _strs(m['instructions']),
              correctMarks: (m['correctMarks'] as num? ?? 1).toDouble(),
              negativeMarks: (m['negativeMarks'] as num? ?? 0.25).toDouble(),
              freeToAttempt: m['freeToAttempt'] as bool? ?? true,
              pastPaper: m['pastPaper'] as bool? ?? false,
              participants: m['participants'] as int? ?? 0,
            )
        ],
        opponents: [
          for (final m in (j['opponents'] as List? ?? const []).cast<Map<String, dynamic>>())
            Opponent(name: m['name'] as String, city: m['city'] as String? ?? '', xp: m['xp'] as int? ?? 0, won: m['won'] as int? ?? 0, lost: m['lost'] as int? ?? 0)
        ],
        league: [
          for (final (i, m) in (j['league'] as List? ?? const []).cast<Map<String, dynamic>>().indexed)
            LeagueEntry(rank: i + 1, name: m['name'] as String, city: m['city'] as String? ?? '', xp: m['xp'] as int? ?? 0)
        ],
        user: j['user'] is Map<String, dynamic>
            ? () {
                final m = j['user'] as Map<String, dynamic>;
                return UserProfile(
                  name: m['name'] as String? ?? 'Learner', handle: m['handle'] as String? ?? '', city: m['city'] as String? ?? '',
                  goalId: m['goalId'] as String? ?? 'clat', joined: m['joined'] as String? ?? '', bio: m['bio'] as String? ?? '',
                  college: m['college'] as String? ?? '', following: m['following'] as int? ?? 0, followers: m['followers'] as int? ?? 0,
                  lifetimeXp: m['lifetimeXp'] as int? ?? 0, weeklyXp: m['weeklyXp'] as int? ?? 0, streak: m['streak'] as int? ?? 0,
                  bestStreak: m['bestStreak'] as int? ?? 0, coins: m['coins'] as int? ?? 0, accuracy: (m['accuracy'] as num? ?? 0).toDouble(),
                  questionsAnswered: m['questionsAnswered'] as int? ?? 0, battlesWon: m['battlesWon'] as int? ?? 0,
                  battlesLost: m['battlesLost'] as int? ?? 0, isPro: m['isPro'] as bool? ?? false, leagueIndex: m['leagueIndex'] as int? ?? 3,
                  email: m['email'] as String? ?? '', phone: m['phone'] as String? ?? '',
                );
              }()
            : null,
        hasJudgments: j.containsKey('judgments'),
        featuredJudgmentId: j['featuredJudgmentId'] as String? ?? '',
        judgments: [
          for (final m in (j['judgments'] as List? ?? const []).cast<Map<String, dynamic>>())
            Judgment(
              id: m['id'] as String,
              title: m['title'] as String,
              court: m['court'] as String? ?? '',
              date: m['date'] as String? ?? '',
              bench: m['bench'] as String? ?? '',
              citation: m['citation'] as String? ?? '',
              summary: m['summary'] as String? ?? '',
              facts: m['facts'] as String? ?? '',
              issue: m['issue'] as String? ?? '',
              held: m['held'] as String? ?? '',
              whyItMatters: m['whyItMatters'] as String? ?? '',
              outcome: m['outcome'] as String? ?? '',
              readSeconds: m['readSeconds'] as int? ?? 60,
              questionIds: _strs(m['questionIds']),
              quizQs: _strs(m['questionIds']).isEmpty ? 2 : _strs(m['questionIds']).length,
            )
        ],
        hasDailyQuizzes: j.containsKey('dailyQuizzes'),
        dailyQuizzes: [
          for (final m in (j['dailyQuizzes'] as List? ?? const []).cast<Map<String, dynamic>>())
            DailyQuiz(
              id: m['id'] as String,
              date: m['date'] as String? ?? '',
              title: m['title'] as String,
              chip: m['chip'] as String? ?? '',
              questionIds: _strs(m['questionIds']),
              minutes: m['minutes'] as int? ?? 4,
              xp: m['xp'] as int? ?? 50,
            )
        ],
        acts: [
          for (final m in (j['acts'] as List).cast<Map<String, dynamic>>())
            LawAct(
              id: m['id'] as String,
              code: m['code'] as String,
              title: m['title'] as String,
              subtitle: m['subtitle'] as String,
              year: m['year'] as int,
              replaces: m['replaces'] as String? ?? '',
              kind: m['kind'] as String? ?? 'Act',
              sections: [
                for (final s in (m['sections'] as List).cast<Map<String, dynamic>>())
                  LawSection(
                    id: s['id'] as String,
                    number: s['number'] as String,
                    title: s['title'] as String,
                    plain: s['plain'] as String,
                    part: s['part'] as String,
                    text: s['text'] as String? ?? '',
                    oldRef: s['oldRef'] as String? ?? '',
                    example: s['example'] as String? ?? '',
                    keywords: _strs(s['keywords']),
                  )
              ],
            )
        ],
      );
}

