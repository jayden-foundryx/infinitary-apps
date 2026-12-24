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
  Once an app has opened a real record with it there, moving it is not enough: that record needs a carry of its own.
- **A table both sides add**: the fork's gets another name through a new fork migration, before the update reaches a real record.
- **The contract version** (`docs/contract.json`): when both sides raised it, set one above both and generate the contract again.
- **Generated files and the word tables**: settle what they are made from, then run the generators.
- **`pnpm-lock.yaml`**: take the original's, then `pnpm install` adds the fork's own packages back.
- **A file the fork removed or rebuilt**: read what the original changed in it and carry over what still applies; keeping the fork's version unread drops fixes.

## Going back

Before the merge, close the pull request and delete its branch.
After it, undo the merge on a branch with `git revert -m 1 <merge commit>`, through a pull request.
Git then counts the update as taken, so the next one brings only what is newer: to take it again, revert the revert first.

A saved record does not go back with the code.
Once an app with the update opened it, an app from before refuses it when the update brought a migration, and changes nothing in it.
Put back the copy from before: `before-source-run/` in the data folder when the app ran from source (`docs/saved-data-compatibility.md`, "A run from source"), or a backup of your own of the whole data folder, taken with Infinitary quit.
Work done since that copy is not in it.

## The weekly look

`.github/workflows/upstream-update.yml` runs the script every Sunday at 18:43 UTC and on request.
It opens a pull request only when the original has something new, it merges with no conflict, and no branch for that version is on the fork yet.
A conflict ends the run red with the report in its summary.
It runs only while Actions is on for the repository, and then the original's other workflows run here too, several of them on a schedule; disable the ones this fork does not use.
An update can bring a new workflow or change one, and it runs from the merge on: the report names each.

### The token

The first job reads with a token that can write nothing.
The second, which runs only for a new clean merge, uses the run's own token unless a secret named `UPSTREAM_UPDATE_TOKEN` is set.
The run's own token has three limits:

- In Settings, Actions, General, "Allow GitHub Actions to create and approve pull requests" must be on, or the branch is pushed and no pull request opens.
- It may not push a change to a file in `.github/workflows`, and no permission in the workflow lifts that.
  The original changes one in most updates, and GitHub then refuses the push.
- A pull request it opens starts no checks.
  Close and reopen it, or push to its branch, to start them.

A fine-grained token of your own has none of them: give it this repository alone, with Contents, Pull requests and Workflows set to read and write, and an end date.
Keep it in an environment named `upstream-update` (Settings, Environments) that allows only the `main` branch, never as a repository secret.
Checks on an update's branch run the original's code, and a repository secret is in reach of every workflow there; the environment keeps this one from them.
For the same reason, keep other repository secrets out of this fork while an update waits, or read its workflow changes before any check starts.
