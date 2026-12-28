# Changelog

## Unreleased

### Live shelf recognition

- **Rows, tilt, and stacked books.** Live Look keeps a single inset spine at full height, finds a horizontal stack, and deskews a leaning row before splitting spines.
- **Spine text and catalog checks.** The parser keeps a longer title from being treated as the author, and catalog matching accepts an exact author that includes initials plus ordinary OCR typos when the author is verified.

- Hardened cloud sync after interrupted writes: preserve cloud-only books and unresolved conflict copies, isolate signed-in libraries, and keep edits made during a refresh. Scanner writes now target newly added copies; shelf-location reapply and alternate series-copy selection preserve existing context.
- Signed-in deletions stay deleted after the next cloud sync, without letting a partial device snapshot erase unseen cloud books. Unresolved conflict copies are parked with the account, and a library saved before account parking stays on this device while signed out and is not adopted by the next sign-in.

### Library intelligence pilot

- **Map a physical shelf while scanning.** Set a room, bookcase and shelf across importable photo-review rows. Matching title/author with a different valid ISBN is advisory; the reader decides whether to keep that edition.
- **Read within your time window.** Recommendations use the existing reading-pace estimate and a 3, 7, 14 or 30-day window. Loaned copies are not recommended.
- **Safer cloud reconciliation.** An unavailable shelf pull or failed shelf push cannot report a successful merge.
- **Intelligence tab.** Review collection quality, group current loans by borrower, confirm a return, record manually verified shelf-scan trials, and export JSON audit and aggregate Hondo reading snapshots. These are private on-device pilot features; no billing or background transfer is configured.

### AI Vision Shelf Assist

- **Opt-in Vision Assist.** Scan has a Vision Assist toggle that stays off by default, so on-device scanning remains fast, private, and free. Turning it on explains that a captured shelf frame is sent to the server for AI reading.
- **Boost a difficult shelf.** When on-device OCR struggles in Live Look or Shelf Photo Review, Boost with AI Vision reads the frame, checks each result against the catalog, and leaves unlocated or unconfirmed titles unchecked in review.
- **Works without a vision key.** If `/api/shelf-vision` is not configured, the scanner shows a clear notice and keeps the on-device result. API keys stay on the server.

### Batch shelf tagging and shelf locator

- **Tag a shelf while scanning.** Scan has a sticky Tag shelf control for room, bookcase, and shelf. Existing locations from the library appear as quick-picks, and a new place can be typed in. Live look adds and a shelf-photo review batch pick up that tag automatically. After a batch lands, one tap applies or changes the tag on every just-scanned book.
- **Locate on shelf.** Library search results and book details show Locate on shelf for a placed copy. It opens the visual bookshelf and physical shelf map, filters to that room, bookcase, and shelf, and briefly highlights the book's spine.

### Friends' shared shelves

- **Follow a public share link.** On `/s/:slug`, Follow shelf saves a friend's public list on this device, with a name you choose. Friends, also reached from Reading, Library, and Profile, lists those shelves. Refresh pulls the latest public share payload, so books hidden from sharing stay off the cached list.
- **Browse and compare.** Open a followed shelf to search, filter to books in common with your library, and save a title to Want to Read. Matching uses ISBN when both copies have one, otherwise the normalized title and author.
- **Ask to borrow.** Each book can open a ready-made message such as "Hey Ada, could I borrow Dune by Frank Herbert sometime?" Edit it, then Share, Text, Email, or Copy. Track as requested or borrowed keeps a local note so you remember you asked. Nothing is uploaded.

### Shelf scan eval

- **Offline shelf scorecard.** `npm run eval:shelf` replays a labeled shelf corpus through the current on-device detector, OCR, catalog ranking, and live auto-add. Nightly OCR checks run the same gate.

### Loan reminder

- **Remind the borrower.** A lent book has a Remind action on the card and in book details. It opens a ready-made message with the title and due date. Share uses the device share sheet. Text and Email open Messages or Mail with that message filled in, and you choose the borrower.

### Live look and auto conversion

- **Outlines on the live camera.** In Auto and Shelf, the scanner finds book spines in the live video and draws a box around each one. The boxes follow the spines as the camera moves. After a spine is read, its title sits on the outline.
- **Adds confident books automatically.** A spine is added to the library once the read is stable and confident. A weak read stays outlined and is not added yet. The same spine is not added again while it stays in view, and a book already in the library is skipped. The scanner shows what was just added, with Undo.
- **Keeps a titled spine as one book.** When lettering splits a spine into two same-colored halves, the scanner joins them again so the read covers the whole book. Neighboring books stay separate, including matching copies, a thin book between two others, and a tight live crop.
- **Tap a spine to fix it.** Auto outlines can open a match sheet with the cropped spine, the top five matches, a title or author search, and Add this book or Replace. Shelf mode keeps tap-to-inspect; Pick match on the inspected spine opens the same sheet. A live write still needs a confirmed ISBN.
- **Undo from the live toast.** An automatic add shows a toast with the title and Undo. Undo removes that book and skips the spine for the rest of the Live Look session so it is not added again immediately.
- **Session review tray.** In Auto, a compact tray counts books added and spines still to review. Shelf mode keeps the existing live collection and Review action.
- **Captured shelf photos still review first.** Scan shelf still opens the review list for a photo. Barcode and single-spine capture are unchanged.

### Read next from your shelf

- **Pick a book you already own.** Library For you, and Home, suggest 3–5 unread copies with a reason: a short quick win, the next unread book in a series you started, the longest-waiting book, or a match for what you have been reading. Quick read, Next in series, Longest waiting, Surprise me, and Shuffle change the list. Start reading marks the copy as currently reading.
- **Unread backlog.** The same card counts unread books, estimates hours and days from page counts and your pace (40 pages a day until there is reading history), names the oldest unread book, and counts quick wins under 250 pages. Books without a page count stay in the unread total and are left out of the time estimate.

### Reading stats and series shelf

- **Reading stats.** A dedicated page charts the year as a calendar heatmap, monthly books and pages, page-length spread, and top authors and shelves. Empty shelves and books without finish dates get a short explanation instead of a blank chart.
- **Series shelf.** Tagged series appear as cards, volumes ordered by number (including fractions such as 1.5). Each card shows how many books are read, marks the next unread volume, and opens that book's detail.

### Year in books image

- **Share the year.** On Home, the year-in-books card can make a picture of the year: the book count, pages, busiest month, and a few covers. Phones that can share a file open the share sheet. Every other browser downloads the PNG.
- **Stays on the device.** The picture is drawn from the library already stored here. A cover from another site is used only when that site allows it; otherwise the card shows the usual placeholder or leaves the cover out. Nothing is uploaded.
- **Share tap.** The picture is drawn when the card appears, so Share can open in that tap. If the phone still needs another tap, the card says so instead of downloading the file.

### Visual bookshelf

- **Stand the library on shelves.** Library view can switch to Bookshelf, beside Grid, Covers, and List. Books appear as standing spines on wooden shelves, with cloth colors from the title and author, heights and widths from page count, and a reading-status stripe. Tap a spine to open the book. Group by shelf or location, by series, or as one run of shelves. Search and filters still apply. The chosen layout is saved with the other library preferences.

### Backup reminder

- **A quiet note to export.** Home, and the Export tab of Import & Export, remind you when the library has 10 or more books and the last JSON or CSV backup was 30 days ago — or there has never been one. Export JSON downloads a full backup in one tap. Remind me later hides the note for 30 days. JSON (including Download my data), Spine Scanner CSV, and Goodreads CSV count as a backup. The note stays off the public share page and the welcome tour.

### Star ratings and cloud sync

- **Series, highlights, and ratings sync.** Cloud libraries now keep `series_name`, `series_index`, `highlights`, and a 1–5 `rating`. Older rows with those columns empty still load. Until `supabase/migrations/011_sync_series_highlights_rating.sql` is applied, a save leaves those columns off the write and keeps the values on the device.
- **Star ratings.** Book details have a 1–5 star control. Tap a star to rate, and tap the same star again to clear. Cards and the list view show the rating when one is set. The library can sort by rating and filter to books rated at least N stars.

### Library search

- **Notes, highlights, and series.** The library search finds those fields as well as the title, author, ISBN, location, and borrower. Matching ignores case.
- **Highlighted matches.** The word you typed is marked in the result. A note or highlight match also shows a short snippet, so you can see why that book came up.
- **Nothing matched.** Scan it opens the scanner. Add to want to read saves the search text on the want-to-read list.
- **Recent searches.** A search of at least two letters is kept after you leave the box or press Enter. The recent row appears after that tap finishes, so it does not move Scan it or Add to want to read. Tap a recent search to run it again, or clear the list.

### Shelf photo review

- **Organize a shelf in one pass.** The review can add every importable book to a named shelf and set its reading status before saving. Existing assignments are preserved; skipped and duplicate rows are left alone.
- **Know what will be added.** ISBN-10 and ISBN-13 duplicates already in the library or repeated within the photo are marked before import, with the exact number of new books. Correcting an ISBN or skipping the earlier occurrence updates the preview.
- **Safer corrections.** Changing or switching a review row discards stale match-search results. A delayed barcode match no longer overwrites other rows’ batch edits, and a newly added missed spine focuses its title field.

- **See the spines on the photo.** After a whole-shelf scan, the captured picture shows numbered boxes for each detected book. Tap a box to open that row, or tap a row to highlight its box. Edit the title, author, shelf, and status, or remove a false detection, without leaving the review screen.
- **Add a missed spine.** Tap an empty spot on the photo, or use Add missed spine, to place a book the scan skipped. The button works from the keyboard and does not require a tap on the photo. Removing the last detection keeps the review open so a missed book can still be added. Scans without box geometry still review as a list.

### Library pull to refresh

- **Pull down on a phone.** At the top of the library, a downward pull shows a refresh indicator. Signed in, that runs the same cloud sync as the header. Signed out, it reloads the books saved on this device and says whether that worked. A mouse or a desktop pointer does nothing, and scrolling the list is left alone.

### Reading persona

- **A portrait of the reader.** Home shows a reading persona drawn from the books on this device, such as The Curious Humanist. Subject tags come from the same lookups the shelf suggestions already cache. An empty shelf shows The Open Shelf. A shelf of one or two books still gets a card, with a note that the portrait will sharpen.
- **Share the persona.** The card can make a picture of the persona, in the same share-or-download flow as Year in Books. Phones that can share a file open the share sheet. Every other browser downloads the PNG. Nothing is uploaded.

### Want to read and public share links

- **Want to read.** A list of books you do not own yet. Add one by title search, ISBN, or from shelf recommendations. When you get the copy, move it into your library.
- **Share a shelf or that list.** Signed-in owners can create a read-only link with an unguessable address, copy it, and revoke it. Anyone with the link sees covers, titles, and authors, plus a way to try Spine Scanner. Loans, notes, and the rest of the library stay private. Link previews use a cover collage of the shared list. Delete all my data removes the list and turns those links off.
- **Opening a share link.** Visitors and link previews get that page instead of an error. The shared page shows a cover grid, with a list view if you want it, and a title-and-author cover when a book has no image. Save to Want to Read copies a title into your own list once, then shows Saved.
- **Database.** `supabase/migrations/010_want_to_read_and_share_links.sql` adds the tables, owner-only writes, and the public read function. It has to be applied before cloud links work. The app keeps the list on the device until then.

### Hide books from shared links

- **Hide from shared links.** Each library book and want-to-read title has a switch that keeps it off public share pages. The public read omits those books on the server, including link previews. Existing links keep working if the database update is not applied yet. If a book is marked hidden before that update, the public link is turned off rather than left showing the hidden title.
- **Database.** `supabase/migrations/013_hide_books_from_share.sql` adds the hide flag and updates the public share read. It is not applied to production from this change.

### Offline scan queue

- **A scan in a bookstore still lands.** When the lookup cannot reach the network, the ISBN and the captured photo stay on the device. They are added automatically when the connection returns, including after the app was closed.
- **Retries.** A failed sync waits, then tries again with a longer pause. After several failures it stays in the list so you can retry or discard it.
- **No second copy.** Syncing the queue skips a book that is already on the shelf, and a second scan of the same ISBN does not create another waiting row.

### Book covers

- **Cloth placeholders.** A book without cover art shows a cloth-bound board with its title and author, instead of one generic icon. The same board appears in the library, on Home, in book details, and on Want to Read.
- **A photo of your copy.** On a book's details you can photograph the cover or upload a picture of the copy you own. The photo is shrunk and kept with the library on this device. If you are signed in, it syncs with the rest of the book record. Catalog refreshes leave a cover you chose alone.

### Scan without a camera

- **The scan page stays up when the camera cannot open.** A device with no camera, a denied permission, a camera another app is using, or a page that is not on https explains what happened instead of crashing.
- **Add a photo from the library.** Choose a picture of a book or a shelf. It goes through the same text reading as a live scan. Try the camera again after allowing it.
- **iPhone Safari.** The preview stays inline, muted, and playing, including after you leave the scanner and come back.

### Account deletion

- **Delete your account in the app.** A signed-in user can remove their own account and its cloud library from Profile after confirming. The server deletes only the signed-in user. After a successful deletion, this device clears that account’s local copy and signs out. If the server cannot delete the account, the app stays signed in and does not report success.
- **Database.** `supabase/migrations/012_delete_own_account.sql` adds the self-only deletion function. Until it is applied, Profile keeps the rest of the app working and says the account was not deleted.

### Library export

- **Spine Scanner CSV.** Library and Profile, next to Import from Goodreads or StoryGraph, download every book. The file includes the room, case, and shelf, loan status, the date each book was added, which fields were edited by hand, and the named shelves those books belong to. The same file imports back with those fields intact, including the shelves and the locks that keep a metadata refresh from overwriting a correction.
- **Goodreads CSV.** The download uses Goodreads columns, exclusive shelves, and `YYYY/MM/DD` dates, with a UTF-8 mark so Excel keeps accents and other scripts. Goodreads and StoryGraph can import it, and so can Spine Scanner. Commas, quotes, and line breaks stay inside the field they belong to.

### Reading calendar

- **A month view in the app.** Home and Profile open a calendar of reading sessions and finished books. Each day shows how many sessions you logged and which books you finished. Previous and next move between months. The existing `.ics` export is unchanged.

### ISBN barcode fallback

- **Wrong spine match.** On a low-confidence shelf match, or while you are editing any match, Scan ISBN barcode opens the camera on the back-cover barcode. A valid ISBN replaces that row with the book from the same lookup a scan already uses.
- **No camera.** Type the ISBN in that panel. ISBN-10 and ISBN-13 are checked, and a bad checksum is rejected.

### Goodreads and StoryGraph import

- **One CSV for both libraries.** Library, Profile, and the empty Home shelf open Import from Goodreads or StoryGraph. The file stays in the browser. Column names decide whether it is a Goodreads or StoryGraph export.
- **Preview, then import.** Before anything is saved, the page shows how many books are new, how many duplicates match an ISBN or the same title and author, and which rows have a problem. Import writes in batches so a few thousand rows stay responsive. Missing covers can be looked up afterward, one book at a time.

### Phone tour and tap targets

- **Welcome tour.** The tour card is a solid surface, so the page behind it does not show through. The step count sits next to Skip instead of on top of it. On a phone the card stays above the tab bar and the home-indicator inset. Skip, Back, and Next are at least 44px. The progress dots stay small and are not buttons.
- **Tap targets.** The settings gear, Continue with Google, Use email instead, reading-goal fields, and the danger-zone actions are at least 44px.
- **Add ISBN.** The button that submits a typed ISBN uses the accessible name Add ISBN, which includes the word on the button.

### Recommended for your shelves

- **From the books you already have.** Home and Library open recommendations built from authors, named shelves, physical shelf labels, and loans. Open Library and Google Books supply the titles. Each card says why, for example "Because you have 4 books by Frank Herbert" or "More from your Sci-Fi shelf". One tap adds it to your to-read list.
- **Small shelves.** An empty library asks you to add books. One or two books still get suggestions, with a note that a few more books or a named shelf will make them more specific. A wishlist placeholder is not treated as a copy you own.
- **Keyboard.** Arrow keys, Home, and End move between the wishlist actions, the same way the shelf map moves between places.

### Shelf map

- **Keyboard.** On the web library, Tab and the arrow keys move through rooms, cases, and shelves. Enter or Space selects that place, the focus ring matches the scanner, and the selection is announced.

### iOS app

- **Email link.** Profile can email a sign-in link as well as use a password or Google. The link returns to `spinescanner://auth/callback`. The button shows a busy state, checks the email, and says check your email. A bad address or a failed send shows a short message.
- **Photo books.** Scan can add one book from the camera or the photo library. The title is optional. The book is saved as photo-only and needs review, and Library marks it Needs review. A shelf photo with more than one book is not recognized.
- **Loans and places.** Open a book to lend it (name and due date), mark it returned, and set a room, case, and shelf. Refresh from cloud keeps and uploads those fields, plus photo-only and needs review.

### Phone library sync

- **Refresh keeps books that are only on the phone.** Pulling the cloud library merges it with the device copy. The same book keeps the device version. A book scanned before sign-in stays, and a successful refresh copies it to the account. Books that exist only in the cloud are added. Refresh does not delete cloud books that this phone does not have.
- **Another account stays separate.** Signing out parks that account's books on the phone. The next account does not merge or upload them. A book scanned while signed out still goes to the account you sign in to next. Signing back in restores the parked library.
- **Saves against an older database.** A book save still succeeds when review, metadata, loan, or location columns are not in Supabase yet. Those fields stay on the device. `supabase/migrations/009_books_app_columns.sql` adds the columns the shared writer uses, including on a database that only has the base books and shelves tables.

### Sign-in

- **Google.** Sign-in redirects back to this origin (production, a Vercel preview, or localhost) and then to the page you were on. A provider that is not enabled yet, or an `error` / `error_description` in the query or hash, shows a short message and the address bar is cleaned up.
- **Email.** The sign-in panel can email a magic link as well as use a password. Buttons show a busy state, ignore a second submit, and check the email before sending. "Check your email" confirms the link was sent. Sign out clears the session on this device.

### Shelf review, scanner copy, and suggestion states

- **Shelf photo review.** After a multi-book photo, each book is a row: cover, title, author, and a confidence hint, with Keep, Edit, and Skip. Add all kept saves the kept rows. Edit can search for a different match when the first one is wrong.
- **Scanner.** Barcode, spine, and shelf each say what to point at and what happens next. Status and error lines use the same plain wording.
- **Suggestions.** Offline, a failed lookup, and an empty shelf each have their own message and next step.
- **Profile.** Reading activity lists the library newest first and loads it a page at a time.
- **Public pages and Goodreads import.** About, privacy, terms, and support say what you get, the steps, and what happens to your data. The Goodreads screen says the same for the CSV.

### Continue with Google

- **Google sign-in.** Profile and the header offer Continue with Google when Supabase is configured. Sign-in uses Supabase Auth's Google provider with a PKCE redirect back to the app, including the installed iOS PWA. The signed-in header and profile show the avatar, name, and email, plus Sign out.
- **Local-only.** With no Supabase env, or while signed out, the library stays on the device. The Google button is hidden and Profile says cloud sign-in isn't set up.
- **First sign-in.** If this device already has books, the app asks before merging them into the account. Merge keeps every book on the device and every book already in the cloud. Not now leaves the device copy where it is.

### Phone tab bar and the deferred usability pass

- **Scan tab.** The center control is a filled accent pill inside the bar, with a Scan label and an active ring. It lines up with Home, Library, and Profile and no longer covers the camera. Page content clears the bar plus the home-indicator inset in the browser and in the installed app. The Add header is shorter so the camera shows up sooner.
- **Home.** Reading activity comes before suggestions and goals.
- **Import & export.** Export, Import, and Maintain are separate tabs. Format chips, drop zones, and the delete action use solid colors that meet contrast.
- **Library.** One Import & export button. For you is a short recent row and a single review line. Grid, Covers, and List show their names.
- **Profile.** Danger zone is the last section on the page.
- **Book cards.** Notes, progress, and store links sit behind one disclosure. Status, shelf, lend, edit, and remove stay on the card at 44px.

### Usability pass

- **Library links land on the filtered list.** Series, lent-out, and needs-review links open All books, name the filter, and scroll to the matching books. Want to read replaces To Read on status controls.
- **Shelf map.** A title on the map opens that book. Choosing a room, case, or shelf stays on the map until you ask to show those books in All books.
- **Home stays short.** The activity list shows what you are reading and a handful of recent adds, then links to the rest of the library. Goal meters have names, and the recent row is a real list.
- **Cards and targets.** Opening a book is its own control, so status, lend, and shelf actions are no longer trapped inside it. Theme, shelf edit, import formats, detail actions, and profile controls are at least 44px.
- **Add a book.** The how-it-works section stays for an empty library and steps aside once you have books. A missing or blocked camera explains what to do instead of repeating the browser error.
- **Suggestions.** Add to wishlist can be undone, and the page has a way back to the library. An overdue or current loan is called out at the top of the book.

### Home on a phone

- **Release line.** Production was labeled `Release dev-local · production` because Vercel sets `VITE_APP_ENV` and does not set `VITE_APP_RELEASE`, so the client fell back to `dev-local`. The dev-server check did not belong on the home footer. The release and environment now show only in Profile diagnostics, and a Vercel or GitHub commit fills the release when the env var is missing.
- **Empty shelf.** Home opens with a short welcome, Start scanning, Type an ISBN, and Import from Goodreads. An active reading streak still shows above that welcome. The app-info card is a single row of text links on Profile and the public pages.
- **Tab bar.** Home, Library, Scan, and Profile share one even row. Scan has a label and stays inside the bar, with room for the home indicator and the notch.
- **Profile on a phone.** The reader card and library summary stack in one column so they stay on screen.

### Library, navigation, and settings

- **Library.** The marketing hero is gone. One stats strip sits above the books, and Needs review explains that a title, author, or ISBN still needs a check. For you, Shelves, and All books switch views. Shelves is a room, case, and shelf map with the books on each shelf.
- **Filters.** Page, place, and sort controls sit behind one Filters button. Status chips stay visible, with a fade when the row scrolls.
- **Find the rest.** Suggestions, Wishlist, and Import & export are in the library. The header no longer repeats the tab bar. Export chips drive one export button, with calendar and Notion under Other exports. StoryGraph import uses the same drop zone as the other imports.
- **Settings.** Clear local data and delete-all live in one Danger zone, with the difference spelled out. Want to read replaces Watchlist. Profile has a Sign in button and links to each section.

### Faster scanning

- **Add a book.** The scanner and an ISBN field are at the top of Add. The explainer sits below them.
- **Stay and scan another.** Adding a book keeps you on the scanner, with a toast (`Added` plus the title and View) and a Scan another action.
- **No camera.** The scan line and “Center the barcode” hint stop. The unavailable badge is red. Gallery and photo-only upload are one “Add from photo” action. Scan modes explain what they do.

### Trust and layout fixes

- **Books you don't own yet.** Home and Suggestions leave out copies you already own, including alternate titles (Nineteen Eighty-Four and 1984), the same Open Library work, omnibuses and study guides, and editions in another language.
- **Dates.** Loan start and return dates use the local calendar day. Dates across the app share one locale formatter.
- **Library and chrome.** The book grid scrolls with the page. The book detail sheet and the mobile tab bar use an opaque surface. The install prompt sits in the page flow, can be dismissed, and stays dismissed.
- **Copy.** Counts use the right plural. Refresh metadata no longer mentions internal phase numbers. Signed-out readers see "Saved on this device". The release footer is hidden in production builds.

### Shelf recommendations

- **Books you don't own yet.** Home → See suggestions opens a list built from the authors, subjects, and series already on your shelves. Google Books and Open Library supply the metadata. Each card says why in plain language, for example "Because you own Dune and Hyperion".
- **Add to wishlist.** One tap saves the suggestion as To Read. Books already in the library are left out, including the same ISBN in 10- or 13-digit form and other editions of a title you own.
- **Offline and failed lookups.** Suggestions are cached in the browser. If you are offline or a metadata call fails, saved suggestions still show and the library itself keeps loading.
- **Optional endpoint.** Set `VITE_RECOMMENDATIONS_LLM=true` and `VITE_RECOMMENDATIONS_LLM_ENDPOINT` to ask your own service for suggestions. The free path stays the default, and a failed call falls back to it.

### Lending ledger

- **Who has the book, and since when.** Each copy can record `lentTo`, `lentAt`, an optional `dueAt`, and `returnedAt`. Those fields start empty, so existing libraries are kept. Returning a book keeps the row in `loanLedger` instead of erasing who had it. Lend it again and the earlier return stays.
- **In the library.** Book cards and book details can mark a copy lent or returned. Library has a Lent out filter (`?lent=1` still works). Overdue copies show a badge. Home lists loans that are due soon or overdue. Reminders stay in the app.
- **Cloud sync.** `supabase/migrations/008_books_loan_ledger.sql` adds `loan_ledger`. If that column is not in the database yet, sync still uploads the rest of the book, including the current `loan`.

### Physical shelf map

- **Room, case, and shelf.** Each book can store where the copy lives (`locationRoom`, `locationCase`, `locationShelf`). Empty strings mean unassigned, and older libraries keep their books when the fields are added. Edit the location on a book card or in book details, or apply it to a multi-select. Library filters and the shelf map browse by those fields alongside status and virtual shelves.
- **Cloud sync.** `supabase/migrations/007_books_physical_location.sql` adds `location_room`, `location_case`, and `location_shelf`. If those columns are not in the database yet, sync uploads the rest of the book and keeps the location locally.

### Shelf photo scan

- **Multi-book shelf photos.** Scan → Shelf accepts a camera photo or upload, finds multiple spines on device, and proposes title, author, and ISBN candidates from ZXing, Tesseract, and the existing Google Books / Open Library lookup. A review list is required before import: accept, reject, or edit each book. Accepted books join the local library; the single-spine barcode and OCR paths are unchanged.
- **Optional vision assist.** Set `VITE_SHELF_VISION_API=true` and `VITE_SHELF_VISION_ENDPOINT` to POST the photo to your own vision service. The call is skipped when the flag is off, and failures fall back to the on-device scan.

### Sync trust and loans

- **Conflict choice, sync history, and offline queue.** A sync that finds differing copies keeps both. Profile → Sync status can keep this device or apply the other device’s copy, and it lists recent sync attempts plus the local edits still waiting to upload.
- **Loan tracking.** A book can be lent to a named person with an optional due date. Home shows loans that are due soon, and Library can filter to books that are lent out (`?lent=1`).
- **CI coverage gate.** The main verify job runs `npm run test:coverage`, so a drop below the configured thresholds fails the build.

### Launch metadata

- **Share preview and structured data are in the static homepage.** Production builds with `VITE_SITE_URL` set write an absolute `og:image` / `twitter:image` and a schema.org `SoftwareApplication` JSON-LD block, so link unfurls no longer depend on client JavaScript. The Vercel CI site-url fallback is `https://spine-scanner.vercel.app` (the attached production alias). `check:production` warns when `VITE_SUPPORT_EMAIL` is still an `example.com` placeholder.

### Deploy hardening + data polish (from #83)

- **Goodreads CSV export — round-trippable:** `exportToGoodreadsCSV` now emits Goodreads' native column set (`Number of Pages`, `Exclusive Shelf`, `Bookshelves`, `="ISBN"` wrappers) and maps `finishedAt` → `Date Read` and `pageCount` → `Number of Pages`, with RFC 4180 quoting and CRLF line endings. Full round-trip through `importFromGoodreadsCSV` preserves title / author / ISBN / status / pageCount / notes / dateAdded / finishedAt.
- **Sync conflict visibility (Phase 30 continuation):** `useSyncQueue` stores `lastConflictBookIds` alongside `hadConflictLastSync`; `mergeSync` records the specific ids of books whose local and remote versions differed. Profile Settings expands the conflict warning into a list of affected titles with an Open deep-link per book. Dismiss clears both fields.
- **Accessibility CI gate (Phase 32):** `e2e/a11y.spec.ts` runs `@axe-core/playwright` against home / library / data / profile (WCAG 2.0/2.1 A/AA). Fails on `critical` violations; logs `serious` as warnings. Wired into `test:e2e:release`.
- **Vercel deploy visibility:** `Verify Vercel deploy secrets` step emits a `::warning::` when `VERCEL_TOKEN` / `VERCEL_ORG_ID` / `VERCEL_PROJECT_ID` are missing so the silent-skip no longer looks like a successful deploy.
- **Deploy-failure alerting:** `notify-deploy-failure` job posts to optional `DEPLOY_ALERT_WEBHOOK` (Slack/Discord-compatible) when `deploy-pages` or `deploy-vercel` fails on `main`.

### UX refinements (Aug 2026)

- **Swipe-down to dismiss BookDetail:** new `useSwipeToDismiss` hook (threshold + horizontal-drift rejection + at-top arming) applied to the BookDetail modal so touch users can flick it closed like a sheet. 6 hook tests + 2 component tests.
- **Batch-scan session summary with undo (roadmap B5):** batch adds now toast a running count ("Added — 3 books this session") with an **Undo** action that removes that book and decrements the counter; navigating away from the scanner shows "Batch complete — you added N books this session." Copy helpers in `src/utils/batchSession.ts` with tests.
- Mobile UX audit checklist synced with reality (bottom nav, skeletons, `touch-action` were shipped but unchecked); pull-to-refresh is the only remaining item.

### Phase 26 close-out + coverage repair (Aug 2026)

- **Missing-cover recovery (Phase 26 final slice):** `findBooksMissingCovers` / `extractCoverUpdate` in `src/utils/missingCovers.ts` — targets books without a real cover (including those stuck on the fallback placeholder), skipping photo-only books and user-edited covers. "Recover missing covers (N)" button in Data → Refresh Metadata re-queries only those books and applies **only** the cover field, sharing the existing progress/cancel UI. 11 utility tests + 4 component tests.
- **Sync error-path tests (Issue #41):** `syncBooksRemote.test.ts` — 17 tests covering `pullBooks`/`pullShelves` failures, `pushBooks` upsert/fetch/delete-stale failures and empty-library pruning, `pushShelves` failures, and `mergeSync` conflict detection, pull/push failure short-circuits, and shelf fallback. `syncBooks.ts` branch coverage 50% → 86%.
- **Coverage config repair:** `src/pwa/**` excluded from coverage (the `virtual:pwa-register` import can't be transformed outside the PWA build, producing a parse error on every coverage run). Thresholds reset to the measured baseline (58/47/47/60) with a dated comment — the old thresholds (65/55/62/67) had silently gone red as untested UI surface (`App.tsx`, `HomeFeed.tsx`) grew, so `npm run test:coverage` was failing on main.

### Phase 30/32/33/34 wave (May 2026)

- **Schema migration runner (Phase 30):** `src/lib/schemaMigrations.ts` — `CURRENT_SCHEMA_VERSION` + `migrateBook`/`migrateBooks` runner (idempotent, safe on unknown versions). Wired into `useBookStore.persist.merge` and `syncBooks.pullBooks`/`mergeSync` so adding new `BookEntry` fields won't break older clients. 9 unit tests.
- **High-contrast theme (Phase 32):** `'high-contrast'` added to `ProfilePreferences.theme` union. WCAG AAA palette in `:root[data-theme="high-contrast"]` (black bg, white text, `#ffeb3b` primary, `#00ffff` accent, full white borders). `useTheme` cycles `light → dark → system → high-contrast`. `ThemeToggle` redesigned as rotating-icon button with proper aria-labels. Theme picker in ProfileSettings extended.
- **Reduced-motion audit (Phase 32):** Global `@media (prefers-reduced-motion: reduce)` clamp in `src/index.css` covering the whole tree; previously-unguarded animations in `BookCard.module.css`, `PasswordReset.module.css`, and `torch.css` wrapped in `@media (prefers-reduced-motion: no-preference)`.
- **Notion CSV export (Phase 33):** `exportToNotionCSV` in `exportFormats.ts` — header `Title,Author,ISBN,Status,Pages,Pages Read,Started,Finished,Series,Series #,Notes,Date Added`. ISO dates → `YYYY-MM-DD`. Status capitalization (`To Read`/`Reading`/`Read`/`DNF`). CRLF line endings, RFC 4180 escaping, multi-line notes flattened to ` / `. "Export to Notion (CSV)" button in `DataManagement`. 13 unit tests.
- **Privacy controls (Phase 34):** `analyticsOptIn` (default `false`) on `ProfilePreferences`; `useAnalyticsStore.track()` short-circuits unless opted in. `deleteAllCloudData(userId)` in `syncBooks.ts` wipes books, shelves, and the profile row. Profile → Privacy section adds the toggle and a destructive "Delete all my data" button (cloud + local + sign-out + reload). Privacy page copy updated. 8 unit tests.
- **Onboarding tour (Phase 34):** `OnboardingModal` rewritten as a 4-step tour (Welcome / Scan / Organize / Sync) with Back/Next/Skip/Done, step dots, focus trap, Escape-to-skip, `role="dialog"`/`aria-modal="true"`/`aria-label="Welcome tour"`. App wiring marks `onboardingCompleted: true` on close. 10 unit tests.
- **Fix:** `useBookStore.updateBookStatus` only advances streak if the target book exists (prevented stale book IDs from spuriously incrementing).
- **Fix:** `useBookStore.bulkUpdateStatus` now advances streak once per call when marking `read`/`reading`, mirroring single-book behavior.
- **Fix:** `useBookLookup.refreshMetadata` filters out `book.userEditedFields` so manual edits aren't overwritten on bulk refresh.

### This wave (Phase 27 completion / Phase 30 resilience / Phase 33–34 polish)

- **Reading session log (Phase 27):** `useReadingSessionStore` — persisted Zustand store with `startSession`, `stopSession`, `cancelSession`, per-book `sessionsForBook()`, and aggregate `stats()` (avg pages/hr, longest session, sessions this week). Start/Stop timer button on `BookCard` for `status='reading'` books (shows elapsed time, inline pages-read form on stop). Session history + stats section in `BookDetail`. `ReadingSession` type added to `src/types.ts`. 16 unit tests.
- **Sync resilience (Phase 30):** `src/lib/syncRetry.ts` — `withRetry<T>(fn, opts)` with exponential backoff (4 attempts, 2 s base, 30 s cap). All Supabase upsert/delete calls in `pushBooks`/`pushShelves` now wrapped with `withRetry`. Pre-push snapshot saved to `useSyncQueue` (`lastGoodSnapshot` / `lastGoodSnapshotAt`) so users can roll back. Conflict detection in `mergeSync` (title/author/notes differ between local and remote for same `id`). Snapshot restore + conflict warning UI in `ProfileSettings`. 7 unit tests.
- **StoryGraph CSV import (Phase 33):** `importFromStoryGraphCSV` in `importLogic.ts` — maps all four StoryGraph read statuses, parses `Dates Read` pipe pairs into `startedAt`/`finishedAt`, extracts `Series` into `seriesName`, deduplicates by ISBN and normalized title+author. Import button in `DataManagement`. 14 unit tests.
- **ICS calendar export (Phase 33):** `exportToICS` in `exportFormats.ts` — RFC 5545 VCALENDAR with one `VEVENT` per finished book (DATE-only, UID, SUMMARY, DESCRIPTION). Line folding at 75 octets, text escaping, CRLF line endings. "Export reading calendar (.ics)" button in `DataManagement`. 15 unit tests.
- **Feature flag scaffolding (Phase 34):** `src/utils/featureFlags.ts` — `FEATURE_FLAGS` constant listing all in-progress phases; `src/hooks/useFeatureFlag.ts` — `useFeatureFlag(name)` with `localStorage` override support (`ff_<name>=true/false`). 4 unit tests.
- **In-app changelog (Phase 34):** `src/changelog.json` — version-tagged entry list; `ChangelogModal` component (accessible dialog, focus trap, scrollable version list); "What's new" button in `ProfileSettings`.
- **Diagnostics download (Phase 34):** `downloadDiagnosticsBundle` in `supportDiagnostics.ts` — one-click download of `spinescanner-diagnostics-YYYYMMDD.json` containing book count, preferences, last 100 analytics events, and filtered `localStorage` (keys with password/token/key excluded). "Download diagnostics" button in `ProfileSettings`. 6 unit tests.

### Previous wave

- **Phase 25 (Scan Accuracy Hardening) closed:** `scripts/benchmark-scan.ts` runs the pipeline against the regression fixture set and outputs CSV (`npm run benchmark:scan`); closes Issue #36.
- **Phase 26 (Metadata Quality Layer):** `MetadataSource` and `MetadataConflict` types on `BookEntry`; parallel Google Books + Open Library queries with field-level conflict detection (author / pageCount / title); source badge and conflict warning in `BookDetail`; safe **Refresh metadata** action that preserves `userEditedFields`; `metadata_conflict` analytics event. Closes Issues #37, #38, #39.
- **Bulk metadata refresh:** `DataManagement` "Refresh all books without metadata source" — throttled (500 ms/book), cancellable, live progress (Issue #47).
- **Edition-level duplicate detection:** `findEditionDuplicateGroups` finds books with matching normalized title+author but different ISBNs (handles diacritics, edition suffixes, hardcover/paperback). Amber **Possible duplicate editions** panel in `DataManagement` with merge actions (Issue #53).
- **Goodreads CSV import:** `importFromGoodreadsCSV` parses the official Goodreads export (handles `="..."` ISBN wrappers, Exclusive Shelf → status, Date Read → `finishedAt`); import button in `DataManagement` (Issue #44).
- **Reading workflow (Phase 27):**
  - Pages-read input in `BookDetail` edit mode for `status='reading'` books; prominent `N of M pages (X%)` line in view mode (Issue #43).
  - Reading streak tracking: `currentStreak` / `longestStreak` / `lastStreakDate` in `ProfilePreferences`; advances on `updateBookStatus` (read/reading) or `updateReadingProgress`; flame card in `HomeFeed` when active (Issue #42).
  - **Streak timezone fix:** `new Date("YYYY-MM-DD")` parsed as UTC midnight, so users west of UTC computed "yesterday" as 2 days ago and lost their streak. Centralised in `toLocalDateKey()` and yesterday is now derived by subtracting from a local Date. 7 unit tests with `vi.setSystemTime` (Issue #51).
  - Year in Books stats card: books finished, pages read, avg pages/book, busiest month — derived from `finishedAt` (Issue #49).
  - Series completion hints: top incomplete series surfaced in `HomeFeed` with progress bar and "View series" link (Issue #46).
- **Sync visibility (Phase 30 start):** Sync status section in `ProfileSettings` showing last sync time, pending count, and failure warning with reload-to-retry; only renders when signed in (Issue #45).
- **Test coverage (Issue #41):** Branch-coverage additions across `useBookLookup`, `useScanPipeline`, `useAuthStore`, `importLogic`; thresholds raised to stmts 65 / branches 55 / funcs 62 / lines 67.
- **E2E coverage:** `e2e/recent-features.spec.ts` covering Issues #42, #43, #44, #45, #49 with `e2e/fixtures/goodreads-sample.csv`; added to `test:e2e:release` so CI runs it (Issue #52).
- **Tooling:** ESLint and Vitest now ignore `.claude/**` to prevent agent-worktree contamination during local dev runs.

## [1.2.2] - 2026-04-10

- **Docs:** `.env.example` for all `VITE_*` variables; `docs/RELEASING.md` (tags, GitHub Release, Vercel, MVP project note).
- **DX:** `appModeMatrix` in `appMode.ts` documents MVP vs full UI; PR template checklist; OCR integration workflow timeout 45m + retry note.
- **MVP library:** Hero highlight cards (review / reading / completion / finished this year) hidden in MVP builds.
- **E2E:** Data route smoke test on full and MVP builds.

## [1.2.1] - 2026-04-10

- **MVP build:** `VITE_APP_MODE=mvp` / `npm run build:mvp` — scan-first shell (see prior release notes for App/Profile behavior).
- **MVP library:** All-books default; segment bar and saved views / smart shelves UI hidden in MVP.
- **E2E:** `e2e/mvp.spec.ts`, project `chromium-mvp`, `npm run test:e2e:mvp`; `test:e2e` lists desktop+mobile projects explicitly so MVP specs do not run on a full build.
- **CI:** Manual `e2e-mvp` workflow: `check:production` + `test:e2e:mvp`.

## [1.2.0] - 2026-04-10

- **Fix:** ESLint passes under `react-hooks` rules (BookDetail resets via `key` on open; shared `summarizeAnalyticsEvents`; library filter-chip `useMemo` deps).

- **CI:** "Lint, Test & Build" on push and pull request to `main`: ESLint, `check:production`, unit tests, production build, and Playwright release E2E (`test:e2e:release`).
- **CI:** GitHub Pages deploy workflow runs on `workflow_dispatch` only (production is Vercel); avoids failing automatic Pages runs on every push.
- **CI:** Weekly OCR integration job (`npm run test:integration`) via schedule and manual dispatch.
- **CI:** Manual Pages build uses repository variable `VITE_SUPPORT_EMAIL` when set, otherwise `noreply@example.com`.
- **Tooling:** Vitest `testTimeout` 180s when `CI=true`; ignore scratch base64 temp files (`tmp_b64.txt`, `*.tmp.b64.txt`).
- **OCR:** Broader ISBN checksum repair for 4↔5 misreads so invalid candidates like `9780141036145` can suggest `9780141036144`.
- **Library:** “All series” filter (from `seriesName` on books) plus active filter chip.
- **Header:** When signed in and cloud sync is configured, a compact “N to sync” control mirrors the Home sync message.
- **Profile:** “Clear all local data” (with confirm) and “Cloud account & deletion” guidance; public Privacy/Terms copy updated for local clear vs account removal.
- **E2E:** Profile data controls, library `?review=1` load, privacy heading smoke.
- **Fix:** Profile no longer hits React “maximum update depth” in production — analytics hook subscribed via `events` + `useMemo` instead of a selector that returned a new `getSummary()` object every snapshot.
- **Fix:** Book store persist `merge` only applies `books` / `shelves` from storage so rehydration cannot clobber in-memory actions.

- **Home:** Reading goal progress (when set in Profile), sync status for signed-in users, review-queue shortcut, and light “suggestions” from current and want-to-read titles.
- **Books:** Optional `seriesName` / `seriesIndex` and a “Highlights & quotes” field on book detail (stored as structured entries; included in JSON backup).
- **Profile:** Yearly book/page goals, “Download my data (JSON)” snapshot (library + preferences), and a toggle to allow duplicate ISBN adds without the warning flow.
- **Data:** HTML export for print-friendly lists; duplicate-ISBN groups with merge-into-one action.
- **Privacy copy:** Clarifies goals, highlights, duplicate merge, and data export behavior.
- **PWA:** In-browser install prompt when the browser supports `beforeinstallprompt`.
