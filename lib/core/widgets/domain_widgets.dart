import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../app/routes.dart';
import '../../data/models/learning.dart';
import '../../state/app_state.dart';
import '../../state/progress_state.dart';
import '../theme/app_colors.dart';
import '../theme/app_text.dart';
import 'buttons.dart';
import 'coin_counter.dart';
import '../motion/motion.dart';
import 'effects.dart';
import 'feedback.dart';
import 'media.dart';
import 'pressable.dart';
import 'sym.dart';

/// Top row on Home: avatar, league pill, streak, coins, bell.
class HeaderStats extends ConsumerWidget {
  const HeaderStats({super.key, this.leagueLocked = false, this.streakAtRisk = false, this.streakOverride, this.coinsOverride});

  final bool leagueLocked;
  final bool streakAtRisk;
  final int? streakOverride;
  final int? coinsOverride;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final p = context.p;
    final user = ref.watch(userProvider);
    final c = ref.watch(contentProvider);
    final read = ref.watch(inboxReadProvider);
    final unread = c.notifications.where((n) => !read.contains(n.id)).length;
    final tier = LeagueTier.values[user.leagueIndex.clamp(0, 5)];
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 10, 8, 0),
      child: Row(
        children: [
          Pressable(onTap: () => context.go(R.profile), semanticLabel: 'Profile', child: Avatar(user.name, size: 40)),
          const SizedBox(width: 10),
          Pressable(
            onTap: () => leagueLocked ? showToast(context, 'Finish lesson 1 to unlock leagues', icon: 'lock') : context.go(R.arena),
            child: Container(
              height: 36,
              padding: const EdgeInsets.symmetric(horizontal: 10),
              decoration: BoxDecoration(color: p.surface, borderRadius: BorderRadius.circular(999), border: Border.all(color: p.border)),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  if (leagueLocked) Sym('lock', size: 16, color: p.iconMuted) else LeagueBadge(tier, size: 22),
                  const SizedBox(width: 6),
                  Text(leagueLocked ? 'League locked' : tier.title.replaceAll(' Court', ' Court'), style: AppText.caption(color: p.ink)),
                ],
              ),
            ),
          ),
          const Spacer(),
          _Stat(leading: FlameIcon(size: 24, lit: !streakAtRisk), value: '${streakOverride ?? user.streak}', color: streakAtRisk ? p.muted : AppColors.coral),
          const SizedBox(width: 10),
          CoinCounter(value: coinsOverride ?? user.coins, color: p.ink, animateRewards: coinsOverride == null),
          Stack(
            children: [
              RoundIconButton('notifications', label: 'Notifications', color: p.ink, onTap: () => context.push(R.notifications)),
              if (unread > 0)
                Positioned(
                  right: 10,
                  top: 10,
                  child: Container(width: 9, height: 9, decoration: BoxDecoration(color: AppColors.wrong, shape: BoxShape.circle, border: Border.all(color: p.bg, width: 1.5))),
                ),
            ],
          ),
        ],
      ),
    );
  }
}

class _Stat extends StatelessWidget {
  const _Stat({required this.leading, required this.value, required this.color});
  final Widget leading;
  final String value;
  final Color color;

  @override
  Widget build(BuildContext context) {
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        leading,
        const SizedBox(width: 3),
        Text(value, style: AppText.heading(15, w: FontWeight.w800, color: color)),
      ],
    );
  }
}

enum OptionState { idle, selected, correct, wrong, dim }

/// Quiz answer option: default, selected, correct and wrong states.
class OptionTile extends StatefulWidget {
  const OptionTile({
    super.key,
    required this.letter,
    required this.text,
    required this.state,
    this.onTap,
    this.trailing,
    this.badge,
  });

  final String letter;
  final String text;
  final OptionState state;
  final VoidCallback? onTap;
  final String? trailing;
  final String? badge;

  @override
  State<OptionTile> createState() => _OptionTileState();
}

class _OptionTileState extends State<OptionTile> with SingleTickerProviderStateMixin {
  late final AnimationController _glow = AnimationController(vsync: this, duration: const Duration(milliseconds: 520));
  late OptionState _shown = widget.state;
  int _shake = 0;

  @override
  void didUpdateWidget(OptionTile old) {
    super.didUpdateWidget(old);
    final now = widget.state;
    if (now == old.state) return;
    if (now == OptionState.wrong) {
      _shake++;
      _shown = now;
    } else if (now == OptionState.correct && old.state != OptionState.selected && !reducedMotion(context)) {
      // The right answer being revealed after a wrong pick: show it a beat later.
      Future.delayed(const Duration(milliseconds: 380), () {
        if (mounted && widget.state == OptionState.correct) {
          setState(() => _shown = OptionState.correct);
          _glow.forward(from: 0);
        }
      });
    } else {
      _shown = now;
      if (now == OptionState.correct && !reducedMotion(context)) _glow.forward(from: 0);
    }
  }

  @override
  void dispose() {
    _glow.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    final state = _shown;
    final letter = widget.letter, text = widget.text, trailing = widget.trailing, badge = widget.badge;
    late Color bg, border, fg, boxBg, boxFg, boxBorder;
    double bw = 1.5;
    FontWeight w = FontWeight.w400;
    switch (state) {
      case OptionState.idle:
      case OptionState.dim:
        bg = p.surface;
        border = p.border;
        fg = state == OptionState.dim ? p.muted : p.ink;
        boxBg = Colors.transparent;
        boxFg = p.muted;
        boxBorder = p.outline;
      case OptionState.selected:
        bg = p.primaryTintLight;
        border = p.primary;
        bw = 2;
        fg = p.primaryText;
        boxBg = p.primary;
        boxFg = Colors.white;
        boxBorder = p.primary;
        w = FontWeight.w600;
      case OptionState.correct:
        bg = p.dark ? const Color(0xFF14382C) : AppColors.mintWash;
        border = AppColors.mint;
        bw = 2;
        fg = p.dark ? Colors.white : AppColors.mintTextDark;
        boxBg = AppColors.mint;
        boxFg = Colors.white;
        boxBorder = AppColors.mint;
        w = FontWeight.w600;
      case OptionState.wrong:
        bg = p.dark ? const Color(0xFF4A1F2B) : AppColors.wrongWash;
        border = AppColors.wrong;
        bw = 2;
        fg = p.dark ? Colors.white : AppColors.wrongText;
        boxBg = AppColors.wrong;
        boxFg = Colors.white;
        boxBorder = AppColors.wrong;
        w = FontWeight.w600;
    }
    final icon = state == OptionState.correct ? 'check' : (state == OptionState.wrong ? 'close' : null);
    return Semantics(
      inMutuallyExclusiveGroup: true,
      selected: state == OptionState.selected,
      label: 'Option $letter: $text',
      child: Pressable(
        onTap: widget.onTap,
        scale: 0.985,
        child: Shake(
          trigger: _shake,
          child: AnimatedBuilder(
          animation: _glow,
          builder: (context, child) => DecoratedBox(
            decoration: BoxDecoration(borderRadius: BorderRadius.circular(14), boxShadow: _glow.isAnimating ? [BoxShadow(color: AppColors.mint.withValues(alpha: 0.45 * (1 - _glow.value)), blurRadius: 14, spreadRadius: 6 * _glow.value)] : null),
            child: child,
          ),
          child: AnimatedContainer(
          duration: const Duration(milliseconds: 160),
          constraints: const BoxConstraints(minHeight: 58),
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
          decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(14), border: Border.all(color: border, width: bw)),
          child: Row(
            children: [
              Container(
                width: 30,
                height: 30,
                alignment: Alignment.center,
                decoration: BoxDecoration(color: boxBg, borderRadius: BorderRadius.circular(8), border: Border.all(color: boxBorder, width: 1.5)),
                child: state == OptionState.correct ? AnimatedCheck(size: 18, color: boxFg) : icon != null ? Sym(icon, size: 18, color: boxFg) : Text(letter, style: AppText.heading(13, w: FontWeight.w700, color: boxFg)),
              ),
              const SizedBox(width: 12),
              Expanded(child: Text(text, style: AppText.body(15, w: w, color: fg, height: 1.35))),
              if (trailing != null) ...[const SizedBox(width: 8), Text(trailing, style: AppText.caption(color: fg, w: FontWeight.w600))],
              if (badge != null) ...[const SizedBox(width: 8), Text(badge, style: AppText.caption(color: fg, w: FontWeight.w600))],
            ],
          ),
        ),
        ),
        ),
      ),
    );
  }
}

/// Section / case references as small chips ("BNS Sec. 100").
class RefChips extends StatelessWidget {
  const RefChips(this.refs, {super.key, this.onTap});
  final List<String> refs;
  final ValueChanged<String>? onTap;

  @override
  Widget build(BuildContext context) {
    if (refs.isEmpty) return const SizedBox.shrink();
    final p = context.p;
    return Wrap(
      spacing: 6,
      runSpacing: 6,
      children: [
        for (final r in refs)
          Pressable(
            onTap: onTap == null ? null : () => onTap!(r),
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
              decoration: BoxDecoration(color: p.surface, borderRadius: BorderRadius.circular(999), border: Border.all(color: p.border)),
              child: Text(r, style: AppText.caption(color: p.primaryText, w: FontWeight.w700)),
            ),
          ),
      ],
    );
  }
}

/// Bookmark toggle backed by [libraryProvider].
class BookmarkButton extends ConsumerWidget {
  const BookmarkButton(this.itemKey, {super.key, this.color});
  final String itemKey;
  final Color? color;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final saved = ref.watch(libraryProvider).isSaved(itemKey);
    return RoundIconButton(
      'bookmark',
      fill: saved,
      color: saved ? context.p.primary : (color ?? context.p.muted),
      label: saved ? 'Remove bookmark' : 'Bookmark',
      onTap: () {
        final now = ref.read(libraryProvider.notifier).toggleSaved(itemKey);
        showToast(context, now ? 'Saved to bookmarks' : 'Removed from bookmarks', icon: 'bookmark');
      },
    );
  }
}

/// Accordion row (rights pack Q&A).
class ExpandCard extends StatefulWidget {
  const ExpandCard({super.key, required this.title, required this.child, this.initiallyOpen = false});
  final String title;
  final Widget child;
  final bool initiallyOpen;

  @override
  State<ExpandCard> createState() => _ExpandCardState();
}

class _ExpandCardState extends State<ExpandCard> {
  late bool open = widget.initiallyOpen;

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    return Container(
      decoration: BoxDecoration(color: p.surface, borderRadius: BorderRadius.circular(16), border: Border.all(color: p.border)),
      child: Column(
        children: [
          Pressable(
            onTap: () => setState(() => open = !open),
            scale: 0.99,
            child: Padding(
              padding: const EdgeInsets.fromLTRB(16, 14, 12, 14),
              child: Row(
                children: [
                  Expanded(child: Text(widget.title, style: AppText.heading(15, w: FontWeight.w700, color: p.ink, height: 1.3))),
                  AnimatedRotation(turns: open ? 0.5 : 0, duration: const Duration(milliseconds: 200), child: Sym('expand_more', size: 24, color: p.muted)),
                ],
              ),
            ),
          ),
          AnimatedSize(
            duration: const Duration(milliseconds: 220),
            curve: Curves.easeOutCubic,
            alignment: Alignment.topCenter,
            child: open ? Padding(padding: const EdgeInsets.fromLTRB(16, 0, 16, 16), child: SizedBox(width: double.infinity, child: widget.child)) : const SizedBox(width: double.infinity),
          ),
        ],
      ),
    );
  }
}

/// Passage block shown above passage-based questions.
class PassageCard extends StatefulWidget {
  const PassageCard(this.passage, {super.key, this.collapsible = true});
  final Passage passage;
  final bool collapsible;

  @override
  State<PassageCard> createState() => _PassageCardState();
}

class _PassageCardState extends State<PassageCard> {
  bool open = true;

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    return Container(
      width: double.infinity,
      decoration: BoxDecoration(color: p.surface, borderRadius: BorderRadius.circular(16), border: Border.all(color: p.border)),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Pressable(
            onTap: widget.collapsible ? () => setState(() => open = !open) : null,
            child: Padding(
              padding: const EdgeInsets.fromLTRB(14, 10, 8, 10),
              child: Row(
                children: [
                  Sym('article', size: 18, color: p.primary),
                  const SizedBox(width: 8),
                  Expanded(child: Text(widget.passage.title, style: AppText.heading(13, w: FontWeight.w700, color: p.primaryText))),
                  if (widget.collapsible)
                    Text(open ? 'Hide' : 'Show passage', style: AppText.caption(color: p.primary, w: FontWeight.w700)),
                  const SizedBox(width: 6),
                ],
              ),
            ),
          ),
          if (open)
            ConstrainedBox(
              constraints: const BoxConstraints(maxHeight: 230),
              child: Scrollbar(
                child: SingleChildScrollView(
                  padding: const EdgeInsets.fromLTRB(14, 0, 14, 14),
                  child: Text(widget.passage.text, style: AppText.body(14, color: p.ink, height: 1.55)),
                ),
              ),
            ),
        ],
      ),
    );
  }
}

/// Opens a source reference ("BNS Sec. 101") in the law library when possible.
void openReference(BuildContext context, WidgetRef ref, String reference) {
  final c = ref.read(contentProvider);
  final m = RegExp(r'^(BNS|BNSS|BSA|ICA)\s+Sec\.\s+([0-9A-Za-z()]+)').firstMatch(reference);
  if (m != null) {
    final act = c.act(m.group(1)!.toLowerCase());
    final num = m.group(2)!;
    if (act != null) {
      for (final s in act.sections) {
        if (s.number == num || s.number.startsWith('$num(')) {
          context.push(R.section(act.id, s.id));
          return;
        }
      }
    }
  }
  final a = RegExp(r'Art\.\s+([0-9A-Za-z()]+)').firstMatch(reference);
  if (a != null && reference.startsWith('Constitution')) {
    final act = c.act('coi');
    final num = a.group(1)!;
    if (act != null) {
      for (final s in act.sections) {
        if (s.number == num || num.startsWith('${s.number}(')) {
          context.push(R.section(act.id, s.id));
          return;
        }
      }
    }
  }
  showToast(context, reference, icon: 'menu_book');
}
