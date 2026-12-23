import 'dart:async';

import 'package:flutter_animate/flutter_animate.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../app/routes.dart';
import '../../core/constants/assets.dart';
import '../../core/l10n/strings.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_text.dart';
import '../../core/widgets/buttons.dart';
import '../../core/widgets/feedback.dart';
import '../../core/widgets/effects.dart';
import '../../core/widgets/media.dart';
import '../../core/widgets/pressable.dart';
import '../../core/widgets/progress.dart';
import '../../core/widgets/scaffolds.dart';
import '../../core/widgets/surfaces.dart';
import '../../core/widgets/sym.dart';
import '../../data/mock/mock_user_arena.dart' show careerRanks;
import '../../data/remote/backend_auth.dart';
import '../../data/models/user.dart';
import '../../state/app_state.dart';
import '../../state/chat_state.dart';
import '../../state/arena_server_state.dart';
import '../../state/progress_state.dart';
import '../../state/server_sync.dart';
import '../onboarding/onboarding_screens.dart' show formatTime;

String _fmt(int n) => n >= 1000 ? '${(n / 1000).toStringAsFixed(n >= 10000 ? 0 : 1)}k' : '$n';

/// Profile tab.
class ProfileScreen extends ConsumerWidget {
  const ProfileScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final p = context.p;
    final u = ref.watch(userProvider);
    final c = ref.watch(contentProvider);
    final lib = ref.watch(libraryProvider);
    final attempts = ref.watch(attemptsProvider);
    final goal = c.goal(ref.watch(settingsProvider.select((s) => s.goalId)));
    final tier = LeagueTier.values[u.leagueIndex.clamp(0, 5)];
    final rank = careerRanks[(u.lifetimeXp ~/ 4000).clamp(0, careerRanks.length - 1)];
    final achs = ref.watch(achievementsProvider);
    final earned = achs.where((a) => a.earned).length;
    return Scaffold(
      body: SafeArea(
        bottom: false,
        child: ListView(
          padding: const EdgeInsets.fromLTRB(16, 0, 16, 24),
          children: [
            TabTitle(context.t('Profile'), actions: [
              RoundIconButton('settings', label: 'Settings', color: p.ink, onTap: () => context.push(R.settings)),
            ]),
            AppCard(
              padding: const EdgeInsets.all(16),
              child: Column(children: [
                Row(children: [
                  Avatar(u.name, size: 72, ring: u.isPro),
                  const SizedBox(width: 14),
                  Expanded(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text(u.name, style: AppText.h1(color: p.ink)),
                      Text('${u.handle} · ${u.city}', style: AppText.small(color: p.muted)),
                      const SizedBox(height: 6),
                      Wrap(spacing: 6, runSpacing: 6, children: [TagChip(rank), TagChip('${goal.code} aspirant', bg: AppColors.amberWash, fg: AppColors.ink)]),
                    ]),
                  ),
                ]),
                if (u.bio.isNotEmpty) ...[const SizedBox(height: 12), Align(alignment: Alignment.centerLeft, child: Text(u.bio, style: AppText.bodyText(color: p.ink)))],
                const SizedBox(height: 14),
                Row(children: [
                  Expanded(child: _Mini('${u.followers}', 'Followers')),
                  Expanded(child: _Mini('${u.following}', 'Following')),
                  Expanded(child: _Mini(u.joined, 'Joined')),
                ]),
                const SizedBox(height: 14),
                AppButton('Edit profile', kind: BtnKind.outline, height: 46, icon: 'edit', onPressed: () => context.push(R.editProfile)),
              ]),
            ),
            const SizedBox(height: 12),
            if (!u.isPro)
              Pressable(
                onTap: () => context.push(R.pro),
                child: Container(
                  padding: const EdgeInsets.all(16),
                  decoration: BoxDecoration(color: AppColors.ink, borderRadius: BorderRadius.circular(20)),
                  child: Row(children: [
                    const Pic(Img.rewardChest, size: 56),
                    const SizedBox(width: 12),
                    Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text('Go Pro', style: AppText.heading(18, color: AppColors.yellow)), Text('Unlimited practice, full mocks, no ads.', style: AppText.small(color: Colors.white.withValues(alpha: 0.85), w: FontWeight.w400))])),
                    const Sym('chevron_right', size: 24, color: Colors.white),
                  ]),
                ),
              )
            else
              AppCard(color: AppColors.amberWash, borderColor: AppColors.yellow, child: Row(children: [const Sym('workspace_premium', size: 26, color: AppColors.coinGold, fill: true), const SizedBox(width: 12), Text('Nyaya Kural Pro is active', style: AppText.heading(15, color: AppColors.ink))])),
            const SizedBox(height: 14),
            GridView.count(
              crossAxisCount: 2,
              shrinkWrap: true,
              physics: const NeverScrollableScrollPhysics(),
              mainAxisSpacing: 10,
              crossAxisSpacing: 10,
              childAspectRatio: 2.1,
              children: [
                _StatCard(icon: const FlameIcon(size: 28), value: '${u.streak}', label: 'Day streak · best ${u.bestStreak}'),
                _StatCard(icon: const Sym('bolt', size: 28, color: AppColors.yellow, fill: true), value: _fmt(u.lifetimeXp), label: 'Total XP'),
                _StatCard(icon: LeagueBadge(tier, size: 28), value: tier.title.split(' ').first, label: 'Current league'),
                _StatCard(icon: const Sym('target', size: 28, color: AppColors.mint), value: '${(u.accuracy * 100).round()}%', label: 'Accuracy'),
              ],
            ),
            const SizedBox(height: 18),
            Row(children: [
              Expanded(child: Text('Achievements', style: AppText.h2(color: p.ink))),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                decoration: BoxDecoration(color: AppColors.amberWash, borderRadius: BorderRadius.circular(999)),
                child: Row(mainAxisSize: MainAxisSize.min, children: [
                  const Sym('star', size: 14, color: AppColors.coinGold, fill: true),
                  const SizedBox(width: 4),
                  Text('$earned/${achs.length}', style: AppText.caption(color: AppColors.ink)),
                ]),
              ),
              const SizedBox(width: 6),
              Pressable(
                onTap: () => context.push(R.collection),
                child: ConstrainedBox(
                  constraints: const BoxConstraints(minHeight: 44, minWidth: 52),
                  child: Center(child: Text('See all', style: AppText.heading(13, w: FontWeight.w700, color: p.primary))),
                ),
              ),
            ]),
            SizedBox(
              height: 150,
              child: ListView.separated(
                scrollDirection: Axis.horizontal,
                itemCount: achs.length,
                separatorBuilder: (_, _) => const SizedBox(width: 10),
                itemBuilder: (_, i) => _AchievementTile(achs[i]).animate(delay: (60 * i).ms).fadeIn(duration: 300.ms).slideX(begin: 0.15, curve: Curves.easeOutCubic),
              ),
            ),
            const SizedBox(height: 18),
            GroupCard(children: [
              ListRow(icon: 'collections_bookmark', title: 'Case card collection', trailingText: '${c.caseCards.where((x) => x.collected).length}/${c.caseCards.length}', onTap: () => context.push(R.collection)),
              ListRow(icon: 'bookmarks', title: context.t('Saved'), trailingText: '${lib.saved.length}', onTap: () => context.push(R.saved)),
              ListRow(icon: 'redeem', title: 'Reward history', onTap: () => context.push(R.rewardHistory)),
              ListRow(icon: 'history', title: 'Mock exam history', trailingText: '${attempts.length}', onTap: () => context.push(R.mockHistory)),
              ListRow(icon: 'error', title: 'Mistake notebook', trailingText: '${ref.watch(progressProvider).toReview} to review', onTap: () => context.push(R.mistakes)),
              ListRow(icon: 'notifications', title: 'Notifications', onTap: () => context.push(R.notifications)),
              ListRow(icon: 'settings', title: 'Settings', onTap: () => context.push(R.settings)),
            ]),
          ],
        ),
      ),
    );
  }
}

class _Mini extends StatelessWidget {
  const _Mini(this.v, this.l);
  final String v, l;

  @override
  Widget build(BuildContext context) => Column(children: [Text(v, style: AppText.heading(17, color: context.p.ink)), Text(l, style: AppText.caption(color: context.p.muted, w: FontWeight.w500))]);
}

class _StatCard extends StatelessWidget {
  const _StatCard({required this.icon, required this.value, required this.label});
  final Widget icon;
  final String value, label;

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    return AppCard(
      padding: const EdgeInsets.symmetric(horizontal: 14),
      child: Row(children: [
        icon,
        const SizedBox(width: 10),
        Expanded(child: Column(mainAxisAlignment: MainAxisAlignment.center, crossAxisAlignment: CrossAxisAlignment.start, children: [Text(value, maxLines: 1, overflow: TextOverflow.ellipsis, style: AppText.heading(20, color: p.ink)), Text(label, maxLines: 1, overflow: TextOverflow.ellipsis, style: AppText.caption(color: p.muted, w: FontWeight.w500))])),
      ]),
    );
  }
}

class _AchievementTile extends StatelessWidget {
  const _AchievementTile(this.a);
  final Achievement a;

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    return Container(
      width: 108,
      padding: const EdgeInsets.fromLTRB(8, 12, 8, 10),
      decoration: BoxDecoration(
        color: a.earned ? AppColors.amberWash.withValues(alpha: p.dark ? 0.15 : 1) : p.surface,
        borderRadius: BorderRadius.circular(18),
        border: Border.all(color: a.earned ? AppColors.yellow : p.border, width: a.earned ? 1.5 : 1),
      ),
      child: Column(children: [
        AchievementBadge(a, size: 64),
        const SizedBox(height: 8),
        Expanded(child: Center(child: Text(a.title, maxLines: 2, textAlign: TextAlign.center, overflow: TextOverflow.ellipsis, style: AppText.caption(color: a.earned ? p.ink : p.muted).copyWith(height: 1.15)))),
        Text(a.earned ? 'Earned' : '${a.progress}/${a.target}', style: AppText.caption(color: a.earned ? AppColors.mintText : p.muted, w: FontWeight.w600).copyWith(fontSize: 11)),
      ]),
    );
  }
}

/// Medal-style badge: gold ring + artwork when earned, progress ring + faded artwork when locked.
class AchievementBadge extends StatelessWidget {
  const AchievementBadge(this.a, {super.key, this.size = 64});
  final Achievement a;
  final double size;

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    final art = (a.asset?.contains('streak-flame') ?? false) ? FlameIcon(size: size * 0.5, lit: a.earned, animate: a.earned) : a.asset != null ? Image.asset(a.asset!, width: size * 0.6, height: size * 0.6, fit: BoxFit.contain) : Sym(a.icon, size: size * 0.5, color: p.iconMuted);
    return SizedBox(
      width: size,
      height: size,
      child: Stack(alignment: Alignment.center, children: [
        Container(
          width: size,
          height: size,
          decoration: BoxDecoration(
            shape: BoxShape.circle,
            gradient: a.earned ? const LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [Color(0xFFFFE27A), Color(0xFFF2B300)]) : null,
            color: a.earned ? null : p.border.withValues(alpha: 0.6),
            boxShadow: a.earned ? [BoxShadow(color: AppColors.yellow.withValues(alpha: 0.5), blurRadius: 12, offset: const Offset(0, 4))] : null,
          ),
        ),
        if (!a.earned) SizedBox(width: size - 4, height: size - 4, child: CircularProgressIndicator(value: (a.progress / a.target).clamp(0.0, 1.0), strokeWidth: 4, strokeCap: StrokeCap.round, color: AppColors.primary, backgroundColor: Colors.transparent)),
        Container(
          width: size - 12,
          height: size - 12,
          alignment: Alignment.center,
          decoration: BoxDecoration(shape: BoxShape.circle, color: a.earned ? Colors.white.withValues(alpha: 0.85) : p.surface),
          child: Opacity(opacity: a.earned ? 1 : 0.45, child: art),
        ),
        if (a.earned) Positioned(right: 0, bottom: 0, child: Container(width: size * 0.3, height: size * 0.3, decoration: BoxDecoration(color: AppColors.mint, shape: BoxShape.circle, border: Border.all(color: Colors.white, width: 2)), child: Sym('check', size: size * 0.18, color: Colors.white))),
      ]),
    );
  }
}

/// Achievements and case cards.
class CollectionScreen extends ConsumerStatefulWidget {
  const CollectionScreen({super.key});

  @override
  ConsumerState<CollectionScreen> createState() => _CollectionState();
}

class _CollectionState extends ConsumerState<CollectionScreen> {
  int tab = 0;

  @override
  Widget build(BuildContext context) {
    final c = ref.watch(contentProvider);
    final p = context.p;
    return PageScaffold(
      title: 'Collection',
      child: Column(children: [
        SegTabs(labels: const ['Case cards', 'Achievements'], index: tab, onChanged: (i) => setState(() => tab = i)),
        const SizedBox(height: 16),
        if (tab == 0) ...[
          Text('${c.caseCards.where((x) => x.collected).length} of ${c.caseCards.length} collected. Finish a judgment quiz to earn its card.', style: AppText.small(color: p.muted, w: FontWeight.w400)),
          const SizedBox(height: 12),
          for (final k in c.caseCards)
            Padding(
              padding: const EdgeInsets.only(bottom: 10),
              child: Opacity(
                opacity: k.collected ? 1 : 0.65,
                child: Container(
                  padding: const EdgeInsets.all(16),
                  decoration: BoxDecoration(
                    color: k.collected ? (k.rare ? AppColors.ink : p.surface) : p.surface,
                    borderRadius: BorderRadius.circular(18),
                    border: Border.all(color: k.rare && k.collected ? AppColors.yellow : p.border, width: k.rare && k.collected ? 2 : 1),
                  ),
                  child: Row(children: [
                    Container(width: 52, height: 52, alignment: Alignment.center, decoration: BoxDecoration(color: k.collected ? AppColors.primary : p.border, borderRadius: BorderRadius.circular(14)), child: k.collected ? Text('${k.year}', style: AppText.heading(13, color: Colors.white)) : Sym('lock', size: 22, color: p.iconMuted)),
                    const SizedBox(width: 14),
                    Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text(k.collected ? k.title : '???', style: AppText.heading(16, color: k.collected && k.rare ? Colors.white : p.ink)),
                      const SizedBox(height: 2),
                      Text(k.collected ? k.line : k.unlockHint, style: AppText.small(color: k.collected && k.rare ? Colors.white.withValues(alpha: 0.8) : p.muted, w: FontWeight.w400)),
                    ])),
                    if (k.rare && k.collected) const Sym('star', size: 22, color: AppColors.yellow, fill: true),
                  ]),
                ),
              ),
            ),
        ] else
          for (final a in ref.watch(achievementsProvider))
            Padding(
              padding: const EdgeInsets.only(bottom: 10),
              child: AppCard(
                child: Row(children: [
                  AchievementBadge(a, size: 60),
                  const SizedBox(width: 14),
                  Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(a.title, style: AppText.heading(16, color: p.ink)),
                    Text(a.hint, style: AppText.small(color: p.muted, w: FontWeight.w400)),
                    const SizedBox(height: 8),
                    Row(children: [Expanded(child: BarProgress(value: a.progress / a.target, height: 8, color: a.earned ? AppColors.mint : AppColors.primary)), const SizedBox(width: 8), Text('${a.progress.clamp(0, a.target)}/${a.target}', style: AppText.caption(color: p.muted))]),
                  ])),
                ]),
              ),
            ),
      ]),
    );
  }
}

/// Edit profile with validation.
class EditProfileScreen extends ConsumerStatefulWidget {
  const EditProfileScreen({super.key});

  @override
  ConsumerState<EditProfileScreen> createState() => _EditState();
}

class _EditState extends ConsumerState<EditProfileScreen> {
  late final u = ref.read(userProvider);
  late final name = TextEditingController(text: u.name);
  late final handle = TextEditingController(text: u.handle);
  late final city = TextEditingController(text: u.city);
  late final college = TextEditingController(text: u.college);
  late final bio = TextEditingController(text: u.bio);
  late final email = TextEditingController(text: u.email);
  late final phone = TextEditingController(text: u.phone);
  bool tried = false;

  @override
  void dispose() {
    for (final c in [name, handle, city, college, bio, email, phone]) {
      c.dispose();
    }
    super.dispose();
  }

  String? get nameErr => tried && name.text.trim().length < 2 ? 'Enter your name' : null;
  String? get emailErr => tried && email.text.isNotEmpty && !RegExp(r'^[^@\s]+@[^@\s]+\.[^@\s]+$').hasMatch(email.text.trim()) ? 'Enter a valid email' : null;

  void save() {
    setState(() => tried = true);
    if (nameErr != null || emailErr != null) return;
    var h = handle.text.trim();
    if (h.isNotEmpty && !h.startsWith('@')) h = '@$h';
    ref.read(userProvider.notifier).edit(name: name.text.trim(), handle: h, city: city.text.trim(), bio: bio.text.trim(), college: college.text.trim(), email: email.text.trim(), phone: phone.text.trim());
    showToast(context, 'Profile updated', icon: 'check_circle');
    context.pop();
  }

  @override
  Widget build(BuildContext context) {
    return PageScaffold(
      title: 'Edit profile',
      bottom: AppButton('Save changes', onPressed: save),
      child: Column(children: [
        Center(child: Stack(children: [
          Avatar(name.text, size: 96),
          Positioned(right: 0, bottom: 0, child: Container(width: 32, height: 32, decoration: BoxDecoration(color: context.p.primary, shape: BoxShape.circle, border: Border.all(color: context.p.bg, width: 2)), child: const Sym('photo_camera', size: 16, color: Colors.white))),
        ])),
        const SizedBox(height: 20),
        AppField(label: 'Full name', controller: name, error: nameErr, onChanged: (_) => setState(() {})),
        const SizedBox(height: 14),
        AppField(label: 'Username', controller: handle),
        const SizedBox(height: 14),
        AppField(label: 'City', controller: city, icon: 'place'),
        const SizedBox(height: 14),
        AppField(label: 'School or college', controller: college, icon: 'school'),
        const SizedBox(height: 14),
        AppField(label: 'Bio', controller: bio, maxLength: 80),
        const SizedBox(height: 14),
        AppField(label: 'Email', controller: email, keyboard: TextInputType.emailAddress, icon: 'mail', error: emailErr),
        const SizedBox(height: 14),
        AppField(label: 'Phone', controller: phone, keyboard: TextInputType.phone, icon: 'call'),
      ]),
    );
  }
}

/// Settings hub.
class SettingsScreen extends ConsumerWidget {
  const SettingsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final p = context.p;
    final s = ref.watch(settingsProvider);
    final c = ref.watch(contentProvider);
    final n = ref.read(settingsProvider.notifier);
    final lang = appLanguages.firstWhere((l) => l.code == s.lang);
    Widget group(String title, List<Widget> children) => Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Padding(padding: const EdgeInsets.fromLTRB(4, 18, 0, 8), child: Text(title.toUpperCase(), style: AppText.caption(color: p.muted).copyWith(letterSpacing: 0.9))),
          GroupCard(children: children),
        ]);
    return PageScaffold(
      title: context.t('Settings'),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        SegTabs(labels: const ['System', 'Light', 'Dark'], index: s.themeMode, onChanged: (i) => n.update((x) => x.copyWith(themeMode: i))),
        group('Learning', [
          ListRow(icon: 'language', title: 'App language', trailingText: lang.native, onTap: () => context.push(R.settingsLanguage)),
          ListRow(icon: 'flag', title: 'Exam goal', trailingText: c.goal(s.goalId).code, onTap: () => context.push(R.settingsGoal)),
          ListRow(icon: 'timer', title: 'Daily goal', trailingText: '${s.dailyGoalMin} min', onTap: () => _pickGoal(context, ref)),
          ListRow(icon: 'subject', title: 'Explanations', trailingText: s.explanation == 'exam' ? 'Exam style' : 'Simple', onTap: () => n.update((x) => x.copyWith(explanation: x.explanation == 'exam' ? 'simple' : 'exam'))),
        ]),
        group('Reminders and alerts', [
          ListRow(icon: 'schedule', title: 'Reminder time', trailingText: formatTime(s.reminderHour, s.reminderMinute), onTap: () async {
            final t = await showTimePicker(context: context, initialTime: TimeOfDay(hour: s.reminderHour, minute: s.reminderMinute));
            if (t != null) n.update((x) => x.copyWith(reminderHour: t.hour, reminderMinute: t.minute));
          }),
          ListRow(icon: 'notifications', title: 'Notification settings', onTap: () => context.push(R.settingsNotifications)),
        ]),
        group('Feedback', [
          ToggleRow(icon: 'volume_up', title: 'Sound effects', value: s.sound, onChanged: (v) => n.update((x) => x.copyWith(sound: v))),
          ToggleRow(icon: 'mobile_vibrate', title: 'Haptics', value: s.haptics, onChanged: (v) => n.update((x) => x.copyWith(haptics: v))),
        ]),
        group('Demo controls', [
          ListRow(icon: 'home', title: 'Home screen variant', subtitle: 'Preview the four Home states from the design', trailingText: _homeLabel(s.homeDemo), onTap: () => _pickHome(context, ref)),
          ListRow(icon: 'restart_alt', title: 'Reset demo data', subtitle: 'Progress, mistakes and mock history', onTap: () async {
            final ok = await confirmDialog(context, title: 'Reset demo data?', message: 'Progress, mistakes, saved items and mock history return to their starting state.', confirm: 'Reset', danger: true);
            if (ok && context.mounted) {
              if (BackendAuth.instance.signedIn) {
                // The account lives on the server as well: delete it there first, and keep everything if that fails.
                final err = await BackendAuth.instance.deleteAccount();
                if (err != null) {
                  if (context.mounted) showToast(context, "Couldn't delete your account: ${err.message}", icon: 'info');
                  return;
                }
              }
              if (!context.mounted) return;
              ref.read(progressProvider.notifier).resetAll();
              ref.read(attemptsProvider.notifier).clear();
              showToast(context, 'Demo data reset', icon: 'restart_alt');
            }
          }),
        ]),
        group('About', [
          ListRow(icon: 'help', title: 'Help and FAQ', onTap: () => context.push(R.legal('help'))),
          ListRow(icon: 'description', title: 'Terms of use', onTap: () => context.push(R.legal('terms'))),
          ListRow(icon: 'shield', title: 'Privacy policy', onTap: () => context.push(R.legal('privacy'))),
          ListRow(icon: 'info', title: 'About Nyaya Kural', trailingText: 'v1.0.0', onTap: () => context.push(R.legal('about'))),
        ]),
        group('Account', [
          ListRow(icon: 'logout', title: 'Sign out', chevron: false, onTap: () async {
            final ok = await confirmDialog(context, title: 'Sign out?', message: 'Your progress stays on this device.', confirm: 'Sign out');
            if (ok && context.mounted) {
              unawaited(BackendAuth.instance.signOut()); // ends the session on the server too
              unawaited(ref.read(serverSyncProvider.notifier).clearAccountState()); // the next account must not see this balance
              n.update((x) => x.copyWith(signedIn: false));
              context.go(R.signIn);
            }
          }),
          ListRow(icon: 'delete_sweep', title: 'Delete my Ask Senior chats', chevron: false, onTap: () async {
            final ok = await confirmDialog(context, title: 'Delete your chats?', message: 'This deletes every question you asked Senior and every answer, from our servers. It cannot be undone.', confirm: 'Delete', danger: true);
            if (!ok || !context.mounted) return;
            final done = await ref.read(chatProvider.notifier).deleteAll();
            if (context.mounted) showToast(context, done ? 'Your Ask Senior chats were deleted' : 'Could not delete your chats. Check your connection and try again', icon: done ? 'delete_sweep' : 'error');
          }),
          ListRow(icon: 'delete', title: 'Delete account', titleColor: AppColors.wrongText, iconColor: AppColors.wrong, chevron: false, onTap: () async {
            final ok = await confirmDialog(context, title: 'Delete account?', message: 'This removes your profile and progress from this device. It cannot be undone.', confirm: 'Delete', danger: true);
            if (ok && context.mounted) {
              ref.read(progressProvider.notifier).resetAll();
              ref.read(attemptsProvider.notifier).clear();
              n.update((_) => const AppSettings());
              context.go(R.welcome);
            }
          }),
        ]),
      ]),
    );
  }

  static String _homeLabel(HomeDemo d) => switch (d) { HomeDemo.auto => 'Auto', HomeDemo.day1 => 'Day 1', HomeDemo.streakRisk => 'Streak at risk', HomeDemo.goalDone => 'Goal done', HomeDemo.normal => 'Regular' };

  static void _pickHome(BuildContext context, WidgetRef ref) {
    showAppSheet(context, builder: (ctx) => Padding(
      padding: const EdgeInsets.fromLTRB(16, 8, 16, 16),
      child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text('Home screen variant', style: AppText.h2(color: ctx.p.ink)),
        const SizedBox(height: 10),
        for (final d in HomeDemo.values)
          ListRow(title: _homeLabel(d), trailing: ref.read(settingsProvider).homeDemo == d ? Sym('check', size: 22, color: ctx.p.primary) : null, chevron: false, onTap: () {
            ref.read(settingsProvider.notifier).update((x) => x.copyWith(homeDemo: d));
            Navigator.pop(ctx);
          }),
      ]),
    ));
  }

  static void _pickGoal(BuildContext context, WidgetRef ref) {
    showAppSheet(context, builder: (ctx) => Padding(
      padding: const EdgeInsets.fromLTRB(16, 8, 16, 16),
      child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text('Daily goal', style: AppText.h2(color: ctx.p.ink)),
        const SizedBox(height: 10),
        Wrap(spacing: 10, runSpacing: 10, children: [
          for (final m in const [5, 10, 15, 20, 30])
            FilterPill('$m min', selected: ref.read(settingsProvider).dailyGoalMin == m, onTap: () {
              ref.read(settingsProvider.notifier).update((x) => x.copyWith(dailyGoalMin: m));
              Navigator.pop(ctx);
            }),
        ]),
      ]),
    ));
  }
}

/// App language.
class LanguageScreen extends ConsumerWidget {
  const LanguageScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final p = context.p;
    final cur = ref.watch(settingsProvider.select((s) => s.lang));
    return PageScaffold(
      title: 'App language',
      child: Column(children: [
        for (final l in appLanguages) Padding(
          padding: const EdgeInsets.only(bottom: 10),
          child: AppCard(
            color: l.code == cur ? p.primaryTint.withValues(alpha: 0.6) : p.surface,
            borderColor: l.code == cur ? p.primary : null,
            borderWidth: l.code == cur ? 2 : 1,
            onTap: () {
              if (!l.available) return showToast(context, '${l.name} is coming soon', icon: 'schedule');
              ref.read(settingsProvider.notifier).update((s) => s.copyWith(lang: l.code));
            },
            child: Row(children: [
              Expanded(child: Opacity(opacity: l.available ? 1 : 0.55, child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(l.native, style: AppText.heading(20, color: p.ink)), Text('${l.name} · ${l.note}', style: AppText.small(color: p.muted, w: FontWeight.w400))]))),
              if (l.code == cur) Sym('check_circle', size: 26, color: p.primary, fill: true) else if (!l.available) Sym('lock', size: 20, color: p.iconMuted),
            ]),
          ),
        ),
        const SizedBox(height: 4),
        Text('Legal text stays in the original English so citations remain exact.', textAlign: TextAlign.center, style: AppText.small(color: p.muted, w: FontWeight.w400)),
      ]),
    );
  }
}

/// Exam goal settings.
class GoalSettingsScreen extends ConsumerWidget {
  const GoalSettingsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final p = context.p;
    final c = ref.watch(contentProvider);
    final s = ref.watch(settingsProvider);
    return PageScaffold(
      title: 'Exam goal',
      child: Column(children: [
        for (final g in c.goals) Padding(
          padding: const EdgeInsets.only(bottom: 10),
          child: AppCard(
            color: g.id == s.goalId ? p.primaryTint.withValues(alpha: 0.6) : p.surface,
            borderColor: g.id == s.goalId ? p.primary : null,
            borderWidth: g.id == s.goalId ? 2 : 1,
            onTap: () => ref.read(settingsProvider.notifier).update((x) => x.copyWith(goalId: g.id)),
            child: Row(children: [
              SubjectMark(g.code, size: 48),
              const SizedBox(width: 14),
              Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(g.title, style: AppText.heading(16, color: p.ink)), Text(g.subtitle, style: AppText.small(color: p.muted, w: FontWeight.w400))])),
              if (g.id == s.goalId) Sym('check_circle', size: 26, color: p.primary, fill: true),
            ]),
          ),
        ),
        const SizedBox(height: 8),
        AppCard(
          child: Row(children: [
            Expanded(child: Text('Days to exam', style: AppText.heading(15, color: p.ink))),
            RoundIconButton('remove', label: 'Fewer days', onTap: () => ref.read(settingsProvider.notifier).update((x) => x.copyWith(examDays: (x.examDays - 7).clamp(1, 365)))),
            SizedBox(width: 48, child: Text('${s.examDays}', textAlign: TextAlign.center, style: AppText.heading(18, color: p.ink))),
            RoundIconButton('add', label: 'More days', onTap: () => ref.read(settingsProvider.notifier).update((x) => x.copyWith(examDays: (x.examDays + 7).clamp(1, 365)))),
          ]),
        ),
      ]),
    );
  }
}

/// Notification preferences.
class NotificationSettingsScreen extends ConsumerWidget {
  const NotificationSettingsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final s = ref.watch(settingsProvider);
    final n = ref.read(settingsProvider.notifier);
    return PageScaffold(
      title: 'Notification settings',
      child: GroupCard(children: [
        ToggleRow(icon: 'local_fire_department', title: 'Streak reminder', subtitle: 'Daily at ${formatTime(s.reminderHour, s.reminderMinute)}', value: s.streakReminder, onChanged: (v) => n.update((x) => x.copyWith(streakReminder: v))),
        ToggleRow(icon: 'trophy', title: 'League updates', subtitle: 'Rank changes and promotions', value: s.leagueUpdates, onChanged: (v) => n.update((x) => x.copyWith(leagueUpdates: v))),
        ToggleRow(icon: 'gavel', title: 'Judgment of the day', subtitle: 'Every morning at 9:00', value: s.judgmentOfDay, onChanged: (v) => n.update((x) => x.copyWith(judgmentOfDay: v))),
        ToggleRow(icon: 'sports_mma', title: 'Friend challenges', value: s.friendChallenges, onChanged: (v) => n.update((x) => x.copyWith(friendChallenges: v))),
        ToggleRow(icon: 'event', title: 'Exam alerts', subtitle: 'Mock exams and deadlines', value: s.examAlerts, onChanged: (v) => n.update((x) => x.copyWith(examAlerts: v))),
      ]),
    );
  }
}

/// Notification inbox.
class NotificationsScreen extends ConsumerWidget {
  const NotificationsScreen({super.key});

  static const _tabRoutes = {R.home, R.practice, R.arena, R.discover, R.profile};

  static String _icon(String kind) => switch (kind) { 'streak' => 'local_fire_department', 'league' => 'trophy', 'news' => 'newspaper', 'exam' => 'assignment', 'tip' => 'lightbulb', _ => 'sports_mma' };

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final p = context.p;
    final c = ref.watch(contentProvider);
    final read = ref.watch(inboxReadProvider);
    return PageScaffold(
      title: 'Notifications',
      actions: [
        TextButton(onPressed: () => ref.read(inboxReadProvider.notifier).markAll([for (final n in c.notifications) n.id]), child: Text('Mark all read', style: AppText.heading(13, w: FontWeight.w700, color: p.primary))),
      ],
      child: Column(children: [
        if (c.notifications.isEmpty) const EmptyState(title: 'No notifications'),
        for (final n in c.notifications) Padding(
          padding: const EdgeInsets.only(bottom: 8),
          child: AppCard(
            padding: const EdgeInsets.all(14),
            color: read.contains(n.id) ? p.surface : p.primaryTint.withValues(alpha: 0.5),
            onTap: () {
              ref.read(inboxReadProvider.notifier).markRead(n.id);
              final r = n.route;
              if (r == null) return;
              if (r.startsWith('/quiz')) return context.go(R.home);
              _tabRoutes.contains(r) ? context.go(r) : context.push(r);
            },
            child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Container(width: 40, height: 40, decoration: BoxDecoration(color: p.primaryTint, shape: BoxShape.circle), child: Sym(_icon(n.kind), size: 22, color: p.primary)),
              const SizedBox(width: 12),
              Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(n.title, style: AppText.body(15, w: read.contains(n.id) ? FontWeight.w600 : FontWeight.w700, color: p.ink, height: 1.3)),
                const SizedBox(height: 2),
                Text(n.body, style: AppText.small(color: p.muted, w: FontWeight.w400)),
                const SizedBox(height: 4),
                Text(n.when, style: AppText.caption(color: p.iconMuted, w: FontWeight.w500)),
              ])),
              if (!read.contains(n.id)) const Padding(padding: EdgeInsets.only(top: 6, left: 6), child: StatusDot(AppColors.primary)),
            ]),
          ),
        ),
      ]),
    );
  }
}

/// Terms, privacy, help and about.
class LegalScreen extends StatelessWidget {
  const LegalScreen({super.key, required this.doc});
  final String doc;

  static const _docs = <String, (String, List<(String, String)>)>{
    'terms': ('Terms of use', [
      ('Using Nyaya Kural', 'Nyaya Kural is a study app for law learners. It teaches the law and helps you practise for exams. It does not provide legal advice.'),
      ('Accuracy', 'We work from bare Acts and reported judgments, and cite the section for every answer. Laws change, so check the official text before relying on it.'),
      ('Your account', 'You are responsible for activity on your account. Be respectful in leagues and battles.'),
    ]),
    'privacy': ('Privacy policy', [
      ('What we keep', 'Your name, goal, progress and settings. In this demo build they stay on your device.'),
      ('What we do not do', 'We do not sell personal data. We do not show ads in the learning flow.'),
      ('Your control', 'You can edit your profile, reset your progress or delete your account from Settings at any time.'),
    ]),
    'help': ('Help and FAQ', [
      ('How is XP earned?', 'Finish a quiz, win a battle or complete a mock exam section. XP decides your weekly league rank.'),
      ('How does the streak work?', 'Complete one quiz a day to keep it going. A stay order can protect your league spot, not your streak.'),
      ('Can I use Hindi?', 'Yes. Switch the app language in Settings. Rights packs also have an English and Hindi toggle.'),
      ('Is a mock exam timed?', 'Yes. The timer starts when you begin and the exam submits itself when time runs out.'),
    ]),
    'about': ('About Nyaya Kural', [
      ('Nyaya Kural', 'Learn the law in five minutes a day. Short lessons, cited answers, weekly leagues and full mock exams for CLAT and AIBE.'),
      ('Version', '1.0.0 (UI build with demo data)'),
      ('Made with care', 'Senior the owl is your study companion.'),
    ]),
  };

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    final d = _docs[doc] ?? _docs['about']!;
    return PageScaffold(
      title: d.$1,
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        if (doc == 'about') const Center(child: Pic(Img.owlWave, size: 120)),
        for (final (h, b) in d.$2) ...[
          Text(h, style: AppText.h2(color: p.ink)),
          const SizedBox(height: 4),
          Text(b, style: AppText.body(15, color: p.muted, height: 1.6)),
          const SizedBox(height: 18),
        ],
      ]),
    );
  }
}
