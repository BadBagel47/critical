// The texts of the story (F-276, docs/proposal-missions.md): what the crew reads and hears, in English as in the
// game. They are written by hand for each premise and act, as pieces that are put together with the hidden truth,
// the map and the people of a game, so that the stories still differ from game to game (US12).
//   - The hidden truth: who is behind it, why and how. Each part is told by one step, and the parts are kept as
//     clues in the log, until the end shows the whole of it (R-1222).
//   - The contact, the rival and the villain each have a voice, and call over the radio between the steps (R-1223).
//   - A step is a scene: how it opens, what happens there, and where it leads. The task itself is only in the log.
//   - The side left out of a choice comes back later, and the contact remembers what the crew chose (R-1224).
// All three premises are written in full: four culprits and three methods each (D-367).
import { FACTIONS } from './sides.js';
import { fill } from '../quest/core.js';

// The things a premise is about, how it opens, its hidden truth, and what is talked about in its acts.
export const PREMISES = {
  convoy: {
    name: 'Konvojen',
    full: true,
    items: [
      'THE CONVOY CODES',
      'A LEDGER',
      'A SEALED CRATE',
      'A PAY CHIT',
      'A SIGNET RING',
      'A ROUTE CARD',
      "A PILOT'S LOGBOOK",
      'A DOCK PASS',
      'A JUMP TABLE',
      'A BILL OF LADING',
      'A SEALED LETTER',
      'AN ESCORT ROSTER',
    ],
    hooks: [
      'Eleven ships left port together as the {thing} convoy. None of them arrived. ' +
        '{contact} lost {loss} on the third ship, and has been asking questions ever since. ' +
        '"The pirates were waiting at the exact jump point. Nobody guesses that. Somebody sold it."',
      'The {thing} convoy was taken whole: eleven ships, no wrecks, no distress call. ' +
        '{contact} has the only survivor\'s account, and it does not add up. "They knew our codes. ' +
        'They hailed us by name before they opened fire."',
      'Eleven ships, one jump, no survivors. The {thing} convoy is the worst loss the lanes have seen in years. ' +
        '{contact} lost {loss} on it, and does not believe the official story. ' +
        '"Pirates don\'t get that lucky. Somebody told them where to wait."',
    ],
    culprits: {
      quartermaster: {
        who: "{name}, THE CONVOY'S OWN QUARTERMASTER,",
        hint: "Only someone with the convoy's own papers could have known the jump points.",
      },
      official: {
        who: '{name}, A WARDEN CUSTOMS OFFICER,',
        hint: 'The convoy was inspected twice before it left. The second inspection was never logged.',
      },
      partner: {
        who: "{name}, {contact}'S OLD PARTNER,",
        hint: "Whoever did this knew {contact} well enough to know which ship to spare. It was not {contact}'s.",
      },
      rival: {
        who: '{name}, CAPTAIN OF {rivalShip},',
        hint: 'A ship flew escort for the convoy for the first two jumps, and then turned back. It was {rivalShip}.',
      },
    },
    methods: {
      codes: {
        clue: 'The convoy codes were not cracked. They were copied, whole, the night before the convoy left.',
        reveal: 'copied the convoy codes',
      },
      route: {
        clue: 'The route card the convoy flew by was forged. It led them straight to the pirates.',
        reveal: "forged the convoy's route",
      },
      beacon: {
        clue: "The escort's beacon went dark one jump before the attack. Someone switched it off from inside.",
        reveal: "switched off the escort's beacon",
      },
    },
    color: {
      investigation: [
        'Every dock worker has a theory about the convoy. None of them are good.',
        'A memorial board by the docks lists the crews of the convoy. Someone has left flowers under the third ship.',
        'Two Charter clerks stop talking when the crew walks past. The word "convoy" hangs in the air behind them.',
        'Insurance agents in grey coats go from bar to bar, asking about the convoy and paying nobody.',
        'Someone has scratched eleven marks into the bar counter, one for each ship of the convoy.',
      ],
      escalation: [
        'Charter and Warden patrols are watching each other now, not the pirates.',
        'Word is out that someone is asking about the convoy. The bar goes quiet when the crew walks in.',
        'A pirate ship shadows them for a jump, then turns away. Someone is keeping count.',
        'The Charter has doubled the price of an escort. Nobody can afford one now, which may be the point.',
        'An old convoy pilot at the bar drinks alone and will not say a word to anyone wearing a crew patch.',
      ],
    },
  },
  cruiser: {
    name: 'Den försvunna kryssaren',
    full: true,
    items: [
      'THE FLIGHT RECORDER',
      'A NAV CORE',
      'A CIPHER KEY',
      'THE CREW MANIFEST',
      'A HULL TAG',
      'A BRIDGE KEY',
      "AN OFFICER'S SIDEARM",
      'A REPAIR LOG',
      "THE SHIP'S BELL",
      'A PATROL ORDER',
    ],
    hooks: [
      'The Warden cruiser {thing} vanished with all hands, and now her parts are turning up for sale. ' +
        '{contact} served aboard her once. "Ships like that don\'t just disappear. ' +
        'Somebody made her disappear."',
      'Pieces of the Warden cruiser {thing} keep turning up in scrap yards, and nobody can say how she was lost. ' +
        '{contact} had friends among her crew. "The Wardens closed the file in a week. ' +
        'That is not how you lose a cruiser."',
      'The {thing} was the newest cruiser the Wardens had, until she missed a routine check-in and was never ' +
        'heard from again. {contact} has her last message, and it is not routine. ' +
        '"She was being followed. Nobody wants to hear that."',
    ],
    culprits: {
      captain: {
        who: '{name}, HER OWN CAPTAIN,',
        hint: "The last course change was made from the bridge, with the captain's own key.",
      },
      broker: {
        who: '{name}, A CHARTER SALVAGE BROKER,',
        hint: 'Every part sold so far went through Charter salvage papers.',
      },
      engineer: {
        who: '{name}, HER CHIEF ENGINEER,',
        hint: 'Her chief engineer went ashore at the last stop and never came back aboard. Nobody asked why.',
      },
      rival: {
        who: '{name}, CAPTAIN OF {rivalShip},',
        hint: "A ship was seen near the cruiser's last position, just leaving. It was {rivalShip}.",
      },
    },
    methods: {
      course: {
        clue: 'She was sent off course on purpose, into a field nobody patrols.',
        reveal: 'sent her off course',
      },
      crew: {
        clue: 'Half her crew was swapped the week before she left. The new names are fake.',
        reveal: 'swapped out her crew',
      },
      drive: {
        clue: 'Her jump drive was set to fail on the third jump. The work was done in dock, by someone with a pass.',
        reveal: 'set her jump drive to fail',
      },
    },
    color: {
      investigation: [
        'A Warden recruiting poster in the bar still shows the {thing}. Nobody has taken it down.',
        'A dock hand at the bar wears a patch from the {thing}. He bought it off a scrapper last week.',
        'Two Warden officers at the next table argue about the {thing} in low voices, and stop when the crew sits down.',
        'Somebody is selling bolts from the {thing} as lucky charms. Business is good.',
        'A widow at the bar asks every new crew whether they have seen the {thing}. Nobody has the heart to say no.',
      ],
      escalation: [
        'Warden patrols stop every ship that carries salvage now. They are looking for the {thing}.',
        'The Wardens pay for any part of the {thing}. Scrappers dump them out the airlock rather than be caught with one.',
        'Somebody has painted the name {thing} on the wall outside the docks, with a line through it.',
        'A Warden patrol takes apart the ship in the next berth, looking for anything from the {thing}.',
        'The scrap yards have stopped buying Warden plating. Whoever sold it last is not coming back for the money.',
      ],
    },
  },
  signal: {
    name: 'Signalen',
    full: true,
    items: [
      'A BEACON SHARD',
      'A DATA SPIKE',
      'A CHART FRAGMENT',
      'A RELAY CORE',
      'A BLACK BOX',
      'A TUNING CRYSTAL',
      'A CODE BOOK',
      'A RECEIVER COIL',
      'A TAPE OF THE SIGNAL',
      'A DECODER',
    ],
    hooks: [
      'Something out in the dark is sending, and every time it does, the pirates move. ' +
        '{contact} has heard it on an old band. "It\'s not random. It\'s orders."',
      '{contact} has been logging a signal for months: short bursts on a dead band, always just before a pirate ' +
        'raid. "First I thought it was chance. Then I started counting."',
      'Every pirate raid this year came right after the same burst on the same dead band. {contact} has the ' +
        'recordings. "Somebody is talking to them. I want to know who."',
    ],
    culprits: {
      operator: {
        who: '{name}, A WARDEN SIGNAL OPERATOR,',
        hint: 'The signal uses a Warden cipher, one that was retired years ago.',
      },
      hunter: {
        who: '{name}, A DRIFTER RELIC HUNTER,',
        hint: 'The relay it comes from was found by Drifters, and never reported.',
      },
      clerk: {
        who: '{name}, A CHARTER TRAFFIC CLERK,',
        hint: 'The bursts always come an hour after the Charter posts its sailing times. Somebody reads them out.',
      },
      rival: {
        who: '{name}, CAPTAIN OF {rivalShip},',
        hint: 'One ship is always near when the signal starts. It is {rivalShip}.',
      },
    },
    methods: {
      relay: {
        clue: 'Someone repaired an old relay out past the lanes, and uses it to talk to the pirates.',
        reveal: 'rebuilt an old relay',
      },
      cipher: {
        clue: 'The orders are hidden in a public trade broadcast. Anyone could hear them. Nobody listened.',
        reveal: 'hid the orders in a trade broadcast',
      },
      probe: {
        clue: 'The signal comes from a probe parked in a dead system, sending whatever it is fed, to whoever listens.',
        reveal: 'left a probe in a dead system to send the orders',
      },
    },
    color: {
      investigation: [
        'Ships in the bar argue about the signal. Half of them say it is a ghost.',
        'Somebody at the bar plays a recording of the signal for anyone who buys a round. Nobody listens to it twice.',
        'An old radio operator swears the signal used to be music, years ago.',
        'A cargo pilot has taped over her radio. She says the signal kept her awake.',
        'The bar has a betting board for when the signal comes next. The odds change every hour.',
      ],
      escalation: [
        'The signal comes more often now, and the pirates move faster after it.',
        'Ships fly with their radios off now. Nobody wants to hear the signal, or to be heard by it.',
        'The last raid came eleven minutes after the signal. The bar has started timing them.',
        'Every dock in the region keeps a radio tuned to the dead band now, and someone always listening.',
        'A trader at the bar says he has heard the signal answered. Nobody believes him, and nobody laughs either.',
      ],
    },
  },
};
// Why: the same for every premise.
export const MOTIVES = {
  debt: {
    clue: 'Whoever did this owed the pirates, and owed them more than a life is worth.',
    reveal: 'to clear a debt to {villain}',
  },
  revenge: {
    clue: 'The people who lost the most here once ruined someone. That someone has been waiting a long time.',
    reveal: 'to get even with the people who once ruined them',
  },
  war: {
    clue: "The pirates did not keep what they took. They sold it to both sides. Someone wants the factions at each other's throats.",
    reveal: 'to start a war between the factions, and get rich on it',
  },
  hostage: {
    clue: 'Someone close to the traitor has been aboard a pirate ship for a year. Not as crew.',
    reveal: 'because {villain} held someone they loved',
  },
};
const NAME_CLUES = [
  'The money went through {culpritBase}, and it was signed with one name: {culprit}.',
  'One name keeps coming up, and it is always whispered: {culprit}.',
];
export const LOSSES = [
  'a brother',
  'a sister',
  'everything they owned',
  'an old friend',
  'a daughter',
  'a son',
  'a wife',
  'a husband',
  'a cousin',
];

// The voices. Each line is in quotes in the radio, and `{case}` is what the story is about.
export const VOICES = {
  contact: {
    worried: {
      ask: "Please. I can't do this alone, and nobody else will help.",
      early: "Did you find anything? Sorry. I'll stop asking. Call me when you do.",
      good: ["Thank you. They'll remember this. So will I.", 'Good. Good. That buys us some friends, at least.'],
      bad: ["You gave it to them? I hope you know what you're doing.", 'Please tell me you have a plan.'],
      last: "This is it, isn't it? Come back. All of you.",
      betray: "They had my family. I'm sorry. I'm so sorry.",
    },
    gruff: {
      ask: "I'm not asking for pity. I am asking for a name.",
      early: "Don't call me with nothing. Call me with a name.",
      good: ['Right call. Keep going.', 'That one will count for something. I owe you a drink.'],
      bad: ["That wasn't yours to give away.", "You're making this harder than it needs to be."],
      last: 'End it.',
      betray: "You'd have done the same. Don't look at me like that.",
    },
    dry: {
      ask: "I'd do it myself, but I'd like to live.",
      early: 'Still alive? Good. That puts you ahead of the last crew I hired.',
      good: ['Look at you, making friends.', 'Careful. People will start to trust you.'],
      bad: ['Bold. Stupid, maybe, but bold.', 'Well. That should keep things interesting.'],
      last: "If you die in there, I'm not paying.",
      betray: 'Nothing personal. It never is.',
    },
  },
  villain: {
    cold: {
      twist: 'You are asking about {case}. Stop.',
      end: 'You found the name. It changes nothing.',
    },
    mocking: {
      twist: "Little crew, big questions. I like you. That's going to make this sad.",
      end: 'So now you know. Congratulations. Come up and tell me all about it.',
    },
  },
  rival: {
    cocky: { meet: "Whatever they're paying you, I'm getting paid more to stop you." },
    weary: { meet: "Turn around. I don't want to do this either." },
  },
};
// Said by the side left out of a choice. None of them says how many times it has happened, which the text cannot
// know, and none needs a verb that agrees with the side's name: THE WARDENS and THE DRIFTERS are many (B-362).
const SNUBBED = [
  '{side} will remember who you sided with.',
  'Noted. Nobody at {side} will forget it.',
  'Word of this will reach every corner of {side}.',
];
const COOLED = [
  'The {short} dock officer at {base} knows what the crew did with {lost}, and makes them wait.',
  'Nobody from {side} at {base} will look the crew in the eye. Word of {lost} has got here first.',
  'At {base}, the {short} clerks find a dozen reasons to keep the crew waiting. The real one is {lost}.',
  'A {short} officer stops the crew at the dock of {base}. "You\'re the ones who gave away {lost}."',
  'Nobody at {base} says it out loud, but {side} will not forget {lost}.',
  'The {short} guards at {base} search the crew twice. Nobody says why, but everybody knows: {lost}.',
];

// How a step opens, for each sort, and for each twist.
const OPENERS = {
  talk: [
    '{intro} keeps a corner table at {base}, back to the wall.',
    'It takes two drinks and a long wait before {intro} sits down across from the crew.',
    '{intro} meets them by the cargo lifts at {base}, where the noise covers everything.',
    '{intro} is mending a pressure suit in a back room of {base}, and does not look up at first.',
    'Someone at the bar of {base} points the crew to a booth. {intro} is already there, and has ordered for them.',
    '{intro} talks to the crew on the move, down the long ring corridor of {base}, and never quite stops walking.',
  ],
  acquire: [
    '{item} sits behind the counter at {base}, under a cloth. The trader knows exactly what it is.',
    'The trader at {base} has {item} in the back, and makes a show of not wanting to sell.',
    '{item} is in a locked case at {base}. The trader opens it only after closing the shutters.',
    'A crate at the back of {base} holds {item}, packed in foam. The trader wants it gone before anyone asks where it came from.',
    'The trader at {base} has been told to expect the crew, and has {item} ready on the counter.',
  ],
  search: [
    '{wreck} hangs dark and cold, her emergency lights still blinking.',
    '{wreck} has been picked over by scavengers, but not well.',
    '{wreck} tumbles slowly, venting the last of her air in thin white threads.',
    'Half of {wreck} is missing. The half that is left still has power in the aft decks.',
    '{wreck} drifts with her hatches open, as if her crew left in a hurry and meant to come back.',
  ],
  scan: [
    'The sensors sweep {system} twice before they find {signal}, near the edge, where the haze begins.',
    '{signal} cuts in and out on the scanner, but it is there.',
    'It takes a slow pass through {system} before {signal} climbs out of the noise.',
    '{signal} is weak, and it moves. Whatever is sending it does not want to be found.',
    'The scanner picks up {signal} the moment the jump ends, as clear as a voice in the next room.',
  ],
  fight: [
    '{target} turns to fight instead of running.',
    '{target} has been waiting for someone to come asking, and is not alone.',
    '{target} sees the crew coming and swings around, guns hot.',
    '{target} hails once, to tell the crew to leave. Then the shooting starts.',
    'There is no warning and no hail. {target} simply opens fire.',
  ],
  board: [
    'With her engines out, {targetLong} drifts. Someone aboard is still shooting.',
    'The crew of {target} seals the doors and waits for the boarders.',
    '{targetLong} limps on one engine, her hatches sealed and her running lights off.',
    'The airlock of {target} is welded shut from the inside. The boarders cut their own way in.',
    '{targetLong} has been running for two jumps. With her drive gone, she has nowhere left to run.',
  ],
  deliver: [
    '{intro} takes {carries} without a word, turns it over twice, and finally looks up.',
    '{intro} has been waiting for {carries} a long time, and it shows.',
    '{intro} locks the door before taking {carries}, and checks the corridor once more afterwards.',
    '{intro} holds {carries} up to the light for a long time, as if it might change.',
    '"You came," {who} says at {base}, and takes {carries} with both hands.',
  ],
  choose: [
    '{sideA} and {sideB} both want {carries}, and both have sent someone to {base} to say so. ' +
      'Whoever gets it will owe the crew. The other will remember.',
    'Word that the crew has {carries} reaches {base} before they do. {sideA} and {sideB} are both waiting at ' +
      'the dock, and neither means to leave without it.',
    'At {base}, {sideA} and {sideB} have taken tables at opposite ends of the bar. Each wants {carries}, and ' +
      'each makes it clear what saying no will cost.',
    'At {base}, {sideA} and {sideB} each send someone over to the crew, and each asks for {carries}. ' +
      'Only one of them will leave happy.',
  ],
  raid: [
    'The vault of {base} lies behind three decks of pirates, and every one of them knows the crew is coming.',
    'The pirates of {base} have doubled the guards on the vault. Somebody told them the crew was coming.',
    '{base} looks quiet from the outside. Inside, every deck between the dock and the vault is held.',
  ],
};
const TWIST_OPENERS = {
  dead: [
    '{who} will not be talking. The bartender at {base} says it was an accident. ' +
      'Nobody believes the bartender. In a locker there is a note, written in a hurry.',
    '{who} is not at {base}. The room is taped off, and the dock crew will not say a word about it. ' +
      'Under the bunk there is a note, written in a hurry.',
  ],
  betrayed: [
    '{who} is waiting, but not alone. The doors seal behind the crew, and it takes a fight to get out. The money for it came from {next}.',
    '{who} smiles too much, and the crew notices too late. The guards at {base} were paid to close the doors. ' +
      'The money came from {next}.',
  ],
  fake: [
    '{intro} turns {carries} over once and laughs, without any joy. "It\'s a copy. A good one. The real one never left {next}."',
    '{intro} needs one look at {carries}. "Where did you get this? It\'s fake. The real one is still with {next}."',
  ],
  ambush: [
    '{item} is barely aboard when {rivalShip} drops out of the dark beside the dock and opens fire.',
    'The crew has hardly left {base} with {item} when {rivalShip} cuts across the dock lanes, guns already firing.',
  ],
  trap: [
    '{wreck} is bait. The moment the boarders are inside, pirate ships come out of the dust around it.',
    '{wreck} was too easy to find. By the time the boarders reach her hold, pirate ships are closing in from every side.',
  ],
};
// How a clue is found, for each sort.
const CLUE_WRAPS = {
  talk: [
    '{who} leans closer. "{clue}"',
    '"{clue}" {who} says it quietly, and does not say it again.',
    '{who} writes it on a napkin and slides it across: "{clue}"',
    '"Listen," {who} says. "{clue}"',
  ],
  deliver: [
    '"Fair\'s fair," {who} says. "{clue}"',
    'In return, {who} tells them what they came for. "{clue}"',
    '{who} keeps the bargain. "{clue}"',
    'Before the crew leaves, {who} adds one thing: "{clue}"',
  ],
  acquire: [
    'The trader talks while wrapping it up. "{clue}"',
    'There is a note folded inside the wrapping. It says: "{clue}"',
    'The trader lowers their voice. "One more thing. {clue}"',
    'Scratched into the side of the case is a message: "{clue}"',
  ],
  search: [
    'One entry in the ship\'s log was never erased: "{clue}"',
    'Taped under the captain\'s bunk is a message: "{clue}"',
    'The ship\'s computer still holds one unsent message: "{clue}"',
    'In the mess, someone has written on the wall: "{clue}"',
  ],
  scan: [
    'Under the static, a recorded voice repeats the same thing: "{clue}"',
    'Decoded, the signal is a single message: "{clue}"',
    'Slowed down and cleaned up, the signal says: "{clue}"',
    'Between the bursts there is a voice, tired and calm: "{clue}"',
  ],
  fight: [
    'The pilot\'s last words come over the open channel: "{clue}"',
    'In the debris, a black box is still recording. The last thing on it: "{clue}"',
    'A datapad tumbles out of the wreckage, its screen still lit: "{clue}"',
    'A survivor in an escape pod has only one thing to say: "{clue}"',
  ],
  board: [
    'In the captain\'s cabin there is a letter that was never sent: "{clue}"',
    'The prisoner they find in the hold has one thing to say: "{clue}"',
    'The ship\'s log has one entry the crew never had time to wipe: "{clue}"',
    'Stuck to a bulkhead on the bridge is a note: "{clue}"',
  ],
};
// Where a step leads: the thing it gives, told so that the next step can be found.
const LEADS = {
  person: [
    'Ask for {who} at {base} in {system}.',
    'There is one more name: {who}, at {base} in {system}.',
    '{who} at {base} in {system} knows more.',
    'The next one to ask is {who}. Try {base}, in {system}.',
    'Find {who}. {base} in {system}, most nights.',
    'The name that keeps coming up is {who}, at {base} in {system}.',
  ],
  shop: [
    '{base} in {system} has {item} for sale, but only for as long as this lasts.',
    'Someone is selling {item} at {base} in {system}. It will not be there long.',
    'A trader at {base} in {system} has {item}, and has not yet worked out what it is worth.',
    '{item} is for sale at {base} in {system}, for now.',
  ],
  wreck: [
    '{wreck} went down in {system}. What the crew wants is still aboard.',
    'The trail ends at a wreck: {wreck}, in {system}.',
    'Whatever is left is aboard {wreck}, a wreck in {system}.',
    '{wreck} never made it home. She lies in {system}, and nobody has been aboard since.',
    'Salvagers in {system} talk about {wreck}, and about why none of them will go near her.',
  ],
  signal: [
    'Something is sending from {system}. Scan for it.',
    'Whatever this is, it is being broadcast from {system}.',
    'There is a signal out in {system} that nobody can explain.',
    'At the same time every shift, something in {system} starts sending.',
  ],
  target: [
    '{targetLong} is out in {system}.',
    '{targetLong} was last seen in {system}.',
    '{targetLong} has been seen in {system}, more than once.',
    '{targetLong} is hiding in {system}, waiting for something.',
    'Ships coming out of {system} all say the same: {targetLong} is there.',
    '{targetLong} is lying low in {system}.',
    'The trail ends in {system}. {targetLong} has not left it.',
    'A dock crew in {system} swears that {targetLong} took on fuel there, and has not jumped out since.',
    '{targetLong} has gone to ground in {system}, and the crew is not the only one looking.',
  ],
  item: [
    'The crew now has {carries}. {who} at {base} in {system} is waiting for it.',
    '{carries} is aboard. It goes to {who}, at {base} in {system}.',
    'With {carries} in the hold, the crew sets course for {base} in {system}, where {who} is waiting.',
    '{who} at {base} in {system} has been asking for {carries}, and now the crew has it.',
    'Now {carries} has to reach {who}, at {base} in {system}.',
  ],
  itemChoice: [
    'The crew now has {carries}, and more than one side wants it.',
    '{carries} is in the hold now, and the word is already out.',
    'Now the crew has {carries}, and everyone seems to know it.',
    '{carries} is aboard, and it is not going to stay a secret.',
  ],
  vault: [
    'The star map that opens the way to the end lies in the vault of {base} in {system}.',
    'Everything points to the vault of {base}, in {system}. The star map is there.',
    'The star map is in the vault of {base} in {system}. The pirates there know it.',
  ],
};
// How the clue for a step without a mark ends: the crew is not told the system (R-1229).
const UNNAMED = [
  'Nobody will say which system.',
  'Which system, nobody knows.',
  'The name of the system is not on any record.',
  'Where exactly, the crew will have to find out.',
];
// The task, as the log shows it.
const GOALS = {
  talk: 'Talk to {who} at {base} in {system}.',
  acquire: 'Buy {item} at {base} in {system}.',
  search: 'Search {wreck} in {system}.',
  scan: 'Scan {system} for {signal}.',
  fight: 'Shoot down {target} in {system}.',
  board: 'Disable {target} in {system} and board her.',
  deliver: 'Bring {carries} to {who} at {base} in {system}.',
  choose: 'Decide who gets {carries}: {sideA} or {sideB}.',
  raid: 'Take the star map from the vault of {base} in {system}.',
};
// The way out if something goes wrong, so that the crew never gets stuck (R-1214). Each says what the game does
// (D-365, ST3).
export const FALLBACKS = {
  talk: 'If the base is closed to the crew, docking there is enough: the person comes out to the ship.',
  acquire: 'The price is never more than the crew has. With no credits, the trader takes ore or a favour.',
  search: 'The wreck cannot be blown up while the story needs it, and what is in it is never lost.',
  scan: 'The signal shows on the system map once the crew is there, also without a bought sensor.',
  fight: 'If the target gets away, it turns up again where it was. What it carries drops when it is shot down.',
  board: 'If the ship is destroyed instead of disabled, what the crew wanted is found in the wreck it leaves.',
  deliver: 'If the base is closed to the crew, docking there is enough: the person comes out to the ship.',
  choose: 'Either choice leads on to the end.',
  raid: 'The star map cannot be destroyed. If the crew loses, it is still in the vault for the next try.',
};

// Every list of lines, for the story checker (tools/storycheck.mjs), which measures how many of them come out.
export const TEMPLATES = { OPENERS, TWIST_OPENERS, CLUE_WRAPS, LEADS, UNNAMED, GOALS, NAME_CLUES, SNUBBED, COOLED };

const vary = (list, k) => list[k % list.length];
// A ship to board with its owner, if it has one.
const longTarget = (n) =>
  n.owner ? `${n.target}, THE SHIP OF ${n.owner},` : n.sort === 'board' ? `${n.target}, A COURIER,` : n.target;

// The clue that each step tells: the parts of the truth in order (how, why, which side, the name), spread over the
// story, and something about the case at the other steps. A choice tells no clue, and the clue goes to the step
// after it. Returns { index: kind }.
export function placeClues(story) {
  const n = story.steps.length;
  const kinds = ['method', 'motive', 'side', 'name'];
  const at = {};
  let last = 0;
  kinds.forEach((kind, k) => {
    let i = Math.max(last + 1, Math.round(((k + 1) * (n - 1)) / (kinds.length + 1)));
    while (i < n - 1 && story.steps[i].sort === 'choose') i++;
    at[i] = kind;
    last = i;
  });
  return at;
}

// Write every text of the story: the goal for the log, the scene, the radio calls, and the clues.
export function writeTexts(story, sectors) {
  const premise = PREMISES[story.premise];
  const { cast, truth } = story;
  // A system with its region, so that it can be found on the star map (R-1227): "DEEP GATE, DELTA".
  const w = (id) =>
    story.regions && story.regions[id] ? `${sectors[id].name}, ${story.regions[id]}` : sectors[id].name;
  // A step the crew finds itself (R-1229): where it is, told without the system's name.
  const riddle = (n) =>
    `${n.hidden.feature} in ${n.hidden.region}, ${n.hidden.hops === 1 ? 'one jump' : `${n.hidden.hops} jumps`} from ${w(n.hidden.from)}`;
  const side = (f) => FACTIONS[f].name;
  const sideOfBase = (sys, base) => {
    const entry = sectors[sys].plan.find((p) => p[3] === base);
    return entry ? entry[0] : null;
  };
  const culpritName = truth.culprit === 'rival' ? cast.rival.name : truth.name;
  const common = {
    contact: cast.contact.name,
    rivalShip: cast.rival.ship,
    villain: cast.villain.name,
    thing: story.thing,
    loss: story.loss,
    case: `the ${story.premise}`,
    culprit: culpritName,
    culpritBase: truth.base,
  };
  const culpritFull = fill(premise.culprits[truth.culprit].who, { ...common, name: culpritName });
  const clueText = (kind) => {
    if (kind === 'method') return premise.methods[truth.method].clue;
    if (kind === 'motive') return fill(MOTIVES[truth.motive].clue, common);
    if (kind === 'side') return fill(premise.culprits[truth.culprit].hint, common);
    return fill(vary(NAME_CLUES, story.seed), common);
  };
  // The lines of a list are taken in turn, from a place the seed picks, so that no line comes twice in a story
  // before every line of its list has come once (D-329).
  const turns = new Map();
  const take = (list) => {
    const k = turns.has(list) ? turns.get(list) : story.seed;
    turns.set(list, k + 1);
    return list[k % list.length];
  };
  const clueAt = placeClues(story);
  story.clues = Object.entries(clueAt).map(([i, kind]) => ({ index: Number(i), kind, text: clueText(kind) }));
  const contactVoice = VOICES.contact[cast.contact.voice];
  const villainVoice = VOICES.villain[cast.villain.voice];
  const rivalVoice = VOICES.rival[cast.rival.voice];
  /** @returns {Record<string, any>} */
  const valuesOf = (st) => ({
    ...common,
    who: st.who,
    intro: st.trade ? `${st.who}, ${st.trade},` : st.who,
    target: st.target,
    targetLong: longTarget(st),
    base: st.base,
    system: st.system != null ? w(st.system) : '',
    item: st.item,
    carries: st.carries,
    wreck: st.wreck,
    signal: st.signal,
  });
  // The step after the one at index i, on the way through `branch`.
  const nextOf = (i, branch) => {
    const n = story.steps[i + 1];
    return n ? (n.branches ? n.branches[branch] : n) : null;
  };
  const lead = (token, n) => {
    if (n.hidden) {
      const where = riddle(n);
      const v = valuesOf(n);
      const clue = {
        person: `${v.who} is waiting at a base in ${where}.`,
        shop: `Someone at a base in ${where} has ${v.item} for sale.`,
        wreck: `${v.wreck} went down in ${where}.`,
        signal: `Something is sending from ${where}.`,
        target: `${v.targetLong} was last seen in ${where}.`,
        item: `${v.who} is waiting for ${v.carries} at a base in ${where}.`,
      }[token];
      return `${clue || `The trail goes on to ${where}.`} ${take(UNNAMED)}`;
    }
    const list = token === 'item' && n.sort === 'choose' ? LEADS.itemChoice : LEADS[token];
    return fill(take(list), valuesOf(n));
  };
  // The latest choice: the side that was left out of it is cool to the crew at its bases from then on.
  let lastChoice = null;
  // How many choices came before this one, so that the second choice gets lines of its own.
  let choices = 0;
  let villainSpoke = false;
  let rivalSpoke = false;
  const firstTwist = story.steps.findIndex((st) => st.twist);
  // The lines about the case are taken in turn, so that the same line does not come twice in a story.
  const colorUsed = {};
  const colorFor = (act) => {
    const list = premise.color[act] || [];
    colorUsed[act] = (colorUsed[act] || 0) + 1;
    return colorUsed[act] <= list.length ? list[(story.seed + colorUsed[act]) % list.length] : null;
  };
  const write = (st, i, branch) => {
    const values = valuesOf(st);
    if (st.sort === 'choose') {
      values.sideA = side(st.sides[0]);
      values.sideB = side(st.sides[1]);
    }
    const scene = [];
    const radio = [];
    const n = nextOf(i, branch);
    if (st.act === 'hook') {
      scene.push(fill(`${cast.contact.name}, ${cast.contact.trade}, is waiting at {base}.`, values));
      scene.push(fill(vary(premise.hooks, story.seed), values));
      scene.push(`"${contactVoice.ask}"`);
    } else if (st.twist) {
      values.next = n ? n.owner || n.target || n.who || n.base || '' : '';
      scene.push(fill(take(TWIST_OPENERS[st.twist]), values));
    } else scene.push(fill(take(OPENERS[st.sort]), values));
    // Shown only if the crew did not give the item to the side that holds this base (R-1224).
    const holder = lastChoice && st.base ? sideOfBase(st.system, st.base) : null;
    st.cooled =
      holder && lastChoice.sides.includes(holder)
        ? {
            choice: lastChoice.index,
            side: holder,
            text: fill(take(COOLED), {
              ...values,
              side: side(holder),
              short: FACTIONS[holder].short,
              lost: lastChoice.carries,
            }),
          }
        : null;
    if (clueAt[i]) scene.push(fill(take(CLUE_WRAPS[st.sort]), { ...values, clue: clueText(clueAt[i]) }));
    else {
      const line = colorFor(st.act);
      if (line) scene.push(fill(line, values));
    }
    if (st.sort === 'raid') {
      scene.push(
        `Beside the star map lies the rest of the story. ${culpritFull} ${premise.methods[truth.method].reveal} ` +
          `${fill(MOTIVES[truth.motive].reveal, common)}. ${cast.villain.name} paid for all of it.`,
      );
      scene.push(`With the map, the way to ${w(story.end)} is open.`);
      radio.push({ from: cast.villain.name, text: fill(villainVoice.end, common) });
    } else if (st.sort === 'choose') {
      st.options = st.sides.map((f, j) => {
        const b = story.steps[i + 1].branches[j];
        const mine = f === cast.contact.side;
        return {
          side: f,
          text:
            `Give it to ${side(f)}: +${story.standing.gain} with them, ` +
            `-${story.standing.loss} with ${side(st.sides[1 - j])}. ${lead(st.gives[j], b)}`,
          radio: [
            ...(story.contactOut > i
              ? [{ from: cast.contact.name, text: `"${vary(mine ? contactVoice.good : contactVoice.bad, choices)}"` }]
              : []),
            {
              from: side(st.sides[1 - j]),
              // The first choice has one of the first two lines, and the second the last line (D-329: the second
              // line never came before).
              text: `"${fill(SNUBBED[choices ? 2 : story.seed % 2], { side: side(st.sides[1 - j]) })}"`,
            },
          ],
        };
      });
    } else if (n) scene.push(lead(st.gives, n));
    // The radio after the step.
    if (st.twist === 'betrayed' && st.isContact) radio.push({ from: cast.contact.name, text: contactVoice.betray });
    if (i === firstTwist && !villainSpoke) {
      radio.push({ from: cast.villain.name, text: fill(villainVoice.twist, common) });
      villainSpoke = true;
    }
    if (!rivalSpoke && (st.target === cast.rival.ship || st.twist === 'ambush')) {
      radio.unshift({ from: cast.rival.ship, text: rivalVoice.meet });
      rivalSpoke = true;
    }
    if (story.contactOut > i) {
      if (i === 1) radio.push({ from: cast.contact.name, text: contactVoice.early });
      if (n && n.sort === 'raid') radio.push({ from: cast.contact.name, text: contactVoice.last });
    }
    st.goal = fill(GOALS[st.sort], values);
    st.fallback = FALLBACKS[st.sort];
    if (st.hidden) {
      st.goalFound = st.goal;
      st.goal = `Find ${riddle(st)}.`;
      st.fallback = `Asking in a bar in ${st.hidden.region} marks the system on the star map. ${st.fallback}`;
    }
    st.scene = scene;
    st.radio = radio.map((r) => ({ from: r.from, text: `"${r.text}"` }));
    st.clue = clueAt[i] ? clueText(clueAt[i]) : null;
    st.text = [
      ...scene,
      ...(st.cooled ? [st.cooled.text] : []),
      ...(st.options || []).map((o) => o.text),
      ...st.radio.map((r) => r.text),
    ].join(' ');
  };
  story.steps.forEach((st, i) => {
    if (st.branches) st.branches.forEach((b, j) => write(b, i, j));
    else write(st, i, 0);
    if (st.sort === 'choose') {
      lastChoice = st;
      choices++;
    }
  });
  story.reveal = `${culpritFull} ${premise.methods[truth.method].reveal} ${fill(MOTIVES[truth.motive].reveal, common)}.`;
}
