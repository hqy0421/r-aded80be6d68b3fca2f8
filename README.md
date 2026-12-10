# BundleRights · Paper Observatory

BundleRights is a local delivery desk for a fictional studio. It compiles an original exhibition into actual browser ES modules and copied illustrations, reconciles each required material with a synthetic distribution instrument, and issues a tar package only after a fresh audit. The recipient checks it against the current collection before restoring its files. The texts, illustrations and permission instruments are original synthetic demonstration material.

## Windows, local only

Node.js 22.12 or later. No npm dependencies or external services.

```powershell
npm ci
npm run build
npm test
npm run test:browser
npm start
```

Open the URL printed by `npm start` (normally http://127.0.0.1:4177). The browser probe starts a separate loopback service and a fresh Chrome profile automatically. On Windows, the default executable is `C:\Program Files\Google\Chrome\Application\chrome.exe`. For an alternative installed Chromium browser set `$env:BUNDLERIGHTS_BROWSER` to its executable path. The probe prints measured resource timings and can save the evidence to a chosen file with `npm run test:browser -- <filename.json>`.

## Try a real distribution

1. Open the courtyard for internal proof on 2026-12-08. Review the compiled files, materials and instruments. The Night Notes module is only loaded when its button is clicked in the studio preview, but the audit includes it and its copied moon illustration from the beginning.
2. Change the channel to Public release and audit. Both night materials are held. The download control is disabled.
3. In the all-entrance review, follow the Reading room. The public reading room can be issued on the same date. Download the distribution archive and choose the Receipt tab. Select the downloaded file and check it with the same selection. The recipient accepts the package.
4. Choose a different effective date or entrance and check the same archive in that selection. It will be held. Instruments can be inspected from the audit view.

The CLI uses the same business operations. From the repository root:

```powershell
node desk/cli.mjs audit --entry courtyard --channel proof --date 2026-12-08
node desk/cli.mjs audit --entry courtyard --channel public --date 2026-12-08
node desk/cli.mjs issue --entry reading-room --channel public --date 2026-12-08 --output reading.tar
node desk/cli.mjs inspect --entry reading-room --channel public --date 2026-12-08 --packet reading.tar
node desk/cli.mjs receive --entry reading-room --channel public --date 2026-12-08 --packet reading.tar --directory received/reading
```

Exit status 2 indicates an audit, issue or receipt on hold. The output of `receive` identifies the restored entry; serve its `site` directory using a local HTTP static server to open the ES modules. The studio preview has its own local HTTP endpoint at `/exhibit/entries/reading-room.html`. A preview is an internal copy of the collection and does not authorize distribution.

The compiler writes `.bundle/editions/<buildId>/edition.json` and `site/`. Commands accept `--collection <directory>` and `--storage <directory>`. By default they compile the sample collection and reuse the identical edition when one exists. Pass `--edition <directory>` with any audit, serve, issue, inspect or receive command to work with an already built edition. These commands re-read rights and original material without rebuilding that edition. The receipt writes to a new directory and the issue writes a new file. The `.bundle` directory, receipts and archives are generated locally.

## Collection format

`sample/collection.json` names the package directories and default selection. Each package lists materials with globally unique IDs, original file names, creators, and a material type. `sample/exhibit.json` declares cards, entry pages, inline child cards and details (deferred children). Text is embedded in module source while images are emitted as byte-identical copies. `sample/rights.json` identifies documents with exact SHA-256 digests and grants covering material revisions, allowed distribution channels, uses and inclusive dates. Materials may register several independent authors (`authors`, or legacy `creators`/`coauthors` lists); grants and instruments can be attributed to a specific author, and instruments carry a role (`distribution` or `authorship`). See [Co-creation and name-by-name receipt](#co-creation-and-name-by-name-receipt) for the full model.

The build identity covers all compiled file declarations, sizes, digests and graph edges. An audit follows an entry's complete graph, checks actual file bytes, and assesses each original material. The compiler names and accounts for copied plates separately. Issued archives contain the exact selected closure, an attribution folio, the original instrument files and a structured distribution record. Receipt compares the declared contents with the actual archive and the current authorized selection. Archives use regular ustar members.

Key operations are `compileEdition`, `followEntry`, `assessRequest`, `distributionPlan`, `issuePacket` and `inspectPacket`. No external builds, systems or credentials are needed. The local application is designed for studio-authored collections and synthetic materials only.

## Co-creation and name-by-name receipt

`fixtures/cocreation/` is a self-contained collection with one entrance (`co-desk`) and two works with four registered authors. It exercises the case where a work has several independent authors and one author splits authorization into an authorship proof and a distribution consent:

- `work-one` — "Work One · Shared Courtyard" registers Shen Lan (`shen-lan`) and Lu Ming (`lu-ming`). Each has its own grant (`work-one-shen`, `work-one-lu`) attributed by id and by name, and both grants point at the SAME instrument `instruments/shared-work.txt` (a joint shared consent).
- `split-letter` — "The Split Letter" registers Mei Qi (`mei-qi`) and Han Yu (`han-yu`). Mei Qi's `instruments/mei-identity.txt` is marked `"role": "authorship"` (her identity proof only); her distribution credential is `instruments/mei-consent.txt` (`"role": "distribution"`, grant `split-mei-consent`). Han Yu uses `instruments/han-consent.txt` (grant `split-han`).

Author references accept `{id, name, key}` objects or plain strings under `authors`/`creators`/`coauthors`/`co-creators`/`collaborators`/`author` on materials, and `author`/`authors`/`signatories`/`signedBy` on grants and documents. Matching normalizes NFKC, case, whitespace and punctuation (CJK letters are preserved); a name may match an id key by token overlap. Instrument roles are classified from `role`/`kind`/`type`/`purpose`/`instrumentRole`/`documentRole`/`grantRole` using English and Chinese markers (for example `authorship`, `proof of authorship`, `身份证明`, `作者证明` versus `distribution`, `consent`, `license`, `授权发行`, `发行同意`). An unmarked instrument is treated as a distribution instrument, preserving the legacy single-author behavior.

Resolution and packing rules:

1. **Every author must be covered.** Each registered author needs at least one valid grant covering the requested channel, uses and inclusive dates, with the pinned material revision and a healthy instrument digest. If any author is uncovered, the audit is blocked (the failure carries the author id/name) and `issue` refuses with HTTP 409 / CLI exit status 2.
2. **Credentials are author-scoped.** Explicit grant/document author attribution is authoritative: one author's credential can never satisfy another author. An unattributed grant on a multi-author material is a joint credential covering every roster author (the shared-instrument fallback); on a single-author material it keeps the legacy behavior.
3. **One credential per author, deterministic choice.** When an author has several eligible instruments, the first eligible grant in sorted grant-id order is selected. Rejected alternatives remain visible in the audit's per-author `checks` and the inspector's "instruments evaluated" tables; a bad alternative does not block an author who already holds a valid credential.
4. **Authorship instruments never distribute.** An authorship-role document or grant produces an `authorship-only` reason and cannot be selected as a distribution credential; the author must hold a separate distribution (or unmarked) instrument.
5. **Shared original packed once.** Instrument files are deduplicated by document id and the tar writer rejects repeated member names, so a document referenced by several author grants appears exactly once in the archive. The attribution folio (`CREDITS.txt`) has one `Instrument <id>` section per packed document but lists every author and grant entry under it.
6. **Name-by-name receipt.** The slip `distribution.json` keeps the legacy `certificates` array (one primary/first-author credential per material) and adds `authorRecords` — one sorted row per covered author credential with `id` (`<material>#<authorKey>`), author id/name, grant, document, digest, instrument role, channels, uses and dates. Inspection deep-compares `authorRecords` against a fresh audit (`author-record` problems on mismatch) and returns `signoffs`, one row per registered author with a live per-author `confirmed` flag and blocking codes. The Receipt view renders the **Per-author sign-off** table; on a held recheck the still-covered authors stay `Confirmed` while the uncovered name shows `Not cleared` with its reasons.

Walk the fixture from the repository root (the packet and received tree are git-ignored `*.tar` / `received/` outputs):

```bash
node desk/cli.mjs audit --collection fixtures/cocreation --storage .bundle/cocreation \
  --entry co-desk --channel public --date 2026-12-08
node desk/cli.mjs issue --collection fixtures/cocreation --storage .bundle/cocreation \
  --entry co-desk --channel public --date 2026-12-08 --output co-creation.tar
node desk/cli.mjs inspect --collection fixtures/cocreation --storage .bundle/cocreation \
  --entry co-desk --channel public --date 2026-12-08 --packet co-creation.tar
node desk/cli.mjs receive --collection fixtures/cocreation --storage .bundle/cocreation \
  --entry co-desk --channel public --date 2026-12-08 --packet co-creation.tar --directory received/co-creation
```

The lawful packet contains eight members: the three compiled site files, `CREDITS.txt`, `distribution.json` and exactly three instrument originals (`shared-work.txt`, `mei-consent.txt`, `han-consent.txt`; the authorship-only `mei-identity.txt` is evaluated but not packed). The four sign-off rows are all confirmed; mutating any grant after issuance and re-checking the same archive produces a held receipt naming the affected author.

The clause-level regression suite copies this fixture into a temporary directory and mutates it for each rule:

```bash
node --test tests/native.test.mjs tests/cocreation.test.mjs
```

It covers the happy path and byte-identical restore, a missing second author, an authorship-only-only author, a per-author channel gap, deterministic selection among several valid instruments with non-substitution, one joint grant on a shared document, a stale-authority recheck, and alternate author/role vocabulary.
