import 'dart:typed_data';

import 'package:excel/excel.dart';

import '../data/models/exam.dart';
import '../data/models/learning.dart';

/// Excel templates and parsers for bulk-adding questions and mock tests.
class ExcelIO {
  static const _qHeaders = ['Question ID', 'Subject', 'Topic', 'Question', 'Option A', 'Option B', 'Option C', 'Option D', 'Correct (A-D)', 'Explanation', 'Difficulty (1-3)', 'References', 'Memory trick'];
  static const _eHeaders = ['Section', ..._qHeaders];

  static List<TextCellValue> _row(List<String> r) => [for (final c in r) TextCellValue(c)];

  static Sheet _sheet(Excel x, String name) => x[name];

  static void _subjectSheet(Excel x, List<Subject> subjects) {
    final s = _sheet(x, 'Subjects (reference)');
    s.appendRow(_row(['Use either the Code or the Id in the Subject column', '']));
    s.appendRow(_row(['Code', 'Id', 'Title']));
    for (final u in subjects) {
      s.appendRow(_row([u.code, u.id, u.title]));
    }
  }

  static List<int> questionTemplate(List<Subject> subjects) {
    final x = Excel.createExcel();
    final s = _sheet(x, 'Questions');
    s.appendRow(_row(_qHeaders));
    final code = subjects.isEmpty ? 'BNS' : subjects.first.code;
    s.appendRow(_row(['', code, 'Theft', 'Which is essential for the offence of theft under BNS Sec. 303?', 'Dishonest intention', 'Use of force', 'Damage to property', 'A witness', 'A', 'Theft needs dishonest taking of movable property out of possession.', '1', 'BNS 303', 'T for Take']));
    s.appendRow(_row(['', code, 'Murder', 'Second example row (delete both examples before uploading)', 'Option 1', 'Option 2', 'Option 3', 'Option 4', 'C', 'Why C is right.', '2', '', '']));
    final h = _sheet(x, 'How to fill');
    for (final l in const [
      'One row = one question. Keep the header row exactly as it is.',
      'Question ID: leave blank to ADD a new question. Fill an existing id to UPDATE that question.',
      'Subject: the subject Code or Id (see the "Subjects (reference)" sheet).',
      'Option A and Option B are required; Option C and D are optional.',
      'Correct (A-D): the letter of the right option.',
      'Difficulty: 1 (easy), 2 (medium) or 3 (hard). Blank = 1.',
      'References: optional, comma separated (e.g. BNS 303, BNS 305).',
      'Rows with a problem are skipped and listed before you import.',
    ]) {
      h.appendRow(_row([l]));
    }
    _subjectSheet(x, subjects);
    x.delete('Sheet1');
    return x.encode()!;
  }

  static List<int> examTemplate(List<Subject> subjects) {
    final x = Excel.createExcel();
    final e = _sheet(x, 'Exam');
    e.appendRow(_row(['Field', 'Value']));
    for (final r in const [
      ['Title', 'CLAT Mini Mock 5'],
      ['Exam (CLAT / AIBE / Judiciary)', 'CLAT'],
      ['Subtitle', 'Exam pattern · 2 sections'],
      ['Duration (minutes)', '60'],
      ['Marks per correct answer', '1'],
      ['Negative marks per wrong answer', '0.25'],
      ['Free to attempt (Yes/No)', 'Yes'],
      ['Past paper (Yes/No)', 'No'],
      ['Students attempted (display only)', '0'],
      ['Instructions (one per line, in this cell)', 'Each question has one correct answer.\nWrong answers lose 0.25 marks.'],
    ]) {
      e.appendRow(_row(r));
    }
    final s = _sheet(x, 'Questions');
    s.appendRow(_row(_eHeaders));
    final code = subjects.isEmpty ? 'BNS' : subjects.first.code;
    s.appendRow(_row(['Legal Reasoning', '', code, 'Theft', 'Which is essential for the offence of theft under BNS Sec. 303?', 'Dishonest intention', 'Use of force', 'Damage to property', 'A witness', 'A', 'Theft needs dishonest taking.', '1', 'BNS 303', '']));
    s.appendRow(_row(['Legal Reasoning', 'bns-5', '', '', '', '', '', '', '', '', '', '', '']));
    final h = _sheet(x, 'How to fill');
    for (final l in const [
      'Sheet "Exam": edit the Value column only. One exam per file.',
      'Sheet "Questions": one row = one question; the Section column groups questions into sections, in order of first appearance.',
      'To reuse a question already in the question bank, fill only Section and Question ID (second example row).',
      'To add a new question, leave Question ID blank and fill the rest (first example row); it is added to the question bank too.',
      'Question columns work exactly like the question upload template. Delete the two example rows before uploading.',
    ]) {
      h.appendRow(_row([l]));
    }
    _subjectSheet(x, subjects);
    x.delete('Sheet1');
    return x.encode()!;
  }

  // ───────────── parsing ─────────────

  static String _s(List<Data?> r, int i) => i < r.length ? (r[i]?.value?.toString().trim() ?? '') : '';

  static Subject? _subject(String v, List<Subject> subjects) {
    final k = v.trim().toLowerCase();
    for (final s in subjects) {
      if (s.id.toLowerCase() == k || s.code.toLowerCase() == k) return s;
    }
    return null;
  }

  /// Parses question rows starting at [offset] columns into the row.
  static Question? _question(List<Data?> r, int o, int line, List<Subject> subjects, List<String> errors, {String? forcedId, bool quiet = false}) {
    final id = forcedId ?? _s(r, o);
    final subj = _subject(_s(r, o + 1), subjects);
    final stem = _s(r, o + 3);
    final opts = [for (var i = 4; i < 8; i++) _s(r, o + i)];
    final letter = _s(r, o + 8).toUpperCase();
    final answer = 'ABCD'.indexOf(letter.isEmpty ? '?' : letter[0]);
    final problems = <String>[
      if (subj == null) 'unknown subject "${_s(r, o + 1)}"',
      if (stem.isEmpty) 'question text is empty',
      if (opts[0].isEmpty || opts[1].isEmpty) 'Option A and B are required',
      if (answer < 0) 'Correct must be A, B, C or D' else if (opts[answer].isEmpty) 'Correct points to an empty option',
    ];
    if (problems.isNotEmpty) {
      if (!quiet) errors.add('Row $line: ${problems.join('; ')}');
      return null;
    }
    // Trailing empty options are dropped; blanks in the middle are not allowed.
    var n = opts.length;
    while (n > 2 && opts[n - 1].isEmpty) {
      n--;
    }
    final options = opts.sublist(0, n);
    if (options.any((e) => e.isEmpty)) {
      errors.add('Row $line: an option in the middle is empty');
      return null;
    }
    final diff = (double.tryParse(_s(r, o + 10)) ?? 1).round().clamp(1, 3);
    final mt = _s(r, o + 12);
    return Question(
      id: id.isEmpty ? 'q-${DateTime.now().microsecondsSinceEpoch}-$line' : id,
      subjectId: subj!.id,
      topic: _s(r, o + 2),
      stem: stem,
      options: options,
      answer: answer,
      explanation: _s(r, o + 9),
      refs: [for (final e in _s(r, o + 11).split(',')) if (e.trim().isNotEmpty) e.trim()],
      difficulty: diff,
      memoryTrick: mt.isEmpty ? null : mt,
    );
  }

  static Sheet? _find(Excel x, String name) {
    for (final e in x.tables.entries) {
      if (e.key.toLowerCase() == name.toLowerCase()) return e.value;
    }
    return null;
  }

  static ({List<Question> questions, List<String> errors}) parseQuestions(Uint8List bytes, List<Subject> subjects) {
    final errors = <String>[];
    final out = <Question>[];
    final Excel x;
    try {
      x = Excel.decodeBytes(bytes);
    } catch (_) {
      return (questions: out, errors: ['This is not a valid .xlsx file.']);
    }
    final sheet = _find(x, 'Questions') ?? (x.tables.isEmpty ? null : x.tables.values.first);
    if (sheet == null) return (questions: out, errors: ['No "Questions" sheet found.']);
    final seen = <String>{};
    for (var i = 1; i < sheet.rows.length; i++) {
      final r = sheet.rows[i];
      if (r.every((c) => (c?.value?.toString().trim() ?? '').isEmpty)) continue;
      final q = _question(r, 0, i + 1, subjects, errors);
      if (q == null) continue;
      if (!seen.add(q.id)) {
        errors.add('Row ${i + 1}: duplicate Question ID "${q.id}"');
        continue;
      }
      out.add(q);
    }
    if (out.isEmpty && errors.isEmpty) errors.add('No question rows found.');
    return (questions: out, errors: errors);
  }

  static ({MockExam? exam, List<Question> newQuestions, List<String> errors}) parseExam(Uint8List bytes, List<Subject> subjects, List<Question> bank) {
    final errors = <String>[];
    final Excel x;
    try {
      x = Excel.decodeBytes(bytes);
    } catch (_) {
      return (exam: null, newQuestions: const [], errors: ['This is not a valid .xlsx file.']);
    }
    final es = _find(x, 'Exam');
    final qs = _find(x, 'Questions');
    if (es == null || qs == null) return (exam: null, newQuestions: const [], errors: ['The file needs an "Exam" sheet and a "Questions" sheet. Download the template.']);
    final f = <String, String>{};
    for (final r in es.rows.skip(1)) {
      final k = _s(r, 0).toLowerCase();
      if (k.isNotEmpty) f[k] = _s(r, 1);
    }
    String g(String prefix) => f.entries.firstWhere((e) => e.key.startsWith(prefix), orElse: () => const MapEntry('', '')).value;
    bool yes(String v, bool d) => v.isEmpty ? d : const ['yes', 'y', 'true', '1'].contains(v.toLowerCase());

    final title = g('title');
    if (title.isEmpty) errors.add('Exam sheet: Title is required.');
    final kindText = g('exam').toLowerCase();
    final kind = ExamKind.values.where((k) => k.label.toLowerCase() == kindText || k.name == kindText).firstOrNull;
    if (kind == null) errors.add('Exam sheet: Exam must be CLAT, AIBE or Judiciary.');

    final byId = {for (final q in bank) q.id: q};
    final sections = <String, List<String>>{};
    final created = <Question>[];
    final createdIds = <String>{};
    for (var i = 1; i < qs.rows.length; i++) {
      final r = qs.rows[i];
      if (r.every((c) => (c?.value?.toString().trim() ?? '').isEmpty)) continue;
      final sec = _s(r, 0).isEmpty ? 'Section 1' : _s(r, 0);
      final id = _s(r, 1);
      final hasBody = _s(r, 4).isNotEmpty;
      if (!hasBody) {
        if (id.isEmpty) {
          errors.add('Row ${i + 1}: needs a Question ID or a full question');
        } else if (!byId.containsKey(id) && !createdIds.contains(id)) {
          errors.add('Row ${i + 1}: question "$id" is not in the question bank');
        } else {
          (sections[sec] ??= []).add(id);
        }
        continue;
      }
      final q = _question(r, 1, i + 1, subjects, errors);
      if (q == null) continue;
      created.add(q);
      createdIds.add(q.id);
      (sections[sec] ??= []).add(q.id);
    }
    if (sections.isEmpty && errors.isEmpty) errors.add('No questions found in the Questions sheet.');
    if (errors.isNotEmpty) return (exam: null, newQuestions: const [], errors: errors);

    final ins = g('instructions');
    final exam = MockExam(
      id: 'exam-${DateTime.now().microsecondsSinceEpoch}',
      kind: kind!,
      title: title,
      subtitle: g('subtitle'),
      durationMin: (int.tryParse(g('duration')) ?? 60).clamp(1, 600),
      sections: [for (final e in sections.entries) ExamSection(e.key, e.value)],
      instructions: [for (final l in ins.split('\n')) if (l.trim().isNotEmpty) l.trim()],
      correctMarks: double.tryParse(g('marks per correct')) ?? 1,
      negativeMarks: double.tryParse(g('negative')) ?? 0,
      freeToAttempt: yes(g('free'), true),
      pastPaper: yes(g('past'), false),
      participants: int.tryParse(g('students')) ?? 0,
    );
    return (exam: exam, newQuestions: created, errors: const []);
  }
}
