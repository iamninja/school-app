# Homework from the book's exercises: plan

Status: agreed 2026-12-19. All three steps done.

Homework is almost always a list of exercises from the teacher's own books
("Α1.4.25, Α1.4.26", "Άλγεβρα 3.3.30i, 3.3.47"), typed on the phone. The
books are in the library (docs/library-plan.md), and every PDF already says
where each exercise is: hyperref anchors each `excer` environment by its
number (`excer.1.4.25`) on the page it starts, and the bookmarks point at
each section (`section.1.4`) with its title. So the exercises can be picked
instead of typed, and opened at their page.

## Steps (one PR each)

1. **Exercise lists in the app.** modus-upload reads each PDF's anchors
   (`modus_tools/exercises.py`) and sends them with the file;
   `library_files.exercises` stores `[{ section, title, page, exercises:
   [[n, page], ...] }]`. Nothing on screen changes. An older modus-upload
   that sends none leaves the stored ones as they are.
2. **The picker in the Homework tab.** Pick the book (the class's grade
   narrows it to one or two), the section, then tap exercise numbers. The
   note is written in the teacher's style: a prefix per book (Α / Β for the
   two Γ΄ Λυκείου parts, the subject where a grade has two books, nothing
   where it has one), then the numbers. The text stays editable (parts i, ii,
   a comment), and typing by hand keeps working. The picked exercises are
   stored with the homework.
3. **Links for students and parents.** Each picked exercise in a homework
   opens the book at its page (`/api/library/<id>#page=N`), for whoever may
   open that book.

## Notes

- Numbers are what the PDF says now. Renumbering a book changes the list on
  the next upload; homework already given keeps its text.
- Β΄ Γυμνασίου's extra-exercises book continues the main book's numbering
  (it starts at 1.1.26): that is how it is printed, not a gap.
- Β΄ Λυκείου has no book in the library yet, so those classes keep typing.
- Step 2 as built: the picker shows the class grade's books and exercise
  books (not worksheets). Runs of three or more are written as a range
  (Α1.4.25–27). `homework.exercises` stores `[{ file_id, section, label, n,
  page }]`; on save, and when the note is edited, only the exercises the
  note still mentions are kept (`lib/homework/exercises.ts`). Book letters
  in sections (Β1.2, 1.Γ) come from modus-meta 0.1.1.
- Step 3 as built: students see each picked exercise as a link under the
  homework ("Α1.4.25 σ. 95"), opening the book at that page, for books
  they may open (their grade's, once released; `lib/homework/links.ts`).
  Parents get the same links since the library opened to them
  (`*_parent-library-access.sql`, 2026-12-19).
- The desktop dashboard's "Add homework" dialog has the same picker (class
  detail; books load on first open through `loadHomeworkBooksAction`).
