// Each trait: id (stable, used as the save key), cat, t (default wording), h (optional hint).
// "___" marks a blank the person should fill in.
// A category's kind sets how its traits work:
//   flag – red flags, worded in reverse, on by default. Seeing one is a warning on its own.
//   deal – practical dealbreakers: facts you can check early, pass or fail.
//   pref – preferences, scored as a percentage.
//   style – approaches to disagreement, with room to describe what makes one work.
// "(long-term)" marks traits you usually can't judge for months.
const CATEGORIES = [
  { id: 'flags', name: 'Red flags', kind: 'flag' },
  { id: 'basics', name: 'Practical compatibility', kind: 'deal' },
  { id: 'attraction', name: 'Attraction', kind: 'pref' },
  { id: 'intimacy', name: 'Intimacy', kind: 'pref' },
  { id: 'mind', name: 'Mind and conversation', kind: 'pref' },
  { id: 'emotional', name: 'Emotional health', kind: 'pref' },
  { id: 'conflict', name: 'Communication and conflict', kind: 'pref' },
  { id: 'character', name: 'Character and values', kind: 'pref' },
  { id: 'lifestyle', name: 'Lifestyle', kind: 'pref' },
  { id: 'social', name: 'Friends and family', kind: 'pref' },
  { id: 'fun', name: 'Fun and shared life', kind: 'pref' },
  { id: 'future', name: 'The future', kind: 'pref' },
  { id: 'conflict-styles', name: 'Conflict styles', kind: 'style' },
];

const QUESTIONS = [
  { id: 'rf-rude', cat: 'flags', t: 'Is rude to servers, strangers, or their own family', h: 'Some people are lovely to everyone except their mom or siblings. How they treat family, and people who can\'t do anything for them, is how they may treat you once the shine wears off.' },
  { id: 'rf-lies', cat: 'flags', t: 'Lies, even about small things' },
  { id: 'rf-boundaries', cat: 'flags', t: 'Pushes past my boundaries', h: 'A "no" about anything, from dinner plans to sex, should end the discussion.' },
  { id: 'rf-anger', cat: 'flags', t: 'Often yells, sulks, or punishes me when angry' },
  { id: 'rf-control', cat: 'flags', t: 'Is jealous or controlling', h: 'For example: checking your phone, limiting who you see, or always needing to know where you are.' },
  { id: 'rf-contempt', cat: 'flags', t: 'Mocks me, rolls their eyes at me, or talks down to me', h: 'In the Gottmans\' research, contempt is the strongest sign a relationship will fail.' },
  { id: 'rf-criticism', cat: 'flags', t: 'Often attacks who I am instead of what I did', h: 'Watch for "you always" and "you never".' },
  { id: 'rf-stonewall', cat: 'flags', t: 'Often goes cold or gives the silent treatment', h: 'Needing a break to calm down is fine. Shutting you out for days is not.' },
  { id: 'rf-exes', cat: 'flags', t: 'Blames every ex for everything' },
  { id: 'rf-flaky', cat: 'flags', t: 'Often cancels plans or breaks promises' },
  { id: 'rf-rush', cat: 'flags', t: 'Pushes to get serious very fast', h: 'Over-the-top attention and talk of forever in the first weeks (love bombing) can be a way to gain control.' },

  { id: 'age', cat: 'basics', t: 'Is between ___ and ___ years old', h: 'Fill in your age range, or choose "Leave off my list".' },
  { id: 'distance', cat: 'basics', t: 'Lives close enough to see often (within ___ miles)' },
  { id: 'rel-goal', cat: 'basics', t: 'Wants the same kind of relationship I want', h: 'For example: long-term, casual, monogamous, open.' },
  { id: 'marriage', cat: 'basics', t: 'Wants the same thing I want about marriage' },
  {
    id: 'kids-want', cat: 'basics', t: 'Has compatible plans for having or adopting children',
    prompt: 'Do you want to have or adopt children in the future?',
    h: 'If you already have kids, think about whether you want more. Dating someone who already has kids is a separate question.',
    options: {
      yes: { label: 'Yes', trait: 'Wants to have or adopt children in the future' },
      no: { label: 'No', trait: 'Doesn’t want to have or adopt children in the future' },
      deciding: { label: 'Still deciding', trait: 'Is comfortable giving me time to decide whether I want to have or adopt children' },
      either: { label: 'Open either way', trait: 'Has plans for having children that I’m comfortable with' },
    },
  },
  {
    id: 'kids-have', cat: 'basics', t: 'Their situation with any children they already have works for me',
    prompt: 'Are you open to dating someone who already has children?',
    h: 'If it depends, you can spell out what matters, such as the kids’ ages, custody schedules, or how involved you’d be.',
    options: {
      yes: { label: 'Yes', trait: 'I’m comfortable with their family situation, including any children they already have' },
      no: { label: 'No', trait: 'Doesn’t already have children' },
      depends: { label: 'It depends', trait: 'Their situation with any children they already have works for me' },
    },
  },
  { id: 'smoking', cat: 'basics', t: 'Doesn\'t smoke or vape' },
  { id: 'drinking', cat: 'basics', t: 'Drinks about as much (or as little) as I do' },
  { id: 'drugs', cat: 'basics', t: 'Their view on cannabis and other drugs fits with mine' },
  { id: 'faith', cat: 'basics', t: 'Their faith, or lack of faith, fits with mine' },
  { id: 'politics', cat: 'basics', t: 'Close enough to my political views that we can talk about them' },
  { id: 'pets', cat: 'basics', t: 'Is happy with pets (or no pets) the way I am' },

  { id: 'attracted-to', cat: 'attraction', t: 'I find them physically attractive', h: 'You don\'t need fireworks on date one, but you should want to keep looking.' },
  { id: 'attracted-back', cat: 'attraction', t: 'They are clearly attracted to me' },
  { id: 'feature', cat: 'attraction', t: 'Has a look I\'m drawn to: ___', h: 'Be honest with yourself. Then ask whether it is really a must.' },
  { id: 'health', cat: 'attraction', t: 'Takes care of their health' },
  { id: 'active', cat: 'attraction', t: 'Has an activity level that matches mine' },
  { id: 'style', cat: 'attraction', t: 'Has a style and hygiene I like' },

  { id: 'enjoys-sex', cat: 'intimacy', t: 'Enjoys sex and is comfortable with it' },
  { id: 'frequency', cat: 'intimacy', t: 'Wants sex about as often as I do' },
  { id: 'talk-sex', cat: 'intimacy', t: 'Can talk openly about what we each like and don\'t like' },
  { id: 'chemistry', cat: 'intimacy', t: 'We have real physical chemistry' },
  { id: 'affection', cat: 'intimacy', t: 'Shows affection the way I like to receive it', h: 'For example: touch, kind words, time together, help, or gifts.' },

  { id: 'curious', cat: 'mind', t: 'Is curious and likes learning new things' },
  { id: 'deep-talk', cat: 'mind', t: 'Can talk with me for hours without running out of things to say' },
  { id: 'humor', cat: 'mind', t: 'We laugh at the same things' },
  { id: 'listens', cat: 'mind', t: 'Asks me questions and really listens to the answers', h: 'You can often tell this on the first date.' },
  { id: 'open-minded', cat: 'mind', t: 'Can change their mind when given a good reason' },
  { id: 'thinking', cat: 'mind', t: 'Thinks in a way I respect (for example: analytical, creative, practical)' },
  { id: 'education', cat: 'mind', t: 'Has the education or intellectual interests that matter to me' },

  { id: 'mature', cat: 'emotional', t: 'Is emotionally mature (long-term)' },
  { id: 'mental-health', cat: 'emotional', t: 'Takes care of their mental health (long-term)', h: 'Struggles are normal. What matters is whether they work on them.' },
  { id: 'confident', cat: 'emotional', t: 'Is self-confident without being arrogant' },
  { id: 'stress', cat: 'emotional', t: 'Stays steady under stress (long-term)' },
  { id: 'positive', cat: 'emotional', t: 'Has a mostly positive outlook' },
  { id: 'patient', cat: 'emotional', t: 'Is patient (long-term)' },

  { id: 'discuss', cat: 'conflict', t: 'Can discuss our differences calmly' },
  { id: 'compromise', cat: 'conflict', t: 'Is willing to compromise (long-term)' },
  { id: 'needs', cat: 'conflict', t: 'Says what they need instead of expecting me to guess' },
  { id: 'owns', cat: 'conflict', t: 'Owns their part and apologizes when they are wrong (long-term)' },
  { id: 'repair', cat: 'conflict', t: 'Reaches out to make up after a disagreement (long-term)' },

  { id: 'kind', cat: 'character', t: 'Is warm and kind to me' },
  { id: 'loyal', cat: 'character', t: 'Is loyal (long-term)' },
  { id: 'generous', cat: 'character', t: 'Is generous with their time and attention' },
  { id: 'values', cat: 'character', t: 'Shares my top values: ___', h: 'Name your top three values, then see if theirs overlap.' },
  { id: 'causes', cat: 'character', t: 'Cares about the causes that matter to me (for example: climate, equality)' },

  { id: 'tidy', cat: 'lifestyle', t: 'Keeps a home about as tidy as I do' },
  { id: 'sleep', cat: 'lifestyle', t: 'Has a sleep schedule that works with mine', h: 'Morning person, night owl, or somewhere between?' },
  { id: 'social-energy', cat: 'lifestyle', t: 'Wants about as much social time as I do' },
  { id: 'money', cat: 'lifestyle', t: 'Handles money in a way I\'m comfortable with' },
  { id: 'debt', cat: 'lifestyle', t: 'Doesn\'t carry debt that worries me' },
  { id: 'work', cat: 'lifestyle', t: 'Has a work ethic and ambition that fit with mine' },
  { id: 'balance', cat: 'lifestyle', t: 'Leaves time for life outside of work' },
  { id: 'independent', cat: 'lifestyle', t: 'Has a life and interests of their own' },
  { id: 'food', cat: 'lifestyle', t: 'Eats in a way that works with how I eat' },
  { id: 'screens', cat: 'lifestyle', t: 'Uses their phone and screens in a way I can live with' },
  { id: 'stuff', cat: 'lifestyle', t: 'Owns about as much stuff as I like to have around' },

  { id: 'friends', cat: 'social', t: 'Has close, long-term friendships' },
  { id: 'my-friends', cat: 'social', t: 'Gets along with my friends' },
  { id: 'their-friends', cat: 'social', t: 'I like their friends' },
  { id: 'own-family', cat: 'social', t: 'Has a healthy relationship with their own family' },
  { id: 'my-family', cat: 'social', t: 'Gets along with my family (long-term)' },
  { id: 'their-family', cat: 'social', t: 'I get along with their family (long-term)' },
  { id: 'social-ease', cat: 'social', t: 'Is comfortable in social situations' },
  { id: 'thick-skin', cat: 'social', t: 'Doesn\'t take offense easily' },
  { id: 'parent', cat: 'social', t: 'Is, or would be, a good parent (long-term)' },
  { id: 'my-kids', cat: 'social', t: 'Gets along well with my children (long-term)' },

  { id: 'together', cat: 'fun', t: 'Likes doing things together' },
  { id: 'interest', cat: 'fun', t: 'Shares my interest in ___' },
  { id: 'space', cat: 'fun', t: 'Gives me space for my own hobbies' },
  { id: 'travel', cat: 'fun', t: 'Enjoys traveling to new places', h: 'OkCupid found "Have you ever traveled alone to another country?" was one of the best first-date predictors.' },
  { id: 'new-things', cat: 'fun', t: 'Is up for trying new things' },
  { id: 'playful', cat: 'fun', t: 'Is playful and knows how to have fun' },
  { id: 'weekends', cat: 'fun', t: 'Likes to spend weekends the way I do' },
  { id: 'media', cat: 'fun', t: 'Enjoys some of the same movies, shows, books, or music', h: 'OkCupid found "Do you like scary movies?" predicted good matches surprisingly well.' },
  { id: 'cooking', cat: 'fun', t: 'Enjoys cooking or eating out the way I do' },

  { id: 'vision', cat: 'future', t: 'Pictures a future that looks like the one I want' },
  { id: 'where', cat: 'future', t: 'Wants to live where I want to live' },
  { id: 'pace', cat: 'future', t: 'Wants to move at a similar pace in the relationship' },
  { id: 'live-together', cat: 'future', t: 'Wants the same thing I want about living together' },
  { id: 'retirement', cat: 'future', t: 'Has similar long-term money and retirement goals' },
  { id: 'growth', cat: 'future', t: 'Keeps growing as a person (long-term)' },

  // Append new questions so existing users resume at the same question.
  { id: 'conflict-talk-now', cat: 'conflict-styles', t: 'Talks things through as soon as we disagree', h: 'For example, talking right away might work if you both feel calm enough to listen.' },
  { id: 'conflict-pause', cat: 'conflict-styles', t: 'Takes a break before coming back to the conversation', h: 'For example, a break might work if you agree when to come back to the conversation.' },
  { id: 'conflict-write', cat: 'conflict-styles', t: 'Writes down what they want to say before we talk', h: 'For example, writing first might work if you still make time to talk afterward.' },
];
