import 'user.dart';

class Judgment {
  const Judgment({
    required this.id,
    required this.title,
    required this.court,
    required this.date,
    required this.bench,
    required this.citation,
    required this.summary,
    required this.facts,
    required this.issue,
    required this.held,
    required this.whyItMatters,
    this.outcome = '',
    this.quizQs = 2,
    this.readSeconds = 60,
    this.questionIds = const [],
  });

  final String id;
  final String title;
  final String court;
  final String date;
  final String bench;
  final String citation;
  final String summary;
  final String facts;
  final String issue;
  final String held;
  final String whyItMatters;
  final String outcome;
  final int quizQs;
  final int readSeconds;

  /// Questions asked by "Quiz me". Empty falls back to a built-in default.
  final List<String> questionIds;
}

enum FeedKind { highCourt, supremeCourt, news, article, bill }

extension FeedKindX on FeedKind {
  String get label => switch (this) {
        FeedKind.highCourt => 'High Court',
        FeedKind.supremeCourt => 'Supreme Court',
        FeedKind.news => 'Legal news',
        FeedKind.article => 'Article',
        FeedKind.bill => 'Law & policy',
      };
}

/// News, High Court updates and explainer articles.
class FeedItem {
  const FeedItem({
    required this.id,
    required this.kind,
    required this.title,
    required this.summary,
    required this.body,
    required this.date,
    required this.readMin,
    required this.source,
    this.court = '',
    this.tags = const [],
    this.takeaway = '',
  });

  final String id;
  final FeedKind kind;
  final String title;
  final String summary;
  final List<String> body;
  final String date;
  final int readMin;
  final String source;
  final String court;
  final List<String> tags;
  final String takeaway;
}

class RightsItem {
  const RightsItem({required this.q, required this.a, this.refs = const []});
  final LocalText q;
  final LocalText a;
  final List<String> refs;
}

class RightsPack {
  const RightsPack({required this.id, required this.title, required this.subtitle, required this.items, this.icon = 'shield_person'});
  final String id;
  final LocalText title;
  final String subtitle;
  final List<RightsItem> items;
  final String icon;
}

class CaseStory {
  const CaseStory({required this.id, required this.year, required this.cards, required this.title, required this.author, required this.colorIndex, required this.judgmentId});
  final String id;
  final int year;
  final int cards;
  final String title;
  final String author;
  final int colorIndex;
  final String judgmentId;
}

class Maxim {
  const Maxim(this.latin, this.quote, this.meaning);
  final String latin;
  final String quote;
  final String meaning;
}
