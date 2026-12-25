# A main session answers for the cards

The owner talks about any card with the project's main session, which knows the discussion, and never with the card's author (`docs/main-sessions.md`, "Cards").

The main session's own prompt gains a section on cards and two tools, `read_card` and `pass_on`.
What reaches a card's author is a reply as before, with a note beneath the captain's words when a main session passed them on (`src/core/orchestrator/passedOnNote.ts`): it says where the captain wrote them, keeps the session's explanation apart, and says that they approve no merge and no deploy.
A crewmate whose approved change could merge while the captain discusses its card hears the words at once under a lead of their own, which asks only for what they mean for the merge.

The first mate's and the crewmates' fixed context does not grow: their prompts and tools are unchanged.
The rules' one home is these wakes.
