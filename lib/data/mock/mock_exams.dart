import '../models/exam.dart';
import '../models/learning.dart';

const List<String> _clatInstructions = [
  'The test has five sections. You can move between sections at any time.',
  'Each correct answer carries +1 mark. Each wrong answer carries a penalty of 0.25 marks. Unanswered questions carry no marks.',
  'Questions are based on passages, so read the passage before answering. A passage stays visible above its questions.',
  'Use "Mark for review" to flag a question. Marked questions with an answer are still counted.',
  'The timer runs from the moment you press Start. The test submits automatically when time is up.',
  'Do not close the app during the test. Your answers are saved as you go.',
];

const List<String> _aibeInstructions = [
  'All questions are multiple choice with one correct answer.',
  'Each correct answer carries +1 mark. There is no negative marking.',
  'You can move freely between questions using the question palette.',
  'Use "Mark for review" to flag questions you want to revisit.',
  'The test submits automatically when time is up.',
];

const List<MockExam> mockExams = [
  MockExam(
    id: 'clat-4',
    kind: ExamKind.clat,
    title: 'CLAT Mini Mock 4',
    subtitle: 'Exam pattern · 5 sections · passage-based',
    durationMin: 35,
    participants: 4310,
    sections: [
      ExamSection('English Language', ['c-e1', 'c-e2', 'c-e3', 'c-e4', 'c-e5', 'c-e6']),
      ExamSection('Current Affairs & GK', ['c-g1', 'c-g2', 'c-g3', 'c-g4', 'c-g5']),
      ExamSection('Legal Reasoning', ['c-l1', 'c-l2', 'c-l3', 'c-l4', 'c-l5', 'c-l6', 'c-l7', 'c-l8', 'c-l9']),
      ExamSection('Logical Reasoning', ['c-r1', 'c-r2', 'c-r3', 'c-r4']),
      ExamSection('Quantitative Techniques', ['c-q1', 'c-q2', 'c-q3']),
    ],
    instructions: _clatInstructions,
  ),
  MockExam(
    id: 'clat-legal',
    kind: ExamKind.clat,
    title: 'CLAT Sectional: Legal Reasoning',
    subtitle: 'Principle and facts · 3 passages',
    durationMin: 14,
    participants: 2860,
    sections: [
      ExamSection('Legal Reasoning', ['c-l1', 'c-l2', 'c-l3', 'c-l4', 'c-l5', 'c-l6', 'c-l7', 'c-l8', 'c-l9']),
    ],
    instructions: _clatInstructions,
  ),
  MockExam(
    id: 'clat-eng',
    kind: ExamKind.clat,
    title: 'CLAT Sectional: English and Current Affairs',
    subtitle: 'Reading comprehension and GK',
    durationMin: 14,
    freeToAttempt: false,
    participants: 1920,
    sections: [
      ExamSection('English Language', ['c-e1', 'c-e2', 'c-e3', 'c-e4', 'c-e5', 'c-e6']),
      ExamSection('Current Affairs & GK', ['c-g1', 'c-g2', 'c-g3', 'c-g4', 'c-g5']),
    ],
    instructions: _clatInstructions,
  ),
  MockExam(
    id: 'aibe-1',
    kind: ExamKind.aibe,
    title: 'AIBE Practice Paper 1',
    subtitle: 'Mixed subjects · no negative marking',
    durationMin: 30,
    negativeMarks: 0,
    participants: 3180,
    sections: [
      ExamSection('Constitutional Law', ['coi-1', 'coi-2', 'coi-3', 'coi-4', 'coi-5', 'coi-6', 'coi-9', 'coi-11']),
      ExamSection('Criminal Law (BNS)', ['bns-1', 'bns-2', 'bns-3', 'bns-4', 'bns-8', 'bns-9']),
      ExamSection('Criminal Procedure (BNSS)', ['bnss-1', 'bnss-2', 'bnss-3', 'bnss-4']),
      ExamSection('Evidence (BSA)', ['bsa-1', 'bsa-2', 'bsa-3']),
      ExamSection('Contract and Torts', ['ica-4', 'ica-6', 'tort-1', 'tort-3']),
    ],
    instructions: _aibeInstructions,
  ),
  MockExam(
    id: 'aibe-2',
    kind: ExamKind.aibe,
    title: 'AIBE Practice Paper 2',
    subtitle: 'Procedure and evidence focus',
    durationMin: 20,
    negativeMarks: 0,
    participants: 2240,
    sections: [
      ExamSection('Criminal Procedure (BNSS)', ['bnss-1', 'bnss-2', 'bnss-3', 'bnss-4', 'bnss-5', 'bnss-6', 'bnss-7']),
      ExamSection('Evidence (BSA)', ['bsa-1', 'bsa-2', 'bsa-3', 'bsa-4']),
      ExamSection('Contract Act', ['ica-1', 'ica-2', 'ica-3', 'ica-5', 'ica-7', 'ica-8', 'ica-9']),
    ],
    instructions: _aibeInstructions,
  ),
  MockExam(
    id: 'jud-1',
    kind: ExamKind.judiciary,
    title: 'Judiciary Prelims Sample',
    subtitle: 'Civil Judge (Junior Division) pattern',
    durationMin: 20,
    negativeMarks: 0.33,
    freeToAttempt: false,
    participants: 980,
    sections: [
      ExamSection('Constitution', ['coi-7', 'coi-8', 'coi-10', 'coi-12', 'coi-13', 'coi-14', 'coi-15', 'coi-16']),
      ExamSection('Criminal Law', ['bns-5', 'bns-6', 'bns-7', 'bns-10', 'bns-11', 'bns-12', 'bns-13']),
      ExamSection('Procedure and Evidence', ['bnss-5', 'bnss-6', 'bnss-7', 'bsa-4']),
    ],
    instructions: _aibeInstructions,
  ),
];

/// Past attempts shown in "Mock exam history" on first launch.
final List<MockAttempt> mockSeedAttempts = [
  MockAttempt(
    id: 'seed-3',
    examId: 'clat-4',
    title: 'CLAT Mini Mock 3',
    kind: ExamKind.clat,
    finishedAt: DateTime(2026, 11, 28, 18, 20),
    answers: const {},
    marked: const {},
    secondsUsed: 29 * 60 + 12,
    correct: 19,
    wrong: 5,
    skipped: 3,
    score: 17.75,
    maxScore: 27,
    rank: 1204,
    percentile: 71,
    sectionScores: const {
      'English Language': SectionScore(correct: 5, wrong: 1, skipped: 0, score: 4.75, max: 6),
      'Current Affairs & GK': SectionScore(correct: 4, wrong: 1, skipped: 0, score: 3.75, max: 5),
      'Legal Reasoning': SectionScore(correct: 6, wrong: 2, skipped: 1, score: 5.5, max: 9),
      'Logical Reasoning': SectionScore(correct: 2, wrong: 1, skipped: 1, score: 1.75, max: 4),
      'Quantitative Techniques': SectionScore(correct: 2, wrong: 0, skipped: 1, score: 2, max: 3),
    },
    questionIds: const [],
  ),
  MockAttempt(
    id: 'seed-2',
    examId: 'aibe-1',
    title: 'AIBE Practice Paper 1',
    kind: ExamKind.aibe,
    finishedAt: DateTime(2026, 11, 21, 10, 5),
    answers: const {},
    marked: const {},
    secondsUsed: 24 * 60 + 40,
    correct: 18,
    wrong: 7,
    skipped: 0,
    score: 18,
    maxScore: 25,
    rank: 612,
    percentile: 78,
    sectionScores: const {
      'Constitutional Law': SectionScore(correct: 7, wrong: 1, skipped: 0, score: 7, max: 8),
      'Criminal Law (BNS)': SectionScore(correct: 4, wrong: 2, skipped: 0, score: 4, max: 6),
      'Criminal Procedure (BNSS)': SectionScore(correct: 2, wrong: 2, skipped: 0, score: 2, max: 4),
      'Evidence (BSA)': SectionScore(correct: 2, wrong: 1, skipped: 0, score: 2, max: 3),
      'Contract and Torts': SectionScore(correct: 3, wrong: 1, skipped: 0, score: 3, max: 4),
    },
    questionIds: const [],
  ),
  MockAttempt(
    id: 'seed-1',
    examId: 'clat-legal',
    title: 'CLAT Sectional: Legal Reasoning',
    kind: ExamKind.clat,
    finishedAt: DateTime(2026, 11, 14, 19, 45),
    answers: const {},
    marked: const {},
    secondsUsed: 12 * 60 + 30,
    correct: 6,
    wrong: 3,
    skipped: 0,
    score: 5.25,
    maxScore: 9,
    rank: 1890,
    percentile: 58,
    sectionScores: const {
      'Legal Reasoning': SectionScore(correct: 6, wrong: 3, skipped: 0, score: 5.25, max: 9),
    },
    questionIds: const [],
  ),
];

/// Practice sets shown on the CLAT and AIBE hubs.
class PracticeSet {
  const PracticeSet({required this.id, required this.title, required this.subtitle, required this.questionIds, required this.minutes, this.icon = 'quiz', this.passage = false});
  final String id;
  final String title;
  final String subtitle;
  final List<String> questionIds;
  final int minutes;
  final String icon;
  final bool passage;
}

const List<PracticeSet> clatPracticeSets = [
  PracticeSet(id: 'ps-clat-legal', title: 'Legal Reasoning', subtitle: '9 passage questions · principle and facts', minutes: 14, icon: 'gavel', passage: true, questionIds: ['c-l1', 'c-l2', 'c-l3', 'c-l4', 'c-l5', 'c-l6', 'c-l7', 'c-l8', 'c-l9']),
  PracticeSet(id: 'ps-clat-eng', title: 'English Language', subtitle: '5 passage questions · comprehension', minutes: 8, icon: 'menu_book', passage: true, questionIds: ['c-e1', 'c-e2', 'c-e3', 'c-e4', 'c-e5']),
  PracticeSet(id: 'ps-clat-ca', title: 'Current Affairs and GK', subtitle: '5 questions · law and polity', minutes: 6, icon: 'newspaper', passage: true, questionIds: ['c-g1', 'c-g2', 'c-g3', 'c-g4', 'c-g5']),
  PracticeSet(id: 'ps-clat-log', title: 'Logical Reasoning', subtitle: '4 questions · arrangement, syllogism, series', minutes: 6, icon: 'psychology', passage: true, questionIds: ['c-r1', 'c-r2', 'c-r3', 'c-r4']),
  PracticeSet(id: 'ps-clat-q', title: 'Quantitative Techniques', subtitle: '3 questions · percent, ratio, speed', minutes: 5, icon: 'calculate', questionIds: ['c-q1', 'c-q2', 'c-q3']),
];

const List<PracticeSet> aibePracticeSets = [
  PracticeSet(id: 'ps-aibe-coi', title: 'Constitutional Law', subtitle: '16 questions', minutes: 15, icon: 'account_balance', questionIds: ['coi-1', 'coi-2', 'coi-3', 'coi-4', 'coi-5', 'coi-6', 'coi-7', 'coi-8', 'coi-9', 'coi-10', 'coi-11', 'coi-12', 'coi-13', 'coi-14', 'coi-15', 'coi-16']),
  PracticeSet(id: 'ps-aibe-bns', title: 'Criminal Law (BNS)', subtitle: '13 questions', minutes: 12, icon: 'gavel', questionIds: ['bns-1', 'bns-2', 'bns-3', 'bns-4', 'bns-5', 'bns-6', 'bns-7', 'bns-8', 'bns-9', 'bns-10', 'bns-11', 'bns-12', 'bns-13']),
  PracticeSet(id: 'ps-aibe-bnss', title: 'Criminal Procedure (BNSS)', subtitle: '7 questions', minutes: 8, icon: 'policy', questionIds: ['bnss-1', 'bnss-2', 'bnss-3', 'bnss-4', 'bnss-5', 'bnss-6', 'bnss-7']),
  PracticeSet(id: 'ps-aibe-bsa', title: 'Evidence (BSA)', subtitle: '4 questions', minutes: 4, icon: 'fact_check', questionIds: ['bsa-1', 'bsa-2', 'bsa-3', 'bsa-4']),
  PracticeSet(id: 'ps-aibe-ica', title: 'Contract Act', subtitle: '9 questions', minutes: 9, icon: 'handshake', questionIds: ['ica-1', 'ica-2', 'ica-3', 'ica-4', 'ica-5', 'ica-6', 'ica-7', 'ica-8', 'ica-9']),
  PracticeSet(id: 'ps-aibe-torts', title: 'Law of Torts', subtitle: '5 questions', minutes: 5, icon: 'balance', questionIds: ['tort-1', 'tort-2', 'tort-3', 'tort-4', 'tort-5']),
];

// ---------------- Ask Senior (offline canned replies) ----------------

class SeniorBrain {
  static const _topics = <List<String>, ChatMsg>{
    ['420', 'cheating']: ChatMsg(
      fromUser: false,
      text: 'IPC 420 is now BNS Sec. 318(4). Cheating itself is defined in Sec. 318(1): deceiving a person and dishonestly inducing them to deliver property. The punishment for cheating that induces delivery of property is up to seven years and fine.',
      sources: ['BNS Sec. 318', 'Old: IPC 420'],
      followUps: ['Cheating vs theft?', 'Quiz me on BNS'],
    ),
    ['anticipatory', 'bail']: ChatMsg(
      fromUser: false,
      text: 'Anticipatory bail lets a person who fears arrest for a non-bailable offence ask the High Court or Court of Session for bail in advance. In the BNSS this is Sec. 482 (old CrPC 438).',
      sources: ['BNSS Sec. 482', 'Old: CrPC 438'],
      followUps: ['Regular bail in BNSS?', 'Default bail rules'],
    ),
    ['article 21', 'art 21', 'right to life']: ChatMsg(
      fromUser: false,
      text: 'Article 21: no person shall be deprived of life or personal liberty except according to procedure established by law. After Maneka Gandhi (1978) the procedure must be fair, just and reasonable, and the Article now covers privacy, speedy trial, legal aid and a clean environment.',
      sources: ['Constitution Art. 21', 'Maneka Gandhi (1978)', 'Puttaswamy (2017)'],
      followUps: ['Explain simpler', 'हिंदी में'],
    ),
    ['fir', 'zero fir']: ChatMsg(
      fromUser: false,
      text: 'You can report a cognizable offence at any police station. A Zero FIR is registered even if the crime happened elsewhere and is then transferred. You can also report electronically, then sign within three days.',
      sources: ['BNSS Sec. 173'],
      followUps: ['What if police refuse?', 'Quiz me on FIR'],
    ),
    ['murder', 'culpable']: ChatMsg(
      fromUser: false,
      text: 'Culpable homicide (BNS Sec. 100) becomes murder (Sec. 101) when the injury is sufficient in the ordinary course of nature to cause death, or is done with intention of causing death. If the injury is only likely to cause death, it is culpable homicide not amounting to murder.',
      sources: ['BNS Sec. 100', 'BNS Sec. 101', 'Reg. v. Govinda (1876)'],
      followUps: ['Memory trick?', 'Quiz me on this'],
    ),
    ['arrest', '24 hours']: ChatMsg(
      fromUser: false,
      text: 'An arrested person must be told the grounds, may consult a lawyer, and must be produced before a Magistrate within 24 hours, not counting travel time.',
      sources: ['Constitution Art. 22', 'BNSS Sec. 58'],
      followUps: ['Rights of women in arrest', 'D.K. Basu guidelines'],
    ),
    ['contract', 'offer']: ChatMsg(
      fromUser: false,
      text: 'A contract needs an offer, absolute acceptance, lawful consideration, competent parties, free consent and a lawful object. Remember: a counter-offer rejects the original offer.',
      sources: ['ICA Sec. 2', 'ICA Sec. 10'],
      followUps: ['What is consideration?', 'Quiz me on contracts'],
    ),
    ['privacy']: ChatMsg(
      fromUser: false,
      text: 'In K.S. Puttaswamy v. Union of India (2017) nine judges held that privacy is a fundamental right under Article 21 and Part III. Any limit must meet legality, necessity and proportionality.',
      sources: ['Constitution Art. 21', 'Puttaswamy (2017)'],
      followUps: ['Facts of the case', 'Quiz me on this'],
    ),
  };

  static const _fallback = ChatMsg(
    fromUser: false,
    text: 'I do not have a verified answer for that in my sources yet. Try asking about a section, an Article or a case, for example "What is BNS Sec. 103?" or "Explain Article 21".',
    sources: [],
    followUps: ['Explain Article 21', 'What replaced IPC 420?'],
  );

  static ChatMsg reply(String input) {
    final q = input.toLowerCase();
    for (final e in _topics.entries) {
      if (e.key.any(q.contains)) return e.value;
    }
    return _fallback;
  }
}
