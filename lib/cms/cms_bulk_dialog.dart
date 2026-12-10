import 'package:file_picker/file_picker.dart';
import 'package:material_ui/material_ui.dart';

import '../core/theme/app_colors.dart';
import '../core/theme/app_text.dart';
import '../core/widgets/buttons.dart';
import '../data/models/exam.dart';
import '../data/models/learning.dart';
import 'cms_download.dart';
import 'cms_excel.dart';
import 'cms_widgets.dart';

typedef BulkQuestions = List<Question>;
typedef BulkExam = ({MockExam exam, List<Question> questions});

/// Download a template, pick the filled-in .xlsx, review, import.
/// Pops with [BulkQuestions] (questions) or [BulkExam] (mock test).
class BulkUploadDialog extends StatefulWidget {
  const BulkUploadDialog.questions({super.key, required this.subjects, required this.bank}) : exam = false;
  const BulkUploadDialog.exam({super.key, required this.subjects, required this.bank}) : exam = true;
  final bool exam;
  final List<Subject> subjects;
  final List<Question> bank;

  @override
  State<BulkUploadDialog> createState() => _BulkUploadDialogState();
}

class _BulkUploadDialogState extends State<BulkUploadDialog> {
  String? fileName;
  List<String> errors = [];
  List<Question> questions = [];
  MockExam? exam;
  bool busy = false;

  bool get _ready => widget.exam ? exam != null : questions.isNotEmpty;

  Future<void> _pick() async {
    setState(() => busy = true);
    try {
      final files = await FilePicker.pickFiles(type: FileType.custom, allowedExtensions: const ['xlsx']);
      if (files.isEmpty) return;
      final f = files.first;
      final bytes = await f.readAsBytes();
      if (widget.exam) {
        final r = ExcelIO.parseExam(bytes, widget.subjects, widget.bank);
        setState(() {
          fileName = f.name;
          errors = r.errors;
          exam = r.exam;
          questions = r.newQuestions;
        });
      } else {
        final r = ExcelIO.parseQuestions(bytes, widget.subjects);
        setState(() {
          fileName = f.name;
          errors = r.errors;
          questions = r.questions;
          exam = null;
        });
      }
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  void _import() {
    if (!_ready) {
      showToast(context, 'Choose a valid file first');
      return;
    }
    if (widget.exam) {
      Navigator.of(context).pop((exam: exam!, questions: questions));
    } else {
      Navigator.of(context).pop(questions);
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    final ids = {for (final q in widget.bank) q.id};
    final updates = questions.where((q) => ids.contains(q.id)).length;
    return CmsFormDialog(
      title: widget.exam ? 'Bulk upload a mock test' : 'Bulk upload questions',
      saveLabel: 'Import',
      onSave: _import,
      children: [
        _Step(
          n: 1,
          title: 'Download the Excel template',
          body: widget.exam ? 'It has an Exam sheet (title, timing, marking) and a Questions sheet grouped by section.' : 'One row per question, with a how-to sheet and the list of subject codes.',
          action: CmsButton('Download template', kind: BtnKind.tint, height: 44, fontSize: 14, icon: 'download', onPressed: () {
            downloadXlsx(widget.exam ? ExcelIO.examTemplate(widget.subjects) : ExcelIO.questionTemplate(widget.subjects), widget.exam ? 'mock-test-template.xlsx' : 'questions-template.xlsx');
          }),
        ),
        _Step(
          n: 2,
          title: 'Fill it in and choose the file',
          body: 'Delete the two example rows first. Only .xlsx files are accepted.',
          action: CmsButton(fileName ?? 'Choose .xlsx file', kind: BtnKind.outline, height: 44, fontSize: 14, icon: 'add', onPressed: busy ? null : _pick),
        ),
        if (fileName != null)
          Container(
            padding: const EdgeInsets.all(16),
            decoration: BoxDecoration(
              color: (_ready && errors.isEmpty ? AppColors.mint : AppColors.coral).withValues(alpha: 0.12),
              borderRadius: BorderRadius.circular(16),
              border: Border.all(color: (_ready && errors.isEmpty ? AppColors.mint : AppColors.coral).withValues(alpha: 0.5)),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                if (_ready)
                  Text(
                    widget.exam
                        ? 'Ready: "${exam!.title}" · ${exam!.sections.length} sections · ${exam!.questionCount} questions (${questions.length} new added to the question bank)'
                        : 'Ready: ${questions.length - updates} new and $updates updated question${questions.length == 1 ? '' : 's'}',
                    style: AppText.small(color: p.ink, w: FontWeight.w700),
                  ),
                if (errors.isNotEmpty) ...[
                  if (_ready) const SizedBox(height: 8),
                  Text(widget.exam || !_ready ? 'Fix these and choose the file again:' : '${errors.length} row${errors.length == 1 ? ' is' : 's are'} skipped:', style: AppText.small(color: p.ink, w: FontWeight.w700)),
                  const SizedBox(height: 6),
                  for (final e in errors.take(12)) Padding(padding: const EdgeInsets.only(bottom: 3), child: Text('• $e', style: AppText.caption(color: p.muted))),
                  if (errors.length > 12) Text('…and ${errors.length - 12} more', style: AppText.caption(color: p.muted)),
                ],
              ],
            ),
          ),
      ],
    );
  }
}

class _Step extends StatelessWidget {
  const _Step({required this.n, required this.title, required this.body, required this.action});
  final int n;
  final String title;
  final String body;
  final Widget action;

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    return Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Container(
        width: 30,
        height: 30,
        alignment: Alignment.center,
        decoration: BoxDecoration(color: AppColors.primary, borderRadius: BorderRadius.circular(15)),
        child: Text('$n', style: AppText.heading(14, color: Colors.white)),
      ),
      const SizedBox(width: 14),
      Expanded(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(title, style: AppText.heading(16, color: p.ink)),
          const SizedBox(height: 4),
          Text(body, style: AppText.small(color: p.muted)),
          const SizedBox(height: 10),
          action,
        ]),
      ),
    ]);
  }
}
