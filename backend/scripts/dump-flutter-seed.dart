// Generates backend/src/data/seed/*.json from the Flutter app's mock data.
// Read-only with respect to the Flutter code. Run from the repo root:
//   dart backend/scripts/dump-flutter-seed.dart
// cms-content.json  = the same JSON document the CMS publishes (CmsData.toJson).
// builtin.json      = app content the CMS does not edit (goals, subjects, chapters, ...).
import 'dart:convert';
import 'dart:io';

import '../../lib/data/cms_data.dart';
import '../../lib/data/models/discover.dart';
import '../../lib/data/models/learning.dart';
import '../../lib/data/models/user.dart';
import '../../lib/data/repositories/content_source.dart';

Map<String, dynamic> _lt(LocalText t) => {'en': t.en, 'hi': t.hi};

void main() {
  final c = const MockContentSource().loadSync();
  final cms = CmsData(
    subjects: c.subjects,
    questions: c.questions,
    flashcards: c.flashcards,
    tips: c.tips,
    oldNew: c.oldNew,
    acts: c.acts,
    dailyQuizzes: c.dailyQuizzes,
    judgments: c.judgments,
    featuredJudgmentId: c.featuredJudgmentId,
    feed: c.feed,
    exams: c.exams,
    opponents: c.opponents,
    league: c.league,
    user: null,
  ).toJson()
    ..remove('user');

  final builtin = {
    'goals': [for (final g in c.goals) {'id': g.id, 'code': g.code, 'title': g.title, 'subtitle': g.subtitle}],
    'subjects': [
      for (final s in c.subjects)
        {
          'id': s.id,
          'code': s.code,
          'title': s.title,
          'subtitle': s.subtitle,
          'examRelevance': s.examRelevance,
          'units': [for (final u in s.units) {'id': u.id, 'title': u.title, 'chapter': u.chapter}],
        }
    ],
    'chapters': [
      for (final ch in c.chapters)
        {
          'id': ch.id,
          'subjectId': ch.subjectId,
          'title': ch.title,
          'part': ch.part,
          'lessons': [
            for (final l in ch.lessons) {'id': l.id, 'chapterId': l.chapterId, 'number': l.number, 'title': l.title, 'minutes': l.minutes, 'xp': l.xp, 'questionIds': l.questionIds}
          ],
        }
    ],
    'rightsPacks': [
      for (final r in c.rightsPacks)
        {
          'id': r.id,
          'title': _lt(r.title),
          'subtitle': r.subtitle,
          'icon': r.icon,
          'items': [for (final i in r.items) {'q': _lt(i.q), 'a': _lt(i.a), 'refs': i.refs}],
        }
    ],
    'caseStories': [
      for (final s in c.stories) {'id': s.id, 'year': s.year, 'cards': s.cards, 'title': s.title, 'author': s.author, 'colorIndex': s.colorIndex, 'judgmentId': s.judgmentId}
    ],
    'passages': [for (final p in c.passages) {'id': p.id, 'title': p.title, 'section': p.section, 'text': p.text, 'source': p.source}],
    // Definitions only. The mock `progress` values are fake user state and are not exported.
    'achievements': [for (final a in c.achievements) {'id': a.id, 'title': a.title, 'hint': a.hint, 'icon': a.icon, 'target': a.target, 'asset': a.asset}],
    'maxims': [for (final m in c.maxims) {'latin': m.latin, 'quote': m.quote, 'meaning': m.meaning}],
  };

  const enc = JsonEncoder.withIndent('  ');
  final dir = Directory('backend/src/data/seed')..createSync(recursive: true);
  File('${dir.path}/cms-content.json').writeAsStringSync(enc.convert(cms));
  File('${dir.path}/builtin.json').writeAsStringSync(enc.convert(builtin));
  stdout.writeln('questions=${c.questions.length} acts=${c.acts.length} feed=${c.feed.length} judgments=${c.judgments.length}');
}
