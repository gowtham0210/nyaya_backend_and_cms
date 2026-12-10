import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../app/routes.dart';
import '../../core/constants/assets.dart';
import '../../core/l10n/strings.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_text.dart';
import '../../core/widgets/buttons.dart';
import '../../core/widgets/domain_widgets.dart';
import '../../core/widgets/feedback.dart';
import '../../core/widgets/media.dart';
import '../../core/widgets/pressable.dart';
import '../../core/widgets/progress.dart';
import '../../core/widgets/scaffolds.dart';
import '../../core/widgets/surfaces.dart';
import '../../core/widgets/sym.dart';
import '../../data/models/discover.dart';
import '../../state/app_state.dart';
import '../../state/progress_state.dart';
import '../../state/quiz_state.dart';
import '../quiz/quiz_plans.dart';
import 'discover_widgets.dart';

/// Discover tab.
class DiscoverScreen extends ConsumerStatefulWidget {
  const DiscoverScreen({super.key});

  @override
  ConsumerState<DiscoverScreen> createState() => _DiscoverState();
}

class _DiscoverState extends ConsumerState<DiscoverScreen> {
  String filter = 'all';

  static const _filters = [('all', 'All'), ('judgments', 'Judgments'), ('hc', 'High Court'), ('news', 'News'), ('articles', 'Articles')];

  @override
  Widget build(BuildContext context) {
    final c = ref.watch(contentProvider);
    final lang = ref.watch(settingsProvider.select((s) => s.lang));
    final p = context.p;
    final j = c.judgmentOfTheDay;
    final maxim = c.maxims[DateTime.now().day % c.maxims.length];
    final feed = [
      for (final f in c.feed)
        if (filter == 'all' ||
            (filter == 'hc' && (f.kind == FeedKind.highCourt || f.kind == FeedKind.supremeCourt)) ||
            (filter == 'news' && (f.kind == FeedKind.news || f.kind == FeedKind.bill)) ||
            (filter == 'articles' && f.kind == FeedKind.article))
          f
    ];
    final showJudgments = filter == 'all' || filter == 'judgments';
    return Scaffold(
      body: SafeArea(
        bottom: false,
        child: ListView(
          padding: const EdgeInsets.fromLTRB(16, 0, 16, 24),
          children: [
            TabTitle(context.t('Discover'), actions: [
              RoundIconButton('search', label: 'Search', color: p.ink, onTap: () => context.push(R.search)),
              RoundIconButton('bookmarks', label: 'Saved', color: p.ink, onTap: () => context.push(R.saved)),
            ]),
            SingleChildScrollView(
              scrollDirection: Axis.horizontal,
              child: Row(children: [
                for (final f in _filters) ...[FilterPill(f.$2, selected: filter == f.$1, onTap: () => setState(() => filter = f.$1)), const SizedBox(width: 8)],
              ]),
            ),
            const SizedBox(height: 14),
            if (showJudgments && j != null) ...[
              JudgmentOfDayCard(dark: true, judgment: j, onRead: () => context.push(R.judgment(j.id)), onQuiz: () => launchQuiz(context, ref, QuizPlans.judgment(j))),
              const SizedBox(height: 14),
              AppCard(
                padding: const EdgeInsets.all(14),
                child: Row(children: [
                  const ClipOval(child: Pic(Img.owlPoint, size: 56)),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text('MAXIM OF THE DAY', style: AppText.caption(color: p.muted).copyWith(letterSpacing: 0.9)),
                      Text(maxim.latin, style: AppText.heading(18, color: p.ink).copyWith(fontStyle: FontStyle.italic)),
                      const SizedBox(height: 2),
                      Text(maxim.quote, style: AppText.small(color: p.muted, w: FontWeight.w400)),
                    ]),
                  ),
                ]),
              ),
              const SizedBox(height: 14),
              if (c.tips.isNotEmpty) TipOfDayCard(tip: c.tips[c.tips.length > 1 ? 1 : 0], onTap: () => context.push(R.tip(c.tips[c.tips.length > 1 ? 1 : 0].id))),
              const SizedBox(height: 22),
              SectionHeader('Case stories', action: context.t('See all'), onAction: () => context.push(R.judgment('kesavananda'))),
              const SizedBox(height: 8),
              SizedBox(
                height: 190,
                child: ListView.separated(
                  scrollDirection: Axis.horizontal,
                  itemCount: c.stories.length,
                  separatorBuilder: (_, _) => const SizedBox(width: 10),
                  itemBuilder: (_, i) => _StoryCard(story: c.stories[i], onTap: () => context.push(R.judgment(c.stories[i].judgmentId))),
                ),
              ),
              const SizedBox(height: 22),
            ],
            SectionHeader(context.t('This week in law'), trailingText: '${feed.length} updates', action: filter == 'hc' ? 'Court filters' : null, onAction: () => context.push(R.highCourt)),
            const SizedBox(height: 8),
            if (feed.isEmpty && filter != 'judgments') const EmptyState(title: 'Nothing here yet', message: 'New updates will appear here.'),
            for (final f in feed.take(filter == 'all' ? 4 : 20)) Padding(padding: const EdgeInsets.only(bottom: 8), child: FeedCard(item: f)),
            if (filter == 'all') Center(child: TextLink('All High Court updates', onTap: () => context.push(R.highCourt))),
            if (filter == 'judgments') ...[
              for (final x in c.judgments) Padding(padding: const EdgeInsets.only(bottom: 8), child: _JudgmentRow(x)),
            ],
            const SizedBox(height: 14),
            SectionHeader(context.t('Know your rights'), trailingText: lang == 'hi' ? 'हिंदी में' : 'English · हिंदी'),
            const SizedBox(height: 8),
            for (final r in c.rightsPacks) ...[
              AppCard(
                onTap: () => context.push(R.rights(r.id)),
                padding: const EdgeInsets.all(14),
                child: Row(children: [
                  Container(width: 48, height: 48, decoration: BoxDecoration(color: p.primaryTint, borderRadius: BorderRadius.circular(14)), child: Sym(r.icon, size: 26, color: p.primary)),
                  const SizedBox(width: 12),
                  Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(r.title.of(lang), style: AppText.heading(16, color: p.ink)), Text(r.subtitle, style: AppText.small(color: p.muted, w: FontWeight.w400))])),
                  Sym('chevron_right', size: 22, color: p.iconMuted),
                ]),
              ),
              const SizedBox(height: 8),
            ],
          ],
        ),
      ),
    );
  }
}

class _JudgmentRow extends ConsumerWidget {
  const _JudgmentRow(this.j);
  final Judgment j;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final p = context.p;
    final lib = ref.watch(libraryProvider);
    final read = lib.isRead('judg:${j.id}');
    return AppCard(
      onTap: () => context.push(R.judgment(j.id)),
      padding: const EdgeInsets.all(14),
      child: Row(children: [
        const Pic(Img.judgment, size: 40),
        const SizedBox(width: 12),
        Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(j.title, style: AppText.heading(15, w: read ? FontWeight.w600 : FontWeight.w700, color: read ? p.muted : p.ink, height: 1.3)), Text('${j.court.replaceAll(' of India', '')} · ${j.date}', style: AppText.caption(color: p.muted, w: FontWeight.w500))])),
        if (!read) const StatusDot(AppColors.primary),
      ]),
    );
  }
}

class _StoryCard extends StatelessWidget {
  const _StoryCard({required this.story, required this.onTap});
  final CaseStory story;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    const colors = [AppColors.primary, AppColors.mintTextDark, AppColors.ink];
    return Pressable(
      onTap: onTap,
      child: Container(
        width: 150,
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(color: colors[story.colorIndex % 3], borderRadius: BorderRadius.circular(18)),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text('${story.year} · ${story.cards} cards', style: AppText.caption(color: AppColors.yellow)),
            const SizedBox(height: 8),
            Expanded(child: Text(story.title, maxLines: 5, overflow: TextOverflow.ellipsis, style: AppText.heading(16, color: Colors.white, height: 1.25))),
            Text(story.author, style: AppText.caption(color: Colors.white.withValues(alpha: 0.8), w: FontWeight.w500)),
          ],
        ),
      ),
    );
  }
}

/// Judgment detail.
class JudgmentScreen extends ConsumerStatefulWidget {
  const JudgmentScreen({super.key, required this.id});
  final String id;

  @override
  ConsumerState<JudgmentScreen> createState() => _JudgmentState();
}

class _JudgmentState extends ConsumerState<JudgmentScreen> {
  final scroll = ScrollController();
  double progress = 0;

  @override
  void initState() {
    super.initState();
    scroll.addListener(() {
      if (!scroll.hasClients || scroll.position.maxScrollExtent == 0) return;
      setState(() => progress = (scroll.offset / scroll.position.maxScrollExtent).clamp(0, 1));
    });
    Future.microtask(() => ref.read(libraryProvider.notifier).markRead('judg:${widget.id}'));
  }

  @override
  void dispose() {
    scroll.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final c = ref.watch(contentProvider);
    final p = context.p;
    final j = c.judgment(widget.id);
    if (j == null) return Scaffold(body: EmptyState(title: 'Judgment not found', action: 'Back', onAction: () => context.pop()));
    final next = c.judgments[(c.judgments.indexOf(j) + 1) % c.judgments.length];
    Widget block(String icon, String label, String text, {Color? bg, Color? fg}) => Container(
          width: double.infinity,
          margin: const EdgeInsets.only(bottom: 12),
          padding: const EdgeInsets.all(16),
          decoration: BoxDecoration(color: bg ?? p.surface, borderRadius: BorderRadius.circular(16), border: bg == null ? Border.all(color: p.border) : null),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [Sym(icon, size: 18, color: fg ?? p.primary), const SizedBox(width: 6), Text(label, style: AppText.caption(color: fg ?? p.muted).copyWith(letterSpacing: 0.9))]),
            const SizedBox(height: 8),
            Text(text, style: AppText.bodyText(color: bg == null ? p.ink : AppColors.ink)),
          ]),
        );
    return Scaffold(
      body: SafeArea(
        child: Column(
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(4, 8, 4, 0),
              child: Row(children: [
                RoundIconButton('arrow_back', label: 'Back', color: p.ink, onTap: () => context.pop()),
                Expanded(child: BarProgress(value: progress, height: 6)),
                const SizedBox(width: 8),
                BookmarkButton('judg:${j.id}'),
                RoundIconButton('ios_share', label: 'Share', onTap: () {
                  Clipboard.setData(ClipboardData(text: '${j.title} ${j.citation}'));
                  showToast(context, 'Citation copied', icon: 'content_copy');
                }),
              ]),
            ),
            Expanded(
              child: ListView(
                controller: scroll,
                padding: const EdgeInsets.fromLTRB(20, 12, 20, 24),
                children: [
                  Text('${j.court.toUpperCase()} · ${j.date.toUpperCase()}', style: AppText.caption(color: p.primary).copyWith(letterSpacing: 0.9)),
                  const SizedBox(height: 8),
                  Semantics(header: true, child: Text(j.title, style: AppText.heading(26, color: p.ink, height: 1.2))),
                  const SizedBox(height: 12),
                  Wrap(spacing: 8, runSpacing: 8, children: [for (final t in [j.bench, j.outcome, j.citation]) if (t.isNotEmpty) Container(padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6), decoration: BoxDecoration(color: p.surface, borderRadius: BorderRadius.circular(999), border: Border.all(color: p.border)), child: Text(t, style: AppText.caption(color: p.ink))) ]),
                  const SizedBox(height: 18),
                  block('description', 'FACTS', j.facts),
                  block('help', 'ISSUE', j.issue),
                  block('check_circle', 'HELD', j.held, bg: p.dark ? const Color(0xFF14382C) : AppColors.mintWash, fg: AppColors.mintTextDark),
                  block('lightbulb', 'WHY IT MATTERS', j.whyItMatters, bg: AppColors.amberWash, fg: AppColors.ink),
                  const SizedBox(height: 4),
                  Row(children: [
                    Expanded(child: AppButton('Quiz me · ${j.quizQs} Qs', height: 52, onPressed: () => launchQuiz(context, ref, QuizPlans.judgment(j)))),
                    const SizedBox(width: 10),
                    Expanded(child: AppButton('Ask Senior', kind: BtnKind.outline, height: 52, icon: 'chat', onPressed: () => context.push(R.ask, extra: 'Explain ${j.title.split(' v.').first} simply'))),
                  ]),
                  const SizedBox(height: 18),
                  Text('Read next', style: AppText.heading(14, color: p.muted)),
                  const SizedBox(height: 8),
                  _JudgmentRow(next),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// Know-your-rights pack with an English / Hindi toggle.
class RightsScreen extends ConsumerStatefulWidget {
  const RightsScreen({super.key, required this.id});
  final String id;

  @override
  ConsumerState<RightsScreen> createState() => _RightsState();
}

class _RightsState extends ConsumerState<RightsScreen> {
  late bool hindi = ref.read(settingsProvider).lang == 'hi' || ref.read(settingsProvider).hindiRights;

  @override
  Widget build(BuildContext context) {
    final c = ref.watch(contentProvider);
    final p = context.p;
    final pack = c.rightsPack(widget.id);
    if (pack == null) return Scaffold(body: EmptyState(title: 'Pack not found', action: 'Back', onAction: () => context.pop()));
    final lang = hindi ? 'hi' : 'en';
    return PageScaffold(
      title: '',
      titleWidget: const SizedBox.shrink(),
      actions: [
        Container(
          margin: const EdgeInsets.only(right: 8),
          padding: const EdgeInsets.all(3),
          decoration: BoxDecoration(color: p.primaryTint, borderRadius: BorderRadius.circular(999)),
          child: Row(mainAxisSize: MainAxisSize.min, children: [
            for (final (l, label) in const [('en', 'English'), ('hi', 'हिंदी')])
              Pressable(
                onTap: () {
                  setState(() => hindi = l == 'hi');
                  ref.read(settingsProvider.notifier).update((s) => s.copyWith(hindiRights: l == 'hi'));
                },
                child: Container(
                  constraints: const BoxConstraints(minWidth: 64, minHeight: 36),
                  alignment: Alignment.center,
                  padding: const EdgeInsets.symmetric(horizontal: 12),
                  decoration: BoxDecoration(color: lang == l ? p.surface : Colors.transparent, borderRadius: BorderRadius.circular(999)),
                  child: Text(label, style: AppText.heading(13, w: FontWeight.w700, color: lang == l ? p.ink : p.muted)),
                ),
              ),
          ]),
        ),
      ],
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(children: [
            Container(width: 52, height: 52, decoration: BoxDecoration(color: p.primaryTint, borderRadius: BorderRadius.circular(14)), child: Sym(pack.icon, size: 28, color: p.primary)),
            const SizedBox(width: 12),
            Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(pack.title.of(lang), style: AppText.h1(color: p.ink)), Text(pack.subtitle, style: AppText.small(color: p.muted, w: FontWeight.w400))])),
          ]),
          const SizedBox(height: 16),
          for (final (i, it) in pack.items.indexed) ...[
            ExpandCard(
              title: it.q.of(lang),
              initiallyOpen: i == 0,
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(it.a.of(lang), style: AppText.bodyText(color: p.ink)),
                if (it.refs.isNotEmpty) ...[const SizedBox(height: 10), RefChips(it.refs, onTap: (r) => openReference(context, ref, r))],
              ]),
            ),
            const SizedBox(height: 8),
          ],
          const SizedBox(height: 10),
          Container(
            padding: const EdgeInsets.all(14),
            decoration: BoxDecoration(color: AppColors.amberWash, borderRadius: BorderRadius.circular(14)),
            child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              const Sym('info', size: 20, color: AppColors.coinGold, fill: true),
              const SizedBox(width: 10),
              Expanded(child: Text(hindi ? 'यह सामान्य जानकारी है, कानूनी सलाह नहीं। अपनी स्थिति के लिए वकील से परामर्श करें।' : 'This is general information, not legal advice. Talk to a lawyer about your situation.', style: AppText.small(color: AppColors.ink, w: FontWeight.w500))),
            ]),
          ),
        ],
      ),
    );
  }
}

/// News, High Court update or article.
class ArticleScreen extends ConsumerStatefulWidget {
  const ArticleScreen({super.key, required this.id});
  final String id;

  @override
  ConsumerState<ArticleScreen> createState() => _ArticleState();
}

class _ArticleState extends ConsumerState<ArticleScreen> {
  @override
  void initState() {
    super.initState();
    Future.microtask(() => ref.read(libraryProvider.notifier).markRead('feed:${widget.id}'));
  }

  @override
  Widget build(BuildContext context) {
    final c = ref.watch(contentProvider);
    final p = context.p;
    final lib = ref.watch(libraryProvider);
    final f = c.feedItem(widget.id);
    if (f == null) return Scaffold(body: EmptyState(title: 'Article not found', action: 'Back', onAction: () => context.pop()));
    final related = [for (final x in c.feed) if (x.id != f.id && (x.kind == f.kind || x.tags.any(f.tags.contains))) x].take(2);
    final read = lib.isRead('feed:${f.id}');
    return PageScaffold(
      title: '',
      titleWidget: const SizedBox.shrink(),
      actions: [
        BookmarkButton('feed:${f.id}'),
        RoundIconButton('ios_share', label: 'Share', onTap: () {
          Clipboard.setData(ClipboardData(text: 'https://nyayakural.app/a/${f.id}'));
          showToast(context, 'Link copied', icon: 'link');
        }),
      ],
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text((f.court.isEmpty ? f.kind.label : f.court).toUpperCase(), style: AppText.caption(color: p.primary).copyWith(letterSpacing: 0.9)),
          const SizedBox(height: 8),
          Semantics(header: true, child: Text(f.title, style: AppText.heading(24, color: p.ink, height: 1.25))),
          const SizedBox(height: 10),
          Row(children: [Sym('calendar_today', size: 14, color: p.iconMuted), const SizedBox(width: 4), Text('${f.date} · ${f.readMin} min read · ${f.source}', style: AppText.caption(color: p.muted, w: FontWeight.w500))]),
          const SizedBox(height: 16),
          for (final para in f.body) Padding(padding: const EdgeInsets.only(bottom: 14), child: Text(para, style: AppText.body(16, color: p.ink, height: 1.65))),
          if (f.takeaway.isNotEmpty)
            Container(
              width: double.infinity,
              padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(color: AppColors.amberWash, borderRadius: BorderRadius.circular(14)),
              child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                const Sym('lightbulb', size: 20, color: AppColors.coinGold, fill: true),
                const SizedBox(width: 10),
                Expanded(child: Text('Key takeaway: ${f.takeaway}', style: AppText.body(14, w: FontWeight.w600, color: AppColors.ink, height: 1.4))),
              ]),
            ),
          if (f.tags.isNotEmpty) ...[const SizedBox(height: 14), Wrap(spacing: 8, children: [for (final t in f.tags) TagChip(t)])],
          const SizedBox(height: 18),
          Row(children: [
            Expanded(child: AppButton(read ? 'Mark as unread' : 'Mark as read', kind: BtnKind.outline, height: 48, onPressed: () => ref.read(libraryProvider.notifier).toggleRead('feed:${f.id}'))),
            const SizedBox(width: 10),
            Expanded(child: AppButton('Ask Senior', kind: BtnKind.tint, height: 48, icon: 'chat', onPressed: () => context.push(R.ask, extra: 'Explain: ${f.title}'))),
          ]),
          if (related.isNotEmpty) ...[
            const SizedBox(height: 22),
            Text('Related', style: AppText.heading(14, color: p.muted)),
            const SizedBox(height: 8),
            for (final r in related) Padding(padding: const EdgeInsets.only(bottom: 8), child: FeedCard(item: r, compact: true)),
          ],
        ],
      ),
    );
  }
}

/// High Court updates (court filter) or news feed.
class FeedListScreen extends ConsumerStatefulWidget {
  const FeedListScreen({super.key, required this.courts});
  final bool courts;

  @override
  ConsumerState<FeedListScreen> createState() => _FeedListState();
}

class _FeedListState extends ConsumerState<FeedListScreen> {
  String court = 'All';
  String q = '';
  bool unreadOnly = false;

  @override
  Widget build(BuildContext context) {
    final c = ref.watch(contentProvider);
    final lib = ref.watch(libraryProvider);
    final p = context.p;
    final base = [for (final f in c.feed) if (widget.courts ? f.court.isNotEmpty : (f.kind == FeedKind.news || f.kind == FeedKind.article || f.kind == FeedKind.bill)) f];
    final courts = ['All', ...{for (final f in base) if (f.court.isNotEmpty) f.court}];
    final list = [
      for (final f in base)
        if ((court == 'All' || f.court == court) && (q.isEmpty || '${f.title} ${f.summary} ${f.tags.join(' ')}'.toLowerCase().contains(q.toLowerCase())) && (!unreadOnly || !lib.isRead('feed:${f.id}'))) f
    ];
    return PageScaffold(
      title: widget.courts ? 'High Court updates' : 'Legal news and articles',
      actions: [
        TextButton(onPressed: () {
          ref.read(libraryProvider.notifier).markAllRead([for (final f in base) 'feed:${f.id}']);
          showToast(context, 'All marked as read', icon: 'done_all');
        }, child: Text('Mark all read', style: AppText.heading(13, w: FontWeight.w700, color: p.primary))),
      ],
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          AppField(hint: 'Search updates', icon: 'search', onChanged: (v) => setState(() => q = v)),
          const SizedBox(height: 12),
          if (widget.courts)
            SingleChildScrollView(
              scrollDirection: Axis.horizontal,
              child: Row(children: [for (final ct in courts) ...[FilterPill(ct.replaceAll(' High Court', '').replaceAll(' of India', ''), selected: court == ct, onTap: () => setState(() => court = ct)), const SizedBox(width: 8)]]),
            ),
          const SizedBox(height: 8),
          Row(children: [
            Text('${list.length} updates', style: AppText.small(color: p.muted)),
            const Spacer(),
            Text('Unread only', style: AppText.small(color: p.ink, w: FontWeight.w600)),
            Switch(value: unreadOnly, onChanged: (v) => setState(() => unreadOnly = v)),
          ]),
          if (list.isEmpty) const EmptyState(title: 'All caught up', message: 'No updates match your filters.', asset: Img.owlCelebrate),
          for (final f in list) Padding(padding: const EdgeInsets.only(bottom: 8), child: FeedCard(item: f)),
        ],
      ),
    );
  }
}

/// Daily legal tips list.
class TipsScreen extends ConsumerWidget {
  const TipsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final c = ref.watch(contentProvider);
    final p = context.p;
    return PageScaffold(
      title: 'Daily legal tips',
      child: Column(children: [
        for (final t in c.tips) Padding(
          padding: const EdgeInsets.only(bottom: 8),
          child: AppCard(
            onTap: () => context.push(R.tip(t.id)),
            padding: const EdgeInsets.all(14),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [Text(t.category.toUpperCase(), style: AppText.caption(color: p.muted).copyWith(letterSpacing: 0.8)), const Spacer(), Text(t.date, style: AppText.caption(color: p.muted, w: FontWeight.w500))]),
              const SizedBox(height: 6),
              Text(t.title, style: AppText.heading(16, color: p.ink, height: 1.3)),
              const SizedBox(height: 4),
              Text(t.ref, style: AppText.caption(color: p.primaryText, w: FontWeight.w700)),
            ]),
          ),
        ),
      ]),
    );
  }
}

class TipScreen extends ConsumerStatefulWidget {
  const TipScreen({super.key, required this.id});
  final String id;

  @override
  ConsumerState<TipScreen> createState() => _TipState();
}

class _TipState extends ConsumerState<TipScreen> {
  @override
  void initState() {
    super.initState();
    Future.microtask(() => ref.read(libraryProvider.notifier).markRead('tip:${widget.id}'));
  }

  @override
  Widget build(BuildContext context) {
    final c = ref.watch(contentProvider);
    final p = context.p;
    final t = c.tip(widget.id);
    if (t == null) return Scaffold(body: EmptyState(title: 'Tip not found', action: 'Back', onAction: () => context.pop()));
    final i = c.tips.indexOf(t);
    final next = c.tips[(i + 1) % c.tips.length];
    return PageScaffold(
      title: 'Legal tip',
      actions: [BookmarkButton('tip:${t.id}')],
      bottom: AppButton('Next tip', trailing: 'arrow_forward', onPressed: () => context.pushReplacement(R.tip(next.id))),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Center(child: const Pic(Img.owlPoint, size: 130)),
          Text(t.category.toUpperCase(), style: AppText.caption(color: p.primary).copyWith(letterSpacing: 0.9)),
          const SizedBox(height: 6),
          Text(t.title, style: AppText.heading(24, color: p.ink, height: 1.25)),
          const SizedBox(height: 12),
          Text(t.body, style: AppText.body(16, color: p.ink, height: 1.6)),
          if (t.example.isNotEmpty) ...[
            const SizedBox(height: 14),
            Container(
              width: double.infinity,
              padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(color: AppColors.amberWash, borderRadius: BorderRadius.circular(14)),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text('EXAMPLE', style: AppText.caption(color: AppColors.ink).copyWith(letterSpacing: 0.9)), const SizedBox(height: 6), Text(t.example, style: AppText.body(14, color: AppColors.ink, height: 1.5))]),
            ),
          ],
          const SizedBox(height: 14),
          Wrap(spacing: 8, children: [TagChip(t.ref)]),
          const SizedBox(height: 14),
          AppButton('Ask Senior about this', kind: BtnKind.tint, height: 48, icon: 'chat', onPressed: () => context.push(R.ask, extra: 'Explain: ${t.title}')),
        ],
      ),
    );
  }
}

/// Saved content with tabs.
class SavedScreen extends ConsumerStatefulWidget {
  const SavedScreen({super.key});

  @override
  ConsumerState<SavedScreen> createState() => _SavedState();
}

class _SavedState extends ConsumerState<SavedScreen> {
  int tab = 0;
  static const _tabs = [('q', 'Questions'), ('law', 'Laws'), ('feed', 'Updates'), ('judg', 'Judgments'), ('tip', 'Tips')];

  @override
  Widget build(BuildContext context) {
    final c = ref.watch(contentProvider);
    final lib = ref.watch(libraryProvider);
    final p = context.p;
    final prefix = _tabs[tab].$1;
    final ids = lib.ofType(prefix).toList();
    final counts = [for (final t in _tabs) lib.ofType(t.$1).length];
    final rows = <Widget>[];
    for (final id in ids) {
      switch (prefix) {
        case 'q':
          final q = c.question(id);
          if (q != null) {
            rows.add(_SavedRow(title: q.stem, sub: '${c.subject(q.subjectId)?.code ?? ''} · ${q.topic}', onTap: () => launchQuiz(context, ref, QuizConfig(kind: QuizKind.practice, title: 'Saved question', chip: q.topic, questionIds: [q.id], minutes: 1, backRoute: R.saved)), onRemove: () => ref.read(libraryProvider.notifier).toggleSaved('q:$id')));
          }
        case 'law':
          for (final a in c.acts) {
            for (final s in a.sections) {
              if (s.id == id) rows.add(_SavedRow(title: s.title, sub: '${a.code} ${a.id == 'coi' ? 'Art.' : 'Sec.'} ${s.number}', onTap: () => context.push(R.section(a.id, s.id)), onRemove: () => ref.read(libraryProvider.notifier).toggleSaved('law:$id')));
            }
          }
        case 'feed':
          final f = c.feedItem(id);
          if (f != null) rows.add(_SavedRow(title: f.title, sub: '${f.court.isEmpty ? f.kind.label : f.court} · ${f.date}', onTap: () => context.push(R.article(f.id)), onRemove: () => ref.read(libraryProvider.notifier).toggleSaved('feed:$id')));
        case 'judg':
          final j = c.judgment(id);
          if (j != null) rows.add(_SavedRow(title: j.title, sub: '${j.court.replaceAll(' of India', '')} · ${j.date}', onTap: () => context.push(R.judgment(j.id)), onRemove: () => ref.read(libraryProvider.notifier).toggleSaved('judg:$id')));
        case 'tip':
          final t = c.tip(id);
          if (t != null) rows.add(_SavedRow(title: t.title, sub: t.ref, onTap: () => context.push(R.tip(t.id)), onRemove: () => ref.read(libraryProvider.notifier).toggleSaved('tip:$id')));
      }
    }
    return PageScaffold(
      title: context.t('Saved'),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            child: Row(children: [for (final (i, t) in _tabs.indexed) ...[FilterPill(t.$2, count: counts[i], selected: tab == i, onTap: () => setState(() => tab = i)), const SizedBox(width: 8)]]),
          ),
          const SizedBox(height: 14),
          if (rows.isEmpty) EmptyState(title: 'Nothing saved yet', message: 'Tap the bookmark icon on any ${_tabs[tab].$2.toLowerCase().replaceAll('s', '')} to keep it here.', asset: Img.owlThink),
          ...rows,
          const SizedBox(height: 4),
          if (rows.isNotEmpty) Center(child: Text('Tap the bookmark to remove', style: AppText.caption(color: p.muted, w: FontWeight.w500))),
        ],
      ),
    );
  }
}

class _SavedRow extends StatelessWidget {
  const _SavedRow({required this.title, required this.sub, required this.onTap, required this.onRemove});
  final String title;
  final String sub;
  final VoidCallback onTap;
  final VoidCallback onRemove;

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: AppCard(
        onTap: onTap,
        padding: const EdgeInsets.fromLTRB(14, 10, 4, 10),
        child: Row(children: [
          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(title, maxLines: 2, overflow: TextOverflow.ellipsis, style: AppText.body(15, w: FontWeight.w600, color: p.ink, height: 1.3)), Text(sub, style: AppText.caption(color: p.muted, w: FontWeight.w500))])),
          RoundIconButton('bookmark', fill: true, color: p.primary, label: 'Remove bookmark', onTap: onRemove),
        ]),
      ),
    );
  }
}
