import '../models/arena.dart';
import '../models/user.dart';

const UserProfile mockUser = UserProfile(
  name: 'Aarav Sharma',
  handle: '@aarav.law',
  city: 'Delhi',
  goalId: 'clat',
  joined: 'Sep 2026',
  bio: 'CLAT aspirant. Loves constitutional law.',
  college: 'Delhi Public School, R.K. Puram',
  following: 18,
  followers: 24,
  lifetimeXp: 14320,
  weeklyXp: 1180,
  streak: 12,
  bestStreak: 21,
  coins: 340,
  accuracy: 0.78,
  questionsAnswered: 1240,
  battlesWon: 19,
  battlesLost: 11,
  leagueIndex: 3,
  email: 'aarav.sharma@example.com',
  phone: '+91 98765 43210',
);

const List<String> careerRanks = ['Law Student', 'Junior Advocate', 'Advocate', 'Senior Advocate', 'Judge'];

const List<LeagueEntry> mockLeague = [
  LeagueEntry(rank: 1, name: 'Ishita R.', city: 'Delhi', xp: 2140),
  LeagueEntry(rank: 2, name: 'Kabir M.', city: 'Pune', xp: 1980),
  LeagueEntry(rank: 3, name: 'Ananya S.', city: 'Bengaluru', xp: 1760),
  LeagueEntry(rank: 4, name: 'Rohan V.', city: 'Lucknow', xp: 1610),
  LeagueEntry(rank: 5, name: 'Meera N.', city: 'Kochi', xp: 1495),
  LeagueEntry(rank: 6, name: 'Arjun T.', city: 'Jaipur', xp: 1320),
  LeagueEntry(rank: 7, name: 'Priya S.', city: 'Mumbai', xp: 1240),
  LeagueEntry(rank: 8, name: 'You', city: 'Delhi', xp: 1180, you: true),
  LeagueEntry(rank: 9, name: 'Farhan A.', city: 'Hyderabad', xp: 1120),
  LeagueEntry(rank: 10, name: 'Sneha P.', city: 'Chennai', xp: 1065),
  LeagueEntry(rank: 11, name: 'Vikram D.', city: 'Patna', xp: 990),
  LeagueEntry(rank: 12, name: 'Tanvi K.', city: 'Nagpur', xp: 940),
  LeagueEntry(rank: 13, name: 'Rahul J.', city: 'Bhopal', xp: 880),
  LeagueEntry(rank: 14, name: 'Divya M.', city: 'Mysuru', xp: 835),
  LeagueEntry(rank: 15, name: 'Imran Q.', city: 'Srinagar', xp: 790),
  LeagueEntry(rank: 16, name: 'Nisha B.', city: 'Kolkata', xp: 740),
  LeagueEntry(rank: 17, name: 'Harsh G.', city: 'Surat', xp: 700),
  LeagueEntry(rank: 18, name: 'Pooja L.', city: 'Indore', xp: 655),
  LeagueEntry(rank: 19, name: 'Dev A.', city: 'Chandigarh', xp: 610),
  LeagueEntry(rank: 20, name: 'Lakshmi V.', city: 'Coimbatore', xp: 560),
  LeagueEntry(rank: 21, name: 'Gaurav S.', city: 'Dehradun', xp: 515),
  LeagueEntry(rank: 22, name: 'Aisha K.', city: 'Bhubaneswar', xp: 470),
  LeagueEntry(rank: 23, name: 'Manoj R.', city: 'Raipur', xp: 430),
  LeagueEntry(rank: 24, name: 'Shreya T.', city: 'Guwahati', xp: 385),
  LeagueEntry(rank: 25, name: 'Yash P.', city: 'Ahmedabad', xp: 340),
  LeagueEntry(rank: 26, name: 'Kavya N.', city: 'Vizag', xp: 290),
  LeagueEntry(rank: 27, name: 'Zoya H.', city: 'Lucknow', xp: 240),
  LeagueEntry(rank: 28, name: 'Aditya C.', city: 'Ranchi', xp: 180),
  LeagueEntry(rank: 29, name: 'Rhea D.', city: 'Goa', xp: 120),
  LeagueEntry(rank: 30, name: 'Neil F.', city: 'Shimla', xp: 60),
];

const List<Opponent> mockOpponents = [
  Opponent(name: 'Rahul K.', city: 'Patna', xp: 1150, won: 22, lost: 14),
  Opponent(name: 'Sana M.', city: 'Hyderabad', xp: 1210, won: 17, lost: 12),
  Opponent(name: 'Nikhil B.', city: 'Pune', xp: 1095, won: 15, lost: 15),
  Opponent(name: 'Tara I.', city: 'Kolkata', xp: 1260, won: 25, lost: 10),
];

const List<AppNotification> mockNotifications = [
  AppNotification(id: 'n1', kind: 'streak', title: 'Your 12-day streak ends tonight', body: 'One 2-minute quiz keeps it alive.', when: '1 h ago', route: '/quiz/daily'),
  AppNotification(id: 'n2', kind: 'league', title: 'You\'re 1 spot from the promotion zone', body: 'Earn 70 XP to pass Priya and enter the top 7.', when: '3 h ago', route: '/arena'),
  AppNotification(id: 'n3', kind: 'tip', title: 'Judgment of the day', body: 'K.S. Puttaswamy v. Union of India (2017)', when: '9:00 am', route: '/discover/judgment/puttaswamy'),
  AppNotification(id: 'n4', kind: 'exam', title: 'Mock 4 is ready for you', body: 'Your CLAT mini mock for this week is live.', when: 'Yesterday', route: '/mock'),
  AppNotification(id: 'n5', kind: 'battle', title: 'Rahul K. challenged you', body: 'BNS and BNSS · 5 rounds · 15 sec each', when: 'Yesterday', route: '/battle'),
  AppNotification(id: 'n6', kind: 'news', title: 'New in Discover: Police and arrest rights pack', body: 'Eight common questions answered in English and Hindi.', when: '2 days ago', route: '/discover/rights/police'),
  AppNotification(id: 'n7', kind: 'league', title: 'Week 11 results', body: 'You finished #3 and were promoted to Sessions Court.', when: '5 days ago'),
];
