/// A statute shown in the Constitution & Indian Laws library.
class LawAct {
  const LawAct({
    required this.id,
    required this.code,
    required this.title,
    required this.subtitle,
    required this.year,
    required this.sections,
    this.replaces = '',
    this.kind = 'Act',
  });

  final String id;
  final String code;
  final String title;
  final String subtitle;
  final int year;
  final String replaces;
  final String kind;
  final List<LawSection> sections;
}

class LawSection {
  const LawSection({
    required this.id,
    required this.number,
    required this.title,
    required this.plain,
    required this.part,
    this.text = '',
    this.oldRef = '',
    this.example = '',
    this.keywords = const [],
  });

  final String id;
  final String number;
  final String title;

  /// Plain-language explanation.
  final String plain;

  /// Part / Chapter heading used to group sections.
  final String part;

  /// Statutory wording (abridged where long).
  final String text;
  final String oldRef;
  final String example;
  final List<String> keywords;
}
