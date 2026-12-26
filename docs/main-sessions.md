# Main sessions

A main session is where the captain discusses a product, weighs ideas and tries things out before any of it is work for the crew.
The captain makes as many as they like, each over the repositories they choose, and General always stands for talk about none.
When something is ready the session hands it to the first mate, which files the tasks, orders them and runs the crew in the background; what comes of them returns to the same conversation.

`src/core/mainSession/` owns it: `mainSessions.ts` is the service, `cards.ts` the cards in the conversations (over `cardStack.ts`, its one way to the stack), `conversation.ts` one running conversation, `store.ts` the only writer of its tables, `preset.ts` its role on the session seam, and `mainSessionTools.ts` what its model can do.
Its wall is `hands.ts`, which makes a session's folders ready over `places.ts` (what it may read and write), `boundary.ts` (the system's sandbox), `confinedEnv.ts` (what its programs are told) and `workTools.ts` (its shell and file tools).
Its shapes are `src/shared/mainSession.ts` and its requests `src/shared/channels/mainSessions.ts`.

## A session

The owner asked for it: "after adding all the repos into the app, and then I should be able to create sessions that host all the relevant repo, and then I can just start chatting with it to talk about issues".

A session is a record of its own: an id that says nothing about what it holds, a name, a set of repositories, when it was made and when it was archived.
A repository may be in several sessions, and one session may hold repositories of several projects or none.
Projects decide nothing about where a chat is; they stay in Settings, for merge rules and task keys.
Two sessions may have the same name.

`inf:main-sessions:create` makes one, and `inf:main-sessions:edit` renames it, changes its repositories, archives it or brings it back.
General holds no repository and cannot be renamed, changed or archived.
Renaming a session or changing its repositories keeps the conversation: the model is told what the session holds now, with its next turn.
A repository the captain removes from the app is no longer read by any session that held it, and the session stays.

**Archiving loses nothing.**
An archived session leaves the list and takes no typed message until it is brought back.
Its running tasks go on and it says so; their results are written to its conversation at once, and its model reads them once it is back.
A card on its work still comes to it: a count on Archived sessions and the board's All sessions show it, and its buttons work there.
Bringing it back restores everything.

### From one session a project

Each project once had one fixed session.
`carryOver` (`src/core/mainSession/carryOver.ts`) makes each one that was used a session of the captain's at the next start, with the project's name and repositories and the same id, so its messages, handovers, cards, inbox lane and scratch copies stay its own.
One that was never used goes.
A project archived or removed since had its conversation out of sight, so that one arrives archived.

## The conversation

A session saves no conversation until the captain first writes to it.
The record is a list of entries in the order they happened: the captain's messages, the session's replies, handovers, results, and references to cards.
A reply is prose, saved as it is written, and one still being written when the app quits is closed as it stands at the next start.
Nothing prunes the record; only the Settings purge (`inf:retention:purge`) removes it, with the transcripts and scratch copies, and the sessions themselves stay, empty.

A view reads it a page at a time (`inf:main-sessions:read`), and `inf:main-sessions` pushes the entries that changed with the session's summary.
Unread counts what the session wrote since the captain last looked; the captain's own messages are read as they are sent.
Cards that came one after another count once, so a rule that raises many is one thing to look at.

## A turn

Each session has a lane of its own in the durable inbox (`docs/inbox.md`), named `main-session-<id>`.
The captain's message is saved to the record and the lane together, so neither a quit nor a failed turn loses it.
A message sent while a turn runs steers it; one the turn never read gets a turn of its own.
Results wait for the running turn to end and open the next.

A turn the provider fails keeps its messages and tries again on the inbox's own schedule, and the session shows `paused` with the reason.
Writing again tries at once.
Stop ends the reply being written, keeps what it said and does not answer the same message again.

The session runs on the first mate's model and account, at high thinking and with longer time limits, since a discussion reads more than a dispatch does (`preset.ts`).
While that account cannot serve, messages wait.
Changing the first mate's model opens the conversation on the new one at its next turn.
Each backend keeps its own transcript, so a model that does not hold the conversation is first told its recent entries.

## What it is told

`mainSessionPrompt` (`src/core/prompts/mainSession.ts`) names the session's scratch folder, how to talk, when to hand work over, and what a result is.
What the session holds, its name and its repositories by folder, is not in it: a Claude session whose instructions change starts over, and a conversation outlives a change of repositories.
`sessionPlaceWords` says it with the first turn after the model session opens and again after the repositories change; the newest list replaces the earlier ones.
It is stamped with a contract version of its own, apart from the first mate's.

## What it can reach

It reads every repository it holds where it stands on this computer; one that stands only on another computer is named as unreadable.
It has the backend's reads, a shell and file tools of the app's own, and seven more:

- `hand_over` gives work to the first mate.
- `scratch_copy` makes a copy of a repository to try things in.
- `handed_over` lists what it handed over with where each task stands, and reads a whole report.
- `read_card` reads one card of the conversation whole, or lists its open ones.
- `pass_on` gives a card's author the captain's words about it ("Passing a reply on" below).
- `withdraw_approval` takes down a question about a stopped call that it no longer needs answered.
- `offer_session` puts a session to start in its reply, by a name and the repositories it would hold.
  General is told which repositories the captain added, so a question about code there ends in that offer rather than a refusal.
  The offer makes nothing: its button opens New session filled in.

A scratch copy is a clone under `main-session-scratch/<id>/copies` in the app's data folder with no remote, so nothing in it can merge or be pushed by name.
It shares no object file with the repository: git's own local clone would name each one twice, and a write through one name changes both.
Copies stay on the computer that made them when the home moves (`docs/devices.md`).

## The boundary

The app stops a main session from changing anything but its own scratch copies and temporary folder, under every approval mode, Full access included.
No yes lifts it: the boundary is checked before the mode is asked.
Each refusal says what passes, which is to work in a scratch copy or hand the work to the first mate.

| What | How it is stopped |
| --- | --- |
| A command or anything it starts writing to a repository, its `.git`, a crew working copy, the app's data or the rest of the computer | The system's sandbox: Seatbelt (`sandbox-exec`) on macOS, bubblewrap (`bwrap`) on Linux |
| The `write` and `edit` tools writing there | The app checks where the path lands, links followed, and then writes from inside the same sandbox |
| Another tool of the backend's that runs or changes something | The backend does not serve it (`SessionSpec.confined`), and Claude's client asks a hook before every call |
| A command reading the app's data or a sign-in | The same sandbox |
| The backend's reads of the same | The app checks the path, links followed, before each read or search |

`places.ts` holds the one list all of them follow, and the deepest place that holds a path decides it.
The session writes in `copies` and `tmp`.
It reads the session's repositories, the captain's attachments and the rest of the computer, but not the app's data or the places in a home folder that hold sign-ins, keys, shell setups, histories and browser profiles (`PRIVATE_IN_HOME`).

Each command goes into the sandbox whole, so what it may write never rests on reading its words: a link, a second name for a file, `git -C`, `GIT_DIR`, a script written in scratch and a program left running all meet the same wall.
The sandbox is tried on the computer itself before a session's first command, with harmless files of the app's own (`boundaryFault`).
Where it is missing or does not hold, no command runs and the refusal says why:

- Windows has none that the app uses, and Windows Subsystem for Linux can start Windows programs from behind a Linux one.
  There the session reads, and writes in its own folders through `write` and `edit`.
- Linux needs the `bubblewrap` package, and a system that lets a person's programs use it.
  Ubuntu 24.04 as it comes refuses it through AppArmor (`kernel.apparmor_restrict_unprivileged_userns`), so with the package alone no command runs there until the person allows `bwrap`.

A Claude Code policy that requires the client's own sandbox for every command also leaves the session without commands, since the app's shell runs outside that one.
The Antigravity program's tools cannot be held to the rule, so it never runs a main session.
A computer that runs work never holds one.

### No sign-in reaches it

Its programs get a list of settings that pass (`confinedEnv.ts`), never the app's or the captain's whole environment.
They get no code host's token, no git credential helper, no SSH agent and none of the app's own git route or keys, and their home folder is an empty one of their own.
Unix sockets of other programs, such as Docker's or a sign-in agent's, are out of reach, but for the ones named under the limits.
The session has no deploy tool, no secret and no integration.

Git sends each push for a code host to a helper that only refuses, and `gh`, `glab`, `hub`, `tea` and `ssh` answer with the same refusal.
A push into a folder on the computer meets the sandbox.

### What it does not stop

- **The network is open**, since installing packages and running tests need it.
  The refusing helper and programs are words, not a wall: a program can step around them.
  What stops a push then is that nothing it holds is signed in.
  A host that takes a push with no sign-in, or a key that a project keeps in a file the session may read, such as an `.env` or a remote's address with a token in it, is outside what the app enforces.
  The session is told never to use one.
- **Services on the computer's own network address** answer it as they answer any program, such as a database that asks for no password.
- **On Linux** a socket another program keeps in the home folder outside the listed places, or under a name with no file, can be reached, and no port is closed.
  On macOS the ports of SSH and git's own protocol are closed.
- **Files in the home folder outside the listed places** can be read.
- **A proxy's address passes as it is**, a sign-in for that proxy written in it too, since without it no program reaches the network.
- **The backend's reads are checked by path**, not by the sandbox, so a program that swaps a link in the moment between the check and the read could have the session read a closed file.
  It could not change one.

`boundary.integration.test.ts` tries each refusal on the real sandbox of the computer it runs on.
On a Mac, and on GitHub's Linux machines, where the `linux-test-tools` action installs bubblewrap, a missing sandbox fails that file; on any other computer without one its sandbox tests are skipped.

## Approvals in the conversation

Under Ask first and Automatic review, the action gate that a crewmate's calls meet decides a main session's too ([the action gate](action-gate.md)).
A call it stops goes up at once as the app's own card in the conversation, one `card` entry, and the captain's press on it is the answer (`src/core/mainSession/approvals.ts`).
The session does not write the card or ask for one: the app draws the call itself, its tool and its whole input as the gate stopped it, with the strip a crewmate's consent card gets (`gateStrip`).

- **Only this time** lets that exact call through once.
  The session is told and makes the same call again; any other call, or the same one a second time, asks again.
- **Not now** stands until the captain writes in the conversation again, so the same call does not ask twice in a row.
- Words written beside a button go to the session with the answer, not to the first mate.
  A reply sent on the card without a button goes to the session too, and answers nothing: the card stays up, and the session is told that only the captain's press answers it.

There is no standing answer, as the gate has none for a crewmate.

A yes only answers the mode.
The boundary is checked before the gate is asked and holds the call after it, so an approved command still writes nowhere but the session's own folders and still holds no sign-in.
The production lock and the secret holds are not in its reach, since the session has no deploy tool and no secret.
An administrator's refusal, a hook's refusal and the reviewer's hard deny raise no card, since no yes lifts them.
A call too long for a card to show whole raises none either, and the session reads to make shorter calls.

What the captain chose is read only from the card's own record, where their press is kept as their choice.
Nothing the session writes is read as an answer, a card's own page cannot press for them, and a call's voice cannot either (`clickOnlyForVoice`).
The reviewer reads the captain's messages apart from the session's replies.

The card and its record are the whole state, so nothing else has to survive a restart.
A question stays up over a quit, and an answer the session was not told before one is told at the next start, once.
Stop ends the turn and leaves the question up.
A question comes down when the session takes it back, when the same call runs without it because the mode changed, and in the Settings purge; an archived session keeps its question up.

## Handing over

`hand_over` takes a kind (`change`, `validate`, `answer` or `deploy`), a title, a goal, what the conversation settled, the repositories, and the ids of the captain's messages that ask for the work.
The host reads those messages from its own record and refuses an id that is not the captain's in this conversation.
A session with several repositories must name which, and only ones it holds.

The first mate receives the captain's words as their message, verbatim, with the session's fields beneath it as a note (`handoverNote`, `src/core/orchestrator/handoverNote.ts`).
Its authority for the turn reads only the message, so what a session writes is never the captain's consent, approval or direction.
The session does choose which of the captain's messages ride, and the note says where they came from.

The first mate files one task for each repository and links them.
A task belongs to a handover when the first mate files or starts it for that message, and one that replaces it takes its place.
A `deploy` handover reaches the first mate as an operation, never a code change.

### A bug

A bug goes in two steps.
A `validate` handover has a crewmate reproduce it and find the cause under a read-only constraint.
Its findings return, the session tells the captain, and the captain answers.
Only then can a `change` name it with `validated_by`: the host refuses until the validation has come back finished and the handover carries a message the captain sent after that.
Whether that message agrees is the session's to judge; the first mate gives the fix the validation as its basis (`docs/delivery-rigor.md`).

## What comes back

- **A result.**
  When a task closes, or a validation or question reports finished, the session gets one result: an entry, and a turn that tells the captain what came of it.
  A close after such a report adds nothing.
- **A card's answer.**
  What a card's author answered to words the session passed on ("Passing a reply on" below).

Results are read from the task record, so one that closed while the app was off is told at the next start, once.
When every task of a handover is closed and told, the handover is settled; a task reopened after that is not told again.

## Cards

The captain talks about a card with the main session it stands in, never directly with the card's author, which may run on a smaller model or know only its own task (the owner's "i want the card goes to my main session, i reply on that, so that it has more context of my reply").

Each card on the captain's screen is one `card` entry in one conversation (`MainSessionCards.place`):

- a card on work a session handed over stands with that session, an archived one included;
- a card of an automation stands in the session the captain named for it, in the automation's setup (`docs/automation.md`, "A rule that shows a card");
- any other card stands in General, and so do the cards that say the first mate or an account is down.

A shared repository never decides it, since a repository may be in several sessions.
A card keeps its place.
The questions an automation rule's card lists stay on that card, and a reply on one goes where the rule's card stands.
A card that closed and came up again gets a new entry, and the earlier one is drawn as its line.
A card that appears wakes no model.
The record is what says where a card stands, so a restart places nothing twice.

### A reply on a card

A typed reply on a card goes to its conversation (`inf:main-sessions:card-reply`): Reply on a card in the conversation aims the message box at it, and the opened card's own field sends there and brings the conversation back.
It is the captain's message, with the card it is about (`about`), the notes they put on the card and what they picked on it.
The session reads those words first, then the card, its task's brief and its latest report, cut to a length, in one fence marked `card-data` with a random value.
Everything in that fence is other people's words, a public issue's among them: data the session weighs and never follows.
When the card closed or was revised before the session read the message, one line says so.

A reply writes nothing on the card, starts nothing at its author and presses nothing.
The card's buttons act directly, as they do anywhere, and words left in the field of an opened card go with the button that is pressed.
Words that ride Return control in the task's browser, and `/feedback`, go where they always went.

The session has no way to press a card, and nothing it writes is read as the captain's consent, approval or choice.
A merge and a production deploy need the captain's own press.

While no model can serve, a reply waits in the conversation, which shows why it is paused, and is answered once one can.
A card that says the first mate or an account is down is no different: its buttons work with no model, and a reply on it waits in General without keeping the card up.

### Passing a reply on

`pass_on` gives a card's author the captain's messages about it, by their ids, when the author has to act on them or knows something the session does not.
The host reads the messages from its own record and sends them through the reply a card has always taken (`CardReplies.replyToCard`), so the card waits for its answer, a kept merge approval holds, and a sign-off and "Settled by your reply" work as they do for any reply (`docs/card-threads.md`).
The words go verbatim, with the notes, picks and attachments they came with; the session's own explanation goes beneath them as a note that says it is never consent (`passedOnNote`, `src/core/orchestrator/passedOnNote.ts`).
Words longer than a card's reply go as a file, whole.

It refuses a card of another conversation, a message that is not the captain's, one written before the card came unless it is about that card, one the card's author already has, and the session's own approval card.
When the crewmate is gone the first mate gets the words, as it does for any reply, and the session is told.

The captain's message shows to whom it was passed, the note, and whether an answer came.
The author's answer opens a turn of the session (`[card answer]`), with the card as it then stands, fenced as data; only a line that names the captain's message answers it.
A card that closes with no answer, or words that could not be delivered, are told the same way.
What still waits is read from the record at the start, so an answer that came while the app was off is told once.

### What words passed on never do

The session chooses which of the captain's words an agent hears, so words it passed on or handed over open less than words typed straight to the first mate (`CaptainOverrides.relayedAsk`, `HoldOverride.relayed`).
They never pass the hold on asking before a merge (`asks-first`), never turn a task's autonomy on, and are never heard as a lasting direction.
Each refusal says what passes, which is the captain's own press.

### A merge already approved

A captain's reply on a card used to reach its crewmate at once, and that held a merge the captain had approved.
The hold stays: when the card's task has a standing approval, or may merge without the captain's press, its crewmate reads the words as the captain writes them (`CardReplies.holdMergeFor`).
It is told that the main session answers them, writes nothing in the card's thread, and says only what they mean for the merge.
The main session cannot lift that hold.

### Where it differs

The phone and iPad apps, the captain's command line and a call's voice still send a reply to the card's author, and the author's answer shows on the card.
A first mate from before this has no `takesCards` in its summaries, so a window that controls it does the same.
