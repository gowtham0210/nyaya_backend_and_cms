import 'package:material_ui/material_ui.dart';

import '../core/theme/app_colors.dart';
import '../core/theme/app_text.dart';
import '../core/widgets/buttons.dart';
import '../core/widgets/pressable.dart';
import '../core/widgets/surfaces.dart';
import '../core/widgets/sym.dart';
import '../data/models/learning.dart';
import 'cms_widgets.dart';

/// Ordered multi-select over the question bank: chosen questions on top,
/// a search box and add-buttons below.
class QuestionPicker extends StatefulWidget {
  const QuestionPicker({super.key, required this.questions, required this.subjects, required this.picked, required this.onChanged, this.error, this.label = 'Questions', this.onCreate, this.onEdit});

  final List<Question> questions;
  final List<Subject> subjects;
  final List<String> picked;
  final ValueChanged<List<String>> onChanged;
  final String? error;
  final String label;

  /// When set, questions are shown in full (options, answer, explanation) with
  /// buttons to write a new question or edit one in place.
  final Future<Question?> Function()? onCreate;
  final Future<Question?> Function(Question)? onEdit;

  @override
  State<QuestionPicker> createState() => _QuestionPickerState();
}

class _QuestionPickerState extends State<QuestionPicker> {
  final _search = TextEditingController();
  String _q = '';

  Map<String, Question> get _byId => {for (final x in widget.questions) x.id: x};
  late final Map<String, String> _code = {for (final s in widget.subjects) s.id: s.code};

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  Widget _chip(Question x) {
    final c = CmsAccent.subject(x.subjectId);
    return TagChip(_code[x.subjectId] ?? '', bg: c.withValues(alpha: 0.18), fg: CmsAccent.on(c), size: 11);
  }

  Widget _fullCard(BuildContext context, int i, Question x) {
    final p = context.p;
    return Container(
      margin: const EdgeInsets.only(bottom: 10),
      padding: const EdgeInsets.fromLTRB(14, 12, 6, 12),
      decoration: BoxDecoration(color: p.primaryTintLight, borderRadius: BorderRadius.circular(14), border: Border.all(color: p.border)),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Text('Q${i + 1}', style: AppText.small(color: p.primary, w: FontWeight.w800)),
          const SizedBox(width: 8),
          _chip(x),
          if (x.topic.isNotEmpty) ...[const SizedBox(width: 8), Flexible(child: Text(x.topic, overflow: TextOverflow.ellipsis, style: AppText.caption(color: p.muted)))],
          const Spacer(),
          RoundIconButton('edit', size: 20, label: 'Edit question', onTap: () async {
            final q = await widget.onEdit!(x);
            if (q != null) setState(() {});
          }),
          RoundIconButton('close', size: 20, label: 'Remove from this section', onTap: () => widget.onChanged([...widget.picked]..remove(x.id))),
        ]),
        const SizedBox(height: 6),
        Padding(padding: const EdgeInsets.only(right: 8), child: Text(x.stem, style: AppText.small(color: p.ink, w: FontWeight.w700))),
        const SizedBox(height: 8),
        for (final (k, o) in x.options.indexed)
          Padding(
            padding: const EdgeInsets.only(bottom: 3, right: 8),
            child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Sym(k == x.answer ? 'check' : 'radio_button_unchecked', size: 16, color: k == x.answer ? AppColors.mint : p.iconMuted),
              const SizedBox(width: 6),
              Expanded(child: Text('${'ABCD'[k]}. $o', style: AppText.caption(color: k == x.answer ? p.ink : p.muted, w: k == x.answer ? FontWeight.w700 : FontWeight.w500))),
            ]),
          ),
        if (x.explanation.isNotEmpty)
          Padding(padding: const EdgeInsets.only(top: 4, right: 8), child: Text('Explanation: ${x.explanation}', style: AppText.caption(color: p.muted))),
      ]),
    );
  }

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    final picked = widget.picked;
    final results = [
      for (final x in widget.questions)
        if (!picked.contains(x.id) && (_q.isEmpty || '${x.stem} ${x.topic}'.toLowerCase().contains(_q))) x
    ].take(8).toList();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text('${widget.label} · ${picked.length} selected', style: AppText.small(color: p.ink, w: FontWeight.w600)),
        const SizedBox(height: 8),
        for (final (i, id) in picked.indexed)
          if (widget.onEdit != null && _byId[id] != null)
            _fullCard(context, i, _byId[id]!)
          else
          Container(
            margin: const EdgeInsets.only(bottom: 6),
            padding: const EdgeInsets.fromLTRB(12, 6, 0, 6),
            decoration: BoxDecoration(color: p.primaryTintLight, borderRadius: BorderRadius.circular(12)),
            child: Row(children: [
              SizedBox(width: 22, child: Text('${i + 1}', style: AppText.caption(color: p.muted, w: FontWeight.w800))),
              if (_byId[id] != null) _chip(_byId[id]!),
              const SizedBox(width: 8),
              Expanded(child: Text(_byId[id]?.stem ?? '$id (missing)', maxLines: 1, overflow: TextOverflow.ellipsis, style: AppText.small(color: p.ink))),
              RoundIconButton('close', size: 20, label: 'Remove', onTap: () => widget.onChanged([...picked]..remove(id))),
            ]),
          ),
        if (widget.error != null) Padding(padding: const EdgeInsets.only(bottom: 6), child: Text(widget.error!, style: AppText.caption(color: AppColors.wrongText))),
        const SizedBox(height: 6),
        if (widget.onCreate != null) ...[
          CmsButton('Write a new question here', kind: BtnKind.tint, height: 44, fontSize: 14, icon: 'add', onPressed: () async {
            final q = await widget.onCreate!();
            if (q != null) widget.onChanged([...picked, q.id]);
          }),
          const SizedBox(height: 12),
        ],
        CmsSearch(controller: _search, hint: 'Search the question bank to add', onChanged: (v) => setState(() => _q = v.trim().toLowerCase())),
        const SizedBox(height: 8),
        for (final x in results)
          Pressable(
            onTap: () => widget.onChanged([...picked, x.id]),
            child: Container(
              margin: const EdgeInsets.only(bottom: 6),
              padding: const EdgeInsets.fromLTRB(12, 10, 12, 10),
              decoration: BoxDecoration(border: Border.all(color: p.border), borderRadius: BorderRadius.circular(12)),
              child: Row(children: [
                Sym('add_circle', size: 20, color: p.primary),
                const SizedBox(width: 10),
                _chip(x),
                const SizedBox(width: 8),
                Expanded(child: Text(x.stem, maxLines: 1, overflow: TextOverflow.ellipsis, style: AppText.small(color: p.ink))),
              ]),
            ),
          ),
        if (results.isEmpty) Text('No more matches.', style: AppText.small(color: p.muted)),
      ],
    );
  }
}
