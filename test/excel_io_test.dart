import 'dart:typed_data';

import 'package:excel/excel.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:nyaya_kural/cms/cms_excel.dart';
import 'package:nyaya_kural/data/mock/mock_learning.dart';
import 'package:nyaya_kural/data/mock/mock_questions.dart';

void main() {
  final subjects = mockSubjects;

  test('question template round-trips and rejects bad rows', () {
    final bytes = Uint8List.fromList(ExcelIO.questionTemplate(subjects));
    final r = ExcelIO.parseQuestions(bytes, subjects);
    expect(r.errors, isEmpty);
    expect(r.questions.length, 2);
    expect(r.questions[0].answer, 0);
    expect(r.questions[0].options.length, 4);
    expect(r.questions[0].refs, ['BNS 303']);
    expect(r.questions[1].answer, 2);

    final x = Excel.decodeBytes(bytes);
    final s = x['Questions'];
    s.appendRow([TextCellValue(''), TextCellValue('NOPE'), TextCellValue('t'), TextCellValue('stem'), TextCellValue('a'), TextCellValue('b'), TextCellValue(''), TextCellValue(''), TextCellValue('D'), TextCellValue('e')]);
    final bad = ExcelIO.parseQuestions(Uint8List.fromList(x.encode()!), subjects);
    expect(bad.questions.length, 2);
    expect(bad.errors.single, contains('unknown subject'));
  });

  test('exam template parses with a reused question', () {
    final bytes = Uint8List.fromList(ExcelIO.examTemplate(subjects));
    final r = ExcelIO.parseExam(bytes, subjects, mockSubjectQuestions);
    expect(r.errors, isEmpty);
    expect(r.exam!.title, 'CLAT Mini Mock 5');
    expect(r.exam!.durationMin, 60);
    expect(r.exam!.negativeMarks, 0.25);
    expect(r.exam!.sections.single.questionIds.length, 2);
    expect(r.exam!.sections.single.questionIds.last, 'bns-5');
    expect(r.newQuestions.length, 1);
    expect(r.exam!.instructions.length, 2);
  });
}
