import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import '../core/widgets/buttons.dart';
import '../data/models/laws.dart';
import '../data/cms_data.dart';
import 'cms_store.dart';
import 'cms_widgets.dart';

List<String> _split(String s) => [for (final e in s.split(',')) if (e.trim().isNotEmpty) e.trim()];

class LawsScreen extends ConsumerStatefulWidget {
  const LawsScreen({super.key});
  @override
  ConsumerState<LawsScreen> createState() => _LawsScreenState();
}

class _LawsScreenState extends ConsumerState<LawsScreen> {
  String? _actId;

  @override
  Widget build(BuildContext context) {
    final data = ref.watch(cmsStoreProvider);
    final store = ref.read(cmsStoreProvider.notifier);
    final act = _actId == null ? null : data.acts.where((a) => a.id == _actId).firstOrNull;
    if (act == null) return _actList(context, data, store);
    return _sectionList(context, act, store);
  }

  Widget _actList(BuildContext context, CmsData data, CmsStore store) {
    Future<void> edit([LawAct? a]) async {
      final r = await showDialog<LawAct>(context: context, builder: (_) => ActEditor(initial: a));
      if (r != null) store.saveAct(r);
    }

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        CmsPageHeader(
          title: 'Laws library',
          icon: 'balance',
          accent: CmsAccent.laws,
          count: data.acts.length,
          subtitle: '${data.acts.length} acts and ${data.sectionCount} sections in plain language.',
          actions: [CmsButton('Add act', height: 48, fontSize: 15, icon: 'add', onPressed: edit)],
        ),
        SearchableList(
          hint: 'Search acts',
          builder: (ctx, q) {
            final rows = [for (final a in data.acts) if (q.isEmpty || '${a.code} ${a.title} ${a.subtitle}'.toLowerCase().contains(q)) a];
            if (rows.isEmpty) return const CmsEmpty('No acts match.');
            return Column(children: [
              for (final (i, a) in rows.indexed)
                CmsRow(
                  index: i,
                  accent: CmsAccent.laws,
                  tags: [a.code, a.kind, '${a.year}', '${a.sections.length} sections'],
                  title: a.title,
                  subtitle: a.subtitle,
                  onTap: () => setState(() => _actId = a.id),
                  onEdit: () => edit(a),
                  onDelete: () async {
                    if (await confirmDelete(context, '${a.title} and its ${a.sections.length} sections')) store.deleteAct(a.id);
                  },
                ),
            ]);
          },
        ),
      ],
    );
  }

  Widget _sectionList(BuildContext context, LawAct act, CmsStore store) {
    Future<void> edit([LawSection? s]) async {
      final r = await showDialog<LawSection>(context: context, builder: (_) => SectionEditor(actId: act.id, initial: s));
      if (r != null) store.saveSection(act.id, r);
    }

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Padding(
          padding: const EdgeInsets.only(bottom: 8),
          child: TextLink('← All acts', onTap: () => setState(() => _actId = null)),
        ),
        CmsPageHeader(
          title: '${act.code} · ${act.title}',
          icon: 'gavel',
          accent: CmsAccent.laws,
          count: act.sections.length,
          subtitle: '${act.sections.length} sections · ${act.kind}, ${act.year}${act.replaces.isEmpty ? '' : ' · replaces ${act.replaces}'}',
          actions: [CmsButton('Add section', height: 48, fontSize: 15, icon: 'add', onPressed: edit)],
        ),
        SearchableList(
          hint: 'Search sections',
          builder: (ctx, q) {
            final rows = [
              for (final s in act.sections)
                if (q.isEmpty || '${s.number} ${s.title} ${s.plain} ${s.part} ${s.keywords.join(' ')}'.toLowerCase().contains(q)) s
            ];
            if (rows.isEmpty) return const CmsEmpty('No sections match.');
            return Column(children: [
              for (final (i, s) in rows.indexed)
                CmsRow(
                  index: i,
                  accent: CmsAccent.laws,
                  tags: [s.number, s.part],
                  title: s.title,
                  subtitle: s.plain,
                  onEdit: () => edit(s),
                  onDelete: () async {
                    if (await confirmDelete(context, 'Section ${s.number}')) store.deleteSection(act.id, s.id);
                  },
                ),
            ]);
          },
        ),
      ],
    );
  }
}

class ActEditor extends StatefulWidget {
  const ActEditor({super.key, this.initial});
  final LawAct? initial;
  @override
  State<ActEditor> createState() => _ActEditorState();
}

class _ActEditorState extends State<ActEditor> {
  late final code = TextEditingController(text: widget.initial?.code);
  late final title = TextEditingController(text: widget.initial?.title);
  late final subtitle = TextEditingController(text: widget.initial?.subtitle);
  late final year = TextEditingController(text: widget.initial?.year.toString());
  late final replaces = TextEditingController(text: widget.initial?.replaces);
  late String kind = widget.initial?.kind ?? 'Act';
  String? cErr, tErr, yErr;

  void _save() {
    final y = int.tryParse(year.text.trim());
    setState(() {
      cErr = code.text.trim().isEmpty ? 'Required' : null;
      tErr = title.text.trim().isEmpty ? 'Required' : null;
      yErr = y == null ? 'Enter a year' : null;
    });
    if (cErr != null || tErr != null || yErr != null) return;
    final a = widget.initial;
    Navigator.of(context).pop(LawAct(
      id: a?.id ?? newId('act'),
      code: code.text.trim().toUpperCase(),
      title: title.text.trim(),
      subtitle: subtitle.text.trim(),
      year: y!,
      replaces: replaces.text.trim(),
      kind: kind,
      sections: a?.sections ?? const [],
    ));
  }

  @override
  Widget build(BuildContext context) => CmsFormDialog(
        title: widget.initial == null ? 'Add act' : 'Edit act',
        onSave: _save,
        children: [
          CmsField(label: 'Short code', controller: code, hint: 'BNS', error: cErr),
          CmsField(label: 'Title', controller: title, hint: 'Bharatiya Nyaya Sanhita', error: tErr),
          CmsField(label: 'Subtitle', controller: subtitle),
          CmsField(label: 'Year', controller: year, keyboard: TextInputType.number, error: yErr),
          CmsField(label: 'Replaces (optional)', controller: replaces, hint: 'Indian Penal Code, 1860'),
          CmsChoice<String>(label: 'Kind', options: const {'Act': 'Act', 'Constitution': 'Constitution', 'Code': 'Code'}, value: kind, onChanged: (v) => setState(() => kind = v)),
        ],
      );
}

class SectionEditor extends StatefulWidget {
  const SectionEditor({super.key, required this.actId, this.initial});
  final String actId;
  final LawSection? initial;
  @override
  State<SectionEditor> createState() => _SectionEditorState();
}

class _SectionEditorState extends State<SectionEditor> {
  late final number = TextEditingController(text: widget.initial?.number);
  late final title = TextEditingController(text: widget.initial?.title);
  late final plain = TextEditingController(text: widget.initial?.plain);
  late final part = TextEditingController(text: widget.initial?.part);
  late final text = TextEditingController(text: widget.initial?.text);
  late final oldRef = TextEditingController(text: widget.initial?.oldRef);
  late final example = TextEditingController(text: widget.initial?.example);
  late final keywords = TextEditingController(text: widget.initial?.keywords.join(', '));
  String? nErr, tErr, pErr;

  void _save() {
    setState(() {
      nErr = number.text.trim().isEmpty ? 'Required' : null;
      tErr = title.text.trim().isEmpty ? 'Required' : null;
      pErr = plain.text.trim().isEmpty ? 'Required' : null;
    });
    if (nErr != null || tErr != null || pErr != null) return;
    Navigator.of(context).pop(LawSection(
      id: widget.initial?.id ?? '${widget.actId}-${number.text.trim()}',
      number: number.text.trim(),
      title: title.text.trim(),
      plain: plain.text.trim(),
      part: part.text.trim(),
      text: text.text.trim(),
      oldRef: oldRef.text.trim(),
      example: example.text.trim(),
      keywords: _split(keywords.text),
    ));
  }

  @override
  Widget build(BuildContext context) => CmsFormDialog(
        title: widget.initial == null ? 'Add section' : 'Edit section',
        onSave: _save,
        children: [
          CmsField(label: 'Section / Article number', controller: number, hint: '103', error: nErr),
          CmsField(label: 'Heading', controller: title, error: tErr),
          CmsField(label: 'Plain-language explanation', controller: plain, lines: 3, error: pErr),
          CmsField(label: 'Part / Chapter', controller: part, hint: 'Chapter VI · Offences affecting the human body'),
          CmsField(label: 'Statutory wording (abridged)', controller: text, lines: 3),
          CmsField(label: 'Old reference', controller: oldRef, hint: 'IPC 302'),
          CmsField(label: 'Example', controller: example, lines: 2),
          CmsField(label: 'Keywords (comma separated)', controller: keywords),
        ],
      );
}
