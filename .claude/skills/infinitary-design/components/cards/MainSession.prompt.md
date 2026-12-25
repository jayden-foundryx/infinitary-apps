# Main session

The desktop's home: the conversation with the shown project's main session, with the board of every task beside it (the owner's "replace it with the main chat session" and "the board of all tasks is on screen by default beside the chat"; behavior in `docs/renderer.md`, "The home screen").
The app draws it in `src/renderer/src/home/`; the iPhone, iPad and Android apps keep the first mate and crew animation.

## The two columns

- The conversation stands first in the reading direction, 42% of the room between the docked panels, 440 to 640 px wide; the board takes the rest, `--space-6` between them and at each edge.
- Under 1080 px of room the board gives way first: the conversation stands alone in the middle, at most 720 px wide.
- The message box keeps the conversation's own width and stands under it.
- The board is the Tasks panel's board in one frame: `--bg-1`, a 1 px `--line-1` border, `--radius-l`.

## The switcher

- Tabs over the conversation on a `--line-1` hairline: General, then each project by its name, `--text-sm`, the shown one in `--fg-1` over a 2 px `--accent` line.
- An unread count stands beside the name, and a working session wears the working mark; both are words to a screen reader.
- One Tab stop: the left and right arrows show the next conversation.
- At its end, "1 card waiting" with its key opens the cards that are in no shown conversation.

## The conversation

Oldest at the top, the newest at the foot; a short one stands at the foot, beside the message box.
It follows `components/cards/Conversation` for the day line, the captain's bubble and the first mate's mark.

- **A reply** is prose, unboxed: `--text-base` in `--fg-1`, bold in the medium weight, code in the mono font on `--bg-2`.
  It grows in place while it is written.
- **A handover** is a quiet box, `--bg-1` with a `--line-1` border and `--radius-m`: "Handed to the crew" and its kind in mono `--text-xs`, its title, its outcome, then under a hairline each task with its status mark, key and title.
- **A card** is the card itself with a `--line-2` border and `--radius-l`, its own buttons in its foot, no shadow, no pager and no key caps on its buttons.
  Once closed it is one line, and of more than three in a row only the newest three stand whole.
- **A message about a card** has the card's title over its bubble, `--text-xs` in `--fg-3`, as a button that opens it.
  What was passed on to the card's author stands under the bubble at the same size: to whom, how it stands, then the session's own note.
- **The message box about a card** says "About" and the card's title over the field in `--fg-2` at `--text-xs`, with a 24 px ✕.
- **A result** is one line: the outcome's badge, then the task's key and title.
- Entries stand `--space-4` apart, on a 3 px scroll thumb in `--fg-3`.

Never a bubble for the session's words, a second color for a project, or a button that answers a task's card from anywhere but the card.

## Its states

Reading, empty, could not be read (with Try again) and out of reach are one centered line in `--fg-3` at `--text-sm`, at most 46 characters wide.
A working session says so at the foot beside Stop, and a paused one says why there in `--warn`.
"Go to the newest" stands at the foot while the reader is above it.
