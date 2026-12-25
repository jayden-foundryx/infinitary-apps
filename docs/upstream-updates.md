# Taking updates from the original

This repository is a fork of `infinitary-labs/infinitary-apps`, called the original here.
Taking its updates is a repo rule: it changes how this fork is built and nothing in the app.

## Taking an update

1. From a clean working copy of the fork, run `node scripts/upstream-update.ts --report /tmp/update.md`.
   It needs Node 24 and no install.
2. Read the report.
   It says what merged, what conflicts, the original's new migrations, the contract version on both sides, dependency changes, changed workflows, the files both sides changed, and edits in the areas this fork changed: the home screen, the board, main sessions, deploys and data folders.
3. Run it again with `--open-pull-request` to push the branch `upstream-update/<date>-<version>` and open a pull request with that report.
4. Check out the branch and finish it there (below), then merge the pull request with a merge commit.
   A squash or a rebase loses where the two last met, and the next update then brings everything again.

The script works in a worktree of its own and never touches the files you have open.
It refuses to run beside uncommitted work, never pushes to main, never merges a pull request, never settles a conflict and never writes to the original.
A merge with no conflict stays as a local branch until you delete it; one with a conflict leaves nothing.
Nothing of the original's runs: git joins the text, with hooks off, and the script reads it.
Installing the merged branch does run the original's code, so read the report's dependency and workflow parts first.

## Finishing the branch

A merge without conflicts is not one that works.
On the branch:

1. `pnpm install --frozen-lockfile`, then `pnpm typecheck` and `pnpm check`.
2. Make generated files again with their generators, even where git joined them.
3. When the original brought migrations, raise the count in `src/core/storage/forkLedger.test.ts`, "keeps the original's list as the original has it", to the original's own number, and run the tests in `src/core/storage`.
4. Run the tests of every area the report names, and open the app on a copy of a saved record, never on the only one.

## Resolving conflicts

With conflicts the script writes the report, exits 3 and stops.
Take the update by hand on a branch of your own:

```sh
git fetch origin main
git switch -c upstream-update/by-hand origin/main
git fetch https://github.com/infinitary-labs/infinitary-apps main
git merge --no-ff FETCH_HEAD
```

Settle each file, commit, then finish the branch as above and open its pull request against the fork's main.
These rules settle the common ones:

- **`src/core/storage/migrations.ts`** is always the original's file, whole.
  A migration of the fork's goes in `forkMigrations.ts` (`docs/saved-data-compatibility.md`, "The fork's own migrations"), so a conflict here means one was put in the wrong list.
  The same holds for the files the original keeps its newer steps in, `migration-steps/` and `migrationOrder.generated.ts` beside it.
  Once an app has opened a real record with it there, moving it is not enough: that record needs a carry of its own.
- **A table both sides add**: the fork's gets another name through a new fork migration, before the update reaches a real record.
- **The contract version** (`docs/contract.json`): when both sides raised it, set one above both and generate the contract again.
- **Generated files and the word tables**: settle what they are made from, then run the generators.
- **`pnpm-lock.yaml`**: take the original's, then `pnpm install` adds the fork's own packages back.
- **A file the fork removed or rebuilt**: read what the original changed in it and carry over what still applies; keeping the fork's version unread drops fixes.

## Getting it into the installed app

Merging changes no installed app.
An app packaged from this fork follows the fork's `main`, so once the pull request is merged its Update and restart offers it (`docs/alpha.md`, "Updates built on this Mac").

## Going back

Before the merge, close the pull request and delete its branch.
After it, undo the merge on a branch with `git revert -m 1 <merge commit>`, through a pull request.
Git then counts the update as taken, so the next one brings only what is newer: to take it again, revert the revert first.

A saved record does not go back with the code.
Once an app with the update opened it, an app from before refuses it when the update brought a migration, and changes nothing in it.
Put back the copy from before: `before-source-run/` in the data folder when the app ran from source (`docs/saved-data-compatibility.md`, "A run from source"), or a backup of your own of the whole data folder, taken with Infinitary quit.
Work done since that copy is not in it.

## Signing in to GitHub

Nothing runs by itself: the script runs only when you start it, and no workflow calls it.
`--open-pull-request` pushes with git's own sign-in for `origin` and opens the pull request with `gh`, so both must be signed in to an account that may write to this fork.

The original changes a file in `.github/workflows` in most updates, and GitHub refuses that push from a sign-in without the right to change workflows.
Where git signs in through `gh`, `gh auth refresh -s workflow` adds it; a fine-grained token needs Contents, Pull requests and Workflows set to read and write.
An SSH key needs nothing more.

## Workflows an update brings

A workflow turned off on this fork stays off when an update changes its file.
A new file is different: it starts turned on.
One that runs on a push or a pull request can start as soon as the update's branch is pushed, and one on a schedule once it is on main.
The report marks each new one, so run the script without `--open-pull-request` first.
When it marks one, remove that file on the local branch, commit, then push the branch and open its pull request by hand.
To keep the file instead, turn the workflow off under Actions (choose it, then "Disable workflow") as soon as it appears there.
