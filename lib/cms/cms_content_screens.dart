import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import '../core/theme/app_colors.dart';
import '../core/theme/app_text.dart';
import '../core/widgets/buttons.dart';
import '../core/widgets/surfaces.dart';
import '../core/widgets/sym.dart';
import '../data/models/learning.dart';
import 'cms_bulk_dialog.dart';
import 'cms_question_picker.dart';
import 'cms_store.dart';
import 'cms_widgets.dart';

List<String> _split(String s) => [for (final e in s.split(',')) if (e.trim().isNotEmpty) e.trim()];

bool _has(String q, Iterable<String> fields) => q.isEmpty || fields.any((f) => f.toLowerCase().contains(q));

// ───────────────────────────── Questions ─────────────────────────────

class QuestionsScreen extends ConsumerStatefulWidget {
  const QuestionsScreen({super.key});
  @override
  ConsumerState<QuestionsScreen> createState() => _QuestionsScreenState();
}

class _QuestionsScreenState extends ConsumerState<QuestionsScreen> {
  String _subject = 'all';

  @override
  Widget build(BuildContext context) {
    final data = ref.watch(cmsStoreProvider);
    final store = ref.read(cmsStoreProvider.notifier);
    final subjectName = {for (final s in data.subjects) s.id: s.code};
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        CmsPageHeader(
          title: 'Question bank',
          icon: 'quiz',
          accent: CmsAccent.questions,
          count: data.questions.length,
          subtitle: '${data.questions.length} questions used by practice, lessons, battles and mock exams.',
          actions: [
            CmsButton('Bulk upload', kind: BtnKind.tint, height: 48, fontSize: 15, icon: 'download', onPressed: () async {
              final r = await showDialog<List<Question>>(context: context, builder: (_) => BulkUploadDialog.questions(subjects: data.subjects, bank: data.questions));
              if (r != null) {
                store.saveQuestions(r);
                if (context.mounted) showToast(context, '${r.length} questions imported');
              }
            }),
            CmsButton('Add question', height: 48, fontSize: 15, icon: 'add', onPressed: () async {
              final q = await showDialog<Question>(context: context, builder: (_) => QuestionEditor(subjects: data.subjects));
              if (q != null) store.saveQuestion(q);
            }),
          ],
        ),
        SearchableList(
          hint: 'Search stem, topic or reference',
          filters: (ctx, refresh) => SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            child: Row(
              children: [
                FilterPill('All', selected: _subject == 'all', onTap: () => setState(() => _subject = 'all')),
                for (final s in data.subjects) ...[
                  const SizedBox(width: 8),
                  FilterPill(s.code, selected: _subject == s.id, onTap: () => setState(() => _subject = s.id)),
                ],
              ],
            ),
          ),
          builder: (ctx, q) {
            final rows = [
              for (final x in data.questions)
                if ((_subject == 'all' || x.subjectId == _subject) && _has(q, [x.stem, x.topic, x.section, ...x.refs])) x
            ];
            if (rows.isEmpty) return const CmsEmpty('No questions match.');
            return Column(
              children: [
                for (final (i, x) in rows.indexed)
                  CmsRow(
                    index: i,
                    accent: CmsAccent.subject(x.subjectId),
                    tags: [subjectName[x.subjectId] ?? x.subjectId, x.topic, 'Level ${x.difficulty}'],
                    title: x.stem,
                    subtitle: 'Answer: ${x.options.length > x.answer ? x.options[x.answer] : '—'}',
                    onEdit: () async {
                      final r = await showDialog<Question>(context: context, builder: (_) => QuestionEditor(subjects: data.subjects, initial: x));
                      if (r != null) store.saveQuestion(r);
                    },
                    onDelete: () async {
                      if (await confirmDelete(context, 'This question')) store.deleteQuestion(x.id);
                    },
                  ),
              ],
            );
          },
        ),
      ],
    );
  }
}

class QuestionEditor extends StatefulWidget {
  const QuestionEditor({super.key, required this.subjects, this.initial});
  final List<Subject> subjects;
  final Question? initial;
  @override
  State<QuestionEditor> createState() => _QuestionEditorState();
}

class _QuestionEditorState extends State<QuestionEditor> {
  late String subjectId;
  late int difficulty;
  late int answer;
  late final TextEditingController topic, stem, why, refs, section, trick;
  late final List<TextEditingController> opts;
  String? stemErr, optErr;

  @override
  void initState() {
    super.initState();
    final q = widget.initial;
    subjectId = q?.subjectId ?? widget.subjects.first.id;
    difficulty = q?.difficulty ?? 1;
    answer = q?.answer ?? 0;
    topic = TextEditingController(text: q?.topic);
    stem = TextEditingController(text: q?.stem);
    why = TextEditingController(text: q?.explanation);
    refs = TextEditingController(text: q?.refs.join(', '));
    section = TextEditingController(text: q?.section);
    trick = TextEditingController(text: q?.memoryTrick);
    opts = [for (final o in q?.options ?? ['', '', '', '']) TextEditingController(text: o)];
  }

  void _save() {
    final options = [for (final c in opts) c.text.trim()];
    setState(() {
      stemErr = stem.text.trim().isEmpty ? 'Write the question' : null;
      optErr = options.any((o) => o.isEmpty) ? 'Fill every option or remove the empty ones' : null;
    });
    if (stemErr != null || optErr != null) return;
    final q = widget.initial;
    Navigator.of(context).pop(Question(
      id: q?.id ?? newId('q'),
      subjectId: subjectId,
      topic: topic.text.trim(),
      stem: stem.text.trim(),
      options: options,
      answer: answer.clamp(0, options.length - 1),
      explanation: why.text.trim(),
      refs: _split(refs.text),
      passageId: q?.passageId,
      section: section.text.trim(),
      difficulty: difficulty,
      chosenPct: q?.chosenPct ?? 0,
      memoryTrick: trick.text.trim().isEmpty ? null : trick.text.trim(),
    ));
  }

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    return CmsFormDialog(
      title: widget.initial == null ? 'Add question' : 'Edit question',
      onSave: _save,
      children: [
        CmsChoice<String>(label: 'Subject', options: {for (final s in widget.subjects) s.id: s.code}, value: subjectId, onChanged: (v) => setState(() => subjectId = v)),
        CmsField(label: 'Topic', controller: topic, hint: 'e.g. Murder vs culpable homicide'),
        CmsField(label: 'Question', controller: stem, lines: 3, error: stemErr),
        Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text('Options · tap the circle to mark the correct one', style: AppText.small(color: p.ink, w: FontWeight.w600)),
            const SizedBox(height: 8),
            for (var i = 0; i < opts.length; i++)
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: Row(
                  children: [
                    RoundIconButton(answer == i ? 'radio_button_checked' : 'radio_button_unchecked', color: answer == i ? AppColors.mintText : p.iconMuted, label: 'Mark option ${i + 1} correct', onTap: () => setState(() => answer = i)),
                    Expanded(child: CmsField(label: '', controller: opts[i], hint: 'Option ${String.fromCharCode(65 + i)}')),
                    if (opts.length > 2)
                      RoundIconButton('close', label: 'Remove option', onTap: () => setState(() {
                            opts.removeAt(i).dispose();
                            if (answer >= opts.length) answer = opts.length - 1;
                          })),
                  ],
                ),
              ),
            if (optErr != null) Padding(padding: const EdgeInsets.only(bottom: 8), child: Text(optErr!, style: AppText.caption(color: AppColors.wrongText))),
            if (opts.length < 6) TextLink('Add option', onTap: () => setState(() => opts.add(TextEditingController()))),
          ],
        ),
        CmsField(label: 'Explanation', controller: why, lines: 3),
        CmsField(label: 'References (comma separated)', controller: refs, hint: 'BNS Sec. 103, Art. 21'),
        CmsField(label: 'Exam section', controller: section, hint: 'e.g. Legal Reasoning'),
        CmsChoice<int>(label: 'Difficulty', options: const {1: 'Easy', 2: 'Medium', 3: 'Hard'}, value: difficulty, onChanged: (v) => setState(() => difficulty = v)),
        CmsField(label: 'Memory trick (optional)', controller: trick, lines: 2),
      ],
    );
  }
}

// ───────────────────────────── Flashcards ─────────────────────────────

class FlashcardsScreen extends ConsumerWidget {
  const FlashcardsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final data = ref.watch(cmsStoreProvider);
    final store = ref.read(cmsStoreProvider.notifier);
    final code = {for (final s in data.subjects) s.id: s.code};
    Future<void> edit([Flashcard? f]) async {
      final r = await showDialog<Flashcard>(context: context, builder: (_) => FlashcardEditor(subjects: data.subjects, initial: f));
      if (r != null) store.saveFlashcard(r);
    }

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        CmsPageHeader(
          title: 'Flashcards',
          icon: 'style',
          accent: CmsAccent.flashcards,
          count: data.flashcards.length,
          subtitle: '${data.flashcards.length} cards for quick revision.',
          actions: [CmsButton('Add flashcard', height: 48, fontSize: 15, icon: 'add', onPressed: edit)],
        ),
        SearchableList(
          hint: 'Search flashcards',
          builder: (ctx, q) {
            final rows = [for (final f in data.flashcards) if (_has(q, [f.front, f.back, f.ref])) f];
            if (rows.isEmpty) return const CmsEmpty('No flashcards match.');
            return Column(children: [
              for (final (i, f) in rows.indexed)
                CmsRow(
                  index: i,
                  accent: CmsAccent.subject(f.subjectId),
                  tags: [code[f.subjectId] ?? f.subjectId, if (f.ref.isNotEmpty) f.ref],
                  title: f.front,
                  subtitle: f.back,
                  onEdit: () => edit(f),
                  onDelete: () async {
                    if (await confirmDelete(context, 'This flashcard')) store.deleteFlashcard(f.id);
                  },
                ),
            ]);
          },
        ),
      ],
    );
  }
}

class FlashcardEditor extends StatefulWidget {
  const FlashcardEditor({super.key, required this.subjects, this.initial});
  final List<Subject> subjects;
  final Flashcard? initial;
  @override
  State<FlashcardEditor> createState() => _FlashcardEditorState();
}

class _FlashcardEditorState extends State<FlashcardEditor> {
  late String subjectId = widget.initial?.subjectId ?? widget.subjects.first.id;
  late final front = TextEditingController(text: widget.initial?.front);
  late final back = TextEditingController(text: widget.initial?.back);
  late final ref = TextEditingController(text: widget.initial?.ref);
  String? fErr, bErr;

  void _save() {
    setState(() {
      fErr = front.text.trim().isEmpty ? 'Required' : null;
      bErr = back.text.trim().isEmpty ? 'Required' : null;
    });
    if (fErr != null || bErr != null) return;
    Navigator.of(context).pop(Flashcard(id: widget.initial?.id ?? newId('fc'), front: front.text.trim(), back: back.text.trim(), subjectId: subjectId, ref: ref.text.trim()));
  }

  @override
  Widget build(BuildContext context) => CmsFormDialog(
        title: widget.initial == null ? 'Add flashcard' : 'Edit flashcard',
        onSave: _save,
        children: [
          CmsChoice<String>(label: 'Subject', options: {for (final s in widget.subjects) s.id: s.code}, value: subjectId, onChanged: (v) => setState(() => subjectId = v)),
          CmsField(label: 'Front', controller: front, lines: 2, error: fErr),
          CmsField(label: 'Back', controller: back, lines: 3, error: bErr),
          CmsField(label: 'Reference', controller: ref, hint: 'e.g. BNS Sec. 103'),
        ],
      );
}

// ───────────────────────────── Daily tips ─────────────────────────────

class TipsScreen extends ConsumerWidget {
  const TipsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final data = ref.watch(cmsStoreProvider);
    final store = ref.read(cmsStoreProvider.notifier);
    Future<void> edit([Tip? t]) async {
      final r = await showDialog<Tip>(context: context, builder: (_) => TipEditor(initial: t));
      if (r != null) store.saveTip(r);
    }

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        CmsPageHeader(
          title: 'Daily legal tips',
          icon: 'lightbulb',
          accent: CmsAccent.tips,
          count: data.tips.length,
          subtitle: '${data.tips.length} "Know your rights" tips shown on Home.',
          actions: [CmsButton('Add tip', height: 48, fontSize: 15, icon: 'add', onPressed: edit)],
        ),
        SearchableList(
          hint: 'Search tips',
          builder: (ctx, q) {
            final rows = [for (final t in data.tips) if (_has(q, [t.title, t.body, t.category, t.ref])) t];
            if (rows.isEmpty) return const CmsEmpty('No tips match.');
            return Column(children: [
              for (final (i, t) in rows.indexed)
                CmsRow(
                  index: i,
                  accent: CmsAccent.tips,
                  tags: [t.category, t.date],
                  title: t.title,
                  subtitle: t.ref,
                  onEdit: () => edit(t),
                  onDelete: () async {
                    if (await confirmDelete(context, 'This tip')) store.deleteTip(t.id);
                  },
                ),
            ]);
          },
        ),
      ],
    );
  }
}

class TipEditor extends StatefulWidget {
  const TipEditor({super.key, this.initial});
  final Tip? initial;
  @override
  State<TipEditor> createState() => _TipEditorState();
}

class _TipEditorState extends State<TipEditor> {
  late final title = TextEditingController(text: widget.initial?.title);
  late final body = TextEditingController(text: widget.initial?.body);
  late final ref = TextEditingController(text: widget.initial?.ref);
  late final category = TextEditingController(text: widget.initial?.category);
  late final date = TextEditingController(text: widget.initial?.date ?? 'Today');
  late final example = TextEditingController(text: widget.initial?.example);
  String? tErr, bErr;

  void _save() {
    setState(() {
      tErr = title.text.trim().isEmpty ? 'Required' : null;
      bErr = body.text.trim().isEmpty ? 'Required' : null;
    });
    if (tErr != null || bErr != null) return;
    Navigator.of(context).pop(Tip(
      id: widget.initial?.id ?? newId('tip'),
      title: title.text.trim(),
      body: body.text.trim(),
      ref: ref.text.trim(),
      category: category.text.trim().isEmpty ? 'General' : category.text.trim(),
      date: date.text.trim(),
      example: example.text.trim(),
    ));
  }

  @override
  Widget build(BuildContext context) => CmsFormDialog(
        title: widget.initial == null ? 'Add tip' : 'Edit tip',
        onSave: _save,
        children: [
          CmsField(label: 'Headline', controller: title, error: tErr),
          CmsField(label: 'Explanation', controller: body, lines: 4, error: bErr),
          CmsField(label: 'Reference', controller: ref, hint: 'BNSS Sec. 173'),
          CmsField(label: 'Category', controller: category, hint: 'Police and FIR'),
          CmsField(label: 'Shown as date', controller: date, hint: 'Today, Yesterday or 12 Dec'),
          CmsField(label: 'Example', controller: example, lines: 3),
        ],
      );
}

// ───────────────────────────── Old → New ─────────────────────────────

class OldNewScreen extends ConsumerWidget {
  const OldNewScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final data = ref.watch(cmsStoreProvider);
    final store = ref.read(cmsStoreProvider.notifier);
    Future<void> edit([OldNew? o]) async {
      final r = await showDialog<OldNew>(context: context, builder: (_) => OldNewEditor(initial: o));
      if (r != null) store.saveOldNew(r, replacing: o);
    }

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        CmsPageHeader(
          title: 'Old → New law',
          icon: 'swap_horiz',
          accent: CmsAccent.oldNew,
          count: data.oldNew.length,
          subtitle: '${data.oldNew.length} IPC → BNS section mappings behind the "Old → New law" drill.',
          actions: [CmsButton('Add mapping', height: 48, fontSize: 15, icon: 'add', onPressed: edit)],
        ),
        SearchableList(
          hint: 'Search section or topic',
          builder: (ctx, q) {
            final rows = [for (final o in data.oldNew) if (_has(q, [o.oldRef, o.newRef, o.topic, o.change])) o];
            if (rows.isEmpty) return const CmsEmpty('No mappings match.');
            return Column(children: [
              for (final (i, o) in rows.indexed)
                CmsRow(
                  index: i,
                  accent: CmsAccent.oldNew,
                  tags: [o.oldRef, '→', o.newRef],
                  title: o.topic,
                  subtitle: o.change,
                  onEdit: () => edit(o),
                  onDelete: () async {
                    if (await confirmDelete(context, o.topic)) store.deleteOldNew(o);
                  },
                ),
            ]);
          },
        ),
      ],
    );
  }
}

class OldNewEditor extends StatefulWidget {
  const OldNewEditor({super.key, this.initial});
  final OldNew? initial;
  @override
  State<OldNewEditor> createState() => _OldNewEditorState();
}

class _OldNewEditorState extends State<OldNewEditor> {
  late final oldRef = TextEditingController(text: widget.initial?.oldRef);
  late final newRef = TextEditingController(text: widget.initial?.newRef);
  late final topic = TextEditingController(text: widget.initial?.topic);
  late final change = TextEditingController(text: widget.initial?.change);
  String? oErr, nErr, tErr;

  void _save() {
    setState(() {
      oErr = oldRef.text.trim().isEmpty ? 'Required' : null;
      nErr = newRef.text.trim().isEmpty ? 'Required' : null;
      tErr = topic.text.trim().isEmpty ? 'Required' : null;
    });
    if (oErr != null || nErr != null || tErr != null) return;
    Navigator.of(context).pop(OldNew(oldRef: oldRef.text.trim(), newRef: newRef.text.trim(), topic: topic.text.trim(), change: change.text.trim()));
  }

  @override
  Widget build(BuildContext context) => CmsFormDialog(
        title: widget.initial == null ? 'Add mapping' : 'Edit mapping',
        onSave: _save,
        children: [
          CmsField(label: 'Old reference', controller: oldRef, hint: 'IPC 302', error: oErr),
          CmsField(label: 'New reference', controller: newRef, hint: 'BNS 103', error: nErr),
          CmsField(label: 'Topic', controller: topic, error: tErr),
          CmsField(label: 'What changed', controller: change, lines: 3),
        ],
      );
}

// ───────────────────────────── Daily quiz ─────────────────────────────

class DailyQuizScreen extends ConsumerWidget {
  const DailyQuizScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final data = ref.watch(cmsStoreProvider);
    final store = ref.read(cmsStoreProvider.notifier);
    final live = pickDailyQuiz(data.dailyQuizzes);
    final sorted = [...data.dailyQuizzes]..sort((a, b) {
        if (a.date.isEmpty != b.date.isEmpty) return a.date.isEmpty ? -1 : 1; // default first
        return b.date.compareTo(a.date);
      });
    final today = ymd(DateTime.now());

    Future<void> edit([DailyQuiz? q]) async {
      final r = await showDialog<DailyQuiz>(context: context, builder: (_) => DailyQuizEditor(questions: data.questions, subjects: data.subjects, initial: q));
      if (r != null) store.saveDailyQuiz(r);
    }

    String dateLabel(DailyQuiz q) => q.date.isEmpty ? 'Everyday default' : (q.date == today ? 'Today' : q.date);

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        CmsPageHeader(
          title: 'Daily quiz',
          icon: 'today',
          accent: CmsAccent.tips,
          count: data.dailyQuizzes.length,
          subtitle: 'Powers the "Today\'s daily quiz" card on Home. Schedule one per date; the everyday default fills the other days.',
          actions: [CmsButton('Schedule quiz', height: 48, fontSize: 15, icon: 'add', onPressed: edit)],
        ),
        if (live != null)
          Padding(
            padding: const EdgeInsets.only(bottom: 16),
            child: AppCard(
              color: context.p.primaryTintLight,
              child: Row(children: [
                const Sym('bolt', size: 20, color: AppColors.coinGold, fill: true),
                const SizedBox(width: 10),
                Expanded(child: Text('Live in the app today: ${live.title}', style: AppText.small(color: context.p.ink, w: FontWeight.w700))),
              ]),
            ),
          ),
        if (sorted.isEmpty)
          const CmsEmpty('No daily quizzes yet.')
        else
          for (final (i, q) in sorted.indexed)
            CmsRow(
              index: i,
              accent: identical(q, live) ? AppColors.mint : CmsAccent.tips,
              tags: [if (identical(q, live)) 'Live now' else dateLabel(q), if (identical(q, live)) dateLabel(q), '${q.questionIds.length} questions', '${q.minutes} min', '+${q.xp} XP'],
              title: q.title,
              subtitle: q.chip,
              onEdit: () => edit(q),
              onDelete: () async {
                if (await confirmDelete(context, '"${q.title}"')) store.deleteDailyQuiz(q.id);
              },
            ),
      ],
    );
  }
}

class DailyQuizEditor extends StatefulWidget {
  const DailyQuizEditor({super.key, required this.questions, required this.subjects, this.initial});
  final List<Question> questions;
  final List<Subject> subjects;
  final DailyQuiz? initial;
  @override
  State<DailyQuizEditor> createState() => _DailyQuizEditorState();
}

class _DailyQuizEditorState extends State<DailyQuizEditor> {
  late final date = TextEditingController(text: widget.initial?.date ?? ymd(DateTime.now()));
  late final title = TextEditingController(text: widget.initial?.title);
  late final chip = TextEditingController(text: widget.initial?.chip);
  late final minutes = TextEditingController(text: '${widget.initial?.minutes ?? 4}');
  late final xp = TextEditingController(text: '${widget.initial?.xp ?? 50}');
  late final List<String> picked = [...?widget.initial?.questionIds];
  String? dErr, tErr, qErr;

  void _setDate(DateTime? d) => setState(() {
        date.text = d == null ? '' : ymd(d);
        dErr = null;
      });

  void _save() {
    final d = date.text.trim();
    final okDate = d.isEmpty || (RegExp(r'^\d{4}-\d{2}-\d{2}$').hasMatch(d) && DateTime.tryParse(d) != null);
    setState(() {
      dErr = okDate ? null : 'Use yyyy-MM-dd, e.g. ${ymd(DateTime.now())}';
      tErr = title.text.trim().isEmpty ? 'Required' : null;
      qErr = picked.isEmpty ? 'Pick at least one question' : null;
    });
    if (dErr != null || tErr != null || qErr != null) return;
    Navigator.of(context).pop(DailyQuiz(
      id: widget.initial?.id ?? newId('dq'),
      date: d,
      title: title.text.trim(),
      chip: chip.text.trim().isEmpty ? 'Daily quiz' : chip.text.trim(),
      questionIds: picked,
      minutes: (int.tryParse(minutes.text.trim()) ?? 4).clamp(1, 60),
      xp: (int.tryParse(xp.text.trim()) ?? 50).clamp(1, 1000),
    ));
  }

  @override
  Widget build(BuildContext context) {
    final now = DateTime.now();
    return CmsFormDialog(
      title: widget.initial == null ? 'Schedule daily quiz' : 'Edit daily quiz',
      onSave: _save,
      children: [
        Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          CmsField(label: 'Date (leave empty for the everyday default)', controller: date, hint: 'yyyy-MM-dd', error: dErr),
          const SizedBox(height: 10),
          Wrap(spacing: 8, runSpacing: 8, children: [
            FilterPill('Today', selected: date.text == ymd(now), onTap: () => _setDate(now)),
            FilterPill('Tomorrow', selected: date.text == ymd(now.add(const Duration(days: 1))), onTap: () => _setDate(now.add(const Duration(days: 1)))),
            FilterPill('Everyday default', selected: date.text.isEmpty, onTap: () => _setDate(null)),
          ]),
        ]),
        CmsField(label: 'Card headline', controller: title, hint: '5 questions on BNS and Constitution', error: tErr),
        CmsField(label: 'Label shown above each question', controller: chip, hint: 'Daily quiz · BNS and Constitution'),
        Row(children: [
          Expanded(child: CmsField(label: 'Minutes', controller: minutes, keyboard: TextInputType.number)),
          const SizedBox(width: 12),
          Expanded(child: CmsField(label: 'XP reward', controller: xp, keyboard: TextInputType.number)),
        ]),
        QuestionPicker(
          questions: widget.questions,
          subjects: widget.subjects,
          picked: picked,
          error: qErr,
          onChanged: (v) => setState(() {
            picked
              ..clear()
              ..addAll(v);
            qErr = null;
          }),
        ),
      ],
    );
  }
}
