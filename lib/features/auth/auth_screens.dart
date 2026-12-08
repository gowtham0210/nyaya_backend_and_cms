import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../app/nav.dart';
import '../../app/routes.dart';
import '../../core/constants/assets.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_text.dart';
import '../../core/widgets/buttons.dart';
import '../../core/widgets/effects.dart';
import '../../core/widgets/feedback.dart';
import '../../core/widgets/media.dart';
import '../../core/widgets/pressable.dart';
import '../../core/widgets/scaffolds.dart';
import '../../core/widgets/sym.dart';
import '../../state/app_state.dart';

final _emailRe = RegExp(r'^[^@\s]+@[^@\s]+\.[^@\s]+$');
final _phoneRe = RegExp(r'^[6-9]\d{9}$');

bool _validIdentity(String v) => _emailRe.hasMatch(v.trim()) || _phoneRe.hasMatch(v.replaceAll(RegExp(r'[\s+-]|^91'), ''));

class _AuthFrame extends StatelessWidget {
  const _AuthFrame({required this.title, required this.subtitle, required this.children, this.owl = Img.owlWave});
  final String title;
  final String subtitle;
  final List<Widget> children;
  final String owl;

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    return Scaffold(
      body: SafeArea(
        child: Column(
          children: [
            Align(
              alignment: Alignment.centerLeft,
              child: Padding(
                padding: const EdgeInsets.fromLTRB(4, 8, 0, 0),
                child: RoundIconButton('arrow_back', label: 'Back', color: p.ink, onTap: () => context.canPop() ? context.pop() : context.go(R.welcome)),
              ),
            ),
            Expanded(
              child: SingleChildScrollView(
                padding: const EdgeInsets.fromLTRB(20, 0, 20, 24),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Pic(owl, size: 84),
                    const SizedBox(height: 8),
                    Text(title, style: AppText.h1(color: p.ink)),
                    const SizedBox(height: 6),
                    Text(subtitle, style: AppText.bodyText(color: p.muted)),
                    const SizedBox(height: 22),
                    ...children,
                  ],
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

Widget _orDivider(BuildContext context) => Padding(
      padding: const EdgeInsets.symmetric(vertical: 16),
      child: Row(children: [
        Expanded(child: Divider(color: context.p.border)),
        Padding(padding: const EdgeInsets.symmetric(horizontal: 12), child: Text('or', style: AppText.caption(color: context.p.muted))),
        Expanded(child: Divider(color: context.p.border)),
      ]),
    );

void _completeSignIn(BuildContext context, WidgetRef ref) {
  ref.read(settingsProvider.notifier).update((s) => s.copyWith(signedIn: true, onboarded: true));
  context.go(R.home);
}

class SignInScreen extends ConsumerStatefulWidget {
  const SignInScreen({super.key});

  @override
  ConsumerState<SignInScreen> createState() => _SignInState();
}

class _SignInState extends ConsumerState<SignInScreen> {
  final id = TextEditingController();
  final pw = TextEditingController();
  bool hide = true, busy = false;
  String? idErr, pwErr;

  @override
  void dispose() {
    id.dispose();
    pw.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    setState(() {
      idErr = _validIdentity(id.text) ? null : 'Enter a valid email or 10-digit mobile number';
      pwErr = pw.text.length >= 6 ? null : 'Password must be at least 6 characters';
    });
    if (idErr != null || pwErr != null) return;
    setState(() => busy = true);
    await Future<void>.delayed(const Duration(milliseconds: 700));
    if (!mounted) return;
    _completeSignIn(context, ref);
  }

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    return _AuthFrame(
      title: 'Welcome back',
      subtitle: 'Sign in to keep your streak, XP and league place.',
      children: [
        AppField(controller: id, label: 'Email or mobile number', hint: 'you@example.com', icon: 'mail', keyboard: TextInputType.emailAddress, error: idErr, textInputAction: TextInputAction.next),
        const SizedBox(height: 14),
        AppField(
          controller: pw,
          label: 'Password',
          hint: 'At least 6 characters',
          icon: 'lock',
          obscure: hide,
          error: pwErr,
          onSubmitted: (_) => _submit(),
          suffix: RoundIconButton(hide ? 'visibility' : 'visibility_off', label: hide ? 'Show password' : 'Hide password', size: 20, onTap: () => setState(() => hide = !hide)),
        ),
        Align(alignment: Alignment.centerRight, child: TextLink('Forgot password?', onTap: () => context.push(R.forgot))),
        const SizedBox(height: 6),
        AppButton(busy ? 'Signing in…' : 'Sign in', onPressed: busy ? null : _submit),
        _orDivider(context),
        AppButton('Continue with Google', kind: BtnKind.outline, height: 52, iconWidget: const GoogleG(size: 22), onPressed: () => _completeSignIn(context, ref)),
        const SizedBox(height: 8),
        AppButton('Sign in with OTP', kind: BtnKind.outline, height: 52, icon: 'sms', onPressed: () => context.push(R.otp, extra: '+91 98765 43210')),
        const SizedBox(height: 12),
        Center(
          child: Wrap(
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              Text('New here?', style: AppText.small(color: p.muted)),
              TextLink('Create an account', onTap: () => context.push(R.signUp)),
            ],
          ),
        ),
      ],
    );
  }
}

class SignUpScreen extends ConsumerStatefulWidget {
  const SignUpScreen({super.key, this.mode});
  final String? mode;

  @override
  ConsumerState<SignUpScreen> createState() => _SignUpState();
}

class _SignUpState extends ConsumerState<SignUpScreen> {
  final name = TextEditingController();
  final id = TextEditingController();
  final pw = TextEditingController();
  bool agree = true, hide = true;
  String? nameErr, idErr, pwErr;

  @override
  void dispose() {
    name.dispose();
    id.dispose();
    pw.dispose();
    super.dispose();
  }

  void _submit() {
    setState(() {
      nameErr = name.text.trim().length >= 2 ? null : 'Enter your name';
      idErr = _validIdentity(id.text) ? null : 'Enter a valid email or 10-digit mobile number';
      pwErr = pw.text.length >= 6 ? null : 'Password must be at least 6 characters';
    });
    if (nameErr != null || idErr != null || pwErr != null) return;
    if (!agree) {
      showToast(context, 'Please accept the Terms and Privacy Policy', icon: 'info');
      return;
    }
    ref.read(userProvider.notifier).edit(name: name.text.trim(), handle: '@${name.text.trim().toLowerCase().replaceAll(' ', '.')}');
    if (_phoneRe.hasMatch(id.text.replaceAll(' ', ''))) {
      context.push(R.otp, extra: '+91 ${id.text.trim()}');
    } else {
      context.push(R.reminders);
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    final phone = widget.mode == 'phone';
    return _AuthFrame(
      title: 'Create your account',
      subtitle: 'Save your progress and join a league.',
      owl: Img.owlPoint,
      children: [
        AppField(controller: name, label: 'Your name', hint: 'Aarav Sharma', icon: 'person', error: nameErr, textInputAction: TextInputAction.next),
        const SizedBox(height: 14),
        AppField(
          controller: id,
          label: phone ? 'Mobile number' : 'Email or mobile number',
          hint: phone ? '98765 43210' : 'you@example.com',
          icon: phone ? 'call' : 'mail',
          keyboard: phone ? TextInputType.phone : TextInputType.emailAddress,
          prefixText: phone ? '+91' : null,
          error: idErr,
          textInputAction: TextInputAction.next,
        ),
        const SizedBox(height: 14),
        AppField(
          controller: pw,
          label: 'Password',
          hint: 'At least 6 characters',
          icon: 'lock',
          obscure: hide,
          error: pwErr,
          suffix: RoundIconButton(hide ? 'visibility' : 'visibility_off', label: hide ? 'Show password' : 'Hide password', size: 20, onTap: () => setState(() => hide = !hide)),
        ),
        const SizedBox(height: 12),
        Pressable(
          onTap: () => setState(() => agree = !agree),
          child: Row(
            children: [
              AnimatedContainer(
                duration: const Duration(milliseconds: 150),
                width: 24,
                height: 24,
                decoration: BoxDecoration(color: agree ? p.primary : Colors.transparent, borderRadius: BorderRadius.circular(7), border: Border.all(color: agree ? p.primary : p.outline, width: 2)),
                child: agree ? const Sym('check', size: 16, color: Colors.white) : null,
              ),
              const SizedBox(width: 10),
              Expanded(child: Text('I agree to the Terms and Privacy Policy', style: AppText.small(color: p.muted))),
            ],
          ),
        ),
        const SizedBox(height: 18),
        AppButton('Create account', onPressed: _submit),
        const SizedBox(height: 6),
        Center(child: TextLink('I already have an account', onTap: () => context.pushReplacement(R.signIn))),
      ],
    );
  }
}

/// OTP entry. Any 6 digits are accepted in this frontend build; "123456" is shown as the hint.
class OtpScreen extends ConsumerStatefulWidget {
  const OtpScreen({super.key, required this.phone});
  final String phone;

  @override
  ConsumerState<OtpScreen> createState() => _OtpState();
}

class _OtpState extends ConsumerState<OtpScreen> {
  final ctrl = TextEditingController();
  final focus = FocusNode();
  int left = 30;
  Timer? _t;
  String? err;

  @override
  void initState() {
    super.initState();
    _startTimer();
  }

  void _startTimer() {
    left = 30;
    _t?.cancel();
    _t = Timer.periodic(const Duration(seconds: 1), (t) {
      if (left <= 0) return t.cancel();
      setState(() => left--);
    });
  }

  @override
  void dispose() {
    _t?.cancel();
    ctrl.dispose();
    focus.dispose();
    super.dispose();
  }

  void _verify() {
    if (ctrl.text.length < 6) {
      setState(() => err = 'Enter the 6-digit code');
      return;
    }
    final s = ref.read(settingsProvider);
    if (s.onboarded) {
      _completeSignIn(context, ref);
    } else {
      ref.read(settingsProvider.notifier).update((x) => x.copyWith(signedIn: true));
      context.push(R.reminders);
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    return _AuthFrame(
      title: 'Enter the code',
      subtitle: 'We sent a 6-digit code to ${widget.phone}. (Demo: use 123456 or any 6 digits.)',
      owl: Img.owlThink,
      children: [
        GestureDetector(
          onTap: focus.requestFocus,
          child: Stack(
            children: [
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  for (var i = 0; i < 6; i++)
                    AnimatedContainer(
                      duration: const Duration(milliseconds: 120),
                      width: 46,
                      height: 56,
                      alignment: Alignment.center,
                      decoration: BoxDecoration(
                        color: p.surface,
                        borderRadius: BorderRadius.circular(12),
                        border: Border.all(color: err != null ? AppColors.wrong : (ctrl.text.length == i ? p.primary : p.border), width: ctrl.text.length == i ? 2 : 1.5),
                      ),
                      child: Text(i < ctrl.text.length ? ctrl.text[i] : '', style: AppText.heading(22, color: p.ink)),
                    ),
                ],
              ),
              Positioned.fill(
                child: Opacity(
                  opacity: 0.01,
                  child: TextField(
                    controller: ctrl,
                    focusNode: focus,
                    autofocus: true,
                    keyboardType: TextInputType.number,
                    maxLength: 6,
                    inputFormatters: [FilteringTextInputFormatter.digitsOnly],
                    onChanged: (_) => setState(() => err = null),
                    decoration: const InputDecoration(border: InputBorder.none, counterText: ''),
                  ),
                ),
              ),
            ],
          ),
        ),
        if (err != null) Padding(padding: const EdgeInsets.only(top: 8), child: Text(err!, style: AppText.caption(color: AppColors.wrongText))),
        const SizedBox(height: 24),
        AppButton('Verify and continue', onPressed: _verify),
        const SizedBox(height: 8),
        Center(
          child: left > 0
              ? Padding(padding: const EdgeInsets.all(12), child: Text('Resend code in 0:${left.toString().padLeft(2, '0')}', style: AppText.small(color: p.muted)))
              : TextLink('Resend code', onTap: () {
                  _startTimer();
                  showToast(context, 'Code sent again', icon: 'sms');
                }),
        ),
      ],
    );
  }
}

class ForgotPasswordScreen extends StatefulWidget {
  const ForgotPasswordScreen({super.key});

  @override
  State<ForgotPasswordScreen> createState() => _ForgotState();
}

class _ForgotState extends State<ForgotPasswordScreen> {
  final id = TextEditingController();
  String? err;
  bool sent = false;

  @override
  void dispose() {
    id.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    if (sent) {
      return _AuthFrame(
        title: 'Check your inbox',
        subtitle: 'If an account exists for ${id.text.trim()}, a reset link is on its way. It works for 30 minutes.',
        owl: Img.owlCelebrate,
        children: [
          AppButton('Set a new password', onPressed: () => context.push(R.resetDone)),
          const SizedBox(height: 8),
          Center(child: TextLink('Back to sign in', onTap: () => context.popOrGo(R.signIn))),
          Center(child: TextLink('Use a different email', color: p.muted, onTap: () => setState(() => sent = false))),
        ],
      );
    }
    return _AuthFrame(
      title: 'Forgot password?',
      subtitle: "Enter your email or mobile number and we'll send a reset link.",
      owl: Img.owlThink,
      children: [
        AppField(controller: id, label: 'Email or mobile number', hint: 'you@example.com', icon: 'mail', keyboard: TextInputType.emailAddress, error: err, onSubmitted: (_) => _send()),
        const SizedBox(height: 18),
        AppButton('Send reset link', onPressed: _send),
        const SizedBox(height: 6),
        Center(child: TextLink('Back to sign in', onTap: () => context.pop())),
      ],
    );
  }

  void _send() {
    if (!_validIdentity(id.text)) {
      setState(() => err = 'Enter a valid email or 10-digit mobile number');
      return;
    }
    setState(() {
      err = null;
      sent = true;
    });
  }
}

class ResetPasswordScreen extends ConsumerStatefulWidget {
  const ResetPasswordScreen({super.key});

  @override
  ConsumerState<ResetPasswordScreen> createState() => _ResetState();
}

class _ResetState extends ConsumerState<ResetPasswordScreen> {
  final a = TextEditingController();
  final b = TextEditingController();
  String? err;
  bool done = false;

  @override
  void dispose() {
    a.dispose();
    b.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if (done) {
      return _AuthFrame(
        title: 'Password updated',
        subtitle: 'You can now sign in with your new password.',
        owl: Img.owlCelebrate,
        children: [AppButton('Sign in', onPressed: () => context.go(R.signIn))],
      );
    }
    return _AuthFrame(
      title: 'Set a new password',
      subtitle: 'Use at least 6 characters.',
      owl: Img.owlPoint,
      children: [
        AppField(controller: a, label: 'New password', icon: 'lock', obscure: true, hint: 'New password'),
        const SizedBox(height: 14),
        AppField(controller: b, label: 'Confirm password', icon: 'lock', obscure: true, hint: 'Repeat password', error: err),
        const SizedBox(height: 18),
        AppButton('Update password', onPressed: () {
          if (a.text.length < 6) return setState(() => err = 'Password must be at least 6 characters');
          if (a.text != b.text) return setState(() => err = 'Passwords do not match');
          setState(() {
            err = null;
            done = true;
          });
        }),
      ],
    );
  }
}
