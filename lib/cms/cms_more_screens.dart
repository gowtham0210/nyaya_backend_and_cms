import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:intl/intl.dart';
import 'package:material_ui/material_ui.dart';

import '../core/theme/app_colors.dart';
import '../core/theme/app_text.dart';
import '../core/widgets/buttons.dart';
import '../core/widgets/surfaces.dart';
import '../data/models/arena.dart';
import '../data/models/discover.dart';
import '../data/models/exam.dart';
import '../data/models/learning.dart';
import '../data/remote/cms_remote.dart';
import 'cms_bulk_dialog.dart';
import 'cms_content_screens.dart' show QuestionEditor;
import 'cms_question_picker.dart';
import 'cms_store.dart';
import 'cms_widgets.dart';

List<String> _split(String s) => [for (final e in s.split(',')) if (e.trim().isNotEmpty) e.trim()];

// ───────────────────────────── Updates (High Court, news, articles) ─────────────────────────────

Color _kindColor(FeedKind k) => switch (k) {
      FeedKind.highCourt => AppColors.mint,
      FeedKind.supremeCourt => AppColors.primary,
      FeedKind.news => AppColors.coral,
      FeedKind.article => AppColors.constitutionBench,
      FeedKind.bill => AppColors.coinGold,
    };

class UpdatesScreen extends ConsumerStatefulWidget {
  const UpdatesScreen({super.key});
  @override
  ConsumerState<UpdatesScreen> createState() => _UpdatesScreenState();
}

class _UpdatesScreenState extends ConsumerState<UpdatesScreen> {
  FeedKind? _kind;

  @override
  Widget build(BuildContext context) {
    final data = ref.watch(cmsStoreProvider);
    final store = ref.read(cmsStoreProvider.notifier);
    Future<void> edit([FeedItem? f]) async {
      final r = await showDialog<FeedItem>(context: context, builder: (_) => FeedEditor(initial: f));
      if (r != null) store.saveFeedItem(r);
    }

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        CmsPageHeader(
          title: 'Updates',
          icon: 'newspaper',
          accent: AppColors.mint,
          count: data.feed.length,
          subtitle: 'High Court and Supreme Court updates, legal news, articles and law & policy. Items with a court appear in "Latest High Court updates" on Home.',
          actions: [CmsButton('Add update', height: 48, fontSize: 15, icon: 'add', onPressed: edit)],
        ),
        SearchableList(
          hint: 'Search title, court or tag',
          filters: (ctx, refresh) => SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            child: Row(children: [
              FilterPill('All', selected: _kind == null, onTap: () => setState(() => _kind = null)),
              for (final k in FeedKind.values) ...[const SizedBox(width: 8), FilterPill(k.label, selected: _kind == k, onTap: () => setState(() => _kind = k))],
            ]),
          ),
          builder: (ctx, q) {
            final rows = [
              for (final f in data.feed)
                if ((_kind == null || f.kind == _kind) && (q.isEmpty || '${f.title} ${f.summary} ${f.court} ${f.tags.join(' ')}'.toLowerCase().contains(q))) f
            ];
            if (rows.isEmpty) return const CmsEmpty('No updates match.');
            return Column(children: [
              for (final (i, f) in rows.indexed)
                CmsRow(
                  index: i,
                  accent: _kindColor(f.kind),
                  tags: [f.kind.label, f.court, f.date, '${f.readMin} min'],
                  title: f.title,
                  subtitle: f.summary,
                  onEdit: () => edit(f),
                  onDelete: () async {
                    if (await confirmDelete(context, '"${f.title}"')) store.deleteFeedItem(f.id);
                  },
                ),
            ]);
          },
        ),
      ],
    );
  }
}

class FeedEditor extends StatefulWidget {
  const FeedEditor({super.key, this.initial});
  final FeedItem? initial;
  @override
  State<FeedEditor> createState() => _FeedEditorState();
}

class _FeedEditorState extends State<FeedEditor> {
  late FeedKind kind = widget.initial?.kind ?? FeedKind.highCourt;
  late final title = TextEditingController(text: widget.initial?.title);
  late final summary = TextEditingController(text: widget.initial?.summary);
  late final body = TextEditingController(text: widget.initial?.body.join('\n\n'));
  late final court = TextEditingController(text: widget.initial?.court);
  late final date = TextEditingController(text: widget.initial?.date ?? DateFormat('d MMM yyyy').format(DateTime.now()));
  late final readMin = TextEditingController(text: '${widget.initial?.readMin ?? 3}');
  late final source = TextEditingController(text: widget.initial?.source);
  late final tags = TextEditingController(text: widget.initial?.tags.join(', '));
  late final takeaway = TextEditingController(text: widget.initial?.takeaway);
  String? tErr, sErr;

  bool get _courtKind => kind == FeedKind.highCourt || kind == FeedKind.supremeCourt;

  void _save() {
    setState(() {
      tErr = title.text.trim().isEmpty ? 'Required' : null;
      sErr = summary.text.trim().isEmpty ? 'Required' : null;
    });
    if (tErr != null || sErr != null) return;
    Navigator.of(context).pop(FeedItem(
      id: widget.initial?.id ?? newId('feed'),
      kind: kind,
      title: title.text.trim(),
      summary: summary.text.trim(),
      body: [for (final para in body.text.split(RegExp(r'\n\s*\n'))) if (para.trim().isNotEmpty) para.trim()],
      date: date.text.trim(),
      readMin: (int.tryParse(readMin.text.trim()) ?? 3).clamp(1, 60),
      source: source.text.trim(),
      court: _courtKind ? court.text.trim() : '',
      tags: _split(tags.text),
      takeaway: takeaway.text.trim(),
    ));
  }

  @override
  Widget build(BuildContext context) => CmsFormDialog(
        title: widget.initial == null ? 'Add update' : 'Edit update',
        onSave: _save,
        children: [
          CmsChoice<FeedKind>(label: 'Type', options: {for (final k in FeedKind.values) k: k.label}, value: kind, onChanged: (v) => setState(() => kind = v)),
          CmsField(label: 'Headline', controller: title, error: tErr),
          CmsField(label: 'Short summary', controller: summary, lines: 2, error: sErr),
          if (_courtKind) CmsField(label: 'Court (shown on the Home carousel)', controller: court, hint: 'Delhi High Court'),
          CmsField(label: 'Full text (separate paragraphs with a blank line)', controller: body, lines: 6),
          CmsField(label: 'Key takeaway', controller: takeaway, lines: 2),
          Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Expanded(child: CmsField(label: 'Date shown', controller: date, hint: '2 Dec 2026')),
            const SizedBox(width: 12),
            Expanded(child: CmsField(label: 'Read time (min)', controller: readMin, keyboard: TextInputType.number)),
          ]),
          CmsField(label: 'Source', controller: source, hint: 'Delhi High Court order'),
          CmsField(label: 'Tags (comma separated)', controller: tags, hint: 'bail, BNSS'),
        ],
      );
}

// ───────────────────────────── Mock tests ─────────────────────────────

class ExamsScreen extends ConsumerStatefulWidget {
  const ExamsScreen({super.key});
  @override
  ConsumerState<ExamsScreen> createState() => _ExamsScreenState();
}

class _ExamsScreenState extends ConsumerState<ExamsScreen> {
  ExamKind? _kind;

  @override
  Widget build(BuildContext context) {
    final data = ref.watch(cmsStoreProvider);
    final store = ref.read(cmsStoreProvider.notifier);
    Future<void> edit([MockExam? e]) async {
      final r = await showDialog<BulkExam>(context: context, builder: (_) => ExamEditor(questions: data.questions, subjects: data.subjects, initial: e));
      if (r != null) store.importExam(r.exam, r.questions);
    }

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        CmsPageHeader(
          title: 'Mock tests',
          icon: 'assignment',
          accent: AppColors.primary,
          count: data.exams.length,
          subtitle: 'Full-length CLAT, AIBE and Judiciary papers: sections, questions, timing and marking.',
          actions: [
            CmsButton('Bulk upload', kind: BtnKind.tint, height: 48, fontSize: 15, icon: 'download', onPressed: () async {
              final r = await showDialog<BulkExam>(context: context, builder: (_) => BulkUploadDialog.exam(subjects: data.subjects, bank: data.questions));
              if (r != null) {
                store.importExam(r.exam, r.questions);
                if (context.mounted) showToast(context, '"${r.exam.title}" imported with ${r.exam.questionCount} questions');
              }
            }),
            CmsButton('Add mock test', height: 48, fontSize: 15, icon: 'add', onPressed: edit),
          ],
        ),
        SearchableList(
          hint: 'Search mock tests',
          filters: (ctx, refresh) => SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            child: Row(children: [
              FilterPill('All', selected: _kind == null, onTap: () => setState(() => _kind = null)),
              for (final k in ExamKind.values) ...[const SizedBox(width: 8), FilterPill(k.label, selected: _kind == k, onTap: () => setState(() => _kind = k))],
            ]),
          ),
          builder: (ctx, q) {
            final rows = [
              for (final e in data.exams)
                if ((_kind == null || e.kind == _kind) && (q.isEmpty || '${e.title} ${e.subtitle}'.toLowerCase().contains(q))) e
            ];
            if (rows.isEmpty) return const CmsEmpty('No mock tests match.');
            return Column(children: [
              for (final (i, e) in rows.indexed)
                CmsRow(
                  index: i,
                  accent: switch (e.kind) { ExamKind.clat => AppColors.primary, ExamKind.aibe => AppColors.coral, ExamKind.judiciary => AppColors.mint },
                  tags: [e.kind.label, if (e.pastPaper) 'Past paper', e.freeToAttempt ? 'Free' : 'Pro', '${e.durationMin} min'],
                  title: e.title,
                  subtitle: '${e.questionCount} questions · ${e.sections.length} sections · +${e.correctMarks} / −${e.negativeMarks} marking · ${e.subtitle}',
                  onEdit: () => edit(e),
                  onDelete: () async {
                    if (await confirmDelete(context, '"${e.title}"')) store.deleteExam(e.id);
                  },
                ),
            ]);
          },
        ),
      ],
    );
  }
}

class _Sec {
  _Sec(String name, this.ids) : name = TextEditingController(text: name);
  final TextEditingController name;
  List<String> ids;
}

class ExamEditor extends StatefulWidget {
  const ExamEditor({super.key, required this.questions, required this.subjects, this.initial});
  final List<Question> questions;
  final List<Subject> subjects;
  final MockExam? initial;
  @override
  State<ExamEditor> createState() => _ExamEditorState();
}

class _ExamEditorState extends State<ExamEditor> {
  late ExamKind kind = widget.initial?.kind ?? ExamKind.clat;
  late final title = TextEditingController(text: widget.initial?.title);
  late final subtitle = TextEditingController(text: widget.initial?.subtitle);
  late final duration = TextEditingController(text: '${widget.initial?.durationMin ?? 60}');
  late final correct = TextEditingController(text: '${widget.initial?.correctMarks ?? 1}');
  late final negative = TextEditingController(text: '${widget.initial?.negativeMarks ?? 0.25}');
  late final participants = TextEditingController(text: '${widget.initial?.participants ?? 0}');
  late final instructions = TextEditingController(text: widget.initial?.instructions.join('\n'));
  late bool free = widget.initial?.freeToAttempt ?? true;
  late bool past = widget.initial?.pastPaper ?? false;
  late final List<Question> bank = [...widget.questions];
  final Set<String> touched = {};
  late final List<_Sec> sections = [for (final s in widget.initial?.sections ?? const <ExamSection>[]) _Sec(s.name, [...s.questionIds])];
  String? tErr, sErr;

  @override
  void initState() {
    super.initState();
    if (sections.isEmpty) sections.add(_Sec('Section 1', []));
  }

  void _save() {
    final secs = [
      for (final (i, s) in sections.indexed)
        if (s.ids.isNotEmpty) ExamSection(s.name.text.trim().isEmpty ? 'Section ${i + 1}' : s.name.text.trim(), s.ids)
    ];
    setState(() {
      tErr = title.text.trim().isEmpty ? 'Required' : null;
      sErr = secs.isEmpty ? 'Add at least one question to a section' : null;
    });
    if (tErr != null || sErr != null) return;
    final exam = MockExam(
      id: widget.initial?.id ?? newId('exam'),
      kind: kind,
      title: title.text.trim(),
      subtitle: subtitle.text.trim(),
      durationMin: (int.tryParse(duration.text.trim()) ?? 60).clamp(1, 600),
      sections: secs,
      instructions: [for (final l in instructions.text.split('\n')) if (l.trim().isNotEmpty) l.trim()],
      correctMarks: double.tryParse(correct.text.trim()) ?? 1,
      negativeMarks: double.tryParse(negative.text.trim()) ?? 0,
      freeToAttempt: free,
      pastPaper: past,
      participants: int.tryParse(participants.text.trim()) ?? 0,
    );
    Navigator.of(context).pop((exam: exam, questions: [for (final q in bank) if (touched.contains(q.id)) q]));
  }

  Future<Question?> _create() async {
    final q = await showDialog<Question>(context: context, builder: (_) => QuestionEditor(subjects: widget.subjects));
    if (q != null) {
      setState(() {
      bank.add(q);
      touched.add(q.id);
      });
    }
    return q;
  }

  Future<Question?> _edit(Question old) async {
    final q = await showDialog<Question>(context: context, builder: (_) => QuestionEditor(subjects: widget.subjects, initial: old));
    if (q != null) {
      setState(() {
      bank[bank.indexWhere((x) => x.id == old.id)] = q;
      touched.add(q.id);
      });
    }
    return q;
  }

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    return CmsFormDialog(
      title: widget.initial == null ? 'Add mock test' : 'Edit mock test',
      onSave: _save,
      children: [
        CmsChoice<ExamKind>(label: 'Exam', options: {for (final k in ExamKind.values) k: k.long}, value: kind, onChanged: (v) => setState(() => kind = v)),
        CmsField(label: 'Title', controller: title, hint: 'CLAT Full Mock 4', error: tErr),
        CmsField(label: 'Subtitle', controller: subtitle, hint: '120 questions · 2 hours'),
        Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Expanded(child: CmsField(label: 'Duration (min)', controller: duration, keyboard: TextInputType.number)),
          const SizedBox(width: 12),
          Expanded(child: CmsField(label: 'Marks per correct', controller: correct, keyboard: TextInputType.number)),
          const SizedBox(width: 12),
          Expanded(child: CmsField(label: 'Negative marks', controller: negative, keyboard: TextInputType.number)),
        ]),
        Row(children: [
          Expanded(child: _Toggle(label: 'Free to attempt', value: free, onChanged: (v) => setState(() => free = v))),
          const SizedBox(width: 12),
          Expanded(child: _Toggle(label: 'Past paper', value: past, onChanged: (v) => setState(() => past = v))),
        ]),
        CmsField(label: 'Students who attempted (display only)', controller: participants, keyboard: TextInputType.number),
        CmsField(label: 'Instructions (one per line)', controller: instructions, lines: 4),
        Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text('Sections and questions', style: AppText.small(color: p.ink, w: FontWeight.w700)),
            const SizedBox(height: 4),
            Text('A mock test is made of sections (e.g. Legal Reasoning). Inside each section, write new questions (question, options, correct answer, explanation) or add ones already in the question bank.', style: AppText.caption(color: p.muted)),
            const SizedBox(height: 12),
            for (final (i, s) in sections.indexed)
              Container(
                key: ObjectKey(s),
                margin: const EdgeInsets.only(bottom: 14),
                padding: const EdgeInsets.all(14),
                decoration: BoxDecoration(border: Border.all(color: p.border, width: 1.5), borderRadius: BorderRadius.circular(16)),
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Row(children: [
                    Expanded(child: CmsField(label: 'Section ${i + 1} name', controller: s.name, hint: 'Legal Reasoning')),
                    if (sections.length > 1) RoundIconButton('delete', label: 'Remove section', color: AppColors.wrongText, onTap: () => setState(() => sections.removeAt(i))),
                  ]),
                  const SizedBox(height: 12),
                  QuestionPicker(questions: bank, subjects: widget.subjects, picked: s.ids, onChanged: (v) => setState(() => s.ids = v), onCreate: _create, onEdit: _edit),
                ]),
              ),
            if (sErr != null) Padding(padding: const EdgeInsets.only(bottom: 8), child: Text(sErr!, style: AppText.caption(color: AppColors.wrongText))),
            TextLink('Add section', onTap: () => setState(() => sections.add(_Sec('Section ${sections.length + 1}', [])))),
          ],
        ),
      ],
    );
  }
}

class _Toggle extends StatelessWidget {
  const _Toggle({required this.label, required this.value, required this.onChanged});
  final String label;
  final bool value;
  final ValueChanged<bool> onChanged;

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    return Container(
      padding: const EdgeInsets.fromLTRB(14, 4, 6, 4),
      decoration: BoxDecoration(border: Border.all(color: p.border, width: 1.5), borderRadius: BorderRadius.circular(14)),
      child: Row(children: [Expanded(child: Text(label, style: AppText.small(color: p.ink, w: FontWeight.w600))), Switch(value: value, onChanged: onChanged)]),
    );
  }
}

// ───────────────────────────── Battle opponents ─────────────────────────────

class OpponentsScreen extends ConsumerWidget {
  const OpponentsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final data = ref.watch(cmsStoreProvider);
    final store = ref.read(cmsStoreProvider.notifier);
    Future<void> edit([Opponent? o]) async {
      final r = await showDialog<Opponent>(context: context, builder: (_) => OpponentEditor(initial: o));
      if (r != null) store.saveOpponent(r, replacing: o);
    }

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        CmsPageHeader(
          title: 'Battle opponents',
          icon: 'swords',
          accent: AppColors.coral,
          count: data.opponents.length,
          subtitle: 'Rivals shown in the Arena "1v1 battle". Matchmaking picks one at random, so keep at least one.',
          actions: [CmsButton('Add opponent', height: 48, fontSize: 15, icon: 'add', onPressed: edit)],
        ),
        SearchableList(
          hint: 'Search by name or city',
          builder: (ctx, q) {
            final rows = [for (final o in data.opponents) if (q.isEmpty || '${o.name} ${o.city}'.toLowerCase().contains(q))o];
            if (rows.isEmpty) return const CmsEmpty('No opponents match.');
            return Column(children: [
              for (final (i, o) in rows.indexed)
                CmsRow(
                  index: i,
                  accent: AppColors.coral,
                  tags: [o.city, '${o.xp} XP', '${o.won}W · ${o.lost}L'],
                  title: o.name,
                  onEdit: () => edit(o),
                  onDelete: () async {
                    if (data.opponents.length <= 1) {
                      showToast(context, 'Keep at least one opponent');
                      return;
                    }
                    if (await confirmDelete(context, o.name)) store.deleteOpponent(o);
                  },
                ),
            ]);
          },
        ),
      ],
    );
  }
}

class OpponentEditor extends StatefulWidget {
  const OpponentEditor({super.key, this.initial});
  final Opponent? initial;
  @override
  State<OpponentEditor> createState() => _OpponentEditorState();
}

class _OpponentEditorState extends State<OpponentEditor> {
  late final name = TextEditingController(text: widget.initial?.name);
  late final city = TextEditingController(text: widget.initial?.city);
  late final xp = TextEditingController(text: '${widget.initial?.xp ?? 1000}');
  late final won = TextEditingController(text: '${widget.initial?.won ?? 0}');
  late final lost = TextEditingController(text: '${widget.initial?.lost ?? 0}');
  String? nErr;

  void _save() {
    setState(() => nErr = name.text.trim().isEmpty ? 'Required' : null);
    if (nErr != null) return;
    Navigator.of(context).pop(Opponent(
      name: name.text.trim(),
      city: city.text.trim(),
      xp: int.tryParse(xp.text.trim()) ?? 0,
      won: int.tryParse(won.text.trim()) ?? 0,
      lost: int.tryParse(lost.text.trim()) ?? 0,
    ));
  }

  @override
  Widget build(BuildContext context) => CmsFormDialog(
        title: widget.initial == null ? 'Add opponent' : 'Edit opponent',
        onSave: _save,
        children: [
          CmsField(label: 'Name', controller: name, error: nErr),
          CmsField(label: 'City', controller: city),
          Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Expanded(child: CmsField(label: 'XP', controller: xp, keyboard: TextInputType.number)),
            const SizedBox(width: 12),
            Expanded(child: CmsField(label: 'Won', controller: won, keyboard: TextInputType.number)),
            const SizedBox(width: 12),
            Expanded(child: CmsField(label: 'Lost', controller: lost, keyboard: TextInputType.number)),
          ]),
        ],
      );
}

// ───────────────────────────── Weekly league ─────────────────────────────

class LeagueScreen extends ConsumerWidget {
  const LeagueScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final data = ref.watch(cmsStoreProvider);
    final store = ref.read(cmsStoreProvider.notifier);
    Future<void> edit([LeagueEntry? e]) async {
      final r = await showDialog<LeagueEntry>(context: context, builder: (_) => LeagueEditor(initial: e));
      if (r != null) store.saveLeagueEntry(r, replacing: e);
    }

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        CmsPageHeader(
          title: 'Weekly league',
          icon: 'trophy',
          accent: AppColors.coinGold,
          count: data.league.length,
          subtitle: 'Other learners on the Arena leaderboard. The learner is slotted in by their own XP, so they are not listed here.',
          actions: [CmsButton('Add player', height: 48, fontSize: 15, icon: 'add', onPressed: edit)],
        ),
        SearchableList(
          hint: 'Search by name or city',
          builder: (ctx, q) {
            final rows = [for (final e in data.league) if (q.isEmpty || '${e.name} ${e.city}'.toLowerCase().contains(q)) e];
            if (rows.isEmpty) return const CmsEmpty('No players match.');
            return Column(children: [
              for (final (i, e) in rows.indexed)
                CmsRow(
                  index: i,
                  accent: AppColors.coinGold,
                  tags: [e.city, '${e.xp} XP this week'],
                  title: e.name,
                  onEdit: () => edit(e),
                  onDelete: () async {
                    if (await confirmDelete(context, e.name)) store.deleteLeagueEntry(e);
                  },
                ),
            ]);
          },
        ),
      ],
    );
  }
}

class LeagueEditor extends StatefulWidget {
  const LeagueEditor({super.key, this.initial});
  final LeagueEntry? initial;
  @override
  State<LeagueEditor> createState() => _LeagueEditorState();
}

class _LeagueEditorState extends State<LeagueEditor> {
  late final name = TextEditingController(text: widget.initial?.name);
  late final city = TextEditingController(text: widget.initial?.city);
  late final xp = TextEditingController(text: '${widget.initial?.xp ?? 1000}');
  String? nErr;

  @override
  Widget build(BuildContext context) => CmsFormDialog(
        title: widget.initial == null ? 'Add player' : 'Edit player',
        onSave: () {
          setState(() => nErr = name.text.trim().isEmpty ? 'Required' : null);
          if (nErr != null) return;
          Navigator.of(context).pop(LeagueEntry(rank: 0, name: name.text.trim(), city: city.text.trim(), xp: int.tryParse(xp.text.trim()) ?? 0));
        },
        children: [
          CmsField(label: 'Name', controller: name, hint: 'Ishita R.', error: nErr),
          CmsField(label: 'City', controller: city),
          CmsField(label: 'Weekly XP', controller: xp, keyboard: TextInputType.number),
        ],
      );
}

// ───────────────────────────── Learners (registered users) ─────────────────────────────

class LearnersScreen extends StatefulWidget {
  const LearnersScreen({super.key});
  @override
  State<LearnersScreen> createState() => _LearnersScreenState();
}

class _LearnersScreenState extends State<LearnersScreen> {
  static const _remote = CmsRemote();
  List<Map<String, dynamic>>? users;
  bool failed = false;
  Timer? _t;
  String _goal = '';

  @override
  void initState() {
    super.initState();
    _load();
    _t = Timer.periodic(const Duration(seconds: 8), (_) => _load());
  }

  @override
  void dispose() {
    _t?.cancel();
    super.dispose();
  }

  Future<void> _load() async {
    final r = await _remote.fetchUsers();
    if (!mounted) return;
    setState(() {
      failed = r == null;
      if (r != null) users = r..sort((a, b) => '${b['lastSeen']}'.compareTo('${a['lastSeen']}'));
    });
  }

  static String _ago(String? iso) {
    final t = DateTime.tryParse(iso ?? '');
    if (t == null) return '';
    final d = DateTime.now().toUtc().difference(t);
    if (d.inMinutes < 1) return 'just now';
    if (d.inHours < 1) return '${d.inMinutes} min ago';
    if (d.inDays < 1) return '${d.inHours} h ago';
    return '${d.inDays} d ago';
  }

  static String _date(String? iso) {
    final t = DateTime.tryParse(iso ?? '')?.toLocal();
    return t == null ? '' : DateFormat('d MMM yyyy, h:mm a').format(t);
  }

  Future<void> _open(Map<String, dynamic> u) async {
    final remove = await showDialog<bool>(context: context, builder: (_) => LearnerDetail(user: u, date: _date));
    if (remove == true) await _remove(u);
  }

  Future<void> _remove(Map<String, dynamic> u) async {
    if (!mounted) return;
    if (await confirmDelete(context, "${u['name']}'s registration")) {
      await _remote.deleteUser(u['id'].toString());
      _load();
    }
  }

  @override
  Widget build(BuildContext context) {
    final all = users ?? const [];
    final pro = all.where((u) => u['isPro'] == true).length;
    final today = all.where((u) {
      final t = DateTime.tryParse('${u['lastSeen']}');
      return t != null && DateTime.now().toUtc().difference(t).inHours < 24;
    }).length;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        CmsPageHeader(
          title: 'Learners',
          icon: 'person',
          accent: AppColors.primary,
          count: all.length,
          subtitle: 'Everyone who has registered from the app, with their profile and progress. The list refreshes by itself.',
          actions: [CmsButton('Refresh', kind: BtnKind.tint, height: 48, fontSize: 15, icon: 'restart_alt', onPressed: _load)],
        ),
        if (failed)
          const CmsEmpty('Cannot load learners. Check that the backend is running and that you are signed in as an admin.')
        else if (users == null)
          const Padding(padding: EdgeInsets.all(40), child: Center(child: CircularProgressIndicator()))
        else ...[
          Wrap(spacing: 12, runSpacing: 12, children: [
            _Stat('Registered', '${all.length}', AppColors.primary),
            _Stat('Active in last 24 h', '$today', AppColors.mint),
            _Stat('Pro learners', '$pro', AppColors.coinGold),
          ]),
          const SizedBox(height: 18),
          SearchableList(
            hint: 'Search name, email, phone, city or college',
            filters: (ctx, refresh) => SingleChildScrollView(
              scrollDirection: Axis.horizontal,
              child: Row(children: [
                FilterPill('All', selected: _goal.isEmpty, onTap: () => setState(() => _goal = '')),
                for (final g in const ['clat', 'llb', 'aibe', 'jud', 'cs']) ...[const SizedBox(width: 8), FilterPill(g.toUpperCase(), selected: _goal == g, onTap: () => setState(() => _goal = g))],
              ]),
            ),
            builder: (ctx, q) {
              final rows = [
                for (final u in all)
                  if ((_goal.isEmpty || u['goalId'] == _goal) && (q.isEmpty || '${u['name']} ${u['email']} ${u['phone']} ${u['city']} ${u['college']} ${u['handle']}'.toLowerCase().contains(q))) u
              ];
              if (rows.isEmpty) return CmsEmpty(all.isEmpty ? 'No learners have registered yet. Open the app and they appear here.' : 'No learners match.');
              return Column(children: [
                for (final (i, u) in rows.indexed)
                  CmsRow(
                    index: i,
                    accent: u['isPro'] == true ? AppColors.coinGold : AppColors.primary,
                    tags: [
                      '${u['goalId'] ?? ''}'.toUpperCase(),
                      if (u['isPro'] == true) 'Pro',
                      '${u['city'] ?? ''}',
                      '${u['lifetimeXp'] ?? 0} XP',
                      '${u['streak'] ?? 0}-day streak',
                    ],
                    title: '${u['name']}',
                    subtitle: '${[for (final k in ['email', 'phone']) if ('${u[k] ?? ''}'.isNotEmpty) '${u[k]}'].join(' · ')}\nJoined ${_date(u['registeredAt'])} · last seen ${_ago(u['lastSeen'])}',
                    onTap: () => _open(u),
                    onEdit: () => _open(u),
                    onDelete: () => _remove(u),
                  ),
              ]);
            },
          ),
        ],
      ],
    );
  }
}

class _Stat extends StatelessWidget {
  const _Stat(this.label, this.value, this.color);
  final String label;
  final String value;
  final Color color;

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    return Container(
      width: 210,
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(color: p.surface, borderRadius: BorderRadius.circular(18), border: Border.all(color: p.border)),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(label, style: AppText.caption(color: p.muted, w: FontWeight.w600)),
        const SizedBox(height: 4),
        Text(value, style: AppText.heading(30, color: color == AppColors.coinGold ? p.ink : color)),
      ]),
    );
  }
}

class LearnerDetail extends StatelessWidget {
  const LearnerDetail({super.key, required this.user, required this.date});
  final Map<String, dynamic> user;
  final String Function(String?) date;

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    final u = user;
    String v(String k) => '${u[k] ?? ''}'.isEmpty ? '—' : '${u[k]}';
    final acc = ((u['accuracy'] as num?) ?? 0) * 100;
    Widget section(String t, List<(String, String)> rows) => Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(t.toUpperCase(), style: AppText.caption(color: p.iconMuted, w: FontWeight.w800).copyWith(letterSpacing: 1.2)),
          const SizedBox(height: 8),
          for (final r in rows)
            Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                SizedBox(width: 150, child: Text(r.$1, style: AppText.small(color: p.muted))),
                Expanded(child: Text(r.$2, style: AppText.small(color: p.ink, w: FontWeight.w600))),
              ]),
            ),
        ]);
    return CmsFormDialog(
      title: v('name'),
      saveLabel: 'Remove learner',
      onSave: () => Navigator.of(context).pop(true),
      children: [
        section('Profile', [('Handle', v('handle')), ('Email', v('email')), ('Phone', v('phone')), ('City', v('city')), ('College / school', v('college')), ('Bio', v('bio')), ('Exam goal', v('goalId').toUpperCase()), ('Plan', u['isPro'] == true ? 'Pro' : 'Free')]),
        section('Progress', [
          ('Lifetime XP', v('lifetimeXp')),
          ('XP this week', v('weeklyXp')),
          ('Streak', '${v('streak')} days'),
          ('Coins', v('coins')),
          ('Accuracy', '${acc.round()}%'),
          ('Questions answered', v('questionsAnswered')),
          ('Battles', '${v('battlesWon')} won · ${v('battlesLost')} lost'),
        ]),
        section('Account', [('Registered', date(u['registeredAt'] as String?)), ('Last seen', date(u['lastSeen'] as String?)), ('Device', v('platform')), ('User id', v('id'))]),
      ],
    );
  }
}
