# Main session

The desktop's home: the captain's sessions in a sidebar, the shown one's conversation, and the task board beside it (the owner's "replace it with the main chat session" and "the board of all tasks is on screen by default beside the chat"; behavior in `docs/renderer.md`, "The home screen").
The app draws it in `src/renderer/src/home/`; the iPhone, iPad and Android apps keep the first mate and crew animation.

## The three columns

- The sidebar stands first in the reading direction, 236 px wide and the window's whole height, behind a 1 px `--line-1` edge; 176 px where the page is under 720 px wide.
- The conversation follows, 400 to 516 px wide with 22 px on each side; the board takes the rest and is never under 520 px.
- Where both do not fit the board gives way first: the conversation stands alone in the middle, at most 720 px wide.
- The message box keeps the conversation's own width and stands under it.
- The board is the Tasks panel's board in one frame: `--bg-1`, a 1 px `--line-1` border, `--radius-l`.
  This session and All sessions stand first in it, the pressed one outlined in `--accent`; a tile there is its key, its repository in mono `--text-xs`, its title and at most one line of reason.
  A tile that waits on the captain has a `--warn` border and says "Waiting on you".

## The sidebar

- From the top: New session, "Sessions" as a quiet label, the list, then at the foot Archived sessions, Settings and the usage line over a hairline.
- A row is the session's name over its repositories in `--fg-3`; the shown one stands on `--bg-2` with an `--accent` border.
- One round count at its end: `--warn` for cards that wait for an answer, else `--accent` for what is unread, and its words say which.
- One Tab stop: the up and down arrows show the session above or below.
- **The usage line** is one line in mono `--text-xs`: each provider's name, a 24 px meter and the percentage left, in the meters' own colors.
  Its details stand on an opaque `--bg-2` panel over everything, their labels, bars, figures and resets in four shared columns, each bar in its figure's color.
- **In a window with room for one**, the head has Chat and Board as a pair of pressed buttons, with the orange count on the one not shown.
  Hover or focus shows every account in a panel above it.

## The header

- The session's name in `--text-lg`, "Today 1.2M tokens" in mono at the end, then its menu.
- Under them the repositories as chips in mono, and a dashed Add repo chip; a hairline closes it.
- **The token panel** opens under the number: seven bars, the crew's part over the chat's with a 2 px gap, each total over its bar, the legend with today's numbers, then the cached tokens and what is not counted in `--fg-3`.

## New session

A dialog, 600 px wide: Name, Repos with "3 selected" at its end, a field to find one, the list with a checkbox, the name and the folder in mono, Add repos from a folder as a link, then Cancel and Start session.
Repositories from a folder open in the same dialog, with why each one that failed was not added under its row.

"1 card waiting" with its key stands over the message box and opens the cards that are in no shown conversation.

## The conversation

Oldest at the top, the newest at the foot; a short one stands at the foot, beside the message box.
It follows `components/cards/Conversation` for the day line, the captain's bubble and the first mate's mark.

- **A reply** is prose, unboxed: `--text-base` in `--fg-1`, bold in the medium weight, code in the mono font on `--bg-2`.
  It grows in place while it is written.
  Every line wraps to the conversation's width, code too: nothing here scrolls sideways.
  A table is `--text-sm` with a `--line-1` hairline under each row and its headings in `--fg-3`, no frame and no fill; its cells wrap, and only one of too many columns to fit scrolls, inside itself.
- **A handover** is a quiet box, `--bg-1` with a `--line-1` border and `--radius-m`: "Sent to the crew" and its kind in mono `--text-xs`, its title, its outcome, then under a hairline each task with its status mark, key, title, repository and state.
- **A card** says its task's key, who wrote it and "Needs your answer" over itself, with a `--warn` border while it waits, else `--line-2`, and `--radius-l`, its own buttons in its foot, no shadow, no pager and no key caps on its buttons.
  Once closed it is one line, and of more than three in a row only the newest three stand whole.
- **A message about a card** has the card's title over its bubble, `--text-xs` in `--fg-3`, as a button that opens it.
  What was passed on to the card's author stands under the bubble at the same size: to whom, how it stands, then the session's own note.
- **The message box about a card** says "Replying to" and the card's title over the field in `--fg-2` at `--text-xs`, with a 24 px ✕.
- **A result** is one line: the outcome's badge, then the task's key and title.
- Entries stand `--space-4` apart, on a 3 px scroll thumb in `--fg-3`.

Never a bubble for the session's words, a second color for a project, or a button that answers a task's card from anywhere but the card.

## Its states

Reading, empty, could not be read (with Try again) and out of reach are one centered line in `--fg-3` at `--text-sm`, at most 46 characters wide.
A working session says so at the foot beside Stop, and a paused one says why there in `--warn`.
"Go to the newest" stands at the foot while the reader is above it.
