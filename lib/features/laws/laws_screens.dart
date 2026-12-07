import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../app/routes.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_text.dart';
import '../../core/widgets/buttons.dart';
import '../../core/widgets/domain_widgets.dart';
import '../../core/widgets/media.dart';
import '../../core/widgets/scaffolds.dart';
import '../../core/widgets/surfaces.dart';
import '../../core/widgets/sym.dart';
import '../../data/models/laws.dart';
import '../../state/app_state.dart';
import '../../state/progress_state.dart';
import '../quiz/quiz_plans.dart';
import '../../state/quiz_state.dart';

/// Library of acts: Constitution, BNS, BNSS, BSA, Contract Act, RTI, Consumer Protection.
class LawsScreen extends ConsumerStatefulWidget {
  const LawsScreen({super.key});

  @override
  ConsumerState<LawsScreen> createState() => _LawsState();
}

class _LawsState extends ConsumerState<LawsScreen> {
  String q = '';

  @override
  Widget build(BuildContext context) {
    final c = ref.watch(contentProvider);
    final lib = ref.watch(libraryProvider);
    final p = context.p;
    final term = q.trim().toLowerCase();
    final acts = [for (final a in c.acts) if (term.isEmpty || '${a.title} ${a.code} ${a.subtitle}'.toLowerCase().contains(term)) a];
    final hits = term.length < 2
        ? <(LawAct, LawSection)>[]
        : [
            for (final a in c.acts)
              for (final s in a.sections)
                if ('${a.code} ${s.number} ${s.title} ${s.keywords.join(' ')}'.toLowerCase().contains(term)) (a, s)
          ];
    return PageScaffold(
      title: 'Constitution and laws',
      actions: [RoundIconButton('bookmarks', label: 'Saved sections', color: p.ink, onTap: () => context.push(R.saved))],
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          AppField(hint: 'Search "Article 21" or "BNS 103"', icon: 'search', onChanged: (v) => setState(() => q = v)),
          const SizedBox(height: 16),
          if (hits.isNotEmpty) ...[
            Text('Sections', style: AppText.heading(14, color: p.muted)),
            const SizedBox(height: 8),
            for (final h in hits.take(8)) _SectionRow(act: h.$1, section: h.$2, showAct: true),
            const SizedBox(height: 12),
          ],
          if (term.length >= 2 && hits.isEmpty && acts.isEmpty) const EmptyState(title: 'Nothing found', message: 'Try "bail", "21" or "contract".'),
          if (acts.isNotEmpty) Text('Acts', style: AppText.heading(14, color: p.muted)),
          const SizedBox(height: 8),
          for (final a in acts) ...[
            AppCard(
              onTap: () => context.push(R.act(a.id)),
              padding: const EdgeInsets.all(14),
              child: Row(children: [
                SubjectMark(a.code, size: 52),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(a.title, style: AppText.heading(15, color: p.ink, height: 1.25)),
                    const SizedBox(height: 2),
                    Text(a.subtitle, style: AppText.small(color: p.muted, w: FontWeight.w400)),
                    const SizedBox(height: 4),
                    Text('${a.sections.length} ${a.id == 'coi' ? 'Articles' : 'sections'}${a.replaces.isEmpty ? '' : ' · replaces ${a.replaces.split(',').first}'} · ${a.sections.where((s) => lib.isRead('law:${a.id}-${s.number}') || lib.isRead('law:${s.id}')).length} read', style: AppText.caption(color: p.primaryText, w: FontWeight.w600)),
                  ]),
                ),
                Sym('chevron_right', size: 22, color: p.iconMuted),
              ]),
            ),
            const SizedBox(height: 8),
          ],
        ],
      ),
    );
  }
}

class _SectionRow extends ConsumerWidget {
  const _SectionRow({required this.act, required this.section, this.showAct = false});
  final LawAct act;
  final LawSection section;
  final bool showAct;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final p = context.p;
    final lib = ref.watch(libraryProvider);
    final key = 'law:${section.id}';
    final read = lib.isRead(key);
    final saved = lib.isSaved(key);
    final isArticle = act.id == 'coi';
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: AppCard(
        onTap: () => context.push(R.section(act.id, section.id)),
        padding: const EdgeInsets.all(12),
        child: Row(children: [
          Container(
            constraints: const BoxConstraints(minWidth: 52),
            height: 40,
            padding: const EdgeInsets.symmetric(horizontal: 8),
            alignment: Alignment.center,
            decoration: BoxDecoration(color: p.primaryTint, borderRadius: BorderRadius.circular(10)),
            child: Text(section.number == 'Preamble' ? 'Pre' : section.number, style: AppText.heading(13, w: FontWeight.w800, color: p.primaryText)),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(section.title, maxLines: 2, overflow: TextOverflow.ellipsis, style: AppText.body(15, w: read ? FontWeight.w500 : FontWeight.w700, color: read ? p.muted : p.ink, height: 1.3)),
              Text(showAct ? '${act.code} · ${isArticle ? 'Article' : 'Sec.'} ${section.number}' : section.part, style: AppText.caption(color: p.muted, w: FontWeight.w500)),
            ]),
          ),
          if (saved) Padding(padding: const EdgeInsets.only(left: 6), child: Sym('bookmark', size: 20, color: p.primary, fill: true)),
          if (!read) const Padding(padding: EdgeInsets.only(left: 8), child: StatusDot(AppColors.primary)),
        ]),
      ),
    );
  }
}

/// All sections of one act, grouped by part, with filters.
class ActScreen extends ConsumerStatefulWidget {
  const ActScreen({super.key, required this.actId});
  final String actId;

  @override
  ConsumerState<ActScreen> createState() => _ActState();
}

class _ActState extends ConsumerState<ActScreen> {
  String q = '';
  String filter = 'all';

  @override
  Widget build(BuildContext context) {
    final c = ref.watch(contentProvider);
    final lib = ref.watch(libraryProvider);
    final p = context.p;
    final act = c.act(widget.actId);
    if (act == null) return Scaffold(body: EmptyState(title: 'Act not found', action: 'Back', onAction: () => context.pop()));
    final term = q.trim().toLowerCase();
    final list = [
      for (final s in act.sections)
        if ((term.isEmpty || '${s.number} ${s.title} ${s.plain} ${s.keywords.join(' ')}'.toLowerCase().contains(term)) &&
            (filter == 'all' || (filter == 'saved' && lib.isSaved('law:${s.id}')) || (filter == 'unread' && !lib.isRead('law:${s.id}'))))
          s
    ];
    final parts = <String, List<LawSection>>{};
    for (final s in list) {
      parts.putIfAbsent(s.part, () => []).add(s);
    }
    return PageScaffold(
      title: act.code,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(children: [
            SubjectMark(act.code, size: 52),
            const SizedBox(width: 12),
            Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(act.title, style: AppText.heading(18, color: p.ink, height: 1.25)), Text(act.replaces.isEmpty ? act.subtitle : 'Replaced ${act.replaces}', style: AppText.small(color: p.muted, w: FontWeight.w400))])),
          ]),
          const SizedBox(height: 14),
          AppField(hint: 'Search in ${act.code}', icon: 'search', onChanged: (v) => setState(() => q = v)),
          const SizedBox(height: 12),
          Row(children: [
            FilterPill('All ${act.sections.length}', selected: filter == 'all', onTap: () => setState(() => filter = 'all')),
            const SizedBox(width: 8),
            FilterPill('Unread', selected: filter == 'unread', onTap: () => setState(() => filter = 'unread')),
            const SizedBox(width: 8),
            FilterPill('Saved', selected: filter == 'saved', icon: 'bookmark', onTap: () => setState(() => filter = 'saved')),
          ]),
          const SizedBox(height: 12),
          if (list.isEmpty) const EmptyState(title: 'No sections', message: 'Nothing matches this filter yet.'),
          for (final e in parts.entries) ...[
            Padding(padding: const EdgeInsets.fromLTRB(2, 10, 0, 8), child: Text(e.key, style: AppText.heading(13, color: p.muted))),
            for (final s in e.value) _SectionRow(act: act, section: s),
          ],
        ],
      ),
    );
  }
}

/// One section / Article in plain language.
class SectionScreen extends ConsumerStatefulWidget {
  const SectionScreen({super.key, required this.actId, required this.sectionId});
  final String actId;
  final String sectionId;

  @override
  ConsumerState<SectionScreen> createState() => _SectionState();
}

class _SectionState extends ConsumerState<SectionScreen> {
  @override
  void initState() {
    super.initState();
    Future.microtask(() => ref.read(libraryProvider.notifier).markRead('law:${widget.sectionId}'));
  }

  @override
  Widget build(BuildContext context) {
    final c = ref.watch(contentProvider);
    final p = context.p;
    final act = c.act(widget.actId);
    final idx = act?.sections.indexWhere((s) => s.id == widget.sectionId) ?? -1;
    if (act == null || idx < 0) return Scaffold(body: EmptyState(title: 'Section not found', action: 'Back', onAction: () => context.pop()));
    final s = act.sections[idx];
    final isArticle = act.id == 'coi';
    final related = [for (final q in c.questions) if (q.refs.any((r) => r.contains(act.code == 'COI' ? 'Art. ${s.number}' : '${act.code} Sec. ${s.number}'))) q];
    final lib = ref.watch(libraryProvider);
    final read = lib.isRead('law:${s.id}');
    return PageScaffold(
      title: act.code,
      actions: [BookmarkButton('law:${s.id}')],
      bottom: Row(children: [
        Expanded(child: AppButton('Previous', kind: BtnKind.outline, height: 48, icon: 'chevron_left', onPressed: idx == 0 ? null : () => context.pushReplacement(R.section(act.id, act.sections[idx - 1].id)))),
        const SizedBox(width: 10),
        Expanded(child: AppButton('Next', height: 48, trailing: 'chevron_right', onPressed: idx == act.sections.length - 1 ? null : () => context.pushReplacement(R.section(act.id, act.sections[idx + 1].id)))),
      ]),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(s.number == 'Preamble' ? 'PREAMBLE' : '${isArticle ? 'ARTICLE' : 'SECTION'} ${s.number} · ${act.code}'.toUpperCase(), style: AppText.caption(color: p.primary).copyWith(letterSpacing: 1)),
          const SizedBox(height: 6),
          Semantics(header: true, child: Text(s.title, style: AppText.h1(color: p.ink).copyWith(fontSize: 24))),
          const SizedBox(height: 4),
          Text(s.part, style: AppText.small(color: p.muted, w: FontWeight.w400)),
          const SizedBox(height: 16),
          AppCard(
            color: p.primaryTintLight,
            borderColor: p.primaryTint,
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [Sym('lightbulb', size: 18, color: p.primary, fill: true), const SizedBox(width: 6), Text('In plain words', style: AppText.heading(13, color: p.primaryText))]),
              const SizedBox(height: 8),
              Text(s.plain, style: AppText.bodyText(color: p.ink)),
            ]),
          ),
          if (s.text.isNotEmpty) ...[
            const SizedBox(height: 12),
            Container(
              width: double.infinity,
              padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
              decoration: BoxDecoration(border: Border(left: BorderSide(color: p.primary, width: 3)), color: p.surface),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text('STATUTORY TEXT', style: AppText.caption(color: p.muted).copyWith(letterSpacing: 0.9)),
                const SizedBox(height: 6),
                Text(s.text, style: AppText.body(14, color: p.ink, height: 1.6).copyWith(fontStyle: FontStyle.italic)),
              ]),
            ),
          ],
          if (s.example.isNotEmpty) ...[
            const SizedBox(height: 12),
            Container(
              width: double.infinity,
              padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(color: AppColors.amberWash, borderRadius: BorderRadius.circular(14)),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Row(children: [const Sym('gavel', size: 16, color: AppColors.coinGold), const SizedBox(width: 6), Text('EXAMPLE', style: AppText.caption(color: AppColors.ink).copyWith(letterSpacing: 0.9))]),
                const SizedBox(height: 6),
                Text(s.example, style: AppText.body(14, color: AppColors.ink, height: 1.5)),
              ]),
            ),
          ],
          if (s.oldRef.isNotEmpty) ...[
            const SizedBox(height: 12),
            AppCard(
              padding: const EdgeInsets.all(12),
              child: Row(children: [
                const Pic('assets/app/old-new-law-256.png', size: 40),
                const SizedBox(width: 10),
                Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text('Old law', style: AppText.caption(color: p.muted)), Text(s.oldRef, style: AppText.heading(15, color: p.ink))])),
                TextLink('Compare', onTap: () => context.push(R.oldNew)),
              ]),
            ),
          ],
          const SizedBox(height: 16),
          Row(children: [
            Expanded(child: AppButton('Ask Senior', kind: BtnKind.tint, height: 48, icon: 'chat', onPressed: () => context.push(R.ask, extra: 'Explain ${isArticle ? 'Article' : '${act.code} Sec.'} ${s.number} simply'))),
            const SizedBox(width: 10),
            Expanded(child: AppButton(related.isEmpty ? 'No quiz yet' : 'Quiz me · ${related.length > 5 ? 5 : related.length} Qs', kind: BtnKind.outline, height: 48, icon: 'quiz', onPressed: related.isEmpty ? null : () => launchQuiz(context, ref, QuizConfig(kind: QuizKind.practice, title: s.title, chip: '${act.code} ${s.number}', questionIds: [for (final q in related.take(5)) q.id], backRoute: R.section(act.id, s.id), minutes: 2)))),
          ]),
          const SizedBox(height: 8),
          Center(child: TextLink(read ? 'Mark as unread' : 'Mark as read', color: p.muted, onTap: () => ref.read(libraryProvider.notifier).toggleRead('law:${s.id}'))),
        ],
      ),
    );
  }
}
