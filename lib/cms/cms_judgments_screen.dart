import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import '../core/theme/app_colors.dart';
import '../core/theme/app_text.dart';
import '../core/widgets/buttons.dart';
import '../core/widgets/surfaces.dart';
import '../core/widgets/sym.dart';
import '../data/models/discover.dart';
import '../data/models/learning.dart';
import 'cms_question_picker.dart';
import 'cms_store.dart';
import 'cms_widgets.dart';

/// Colour used for judgments across the CMS.
const _accent = AppColors.tribunal;

class JudgmentsScreen extends ConsumerWidget {
  const JudgmentsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final data = ref.watch(cmsStoreProvider);
    final store = ref.read(cmsStoreProvider.notifier);
    final featuredId = data.judgments.any((j) => j.id == data.featuredJudgmentId) ? data.featuredJudgmentId : (data.judgments.isEmpty ? '' : data.judgments.first.id);

    Future<void> edit([Judgment? j]) async {
      final r = await showDialog<({Judgment judgment, bool feature})>(
        context: context,
        builder: (_) => JudgmentEditor(questions: data.questions, subjects: data.subjects, initial: j, isFeatured: j != null && j.id == featuredId),
      );
      if (r != null) store.saveJudgment(r.judgment, feature: r.feature);
    }

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        CmsPageHeader(
          title: 'Judgments',
          icon: 'gavel',
          accent: _accent,
          count: data.judgments.length,
          subtitle: 'Landmark cases in Discover. The starred one is the "Judgment of the day" card.',
          actions: [CmsButton('Add judgment', height: 48, fontSize: 15, icon: 'add', onPressed: edit)],
        ),
        SearchableList(
          hint: 'Search title, court or citation',
          builder: (ctx, q) {
            final rows = [
              for (final j in data.judgments)
                if (q.isEmpty || '${j.title} ${j.court} ${j.citation} ${j.summary}'.toLowerCase().contains(q)) j
            ];
            if (rows.isEmpty) return const CmsEmpty('No judgments match.');
            return Column(children: [
              for (final (i, j) in rows.indexed)
                CmsRow(
                  index: i,
                  accent: j.id == featuredId ? AppColors.coinGold : _accent,
                  tags: [if (j.id == featuredId) 'Judgment of the day', j.court.replaceAll(' of India', ''), j.date, if (j.questionIds.isNotEmpty) '${j.questionIds.length} quiz Qs'],
                  title: j.title,
                  subtitle: j.summary,
                  extra: [
                    RoundIconButton('star', label: j.id == featuredId ? 'Judgment of the day' : 'Make Judgment of the day', fill: j.id == featuredId, color: j.id == featuredId ? AppColors.coinGold : ctx.p.iconMuted, onTap: () {
                      store.setFeaturedJudgment(j.id);
                      showToast(context, '"${j.title}" is now the Judgment of the day');
                    }),
                  ],
                  onEdit: () => edit(j),
                  onDelete: () async {
                    if (await confirmDelete(context, '"${j.title}"')) store.deleteJudgment(j.id);
                  },
                ),
            ]);
          },
        ),
      ],
    );
  }
}

class JudgmentEditor extends StatefulWidget {
  const JudgmentEditor({super.key, required this.questions, required this.subjects, this.initial, this.isFeatured = false});
  final List<Question> questions;
  final List<Subject> subjects;
  final Judgment? initial;
  final bool isFeatured;

  @override
  State<JudgmentEditor> createState() => _JudgmentEditorState();
}

class _JudgmentEditorState extends State<JudgmentEditor> {
  late final title = TextEditingController(text: widget.initial?.title);
  late final court = TextEditingController(text: widget.initial?.court ?? 'Supreme Court of India');
  late final date = TextEditingController(text: widget.initial?.date);
  late final bench = TextEditingController(text: widget.initial?.bench);
  late final citation = TextEditingController(text: widget.initial?.citation);
  late final outcome = TextEditingController(text: widget.initial?.outcome);
  late final summary = TextEditingController(text: widget.initial?.summary);
  late final facts = TextEditingController(text: widget.initial?.facts);
  late final issue = TextEditingController(text: widget.initial?.issue);
  late final held = TextEditingController(text: widget.initial?.held);
  late final why = TextEditingController(text: widget.initial?.whyItMatters);
  late final readSeconds = TextEditingController(text: '${widget.initial?.readSeconds ?? 60}');
  late final List<String> picked = [...?widget.initial?.questionIds];
  late bool feature = widget.isFeatured;
  String? tErr, sErr;

  void _save() {
    setState(() {
      tErr = title.text.trim().isEmpty ? 'Required' : null;
      sErr = summary.text.trim().isEmpty ? 'Required' : null;
    });
    if (tErr != null || sErr != null) return;
    final ids = picked.isEmpty ? const ['coi-3', 'coi-11'] : picked;
    Navigator.of(context).pop((
      judgment: Judgment(
        id: widget.initial?.id ?? newId('jud'),
        title: title.text.trim(),
        court: court.text.trim(),
        date: date.text.trim(),
        bench: bench.text.trim(),
        citation: citation.text.trim(),
        outcome: outcome.text.trim(),
        summary: summary.text.trim(),
        facts: facts.text.trim(),
        issue: issue.text.trim(),
        held: held.text.trim(),
        whyItMatters: why.text.trim(),
        readSeconds: (int.tryParse(readSeconds.text.trim()) ?? 60).clamp(10, 3600),
        questionIds: ids,
        quizQs: ids.length,
      ),
      feature: feature,
    ));
  }

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    return CmsFormDialog(
      title: widget.initial == null ? 'Add judgment' : 'Edit judgment',
      onSave: _save,
      children: [
        CmsField(label: 'Case title (the year is added automatically)', controller: title, hint: 'K.S. Puttaswamy (Retd.) v. Union of India', error: tErr),
        Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          CmsField(label: 'Court', controller: court),
          const SizedBox(height: 10),
          Wrap(spacing: 8, runSpacing: 8, children: [
            for (final c in const ['Supreme Court of India', 'High Court'])
              FilterPill(c, selected: court.text == c, onTap: () => setState(() => court.text = c)),
          ]),
        ]),
        Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Expanded(child: CmsField(label: 'Date', controller: date, hint: '24 Aug 2017')),
          const SizedBox(width: 12),
          Expanded(child: CmsField(label: 'Bench', controller: bench, hint: '9-judge bench')),
        ]),
        Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Expanded(child: CmsField(label: 'Citation', controller: citation, hint: '(2017) 10 SCC 1')),
          const SizedBox(width: 12),
          Expanded(child: CmsField(label: 'Outcome', controller: outcome, hint: 'Unanimous')),
        ]),
        CmsField(label: 'One-line summary (shown on the Home/Discover card)', controller: summary, lines: 2, error: sErr),
        CmsField(label: 'Facts', controller: facts, lines: 4),
        CmsField(label: 'Issue', controller: issue, lines: 2),
        CmsField(label: 'What the court held', controller: held, lines: 4),
        CmsField(label: 'Why it matters', controller: why, lines: 3),
        CmsField(label: 'Read time (seconds)', controller: readSeconds, keyboard: TextInputType.number),
        QuestionPicker(
          label: 'Quiz-me questions',
          questions: widget.questions,
          subjects: widget.subjects,
          picked: picked,
          onChanged: (v) => setState(() => picked
            ..clear()
            ..addAll(v)),
        ),
        Row(children: [
          Sym('star', size: 20, color: feature ? AppColors.coinGold : p.iconMuted, fill: feature),
          const SizedBox(width: 10),
          Expanded(child: Text('Make this the "Judgment of the day"', style: AppText.small(color: p.ink, w: FontWeight.w600))),
          Switch(value: feature, onChanged: (v) => setState(() => feature = v)),
        ]),
      ],
    );
  }
}
